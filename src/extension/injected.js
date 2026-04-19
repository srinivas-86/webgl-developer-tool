// Injected into MAIN world by chrome.scripting.executeScript.
// This hooks getContext BEFORE page scripts run.
// In the built extension, this file is bundled with the full inspector code.

// Guard against double injection
if (!window.__gli_injected) {
  window.__gli_injected = true;

  // Dynamically import the embed module.
  // In the built extension, Vite bundles everything into this single IIFE file.
  // During development, we'd need a different approach, but for production build
  // the embed code is inlined here by the vite.extension.config.js build.

  // For now, re-export the core logic inline (the build will bundle it).
  // This file serves as the entry point for vite.extension.config.js.

  // ── Inline the getContext hook ─────────────────────────────────────────

  const _original_getContext = HTMLCanvasElement.prototype.getContext;
  const _contexts = [];
  const _uis = [];
  let _inspectContext = null;
  let _HostUI = null;

  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const result = _original_getContext.call(this, type, attrs);
    if (!result) return result;

    if (
      (type === 'webgl' || type === 'experimental-webgl' || type === 'webgl2') &&
      !result.isWrapped &&
      _inspectContext
    ) {
      const wrapped = _inspectContext(this, result, {});
      _contexts.push(wrapped);

      if (_HostUI) {
        const ui = new _HostUI(wrapped);
        _uis.push(ui);
      }

      console.log(`[gli-ext] WebGL${type === 'webgl2' ? '2' : ''} context captured`);
      return wrapped;
    }
    return result;
  };

  // ── Load the inspector modules ─────────────────────────────────────────
  // In production build, these are bundled into this file by Vite.
  // We use dynamic import which Vite resolves at build time.

  (async () => {
    try {
      const { inspectContext, setFrameControl, frameTerminator } = await import(
        '../core/host/CaptureContext.js'
      );
      const { HostUI } = await import('../core/host/HostUI.js');

      _inspectContext = inspectContext;
      _HostUI = HostUI;

      window.gli = {
        inspectContext,
        setFrameControl,
        frameTerminator,
        getContexts: () => _contexts,
        getUIs: () => _uis,
        host: { inspectContext, setFrameControl, HostUI },
      };

      console.log('[gli-ext] WebGL Developer Tool ready — press F12 to capture, F11 to toggle UI.');

      // Notify content script
      window.postMessage({ type: 'gli-status', status: 'ready' }, '*');
    } catch (e) {
      console.error('[gli-ext] Failed to load inspector modules:', e);
    }
  })();

  // ── Handle toggle messages from content script ────────────────────────
  window.addEventListener('message', (e) => {
    if (e.data?.type === 'gli-toggle-ui') {
      for (const ui of _uis) {
        ui.window.toggle();
      }
    }
  });
}
