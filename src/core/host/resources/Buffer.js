import { Resource } from '../Resource.js';

export class TrackedBuffer extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Buffer';
    this.estimatedSize = 0;
    this.currentVersion.setParameters({
      target: null,
      usage: null,
      byteLength: 0,
      data: null,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;

    const origBufferData = gl.bufferData;
    gl.bufferData = function (target, dataOrSize, usage) {
      const result = origBufferData.apply(gl, arguments);
      const tracked = gl.getParameter(
        target === gl.ARRAY_BUFFER ? gl.ARRAY_BUFFER_BINDING : gl.ELEMENT_ARRAY_BUFFER_BINDING
      );
      if (tracked?.trackedObject) {
        const res = tracked.trackedObject;
        const byteLength = typeof dataOrSize === 'number' ? dataOrSize : (dataOrSize?.byteLength || 0);
        res.estimatedSize = byteLength;
        res.markDirty(true);
        res.currentVersion.setParameters({
          target,
          usage,
          byteLength,
          data: dataOrSize instanceof ArrayBuffer || ArrayBuffer.isView(dataOrSize)
            ? new Uint8Array(dataOrSize.buffer || dataOrSize, dataOrSize.byteOffset || 0, byteLength)
            : null,
        });
        res.currentVersion.pushCall('bufferData', arguments);
      }
      return result;
    };

    const origBufferSubData = gl.bufferSubData;
    gl.bufferSubData = function (target, offset, data) {
      const result = origBufferSubData.apply(gl, arguments);
      const tracked = gl.getParameter(
        target === gl.ARRAY_BUFFER ? gl.ARRAY_BUFFER_BINDING : gl.ELEMENT_ARRAY_BUFFER_BINDING
      );
      if (tracked?.trackedObject) {
        tracked.trackedObject.markDirty();
        tracked.trackedObject.currentVersion.pushCall('bufferSubData', arguments);
      }
      return result;
    };
  }

  createTarget(gl, version) {
    const buf = gl.createBuffer();
    const params = version.parameters;
    if (params.target && params.byteLength > 0) {
      gl.bindBuffer(params.target, buf);
      if (params.data) {
        gl.bufferData(params.target, params.data, params.usage || gl.STATIC_DRAW);
      } else {
        gl.bufferData(params.target, params.byteLength, params.usage || gl.STATIC_DRAW);
      }
    }
    return buf;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteBuffer(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
