# nuvio-zlib

Z-Library book source plugin (`zlib.js`) and manifest (`manifest.json`) for LNReader / VyseTV-compatible setups.

## Files

- `manifest.json` — Plugin metadata, supported formats, and source entry point.
- `zlib.js` — Search, popular listing, book metadata, and download/page resolver.
- `.github/workflows/check.yml` — Automated JSON and JavaScript syntax checks.

## Supported Formats

- `EPUB`
- `PDF`
- `MOBI`
- `AZW3`
- `FB2`
- `DJVU`
- `TXT`

## Setup

1. Place `manifest.json` and `zlib.js` in the root of your repository.
2. Add the raw `manifest.json` URL to your compatible reader/plugin manager:
   `https://raw.githubusercontent.com/tahmidahmedrabbi0-prog/nuvio-zlib/refs/heads/main/manifest.json`
3. Ensure the `id`, `filename`, and `version` in `manifest.json` match `zlib.js`.

## Notes

- Mirror/API domains can change or become temporarily unavailable; `zlib.js` falls back across configured hosts and web pages when needed.
