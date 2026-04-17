// HostUI — injects floating Capture / UI buttons onto the host page.
// Handles F11/F12 keyboard shortcuts and opens the inspector window.
// Integrates the replay Controller with the inspector Window.

import { InspectorWindow } from '../ui/Window.js';
import { Controller } from '../replay/Controller.js';
import { Settings } from '../shared/Settings.js';
import { internalCanvases } from '../shared/Utilities.js';

export class HostUI {
  constructor(context) {
    this.context = context;
    this.window = new InspectorWindow();
    this.controller = new Controller();
    this.frames = [];

    this._buildButtons();
    this._buildReplayCanvas();
    this._installKeyboardShortcuts();
    this._installReplayHooks();

    // Wire context and replay canvas to window for previews
    this.window.setContext(context);
    this.window.setReplayCanvas(this._replayCanvas);
  }

  _buildButtons() {
    // Capture button
    const captureBtn = document.createElement('button');
    captureBtn.className = 'gli-host-btn gli-host-btn-capture';
    captureBtn.textContent = 'Capture';
    captureBtn.addEventListener('click', () => this.requestCapture());
    document.body.appendChild(captureBtn);
    this._captureBtn = captureBtn;

    // UI toggle button
    const uiBtn = document.createElement('button');
    uiBtn.className = 'gli-host-btn gli-host-btn-ui';
    uiBtn.textContent = 'Inspector';
    uiBtn.addEventListener('click', () => this.window.toggle());
    document.body.appendChild(uiBtn);
    this._uiBtn = uiBtn;
  }

  _buildReplayCanvas() {
    // Create an offscreen canvas for replay (hidden but not display:none so it renders)
    const canvas = document.createElement('canvas');
    canvas.id = 'gli-replay-canvas';
    canvas.style.cssText = 'position:fixed;left:-9999px;top:-9999px;pointer-events:none;';
    document.body.appendChild(canvas);
    this._replayCanvas = canvas;
    // Mark as internal so the getContext hook skips it
    internalCanvases.add(canvas);
    this.controller.setOutput(canvas);
  }

  _installKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (e.key === Settings.hotkeyCapture || e.key === 'F12') {
        if (e.key === 'F12') {
          e.preventDefault();
          e.stopPropagation();
        }
        this.requestCapture();
      }
      if (e.key === Settings.hotkeyToggleUI || e.key === 'F11') {
        e.preventDefault();
        this.window.toggle();
      }
    });
  }

  _installReplayHooks() {
    // When user clicks a call in the trace, replay up to that point
    this.window.callSelected.addListener(this, (call) => {
      if (!this.window.currentFrame) return;
      try {
        this.controller.stepUntil(call.ordinal);
      } catch (e) {
        console.warn('[gli] Replay error:', e);
      }
    });

    // When a new frame is selected, open it in the controller
    this.window.frameSelected.addListener(this, (frame) => {
      try {
        this.controller.reset(true);
        this.controller.openFrame(frame);
      } catch (e) {
        console.warn('[gli] Frame open error:', e);
      }
    });

    // Isolate draw call
    this.window.onIsolateDraw((call) => {
      if (!this.window.currentFrame) return;
      try {
        this.controller.runIsolatedDraw(this.window.currentFrame, call);
      } catch (e) {
        console.warn('[gli] Isolate draw error:', e);
      }
    });
  }

  requestCapture() {
    this._captureBtn.textContent = 'Capturing...';
    this._captureBtn.disabled = true;

    this.context.requestCapture((ctx, frame) => {
      this._captureBtn.textContent = 'Capture';
      this._captureBtn.disabled = false;

      if (frame) {
        this.frames.push(frame);
        this.window.appendFrame(frame);
        if (!this.window.visible) {
          this.window.show();
        }
        console.log(
          `[gli] Captured frame ${frame.frameNumber}: ${frame.calls.length} calls`
        );
      }
    });
  }

  dispose() {
    this._captureBtn?.remove();
    this._uiBtn?.remove();
    this._replayCanvas?.remove();
    this.window?.container?.remove();
  }
}
