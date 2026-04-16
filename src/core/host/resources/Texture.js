import { Resource } from '../Resource.js';

export class TrackedTexture extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Texture';
    this.estimatedSize = 0;
    this.currentVersion.setParameters({
      target: null,
      width: 0,
      height: 0,
      internalFormat: null,
      format: null,
      type: null,
      magFilter: gl.LINEAR,
      minFilter: gl.NEAREST_MIPMAP_LINEAR,
      wrapS: gl.REPEAT,
      wrapT: gl.REPEAT,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;

    function getTracked(target) {
      let binding;
      if (target === gl.TEXTURE_2D) binding = gl.TEXTURE_BINDING_2D;
      else if (target === gl.TEXTURE_CUBE_MAP) binding = gl.TEXTURE_BINDING_CUBE_MAP;
      else if (target === 0x806f) binding = 0x806a; // TEXTURE_3D → TEXTURE_BINDING_3D
      else if (target === 0x8c1a) binding = 0x8c1d; // TEXTURE_2D_ARRAY → TEXTURE_BINDING_2D_ARRAY
      else if (target >= gl.TEXTURE_CUBE_MAP_POSITIVE_X && target <= gl.TEXTURE_CUBE_MAP_NEGATIVE_Z)
        binding = gl.TEXTURE_BINDING_CUBE_MAP;
      else return null;
      const tex = gl.getParameter(binding);
      return tex?.trackedObject || null;
    }

    const origTexImage2D = gl.texImage2D;
    gl.texImage2D = function () {
      const result = origTexImage2D.apply(gl, arguments);
      const tracked = getTracked(arguments[0]);
      if (tracked) {
        tracked.markDirty();
        const v = tracked.currentVersion;
        v.setParameters({ target: arguments[0] });
        // texImage2D has two signatures: 6-arg (DOM) or 9-arg (typed array)
        if (arguments.length >= 9) {
          v.setParameters({
            width: arguments[3],
            height: arguments[4],
            internalFormat: arguments[2],
            format: arguments[6],
            type: arguments[7],
          });
        } else if (arguments.length >= 6) {
          const src = arguments[5];
          v.setParameters({
            width: src?.width || 0,
            height: src?.height || 0,
            internalFormat: arguments[2],
            format: arguments[3],
            type: arguments[4],
          });
        }
        v.pushCall('texImage2D', arguments);
      }
      return result;
    };

    const origTexSubImage2D = gl.texSubImage2D;
    gl.texSubImage2D = function () {
      const result = origTexSubImage2D.apply(gl, arguments);
      const tracked = getTracked(arguments[0]);
      if (tracked) {
        tracked.markDirty();
        tracked.currentVersion.pushCall('texSubImage2D', arguments);
      }
      return result;
    };

    const origTexParameteri = gl.texParameteri;
    gl.texParameteri = function (target, pname, param) {
      const result = origTexParameteri.apply(gl, arguments);
      const tracked = getTracked(target);
      if (tracked) {
        tracked.markDirty();
        const paramMap = {};
        if (pname === gl.TEXTURE_MAG_FILTER) paramMap.magFilter = param;
        if (pname === gl.TEXTURE_MIN_FILTER) paramMap.minFilter = param;
        if (pname === gl.TEXTURE_WRAP_S) paramMap.wrapS = param;
        if (pname === gl.TEXTURE_WRAP_T) paramMap.wrapT = param;
        tracked.currentVersion.setParameters(paramMap);
        tracked.currentVersion.pushCall('texParameteri', arguments);
      }
      return result;
    };

    const origGenerateMipmap = gl.generateMipmap;
    gl.generateMipmap = function (target) {
      const result = origGenerateMipmap.apply(gl, arguments);
      const tracked = getTracked(target);
      if (tracked) {
        tracked.markDirty();
        tracked.currentVersion.pushCall('generateMipmap', arguments);
      }
      return result;
    };
  }

  createTarget(gl, version) {
    const tex = gl.createTexture();
    const p = version.parameters;
    if (!p.target) return tex;

    gl.bindTexture(p.target, tex);

    // Replay all recorded calls
    for (const c of version.calls) {
      try {
        gl[c.name].apply(gl, c.args);
      } catch {}
    }

    return tex;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteTexture(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
