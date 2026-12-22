# AutoDark

A lightweight, zero-dependency Chrome extension (Manifest V3) that probes every website first and applies dark mode only when a page is not already dark.

## Features

- **Probe first, darken second:** Inspects real rendered viewport backgrounds (5×5 area-weighted grid), root/gradient colors, foreground text contrast, `color-scheme`, and theme attributes before touching a page. Natively dark websites are left completely untouched.
- **True dynamic dark mode (no blunt inversion):** Maps light/pastel surfaces onto a neutral obsidian palette (`#131519` base) while preserving already-dark headers/navbars, saturated brand buttons, badges, color swatches, photos, videos, SVGs, QR codes, emojis, and native font rendering. Lifts dark text and links to WCAG AA contrast automatically, with dark scrollbars and calm indigo-tinted selection.
- **Zero-config background smarts:**
  - **Flash reduction:** Caches medium/high-confidence verdicts locally (`chrome.storage.local`, bounded LRU) to darken returning light sites at `document_start`, then always re-verifies with the live probe.
  - **Monochrome logo protection:** Detects small dark transparent `<img>` wordmarks/logos via offscreen canvas (CORS-safe, skipped on preserved light badges) and lifts them cleanly to crisp white on dark headers.
  - **Shadow DOM piercing:** Probes open Shadow DOM backgrounds/text and applies dynamic attribute-keyed rules across shadow roots.
  - **Same-origin hover & pseudo-element rewriting:** Mirrors `:hover`/`:focus`/`:active` rules and darkens `::before`/`::after` light surfaces without mutating original stylesheets.
  - **Chrome PDF viewer support:** Darkens PDF pages automatically using a toolbar-safe, margin-aware SVG `backdrop-filter` overlay (`inset: 56px 0 0 0`, `pointer-events: none`, hidden when printing) that keeps Chrome's dark margins, thumbnail sidebar, scrollbar track, and colors natural. Also removes broken `inline` `Content-Disposition` headers lacking RFC 5987 `filename*=` on UTF-8 PDF URLs so Chrome's PDF toolbar displays readable non-ASCII filenames (e.g., Hebrew) from the URL while leaving `attachment` downloads untouched. Supports Brightness, Contrast, Warmth, exceptions, and `Alt+Shift+D`. *(For local `file:///*.pdf` files, enable **Allow access to file URLs** on AutoDark's card in `chrome://extensions`.)*
  - **Print & browser chrome polish:** Disables dark styles cleanly in `@media print` / `beforeprint` and syncs/restores `<meta name="theme-color">` to match obsidian.
  - **Dark-hero protection:** Recognizes landing pages with a tall dark hero above a much longer light `<main>`/`<article>` body.
  - **SPA & bfcache awareness:** Re-evaluates across `popstate`, `hashchange`, Navigation API transitions, late stylesheets, and bfcache `pageshow`.
- **One-click exceptions:** Exclude the current website directly from the popup or press **`Alt+Shift+D`** to toggle it instantly. Wildcard rules like `*.example.com` are supported on the settings page.
- **Per-site mode override:** Switch any site between **Auto**, **Force dark**, and **Always light** (exception).
- **Minimal display tuning:** Adjust **Brightness**, **Contrast**, and **Warmth** with real-time preview and synced persistence.
- **Live reactivity:** Follows late-hydrating SPAs, in-site theme toggles, OS `prefers-color-scheme` changes, and disables its filter automatically during fullscreen video.
- **Privacy & least privilege:** Uses `storage`, `activeTab`, and `declarativeNetRequestWithHostAccess` (for the UTF-8 PDF filename fix). No tracking, no remote requests, no build step.

## Install (Load Unpacked)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/danprav04/dark-mode-extension.git
   ```
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `dark-mode-extension` folder.

*(Optional: to customize the `Alt+Shift+D` shortcut, open `chrome://extensions/shortcuts` or click **Configure shortcuts** inside AutoDark's settings page.)*

## How the Probe Works

When you visit a page in **Auto** mode, AutoDark gathers signals without mutating the DOM:

1. **Viewport background sampling** across 25 interior points (skipping images, videos, SVGs, canvases, and raster photo heroes) with alpha compositing front-to-back.
2. **Root & gradient background resolution** across `body`, `html`, and the browser's `color-scheme` canvas base.
3. **Visible text contrast sampling** to distinguish dark themes from light pages with dark framing.
4. **Metadata hints** (`color-scheme`, `data-theme`, `data-color-mode`, `data-bs-theme`, and exact theme class tokens) used as supporting weights rather than blind overrides.

Pages are also re-probed after `load`, once late SPAs settle, and whenever root theme attributes or OS color scheme change. If a page is explicitly set to **Force dark**, AutoDark applies immediately at `document_start` to prevent white flash.

## Development

No build step or runtime dependencies are required.

```bash
# Run unit tests (Node.js 20+)
npm test

# Regenerate extension PNG icons
npm run icons
```

## Project Structure

```text
├── manifest.json                 # Chrome Manifest V3 configuration
├── icons/                        # Active & paused PNG icon variants
├── scripts/generate-icons.mjs    # Zero-dependency SDF icon generator
├── src/
│   ├── core/
│   │   ├── color.js              # Color parsing (hex/rgb/hsl/srgb/oklab/oklch), luminance, gradients
│   │   ├── settings.js           # Host normalization, wildcard rules, validation
│   │   └── probe.js              # Multi-signal dark-mode detector
│   ├── content/
│   │   ├── theme.js              # Soft-obsidian CSS filter builder & raster bg scanner
│   │   └── content.js            # Page lifecycle, observers, storage sync
│   ├── background/
│   │   └── service-worker.js     # Per-tab icon/badge state & keyboard shortcuts
│   ├── popup/                    # Toolbar popup UI
│   └── options/                  # Exceptions, forced-dark rules, tuning & JSON backup
└── tests/                        # Node.js unit tests
```

## License

MIT
