import { Resource } from '../Resource.js';

// WebGL2 sync objects are created differently (fenceSync, not createSync),
// so we handle them specially in ResourceCache.

export class TrackedSync extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Sync';
    this.currentVersion.setParameters({
      condition: null,
      flags: 0,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;
    if (!gl.fenceSync) return;
    // fenceSync creates + returns; handled in ResourceCache
  }

  createTarget(gl, version) {
    const p = version.parameters;
    if (p.condition) {
      return gl.fenceSync(p.condition, p.flags);
    }
    return gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteSync(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
