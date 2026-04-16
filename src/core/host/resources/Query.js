import { Resource } from '../Resource.js';

export class TrackedQuery extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Query';
    this.currentVersion.setParameters({
      queryTarget: null,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;
    if (!gl.beginQuery) return;

    const origBegin = gl.beginQuery;
    gl.beginQuery = function (target, query) {
      const result = origBegin.apply(gl, arguments);
      if (query?.trackedObject) {
        const tracked = query.trackedObject;
        tracked.markDirty();
        tracked.currentVersion.setParameters({ queryTarget: target });
        tracked.currentVersion.pushCall('beginQuery', arguments);
      }
      return result;
    };

    const origEnd = gl.endQuery;
    gl.endQuery = function (target) {
      const result = origEnd.apply(gl, arguments);
      // endQuery doesn't take a query object directly; tracked via target
      return result;
    };
  }

  createTarget(gl, _version) {
    return gl.createQuery();
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteQuery(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
