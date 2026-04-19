// Standalone <script> entry point for WebGL Developer Tool.
// Include this script on any page to auto-hook WebGL contexts.
//
// Usage: <script src="gli.js"></script>
// Or: import './embed.js' in dev mode with Vite.

import { inspectContext, setFrameControl, frameTerminator } from './core/host/CaptureContext.js';
import { HostUI } from './core/host/HostUI.js';
import { EventSource } from './core/shared/EventSource.js';
import { internalCanvases } from './core/shared/Utilities.js';

const _original_getContext = HTMLCanvasElement.prototype.getContext;

// List of wrapped contexts and their UIs
const _contexts = [];
const _uis = [];

// Cache wrapped contexts so repeated getContext calls return the same wrapper.
const _wrappedContexts = new WeakMap();

/**
 * Hook HTMLCanvasElement.prototype.getContext to intercept WebGL context creation.
 */
HTMLCanvasElement.prototype.getContext = function (type, attrs) {
  // If we already wrapped a WebGL context for this canvas, return it.
  if (_wrappedContexts.has(this)) return _wrappedContexts.get(this);

  const result = _original_getContext.call(this, type, attrs);
  if (!result) return result;

  // Skip canvases marked as internal (replay canvas, etc.)
  if (internalCanvases.has(this)) return result;

  if (type === 'webgl' || type === 'experimental-webgl' || type === 'webgl2') {
    const wrapped = inspectContext(this, result, {});
    _contexts.push(wrapped);
    _wrappedContexts.set(this, wrapped);

    // Create the inspector UI for this context
    const ui = new HostUI(wrapped);
    _uis.push(ui);

    console.log(`[gli] WebGL${type === 'webgl2' ? '2' : ''} context captured on`, this);
    return wrapped;
  }
  return result;
};

// Expose the public API on window for external use.
window.gli = {
  inspectContext,
  setFrameControl,
  frameTerminator,
  getContexts: () => _contexts,
  getUIs: () => _uis,
  host: {
    inspectContext,
    setFrameControl,
    HostUI,
  },
};

console.log('[gli] WebGL Developer Tool loaded — press F12 to capture, F11 to toggle UI.');
