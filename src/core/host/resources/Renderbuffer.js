import { Resource } from '../Resource.js';

export class TrackedRenderbuffer extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Renderbuffer';
    this.currentVersion.setParameters({
      internalFormat: null,
      width: 0,
      height: 0,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;

    const origRenderbufferStorage = gl.renderbufferStorage;
    gl.renderbufferStorage = function (target, internalFormat, width, height) {
      const result = origRenderbufferStorage.apply(gl, arguments);
      const binding = gl.getParameter(gl.RENDERBUFFER_BINDING);
      if (binding?.trackedObject) {
        const tracked = binding.trackedObject;
        tracked.markDirty(true);
        tracked.currentVersion.setParameters({ internalFormat, width, height });
        tracked.currentVersion.pushCall('renderbufferStorage', arguments);
      }
      return result;
    };

    // WebGL2: renderbufferStorageMultisample
    if (gl.renderbufferStorageMultisample) {
      const orig = gl.renderbufferStorageMultisample;
      gl.renderbufferStorageMultisample = function (target, samples, internalFormat, width, height) {
        const result = orig.apply(gl, arguments);
        const binding = gl.getParameter(gl.RENDERBUFFER_BINDING);
        if (binding?.trackedObject) {
          const tracked = binding.trackedObject;
          tracked.markDirty(true);
          tracked.currentVersion.setParameters({ internalFormat, width, height, samples });
          tracked.currentVersion.pushCall('renderbufferStorageMultisample', arguments);
        }
        return result;
      };
    }
  }

  createTarget(gl, version) {
    const rbo = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rbo);
    for (const c of version.calls) {
      try {
        gl[c.name].apply(gl, c.args);
      } catch {}
    }
    return rbo;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteRenderbuffer(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
