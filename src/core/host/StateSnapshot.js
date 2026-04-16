// StateSnapshot — captures the complete GL parameter state at a point in time.
// Ported from upstream core/host/StateSnapshot.js with WebGL2 additions.

import GL from '../shared/GLConsts.js';
import { isWebGL2 } from '../shared/Utilities.js';

// WebGL1 state parameters to capture.
const WEBGL1_PARAMS = [
  GL.ACTIVE_TEXTURE,
  GL.ARRAY_BUFFER_BINDING,
  GL.BLEND,
  GL.BLEND_COLOR,
  GL.BLEND_DST_ALPHA,
  GL.BLEND_DST_RGB,
  GL.BLEND_EQUATION_ALPHA,
  GL.BLEND_EQUATION_RGB,
  GL.BLEND_SRC_ALPHA,
  GL.BLEND_SRC_RGB,
  GL.COLOR_CLEAR_VALUE,
  GL.COLOR_WRITEMASK,
  GL.CULL_FACE,
  GL.CULL_FACE_MODE,
  GL.CURRENT_PROGRAM,
  GL.DEPTH_CLEAR_VALUE,
  GL.DEPTH_FUNC,
  GL.DEPTH_RANGE,
  GL.DEPTH_TEST,
  GL.DEPTH_WRITEMASK,
  GL.DITHER,
  GL.ELEMENT_ARRAY_BUFFER_BINDING,
  GL.FRAMEBUFFER_BINDING,
  GL.FRONT_FACE,
  GL.GENERATE_MIPMAP_HINT,
  GL.LINE_WIDTH,
  GL.PACK_ALIGNMENT,
  GL.POLYGON_OFFSET_FACTOR,
  GL.POLYGON_OFFSET_FILL,
  GL.POLYGON_OFFSET_UNITS,
  GL.RENDERBUFFER_BINDING,
  GL.SAMPLE_ALPHA_TO_COVERAGE,
  GL.SAMPLE_COVERAGE,
  GL.SAMPLE_COVERAGE_INVERT,
  GL.SAMPLE_COVERAGE_VALUE,
  GL.SCISSOR_BOX,
  GL.SCISSOR_TEST,
  GL.STENCIL_BACK_FAIL,
  GL.STENCIL_BACK_FUNC,
  GL.STENCIL_BACK_PASS_DEPTH_FAIL,
  GL.STENCIL_BACK_PASS_DEPTH_PASS,
  GL.STENCIL_BACK_REF,
  GL.STENCIL_BACK_VALUE_MASK,
  GL.STENCIL_BACK_WRITEMASK,
  GL.STENCIL_CLEAR_VALUE,
  GL.STENCIL_FAIL,
  GL.STENCIL_FUNC,
  GL.STENCIL_PASS_DEPTH_FAIL,
  GL.STENCIL_PASS_DEPTH_PASS,
  GL.STENCIL_REF,
  GL.STENCIL_TEST,
  GL.STENCIL_VALUE_MASK,
  GL.STENCIL_WRITEMASK,
  GL.TEXTURE_BINDING_2D,
  GL.TEXTURE_BINDING_CUBE_MAP,
  GL.UNPACK_ALIGNMENT,
  GL.UNPACK_COLORSPACE_CONVERSION_WEBGL,
  GL.UNPACK_FLIP_Y_WEBGL,
  GL.UNPACK_PREMULTIPLY_ALPHA_WEBGL,
  GL.VIEWPORT,
];

// Additional WebGL2-specific state parameters.
const WEBGL2_PARAMS = [
  GL.COPY_READ_BUFFER_BINDING,
  GL.COPY_WRITE_BUFFER_BINDING,
  GL.DRAW_FRAMEBUFFER_BINDING,
  GL.FRAGMENT_SHADER_DERIVATIVE_HINT,
  GL.PACK_ROW_LENGTH,
  GL.PACK_SKIP_PIXELS,
  GL.PACK_SKIP_ROWS,
  GL.PIXEL_PACK_BUFFER_BINDING,
  GL.PIXEL_UNPACK_BUFFER_BINDING,
  GL.RASTERIZER_DISCARD,
  GL.READ_BUFFER,
  GL.READ_FRAMEBUFFER_BINDING,
  GL.SAMPLER_BINDING,
  GL.TEXTURE_BINDING_2D_ARRAY,
  GL.TEXTURE_BINDING_3D,
  GL.TRANSFORM_FEEDBACK_ACTIVE,
  GL.TRANSFORM_FEEDBACK_BINDING,
  GL.TRANSFORM_FEEDBACK_BUFFER_BINDING,
  GL.TRANSFORM_FEEDBACK_PAUSED,
  GL.UNIFORM_BUFFER_BINDING,
  GL.UNPACK_IMAGE_HEIGHT,
  GL.UNPACK_ROW_LENGTH,
  GL.UNPACK_SKIP_IMAGES,
  GL.UNPACK_SKIP_PIXELS,
  GL.UNPACK_SKIP_ROWS,
  GL.VERTEX_ARRAY_BINDING,
];

export class StateSnapshot {
  constructor(rawgl) {
    this.parameters = {};
    this.attribs = [];
    this.textureBindings = [];
    this.isWebGL2 = isWebGL2(rawgl);

    const gl = rawgl;

    // Capture global parameters
    const params = this.isWebGL2
      ? [...WEBGL1_PARAMS, ...WEBGL2_PARAMS]
      : WEBGL1_PARAMS;

    for (const p of params) {
      try {
        this.parameters[p] = gl.getParameter(p);
      } catch {
        this.parameters[p] = null;
      }
    }

    // Capture vertex attrib state
    const maxAttribs = gl.getParameter(GL.MAX_VERTEX_ATTRIBS);
    for (let i = 0; i < maxAttribs; i++) {
      this.attribs.push({
        enabled: gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_ENABLED),
        buffer: gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING),
        size: gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_SIZE),
        stride: gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_STRIDE),
        type: gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_TYPE),
        normalized: gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_NORMALIZED),
        value: gl.getVertexAttrib(i, GL.CURRENT_VERTEX_ATTRIB),
        divisor: this.isWebGL2 ? gl.getVertexAttrib(i, GL.VERTEX_ATTRIB_ARRAY_DIVISOR) : 0,
      });
    }

    // Capture texture bindings per unit
    const maxTextureUnits = gl.getParameter(GL.MAX_COMBINED_TEXTURE_IMAGE_UNITS);
    const savedUnit = gl.getParameter(GL.ACTIVE_TEXTURE);
    for (let i = 0; i < Math.min(maxTextureUnits, 32); i++) {
      gl.activeTexture(GL.TEXTURE0 + i);
      const binding = {
        unit: GL.TEXTURE0 + i,
        texture2D: gl.getParameter(GL.TEXTURE_BINDING_2D),
        textureCubeMap: gl.getParameter(GL.TEXTURE_BINDING_CUBE_MAP),
      };
      if (this.isWebGL2) {
        binding.texture3D = gl.getParameter(GL.TEXTURE_BINDING_3D);
        binding.texture2DArray = gl.getParameter(GL.TEXTURE_BINDING_2D_ARRAY);
        binding.sampler = gl.getParameter(GL.SAMPLER_BINDING);
      }
      this.textureBindings.push(binding);
    }
    gl.activeTexture(savedUnit);

    // Capture draw buffers (WebGL2)
    if (this.isWebGL2) {
      const maxDrawBuffers = gl.getParameter(GL.MAX_DRAW_BUFFERS);
      this.drawBuffers = [];
      for (let i = 0; i < maxDrawBuffers; i++) {
        this.drawBuffers.push(gl.getParameter(GL.DRAW_BUFFER0 + i));
      }
    }

    // Capture UBO bindings (WebGL2)
    if (this.isWebGL2) {
      const maxUBOBindings = gl.getParameter(GL.MAX_UNIFORM_BUFFER_BINDINGS);
      this.uniformBufferBindings = [];
      for (let i = 0; i < Math.min(maxUBOBindings, 24); i++) {
        this.uniformBufferBindings.push({
          buffer: gl.getIndexedParameter(GL.UNIFORM_BUFFER_BINDING, i),
          start: gl.getIndexedParameter(GL.UNIFORM_BUFFER_START, i),
          size: gl.getIndexedParameter(GL.UNIFORM_BUFFER_SIZE, i),
        });
      }
    }
  }

  /**
   * Apply this snapshot's state to a GL context (used during replay).
   */
  apply(gl) {
    const p = this.parameters;

    gl.clearColor(...(p[GL.COLOR_CLEAR_VALUE] || [0, 0, 0, 0]));
    gl.clearDepth(p[GL.DEPTH_CLEAR_VALUE] ?? 1);
    gl.clearStencil(p[GL.STENCIL_CLEAR_VALUE] ?? 0);

    p[GL.BLEND] ? gl.enable(gl.BLEND) : gl.disable(gl.BLEND);
    p[GL.CULL_FACE] ? gl.enable(gl.CULL_FACE) : gl.disable(gl.CULL_FACE);
    p[GL.DEPTH_TEST] ? gl.enable(gl.DEPTH_TEST) : gl.disable(gl.DEPTH_TEST);
    p[GL.DITHER] ? gl.enable(gl.DITHER) : gl.disable(gl.DITHER);
    p[GL.POLYGON_OFFSET_FILL] ? gl.enable(gl.POLYGON_OFFSET_FILL) : gl.disable(gl.POLYGON_OFFSET_FILL);
    p[GL.SAMPLE_ALPHA_TO_COVERAGE] ? gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE) : gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    p[GL.SAMPLE_COVERAGE] ? gl.enable(gl.SAMPLE_COVERAGE) : gl.disable(gl.SAMPLE_COVERAGE);
    p[GL.SCISSOR_TEST] ? gl.enable(gl.SCISSOR_TEST) : gl.disable(gl.SCISSOR_TEST);
    p[GL.STENCIL_TEST] ? gl.enable(gl.STENCIL_TEST) : gl.disable(gl.STENCIL_TEST);

    gl.blendFuncSeparate(
      p[GL.BLEND_SRC_RGB] ?? gl.ONE,
      p[GL.BLEND_DST_RGB] ?? gl.ZERO,
      p[GL.BLEND_SRC_ALPHA] ?? gl.ONE,
      p[GL.BLEND_DST_ALPHA] ?? gl.ZERO
    );
    gl.blendEquationSeparate(
      p[GL.BLEND_EQUATION_RGB] ?? gl.FUNC_ADD,
      p[GL.BLEND_EQUATION_ALPHA] ?? gl.FUNC_ADD
    );
    if (p[GL.BLEND_COLOR]) {
      gl.blendColor(...p[GL.BLEND_COLOR]);
    }

    gl.colorMask(...(p[GL.COLOR_WRITEMASK] || [true, true, true, true]));
    gl.cullFace(p[GL.CULL_FACE_MODE] ?? gl.BACK);
    gl.frontFace(p[GL.FRONT_FACE] ?? gl.CCW);

    gl.depthFunc(p[GL.DEPTH_FUNC] ?? gl.LESS);
    gl.depthMask(p[GL.DEPTH_WRITEMASK] ?? true);
    if (p[GL.DEPTH_RANGE]) {
      gl.depthRange(p[GL.DEPTH_RANGE][0], p[GL.DEPTH_RANGE][1]);
    }

    gl.lineWidth(p[GL.LINE_WIDTH] ?? 1);
    gl.polygonOffset(p[GL.POLYGON_OFFSET_FACTOR] ?? 0, p[GL.POLYGON_OFFSET_UNITS] ?? 0);

    gl.stencilFuncSeparate(gl.FRONT, p[GL.STENCIL_FUNC] ?? gl.ALWAYS, p[GL.STENCIL_REF] ?? 0, p[GL.STENCIL_VALUE_MASK] ?? 0xffffffff);
    gl.stencilFuncSeparate(gl.BACK, p[GL.STENCIL_BACK_FUNC] ?? gl.ALWAYS, p[GL.STENCIL_BACK_REF] ?? 0, p[GL.STENCIL_BACK_VALUE_MASK] ?? 0xffffffff);
    gl.stencilOpSeparate(gl.FRONT, p[GL.STENCIL_FAIL] ?? gl.KEEP, p[GL.STENCIL_PASS_DEPTH_FAIL] ?? gl.KEEP, p[GL.STENCIL_PASS_DEPTH_PASS] ?? gl.KEEP);
    gl.stencilOpSeparate(gl.BACK, p[GL.STENCIL_BACK_FAIL] ?? gl.KEEP, p[GL.STENCIL_BACK_PASS_DEPTH_FAIL] ?? gl.KEEP, p[GL.STENCIL_BACK_PASS_DEPTH_PASS] ?? gl.KEEP);
    gl.stencilMaskSeparate(gl.FRONT, p[GL.STENCIL_WRITEMASK] ?? 0xffffffff);
    gl.stencilMaskSeparate(gl.BACK, p[GL.STENCIL_BACK_WRITEMASK] ?? 0xffffffff);

    if (p[GL.SCISSOR_BOX]) {
      gl.scissor(...p[GL.SCISSOR_BOX]);
    }
    if (p[GL.VIEWPORT]) {
      gl.viewport(...p[GL.VIEWPORT]);
    }

    gl.pixelStorei(gl.PACK_ALIGNMENT, p[GL.PACK_ALIGNMENT] ?? 4);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, p[GL.UNPACK_ALIGNMENT] ?? 4);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, p[GL.UNPACK_FLIP_Y_WEBGL] ?? false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, p[GL.UNPACK_PREMULTIPLY_ALPHA_WEBGL] ?? false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, p[GL.UNPACK_COLORSPACE_CONVERSION_WEBGL] ?? gl.BROWSER_DEFAULT_WEBGL);

    gl.hint(gl.GENERATE_MIPMAP_HINT, p[GL.GENERATE_MIPMAP_HINT] ?? gl.DONT_CARE);

    // WebGL2 pixel store
    if (this.isWebGL2 && gl.pixelStorei) {
      gl.pixelStorei(GL.PACK_ROW_LENGTH, p[GL.PACK_ROW_LENGTH] ?? 0);
      gl.pixelStorei(GL.PACK_SKIP_PIXELS, p[GL.PACK_SKIP_PIXELS] ?? 0);
      gl.pixelStorei(GL.PACK_SKIP_ROWS, p[GL.PACK_SKIP_ROWS] ?? 0);
      gl.pixelStorei(GL.UNPACK_ROW_LENGTH, p[GL.UNPACK_ROW_LENGTH] ?? 0);
      gl.pixelStorei(GL.UNPACK_IMAGE_HEIGHT, p[GL.UNPACK_IMAGE_HEIGHT] ?? 0);
      gl.pixelStorei(GL.UNPACK_SKIP_PIXELS, p[GL.UNPACK_SKIP_PIXELS] ?? 0);
      gl.pixelStorei(GL.UNPACK_SKIP_ROWS, p[GL.UNPACK_SKIP_ROWS] ?? 0);
      gl.pixelStorei(GL.UNPACK_SKIP_IMAGES, p[GL.UNPACK_SKIP_IMAGES] ?? 0);
    }

    if (this.isWebGL2) {
      p[GL.RASTERIZER_DISCARD] ? gl.enable(gl.RASTERIZER_DISCARD) : gl.disable(gl.RASTERIZER_DISCARD);
    }
  }
}
