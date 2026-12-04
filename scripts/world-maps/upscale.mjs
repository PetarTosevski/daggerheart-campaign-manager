/**
 * node scripts/world-maps/upscale.mjs --upscaler <realesrgan-ncnn-vulkan(.exe)> --out <dir>
 *   [--work <dir>] [--only <frameId,...>] [--tile <px>] [--no-compare] [--reuse-work] [--score-only] [--review <dir>]
 *
 * Plan world-map-hd, tracer WM1: upscales the ten built-in world maps (WORLD_MAPS in src/lib/world/map-state.ts, the
 * 1x art in public/design-assets/<asset>.jpg) offline with Real-ESRGAN. The user: "attempt not to change any details
 * on the map, just increase the quality". So: no sharpening, no denoise, no filter beyond the model.
 *
 * - Witherwild (1553 x 1193) goes 4x: two 2x passes of realesr-animevideov3 (the default file). For comparison it is
 *   also run once through realesrgan-x4plus (native 4x) and once through realesr-animevideov3's own x4 weights; those
 *   land in <out>/variants/. USER DECISION 2026-12-04: the committed Witherwild file is the x4plus variant
 *   (<out>/variants/<asset>@4x.x4plus.jpg, copied to public/design-assets/hd/<asset>@4x.jpg), not the two-pass file.
 * - The other nine (about 3169 x 2418) go 2x with realesr-animevideov3.
 * - Output: <out>/<asset>@<n>x.jpg, JPEG quality 90 (sharp, 4:2:0 like the originals), plus <out>/fidelity.json.
 * - Fidelity: each written JPEG is decoded, brought back to the original size with sharp lanczos3, and compared with
 *   the original: PSNR over RGB and SSIM on luma (Gaussian 11 x 11 window, sigma 1.5, the usual constants). For
 *   scale, the same numbers are printed for a plain lanczos3 enlargement taken back down (the "baseline").
 * - --review <dir>: writes side-by-side PNG crops (original lanczos3-enlarged | upscaled, at 100 % of the large size)
 *   of labels, compass/legend, coasts and borders for the maps in REVIEW_CROPS, and an index.html with captions and
 *   the fidelity table. Reads the files already in --out (run after an upscale).
 * - --reuse-work: skip an upscaler run whose output folder in --work already holds every image (resume after a stop).
 * - --score-only: skip the upscaler and rescore the files already in --out.
 *
 * The upscaler runs as in scripts/srd/upscale.mjs (HD2): one invocation per folder (the model loads once), Windows
 * .exe paths through `wslpath -w`, stderr checked for "failed"/"error" lines (the tool exits 0 when the GPU fails),
 * --tile default 128 (the auto size lost the Vulkan device on the Intel Arc 140T in HD3). Killing node under WSL does
 * not stop the Windows process: end it with `taskkill.exe /F /IM realesrgan-ncnn-vulkan.exe`. That helper is not
 * reused directly because it always brings its result to 2x; here a 4x result must stay 4x.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import sharp from "sharp";

const ROOT = resolve(import.meta.dirname, "../..");
const QUALITY = 90;

/** Mirrors WORLD_MAPS (asset ids and 1x sizes); checked against the files on disk at start. */
export const MAPS = {
  witherwild: { asset: "30e1f9055a3fb07f7b9757744ff252b7", factor: 4 },
  "five-banners-burning": { asset: "0324f5cce8dd7ddafaab98afb1e52c35", factor: 2 },
  "beast-feast": { asset: "2b3cd581f42bb8f5d57baaad854f8fce", factor: 2 },
  "age-of-umbra": { asset: "37022de6c1f227e428f30404da54273d", factor: 2 },
  motherboard: { asset: "cededc1a7d491b939156e45165bff355", factor: 2 },
  "colossus-of-the-drylands": { asset: "9b5f07cc6f1d2e9889c4121f2f3f03a5", factor: 2 },
  "castle-high": { asset: "0b1a7dc08df5c136255e0f50a5101e7f", factor: 2 },
  "reign-of-the-weredragon": { asset: "88ea2d92a5d4d6e732ffe14114d5ab2d", factor: 2 },
  "dark-heart-of-andaluria": { asset: "05b31ac534fcba6a871f8dc1b9128e34", factor: 2 },
  "journey-to-horizon": { asset: "b39beec08ef477314e2eb8bc801bcb56", factor: 2 },
};

/** Witherwild's comparison variants (file suffix -> how it is made). The default is the two-pass animevideov3. */
const WITHERWILD_VARIANTS = {
  x4plus: { model: "realesrgan-x4plus", scale: 4 },
  "anime-x4": { model: "realesr-animevideov3", scale: 4 },
};

/**
 * Review crops, as fractions of the map (x, y, w, h of the 1x image), with what each one shows. Picked by eye from
 * downsized previews of the originals.
 */
export const REVIEW_CROPS = {
  witherwild: [
    { slug: "title", box: [0.02, 0.015, 0.09, 0.06], caption: "Title lettering" },
    { slug: "legend", box: [0.09, 0.135, 0.09, 0.08], caption: "Legend box: small italic place names, frame lines" },
    { slug: "haven-castle", box: [0.5, 0.33, 0.09, 0.09], caption: "Haven's castle: fine architectural line work" },
    { slug: "border-label", box: [0.74, 0.4, 0.09, 0.09], caption: "HAVEN letter N, dashed border, cliffs" },
    { slug: "lake-coast", box: [0.55, 0.62, 0.09, 0.09], caption: "Lake shoreline and forest hatching" },
    { slug: "sea-islands", box: [0.55, 0.07, 0.09, 0.09], caption: "Coastline, small islands, sea wave texture" },
    { slug: "wewick", box: [0.53, 0.7, 0.09, 0.08], caption: "FANEWICK letter W over terrain" },
  ],
  "five-banners-burning": [
    { slug: "title", box: [0.01, 0.005, 0.12, 0.05], caption: "Title lettering" },
    { slug: "legend", box: [0.07, 0.83, 0.12, 0.07], caption: "Legend box: small italic place names" },
    { slug: "polaris", box: [0.35, 0.13, 0.11, 0.1], caption: "POLARIS letters, castles, dotted road" },
    { slug: "hilltop", box: [0.62, 0.3, 0.1, 0.08], caption: "HILLTOP letters, rivers" },
    { slug: "ships-coast", box: [0.73, 0.63, 0.1, 0.1], caption: "Ships, islets and coastline" },
    { slug: "sea-route", box: [0.3, 0.72, 0.1, 0.09], caption: "Dotted sea route, island coast" },
  ],
  "age-of-umbra": [
    { slug: "cinnabar", box: [0.61, 0.41, 0.08, 0.07], caption: "Small label CINNABAR QUARTER over buildings" },
    { slug: "ashcall", box: [0.5, 0.58, 0.08, 0.07], caption: "Small label ASHCALL QUARTER" },
    { slug: "aveidoora", box: [0.9, 0.71, 0.09, 0.07], caption: "Small label JUNGLES OF AVEIDOORA, GRIEFCLEFT letters" },
    { slug: "okros", box: [0.11, 0.31, 0.08, 0.1], caption: "OKROS label and ring marker" },
    { slug: "legend", box: [0.05, 0.82, 0.12, 0.07], caption: "Legend box: small italic place names" },
    { slug: "coast", box: [0.2, 0.48, 0.09, 0.08], caption: "Coastline with ripple lines" },
  ],
  "castle-high": [
    { slug: "corner-store", box: [0.31, 0.2, 0.1, 0.06], caption: "Thin spaced label THE CORNER STORE" },
    { slug: "faint-island", box: [0.63, 0.13, 0.09, 0.11], caption: "Faint background island (low contrast, easy to lose)" },
    { slug: "cloud-nine", box: [0.6, 0.29, 0.09, 0.1], caption: "CLOUD NINE DINER label and dense line work" },
  ],
  "journey-to-horizon": [
    { slug: "compass", box: [0.88, 0.8, 0.12, 0.2], caption: "Compass rose and N" },
    { slug: "scale-text", box: [0.79, 0.78, 0.1, 0.06], caption: "Scale text (1 HEX = APPROX. 24 MILES) and footer" },
    { slug: "marrogate", box: [0, 0.89, 0.08, 0.07], caption: "MARROGATE label and icon" },
    { slug: "horizon", box: [0.88, 0.03, 0.08, 0.09], caption: "HORIZON label and tower" },
    { slug: "hex-coast", box: [0.08, 0.18, 0.1, 0.1], caption: "Hex grid lines and coastline" },
    { slug: "river-delta", box: [0.38, 0.73, 0.08, 0.09], caption: "River delta and settlement icons" },
  ],
};

const originalPath = (asset) => join(ROOT, "public/design-assets", `${asset}.jpg`);
const outName = (asset, factor, variant) => (variant ? `variants/${asset}@${factor}x.${variant}.jpg` : `${asset}@${factor}x.jpg`);

const isWslExe = (exe) => exe.toLowerCase().endsWith(".exe") && process.platform === "linux";
const winPath = (p) => execFileSync("wslpath", ["-w", p], { encoding: "utf8" }).trim();

/** One run of the upscaler over a folder of PNGs. Returns the seconds it took. */
function runModel({ exe, inDir, outDir, model, scale, tile, timeoutMs, reuseWork }) {
  if (reuseWork && existsSync(outDir) && readdirSync(inDir).every((f) => existsSync(join(outDir, f)))) {
    console.error(`${model} x${scale}: reusing ${outDir}`);
    return undefined;
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const p = isWslExe(exe) ? winPath : (x) => x;
  const args = ["-i", p(inDir), "-o", p(outDir), "-n", model, "-s", String(scale), "-f", "png"];
  if (tile) args.push("-t", String(tile));
  const started = Date.now();
  const run = spawnSync(exe, args, { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: timeoutMs });
  if (run.error) {
    if (isWslExe(exe)) spawnSync("taskkill.exe", ["/F", "/IM", exe.split("/").at(-1)], { stdio: "ignore" });
    throw run.error;
  }
  const failures = (run.stderr ?? "").split(/\r?\n/).filter((l) => /failed|error/i.test(l));
  if (run.status !== 0 || failures.length > 0) {
    throw new Error(`${exe} exited ${run.status} with ${failures.length} failure lines, e.g. ${failures[0] ?? "(none)"}`);
  }
  const s = (Date.now() - started) / 1000;
  console.error(`${model} x${scale}: ${inDir} -> ${outDir} in ${s.toFixed(1)} s`);
  return s;
}

/** Writes each source as a PNG (lossless input for the tool) named <key>.png into a fresh folder. */
async function stage(dir, sources) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const [key, input] of sources) await sharp(input).removeAlpha().png().toFile(join(dir, `${key}.png`));
}

/** Encodes the tool's PNG to the output JPEG, checking its size. */
async function writeJpeg(png, file, width, height) {
  mkdirSync(join(file, ".."), { recursive: true });
  const info = await sharp(png).removeAlpha().jpeg({ quality: QUALITY, chromaSubsampling: "4:2:0" }).toFile(file);
  if (info.width !== width || info.height !== height) {
    throw new Error(`${file}: ${info.width}x${info.height}, expected ${width}x${height}`);
  }
}

// --- fidelity ------------------------------------------------------------------------------------------------------

async function rgb(input, width, height) {
  let s = sharp(input).removeAlpha();
  if (width) s = s.resize(width, height, { fit: "fill", kernel: "lanczos3" });
  const { data, info } = await s.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw new Error(`expected 3 channels, got ${info.channels}`);
  return { data, width: info.width, height: info.height };
}

function psnr(a, b) {
  let se = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    se += d * d;
  }
  const mse = se / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

function luma({ data, width, height }) {
  const y = new Float32Array(width * height);
  for (let i = 0, j = 0; i < y.length; i++, j += 3) y[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  return y;
}

/** Separable Gaussian blur (11 taps, sigma 1.5, edges clamped). */
function blur(src, w, h) {
  const k = [];
  let sum = 0;
  for (let i = -5; i <= 5; i++) {
    const v = Math.exp(-(i * i) / (2 * 1.5 * 1.5));
    k.push(v);
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let t = -5; t <= 5; t++) acc += k[t + 5] * src[row + Math.min(w - 1, Math.max(0, x + t))];
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let acc = 0;
      for (let t = -5; t <= 5; t++) acc += k[t + 5] * tmp[Math.min(h - 1, Math.max(0, y + t)) * w + x];
      out[y * w + x] = acc;
    }
  }
  return out;
}

/** Mean SSIM of two luma planes (Wang et al. 2004, Gaussian window, K1 0.01, K2 0.03, L 255). */
function ssim(x, y, w, h) {
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const n = w * h;
  const xx = new Float32Array(n);
  const yy = new Float32Array(n);
  const xy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    xx[i] = x[i] * x[i];
    yy[i] = y[i] * y[i];
    xy[i] = x[i] * y[i];
  }
  const mx = blur(x, w, h);
  const my = blur(y, w, h);
  const sxx = blur(xx, w, h);
  const syy = blur(yy, w, h);
  const sxy = blur(xy, w, h);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const vx = sxx[i] - mx[i] * mx[i];
    const vy = syy[i] - my[i] * my[i];
    const cxy = sxy[i] - mx[i] * my[i];
    total += ((2 * mx[i] * my[i] + c1) * (2 * cxy + c2)) / ((mx[i] * mx[i] + my[i] * my[i] + c1) * (vx + vy + c2));
  }
  return total / n;
}

/** Scores a large file (or buffer) against the original: downscale with lanczos3, then PSNR (RGB) and SSIM (luma). */
async function score(original, large) {
  const back = await rgb(large, original.width, original.height);
  return { psnr: psnr(original.data, back.data), ssim: ssim(luma(original), luma(back), original.width, original.height) };
}

// --- review --------------------------------------------------------------------------------------------------------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

async function label(text, width) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="28"><rect width="100%" height="100%" fill="#111"/><text x="8" y="19" font-family="sans-serif" font-size="15" fill="#eee">${esc(text)}</text></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

/** Side by side at 100 % of the large size: the original enlarged with lanczos3, then each upscaled file. */
async function writeCrop(file, original, panels, factor, [fx, fy, fw, fh]) {
  const left = Math.round(fx * original.width * factor);
  const top = Math.round(fy * original.height * factor);
  const width = Math.round(fw * original.width * factor);
  const height = Math.round(fh * original.height * factor);
  const region = { left, top, width, height };
  const tiles = [];
  const enlarged = sharp(originalPath(original.asset)).resize(original.width * factor, original.height * factor, { fit: "fill", kernel: "lanczos3" });
  tiles.push({ name: `original, lanczos3 ${factor}x`, buf: await sharp(await enlarged.png().toBuffer()).extract(region).png().toBuffer() });
  for (const p of panels) tiles.push({ name: p.name, buf: await sharp(p.file).extract(region).png().toBuffer() });
  const gap = 6;
  const composite = [];
  tiles.forEach((t, i) => {
    composite.push({ input: t.buf, left: i * (width + gap), top: 28 });
  });
  for (let i = 0; i < tiles.length; i++) composite.push({ input: await label(tiles[i].name, width), left: i * (width + gap), top: 0 });
  await sharp({ create: { width: tiles.length * width + (tiles.length - 1) * gap, height: height + 28, channels: 3, background: "#000" } })
    .composite(composite)
    .png()
    .toFile(file);
}

async function review(dir, outDir, fidelity) {
  mkdirSync(dir, { recursive: true });
  const sections = [];
  for (const [frame, crops] of Object.entries(REVIEW_CROPS)) {
    const { asset, factor } = MAPS[frame];
    const meta = await sharp(originalPath(asset)).metadata();
    const original = { asset, width: meta.width, height: meta.height };
    const panels = [{ name: frame === "witherwild" ? "realesr-animevideov3 2x + 2x" : "realesr-animevideov3 2x", file: join(outDir, outName(asset, factor)) }];
    if (frame === "witherwild") {
      for (const [variant, v] of Object.entries(WITHERWILD_VARIANTS)) {
        const file = join(outDir, outName(asset, factor, variant));
        if (existsSync(file)) panels.push({ name: `${v.model} x${v.scale}`, file });
      }
    }
    const items = [];
    for (const [i, c] of crops.entries()) {
      const png = `${frame}-${String(i + 1).padStart(2, "0")}-${c.slug}.png`;
      await writeCrop(join(dir, png), original, panels, factor, c.box);
      items.push(`<figure><img src="${png}" alt="${esc(c.caption)}"><figcaption>${esc(frame)}: ${esc(c.caption)}</figcaption></figure>`);
      console.error(`review: ${png}`);
    }
    sections.push(`<section><h2>${esc(frame)} (${factor}x)</h2>${items.join("\n")}</section>`);
  }
  const rows = fidelity
    .map(
      (r) =>
        `<tr><td>${esc(r.frame)}</td><td>${esc(r.variant)}</td><td>${r.factor}x</td><td>${r.width} x ${r.height}</td><td>${(r.bytes / 1e6).toFixed(2)} MB</td><td>${r.psnr.toFixed(2)}</td><td>${r.ssim.toFixed(4)}</td><td>${r.baseline.psnr.toFixed(2)}</td><td>${r.baseline.ssim.toFixed(4)}</td></tr>`,
    )
    .join("\n");
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>World map HD: review crops (WM1)</title>
<style>
body{background:#1a1a1a;color:#ddd;font:15px/1.45 system-ui,sans-serif;margin:24px}
h1,h2{font-weight:600}table{border-collapse:collapse;margin:12px 0 28px}td,th{border:1px solid #444;padding:4px 10px;text-align:right}
td:first-child,td:nth-child(2),th{text-align:left}figure{margin:0 0 28px}img{max-width:none;display:block;border:1px solid #333}
figcaption{margin-top:6px;color:#bbb}.note{max-width:70em;color:#bbb}
</style></head><body>
<h1>World map HD: review crops (tracer WM1)</h1>
<p class="note">Each crop is shown at 100 % of the large size (scroll sideways). Left: the original enlarged with plain
lanczos3 (what a 4K screen shows today, roughly). Right: the Real-ESRGAN output, as written (JPEG quality 90). Look for
changed letters in place names, warped compass lines, moved coastlines or invented strokes.</p>
<h2>Fidelity</h2>
<p class="note">Each large file brought back to the original size with lanczos3 and compared with the original. PSNR
over RGB in dB, SSIM on luma (Gaussian 11 x 11, sigma 1.5). Baseline: a plain lanczos3 enlargement taken back down the
same way. The baseline is not a ceiling: these maps carry fine hatching and wave texture near the pixel limit, which
a lanczos3 round trip softens, so a model that rebuilds that texture can score above it. A score far below the
baseline means the model changed the picture (redrawn lines, lost or invented texture).</p>
<table><tr><th>Map</th><th>Variant</th><th>Factor</th><th>Size (px)</th><th>File</th><th>PSNR</th><th>SSIM</th><th>Baseline PSNR</th><th>Baseline SSIM</th></tr>
${rows}
</table>
${sections.join("\n")}
</body></html>
`;
  writeFileSync(join(dir, "index.html"), html);
  console.error(`review: ${join(dir, "index.html")}`);
}

// --- main ----------------------------------------------------------------------------------------------------------

function parseArgs(argv) {
  const o = { tile: 128, compare: true, only: undefined, timeoutMs: 60 * 60 * 1000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--upscaler") o.exe = next();
    else if (a === "--out") o.out = resolve(next());
    else if (a === "--work") o.work = resolve(next());
    else if (a === "--only") o.only = next().split(",");
    else if (a === "--tile") o.tile = Number(next());
    else if (a === "--no-compare") o.compare = false;
    else if (a === "--reuse-work") o.reuseWork = true;
    else if (a === "--score-only") o.scoreOnly = true;
    else if (a === "--review") o.review = resolve(next());
    else throw new Error(`unknown argument ${a}`);
  }
  if (!o.out) throw new Error("--out <dir> is required");
  if (!o.exe && !o.scoreOnly && !o.review) throw new Error("--upscaler <exe> is required (or --score-only / --review)");
  return o;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const frames = Object.keys(MAPS).filter((f) => !o.only || o.only.includes(f));
  const work = o.work ?? join(o.out, "work");
  const originals = new Map();
  for (const f of frames) {
    const m = await sharp(originalPath(MAPS[f].asset)).metadata();
    originals.set(f, { asset: MAPS[f].asset, width: m.width, height: m.height, factor: MAPS[f].factor });
  }
  const timings = {};
  const time = (k, s) => {
    if (s !== undefined) timings[k] = s;
  };

  if (!o.scoreOnly && !(o.review && !o.exe)) {
    // Pass 1: every map, animevideov3 2x, one invocation.
    await stage(join(work, "p1-in"), frames.map((f) => [f, originalPath(MAPS[f].asset)]));
    time("animevideov3 2x, all maps", runModel({ ...o, inDir: join(work, "p1-in"), outDir: join(work, "p1-out"), model: "realesr-animevideov3", scale: 2 }));
    for (const f of frames) {
      const g = originals.get(f);
      if (g.factor === 2) await writeJpeg(join(work, "p1-out", `${f}.png`), join(o.out, outName(g.asset, 2)), g.width * 2, g.height * 2);
    }
    // 4x maps: a second animevideov3 2x pass on the first pass's lossless PNG.
    const fours = frames.filter((f) => originals.get(f).factor === 4);
    if (fours.length > 0) {
      await stage(join(work, "p2-in"), fours.map((f) => [f, join(work, "p1-out", `${f}.png`)]));
      time("animevideov3 2x, second pass", runModel({ ...o, inDir: join(work, "p2-in"), outDir: join(work, "p2-out"), model: "realesr-animevideov3", scale: 2 }));
      for (const f of fours) {
        const g = originals.get(f);
        await writeJpeg(join(work, "p2-out", `${f}.png`), join(o.out, outName(g.asset, 4)), g.width * 4, g.height * 4);
      }
      if (o.compare && fours.includes("witherwild")) {
        const g = originals.get("witherwild");
        const inDir = join(work, "ww-in");
        await stage(inDir, [["witherwild", originalPath(g.asset)]]);
        for (const [variant, v] of Object.entries(WITHERWILD_VARIANTS)) {
          const outDir = join(work, `v-${variant}`);
          time(`witherwild ${v.model} x${v.scale}`, runModel({ ...o, inDir, outDir, model: v.model, scale: v.scale }));
          await writeJpeg(join(outDir, "witherwild.png"), join(o.out, outName(g.asset, 4, variant)), g.width * 4, g.height * 4);
        }
      }
    }
  }

  const fidelity = [];
  for (const f of frames) {
    const g = originals.get(f);
    const original = await rgb(originalPath(g.asset));
    const base = await sharp(originalPath(g.asset)).resize(g.width * g.factor, g.height * g.factor, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
    const baseline = await score(original, base);
    const variants = [["default", outName(g.asset, g.factor)]];
    if (f === "witherwild") for (const v of Object.keys(WITHERWILD_VARIANTS)) variants.push([v, outName(g.asset, g.factor, v)]);
    for (const [variant, name] of variants) {
      const file = join(o.out, name);
      if (!existsSync(file)) continue;
      const s = await score(original, file);
      const row = { frame: f, asset: g.asset, variant, file: name, factor: g.factor, width: g.width * g.factor, height: g.height * g.factor, bytes: statSync(file).size, ...s, baseline };
      fidelity.push(row);
      console.log(`${f.padEnd(26)} ${variant.padEnd(8)} ${g.factor}x  PSNR ${s.psnr.toFixed(2)} dB  SSIM ${s.ssim.toFixed(4)}  (lanczos baseline ${baseline.psnr.toFixed(2)} / ${baseline.ssim.toFixed(4)})  ${(row.bytes / 1e6).toFixed(2)} MB`);
    }
  }
  mkdirSync(o.out, { recursive: true });
  const prev = existsSync(join(o.out, "fidelity.json")) ? JSON.parse(readFileSync(join(o.out, "fidelity.json"), "utf8")) : {};
  writeFileSync(join(o.out, "fidelity.json"), JSON.stringify({ quality: QUALITY, timings: { ...prev.timings, ...timings }, maps: fidelity }, null, 2) + "\n");
  if (o.review) await review(o.review, o.out, fidelity);
}

await main();
