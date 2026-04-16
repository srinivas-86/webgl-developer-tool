import { Resource } from '../Resource.js';

export class TrackedTransformFeedback extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'TransformFeedback';
    this.currentVersion.setParameters({
      active: false,
      paused: false,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;
    if (!gl.beginTransformFeedback) return;

    const origBegin = gl.beginTransformFeedback;
    gl.beginTransformFeedback = function (mode) {
      const result = origBegin.apply(gl, arguments);
      const bound = gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING);
      if (bound?.trackedObject) {
        bound.trackedObject.markDirty();
        bound.trackedObject.currentVersion.setParameters({ active: true, paused: false });
        bound.trackedObject.currentVersion.pushCall('beginTransformFeedback', arguments);
      }
      return result;
    };

    const origEnd = gl.endTransformFeedback;
    gl.endTransformFeedback = function () {
      const bound = gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING);
      const result = origEnd.apply(gl, arguments);
      if (bound?.trackedObject) {
        bound.trackedObject.markDirty();
        bound.trackedObject.currentVersion.setParameters({ active: false, paused: false });
        bound.trackedObject.currentVersion.pushCall('endTransformFeedback', arguments);
      }
      return result;
    };

    const origPause = gl.pauseTransformFeedback;
    gl.pauseTransformFeedback = function () {
      const result = origPause.apply(gl, arguments);
      const bound = gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING);
      if (bound?.trackedObject) {
        bound.trackedObject.markDirty();
        bound.trackedObject.currentVersion.setParameters({ paused: true });
      }
      return result;
    };

    const origResume = gl.resumeTransformFeedback;
    gl.resumeTransformFeedback = function () {
      const result = origResume.apply(gl, arguments);
      const bound = gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING);
      if (bound?.trackedObject) {
        bound.trackedObject.markDirty();
        bound.trackedObject.currentVersion.setParameters({ paused: false });
      }
      return result;
    };
  }

  createTarget(gl, _version) {
    return gl.createTransformFeedback();
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteTransformFeedback(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
