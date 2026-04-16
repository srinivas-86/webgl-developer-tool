// ResourceCache — tracks all GL resource creation/deletion, installs capture hooks.
// Ported from upstream core/host/ResourceCache.js, modernized to ESM.

import { EventSource } from '../shared/EventSource.js';
import { isWebGL2 } from '../shared/Utilities.js';
import { TrackedBuffer } from './resources/Buffer.js';
import { TrackedTexture } from './resources/Texture.js';
import { TrackedShader } from './resources/Shader.js';
import { TrackedProgram } from './resources/Program.js';
import { TrackedFramebuffer } from './resources/Framebuffer.js';
import { TrackedRenderbuffer } from './resources/Renderbuffer.js';
import { TrackedVertexArrayObject } from './resources/VertexArrayObject.js';
import { TrackedSampler } from './resources/Sampler.js';
import { TrackedQuery } from './resources/Query.js';
import { TrackedSync } from './resources/Sync.js';
import { TrackedTransformFeedback } from './resources/TransformFeedback.js';

const RESOURCE_TYPES = {
  Buffer: TrackedBuffer,
  Texture: TrackedTexture,
  Shader: TrackedShader,
  Program: TrackedProgram,
  Framebuffer: TrackedFramebuffer,
  Renderbuffer: TrackedRenderbuffer,
};

function generateStack(context) {
  if (context.options?.resourceStacks) {
    try {
      return new Error().stack;
    } catch {
      return null;
    }
  }
  return null;
}

function installCreateDelete(cache, context, typeName, Ctor) {
  const gl = context;

  const origCreate = gl['create' + typeName];
  gl['create' + typeName] = function () {
    const result = origCreate.apply(gl, arguments);
    if (result) {
      const tracked = new Ctor(gl, context.frameNumber, generateStack(context), result);
      cache.registerResource(tracked);
    }
    return result;
  };

  const origDelete = gl['delete' + typeName];
  gl['delete' + typeName] = function () {
    const target = arguments[0];
    if (target?.trackedObject) {
      target.trackedObject.markDeleted(generateStack(context));
    }
    return origDelete.apply(gl, arguments);
  };
}

export class ResourceCache {
  constructor(context) {
    this.context = context;
    this.resources = [];
    this.resourceRegistered = new EventSource('resourceRegistered');

    // Install create/delete hooks for all resource types
    for (const [name, Ctor] of Object.entries(RESOURCE_TYPES)) {
      installCreateDelete(this, context, name, Ctor);
    }

    // Install per-type call captures (bufferData, texImage2D, shaderSource, etc.)
    TrackedBuffer.setCaptures(context);
    TrackedTexture.setCaptures(context);
    TrackedShader.setCaptures(context);
    TrackedProgram.setCaptures(context);
    TrackedFramebuffer.setCaptures(context);
    TrackedRenderbuffer.setCaptures(context);

    // WebGL2-specific
    if (isWebGL2(context.rawgl || context)) {
      // Native VAO (WebGL2)
      installCreateDelete(this, context, 'VertexArray', TrackedVertexArrayObject);
      TrackedVertexArrayObject.setCaptures(context);

      // Sampler
      installCreateDelete(this, context, 'Sampler', TrackedSampler);
      TrackedSampler.setCaptures(context);

      // Query
      installCreateDelete(this, context, 'Query', TrackedQuery);
      TrackedQuery.setCaptures(context);

      // TransformFeedback
      installCreateDelete(this, context, 'TransformFeedback', TrackedTransformFeedback);
      TrackedTransformFeedback.setCaptures(context);

      // Sync (special: fenceSync instead of createSync)
      const origFenceSync = context.rawgl.fenceSync;
      if (origFenceSync) {
        const cache = this;
        const gl = context.rawgl;
        context.rawgl.fenceSync = function (condition, flags) {
          const result = origFenceSync.apply(gl, arguments);
          if (result) {
            const tracked = new TrackedSync(gl, context.frameNumber, generateStack(context), result);
            tracked.currentVersion.setParameters({ condition, flags });
            cache.registerResource(tracked);
          }
          return result;
        };
        const origDeleteSync = gl.deleteSync;
        gl.deleteSync = function (sync) {
          if (sync?.trackedObject) {
            sync.trackedObject.markDeleted(generateStack(context));
          }
          return origDeleteSync.apply(gl, arguments);
        };
      }
    } else {
      // OES_vertex_array_object (WebGL1)
      const ext = (context.rawgl || context).getExtension?.('OES_vertex_array_object');
      if (ext) {
        const origCreate = ext.createVertexArrayOES.bind(ext);
        const origDelete = ext.deleteVertexArrayOES.bind(ext);
        const cache = this;
        ext.createVertexArrayOES = function () {
          const result = origCreate.apply(ext, arguments);
          if (result) {
            const tracked = new TrackedVertexArrayObject(context, context.frameNumber, generateStack(context), result);
            cache.registerResource(tracked);
          }
          return result;
        };
        ext.deleteVertexArrayOES = function () {
          if (arguments[0]?.trackedObject) {
            arguments[0].trackedObject.markDeleted(generateStack(context));
          }
          return origDelete.apply(ext, arguments);
        };
        TrackedVertexArrayObject.setCaptures(context);
      }
    }
  }

  registerResource(resource) {
    this.resources.push(resource);
    this.resourceRegistered.fire(resource);
  }

  captureVersions() {
    return this.resources.map((r) => ({
      resource: r,
      value: r.captureVersion(),
    }));
  }

  getPrograms() {
    return this.resources.filter((r) => r.type === 'Program' && r.status === 0);
  }

  getTextures() {
    return this.resources.filter((r) => r.type === 'Texture' && r.status === 0);
  }

  getBuffers() {
    return this.resources.filter((r) => r.type === 'Buffer' && r.status === 0);
  }

  getFramebuffers() {
    return this.resources.filter((r) => r.type === 'Framebuffer' && r.status === 0);
  }

  getShaders() {
    return this.resources.filter((r) => r.type === 'Shader' && r.status === 0);
  }

  getRenderbuffers() {
    return this.resources.filter((r) => r.type === 'Renderbuffer' && r.status === 0);
  }

  getVertexArrayObjects() {
    return this.resources.filter((r) => r.type === 'VertexArrayObject' && r.status === 0);
  }

  getSamplers() {
    return this.resources.filter((r) => r.type === 'Sampler' && r.status === 0);
  }

  getQueries() {
    return this.resources.filter((r) => r.type === 'Query' && r.status === 0);
  }

  getSyncs() {
    return this.resources.filter((r) => r.type === 'Sync' && r.status === 0);
  }

  getTransformFeedbacks() {
    return this.resources.filter((r) => r.type === 'TransformFeedback' && r.status === 0);
  }

  getResourceById(id) {
    return this.resources.find((r) => r.id === id) || null;
  }

  getAllResources() {
    return this.resources.filter((r) => r.status === 0);
  }
}
