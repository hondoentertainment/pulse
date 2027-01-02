#!/usr/bin/env node
/**
 * Generate iOS & PWA PNG app icons from the Pulse brand mark SVG.
 * Uses `sharp` (already in devDependencies) so no browser or native tool is required.
 *
 * Outputs:
 *   public/icons/apple-touch-icon.png      (180x180 opaque iOS Home Screen icon)
 *   public/icons/ios-app-icon-1024.png     (1024x1024 opaque App Store / Xcode master)
 *   public/icons/icon-{72,96,128,144,152,192,384,512}.png
 *   public/icons/badge-72.png              (monochrome notification badge)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const OUT_DIR = join(__dirname, '..', 'public', 'icons');

mkdirSync(OUT_DIR, { recursive: true });

// Opaque dark Midnight Sapphire background (#0a0a0d) per Apple HIG (no alpha channel / no pre-rounded corners).
const ICON_SVG = Buffer.from(
  `
<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <radialGradient id="glow" cx="50%" cy="46%" r="54%">
      <stop offset="0%" stop-color="#73d1ff" stop-opacity="0.24" />
      <stop offset="55%" stop-color="#73d1ff" stop-opacity="0.06" />
      <stop offset="100%" stop-color="#0a0a0d" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="wave" x1="12%" y1="50%" x2="88%" y2="50%">
      <stop offset="0%" stop-color="#59c79e" />
      <stop offset="48%" stop-color="#73d1ff" />
      <stop offset="100%" stop-color="#fa598c" />
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="#0a0a0d" />
  <rect width="1024" height="1024" fill="url(#glow)" />
  <circle cx="512" cy="512" r="348" fill="none" stroke="#2e2e33" stroke-width="16" opacity="0.85" />
  <circle cx="512" cy="512" r="276" fill="none" stroke="#73d1ff" stroke-width="10" opacity="0.28" />
  <path
    d="M 192 528 L 324 528 L 392 372 L 486 672 L 574 316 L 650 568 L 708 468 L 832 528"
    fill="none"
    stroke="url(#wave)"
    stroke-width="48"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
  <circle cx="574" cy="316" r="28" fill="#73d1ff" />
</svg>
`.trim()
);

const BADGE_SVG = Buffer.from(
  `
<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">
  <path
    d="M 14 76 L 40 76 L 54 44 L 70 104 L 86 34 L 100 84 L 110 66 L 130 76"
    fill="none"
    stroke="#ffffff"
    stroke-width="12"
    stroke-linecap="round"
    stroke-linejoin="round"
  />
</svg>
`.trim()
);

const MANIFEST_SIZES = [72, 96, 128, 144, 152, 192, 384, 512];

async function main() {
  for (const size of MANIFEST_SIZES) {
    await sharp(ICON_SVG)
      .resize(size, size)
      .flatten({ background: '#0a0a0d' })
      .png({ compressionLevel: 9 })
      .toFile(join(OUT_DIR, `icon-${size}.png`));
  }

  await sharp(ICON_SVG)
    .resize(180, 180)
    .flatten({ background: '#0a0a0d' })
    .png({ compressionLevel: 9 })
    .toFile(join(OUT_DIR, 'apple-touch-icon.png'));

  await sharp(ICON_SVG)
    .resize(1024, 1024)
    .flatten({ background: '#0a0a0d' })
    .png({ compressionLevel: 9 })
    .toFile(join(OUT_DIR, 'ios-app-icon-1024.png'));

  await sharp(BADGE_SVG)
    .resize(72, 72)
    .png({ compressionLevel: 9 })
    .toFile(join(OUT_DIR, 'badge-72.png'));

  console.log(`Generated ${MANIFEST_SIZES.length + 3} icons in ${OUT_DIR}`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
