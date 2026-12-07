/** What the Worker takes from Cloudflare's own modules (ADR 0116), said here so nothing is installed for it. */
declare module 'cloudflare:sockets' {
  export interface Socket {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    opened: Promise<unknown>;
    closed: Promise<void>;
    close(): Promise<void>;
    startTls(): Socket;
  }
  export function connect(address: { hostname: string; port: number }, options?: { secureTransport?: 'off' | 'on' | 'starttls'; allowHalfOpen?: boolean }): Socket;
}

declare module 'cloudflare:workers' {
  export class RpcTarget {}
  export class WorkerEntrypoint<Env = unknown> {
    protected ctx: { props: Record<string, unknown>; waitUntil(promise: Promise<unknown>): void; exports: Record<string, (options: { props: Record<string, unknown> }) => unknown> };
    protected env: Env;
  }
}
