import { Resource } from '../Resource.js';

export class TrackedProgram extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Program';
    this.shaders = [];
    this.attribInfos = [];
    this.uniformInfos = [];
    this.currentVersion.setParameters({
      linked: false,
      vertexShader: null,
      fragmentShader: null,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;

    const origAttachShader = gl.attachShader;
    gl.attachShader = function (program, shader) {
      const result = origAttachShader.apply(gl, arguments);
      if (program?.trackedObject) {
        const tracked = program.trackedObject;
        if (!tracked.shaders.includes(shader)) {
          tracked.shaders.push(shader);
        }
        tracked.markDirty();
        const shaderType = gl.getShaderParameter(shader, gl.SHADER_TYPE);
        if (shaderType === gl.VERTEX_SHADER) {
          tracked.currentVersion.setParameters({ vertexShader: shader.trackedObject || shader });
        } else {
          tracked.currentVersion.setParameters({ fragmentShader: shader.trackedObject || shader });
        }
        tracked.currentVersion.pushCall('attachShader', [program, shader]);
      }
      return result;
    };

    const origDetachShader = gl.detachShader;
    gl.detachShader = function (program, shader) {
      const result = origDetachShader.apply(gl, arguments);
      if (program?.trackedObject) {
        const tracked = program.trackedObject;
        const idx = tracked.shaders.indexOf(shader);
        if (idx >= 0) tracked.shaders.splice(idx, 1);
        tracked.markDirty();
        tracked.currentVersion.pushCall('detachShader', [program, shader]);
      }
      return result;
    };

    // Tag uniform locations with their source program and name so
    // transformArgs() can re-resolve them on the mirror program at replay time.
    const origGetUniformLocation = gl.getUniformLocation;
    gl.getUniformLocation = function (program, name) {
      const loc = origGetUniformLocation.apply(gl, arguments);
      if (loc && program?.trackedObject) {
        loc.sourceProgram = program.trackedObject;
        loc.sourceUniformName = name;
        loc.linkGeneration = program.trackedObject.linkGeneration || 0;
      }
      return loc;
    };

    // Hot-reload support: wrap uniform* setters. If a cached location's
    // linkGeneration is stale (because the user edited & relinked the
    // shader in the inspector), transparently re-fetch a fresh location
    // so the app's cached uniform vars keep working after edits.
    const uniformSetters = [
      'uniform1f', 'uniform1fv', 'uniform2f', 'uniform2fv',
      'uniform3f', 'uniform3fv', 'uniform4f', 'uniform4fv',
      'uniform1i', 'uniform1iv', 'uniform2i', 'uniform2iv',
      'uniform3i', 'uniform3iv', 'uniform4i', 'uniform4iv',
      'uniformMatrix2fv', 'uniformMatrix3fv', 'uniformMatrix4fv',
    ];
    for (const fn of uniformSetters) {
      if (!gl[fn]) continue;
      const orig = gl[fn];
      gl[fn] = function (loc, ...rest) {
        let real = loc;
        if (loc && loc.sourceProgram && loc.sourceUniformName != null) {
          const prog = loc.sourceProgram;
          const curGen = prog.linkGeneration || 0;
          if (loc.linkGeneration !== curGen && prog.target) {
            const fresh = origGetUniformLocation.call(gl, prog.target, loc.sourceUniformName);
            if (fresh) {
              // Propagate tags to the new location object so future calls
              // also take the fast path
              fresh.sourceProgram = prog;
              fresh.sourceUniformName = loc.sourceUniformName;
              fresh.linkGeneration = curGen;
              real = fresh;
            }
          }
        }
        return orig.call(gl, real, ...rest);
      };
    }

    const origLinkProgram = gl.linkProgram;
    gl.linkProgram = function (program) {
      const result = origLinkProgram.apply(gl, arguments);
      if (program?.trackedObject) {
        const tracked = program.trackedObject;
        // Bump generation — invalidates cached uniform locations so any
        // subsequent uniform* calls will re-fetch fresh locations.
        tracked.linkGeneration = (tracked.linkGeneration || 0) + 1;
        const linked = gl.getProgramParameter(program, gl.LINK_STATUS);
        tracked.markDirty();
        tracked.currentVersion.setParameters({ linked });

        if (linked) {
          // Capture attrib info
          tracked.attribInfos = [];
          const attribCount = gl.getProgramParameter(program, gl.ACTIVE_ATTRIBUTES);
          for (let i = 0; i < attribCount; i++) {
            const info = gl.getActiveAttrib(program, i);
            if (info) {
              tracked.attribInfos.push({
                index: i,
                name: info.name,
                size: info.size,
                type: info.type,
                loc: gl.getAttribLocation(program, info.name),
              });
            }
          }

          // Capture uniform info
          tracked.uniformInfos = [];
          const uniformCount = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
          for (let i = 0; i < uniformCount; i++) {
            const info = gl.getActiveUniform(program, i);
            if (info) {
              tracked.uniformInfos.push({
                index: i,
                name: info.name,
                size: info.size,
                type: info.type,
              });
            }
          }
        }

        tracked.currentVersion.pushCall('linkProgram', [program]);
      }
      return result;
    };
  }

  createTarget(gl, version) {
    const program = gl.createProgram();
    const p = version.parameters;

    // Attach mirrored shaders
    if (p.vertexShader?.mirror?.target) {
      gl.attachShader(program, p.vertexShader.mirror.target);
    }
    if (p.fragmentShader?.mirror?.target) {
      gl.attachShader(program, p.fragmentShader.mirror.target);
    }

    // Re-bind attrib locations from the original
    for (const a of this.attribInfos) {
      gl.bindAttribLocation(program, a.loc, a.name);
    }

    gl.linkProgram(program);
    return program;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteProgram(this.mirror.target);
      this.mirror.target = null;
    }
  }

  getDependentResources() {
    const deps = [];
    const p = this.currentVersion.parameters;
    if (p.vertexShader) deps.push(p.vertexShader);
    if (p.fragmentShader) deps.push(p.fragmentShader);
    return deps;
  }
}
