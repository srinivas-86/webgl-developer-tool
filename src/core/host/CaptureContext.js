// CaptureContext — wraps a raw WebGL context with instrumentation.
// Ported from upstream core/host/CaptureContext.js, modernized to ESM.
// Timer hijacking, trampoline wrapping, frame boundary detection all preserved.

import { EventSource } from '../shared/EventSource.js';
import { installExtensions, frameTerminatorEvent } from '../shared/Extensions.js';
import { DEFAULT_FRAME_SEPARATORS } from '../shared/Info.js';
import { Settings } from '../shared/Settings.js';
import { isWebGL2 } from '../shared/Utilities.js';
import { Frame } from './Frame.js';
import { Statistics } from './Statistics.js';
import { ResourceCache } from './ResourceCache.js';
import { StateSnapshot } from './StateSnapshot.js';
import { logGLError } from '../shared/ConsoleBus.js';
import { enumToString } from '../shared/GLConsts.js';

// Dynamic properties that should be read from the raw context each time.
const DYNAMIC_PROPS = new Set(['drawingBufferWidth', 'drawingBufferHeight']);

// Save originals ONCE at import time so we don't clobber them in nested contexts.
const _originals = {
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
  requestAnimationFrame: globalThis.requestAnimationFrame?.bind(globalThis),
};

// Module-level event bus for frame termination (shared across all contexts).
export const frameTerminator = new EventSource('frameTerminator');

// Timer hijacking state
const _timerState = {
  value: 0, // 0 = normal; N = ms between frames; Infinity = stopped
  hijacked: false,
  intervals: [],
  timeouts: [],
};

function hijackedDelay(delay) {
  const d = Math.max(isNaN(delay) ? 0 : delay, _timerState.value);
  return isFinite(d) ? d : 999999999;
}

function wrapTimerCode(code, extraArgs) {
  const args = extraArgs ? Array.prototype.slice.call(extraArgs, 2) : [];
  return function () {
    if (!code) return;
    try {
      if (typeof code === 'string') {
        _originals.setTimeout(code, 0);
        _originals.setTimeout(() => frameTerminator.fire(), 0);
      } else {
        code.apply(globalThis, args);
      }
    } finally {
      frameTerminator.fire();
    }
  };
}

function installTimerHijacking() {
  if (_timerState.hijacked) return;
  _timerState.hijacked = true;

  // setTimeout
  globalThis.setTimeout = function (code, delay, ...rest) {
    const maxDelay = hijackedDelay(delay);
    const wrapped = wrapTimerCode(code, [code, delay, ...rest]);
    const cleanupCode = function () {
      globalThis.clearTimeout(timeoutId);
      wrapped();
    };
    const timeoutId = _originals.setTimeout(cleanupCode, maxDelay);
    _timerState.timeouts.push({ originalId: timeoutId, currentId: timeoutId, code, wrapped, delay });
    return timeoutId;
  };

  // clearTimeout
  globalThis.clearTimeout = function (id) {
    const idx = _timerState.timeouts.findIndex((t) => t.originalId === id);
    if (idx >= 0) {
      const t = _timerState.timeouts.splice(idx, 1)[0];
      return _originals.clearTimeout(t.currentId);
    }
    return _originals.clearTimeout(id);
  };

  // setInterval
  globalThis.setInterval = function (code, delay, ...rest) {
    const maxDelay = hijackedDelay(delay);
    const wrapped = wrapTimerCode(code, [code, delay, ...rest]);
    const id = _originals.setInterval(wrapped, maxDelay);
    _timerState.intervals.push({ originalId: id, currentId: id, code, wrapped, delay });
    return id;
  };

  // clearInterval
  globalThis.clearInterval = function (id) {
    const idx = _timerState.intervals.findIndex((i) => i.originalId === id);
    if (idx >= 0) {
      const i = _timerState.intervals.splice(idx, 1)[0];
      return _originals.clearInterval(i.currentId);
    }
    return _originals.clearInterval(id);
  };

  // requestAnimationFrame
  if (_originals.requestAnimationFrame) {
    let lastFrameTime = 0;
    globalThis.requestAnimationFrame = function (callback) {
      // When value is 0 (normal speed), always use native rAF — no throttling.
      if (_timerState.value === 0) {
        return _originals.requestAnimationFrame(function (ts) {
          lastFrameTime = ts;
          try {
            callback(ts);
          } finally {
            frameTerminator.fire();
          }
        });
      }

      // Throttled / paused mode: delay until enough time has passed.
      const elapsed = performance.now() - lastFrameTime;
      const remaining = _timerState.value - elapsed;
      if (remaining <= 0) {
        return _originals.requestAnimationFrame(function (ts) {
          lastFrameTime = ts;
          try {
            callback(ts);
          } finally {
            frameTerminator.fire();
          }
        });
      } else {
        // Schedule via native setTimeout (bypass hijacking) then request rAF.
        _originals.setTimeout(function () {
          _originals.requestAnimationFrame(function (ts) {
            lastFrameTime = ts;
            try {
              callback(ts);
            } finally {
              frameTerminator.fire();
            }
          });
        }, remaining);
        return -1; // sentinel; callers rarely use the return value
      }
    };
  }

  // postMessage hack — some apps use this for frame scheduling
  globalThis.addEventListener(
    'message',
    () => {
      frameTerminator.fire();
    },
    false
  );
}

// ── Per-call trampoline ───────────────────────────────────────────────────────

function wrapFunction(context, functionName) {
  const stats = context.statistics;
  return function () {
    const gl = context.rawgl;
    // Dynamic dispatch: read the current rawgl method each call so overrides
    // installed after wrapping (e.g., ResourceCache.setCaptures) are invoked.
    const originalFunction = gl[functionName];

    // First call of a new frame?
    if (!context.inFrame) {
      context.inFrame = true;
      frameSeparator(context);
    }

    // PRE: allocate a Call record if capturing
    let call = null;
    if (context.captureFrame) {
      call = context.currentFrame.allocateCall(functionName, arguments);
    }

    stats.callsPerFrame.value++;

    // Call real function
    const result = originalFunction.apply(gl, arguments);

    // Check error — always, so the Console tab can surface GL errors
    // in real time. (The _ignoreErrors flag used to suppress this for
    // perf, but getError is cheap enough and errors silently lost was
    // worse UX than a small overhead.)
    const error = gl.getError();

    // POST
    if (call) {
      let stack = null;
      // Capture stack on error always; capture on every call when
      // collectStackTraces is enabled (opt-in, ~2x capture overhead).
      if (error !== gl.NO_ERROR || Settings.collectStackTraces) {
        try {
          stack = new Error().stack;
        } catch {}
      }
      call.complete(result, error, stack);
    }

    if (error !== gl.NO_ERROR) {
      context.errorMap[error] = true;
      // Forward to the Console tab's message bus so users can see errors
      // in real time — not only in captured frames.
      try {
        logGLError(error, enumToString(error), functionName, arguments);
      } catch { /* never let logging break rendering */ }
    }

    // Frame separator?
    if (context._frameSeparators.includes(functionName)) {
      frameEnded(context);
    }

    return result;
  };
}

// ── Frame lifecycle helpers ───────────────────────────────────────────────────

function startCapturing(ctx) {
  ctx.captureFrame = true;
}

function stopCapturing(ctx) {
  ctx.captureFrame = false;
  const frame = ctx.currentFrame;
  ctx.markFrame(null); // close frame
  if (ctx.captureCallback) {
    ctx.captureCallback(ctx, frame);
  }
}

function frameEnded(ctx) {
  if (ctx.inFrame) {
    ctx.inFrame = false;
    ctx.statistics.endFrame();
    ctx.frameCompleted.fire();
  }
}

function frameSeparator(ctx) {
  ctx.frameNumber++;

  if (ctx.captureFrame) {
    if (ctx.captureFrameEnd === ctx.frameNumber) {
      stopCapturing(ctx);
    }
  } else {
    if (ctx.captureFrameStart === ctx.frameNumber) {
      startCapturing(ctx);
    }
  }

  if (ctx.captureFrame) {
    ctx.markFrame(ctx.frameNumber);
  }

  ctx.statistics.beginFrame();

  _originals.setTimeout(() => frameTerminator.fire(), 0);
}

// ── CaptureContext class ──────────────────────────────────────────────────────

export class CaptureContext {
  constructor(canvas, rawgl, options = {}) {
    this.options = {
      ignoreErrors: true,
      breakOnError: false,
      resourceStacks: false,
      callStacks: false,
      frameSeparators: DEFAULT_FRAME_SEPARATORS,
      ...options,
    };

    this.canvas = canvas;
    this.rawgl = rawgl;
    this.isWrapped = true;
    this.version = isWebGL2(rawgl) ? 2 : 1;

    this._ignoreErrors = this.options.ignoreErrors;
    this._frameSeparators = this.options.frameSeparators;

    this.statistics = new Statistics();
    this.frameNumber = 0;
    this.inFrame = false;

    this.captureCallback = null;
    this.captureFrameStart = null;
    this.captureFrameEnd = null;
    this.captureFrame = false;
    this.currentFrame = null;

    this.errorMap = {};
    this.enabledExtensions = [];
    this.resources = null; // ResourceCache — set externally by inspectContext

    this.frameCompleted = new EventSource('frameCompleted');

    // Install extensions on the raw GL context
    installExtensions(rawgl);

    // Listen for frame termination events
    frameTerminator.addListener(this, function () {
      frameEnded(this);
    });
    const ext = rawgl.getExtension('GLI_frame_terminator');
    if (ext && ext.frameEvent) {
      ext.frameEvent.addListener(this, function () {
        frameEnded(this);
      });
    }

    // Install timer hijacking (once globally)
    installTimerHijacking();

    // Clone all properties from raw context and wrap functions
    for (const prop in rawgl) {
      if (typeof rawgl[prop] === 'function') {
        this[prop] = wrapFunction(this, prop);
      } else if (DYNAMIC_PROPS.has(prop)) {
        Object.defineProperty(this, prop, {
          configurable: false,
          enumerable: true,
          get: () => rawgl[prop],
        });
      } else {
        // Copy static constants and other properties
        if (!(prop in this)) {
          this[prop] = rawgl[prop];
        }
      }
    }

    // Override getError to use our tracked error map
    this.getError = function () {
      for (const error in this.errorMap) {
        if (this.errorMap[error]) {
          this.errorMap[error] = false;
          return parseInt(error);
        }
      }
      return this.NO_ERROR;
    };

    // Unlogged pass-through
    this.isContextLost = () => rawgl.isContextLost();
    this.getContextAttributes = () => rawgl.getContextAttributes();

    // Extension proxy — allow all, record which are enabled
    const origGetExt = rawgl.getExtension.bind(rawgl);
    this.getExtension = (name) => {
      const result = origGetExt(name);
      if (result && !this.enabledExtensions.includes(name)) {
        this.enabledExtensions.push(name);
      }
      return result;
    };
    this.getSupportedExtensions = () => rawgl.getSupportedExtensions();

    // Helper: drain errors
    this.ignoreErrors = rawgl.ignoreErrors = function () {
      while (this.getError() !== this.NO_ERROR);
    }.bind(this);

    // Debug mark
    this.mark = function () {
      if (this.captureFrame && this.currentFrame) {
        this.currentFrame.mark(arguments);
      }
    };

    // Resource cache — must be set AFTER all wrappers are installed
    this.resources = new ResourceCache(this);
  }

  markFrame(frameNumber) {
    if (this.currentFrame) {
      this.currentFrame.end(this.rawgl);
      this.currentFrame = null;
    }
    if (frameNumber == null) return;
    this.currentFrame = new Frame(this.canvas, this.rawgl, frameNumber, this.resources);
    this.currentFrame.initialState = new StateSnapshot(this.rawgl);
  }

  requestCapture(callback) {
    this.captureCallback = callback;
    this.captureFrameStart = this.frameNumber + 1;
    this.captureFrameEnd = this.captureFrameStart + 1;
    this.captureFrame = false;
  }
}

/**
 * Set frame control value (0 = normal, N = ms between frames, Infinity = stopped).
 */
export function setFrameControl(value) {
  _timerState.value = value;

  // Reset all intervals with new delay
  for (const interval of _timerState.intervals) {
    _originals.clearInterval(interval.currentId);
    interval.currentId = _originals.setInterval(interval.wrapped, hijackedDelay(interval.delay));
  }

  // Reset all timeouts
  for (const timeout of _timerState.timeouts) {
    _originals.clearTimeout(timeout.currentId);
    timeout.currentId = _originals.setTimeout(timeout.wrapped, hijackedDelay(timeout.delay));
  }
}

/**
 * Wrap a raw context for inspection. This is the main entry point.
 */
export function inspectContext(canvas, rawgl, options) {
  if (rawgl.isWrapped) return rawgl;
  return new CaptureContext(canvas, rawgl, options);
}

// Expose safe timer functions for internal inspector use (bypass hijacking).
export const safeTimers = _originals;
