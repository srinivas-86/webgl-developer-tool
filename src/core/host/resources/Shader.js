import { Resource } from '../Resource.js';

export class TrackedShader extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Shader';
    this.shaderType = null;
    this.currentVersion.setParameters({
      source: null,
      shaderType: null,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;

    const origShaderSource = gl.shaderSource;
    gl.shaderSource = function (shader, source) {
      const result = origShaderSource.apply(gl, arguments);
      if (shader?.trackedObject) {
        const tracked = shader.trackedObject;
        tracked.shaderType = tracked.shaderType || gl.getShaderParameter(shader, gl.SHADER_TYPE);
        tracked.markDirty(true);
        tracked.currentVersion.setParameters({
          source,
          shaderType: tracked.shaderType,
        });
        tracked.currentVersion.pushCall('shaderSource', [shader, source]);
      }
      return result;
    };

    const origCompileShader = gl.compileShader;
    gl.compileShader = function (shader) {
      const result = origCompileShader.apply(gl, arguments);
      if (shader?.trackedObject) {
        shader.trackedObject.markDirty();
        shader.trackedObject.currentVersion.pushCall('compileShader', [shader]);
      }
      return result;
    };
  }

  createTarget(gl, version) {
    const p = version.parameters;
    const shader = gl.createShader(p.shaderType);
    if (p.source) {
      gl.shaderSource(shader, p.source);
      gl.compileShader(shader);
    }
    return shader;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteShader(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
