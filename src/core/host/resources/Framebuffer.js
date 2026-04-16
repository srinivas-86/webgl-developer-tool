import { Resource } from '../Resource.js';

export class TrackedFramebuffer extends Resource {
  constructor(gl, frameNumber, stack, target) {
    super(gl, frameNumber, stack, target);
    this.type = 'Framebuffer';
    this.currentVersion.setParameters({
      colorAttachments: [],
      depthAttachment: null,
      stencilAttachment: null,
      depthStencilAttachment: null,
    });
  }

  static setCaptures(context) {
    const gl = context.rawgl || context;

    const origFramebufferTexture2D = gl.framebufferTexture2D;
    gl.framebufferTexture2D = function (target, attachment, textarget, texture, level) {
      const result = origFramebufferTexture2D.apply(gl, arguments);
      const binding = target === gl.FRAMEBUFFER || target === 0x8ca9 // DRAW_FRAMEBUFFER
        ? gl.getParameter(gl.FRAMEBUFFER_BINDING)
        : null;
      if (binding?.trackedObject) {
        const tracked = binding.trackedObject;
        tracked.markDirty();
        tracked.currentVersion.pushCall('framebufferTexture2D', arguments);
      }
      return result;
    };

    const origFramebufferRenderbuffer = gl.framebufferRenderbuffer;
    gl.framebufferRenderbuffer = function (target, attachment, rbTarget, renderbuffer) {
      const result = origFramebufferRenderbuffer.apply(gl, arguments);
      const binding = gl.getParameter(gl.FRAMEBUFFER_BINDING);
      if (binding?.trackedObject) {
        const tracked = binding.trackedObject;
        tracked.markDirty();
        tracked.currentVersion.pushCall('framebufferRenderbuffer', arguments);
      }
      return result;
    };
  }

  createTarget(gl, version) {
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    for (const c of version.calls) {
      try {
        // Translate resource args to mirror targets
        const args = c.args.map((a) => (a?.trackedObject?.mirror?.target) || (a?.mirror?.target) || a);
        gl[c.name].apply(gl, args);
      } catch {}
    }
    return fbo;
  }

  disposeMirror() {
    if (this.mirror.target && this.mirror.gl) {
      this.mirror.gl.deleteFramebuffer(this.mirror.target);
      this.mirror.target = null;
    }
  }
}
