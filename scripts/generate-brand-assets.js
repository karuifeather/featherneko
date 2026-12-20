#!/usr/bin/env node
/**
 * Renders every brand PNG in assets/images from the SVG masters in assets/brand.
 *
 * - mark.svg        the feather mark (white, 1024 artboard)
 * - mark-small.svg  optical-size variant with wider cuts for 16-24px use
 * - background.svg  teal gradient behind the launcher icon
 *
 * Each placed mark is checked against the area Android guarantees to show
 * (adaptive-icon safe zone, splash-icon circle), so a geometry change that
 * would get clipped fails loudly instead of shipping.
 *
 * Usage: yarn brand:assets
 */

const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.resolve(__dirname, '..');
const BRAND_DIR = path.join(ROOT, 'assets/brand');
const OUT_DIR = path.join(ROOT, 'assets/images');

/** Artboard size of every SVG master. */
const ARTBOARD = 1024;

const COLORS = {
  white: '#ffffff',
  /** ACCENT.primary in src/constants/designTokens.ts */
  teal: '#4a7c7c',
  /** Light teal for the mark on the dark splash background */
  splashMark: '#9fd6cd',
};

/** Adaptive icon: 108dp canvas, only the central 66dp circle is guaranteed visible under any mask. */
const ADAPTIVE_SAFE_RADIUS = (ARTBOARD * (66 / 108)) / 2;

/**
 * Android 12+ splash: expo-splash-screen draws the image at `imageWidth` dp in a 288dp canvas and the
 * system crops to a 192dp circle. With imageWidth 200 the mark must stay within 96/200 of the image.
 */
const SPLASH_IMAGE_WIDTH_DP = 200;
const SPLASH_SAFE_RADIUS = ARTBOARD * (96 / SPLASH_IMAGE_WIDTH_DP);

function readSvg(name, color = COLORS.white) {
  const source = fs.readFileSync(path.join(BRAND_DIR, name), 'utf8');
  return Buffer.from(source.replace(/#ffffff/gi, color));
}

/** Renders an SVG master natively at `size` px (vector render, not an upscale). */
function rasterize(svg, size) {
  return sharp(svg, { density: (72 * size) / ARTBOARD })
    .resize(size, size)
    .png()
    .toBuffer();
}

async function rawAlpha(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}

/**
 * Bounding box, optical centre and farthest opaque pixel (from that centre) of a mark, in artboard units.
 * The optical centre sits halfway between the box centre and the ink centroid, so the heavy vane is
 * centred rather than the thin quill pulling the mark off balance.
 */
async function measureMark(name) {
  const scale = 2;
  const { data, width, height, channels } = await rawAlpha(await rasterize(readSvg(name), ARTBOARD * scale));
  let x0 = width;
  let y0 = height;
  let x1 = 0;
  let y1 = 0;
  let ink = 0;
  let sumX = 0;
  let sumY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * channels + 3];
      if (alpha > 8) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
      ink += alpha;
      sumX += alpha * (x + 0.5);
      sumY += alpha * (y + 0.5);
    }
  }
  const cx = ((x0 + x1) / 2 + sumX / ink) / 2;
  const cy = ((y0 + y1) / 2 + sumY / ink) / 2;
  let radius = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (data[(y * width + x) * channels + 3] > 8) {
        radius = Math.max(radius, Math.hypot(x + 0.5 - cx, y + 0.5 - cy));
      }
    }
  }
  return {
    x0: x0 / scale,
    y0: y0 / scale,
    x1: x1 / scale,
    y1: y1 / scale,
    cx: cx / scale,
    cy: cy / scale,
    radius: radius / scale,
  };
}

/**
 * Renders a mark centred on a transparent square canvas.
 * Size it either by `radius` (farthest point from centre, for circular safe zones)
 * or by `fit` (longest side of the bounding box, for tight crops).
 */
async function placeMark({ name = 'mark.svg', color = COLORS.white, canvas, radius, fit }) {
  const m = await measureMark(name);
  const k = radius ? radius / m.radius : fit / Math.max(m.x1 - m.x0, m.y1 - m.y0);
  const renderSize = Math.round(ARTBOARD * k);
  const left = Math.floor(m.x0 * k);
  const top = Math.floor(m.y0 * k);
  const width = Math.min(Math.ceil(m.x1 * k), renderSize) - left;
  const height = Math.min(Math.ceil(m.y1 * k), renderSize) - top;
  const mark = await sharp(await rasterize(readSvg(name, color), renderSize))
    .extract({ left, top, width, height })
    .png()
    .toBuffer();
  // Put the optical centre on the canvas centre, accounting for the integer crop.
  const offsetX = Math.round(canvas / 2 - (m.cx * k - left));
  const offsetY = Math.round(canvas / 2 - (m.cy * k - top));
  return sharp({
    create: { width: canvas, height: canvas, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([{ input: mark, left: offsetX, top: offsetY }])
    .png()
    .toBuffer();
}

/** Fails if any visible pixel lies outside `limit` px of the canvas centre. */
async function assertWithin(png, limit, label) {
  const { data, width, height, channels } = await rawAlpha(png);
  let farthest = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * channels + 3] > 8) {
        farthest = Math.max(farthest, Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2));
      }
    }
  }
  if (farthest > limit) {
    throw new Error(`${label}: mark reaches ${farthest.toFixed(1)}px from centre, limit is ${limit.toFixed(1)}px`);
  }
  return farthest;
}

async function write(name, png) {
  await fs.promises.writeFile(path.join(OUT_DIR, name), png);
  const { width, height, hasAlpha } = await sharp(png).metadata();
  console.log(`  ${name.padEnd(30)} ${width}x${height}${hasAlpha ? ' alpha' : ''}`);
}

async function main() {
  console.log('Rendering brand assets from assets/brand:');

  const background = await rasterize(readSvg('background.svg'), ARTBOARD);
  await write('android-icon-background.png', await sharp(background).removeAlpha().png().toBuffer());

  // Adaptive icon layers: the mark fills the safe circle with a small optical margin.
  const adaptiveRadius = ADAPTIVE_SAFE_RADIUS - 8;
  const foreground = await placeMark({ canvas: ARTBOARD, radius: adaptiveRadius });
  await assertWithin(foreground, ADAPTIVE_SAFE_RADIUS, 'android-icon-foreground.png');
  await write('android-icon-foreground.png', foreground);
  // Monochrome (themed icons) uses alpha only; same geometry so it matches the colour icon.
  await write('android-icon-monochrome.png', foreground);

  // Legacy / iOS / store icon: full bleed, no transparency. Slightly larger mark since nothing is masked away.
  const iconMark = await placeMark({ canvas: ARTBOARD, radius: 360 });
  const icon = await sharp(background)
    .composite([{ input: iconMark }])
    .flatten({ background: '#173b3e' })
    .removeAlpha()
    .png()
    .toBuffer();
  await write('icon.png', icon);

  // Android 12+ splash icon, drawn by expo-splash-screen at imageWidth dp.
  const splash = await placeMark({ canvas: ARTBOARD, radius: 440, color: COLORS.splashMark });
  await assertWithin(splash, SPLASH_SAFE_RADIUS, 'splash-icon.png');
  await write('splash-icon.png', splash);

  // Notification small icon: white on transparent (Android uses alpha only), 24dp at 4x.
  await write(
    'notification-icon.png',
    await placeMark({ name: 'mark-small.svg', canvas: 96, fit: 84 })
  );

  // Web favicon: rounded tile, small-size mark.
  const faviconSize = 48;
  const tileMask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${faviconSize}" height="${faviconSize}">` +
      `<rect width="${faviconSize}" height="${faviconSize}" rx="${faviconSize * 0.22}" fill="#fff"/></svg>`
  );
  const favicon = await sharp(await rasterize(readSvg('background.svg'), faviconSize))
    .composite([
      { input: await placeMark({ name: 'mark-small.svg', canvas: faviconSize, fit: 34 }) },
      { input: tileMask, blend: 'dest-in' },
    ])
    .png()
    .toBuffer();
  await write('favicon.png', favicon);

  // In-app header marks (src/components/header.tsx, overlay-header.tsx): tight crops so they fill a 32px box.
  await write('icon-brand.png', await placeMark({ canvas: 512, fit: 504, color: COLORS.teal }));
  await write('icon-brand-light.png', await placeMark({ canvas: 512, fit: 504 }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
