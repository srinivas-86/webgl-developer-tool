// Frame and Call — the captured data produced by CaptureContext.
// Ported from upstream core/host/Frame.js, modernized to ESM.

import GL from '../shared/GLConsts.js';
import { cloneValue, now } from '../shared/Utilities.js';
import { isWebGLResource, classifyCall } from '../shared/Info.js';
import { StateSnapshot } from './StateSnapshot.js';

export const CallType = {
  MARK: 0,
  GL: 1,
};

export class Call {
  constructor(ordinal, type, name, sourceArgs, frame) {
    this.ordinal = ordinal;
    this.time = now();
    this.type = type;
    this.name = name;
    this.stack = null;
    this.isRedundant = false;
    this.info = classifyCall(name);

    // Clone arguments — typed arrays get copied, GL handles kept by reference.
    const args = [];
    for (let n = 0; n < sourceArgs.length; n++) {
      let a = cloneValue(sourceArgs[n]);
      if (a && a.trackedObject) {
        const tracked = a.trackedObject;
        args[n] = tracked;
        if (frame) {
          frame.markResourceRead(tracked);
          frame.markResourceWrite(tracked);
        }
      } else {
        args[n] = a;
      }
    }
    this.args = args;

    // Set upon completion
    this.duration = 0;
    this.result = null;
    this.error = null;
  }

  complete(result, error, stack) {
    this.duration = now() - this.time;
    this.result = result;
    this.error = error;
    if (stack) this.stack = stack;
  }

  /**
   * Transform captured args for replay on a mirror context.
   */
  transformArgs(gl) {
    const out = [];
    for (let n = 0; n < this.args.length; n++) {
      let a = this.args[n];
      if (a && a.mirror) {
        a = a.mirror.target;
      } else if (a && a.sourceUniformName) {
        a = gl.getUniformLocation(a.sourceProgram.mirror.target, a.sourceUniformName);
      }
      out[n] = a;
    }
    return out;
  }

  emit(gl) {
    const args = this.transformArgs(gl);
    try {
      gl[this.name].apply(gl, args);
    } catch (e) {
      console.warn(`[gli] replay exception in ${this.name}:`, e);
    }
  }
}

// ── Uniform type → setter mapping ─────────────────────────────────────────────
const uniformInfos = {
  [GL.FLOAT]: { fn: 'uniform1f', arr: 'uniform1fv' },
  [GL.FLOAT_VEC2]: { fn: 'uniform2f', arr: 'uniform2fv' },
  [GL.FLOAT_VEC3]: { fn: 'uniform3f', arr: 'uniform3fv' },
  [GL.FLOAT_VEC4]: { fn: 'uniform4f', arr: 'uniform4fv' },
  [GL.INT]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.INT_VEC2]: { fn: 'uniform2i', arr: 'uniform2iv' },
  [GL.INT_VEC3]: { fn: 'uniform3i', arr: 'uniform3iv' },
  [GL.INT_VEC4]: { fn: 'uniform4i', arr: 'uniform4iv' },
  [GL.UNSIGNED_INT]: { fn: 'uniform1ui', arr: 'uniform1uiv' },
  [GL.UNSIGNED_INT_VEC2]: { fn: 'uniform2ui', arr: 'uniform2uiv' },
  [GL.UNSIGNED_INT_VEC3]: { fn: 'uniform3ui', arr: 'uniform3uiv' },
  [GL.UNSIGNED_INT_VEC4]: { fn: 'uniform4ui', arr: 'uniform4uiv' },
  [GL.BOOL]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.BOOL_VEC2]: { fn: 'uniform2i', arr: 'uniform2iv' },
  [GL.BOOL_VEC3]: { fn: 'uniform3i', arr: 'uniform3iv' },
  [GL.BOOL_VEC4]: { fn: 'uniform4i', arr: 'uniform4iv' },
  [GL.FLOAT_MAT2]: { fn: 'uniformMatrix2fv', arr: 'uniformMatrix2fv' },
  [GL.FLOAT_MAT3]: { fn: 'uniformMatrix3fv', arr: 'uniformMatrix3fv' },
  [GL.FLOAT_MAT4]: { fn: 'uniformMatrix4fv', arr: 'uniformMatrix4fv' },
  [GL.FLOAT_MAT2x3]: { fn: 'uniformMatrix2x3fv', arr: 'uniformMatrix2x3fv' },
  [GL.FLOAT_MAT2x4]: { fn: 'uniformMatrix2x4fv', arr: 'uniformMatrix2x4fv' },
  [GL.FLOAT_MAT3x2]: { fn: 'uniformMatrix3x2fv', arr: 'uniformMatrix3x2fv' },
  [GL.FLOAT_MAT3x4]: { fn: 'uniformMatrix3x4fv', arr: 'uniformMatrix3x4fv' },
  [GL.FLOAT_MAT4x2]: { fn: 'uniformMatrix4x2fv', arr: 'uniformMatrix4x2fv' },
  [GL.FLOAT_MAT4x3]: { fn: 'uniformMatrix4x3fv', arr: 'uniformMatrix4x3fv' },
  [GL.SAMPLER_2D]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.SAMPLER_CUBE]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.SAMPLER_3D]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.SAMPLER_2D_SHADOW]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.SAMPLER_2D_ARRAY]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.SAMPLER_2D_ARRAY_SHADOW]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.SAMPLER_CUBE_SHADOW]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.INT_SAMPLER_2D]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.INT_SAMPLER_3D]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.INT_SAMPLER_CUBE]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.INT_SAMPLER_2D_ARRAY]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.UNSIGNED_INT_SAMPLER_2D]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.UNSIGNED_INT_SAMPLER_3D]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.UNSIGNED_INT_SAMPLER_CUBE]: { fn: 'uniform1i', arr: 'uniform1iv' },
  [GL.UNSIGNED_INT_SAMPLER_2D_ARRAY]: { fn: 'uniform1i', arr: 'uniform1iv' },
};

export class Frame {
  constructor(canvas, rawgl, frameNumber, resourceCache) {
    const attrs = rawgl.getContextAttributes ? rawgl.getContextAttributes() : {};
    this.canvasInfo = {
      width: canvas.width,
      height: canvas.height,
      attributes: attrs,
    };

    this.frameNumber = frameNumber;
    this.initialState = null; // set by caller after StateSnapshot is available
    this.endState = null;     // captured in end() below
    this.screenshot = null;

    this.hasCheckedRedundancy = false;
    this.redundantCalls = 0;

    this.resourcesUsed = [];
    this.resourcesRead = [];
    this.resourcesWritten = [];

    this.calls = [];

    // Resource version snapshots (set externally once ResourceCache is integrated)
    this.resourceVersions = resourceCache ? resourceCache.captureVersions() : [];
    this.uniformValues = [];

    if (resourceCache) {
      this.captureUniforms(rawgl, resourceCache.getPrograms());
    }
  }

  captureUniforms(rawgl, allPrograms) {
    this.uniformValues = [];
    for (const program of allPrograms) {
      const target = program.target;
      const values = {};
      const uniformCount = rawgl.getProgramParameter(target, rawgl.ACTIVE_UNIFORMS);
      for (let m = 0; m < uniformCount; m++) {
        const info = rawgl.getActiveUniform(target, m);
        if (info) {
          const loc = rawgl.getUniformLocation(target, info.name);
          if (loc) {
            values[info.name] = {
              size: info.size,
              type: info.type,
              value: rawgl.getUniform(target, loc),
            };
          }
        }
      }
      this.uniformValues.push({ program, values });
    }
  }

  applyUniforms(gl) {
    const originalProgram = gl.getParameter(gl.CURRENT_PROGRAM);
    for (const { program, values } of this.uniformValues) {
      const target = program.mirror?.target;
      if (!target) continue;
      gl.useProgram(target);
      for (const [name, data] of Object.entries(values)) {
        const loc = gl.getUniformLocation(target, name);
        if (!loc) continue;
        const info = uniformInfos[data.type];
        if (!info) continue;
        const funcName =
          data.value && data.value.length !== undefined ? info.arr : info.fn;
        if (funcName.includes('Matrix')) {
          gl[funcName](loc, false, data.value);
        } else {
          gl[funcName](loc, data.value);
        }
      }
    }
    gl.useProgram(originalProgram);
  }

  end(rawgl) {
    const canvas = rawgl.canvas;
    try {
      this.screenshot = document.createElement('canvas');
      this.screenshot.width = canvas.width;
      this.screenshot.height = canvas.height;
      const ctx2d = this.screenshot.getContext('2d');
      ctx2d.clearRect(0, 0, canvas.width, canvas.height);
      ctx2d.drawImage(canvas, 0, 0);
    } catch {
      // screenshot may fail in some contexts
    }

    // Capture the end-of-frame state (mirrors initialState from frame start)
    try {
      this.endState = new StateSnapshot(rawgl);
    } catch {
      /* ignore */
    }
  }

  mark(args) {
    const call = new Call(this.calls.length, CallType.MARK, 'mark', args, this);
    this.calls.push(call);
    call.complete(undefined, undefined);
    return call;
  }

  allocateCall(name, args) {
    const call = new Call(this.calls.length, CallType.GL, name, args, this);
    this.calls.push(call);
    return call;
  }

  markResourceRead(resource) {
    if (!this.resourcesRead.includes(resource)) {
      this.resourcesRead.push(resource);
    }
    if (!this.resourcesUsed.includes(resource)) {
      this.resourcesUsed.push(resource);
    }
  }

  markResourceWrite(resource) {
    if (!this.resourcesWritten.includes(resource)) {
      this.resourcesWritten.push(resource);
    }
    if (!this.resourcesUsed.includes(resource)) {
      this.resourcesUsed.push(resource);
    }
  }

  findResourceVersion(resource) {
    for (const rv of this.resourceVersions) {
      if (rv.resource === resource) return rv.value;
    }
    return null;
  }

  findResourceVersions(resource) {
    const versions = [];
    for (const rv of this.resourceVersions) {
      if (rv.resource === resource) versions.push(rv.value);
    }
    return versions;
  }
}
