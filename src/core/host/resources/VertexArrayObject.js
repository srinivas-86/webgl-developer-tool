import { Resource } from '../Resource.js';

export class TrackedVertexArrayObject extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'VertexArrayObject';
    this.currentVersion.setParameters({
      elementBuffer: null,
      attribs: [],
    });
  }

  /**
   * Install call captures for both OES_vertex_array_object (WebGL1) and
   * native createVertexArray (WebGL2).
   */
  static setCaptures(context) {
    const gl = context.rawgl || context;

    // WebGL2 native VAO
    if (gl.bindVertexArray) {
      const origBind = gl.bindVertexArray;
      gl.bindVertexArray = function (vao) {
        const result = origBind.apply(gl, arguments);
        if (vao?.trackedObject) {
          vao.trackedObject.markDirty();
          vao.trackedObject.currentVersion.pushCall('bindVertexArray', [vao]);
        }
        return result;
      };
    }

    // OES_vertex_array_object extension
    const ext = gl.rawgl ? null : gl.getExtension?.('OES_vertex_array_object');
    if (ext) {
      const origBind = ext.bindVertexArrayOES.bind(ext);
      ext.bindVertexArrayOES = function (vao) {
        const result = origBind.apply(ext, arguments);
        if (vao?.trackedObject) {
          vao.trackedObject.markDirty();
        }
        return result;
      };
    }
  }

  createTarget(gl, _version) {
    if (gl.createVertexArray) {
      return gl.createVertexArray();
    }
    const ext = gl.getExtension('OES_vertex_array_object');
    return ext ? ext.createVertexArrayOES() : null;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      const gl = this.mirror.gl;
      if (gl.deleteVertexArray) {
        gl.deleteVertexArray(this.mirror.target);
      } else {
        const ext = gl.getExtension('OES_vertex_array_object');
        ext?.deleteVertexArrayOES(this.mirror.target);
      }
      this.mirror.target = null;
    }
  }
}
