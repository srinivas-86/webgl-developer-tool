// HostUI — injects floating Capture / UI buttons onto the host page.
// Handles F11/F12 keyboard shortcuts and opens the inspector window.

import { InspectorWindow } from '../ui/Window.js';
import { Settings } from '../shared/Settings.js';

export class HostUI {
  constructor(context) {
    this.context = context;
    this.window = new InspectorWindow();
    this.frames = [];

    this._buildButtons();
    this._installKeyboardShortcuts();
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

  _installKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      if (e.key === Settings.hotkeyCapture || e.key === 'F12') {
        // Prevent browser devtools on F12 if we're using it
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
    this.window?.container?.remove();
  }
}
