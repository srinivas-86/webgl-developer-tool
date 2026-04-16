// Standalone <script> entry point for webgl-inspector-next.
// Include this script on any page to auto-hook WebGL contexts.
//
// Usage: <script src="gli.js"></script>
// Or: import './embed.js' in dev mode with Vite.

import { inspectContext, setFrameControl, frameTerminator } from './core/host/CaptureContext.js';
import { EventSource } from './core/shared/EventSource.js';

const _original_getContext = HTMLCanvasElement.prototype.getContext;

// List of wrapped contexts
const _contexts = [];

/**
 * Hook HTMLCanvasElement.prototype.getContext to intercept WebGL context creation.
 */
HTMLCanvasElement.prototype.getContext = function (type, attrs) {
  const result = _original_getContext.call(this, type, attrs);
  if (!result) return result;

  if ((type === 'webgl' || type === 'experimental-webgl' || type === 'webgl2') && !result.isWrapped) {
    const wrapped = inspectContext(this, result, {});
    _contexts.push(wrapped);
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
  host: {
    inspectContext,
    setFrameControl,
    CaptureContext: null, // set below for compat
    HostUI: null, // set in Phase 1c
  },
};

console.log('[gli] WebGL Inspector Next loaded — contexts will be auto-captured.');
