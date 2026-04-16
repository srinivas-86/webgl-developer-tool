// Installs the synthetic GLI_frame_terminator extension on a raw GL context.
// Apps (or the inspector) can call ext.frameTerminator() to explicitly end a frame.
import { EventSource } from './EventSource.js';

export const frameTerminatorEvent = new EventSource('GLI_frame_terminator');

export function installExtensions(rawgl) {
  const original = rawgl.getExtension.bind(rawgl);
  const original_getSupportedExtensions = rawgl.getSupportedExtensions.bind(rawgl);

  rawgl.getSupportedExtensions = function () {
    const exts = original_getSupportedExtensions() || [];
    if (!exts.includes('GLI_frame_terminator')) {
      exts.push('GLI_frame_terminator');
    }
    return exts;
  };

  rawgl.getExtension = function (name) {
    if (name === 'GLI_frame_terminator') {
      return {
        frameTerminator: function () {
          frameTerminatorEvent.fire();
        },
        frameEvent: frameTerminatorEvent,
      };
    }
    return original(name);
  };
}
