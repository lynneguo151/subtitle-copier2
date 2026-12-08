# Third-party components

This extension bundles the following open-source components in `lib/` so that OCR runs fully offline:

| Component | Version | License | Files |
|---|---|---|---|
| [Tesseract.js](https://github.com/naptha/tesseract.js) | 7.0.0 | Apache-2.0 | `lib/tesseract.min.js`, `lib/worker.min.js` |
| [tesseract.js-core](https://github.com/naptha/tesseract.js-core) (Tesseract OCR compiled to WebAssembly) | 7.0.0 | Apache-2.0 | `lib/core/*.wasm.js` |
| Tesseract language data `chi_sim`, `eng` (`best_int` models, via the `@tesseract.js-data/*` npm packages) | 1.0.0 | MIT packaging of Tesseract `tessdata_best` (Apache-2.0) | `lib/lang/*.traineddata.gz` |

License texts for Tesseract.js and tesseract.js-core are in the `licenses/` folder.
The extension's own code (everything outside `lib/`) is licensed under MIT, see `LICENSE`.
