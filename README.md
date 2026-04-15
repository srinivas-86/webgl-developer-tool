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
npm run dev          # serves samples/ with hot reload
npm run build        # builds the sample pages
npm run build:embed  # standalone dist/embed/gli.js + gli.css
npm run build:extension  # MV3 extension in dist/extension/
```

Open `http://localhost:5173/webgl1-basic/` to see the inspector in action on the primary WebGL1 validation sample.

## Status

Work in progress — see CHANGELOG or git history for phase-by-phase progress.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (coming soon). In short:

- `src/core/host/` — instrumentation: hooks every GL call, tracks resources, captures frames.
- `src/core/replay/` — replays captured frames on a mirror context; flags redundant state changes.
- `src/core/ui/` — inspector window with Trace, Timeline, State, Textures, Buffers, Programs, VAOs tabs.
- `src/core/shared/` — GL constants, call metadata, math, settings, event bus.
- `src/extension/` — MV3 content/background scripts.
- `src/embed.js` — standalone `<script>` entry that hooks `HTMLCanvasElement.prototype.getContext`.

## Credits

Original WebGL-Inspector by **Ben Vanik** — this fork preserves the MIT license and core architecture.

## License

MIT — see [LICENSE](LICENSE).
