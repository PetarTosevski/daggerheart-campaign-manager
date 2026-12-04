# TASK-WM1: Upscaled built-in world maps (Real-ESRGAN, review stage)

Status: Waiting for the user's review of the crops. Plan: `.omc/plans/world-map-hd.yaml`, tracer WM1 (bead
dcm-2heg.1, wave 1). User (2026-12-02): Witherwild 4x, the other nine 2x, Real-ESRGAN offline, crops first;
"attempt not to change any details on the map, just increase the quality".

This commit holds only the script and this report. No image asset and no `src/lib/world/map-hd.generated.json` yet:
those land after the user approves the crops and picks the Witherwild model.

## What was built
`scripts/world-maps/upscale.mjs`:
- Reads the ten maps from `public/design-assets/<asset>.jpg` (asset ids as in `WORLD_MAPS`), stages them as PNG
  (lossless input) and runs `realesrgan-ncnn-vulkan` once per folder, like `scripts/srd/upscale.mjs` (HD2): Windows
  `.exe` paths through `wslpath -w`, stderr checked for "failed"/"error" lines, `-t 128` by default (HD3), taskkill on
  a timeout. The HD2 helper is not imported because it always brings its result to 2x.
- Witherwild: two 2x passes of realesr-animevideov3 (the second on the first pass's PNG) as the default file, plus
  two comparison variants in `variants/`: realesrgan-x4plus (native 4x) and realesr-animevideov3's own x4 weights
  (one pass). The other nine: realesr-animevideov3 2x.
- Writes `<asset>@<n>x.jpg`, sharp JPEG quality 90, 4:2:0 like the originals. No sharpening, denoise or other filter.
- Fidelity per file: decode the written JPEG, lanczos3 back to the original size, PSNR over RGB and SSIM on luma
  (Gaussian 11 x 11, sigma 1.5, K1 0.01, K2 0.03), against the original. Also printed: the same numbers for a plain
  lanczos3 enlargement taken back down ("baseline"). Stored in `<out>/fidelity.json`.
- `--review <dir>`: side-by-side PNG crops at 100 % of the large size (original lanczos3-enlarged | each upscaled
  file) from `REVIEW_CROPS`, and an `index.html` with captions and the fidelity table.
- `--reuse-work` resumes after a stop (skips a model run whose output folder is complete); `--score-only` rescores.

## What was run
Binary: realesrgan-ncnn-vulkan v0.2.5.0 Windows release (`realesrgan-ncnn-vulkan-20220424-windows.zip` from the
xinntao/Real-ESRGAN GitHub releases), unpacked into its own folder in the session scratchpad, not in the repo. GPU:
Intel Arc 140T over Vulkan through WSL interop.

```
node scripts/world-maps/upscale.mjs --upscaler <scratchpad>/realesrgan-dl/bin/realesrgan-ncnn-vulkan.exe \
  --out <scratchpad>/wm1-out --work <scratchpad>/wm1-work --reuse-work --review <scratchpad>/wm1-review
```
(The first run stopped after pass 1 on a bug in the JPEG writer, since fixed; the second run reused pass 1.)

Timings (upscaler only):
| Run | Time |
| --- | --- |
| animevideov3 2x, all ten maps (pass 1) | 271 s |
| animevideov3 2x, Witherwild second pass (3106 x 2386 in) | 63 s |
| Witherwild realesrgan-x4plus 4x | 208 s |
| Witherwild animevideov3 x4 (one pass) | 42 s |

Scoring all twelve files and writing the 28 crops takes about 2 to 5 minutes on the CPU (peak RSS 0.8 GB).

## Fidelity and sizes
PSNR in dB, SSIM on luma; "base" is the lanczos3 round trip. The originals total 23.0 MB; the ten default large files
total 91.5 MB (Witherwild default 7.03 MB, or 5.09 MB with anime-x4).

| Map | Variant | Size (px) | File | PSNR | SSIM | Base PSNR | Base SSIM |
| --- | --- | --- | --- | --- | --- | --- | --- |
| witherwild | animevideov3 2x + 2x | 6212 x 4772 | 7.03 MB | 25.47 | 0.9034 | 33.03 | 0.9692 |
| witherwild | x4plus 4x | 6212 x 4772 | 9.63 MB | 27.06 | 0.8610 | 33.03 | 0.9692 |
| witherwild | animevideov3 x4 | 6212 x 4772 | 5.09 MB | 30.01 | 0.9438 | 33.03 | 0.9692 |
| five-banners-burning | animevideov3 2x | 6338 x 4836 | 9.33 MB | 26.91 | 0.9217 | 25.62 | 0.9224 |
| beast-feast | animevideov3 2x | 4836 x 6338 | 7.50 MB | 28.31 | 0.9415 | 26.58 | 0.9393 |
| age-of-umbra | animevideov3 2x | 6338 x 4836 | 11.15 MB | 26.02 | 0.9353 | 23.85 | 0.9167 |
| motherboard | animevideov3 2x | 6338 x 4836 | 10.12 MB | 25.79 | 0.9083 | 24.31 | 0.9127 |
| colossus-of-the-drylands | animevideov3 2x | 6338 x 4836 | 9.56 MB | 26.23 | 0.9003 | 24.51 | 0.9021 |
| castle-high | animevideov3 2x | 6314 x 4808 | 10.02 MB | 26.46 | 0.9130 | 27.01 | 0.9413 |
| reign-of-the-weredragon | animevideov3 2x | 4808 x 6314 | 8.28 MB | 28.03 | 0.9209 | 27.02 | 0.9322 |
| dark-heart-of-andaluria | animevideov3 2x | 6314 x 4808 | 10.42 MB | 25.60 | 0.9399 | 24.39 | 0.9323 |
| journey-to-horizon | animevideov3 2x | 6800 x 4456 | 8.08 MB | 28.77 | 0.9322 | 29.29 | 0.9297 |

Reading the numbers: the absolute PSNR is low for every file, the lanczos round trip included, because these maps
are covered in hatching and wave texture close to the pixel limit, which any resize softens. The baseline is
therefore not a ceiling (the 2x outputs beat it on most maps). What matters is the gap: on the nine 2x maps the model
lands within about 0.03 SSIM of the baseline, often above it; Witherwild's two-pass file falls 7.6 dB / 0.066 SSIM
below, x4plus 0.108 SSIM below, the single-pass x4 3 dB / 0.025 below. A threshold that matches the crops: SSIM no
more than 0.03 below the baseline (the plan's acceptance threshold; to be confirmed by the user).

## What the crops show (checked by eye at 100 %)
Nine 2x maps (realesr-animevideov3 2x): faithful. Place names, the legend's small italics, the Journey to Horizon
compass rose and scale text, hex grid lines, ships, islets and coastlines keep their shapes; no letter is warped or
changed. Lines come out slightly darker and crisper, the JPEG grain and paper speckle are gone. One visible change:
on Castle High (and less so on the others) the faint background wave lines are strengthened into clearly drawn dark
lines, so the sky/sea texture reads heavier than in the original. That is Castle High's SSIM drop.

Witherwild (4x):
- animevideov3 2x + 2x (the plan's default): changes detail. Line work is thickened and redrawn: Haven's castle turns
  into blobby, abstract shapes, the paper texture and soft hatching vanish into flat fills, the legend's letters get
  heavier. The second pass amplifies the first pass's artefacts.
- realesrgan-x4plus: changes detail the most: it invents a cracked-stone texture on every land surface and redraws
  the castle; the sea waves become hard lines. Worst SSIM.
- animevideov3 x4 (one pass, the model's own 4x weights): closest to the original. Same shapes, same texture, letters
  unchanged, only cleaner and somewhat sharper than lanczos. Smallest file too.

## Recommendation
- Nine 2x maps: realesr-animevideov3 2x, as produced. If the user finds Castle High's heavier background lines
  unwelcome, the alternative is to leave Castle High at 1x (or blend), but the labels and drawings themselves are
  unchanged.
- Witherwild: realesr-animevideov3 with its x4 weights in one pass (`variants/<asset>@4x.anime-x4.jpg`), not the two
  2x passes and not x4plus. After approval the script's Witherwild default should switch to that and the variants be
  dropped from the committed set.

## Review material (outside the repo)
Session scratchpad: `wm1-review/index.html` (28 crops: Witherwild 7 crops with all three variants, Five Banners
Burning 6, Age of Umbra 6, Castle High 3, Journey to Horizon 6, plus the fidelity table); full-size outputs in
`wm1-out/` (`<asset>@2x.jpg`, `<asset>@4x.jpg`, `variants/`, `fidelity.json`), ready to copy into
`public/design-assets/hd/` without rerunning. The binary is in `realesrgan-dl/` there, never in the repo.

## Checks
`npx eslint scripts/world-maps/upscale.mjs` clean. No realesrgan process left (`tasklist.exe` and `pgrep`).

## User decision (2026-12-04)

After looking at the review crops: Witherwild uses **realesrgan-x4plus 4x** (column 3 of the review page; the user
confirmed it over the faithful animevideov3 x4 after being shown both), and all nine other maps use their
**animevideov3 2x** files, Castle High included. The large files are shown only when the map is drawn bigger than the
1x image can serve ("only show this at higher resolutions (if cast)"), which is WM2.

Committed: `public/design-assets/hd/<asset>@2x.jpg` (nine) and `<asset>@4x.jpg` (Witherwild, the x4plus output),
90 MB in all, and `src/lib/world/map-hd.generated.json` (frame id -> path, width, height). The 1x files are unchanged.
