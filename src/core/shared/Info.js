// Minimal function metadata for the inspector.
// Full generation from Khronos IDL comes in Phase 3.
// For now we track: which functions are draw calls, which are frame separators,
// and basic parameter info for display purposes.

export const FunctionType = {
  GENERIC: 0,
  DRAW: 1,
};

// Functions that indicate the end of a frame.
export const DEFAULT_FRAME_SEPARATORS = Object.freeze([
  'finish',
  'flush',
]);

// Functions that are draw calls.
export const DRAW_CALL_NAMES = new Set([
  'clear',
  'drawArrays',
  'drawElements',
  'drawArraysInstanced',
  'drawElementsInstanced',
  'drawRangeElements',
  'drawBuffers',
  'clearBufferfv',
  'clearBufferiv',
  'clearBufferuiv',
  'clearBufferfi',
]);

// Functions whose results should be captured even when not in frame-capture mode.
export const STATE_CHANGING_PREFIXES = [
  'bindBuffer',
  'bindFramebuffer',
  'bindRenderbuffer',
  'bindTexture',
  'bindVertexArray',
  'bindSampler',
  'bindTransformFeedback',
  'useProgram',
  'enable',
  'disable',
  'blendFunc',
  'blendEquation',
  'depthFunc',
  'depthMask',
  'depthRange',
  'colorMask',
  'stencilFunc',
  'stencilMask',
  'stencilOp',
  'scissor',
  'viewport',
  'clearColor',
  'clearDepth',
  'clearStencil',
  'lineWidth',
  'polygonOffset',
  'sampleCoverage',
  'frontFace',
  'cullFace',
  'pixelStorei',
  'activeTexture',
  'hint',
];

/**
 * Given a GL function name, classify it.
 * @param {string} name
 * @returns {{ type: number, name: string }}
 */
export function classifyCall(name) {
  return {
    name,
    type: DRAW_CALL_NAMES.has(name) ? FunctionType.DRAW : FunctionType.GENERIC,
  };
}

/**
 * Check whether a value is a WebGL resource handle.
 */
export function isWebGLResource(value) {
  if (value == null || typeof value !== 'object') return false;
  const n = value.constructor?.name;
  return (
    n &&
    n.startsWith('WebGL') &&
    n !== 'WebGLRenderingContext' &&
    n !== 'WebGL2RenderingContext' &&
    n !== 'WebGLActiveInfo' &&
    n !== 'WebGLShaderPrecisionFormat' &&
    n !== 'WebGLContextEvent'
  );
}
