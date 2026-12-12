// Copies browser assets from node_modules into public/vendor so they are served
// from our own origin (no CDN; works with the strict Content-Security-Policy).
// Runs automatically after `npm install` (postinstall).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const files: [string, string][] = [
  ['node_modules/html5-qrcode/html5-qrcode.min.js', 'public/vendor/html5-qrcode.min.js'],
  ['node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'public/vendor/fonts/inter-latin-wght-normal.woff2'],
  ['node_modules/@fontsource/poppins/files/poppins-latin-500-normal.woff2', 'public/vendor/fonts/poppins-latin-500-normal.woff2'],
  ['node_modules/@fontsource/poppins/files/poppins-latin-600-normal.woff2', 'public/vendor/fonts/poppins-latin-600-normal.woff2'],
  ['node_modules/@fontsource/poppins/files/poppins-latin-700-normal.woff2', 'public/vendor/fonts/poppins-latin-700-normal.woff2'],
];

for (const [from, to] of files) {
  const src = path.join(root, from);
  if (!fs.existsSync(src)) {
    console.warn(`[vendor] missing ${from} (skipped)`);
    continue;
  }
  const dest = path.join(root, to);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
console.log('[vendor] browser assets copied to public/vendor');
