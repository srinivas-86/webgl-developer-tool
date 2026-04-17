// Replay Controller — replays captured frames on a mirror GL context.
// Ported from upstream core/replay/Controller.js, modernized to ESM.

import { EventSource } from '../shared/EventSource.js';
import { DRAW_CALL_NAMES } from '../shared/Info.js';
import { isWebGL2 } from '../shared/Utilities.js';
import { StateSnapshot } from '../host/StateSnapshot.js';
import { RedundancyChecker } from './RedundancyChecker.js';

function clearAndRestore(gl, bits) {
  const oldColorMask = gl.getParameter(gl.COLOR_WRITEMASK);
  const oldClearColor = gl.getParameter(gl.COLOR_CLEAR_VALUE);
  const oldDepthMask = gl.getParameter(gl.DEPTH_WRITEMASK);
  const oldClearDepth = gl.getParameter(gl.DEPTH_CLEAR_VALUE);
  const oldStencilFront = gl.getParameter(gl.STENCIL_WRITEMASK);
  const oldStencilBack = gl.getParameter(gl.STENCIL_BACK_WRITEMASK);
  const oldClearStencil = gl.getParameter(gl.STENCIL_CLEAR_VALUE);

  gl.colorMask(true, true, true, true);
  gl.clearColor(0, 0, 0, 0);
  gl.depthMask(true);
  gl.clearDepth(1);
  gl.stencilMask(0xffffffff);
  gl.clearStencil(0);
  gl.clear(bits);

  gl.colorMask(...oldColorMask);
  gl.clearColor(...oldClearColor);
  gl.depthMask(oldDepthMask);
  gl.clearDepth(oldClearDepth);
  gl.stencilMaskSeparate(gl.FRONT, oldStencilFront);
  gl.stencilMaskSeparate(gl.BACK, oldStencilBack);
  gl.clearStencil(oldClearStencil);
}

// Depth visualization shader (packs depth into color)
const DEPTH_FRAG_SOURCE = `
precision highp float;
vec4 packDepth(float v) {
  vec4 bitSh = vec4(256.0*256.0*256.0, 256.0*256.0, 256.0, 1.0);
  vec4 bitMsk = vec4(0.0, 1.0/256.0, 1.0/256.0, 1.0/256.0);
  vec4 res = fract(v * bitSh);
  res -= res.xxyz * bitMsk;
  return res;
}
void main() {
  gl_FragColor = packDepth(gl_FragCoord.z);
}`;

export class Controller {
  constructor() {
    this.canvas = null;
    this.gl = null;
    this.currentFrame = null;
    this.callIndex = 0;
    this.stepping = false;

    this.stepCompleted = new EventSource('stepCompleted');
  }

  /**
   * Set the output canvas for replay.
   */
  setOutput(canvas) {
    this.canvas = canvas;
    // Try WebGL2 first, fall back to WebGL1
    this.gl =
      canvas.getContext('webgl2', { preserveDrawingBuffer: true }) ||
      canvas.getContext('webgl', { preserveDrawingBuffer: true });
    if (!this.gl) {
      console.error('[gli] Could not create replay GL context');
    }
  }

  reset(force) {
    if (this.currentFrame && force) {
      // Clean up mirrored resources
      this._cleanupFrame();
    }
    this.currentFrame = null;
    this.callIndex = 0;
    this.stepping = false;
  }

  getCurrentState() {
    if (!this.gl) return null;
    return new StateSnapshot(this.gl);
  }

  /**
   * Open a frame for replay: restore all resource mirrors and initial state.
   */
  openFrame(frame, suppressEvents = false, force = false) {
    const gl = this.gl;
    if (!gl) return;

    // Resize canvas to match captured frame
    if (gl.canvas.width !== frame.canvasInfo.width || gl.canvas.height !== frame.canvasInfo.height) {
      gl.canvas.width = frame.canvasInfo.width;
      gl.canvas.height = frame.canvasInfo.height;
    }

    this.currentFrame = frame;

    // Restore all resource mirrors from captured versions
    this._restoreResources(frame, force);

    // Apply initial GL state
    if (frame.initialState) {
      frame.initialState.apply(gl);
    }

    // Apply all captured uniforms
    frame.applyUniforms(gl);

    // Bind resources from initial state
    this._bindInitialResources(frame);

    // Run redundancy analysis on all calls
    this._analyzeRedundancy(frame);

    this.callIndex = 0;
    if (!suppressEvents) {
      this.stepCompleted.fire(0);
    }
  }

  _analyzeRedundancy(frame) {
    const checker = new RedundancyChecker();
    checker.initFromSnapshot(frame.initialState);
    for (const call of frame.calls) {
      call.isRedundant = checker.processCall(call.name, call.args);
    }
    frame.redundancyStats = checker.getStats();
  }

  _restoreResources(frame, force) {
    const gl = this.gl;
    // Restore in dependency order: shaders, then programs, then everything else
    const shaders = [];
    const programs = [];
    const others = [];

    for (const rv of frame.resourceVersions) {
      const r = rv.resource;
      if (r.type === 'Shader') shaders.push(rv);
      else if (r.type === 'Program') programs.push(rv);
      else others.push(rv);
    }

    for (const rv of [...shaders, ...programs, ...others]) {
      try {
        rv.resource.restoreVersion(gl, rv.value, force);
      } catch (e) {
        console.warn(`[gli] Failed to restore ${rv.resource.type} ${rv.resource.id}:`, e);
      }
    }
  }

  _bindInitialResources(frame) {
    const gl = this.gl;
    const state = frame.initialState;
    if (!state) return;

    const p = state.parameters;

    // Bind element buffer
    const ebo = p[gl.ELEMENT_ARRAY_BUFFER_BINDING];
    if (ebo?.trackedObject?.mirror?.target) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo.trackedObject.mirror.target);
    }

    // Bind array buffer
    const vbo = p[gl.ARRAY_BUFFER_BINDING];
    if (vbo?.trackedObject?.mirror?.target) {
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo.trackedObject.mirror.target);
    }

    // Bind program
    const prog = p[gl.CURRENT_PROGRAM];
    if (prog?.trackedObject?.mirror?.target) {
      gl.useProgram(prog.trackedObject.mirror.target);
    }

    // Bind framebuffer
    const fbo = p[gl.FRAMEBUFFER_BINDING];
    if (fbo?.trackedObject?.mirror?.target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.trackedObject.mirror.target);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // Bind renderbuffer
    const rbo = p[gl.RENDERBUFFER_BINDING];
    if (rbo?.trackedObject?.mirror?.target) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, rbo.trackedObject.mirror.target);
    }

    // Bind textures
    if (state.textureBindings) {
      for (const tb of state.textureBindings) {
        gl.activeTexture(tb.unit);
        const tex2d = tb.texture2D;
        if (tex2d?.trackedObject?.mirror?.target) {
          gl.bindTexture(gl.TEXTURE_2D, tex2d.trackedObject.mirror.target);
        } else {
          gl.bindTexture(gl.TEXTURE_2D, null);
        }
        const texCube = tb.textureCubeMap;
        if (texCube?.trackedObject?.mirror?.target) {
          gl.bindTexture(gl.TEXTURE_CUBE_MAP, texCube.trackedObject.mirror.target);
        }
      }
      gl.activeTexture(p[gl.ACTIVE_TEXTURE] || gl.TEXTURE0);
    }
  }

  _cleanupFrame() {
    if (!this.currentFrame) return;
    for (const rv of this.currentFrame.resourceVersions) {
      try {
        rv.resource.disposeMirror();
      } catch {}
    }
  }

  /**
   * Issue a single call from the current frame.
   */
  issueCall(callIndex) {
    const gl = this.gl;
    if (!this.currentFrame) return false;
    if (this.callIndex >= this.currentFrame.calls.length) return false;

    if (callIndex >= 0) {
      this.callIndex = callIndex;
    } else {
      callIndex = this.callIndex;
    }

    const call = this.currentFrame.calls[callIndex];
    if (call.type === 0) {
      // MARK — skip
    } else {
      call.emit(gl);
    }

    return true;
  }

  beginStepping() {
    this.stepping = true;
  }

  endStepping(suppressEvents = false, overrideCallIndex) {
    this.stepping = false;
    if (!suppressEvents) {
      this.stepCompleted.fire(overrideCallIndex ?? this.callIndex);
    }
  }

  /**
   * Step through calls until (and including) the given call index.
   */
  stepUntil(callIndex) {
    if (this.callIndex > callIndex) {
      // Need to restart from the beginning
      const frame = this.currentFrame;
      this.reset();
      this.openFrame(frame, true);
    }

    const wasStepping = this.stepping;
    if (!wasStepping) this.beginStepping();

    while (this.callIndex <= callIndex) {
      if (this.issueCall(-1)) {
        this.callIndex++;
      } else {
        this.endStepping();
        return false;
      }
    }

    if (!wasStepping) this.endStepping();
    return true;
  }

  stepForward() {
    return this.stepUntil(this.callIndex);
  }

  stepBackward() {
    if (this.callIndex <= 1) return false;
    return this.stepUntil(this.callIndex - 2);
  }

  /**
   * Step until the next draw call.
   */
  stepUntilDraw() {
    this.beginStepping();
    while (this.issueCall(-1)) {
      const call = this.currentFrame.calls[this.callIndex];
      this.callIndex++;
      if (DRAW_CALL_NAMES.has(call.name)) break;
    }
    this.endStepping();
  }

  /**
   * Step through all remaining calls.
   */
  stepUntilEnd() {
    this.beginStepping();
    while (this.callIndex < this.currentFrame.calls.length) {
      if (!this.issueCall(-1)) break;
      this.callIndex++;
    }
    this.endStepping();
  }

  /**
   * Run an entire frame from start to finish.
   */
  runFrame(frame) {
    const gl = this.gl;
    if (!frame.canvasInfo.attributes?.preserveDrawingBuffer) {
      clearAndRestore(gl, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    }
    this.openFrame(frame, true);
    this.stepUntilEnd();
  }

  /**
   * Run a single draw call in isolation — other draws to the SAME framebuffer
   * are skipped, but draws to other framebuffers (render-to-texture passes
   * that populate resources sampled by the target) are kept so the target
   * has valid inputs to sample.
   */
  runIsolatedDraw(frame, targetCall) {
    this.openFrame(frame, true);
    const gl = this.gl;

    // Determine target's framebuffer by simulating fb bindings through the
    // captured call list up to the target call.
    const initialFbo = frame.initialState?.parameters?.[gl.FRAMEBUFFER_BINDING] || null;
    const fboAtCall = new Map(); // call -> fbo binding at time of call
    let curFbo = initialFbo;
    for (const c of frame.calls) {
      if (c.name === 'bindFramebuffer') {
        curFbo = c.args[1] || null;
      }
      fboAtCall.set(c, curFbo);
    }
    const targetFbo = fboAtCall.get(targetCall);

    this.beginStepping();
    while (this.callIndex < this.currentFrame.calls.length) {
      const call = this.currentFrame.calls[this.callIndex];

      let shouldExec = true;
      if (call === targetCall) {
        // Clear the target framebuffer before the target draw
        clearAndRestore(gl, gl.COLOR_BUFFER_BIT);
        shouldExec = true;
      } else if (call.name === 'clear') {
        // Skip clears to the target framebuffer (we already cleared), but
        // keep clears to other framebuffers (they prep sampled resources).
        shouldExec = fboAtCall.get(call) !== targetFbo;
      } else if (DRAW_CALL_NAMES.has(call.name)) {
        // Skip other draws to the SAME framebuffer as the target; keep
        // draws to other framebuffers so their outputs are available.
        shouldExec = fboAtCall.get(call) !== targetFbo;
      }

      if (shouldExec) {
        this.issueCall(-1);
      }

      this.callIndex++;
      if (call === targetCall) break;
    }

    const finalIdx = this.callIndex;
    this.endStepping(false, finalIdx);
  }

  /**
   * Run a frame with depth visualization (all color output replaced with depth).
   */
  runDepthDraw(frame) {
    // For depth visualization, we'd need to override fragment shaders.
    // This requires the mirror system to support shader overrides.
    // For now, delegate to a normal run with a note.
    console.log('[gli] Depth visualization not yet fully implemented — running normal replay');
    this.runFrame(frame);
  }
}
