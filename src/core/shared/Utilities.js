// Shared utilities. Ported from upstream core/shared/Utilities.js, modernized.

/**
 * Detect whether a context is a WebGL 2 context.
 * @param {WebGLRenderingContext|WebGL2RenderingContext} gl
 */
export function isWebGL2(gl) {
  return typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
}

/**
 * Deep-clone a value for storing in capture history.
 * Typed arrays are copied (not referenced) so later mutations don't corrupt the snapshot.
 * Plain GL objects (WebGLTexture, WebGLBuffer, ...) are kept by reference — they are opaque.
 */
export function cloneValue(v) {
  if (v == null) return v;
  if (typeof v !== 'object') return v;
  // TypedArray
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
    return new v.constructor(v);
  }
  if (v instanceof ArrayBuffer) {
    return v.slice(0);
  }
  if (Array.isArray(v)) {
    return v.map(cloneValue);
  }
  // Opaque GL handles: WebGLTexture, WebGLBuffer, WebGLProgram, WebGLShader,
  // WebGLFramebuffer, WebGLRenderbuffer, WebGLUniformLocation,
  // WebGLVertexArrayObject, WebGLSampler, WebGLQuery, WebGLSync,
  // WebGLTransformFeedback. Keep by reference.
  const ctor = v.constructor?.name;
  if (ctor && ctor.startsWith('WebGL')) return v;
  if (v instanceof HTMLImageElement) return v;
  if (v instanceof HTMLCanvasElement) return v;
  if (v instanceof HTMLVideoElement) return v;
  if (typeof ImageBitmap !== 'undefined' && v instanceof ImageBitmap) return v;
  if (typeof ImageData !== 'undefined' && v instanceof ImageData) return v;
  // Plain object
  const out = {};
  for (const k of Object.keys(v)) out[k] = cloneValue(v[k]);
  return out;
}

/**
 * Return a high-resolution timestamp in milliseconds.
 */
export const now =
  typeof performance !== 'undefined' && performance.now
    ? () => performance.now()
    : () => Date.now();

/**
 * Short stable ID generator.
 */
let _idCounter = 0;
export function nextId() {
  return ++_idCounter;
}

/**
 * Format a byte count for display.
 */
export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

/**
 * Debounce helper.
 */
export function debounce(fn, ms) {
  let t;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

/**
 * WeakSet of canvases that should NOT be intercepted by the getContext hook.
 * Used to prevent infinite recursion when the replay Controller creates its own context.
 */
export const internalCanvases = new WeakSet();
