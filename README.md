# webgl-inspector-next

A modernized WebGL 1 & 2 inspector / debugger for the browser.

This is a fork and modernization of [benvanik/WebGL-Inspector](https://github.com/benvanik/WebGL-Inspector) (MIT, © Ben Vanik). The original project intercepted WebGL calls, let you capture frames, step through draw calls, inspect textures/buffers/shaders, and replay frames on a mirror canvas. This fork:

- Targets **WebGL 1 (primary)** and **WebGL 2**.
- Ships as a **Chrome Manifest V3 extension** _and_ a **standalone `<script>` embed**.
- Uses modern ESM + Vite (no RequireJS, no AMD, no Webpack 1).
- Zero runtime dependencies.

## Quick start

```bash
npm install
npm run dev          # serves samples/ with hot reload on port 5173
npm run build:embed  # standalone dist/embed/gli.js + gli.css
npm run build:extension  # MV3 extension in dist/extension/
npm run build:all    # both embed + extension
npm test             # run unit tests
```

Open `http://localhost:5173/webgl1-basic/` to see the inspector in action on the WebGL1 validation sample.
Open `http://localhost:5173/webgl2-basic/` for the WebGL2 sample (UBOs, instancing, transform feedback).

### Standalone embed

Add this to your HTML **before** any WebGL code:

```html
<script type="module" src="path/to/gli.js"></script>
```

Press **F12** to capture a frame, **F11** to toggle the inspector panel.

### Chrome extension

1. Run `npm run build:extension`
2. Open `chrome://extensions/`, enable Developer Mode
3. "Load unpacked" → select `dist/extension/`
4. Click the extension icon on any page with a WebGL canvas

## Validation samples

- `samples/webgl1-basic/` — Rotating textured cube with 2 programs, FBO render-to-texture, procedural checkerboard texture.
- `samples/webgl2-basic/` — 7 instanced colored triangles in a ring using UBOs, instancing, transform feedback, queries, samplers, and sync fences.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Vite dev server with hot reload |
| `npm run build:embed` | Build standalone IIFE bundle (`dist/embed/gli.js`) |
| `npm run build:extension` | Build Chrome MV3 extension (`dist/extension/`) |
| `npm run build:all` | Both builds |
| `npm test` | Run unit tests |
| `npm run gen:info` | Regenerate `GLConsts.js` and `Info.js` from Khronos WebGL IDL |
| `npm run lint` | ESLint |
| `npm run format` | Prettier |

## Architecture

- `src/core/host/` — Instrumentation: hooks every GL call, tracks resources (buffers, textures, shaders, programs, FBOs, renderbuffers, VAOs, samplers, queries, syncs, transform feedbacks), captures frames.
- `src/core/replay/` — Replays captured frames on a mirror context. RedundancyChecker flags calls that set already-cached state. Controller supports stepping, isolating draws, and depth visualization.
- `src/core/ui/` — Inspector window with Trace, Timeline, State, Textures, Buffers, Programs, and VAOs tabs. Dark theme (Catppuccin Mocha).
- `src/core/shared/` — GL constants (WebGL1+2 + extensions), call metadata, utilities, event bus, settings.
- `src/extension/` — Chrome MV3 extension: background service worker, content script bridge, page-world injector.
- `src/embed.js` — Standalone entry that hooks `HTMLCanvasElement.prototype.getContext`.
- `scripts/gen-info.js` — Node script that regenerates shared constants/metadata from Khronos WebGL IDL.

## Credits

Original WebGL-Inspector by **Ben Vanik** — this fork preserves the MIT license and core architecture.

## License

MIT — see [LICENSE](LICENSE).
