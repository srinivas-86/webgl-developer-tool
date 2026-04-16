// RedundancyChecker — table-driven redundant GL call detection.
// Tracks a shadow state cache and flags calls that set a value identical
// to the current one (e.g. binding the already-bound texture).
//
// Modernized from upstream core/replay/RedundancyChecker.js:
//   - Single STATE_SCHEMA drives both cache updates and redundancy checks
//   - WebGL2 support (UBO bindings, samplers, VAOs, transform feedback, etc.)
//   - ESM + no globals

import GL from '../shared/GLConsts.js';

// ── Helpers ───────────────────────────────────────────────────────────────

function arraysEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function valEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || ArrayBuffer.isView(a)) return arraysEqual(a, b);
  return false;
}

function cloneVal(v) {
  if (v == null) return v;
  if (Array.isArray(v)) return v.slice();
  if (ArrayBuffer.isView(v)) return new v.constructor(v);
  return v;
}

// ── State Schema ──────────────────────────────────────────────────────────
// Each entry maps a GL function name to:
//   keys(args, cache)  → array of {key, value} describing what state this call sets
//
// The same descriptor is used to:
//   1. Update the shadow cache after a call
//   2. Check if a call is redundant (all new values === cached values)

const STATE_SCHEMA = {
  activeTexture: {
    keys: (args) => [{ key: 'ACTIVE_TEXTURE', value: args[0] }],
  },

  bindBuffer: {
    keys: (args) => {
      const target = args[0];
      const map = {
        [GL.ARRAY_BUFFER]: 'ARRAY_BUFFER_BINDING',
        [GL.ELEMENT_ARRAY_BUFFER]: 'ELEMENT_ARRAY_BUFFER_BINDING',
        [GL.COPY_READ_BUFFER]: 'COPY_READ_BUFFER_BINDING',
        [GL.COPY_WRITE_BUFFER]: 'COPY_WRITE_BUFFER_BINDING',
        [GL.PIXEL_PACK_BUFFER]: 'PIXEL_PACK_BUFFER_BINDING',
        [GL.PIXEL_UNPACK_BUFFER]: 'PIXEL_UNPACK_BUFFER_BINDING',
        [GL.TRANSFORM_FEEDBACK_BUFFER]: 'TRANSFORM_FEEDBACK_BUFFER_BINDING',
        [GL.UNIFORM_BUFFER]: 'UNIFORM_BUFFER_BINDING',
      };
      const key = map[target];
      return key ? [{ key, value: args[1] }] : [];
    },
  },

  bindFramebuffer: {
    keys: (args) => {
      const target = args[0];
      const out = [];
      if (target === GL.FRAMEBUFFER || target === GL.DRAW_FRAMEBUFFER) {
        out.push({ key: 'DRAW_FRAMEBUFFER_BINDING', value: args[1] });
      }
      if (target === GL.FRAMEBUFFER || target === GL.READ_FRAMEBUFFER) {
        out.push({ key: 'READ_FRAMEBUFFER_BINDING', value: args[1] });
      }
      // Also maintain the WebGL1-style key
      if (target === GL.FRAMEBUFFER) {
        out.push({ key: 'FRAMEBUFFER_BINDING', value: args[1] });
      }
      return out;
    },
  },

  bindRenderbuffer: {
    keys: (args) => [{ key: 'RENDERBUFFER_BINDING', value: args[1] }],
  },

  bindTexture: {
    keys: (args, cache) => {
      const unit = (cache.ACTIVE_TEXTURE || GL.TEXTURE0) - GL.TEXTURE0;
      const target = args[0];
      const map = {
        [GL.TEXTURE_2D]: 'TEXTURE_BINDING_2D',
        [GL.TEXTURE_CUBE_MAP]: 'TEXTURE_BINDING_CUBE_MAP',
        [GL.TEXTURE_3D]: 'TEXTURE_BINDING_3D',
        [GL.TEXTURE_2D_ARRAY]: 'TEXTURE_BINDING_2D_ARRAY',
      };
      const base = map[target];
      return base ? [{ key: `${base}_${unit}`, value: args[1] }] : [];
    },
  },

  bindVertexArray: {
    keys: (args) => [{ key: 'VERTEX_ARRAY_BINDING', value: args[0] }],
  },

  bindSampler: {
    keys: (args) => [{ key: `SAMPLER_BINDING_${args[0]}`, value: args[1] }],
  },

  bindTransformFeedback: {
    keys: (args) => [{ key: 'TRANSFORM_FEEDBACK_BINDING', value: args[1] }],
  },

  blendEquation: {
    keys: (args) => [
      { key: 'BLEND_EQUATION_RGB', value: args[0] },
      { key: 'BLEND_EQUATION_ALPHA', value: args[0] },
    ],
  },

  blendEquationSeparate: {
    keys: (args) => [
      { key: 'BLEND_EQUATION_RGB', value: args[0] },
      { key: 'BLEND_EQUATION_ALPHA', value: args[1] },
    ],
  },

  blendFunc: {
    keys: (args) => [
      { key: 'BLEND_SRC_RGB', value: args[0] },
      { key: 'BLEND_SRC_ALPHA', value: args[0] },
      { key: 'BLEND_DST_RGB', value: args[1] },
      { key: 'BLEND_DST_ALPHA', value: args[1] },
    ],
  },

  blendFuncSeparate: {
    keys: (args) => [
      { key: 'BLEND_SRC_RGB', value: args[0] },
      { key: 'BLEND_DST_RGB', value: args[1] },
      { key: 'BLEND_SRC_ALPHA', value: args[2] },
      { key: 'BLEND_DST_ALPHA', value: args[3] },
    ],
  },

  clearColor: {
    keys: (args) => [{ key: 'COLOR_CLEAR_VALUE', value: [args[0], args[1], args[2], args[3]] }],
  },

  clearDepth: {
    keys: (args) => [{ key: 'DEPTH_CLEAR_VALUE', value: args[0] }],
  },

  clearStencil: {
    keys: (args) => [{ key: 'STENCIL_CLEAR_VALUE', value: args[0] }],
  },

  colorMask: {
    keys: (args) => [{ key: 'COLOR_WRITEMASK', value: [args[0], args[1], args[2], args[3]] }],
  },

  cullFace: {
    keys: (args) => [{ key: 'CULL_FACE_MODE', value: args[0] }],
  },

  depthFunc: {
    keys: (args) => [{ key: 'DEPTH_FUNC', value: args[0] }],
  },

  depthMask: {
    keys: (args) => [{ key: 'DEPTH_WRITEMASK', value: args[0] }],
  },

  depthRange: {
    keys: (args) => [{ key: 'DEPTH_RANGE', value: [args[0], args[1]] }],
  },

  disable: {
    keys: (args) => [{ key: capName(args[0]), value: false }],
  },

  enable: {
    keys: (args) => [{ key: capName(args[0]), value: true }],
  },

  disableVertexAttribArray: {
    keys: (args) => [{ key: `VERTEX_ATTRIB_ARRAY_ENABLED_${args[0]}`, value: false }],
  },

  enableVertexAttribArray: {
    keys: (args) => [{ key: `VERTEX_ATTRIB_ARRAY_ENABLED_${args[0]}`, value: true }],
  },

  frontFace: {
    keys: (args) => [{ key: 'FRONT_FACE', value: args[0] }],
  },

  hint: {
    keys: (args) => {
      const map = {
        [GL.GENERATE_MIPMAP_HINT]: 'GENERATE_MIPMAP_HINT',
        [GL.FRAGMENT_SHADER_DERIVATIVE_HINT]: 'FRAGMENT_SHADER_DERIVATIVE_HINT',
      };
      const key = map[args[0]];
      return key ? [{ key, value: args[1] }] : [];
    },
  },

  lineWidth: {
    keys: (args) => [{ key: 'LINE_WIDTH', value: args[0] }],
  },

  pixelStorei: {
    keys: (args) => {
      const map = {
        [GL.PACK_ALIGNMENT]: 'PACK_ALIGNMENT',
        [GL.UNPACK_ALIGNMENT]: 'UNPACK_ALIGNMENT',
        [GL.UNPACK_COLORSPACE_CONVERSION_WEBGL]: 'UNPACK_COLORSPACE_CONVERSION_WEBGL',
        [GL.UNPACK_FLIP_Y_WEBGL]: 'UNPACK_FLIP_Y_WEBGL',
        [GL.UNPACK_PREMULTIPLY_ALPHA_WEBGL]: 'UNPACK_PREMULTIPLY_ALPHA_WEBGL',
        [GL.PACK_ROW_LENGTH]: 'PACK_ROW_LENGTH',
        [GL.PACK_SKIP_PIXELS]: 'PACK_SKIP_PIXELS',
        [GL.PACK_SKIP_ROWS]: 'PACK_SKIP_ROWS',
        [GL.UNPACK_ROW_LENGTH]: 'UNPACK_ROW_LENGTH',
        [GL.UNPACK_IMAGE_HEIGHT]: 'UNPACK_IMAGE_HEIGHT',
        [GL.UNPACK_SKIP_PIXELS]: 'UNPACK_SKIP_PIXELS',
        [GL.UNPACK_SKIP_ROWS]: 'UNPACK_SKIP_ROWS',
        [GL.UNPACK_SKIP_IMAGES]: 'UNPACK_SKIP_IMAGES',
      };
      const key = map[args[0]];
      return key ? [{ key, value: args[1] }] : [];
    },
  },

  polygonOffset: {
    keys: (args) => [
      { key: 'POLYGON_OFFSET_FACTOR', value: args[0] },
      { key: 'POLYGON_OFFSET_UNITS', value: args[1] },
    ],
  },

  sampleCoverage: {
    keys: (args) => [
      { key: 'SAMPLE_COVERAGE_VALUE', value: args[0] },
      { key: 'SAMPLE_COVERAGE_INVERT', value: args[1] },
    ],
  },

  scissor: {
    keys: (args) => [{ key: 'SCISSOR_BOX', value: [args[0], args[1], args[2], args[3]] }],
  },

  stencilFunc: {
    keys: (args) => [
      { key: 'STENCIL_FUNC', value: args[0] },
      { key: 'STENCIL_REF', value: args[1] },
      { key: 'STENCIL_VALUE_MASK', value: args[2] },
      { key: 'STENCIL_BACK_FUNC', value: args[0] },
      { key: 'STENCIL_BACK_REF', value: args[1] },
      { key: 'STENCIL_BACK_VALUE_MASK', value: args[2] },
    ],
  },

  stencilFuncSeparate: {
    keys: (args) => {
      const face = args[0];
      const out = [];
      if (face === GL.FRONT || face === GL.FRONT_AND_BACK) {
        out.push({ key: 'STENCIL_FUNC', value: args[1] });
        out.push({ key: 'STENCIL_REF', value: args[2] });
        out.push({ key: 'STENCIL_VALUE_MASK', value: args[3] });
      }
      if (face === GL.BACK || face === GL.FRONT_AND_BACK) {
        out.push({ key: 'STENCIL_BACK_FUNC', value: args[1] });
        out.push({ key: 'STENCIL_BACK_REF', value: args[2] });
        out.push({ key: 'STENCIL_BACK_VALUE_MASK', value: args[3] });
      }
      return out;
    },
  },

  stencilMask: {
    keys: (args) => [
      { key: 'STENCIL_WRITEMASK', value: args[0] },
      { key: 'STENCIL_BACK_WRITEMASK', value: args[0] },
    ],
  },

  stencilMaskSeparate: {
    keys: (args) => {
      const face = args[0];
      const out = [];
      if (face === GL.FRONT || face === GL.FRONT_AND_BACK) {
        out.push({ key: 'STENCIL_WRITEMASK', value: args[1] });
      }
      if (face === GL.BACK || face === GL.FRONT_AND_BACK) {
        out.push({ key: 'STENCIL_BACK_WRITEMASK', value: args[1] });
      }
      return out;
    },
  },

  stencilOp: {
    keys: (args) => [
      { key: 'STENCIL_FAIL', value: args[0] },
      { key: 'STENCIL_PASS_DEPTH_FAIL', value: args[1] },
      { key: 'STENCIL_PASS_DEPTH_PASS', value: args[2] },
      { key: 'STENCIL_BACK_FAIL', value: args[0] },
      { key: 'STENCIL_BACK_PASS_DEPTH_FAIL', value: args[1] },
      { key: 'STENCIL_BACK_PASS_DEPTH_PASS', value: args[2] },
    ],
  },

  stencilOpSeparate: {
    keys: (args) => {
      const face = args[0];
      const out = [];
      if (face === GL.FRONT || face === GL.FRONT_AND_BACK) {
        out.push({ key: 'STENCIL_FAIL', value: args[1] });
        out.push({ key: 'STENCIL_PASS_DEPTH_FAIL', value: args[2] });
        out.push({ key: 'STENCIL_PASS_DEPTH_PASS', value: args[3] });
      }
      if (face === GL.BACK || face === GL.FRONT_AND_BACK) {
        out.push({ key: 'STENCIL_BACK_FAIL', value: args[1] });
        out.push({ key: 'STENCIL_BACK_PASS_DEPTH_FAIL', value: args[2] });
        out.push({ key: 'STENCIL_BACK_PASS_DEPTH_PASS', value: args[3] });
      }
      return out;
    },
  },

  useProgram: {
    keys: (args) => [{ key: 'CURRENT_PROGRAM', value: args[0] }],
  },

  viewport: {
    keys: (args) => [{ key: 'VIEWPORT', value: [args[0], args[1], args[2], args[3]] }],
  },

  vertexAttribPointer: {
    keys: (args, cache) => [
      { key: `VERTEX_ATTRIB_ARRAY_SIZE_${args[0]}`, value: args[1] },
      { key: `VERTEX_ATTRIB_ARRAY_TYPE_${args[0]}`, value: args[2] },
      { key: `VERTEX_ATTRIB_ARRAY_NORMALIZED_${args[0]}`, value: args[3] },
      { key: `VERTEX_ATTRIB_ARRAY_STRIDE_${args[0]}`, value: args[4] },
      { key: `VERTEX_ATTRIB_ARRAY_POINTER_${args[0]}`, value: args[5] },
      { key: `VERTEX_ATTRIB_ARRAY_BUFFER_BINDING_${args[0]}`, value: cache.ARRAY_BUFFER_BINDING },
    ],
  },

  vertexAttribDivisor: {
    keys: (args) => [{ key: `VERTEX_ATTRIB_ARRAY_DIVISOR_${args[0]}`, value: args[1] }],
  },
};

// Generate uniform entries: uniform[1234][fi][v]?, uniformMatrix[234]fv
for (const suffix of ['1f', '2f', '3f', '4f', '1i', '2i', '3i', '4i']) {
  const count = parseInt(suffix[0]);
  STATE_SCHEMA[`uniform${suffix}`] = {
    keys: (args) => {
      const loc = args[0];
      if (!loc?.sourceUniformName) return [];
      const vals = [];
      for (let i = 0; i < count; i++) vals.push(args[1 + i]);
      return [{ key: `UNIFORM_${loc.sourceProgram?.id}_${loc.sourceUniformName}`, value: vals }];
    },
  };
  STATE_SCHEMA[`uniform${suffix}v`] = {
    keys: (args) => {
      const loc = args[0];
      if (!loc?.sourceUniformName) return [];
      return [{ key: `UNIFORM_${loc.sourceProgram?.id}_${loc.sourceUniformName}`, value: args[1] }];
    },
  };
}
for (const dim of ['2', '3', '4']) {
  STATE_SCHEMA[`uniformMatrix${dim}fv`] = {
    keys: (args) => {
      const loc = args[0];
      if (!loc?.sourceUniformName) return [];
      return [{ key: `UNIFORM_${loc.sourceProgram?.id}_${loc.sourceUniformName}`, value: args[2] }];
    },
  };
}

// vertexAttrib[1234]f[v]
for (const suffix of ['1f', '2f', '3f', '4f']) {
  const count = parseInt(suffix[0]);
  STATE_SCHEMA[`vertexAttrib${suffix}`] = {
    keys: (args) => {
      const v = [0, 0, 0, 1];
      for (let i = 0; i < count; i++) v[i] = args[1 + i];
      return [{ key: `CURRENT_VERTEX_ATTRIB_${args[0]}`, value: v }];
    },
  };
  STATE_SCHEMA[`vertexAttrib${suffix}v`] = {
    keys: (args) => {
      const v = [args[1][0] || 0, args[1][1] || 0, args[1][2] || 0, count < 4 ? 1 : (args[1][3] || 0)];
      return [{ key: `CURRENT_VERTEX_ATTRIB_${args[0]}`, value: v }];
    },
  };
}

// ── Cap name mapping for enable/disable ───────────────────────────────────

const CAP_NAMES = {
  [GL.BLEND]: 'BLEND',
  [GL.CULL_FACE]: 'CULL_FACE',
  [GL.DEPTH_TEST]: 'DEPTH_TEST',
  [GL.DITHER]: 'DITHER',
  [GL.POLYGON_OFFSET_FILL]: 'POLYGON_OFFSET_FILL',
  [GL.SAMPLE_ALPHA_TO_COVERAGE]: 'SAMPLE_ALPHA_TO_COVERAGE',
  [GL.SAMPLE_COVERAGE]: 'SAMPLE_COVERAGE',
  [GL.SCISSOR_TEST]: 'SCISSOR_TEST',
  [GL.STENCIL_TEST]: 'STENCIL_TEST',
  [GL.RASTERIZER_DISCARD]: 'RASTERIZER_DISCARD',
};

function capName(cap) {
  return CAP_NAMES[cap] || `CAP_${cap}`;
}

// ── RedundancyChecker ─────────────────────────────────────────────────────

export class RedundancyChecker {
  constructor() {
    this.stateCache = {};
    this.redundantCalls = 0;
    this.totalCalls = 0;
  }

  /**
   * Initialize the cache from a StateSnapshot (taken at frame start).
   */
  initFromSnapshot(snapshot) {
    this.stateCache = {};
    this.redundantCalls = 0;
    this.totalCalls = 0;

    if (!snapshot) return;

    const p = snapshot.parameters;
    // Copy all numeric-keyed parameters into string-keyed cache
    for (const [enumVal, val] of Object.entries(p)) {
      const name = GL_PARAM_TO_NAME[enumVal];
      if (name) {
        this.stateCache[name] = cloneVal(val);
      }
    }

    // Texture bindings
    if (snapshot.textureBindings) {
      for (const tb of snapshot.textureBindings) {
        const unit = tb.unit - GL.TEXTURE0;
        if (tb.texture2D) this.stateCache[`TEXTURE_BINDING_2D_${unit}`] = tb.texture2D;
        if (tb.textureCubeMap) this.stateCache[`TEXTURE_BINDING_CUBE_MAP_${unit}`] = tb.textureCubeMap;
        if (tb.texture3D) this.stateCache[`TEXTURE_BINDING_3D_${unit}`] = tb.texture3D;
        if (tb.texture2DArray) this.stateCache[`TEXTURE_BINDING_2D_ARRAY_${unit}`] = tb.texture2DArray;
        if (tb.sampler) this.stateCache[`SAMPLER_BINDING_${unit}`] = tb.sampler;
      }
    }

    // Attribs
    if (snapshot.attribs) {
      for (let i = 0; i < snapshot.attribs.length; i++) {
        const a = snapshot.attribs[i];
        this.stateCache[`VERTEX_ATTRIB_ARRAY_ENABLED_${i}`] = a.enabled;
        this.stateCache[`VERTEX_ATTRIB_ARRAY_SIZE_${i}`] = a.size;
        this.stateCache[`VERTEX_ATTRIB_ARRAY_TYPE_${i}`] = a.type;
        this.stateCache[`VERTEX_ATTRIB_ARRAY_NORMALIZED_${i}`] = a.normalized;
        this.stateCache[`VERTEX_ATTRIB_ARRAY_STRIDE_${i}`] = a.stride;
        this.stateCache[`VERTEX_ATTRIB_ARRAY_BUFFER_BINDING_${i}`] = a.buffer;
        this.stateCache[`VERTEX_ATTRIB_ARRAY_DIVISOR_${i}`] = a.divisor;
        if (a.value) this.stateCache[`CURRENT_VERTEX_ATTRIB_${i}`] = cloneVal(a.value);
      }
    }
  }

  /**
   * Process a GL call. Returns true if the call is redundant.
   * Also updates the shadow cache.
   */
  processCall(name, args) {
    this.totalCalls++;

    const schema = STATE_SCHEMA[name];
    if (!schema) return false;

    const entries = schema.keys(args, this.stateCache);
    if (entries.length === 0) return false;

    // Check if ALL values are already cached (→ redundant)
    let redundant = true;
    for (const { key, value } of entries) {
      if (!valEqual(this.stateCache[key], value)) {
        redundant = false;
        break;
      }
    }

    // Update cache regardless
    for (const { key, value } of entries) {
      this.stateCache[key] = cloneVal(value);
    }

    if (redundant) {
      this.redundantCalls++;
    }

    return redundant;
  }

  /**
   * Get summary statistics.
   */
  getStats() {
    return {
      totalCalls: this.totalCalls,
      redundantCalls: this.redundantCalls,
      percentage: this.totalCalls > 0
        ? ((this.redundantCalls / this.totalCalls) * 100).toFixed(1)
        : '0.0',
    };
  }
}

// ── GL param enum → name mapping (for initFromSnapshot) ──────────────────

const GL_PARAM_TO_NAME = {};
const PARAM_NAMES = [
  'ACTIVE_TEXTURE', 'ARRAY_BUFFER_BINDING', 'BLEND', 'BLEND_COLOR',
  'BLEND_DST_ALPHA', 'BLEND_DST_RGB', 'BLEND_EQUATION_ALPHA', 'BLEND_EQUATION_RGB',
  'BLEND_SRC_ALPHA', 'BLEND_SRC_RGB', 'COLOR_CLEAR_VALUE', 'COLOR_WRITEMASK',
  'CULL_FACE', 'CULL_FACE_MODE', 'CURRENT_PROGRAM', 'DEPTH_CLEAR_VALUE',
  'DEPTH_FUNC', 'DEPTH_RANGE', 'DEPTH_TEST', 'DEPTH_WRITEMASK', 'DITHER',
  'ELEMENT_ARRAY_BUFFER_BINDING', 'FRAMEBUFFER_BINDING', 'FRONT_FACE',
  'GENERATE_MIPMAP_HINT', 'LINE_WIDTH', 'PACK_ALIGNMENT', 'POLYGON_OFFSET_FACTOR',
  'POLYGON_OFFSET_FILL', 'POLYGON_OFFSET_UNITS', 'RENDERBUFFER_BINDING',
  'SAMPLE_ALPHA_TO_COVERAGE', 'SAMPLE_COVERAGE', 'SAMPLE_COVERAGE_INVERT',
  'SAMPLE_COVERAGE_VALUE', 'SCISSOR_BOX', 'SCISSOR_TEST',
  'STENCIL_BACK_FAIL', 'STENCIL_BACK_FUNC', 'STENCIL_BACK_PASS_DEPTH_FAIL',
  'STENCIL_BACK_PASS_DEPTH_PASS', 'STENCIL_BACK_REF', 'STENCIL_BACK_VALUE_MASK',
  'STENCIL_BACK_WRITEMASK', 'STENCIL_CLEAR_VALUE', 'STENCIL_FAIL', 'STENCIL_FUNC',
  'STENCIL_PASS_DEPTH_FAIL', 'STENCIL_PASS_DEPTH_PASS', 'STENCIL_REF',
  'STENCIL_TEST', 'STENCIL_VALUE_MASK', 'STENCIL_WRITEMASK',
  'TEXTURE_BINDING_2D', 'TEXTURE_BINDING_CUBE_MAP', 'UNPACK_ALIGNMENT',
  'UNPACK_COLORSPACE_CONVERSION_WEBGL', 'UNPACK_FLIP_Y_WEBGL',
  'UNPACK_PREMULTIPLY_ALPHA_WEBGL', 'VIEWPORT',
  // WebGL2
  'COPY_READ_BUFFER_BINDING', 'COPY_WRITE_BUFFER_BINDING',
  'DRAW_FRAMEBUFFER_BINDING', 'FRAGMENT_SHADER_DERIVATIVE_HINT',
  'PACK_ROW_LENGTH', 'PACK_SKIP_PIXELS', 'PACK_SKIP_ROWS',
  'PIXEL_PACK_BUFFER_BINDING', 'PIXEL_UNPACK_BUFFER_BINDING',
  'RASTERIZER_DISCARD', 'READ_BUFFER', 'READ_FRAMEBUFFER_BINDING',
  'SAMPLER_BINDING', 'TEXTURE_BINDING_2D_ARRAY', 'TEXTURE_BINDING_3D',
  'TRANSFORM_FEEDBACK_ACTIVE', 'TRANSFORM_FEEDBACK_BINDING',
  'TRANSFORM_FEEDBACK_BUFFER_BINDING', 'TRANSFORM_FEEDBACK_PAUSED',
  'UNIFORM_BUFFER_BINDING', 'UNPACK_IMAGE_HEIGHT', 'UNPACK_ROW_LENGTH',
  'UNPACK_SKIP_IMAGES', 'UNPACK_SKIP_PIXELS', 'UNPACK_SKIP_ROWS',
  'VERTEX_ARRAY_BINDING',
];

for (const name of PARAM_NAMES) {
  if (GL[name] !== undefined) {
    GL_PARAM_TO_NAME[GL[name]] = name;
  }
}
