import fs from 'node:fs';
import path from 'node:path';

// the report's print-only copy: its shots inline as data: URIs (a file:// picture taints a canvas) and a script that swaps each for a
// JPEG, one at a time so only one is decoded at full size. A picture that won't decode, or would come out taller than a canvas
// can be (16384 px), prints from its own file as before.
const SHRINK_W = 1400, SHRINK_MAX = 150e6;
const shrinkShots = async w => {
  for (const img of document.querySelectorAll('img[data-src]')) {
    try {
      const pic = new Image(); pic.src = img.dataset.src; await pic.decode();
      const k = Math.min(1, w / pic.naturalWidth), c = document.createElement('canvas');
      c.width = Math.round(pic.naturalWidth * k); c.height = Math.max(1, Math.round(pic.naturalHeight * k));
      if (c.height > 16000) throw 0;
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(pic, 0, 0, c.width, c.height);
      img.src = c.toDataURL('image/jpeg', .8); await img.decode(); c.width = 0;
    } catch { img.src = img.dataset.file; await img.decode().catch(() => {}); }
    img.removeAttribute('data-src');
  }
  return true;
};
const imageType = b => b.subarray(0, 4).toString('latin1') === '\x89PNG' ? 'png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
export function writePrintCopy(out, html, dir) {
  const parts = html.split(/<img src="(shots\/[^"]+)">/), file = src => path.join(dir, decodeURIComponent(src)); // text, picture, text, …
  const size = parts.reduce((n, x, i) => n + (i % 2 ? fs.statSync(file(x)).size : 0), 0);
  if (size > SHRINK_MAX) throw new Error(`${Math.round(size / 1e6)} MB of pictures is too much to shrink`);
  fs.writeFileSync(out, '');
  parts.forEach((x, i) => {
    if (!(i % 2)) return fs.appendFileSync(out, x);
    const b = fs.readFileSync(file(x)), type = imageType(b);
    fs.appendFileSync(out, type ? `<img data-file="${x}" data-src="data:image/${type};base64,${b.toString('base64')}">` : `<img src="${x}">`);
  });
  fs.appendFileSync(out, `<script>const shrunk = (${shrinkShots})(${SHRINK_W})</script>`);
}
