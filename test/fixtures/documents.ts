/** Documents' bytes as the library reads them (ADR 0046, ADR 0169), for tests. */

/**
 * An OLE2 compound file of 512-byte sectors (ADR 0169 d7): the allocation table
 * in sector 0, then the directory, over as many sectors as `names` asks (four
 * entries each), chained in that table. The first entry is the root.
 */
export const ole = (...names: string[]): Uint8Array<ArrayBuffer> => {
  const entries = ['Root Entry', ...names];
  const dirSectors = Math.ceil(entries.length / 4);
  const out = new Uint8Array(512 * (2 + dirSectors));
  const view = new DataView(out.buffer);
  out.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(0x1a, 0x3e, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true);
  view.setUint32(0x30, 1, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i === 0 ? 0 : 0xffffffff, true);
  const fat = 512;
  for (let i = 0; i < 128; i++) view.setUint32(fat + i * 4, 0xffffffff, true);
  view.setUint32(fat, 0xfffffffd, true);
  for (let d = 0; d < dirSectors; d++) view.setUint32(fat + (1 + d) * 4, d === dirSectors - 1 ? 0xfffffffe : 2 + d, true);
  entries.forEach((name, i) => {
    const at = 1024 + i * 128;
    for (let c = 0; c < name.length; c++) view.setUint16(at + c * 2, name.charCodeAt(c), true);
    view.setUint16(at + 0x40, (name.length + 1) * 2, true);
    out[at + 0x42] = i === 0 ? 5 : 2;
  });
  return out;
};

/** A small PDF, different for each `n`. */
export const pdfBytes = (n: number | string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`%PDF-1.7\n% ${n}\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n`);

/** An Excel file from before 2007, different for each `n`: one more sector, unread, holds the number. */
export const xlsBytes = (n: number): Uint8Array<ArrayBuffer> => {
  const base = ole('Workbook', '\x05SummaryInformation');
  const out = new Uint8Array(base.length + 512);
  out.set(base);
  new DataView(out.buffer).setUint32(base.length, n, true);
  return out;
};
