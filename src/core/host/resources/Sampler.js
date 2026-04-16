import { Resource } from '../Resource.js';
import GL from '../../shared/GLConsts.js';

export class TrackedSampler extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Sampler';
    this.currentVersion.setParameters({
      minFilter: GL.NEAREST_MIPMAP_LINEAR,
      magFilter: GL.LINEAR,
      wrapS: GL.REPEAT,
      wrapT: GL.REPEAT,
      wrapR: GL.REPEAT,
      compareMode: GL.NONE,
      compareFunc: GL.LEQUAL,
      minLod: -1000,
      maxLod: 1000,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;
    if (!gl.samplerParameteri) return;

    const origI = gl.samplerParameteri;
    gl.samplerParameteri = function (sampler, pname, param) {
      const result = origI.apply(gl, arguments);
      if (sampler?.trackedObject) {
        const tracked = sampler.trackedObject;
        tracked.markDirty();
        const map = {};
        switch (pname) {
          case GL.TEXTURE_MIN_FILTER: map.minFilter = param; break;
          case GL.TEXTURE_MAG_FILTER: map.magFilter = param; break;
          case GL.TEXTURE_WRAP_S: map.wrapS = param; break;
          case GL.TEXTURE_WRAP_T: map.wrapT = param; break;
          case GL.TEXTURE_WRAP_R: map.wrapR = param; break;
          case GL.TEXTURE_COMPARE_MODE: map.compareMode = param; break;
          case GL.TEXTURE_COMPARE_FUNC: map.compareFunc = param; break;
        }
        tracked.currentVersion.setParameters(map);
        tracked.currentVersion.pushCall('samplerParameteri', arguments);
      }
      return result;
    };

    const origF = gl.samplerParameterf;
    gl.samplerParameterf = function (sampler, pname, param) {
      const result = origF.apply(gl, arguments);
      if (sampler?.trackedObject) {
        const tracked = sampler.trackedObject;
        tracked.markDirty();
        const map = {};
        if (pname === GL.TEXTURE_MIN_LOD) map.minLod = param;
        if (pname === GL.TEXTURE_MAX_LOD) map.maxLod = param;
        tracked.currentVersion.setParameters(map);
        tracked.currentVersion.pushCall('samplerParameterf', arguments);
      }
      return result;
    };
  }

  createTarget(gl, version) {
    const sampler = gl.createSampler();
    for (const c of version.calls) {
      try { gl[c.name].apply(gl, [sampler, ...c.args.slice(1)]); } catch {}
    }
    return sampler;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteSampler(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
