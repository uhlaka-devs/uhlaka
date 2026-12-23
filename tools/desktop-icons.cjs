/**
 * The desktop app's icons (ADR 0087 d2), drawn from the mark in `brand/` and
 * kept in the repository: run again only when the mark changes. Windows' .ico
 * and macOS's .icns are both PNGs behind a table of contents. Needs Playwright.
 *
 *   node tools/desktop-icons.cjs
 */
const { chromium } = require('playwright');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const folder = join(root, 'desktop', 'icons');
const svg = readFileSync(join(root, 'brand', 'uhlaka-icon-16.svg'), 'utf8');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  /** `inset`: the empty border macOS leaves round an app's icon. */
  const draw = async (size, inset = 0) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0;background:none}svg{display:block;box-sizing:border-box;width:${size}px;height:${size}px;padding:${Math.round(size * inset)}px}</style>${svg}`);
    return page.screenshot({ omitBackground: true });
  };
  const ico = await Promise.resolve([16, 32, 48, 256]).then(async (sizes) => {
    const pictures = [];
    for (const size of sizes) pictures.push({ size, bytes: await draw(size) });
    const head = Buffer.alloc(6 + 16 * pictures.length);
    head.writeUInt16LE(1, 2);
    head.writeUInt16LE(pictures.length, 4);
    let at = head.length;
    pictures.forEach(({ size, bytes }, i) => {
      const entry = 6 + 16 * i;
      head.writeUInt8(size % 256, entry);
      head.writeUInt8(size % 256, entry + 1);
      head.writeUInt16LE(1, entry + 4);
      head.writeUInt16LE(32, entry + 6);
      head.writeUInt32LE(bytes.length, entry + 8);
      head.writeUInt32LE(at, entry + 12);
      at += bytes.length;
    });
    return Buffer.concat([head, ...pictures.map((p) => p.bytes)]);
  });
  const parts = [];
  for (const [kind, size] of [['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024]]) {
    const bytes = await draw(size, 0.09);
    const head = Buffer.alloc(8);
    head.write(kind, 'latin1');
    head.writeUInt32BE(bytes.length + 8, 4);
    parts.push(head, bytes);
  }
  const whole = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.write('icns', 'latin1');
  head.writeUInt32BE(whole.length + 8, 4);
  writeFileSync(join(folder, 'uhlaka.ico'), ico);
  writeFileSync(join(folder, 'uhlaka.icns'), Buffer.concat([head, whole]));
  writeFileSync(join(folder, 'uhlaka.png'), await draw(256));
  writeFileSync(join(folder, 'tray.png'), await draw(44));
  await browser.close();
})();
