# Self-hosted fonts

Variable woff2 files, so the build never contacts Google Fonts. Each family has a latin file (loaded with next/font/local in src/app/layout.tsx) and a latin-ext file (declared as a plain @font-face in src/app/globals.css).

Source: the fontsource-variable npm packages, version 5.3.1 (fontsource.org), which redistribute the upstream Google Fonts releases. Files are copied byte for byte from each package's files/ directory.

| File | Family | Axis | Licence |
|---|---|---|---|
| DMSans-latin-wght-normal.woff2, DMSans-latin-ext-wght-normal.woff2 | DM Sans (Colophon), body | wght 100-1000 | SIL OFL 1.1 (LICENSE-DMSans.txt) |
| Lora-latin-wght-normal.woff2, Lora-latin-ext-wght-normal.woff2 | Lora (Cyreal), headings | wght 400-700 | SIL OFL 1.1 (LICENSE-Lora.txt) |
| GeistMono-latin-wght-normal.woff2, GeistMono-latin-ext-wght-normal.woff2 | Geist Mono (Vercel), code | wght 100-900 | SIL OFL 1.1 (LICENSE-GeistMono.txt) |

Geist Sans is not shipped: nothing in the design uses it (body is DM Sans, headings are Lora).

## How the fonts reach the page

- layout.tsx puts the next/font variables `--font-dm-sans`, `--font-lora` and `--font-geist-mono` on the html element.
- globals.css builds the stacks in :root: `--font-body`, `--font-heading` and `--font-mono-stack`. Each is the latin-ext family followed by the next/font variable. The Tailwind theme maps `font-sans` to `--font-body`, `font-serif` to `--font-heading` and `font-mono` to `--font-mono-stack`.
- public/themes.css uses `--font-body` and `--font-heading` for the pastel theme (headings in Lora).
- Do not name a next/font variable the same as a theme variable that points back to it. That made `--font-sans: var(--font-sans)` a cycle, which the browser treats as invalid.

## Latin-ext

next/font/local cannot attach a unicode-range to a face, so the latin-ext faces are plain @font-face rules in globals.css (families "DM Sans Latin Ext", "Lora Latin Ext", "Geist Mono Latin Ext"). They carry the unicode-range from the fontsource CSS and come first in each stack. The browser downloads one only when a page contains a glyph in that range, such as the L-stroke in Lukasz. Plain latin text falls through to the latin face.

The OFL permits bundling and redistribution with software provided the licence text and copyright notice travel with the fonts.
