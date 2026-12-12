# Page Scanner

An offline document scanner — a web app (`web/`) that also ships as an Android app (WebView).

**Download the APK:** see [Releases](../../releases) — every push builds a new one.

## Features
- Live camera with page outline and auto-capture when the page is steady (or take/choose photos)
- Page edge detection (OpenCV + brightness fallback), works on white-on-white too; draggable corners and curved-edge handles
- Flattening: perspective + curved edges (outline), **text-line straightening** for curled/crumpled pages, optional **AI** (UVDoc model, add `web/models/uvdoc.onnx`)
- Looks: Original, Clean (shadow/crease removal), Grey, B&W; rotate; Auto/A4/Letter/Square shape
- Re-edit any saved page (original photo is kept)
- Export JPG or PDF; multi-page PDF with page size (Fit/A4/Letter) and quality (High/Medium/Small)
- **Searchable PDF**: on-device text recognition (English, Hindi) adds an invisible text layer
- Everything runs on the device; pages are kept in the app between sessions

## Layout
```
web/                  the scanner (also deployable as a website, e.g. Netlify)
  index.html          UI
  js/                 app, detect, geom, filters, dewarp, ai, ocr, pdf, camera, store
  vendor/             OpenCV.js 4.10, ONNX Runtime Web 1.31, Tesseract.js 7 (+ core)
  tessdata/           eng, hin language data
  fonts/              Inter, glyphless PDF font
  models/             optional uvdoc.onnx
app/                  Android wrapper (assets = ../web)
.github/workflows/    builds the APK and publishes a release
```

## Build
- GitHub: push → Actions builds `PageScanner.apk` and publishes a release.
- Android Studio: open this folder → Build APK(s).
- Website: serve or upload the `web/` folder (must be https for the live camera).

Licences: OpenCV (Apache 2.0), ONNX Runtime (MIT), Tesseract.js (Apache 2.0), Inter (OFL), UVDoc (MIT).
