# bulk-image-resize

A static, dependency-free web page that resizes images in bulk — with an interface
modelled on GitHub's own UI (Primer tokens, `Box`/`UnderlineNav`/`Label` patterns,
light and dark themes).

All work happens client-side. Images are decoded, scaled, re-encoded and zipped in
the browser tab; nothing is uploaded, and the page keeps working with the network
switched off.

## Features

- **Drag & drop, file picker, or clipboard paste** for adding images.
- **Five resize modes** — fit inside a box, fill-and-crop, exact size, percentage
  scale, and longest-edge clamp.
- **Format conversion** to JPEG, PNG or WebP, or keep the original format.
- **Quality control** for lossy formats, plus a background colour used when
  flattening transparency into JPEG.
- **Filename patterns** with `{name}`, `{width}`, `{height}`, `{index}` and `{ext}`
  tokens; colliding names are de-duplicated automatically.
- **Per-file or bulk download**, the latter as a single `.zip`.
- **Presets** for common targets (web, blog, thumbnail, avatar, email, OG card).
- **Live stats** — source size, output size and bytes saved.
- Settings and theme persist in `localStorage`.

## Usage

Open `index.html` in a browser. That is the whole installation.

To serve it locally instead:

```sh
python3 -m http.server 8000
# then visit http://localhost:8000
```

Deploying to GitHub Pages: enable Pages for the repository with **Source:
GitHub Actions**. The included workflow at `.github/workflows/pages.yml`
publishes the repository root on every push to the default branch.

## How it works

| Concern | Approach |
| --- | --- |
| Decoding | `createImageBitmap(file, { imageOrientation: 'from-image' })`, so EXIF-rotated photos come out upright. Falls back to an `<img>` element for SVG and older browsers. |
| Scaling | Reductions larger than 2× are performed in halving steps. A single large downscale samples too few source pixels and aliases badly; step-halving keeps edges clean. |
| Encoding | `OffscreenCanvas.convertToBlob()` where available, otherwise `canvas.toBlob()`. |
| Archiving | A store-method ZIP writer (`assets/js/zip.js`) built from scratch — about 100 lines. JPEG/PNG/WebP payloads are already entropy-coded, so deflate would burn CPU for roughly no gain. |
| Concurrency | `hardwareConcurrency - 1` images are processed in parallel, with the UI patched per row rather than re-rendered wholesale. |

Formats the canvas cannot re-encode (GIF, BMP, AVIF, SVG) are read successfully and
written out as PNG unless another output format is chosen.

### Limitations

- The ZIP writer does not implement Zip64: keep archives under 4 GB.
- Animated GIFs are flattened to their first frame — the canvas has no concept of
  animation.
- Very large batches are bounded by tab memory, since every result is held as a
  `Blob` until you download it.

## Project layout

```
index.html              markup and GitHub-style layout
assets/css/style.css    Primer-derived design tokens, light + dark
assets/js/zip.js        store-only ZIP writer with CRC32
assets/js/resizer.js    decode, geometry, draw, encode (no DOM access)
assets/js/app.js        UI wiring: intake, settings, batch queue, downloads
```

## Browser support

Chrome, Edge, Firefox and Safari, current versions. WebP output requires browser
encoder support; where it is missing, the browser falls back to PNG and the file
list reports the format actually produced.

## Notes on the interface

The layout borrows GitHub's visual language — the dark app bar, repository header,
underline navigation, bordered boxes and button styles — because it is a
well-tested pattern for dense tool UIs. It is a styling homage, not an affiliation:
the project is unrelated to GitHub, and uses none of its logos or branding.

## License

MIT — see [LICENSE](LICENSE).
