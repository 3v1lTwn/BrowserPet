import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve('extension/icons');
fs.mkdirSync(outDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makePawPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const blobs = [
    { cx: 0.50, cy: 0.62, rx: 0.24, ry: 0.20 },
    { cx: 0.25, cy: 0.42, rx: 0.10, ry: 0.12 },
    { cx: 0.42, cy: 0.29, rx: 0.10, ry: 0.12 },
    { cx: 0.58, cy: 0.29, rx: 0.10, ry: 0.12 },
    { cx: 0.75, cy: 0.42, rx: 0.10, ry: 0.12 }
  ];

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    const ny = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size;
      const dxC = nx - 0.5;
      const dyC = ny - 0.5;
      const inBg = Math.hypot(dxC, dyC) <= 0.47;
      let inPaw = false;
      for (const b of blobs) {
        const d = ((nx - b.cx) / b.rx) ** 2 + ((ny - b.cy) / b.ry) ** 2;
        if (d <= 1) { inPaw = true; break; }
      }
      const o = rowOff + 1 + x * 4;
      if (inPaw) {
        raw[o] = 255; raw[o + 1] = 247; raw[o + 2] = 235; raw[o + 3] = 255;
      } else if (inBg) {
        raw[o] = 245; raw[o + 1] = 158; raw[o + 2] = 11; raw[o + 3] = 255;
      } else {
        raw[o] = 0; raw[o + 1] = 0; raw[o + 2] = 0; raw[o + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

for (const s of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `icon-${s}.png`), makePawPng(s));
}
console.log('Generated extension icons (16, 32, 48, 128).');
