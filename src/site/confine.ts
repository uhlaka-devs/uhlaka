/**
 * What keeps an extension's code in its process on Linux (ADR 0076 d7, as
 * amended 2026-11-30): a user of its own and a kernel ban on sockets.
 *
 * The user is given when the process is started (`setpriv`, by the program,
 * or systemd's `DynamicUser` on a server); this file holds the rest, which
 * the process does to itself before it reads any code: no new privileges,
 * then a seccomp filter on every thread that refuses every socket, and a
 * check that all of it holds. The same filter as Zveltio's (its ADR 0023),
 * whose reasons are kept below with the table.
 */
import { readFileSync } from 'node:fs';

/*
 * An allowlist on the socket calls, not a deny-list of families: a filter
 * that refused only the internet families was passed by `socket(AF_SMC)`,
 * which falls back to TCP (measured by Zveltio). So:
 *   - `socket` and `io_uring_setup/enter/register` fail with EACCES for every
 *     family (io_uring opens sockets of its own);
 *   - `socketpair` fails the same way except for an AF_UNIX stream pair, which
 *     reaches nothing outside the process (a datagram pair could `sendto` the
 *     host's datagram sockets); Bun pipes through one;
 *   - on x86_64 the x32 range (`nr | 0x40000000`) fails the same way;
 *   - any other architecture (i386, AArch32) ends the process.
 * The process needs no socket of its own: its channel to the program was
 * opened before it started. A `struct sock_filter` is { u16 code, u8 jt,
 * u8 jf, u32 k }, little-endian on both architectures.
 */
const AUDIT_ARCH = { x64: 0xc000003e, arm64: 0xc00000b7 } as const;
// socket, io_uring_setup, io_uring_enter, io_uring_register; then ptrace, process_vm_readv,
// process_vm_writev and pidfd_getfd (ADR 0117 d8): no reading, writing or holding another process,
// even one of the same user, whatever the kernel's own ptrace setting.
const DENIED_NR = { x64: [41, 425, 426, 427, 101, 310, 311, 438], arm64: [198, 425, 426, 427, 117, 270, 271, 438] } as const;
/** ptrace and process_vm_readv, by architecture: what the check after the filter asks. */
export const TRACE_NR = { x64: { ptrace: 101, readv: 310 }, arm64: { ptrace: 117, readv: 270 } } as const;
const SOCKETPAIR_NR = { x64: 53, arm64: 199 } as const;
const SECCOMP_NR = { x64: 317, arm64: 277 } as const;
const AF_UNIX = 1;
const SOCK_STREAM = 1;
const SOCK_TYPE_MASK = 0xf;
const X32_SYSCALL_BIT = 0x40000000;
const LD_W_ABS = 0x20;
const JEQ_K = 0x15;
const JGE_K = 0x35;
const AND_K = 0x54;
const RET_K = 0x06;
const SECCOMP_DATA_NR = 0;
const SECCOMP_DATA_ARCH = 4;
const SECCOMP_DATA_ARG0 = 16;
const SECCOMP_DATA_ARG1 = 24;
const RET_KILL_PROCESS = 0x80000000;
const RET_EACCES = 0x00050000 | 13;
const RET_ALLOW = 0x7fff0000;

/** The filter, as the kernel reads it. */
export function socketBanFilter(arch: string = process.arch): Uint8Array {
  if (arch !== 'x64' && arch !== 'arm64') throw new Error(`no socket ban for the ${arch} architecture`);
  const deny = [RET_K, 0, 0, RET_EACCES] as const;
  const prog: (readonly [number, number, number, number])[] = [
    [LD_W_ABS, 0, 0, SECCOMP_DATA_ARCH],
    [JEQ_K, 1, 0, AUDIT_ARCH[arch]],
    [RET_K, 0, 0, RET_KILL_PROCESS],
    [LD_W_ABS, 0, 0, SECCOMP_DATA_NR],
  ];
  if (arch === 'x64') prog.push([JGE_K, 0, 1, X32_SYSCALL_BIT], deny);
  for (const nr of DENIED_NR[arch]) prog.push([JEQ_K, 0, 1, nr], deny);
  prog.push(
    [JEQ_K, 0, 7, SOCKETPAIR_NR[arch]],
    [LD_W_ABS, 0, 0, SECCOMP_DATA_ARG0],
    [JEQ_K, 0, 4, AF_UNIX],
    [LD_W_ABS, 0, 0, SECCOMP_DATA_ARG1],
    [AND_K, 0, 0, SOCK_TYPE_MASK],
    [JEQ_K, 0, 1, SOCK_STREAM],
    [RET_K, 0, 0, RET_ALLOW],
    deny,
  );
  prog.push([RET_K, 0, 0, RET_ALLOW]);
  const out = new DataView(new ArrayBuffer(prog.length * 8));
  prog.forEach(([code, jt, jf, k], i) => {
    out.setUint16(i * 8, code, true);
    out.setUint8(i * 8 + 2, jt);
    out.setUint8(i * 8 + 3, jf);
    out.setUint32(i * 8 + 4, k, true);
  });
  return new Uint8Array(out.buffer);
}

/** The lines of `/proc/self/status` this needs, by name. */
function status(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync('/proc/self/status', 'utf8').split('\n')) {
    const at = line.indexOf(':');
    if (at > 0) out[line.slice(0, at)] = line.slice(at + 1).trim();
  }
  return out;
}

/** The capabilities a process holds, from `/proc/self/status`. */
export function capabilities(read: () => Record<string, string> = status): { effective: bigint; permitted: bigint } {
  const s = read();
  return { effective: BigInt(`0x${s.CapEff ?? '0'}`), permitted: BigInt(`0x${s.CapPrm ?? '0'}`) };
}

const CAP_SETGID = 6n;
const CAP_SETUID = 7n;

/** Whether this process may start another under a user of its own: root, or given CAP_SETUID and CAP_SETGID (the container's entrypoint does). */
export function maySwitchUser(read: () => Record<string, string> = status): boolean {
  if (process.platform !== 'linux') return false;
  try {
    const { effective } = capabilities(read);
    return ((effective >> CAP_SETUID) & 1n) === 1n && ((effective >> CAP_SETGID) & 1n) === 1n;
  } catch {
    return false;
  }
}

/** The user an extension's process runs as: one of its own, the same each time, outside the users a system makes. */
export const EXTENSION_UID_BASE = 200_000;
export function extensionUid(name: string): number {
  // FNV-1a, folded into 65,536 users.
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name)) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
  return EXTENSION_UID_BASE + (hash % 65_536);
}

/** What `confine` asks of the kernel: libc's, or a test's stand-in. */
export interface Kernel {
  /** PR_SET_NO_NEW_PRIVS; 0 when set. */
  noNewPrivs(): number;
  /** The filter on every thread; 0 when set, a thread id when one refused, -errno otherwise. */
  seccomp(filter: Uint8Array): number;
  /** A stream socket of the family; a descriptor, or below 0. */
  socket(family: number): number;
  /** io_uring_setup; a descriptor, or below 0. */
  ioUring(): number;
  /** process_vm_readv of a few bytes of this process's own memory; the bytes read, or below 0 (ADR 0117 d8). */
  readMemory(): number;
  getuid(): number;
  capabilities(): { effective: bigint; permitted: bigint };
}

/** The kernel, through glibc. */
export function libc(arch: 'x64' | 'arm64'): Kernel {
  const { dlopen, FFIType: T, ptr, read } = require('bun:ffi') as typeof import('bun:ffi');
  const { symbols: c } = dlopen('libc.so.6', {
    prctl: { args: [T.i32, T.u64, T.u64, T.u64, T.u64], returns: T.i32 },
    syscall: { args: [T.i64, T.i64, T.i64, T.ptr], returns: T.i64 },
    socket: { args: [T.i32, T.i32, T.i32], returns: T.i32 },
    getuid: { returns: T.u32 },
    __errno_location: { returns: T.ptr },
  });
  const errno = (): number => read.i32(c.__errno_location() as never, 0);
  // The same syscall with the six arguments process_vm_readv takes.
  const { symbols: v } = dlopen('libc.so.6', { syscall: { args: [T.i64, T.i64, T.ptr, T.i64, T.ptr, T.i64, T.i64], returns: T.i64 } });
  return {
    noNewPrivs: () => c.prctl(38, 1, 0, 0, 0),
    seccomp: (filter) => {
      const prog = Buffer.from(filter);
      // struct sock_fprog { u16 len; struct sock_filter *filter; }
      const fprog = new BigUint64Array([BigInt(prog.length / 8), BigInt(ptr(prog))]);
      // seccomp(SECCOMP_SET_MODE_FILTER, SECCOMP_FILTER_FLAG_TSYNC): every thread Bun has started, and every one after.
      const set = Number(c.syscall(SECCOMP_NR[arch], 1, 1, ptr(fprog)));
      return set < 0 ? -errno() : set;
    },
    socket: (family) => c.socket(family, 1, 0),
    ioUring: () => Number(c.syscall(425, 1, 0, ptr(new Uint8Array(120)))),
    readMemory: () => {
      const from = new Uint8Array(8).fill(7);
      const into = new Uint8Array(8);
      // struct iovec { void *base; size_t len; }, one here and one "there", in this same process.
      const local = new BigUint64Array([BigInt(ptr(into)), 8n]);
      const remote = new BigUint64Array([BigInt(ptr(from)), 8n]);
      return Number(v.syscall(TRACE_NR[arch].readv, process.pid, ptr(local), 1, ptr(remote), 1, 0));
    },
    getuid: () => c.getuid(),
    capabilities: () => capabilities(),
  };
}

/**
 * Closes this process before it reads an extension's code: no new
 * privileges, the socket ban on every thread, then a check of what holds.
 * `uid` is the user it was started as, when the program chose one: then it
 * must hold no capability either. Answers why it could not, or null. Linux
 * only; it changes the process for good.
 */
export function confine(uid: number | null, options: { platform?: string; arch?: string; kernel?: (arch: 'x64' | 'arm64') => Kernel } = {}): string | null {
  const platform = options.platform ?? process.platform;
  const given = options.arch ?? process.arch;
  if (platform !== 'linux') return `${platform} has no socket ban`;
  const arch = given === 'x64' || given === 'arm64' ? given : null;
  if (!arch) return `no socket ban for the ${given} architecture`;
  try {
    const k = (options.kernel ?? libc)(arch);
    // Nothing this process starts gains a privilege.
    if (k.noNewPrivs() !== 0) return 'the kernel refused no_new_privs';
    const set = k.seccomp(socketBanFilter(arch));
    if (set !== 0) return `the kernel refused the seccomp filter (${set < 0 ? `errno ${-set}` : `thread ${set}`})`;
    // The check: nothing opens, whatever the family; the user is the one chosen, with no capability left.
    for (const [name, family] of [['AF_INET', 2], ['AF_INET6', 10], ['AF_SMC', 43], ['AF_UNIX', 1]] as const) {
      if (k.socket(family) >= 0) return `a socket of ${name} still opens`;
    }
    if (k.ioUring() >= 0) return 'io_uring still opens';
    if (k.readMemory() >= 0) return 'process_vm_readv still reads';
    if (uid === null) return null;
    const { effective, permitted } = k.capabilities();
    if (effective !== 0n || permitted !== 0n) return 'the process still holds capabilities';
    const now = k.getuid();
    if (now !== uid) return `the process runs as user ${now}, not ${uid}`;
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
