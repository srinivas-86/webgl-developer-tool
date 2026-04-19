// Window — the main inspector UI shell with tabs.
// Modern rewrite — rich panels matching the original WebGL-Inspector.

import './gli.css';
import { enumToString, isKnownEnum } from '../shared/GLConsts.js';
import { DRAW_CALL_NAMES } from '../shared/Info.js';
import { EventSource } from '../shared/EventSource.js';
import { formatBytes } from '../shared/Utilities.js';
import * as ConsoleBus from '../shared/ConsoleBus.js';
import { serializeFrame, deserializeFrame } from '../host/FrameSerializer.js';

// ── Helpers ────────────────────────────────────────────────────────────────

/** Decompose a clear-bitmask value into named flags. */
const CLEAR_BITS = [
  [0x00004000, 'COLOR_BUFFER_BIT'],
  [0x00000100, 'DEPTH_BUFFER_BIT'],
  [0x00000400, 'STENCIL_BUFFER_BIT'],
];
function formatClearMask(v) {
  const parts = [];
  let rest = v;
  for (const [bit, name] of CLEAR_BITS) {
    if ((v & bit) === bit) { parts.push(name); rest &= ~bit; }
  }
  if (rest) parts.push(`0x${rest.toString(16).toUpperCase()}`);
  return parts.join(' | ') || '0';
}

/**
 * Per-function arg-index hints: whether an arg at position N should be resolved
 * as an enum even if its numeric value is small (0-255). GL primitives like
 * TRIANGLES=4, LINES=1 would otherwise conflict with indices/counts/sizes.
 */
const ENUM_ARG_HINTS = {
  drawArrays: [true, false, false],        // mode
  drawElements: [true, false, true, false], // mode, count, type, offset
  drawArraysInstanced: [true, false, false, false],
  drawElementsInstanced: [true, false, true, false, false],
};

/** Format a single arg to plain text. */
function formatArg(a, callName, argIndex) {
  if (a == null) return 'null';
  if (typeof a === 'number') {
    // clear() mask arg — decompose into named flags
    if (callName === 'clear' && argIndex === 0) return formatClearMask(a);
    if (Number.isInteger(a) && isKnownEnum(a)) {
      // Large values (>= 0x100) are almost always GL enums.
      if (a >= 0x100) return enumToString(a);
      // Small values: only resolve if an explicit hint says this arg is an enum.
      const hint = ENUM_ARG_HINTS[callName];
      if (hint && hint[argIndex]) return enumToString(a);
    }
    return String(a);
  }
  if (typeof a === 'boolean') return String(a);
  if (typeof a === 'string') return `"${a}"`;
  if (ArrayBuffer.isView(a)) return `${a.constructor.name}(${a.length})`;
  if (a.getName) return a.getName();
  if (a.trackedObject) return a.trackedObject.getName();
  if (a.constructor?.name?.startsWith('WebGL')) return a.constructor.name;
  return String(a);
}

function formatArgs(args, callName) {
  return Array.from(args).map((a, i) => formatArg(a, callName, i)).join(', ');
}

/** Check if arg is a tracked resource (texture, buffer, program, etc.). */
function isResource(a) {
  return a && (a.getName || a.trackedObject);
}

/** Get display name for a resource arg. */
function resourceName(a) {
  if (a.getName) return a.getName();
  if (a.trackedObject) return a.trackedObject.getName();
  return null;
}

/** Get resource type string for a resource arg. */
function resourceType(a) {
  if (a.type) return a.type;
  if (a.trackedObject) return a.trackedObject.type;
  return null;
}

/**
 * Build trace call DOM with clickable resource links.
 * Returns a DocumentFragment with the formatted call text.
 */
function buildCallDOM(call, onResourceClick) {
  const frag = document.createDocumentFragment();

  const fnSpan = el('span', 'gli-t-fn', call.name);
  frag.appendChild(fnSpan);

  const openParen = document.createTextNode('(');
  frag.appendChild(openParen);

  for (let i = 0; i < call.args.length; i++) {
    if (i > 0) frag.appendChild(document.createTextNode(', '));
    const a = call.args[i];
    if (isResource(a)) {
      const link = el('span', 'gli-res-link', resourceName(a));
      link.dataset.resType = resourceType(a) || '';
      if (onResourceClick) {
        link.addEventListener('click', (e) => {
          e.stopPropagation();
          onResourceClick(a);
        });
      }
      frag.appendChild(link);
    } else {
      frag.appendChild(document.createTextNode(formatArg(a, call.name, i)));
    }
  }

  frag.appendChild(document.createTextNode(')'));
  return frag;
}

/** State params that are enums and should resolve small numeric values. */
const ENUM_STATE_PARAMS = new Set([
  'BLEND_SRC_RGB', 'BLEND_DST_RGB', 'BLEND_SRC_ALPHA', 'BLEND_DST_ALPHA',
  'BLEND_EQUATION_RGB', 'BLEND_EQUATION_ALPHA',
  'DEPTH_FUNC', 'STENCIL_FUNC', 'STENCIL_BACK_FUNC',
  'STENCIL_FAIL', 'STENCIL_PASS_DEPTH_FAIL', 'STENCIL_PASS_DEPTH_PASS',
  'STENCIL_BACK_FAIL', 'STENCIL_BACK_PASS_DEPTH_FAIL', 'STENCIL_BACK_PASS_DEPTH_PASS',
  'CULL_FACE_MODE', 'FRONT_FACE',
  'ACTIVE_TEXTURE', 'GENERATE_MIPMAP_HINT',
]);

/** Per-param canonical enum name overrides for values that collide with primitives. */
const BLEND_FACTOR_NAMES = { 0: 'ZERO', 1: 'ONE' };
const PARAM_ENUM_OVERRIDE = {
  BLEND_SRC_RGB: BLEND_FACTOR_NAMES,
  BLEND_DST_RGB: BLEND_FACTOR_NAMES,
  BLEND_SRC_ALPHA: BLEND_FACTOR_NAMES,
  BLEND_DST_ALPHA: BLEND_FACTOR_NAMES,
};

function resolveStateEnum(value, paramName) {
  const override = PARAM_ENUM_OVERRIDE[paramName];
  if (override && override[value] != null) return override[value];
  return enumToString(value);
}

function formatStateValue(value, paramName) {
  if (value == null) return 'null';
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (Number.isInteger(value) && isKnownEnum(value)) {
      // Only auto-resolve large values (>= 0x100) — small values conflict with
      // primitive-type enums (POINTS=0, LINES=1, etc.) and float state values.
      if (value >= 0x100) return resolveStateEnum(value, paramName);
      // For known enum-typed state params, resolve small values too.
      if (paramName && ENUM_STATE_PARAMS.has(paramName)) return resolveStateEnum(value, paramName);
    }
    return String(value);
  }
  if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    const arr = Array.from(value);
    if (arr.length <= 16) {
      return `[${arr.map((v) => (typeof v === 'number' ? (Number.isInteger(v) ? v : v.toFixed(4)) : String(v))).join(', ')}]`;
    }
    return `[${arr.length} elements]`;
  }
  if (value?.trackedObject) return value.trackedObject.getName();
  if (value?.constructor?.name?.startsWith('WebGL')) return value.constructor.name;
  return String(value);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function row(label, value, cls) {
  const r = el('div', 'gli-row' + (cls ? ' ' + cls : ''));
  r.appendChild(el('span', 'gli-lbl', label));
  r.appendChild(el('span', 'gli-val', String(value)));
  return r;
}

/** Simple GLSL syntax highlighter. */
function highlightGLSL(source) {
  const keywords = /\b(attribute|varying|uniform|in|out|flat|layout|precision|highp|mediump|lowp|const|struct|if|else|for|while|do|return|break|continue|discard|void|true|false)\b/g;
  const types = /\b(float|int|uint|bool|vec[234]|ivec[234]|uvec[234]|bvec[234]|mat[234]|mat[234]x[234]|sampler2D|sampler3D|samplerCube|sampler2DArray|isampler\w+|usampler\w+)\b/g;
  const numbers = /\b(\d+\.?\d*([eE][+-]?\d+)?[fu]?)\b/g;
  const comments = /(\/\/.*$|\/\*[\s\S]*?\*\/)/gm;
  const preproc = /^(\s*#\s*\w+.*$)/gm;

  let html = source
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  html = html.replace(comments, '<span class="gl-cmt">$1</span>');
  html = html.replace(preproc, '<span class="gl-pp">$1</span>');
  html = html.replace(keywords, '<span class="gl-kw">$1</span>');
  html = html.replace(types, '<span class="gl-ty">$1</span>');
  html = html.replace(numbers, '<span class="gl-num">$1</span>');
  return html;
}

// ── State grouping ─────────────────────────────────────────────────────────

const STATE_GROUPS = [
  {
    name: 'Alignment State',
    params: [
      'PACK_ALIGNMENT', 'UNPACK_ALIGNMENT',
      'UNPACK_FLIP_Y_WEBGL', 'UNPACK_PREMULTIPLY_ALPHA_WEBGL',
      'UNPACK_COLORSPACE_CONVERSION_WEBGL',
      // WebGL2 pixel-store params
      'PACK_ROW_LENGTH', 'PACK_SKIP_ROWS', 'PACK_SKIP_PIXELS',
      'UNPACK_ROW_LENGTH', 'UNPACK_SKIP_ROWS', 'UNPACK_SKIP_PIXELS',
      'UNPACK_IMAGE_HEIGHT', 'UNPACK_SKIP_IMAGES',
    ],
  },
  {
    name: 'Blend State',
    params: [
      'BLEND',
      'BLEND_SRC_RGB', 'BLEND_DST_RGB',
      'BLEND_SRC_ALPHA', 'BLEND_DST_ALPHA',
      'BLEND_EQUATION_RGB', 'BLEND_EQUATION_ALPHA',
      'BLEND_COLOR',
    ],
  },
  {
    name: 'Clear State',
    params: ['COLOR_CLEAR_VALUE', 'DEPTH_CLEAR_VALUE', 'STENCIL_CLEAR_VALUE'],
  },
  {
    name: 'Color State',
    params: ['COLOR_WRITEMASK', 'DITHER'],
  },
  {
    name: 'Coverage State',
    params: [
      'SAMPLE_COVERAGE', 'SAMPLE_COVERAGE_VALUE', 'SAMPLE_COVERAGE_INVERT',
      'SAMPLE_ALPHA_TO_COVERAGE',
    ],
  },
  {
    name: 'Cull State',
    params: ['CULL_FACE', 'CULL_FACE_MODE', 'FRONT_FACE'],
  },
  {
    name: 'Depth State',
    params: ['DEPTH_TEST', 'DEPTH_FUNC', 'DEPTH_WRITEMASK', 'DEPTH_RANGE'],
  },
  {
    name: 'Draw State',
    params: [
      'CURRENT_PROGRAM',
      'ARRAY_BUFFER_BINDING', 'ELEMENT_ARRAY_BUFFER_BINDING',
      'FRAMEBUFFER_BINDING', 'RENDERBUFFER_BINDING',
      'ACTIVE_TEXTURE',
      'VIEWPORT',
      'VERTEX_ARRAY_BINDING',
      'LINE_WIDTH',
    ],
  },
  {
    name: 'Mipmap Hint State',
    params: ['GENERATE_MIPMAP_HINT', 'FRAGMENT_SHADER_DERIVATIVE_HINT'],
  },
  {
    name: 'Polygon Offset State',
    params: ['POLYGON_OFFSET_FILL', 'POLYGON_OFFSET_FACTOR', 'POLYGON_OFFSET_UNITS'],
  },
  {
    name: 'Scissor State',
    params: ['SCISSOR_TEST', 'SCISSOR_BOX'],
  },
  {
    name: 'Stencil State',
    params: [
      'STENCIL_TEST',
      'STENCIL_FUNC', 'STENCIL_REF', 'STENCIL_VALUE_MASK', 'STENCIL_WRITEMASK',
      'STENCIL_FAIL', 'STENCIL_PASS_DEPTH_FAIL', 'STENCIL_PASS_DEPTH_PASS',
      'STENCIL_BACK_FUNC', 'STENCIL_BACK_REF', 'STENCIL_BACK_VALUE_MASK', 'STENCIL_BACK_WRITEMASK',
      'STENCIL_BACK_FAIL', 'STENCIL_BACK_PASS_DEPTH_FAIL', 'STENCIL_BACK_PASS_DEPTH_PASS',
    ],
  },
];

// ── InspectorWindow ────────────────────────────────────────────────────────

export class InspectorWindow {
  constructor() {
    this.container = null;
    this.visible = false;
    this.frames = [];
    this.currentFrame = null;
    this.selectedCall = null;
    this._context = null; // CaptureContext — set by HostUI

    this.callSelected = new EventSource('callSelected');
    this.frameSelected = new EventSource('frameSelected');

    this._tabs = [];
    this._activeTab = null;

    this._build();
  }

  setContext(ctx) {
    this._context = ctx;
  }

  // ── DOM construction ───────────────────────────────────────────────────

  _build() {
    const root = el('div', 'gli-window gli-hidden');
    this.container = root;

    // Resize handles (one per edge/corner — CSS hides irrelevant ones per dock)
    const mkHandle = (cls, edge) => {
      const h = el('div', `gli-resize-handle gli-rh-${cls}`);
      h.addEventListener('mousedown', (e) => this._beginResize(e, edge));
      root.appendChild(h);
    };
    mkHandle('n', 'n');
    mkHandle('s', 's');
    mkHandle('e', 'e');
    mkHandle('w', 'w');
    mkHandle('se', 'se');

    // Toolbar
    const toolbar = el('div', 'gli-toolbar');
    toolbar.addEventListener('mousedown', (e) => {
      // Only drag if clicking the toolbar background, not a control
      if (e.target === toolbar) this._beginDrag(e);
    });

    this._frameSelect = document.createElement('select');
    this._frameSelect.className = 'gli-sel';
    this._frameSelect.addEventListener('change', () => {
      const idx = this._frameSelect.selectedIndex;
      if (idx >= 0 && this.frames[idx]) this.selectFrame(this.frames[idx]);
    });
    toolbar.appendChild(this._frameSelect);

    // Toolbar buttons
    const btnGroup = el('div', 'gli-btn-group');
    this._addToolbarBtn(btnGroup, '\u23EE', 'Restart (F10)', () => this._stepTo(0));
    this._addToolbarBtn(btnGroup, '\u25C0', 'Step back (F6)', () => this._stepBy(-1));
    this._addToolbarBtn(btnGroup, '\u25B6', 'Step forward (F8)', () => this._stepBy(1));
    this._addToolbarBtn(btnGroup, '\u23E9', 'Next draw (F7)', () => this._stepNextDraw());
    this._addToolbarBtn(btnGroup, '\u23ED', 'Run to end (F9)', () => this._stepTo(-1));
    toolbar.appendChild(btnGroup);

    // Redundant toggle is now built inside _buildTrace (Trace-tab-local).
    this._showRedundant = this._showRedundant !== undefined ? this._showRedundant : true;

    this._callCounter = el('span', 'gli-call-counter');
    toolbar.appendChild(this._callCounter);

    // Hidden placeholder — the "N calls" value is already shown in the
    // frame selector dropdown label, so no visible element needed.
    this._frameInfo = document.createElement('span');
    this._frameInfo.style.display = 'none';

    // Persist-backed settings used by the menu
    this._tabVisibility = this._loadTabVisibility();
    this._theme = localStorage.getItem('gli-theme') || 'dark';
    this._fontSize = parseInt(localStorage.getItem('gli-font-size') || '12', 10) || 12;
    this._fontSize = Math.max(9, Math.min(24, this._fontSize));

    // Single gear menu button that contains everything:
    // dock positions, theme toggle, font size, tab visibility.
    const menuBtn = this._addToolbarBtn(toolbar, '\u2699', 'Inspector settings', (e) => {
      e.stopPropagation();
      this._toggleMainMenu(menuBtn);
    });
    menuBtn.classList.add('gli-menu-btn');

    // Close button — hides the inspector (can be re-opened via the Inspector
    // host button or F11).
    const closeBtn = this._addToolbarBtn(toolbar, '\u2715', 'Close inspector (F11)', () => this.hide());
    closeBtn.classList.add('gli-close-btn');

    root.appendChild(toolbar);

    // Tab bar
    const tabBar = el('div', 'gli-tabs');
    this._tabBar = tabBar;
    root.appendChild(tabBar);

    // Content area
    this._contentArea = el('div', 'gli-content');
    root.appendChild(this._contentArea);

    // Create tabs
    this._createTab('Trace', (c) => this._buildTrace(c));
    this._createTab('Console', (c) => this._buildConsole(c));
    this._createTab('Timeline', (c) => this._buildTimeline(c));
    this._createTab('State', (c) => this._buildState(c));
    this._createTab('Textures', (c) => this._buildTextures(c));
    this._createTab('Buffers', (c) => this._buildBuffers(c));
    this._createTab('Programs', (c) => this._buildPrograms(c));
    this._createTab('Shaders', (c) => this._buildShaders(c));
    this._createTab('Uniforms', (c) => this._buildUniforms(c));
    this._createTab('Framebuffers', (c) => this._buildFramebuffers(c));
    this._createTab('Renderbuffers', (c) => this._buildRenderbuffers(c));

    this.selectTab('Trace');
    document.body.appendChild(root);

    // Restore saved dock position
    const savedDock = (() => { try { return localStorage.getItem('gli-dock'); } catch { return null; } })();
    this.setDock(savedDock || 'bottom');

    // Apply saved font size
    this.setFontSize(this._fontSize);

    // Apply saved theme
    this.setTheme(this._theme || 'dark');

    // Apply saved tab visibility
    this._applyTabVisibility();
  }

  /** Load saved tab visibility map (or default: all visible). */
  _loadTabVisibility() {
    try {
      const raw = localStorage.getItem('gli-tab-visibility');
      if (raw) return JSON.parse(raw);
    } catch {}
    return {}; // Empty = all visible (absent key means "show")
  }

  _saveTabVisibility() {
    try { localStorage.setItem('gli-tab-visibility', JSON.stringify(this._tabVisibility)); } catch {}
  }

  _applyTabVisibility() {
    for (const t of this._tabs) {
      const hidden = this._tabVisibility[t.name] === false;
      t.tab.style.display = hidden ? 'none' : '';
    }
    // If the active tab is now hidden, fall back to the first visible
    if (this._activeTab && this._tabVisibility[this._activeTab] === false) {
      const firstVisible = this._tabs.find((t) => this._tabVisibility[t.name] !== false);
      if (firstVisible) this.selectTab(firstVisible.name);
    }
  }

  /**
   * Show a comprehensive popover menu — Chrome-style — containing:
   * Dock positions, Theme, Font size, and Tab visibility.
   */
  _toggleMainMenu(anchor) {
    if (this._mainMenu && this._mainMenu.parentNode) {
      this._mainMenu.remove();
      this._mainMenu = null;
      return;
    }
    const menu = el('div', 'gli-gear-menu gli-main-menu');

    // ── Dock side section ─────────────────────────────────────────────
    menu.appendChild(el('div', 'gli-gear-title', 'Dock side'));
    const dockRow = el('div', 'gli-menu-dock-row');
    // Chrome-style dock icons: SVG showing a window rectangle with a
    // highlighted edge indicating the dock side.
    const DOCK_ICONS = {
      // ViewBox 24x24 — outer rect is the viewport; colored bar indicates dock side
      left:   '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="3" y="5" width="6" height="14" fill="currentColor" opacity="0.7"/></svg>',
      top:    '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="3" y="5" width="18" height="5" fill="currentColor" opacity="0.7"/></svg>',
      bottom: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="3" y="14" width="18" height="5" fill="currentColor" opacity="0.7"/></svg>',
      right:  '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="15" y="5" width="6" height="14" fill="currentColor" opacity="0.7"/></svg>',
      float:  '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="2" y="4" width="14" height="11" rx="1" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.5"/><rect x="8" y="9" width="14" height="11" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="9" y="10" width="12" height="2" fill="currentColor" opacity="0.7"/></svg>',
      max:    '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="5" width="18" height="14" rx="1" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="5" y="7" width="14" height="10" fill="currentColor" opacity="0.7"/></svg>',
      popout: '<svg viewBox="0 0 24 24" width="16" height="16"><path d="M4 4h9v2H6v12h12v-7h2v9H4V4z" fill="currentColor"/><path d="M14 3h7v7h-2V6.4l-8.3 8.3-1.4-1.4L17.6 5H14V3z" fill="currentColor"/></svg>',
    };
    const dockOptions = [
      { pos: 'left',   label: 'Left' },
      { pos: 'top',    label: 'Top' },
      { pos: 'bottom', label: 'Bottom' },
      { pos: 'right',  label: 'Right' },
      { pos: 'float',  label: 'Detach' },
      { pos: 'max',    label: 'Maximize' },
    ];
    for (const { pos, label } of dockOptions) {
      const btn = document.createElement('button');
      btn.className = 'gli-menu-dock-btn' + (this._dockPos === pos ? ' active' : '');
      btn.innerHTML = DOCK_ICONS[pos];
      btn.title = label;
      btn.addEventListener('click', () => {
        this.setDock(pos);
        menu.querySelectorAll('.gli-menu-dock-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
      dockRow.appendChild(btn);
    }
    // Pop-out — opens an actual separate window
    const popBtn = document.createElement('button');
    popBtn.className = 'gli-menu-dock-btn';
    popBtn.innerHTML = DOCK_ICONS.popout;
    popBtn.title = 'Open in new window';
    popBtn.addEventListener('click', () => { this._popOutWindow(); menu.remove(); this._mainMenu = null; });
    dockRow.appendChild(popBtn);
    menu.appendChild(dockRow);

    // ── Theme section ─────────────────────────────────────────────────
    menu.appendChild(el('div', 'gli-menu-divider'));
    const themeRow = el('div', 'gli-menu-item-row');
    themeRow.appendChild(el('span', 'gli-menu-label', 'Theme'));
    const themeGroup = el('div', 'gli-menu-seg');
    const darkBtn = el('button', 'gli-menu-seg-btn' + (this._theme === 'dark' ? ' active' : ''), '\u2600 Dark');
    darkBtn.addEventListener('click', () => {
      this.setTheme('dark');
      darkBtn.classList.add('active');
      lightBtn.classList.remove('active');
    });
    const lightBtn = el('button', 'gli-menu-seg-btn' + (this._theme === 'light' ? ' active' : ''), '\u263D Light');
    lightBtn.addEventListener('click', () => {
      this.setTheme('light');
      lightBtn.classList.add('active');
      darkBtn.classList.remove('active');
    });
    themeGroup.appendChild(darkBtn);
    themeGroup.appendChild(lightBtn);
    themeRow.appendChild(themeGroup);
    menu.appendChild(themeRow);

    // ── Font size section ─────────────────────────────────────────────
    const fontRow = el('div', 'gli-menu-item-row');
    fontRow.appendChild(el('span', 'gli-menu-label', 'Font size'));
    const fontGroup = el('div', 'gli-menu-seg');
    const minusBtn = el('button', 'gli-menu-seg-btn', 'A-');
    const fontLabel = el('span', 'gli-menu-font-label', `${this._fontSize}px`);
    const plusBtn = el('button', 'gli-menu-seg-btn', 'A+');
    minusBtn.addEventListener('click', () => {
      this.setFontSize(this._fontSize - 1);
      fontLabel.textContent = `${this._fontSize}px`;
    });
    plusBtn.addEventListener('click', () => {
      this.setFontSize(this._fontSize + 1);
      fontLabel.textContent = `${this._fontSize}px`;
    });
    fontGroup.appendChild(minusBtn);
    fontGroup.appendChild(fontLabel);
    fontGroup.appendChild(plusBtn);
    fontRow.appendChild(fontGroup);
    menu.appendChild(fontRow);

    // ── Export / Import section ───────────────────────────────────────
    menu.appendChild(el('div', 'gli-menu-divider'));
    const ioRow = el('div', 'gli-menu-item-row');
    ioRow.appendChild(el('span', 'gli-menu-label', 'Frames'));
    const ioGroup = el('div', 'gli-menu-seg');
    const exportBtn = el('button', 'gli-menu-seg-btn', '\u2B73 Export');
    exportBtn.title = 'Export current frame as JSON';
    exportBtn.addEventListener('click', () => {
      this._exportCurrentFrame();
      menu.remove();
      this._mainMenu = null;
    });
    const importBtn = el('button', 'gli-menu-seg-btn', '\u2B74 Import');
    importBtn.title = 'Load a previously-exported frame';
    importBtn.addEventListener('click', () => {
      this._importFrame();
      menu.remove();
      this._mainMenu = null;
    });
    ioGroup.appendChild(exportBtn);
    ioGroup.appendChild(importBtn);
    ioRow.appendChild(ioGroup);
    menu.appendChild(ioRow);

    // ── Tab visibility section ────────────────────────────────────────
    menu.appendChild(el('div', 'gli-menu-divider'));
    menu.appendChild(el('div', 'gli-gear-title', 'Show tabs'));

    // Keep a map of per-tab checkboxes so the master toggle can update them
    const perTabChecks = [];

    // Helper that creates a switch row and returns the checkbox
    const mkSwitch = (labelText, initial, onChange, rowClass = '') => {
      const row = el('label', 'gli-gear-row gli-switch-row' + (rowClass ? ' ' + rowClass : ''));
      row.appendChild(el('span', 'gli-switch-label', labelText));
      const sw = el('span', 'gli-switch');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = initial;
      chk.addEventListener('change', () => onChange(chk.checked));
      sw.appendChild(chk);
      sw.appendChild(el('span', 'gli-switch-track'));
      sw.appendChild(el('span', 'gli-switch-thumb'));
      row.appendChild(sw);
      menu.appendChild(row);
      return chk;
    };

    // Master toggle — shows/hides all tabs at once. Checked when all
    // tabs are visible; indeterminate-like (unchecked) otherwise.
    const allVisible = this._tabs.every((t) => this._tabVisibility[t.name] !== false);
    const masterChk = mkSwitch('Show all', allVisible, (checked) => {
      for (const t of this._tabs) this._tabVisibility[t.name] = checked;
      this._saveTabVisibility();
      this._applyTabVisibility();
      for (const c of perTabChecks) c.checked = checked;
    }, 'gli-switch-row-master');

    // Per-tab toggles
    for (const t of this._tabs) {
      const chk = mkSwitch(t.name, this._tabVisibility[t.name] !== false, (checked) => {
        this._tabVisibility[t.name] = checked;
        this._saveTabVisibility();
        this._applyTabVisibility();
        // Sync master toggle
        const all = this._tabs.every((tt) => this._tabVisibility[tt.name] !== false);
        masterChk.checked = all;
      });
      perTabChecks.push(chk);
    }

    // Position
    const rect = anchor.getBoundingClientRect();
    const winRect = this.container.getBoundingClientRect();
    menu.style.position = 'absolute';
    menu.style.right = Math.max(0, winRect.right - rect.right) + 'px';
    menu.style.top = (rect.bottom - winRect.top + 4) + 'px';

    this.container.appendChild(menu);
    this._mainMenu = menu;

    const onDoc = (ev) => {
      if (!menu.contains(ev.target) && ev.target !== anchor) {
        menu.remove();
        this._mainMenu = null;
        document.removeEventListener('mousedown', onDoc);
      }
    };
    setTimeout(() => document.addEventListener('mousedown', onDoc), 0);
  }

  /** Serialize the current frame and trigger a file download. */
  _exportCurrentFrame() {
    if (!this.currentFrame) {
      alert('No frame captured. Click Capture first.');
      return;
    }
    try {
      const json = serializeFrame(this.currentFrame);
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gli-frame-${this.currentFrame.frameNumber}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      alert('Export failed: ' + e.message);
      console.error(e);
    }
  }

  /** Prompt for a JSON file and load it as an imported frame. */
  _importFrame() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const json = JSON.parse(reader.result);
          const frame = deserializeFrame(json);
          this.frames.push(frame);
          // Add option to frame selector
          const opt = document.createElement('option');
          opt.textContent = `📥 Frame ${frame.frameNumber} (imported, ${frame.calls.length} calls)`;
          this._frameSelect.appendChild(opt);
          this._frameSelect.selectedIndex = this.frames.length - 1;
          this.selectFrame(frame);
          this.show();
        } catch (e) {
          alert('Import failed: ' + e.message);
          console.error(e);
        }
      };
      reader.readAsText(file);
    });
    input.click();
  }

  /** Set the theme: 'dark' (default) or 'light'. */
  setTheme(theme) {
    if (theme !== 'light' && theme !== 'dark') theme = 'dark';
    this._theme = theme;
    this.container.dataset.theme = theme;
    try { localStorage.setItem('gli-theme', theme); } catch {}
  }

  /** Set the inspector's base font size (clamped 9..24). */
  setFontSize(px) {
    px = Math.max(9, Math.min(24, px | 0));
    this._fontSize = px;
    this.container.style.setProperty('--gli-font-size', px + 'px');
    this.container.style.fontSize = px + 'px';
    if (this._fontSizeLabel) this._fontSizeLabel.textContent = `${px}px`;
    try { localStorage.setItem('gli-font-size', String(px)); } catch {}
  }

  /** Set dock position: 'left', 'top', 'bottom', 'right', 'float', or 'max'. */
  setDock(pos) {
    const valid = ['left', 'top', 'bottom', 'right', 'float', 'max'];
    if (!valid.includes(pos)) pos = 'bottom';
    this._dockPos = pos;
    this.container.dataset.dock = pos;
    // Clear inline sizes — CSS handles sizing per dock mode.
    this.container.style.height = '';
    this.container.style.width = '';
    this.container.style.top = '';
    this.container.style.left = '';
    if (pos === 'float') {
      // Sensible default for detached window
      this.container.style.top = '60px';
      this.container.style.left = '60px';
    }
    try { localStorage.setItem('gli-dock', pos); } catch {}
  }

  /**
   * Open the inspector in a new browser window. Moves the inspector DOM
   * into the popup's document so all state and event listeners are
   * preserved; keeps a handle to restore on close.
   */
  _popOutWindow() {
    if (this._popup && !this._popup.closed) {
      this._popup.focus();
      return;
    }
    const w = window.open('', 'gli-inspector', 'width=1280,height=900');
    if (!w) {
      alert('Pop-up blocked. Allow pop-ups for this site and try again.');
      return;
    }
    this._popup = w;

    // Build document
    w.document.title = 'WebGL Developer Tool';
    const head = w.document.head;
    // Copy all stylesheets from the parent page so the inspector looks the same.
    for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
      const clone = w.document.createElement('link');
      clone.rel = 'stylesheet';
      clone.href = link.href;
      head.appendChild(clone);
    }
    for (const style of document.querySelectorAll('style')) {
      const clone = w.document.createElement('style');
      clone.textContent = style.textContent;
      head.appendChild(clone);
    }
    // Minimal body styling
    const bodyStyle = w.document.createElement('style');
    bodyStyle.textContent = `
      html, body { margin: 0; padding: 0; height: 100%; background: #1e1e2e; overflow: hidden; }
      .gli-window { position: static !important; top: auto !important; left: auto !important; right: auto !important; bottom: auto !important; width: 100vw !important; height: 100vh !important; max-width: none !important; max-height: none !important; border: none !important; box-shadow: none !important; }
      .gli-window .gli-resize-handle { display: none !important; }
      .gli-dock-group { display: none !important; }
    `;
    head.appendChild(bodyStyle);

    // Move the inspector DOM into the popup
    const parent = this.container.parentNode;
    const placeholder = document.createComment('gli-inspector-popped-out');
    parent.replaceChild(placeholder, this.container);
    w.document.body.appendChild(this.container);

    // Restore on close
    w.addEventListener('beforeunload', () => {
      try {
        parent.replaceChild(this.container, placeholder);
        this.setDock(this._dockPos || 'bottom');
      } catch {}
      this._popup = null;
    });

    // Make sure it's visible in the popup
    this.container.classList.remove('gli-hidden');
    this.visible = true;
  }

  _addToolbarBtn(parent, icon, title, onClick) {
    const btn = el('button', 'gli-tbtn', icon);
    btn.title = title;
    btn.addEventListener('click', onClick);
    parent.appendChild(btn);
    return btn;
  }

  _beginResize(e, edge) {
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const rect = this.container.getBoundingClientRect();
    const startW = rect.width, startH = rect.height;
    const vw = window.innerWidth, vh = window.innerHeight;
    const dock = this._dockPos;
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (dock === 'bottom') {
        this.container.style.height = Math.max(120, Math.min(vh * 0.9, startH - dy)) + 'px';
      } else if (dock === 'top') {
        this.container.style.height = Math.max(120, Math.min(vh * 0.9, startH + dy)) + 'px';
      } else if (dock === 'left') {
        this.container.style.width = Math.max(240, Math.min(vw * 0.9, startW + dx)) + 'px';
      } else if (dock === 'right') {
        this.container.style.width = Math.max(240, Math.min(vw * 0.9, startW - dx)) + 'px';
      } else if (dock === 'float') {
        // Edge determines which dimension(s) to resize
        if (edge === 'e' || edge === 'se') this.container.style.width = Math.max(240, startW + dx) + 'px';
        if (edge === 's' || edge === 'se') this.container.style.height = Math.max(120, startH + dy) + 'px';
      }
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  _beginDrag(e) {
    if (this._dockPos !== 'float') return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const rect = this.container.getBoundingClientRect();
    const startTop = rect.top, startLeft = rect.left;
    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      this.container.style.top = Math.max(0, startTop + dy) + 'px';
      this.container.style.left = Math.max(0, startLeft + dx) + 'px';
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  _createTab(name, buildFn) {
    const tab = el('div', 'gli-tab', name);
    tab.addEventListener('click', () => this.selectTab(name));
    this._tabBar.appendChild(tab);

    const content = el('div', 'gli-tab-content');
    content.dataset.tab = name;
    this._contentArea.appendChild(content);

    this._tabs.push({ name, tab, content, buildFn });
  }

  selectTab(name) {
    // If the previous tab was a TEMPORARY tab (forced visible while hidden
    // in prefs), hide it now that we're navigating away.
    if (this._activeTab && this._activeTab !== name && this._tempTab === this._activeTab) {
      const prev = this._tabs.find((t) => t.name === this._activeTab);
      if (prev) {
        prev.tab.classList.remove('gli-tab-temp');
        prev.tab.style.display = 'none';
      }
      this._tempTab = null;
    }

    // If target tab is hidden by user prefs, re-show it temporarily
    const target = this._tabs.find((t) => t.name === name);
    if (target && this._tabVisibility && this._tabVisibility[name] === false) {
      target.tab.style.display = '';
      target.tab.classList.add('gli-tab-temp');
      this._tempTab = name;
    }

    for (const t of this._tabs) {
      const active = t.name === name;
      t.tab.classList.toggle('active', active);
      t.content.classList.toggle('active', active);
    }
    this._activeTab = name;
    this._refreshActiveTab();
  }

  // ── Public API ─────────────────────────────────────────────────────────

  show() { this.visible = true; this.container.classList.remove('gli-hidden'); }
  hide() { this.visible = false; this.container.classList.add('gli-hidden'); }
  toggle() { this.visible ? this.hide() : this.show(); }

  appendFrame(frame) {
    this.frames.push(frame);
    const opt = document.createElement('option');
    opt.textContent = `Frame ${frame.frameNumber} (${frame.calls.length} calls)`;
    this._frameSelect.appendChild(opt);
    this._frameSelect.selectedIndex = this.frames.length - 1;
    this.selectFrame(frame);
  }

  selectFrame(frame) {
    this.currentFrame = frame;
    this.selectedCall = null;
    this._frameInfo.textContent = `${frame.calls.length} calls`;
    this._callCounter.textContent = '';
    this.frameSelected.fire(frame);
    // Redundancy is computed asynchronously by the controller's openFrame
    // (stepCompleted fires after analysis). Update count now and again after.
    this._updateRedundantCount();
    requestAnimationFrame(() => {
      this._updateRedundantCount();
      this._refreshActiveTab();
    });
    this._refreshActiveTab();
  }

  _updateRedundantCount() {
    if (!this._redundantCountEl) return;
    const f = this.currentFrame;
    if (!f || !f.calls.length) { this._redundantCountEl.textContent = ''; return; }
    const r = f.calls.filter((c) => c.isRedundant).length;
    const pct = ((r / f.calls.length) * 100).toFixed(0);
    this._redundantCountEl.textContent = `(${r}/${f.calls.length} · ${pct}%)`;
  }

  _refreshActiveTab() {
    for (const t of this._tabs) {
      if (t.name === this._activeTab) {
        t.content.innerHTML = '';
        t.buildFn(t.content);
        break;
      }
    }
  }

  // ── Stepping ───────────────────────────────────────────────────────────

  _stepTo(idx) {
    if (!this.currentFrame) return;
    const calls = this.currentFrame.calls;
    if (!calls.length) return;
    if (idx < 0) idx = calls.length - 1;
    this._selectCallByOrdinal(idx);
  }

  _stepBy(delta) {
    if (!this.currentFrame) return;
    const calls = this.currentFrame.calls;
    const cur = this.selectedCall ? this.selectedCall.ordinal : -1;
    const next = Math.max(0, Math.min(calls.length - 1, cur + delta));
    this._selectCallByOrdinal(next);
  }

  _stepNextDraw() {
    if (!this.currentFrame) return;
    const calls = this.currentFrame.calls;
    const cur = this.selectedCall ? this.selectedCall.ordinal : -1;
    for (let i = cur + 1; i < calls.length; i++) {
      if (DRAW_CALL_NAMES.has(calls[i].name)) { this._selectCallByOrdinal(i); return; }
    }
  }

  _stepPrevDraw() {
    if (!this.currentFrame) return;
    const calls = this.currentFrame.calls;
    const cur = this.selectedCall ? this.selectedCall.ordinal : calls.length;
    for (let i = cur - 1; i >= 0; i--) {
      if (DRAW_CALL_NAMES.has(calls[i].name)) { this._selectCallByOrdinal(i); return; }
    }
  }

  _selectCallByOrdinal(ord) {
    if (!this.currentFrame) return;
    const call = this.currentFrame.calls[ord];
    if (!call) return;
    this.selectedCall = call;
    this._callCounter.textContent = `${ord + 1} / ${this.currentFrame.calls.length}`;
    this.callSelected.fire(call);

    // If the State tab is showing "Current", refresh it to reflect the
    // state at the newly-selected call (which the controller has just
    // replayed to via the callSelected listener).
    if (this._activeTab === 'State' && this._stateView === 'current') {
      requestAnimationFrame(() => this._refreshActiveTab());
    }

    // Update trace list selection
    const items = this.container.querySelectorAll('.gli-trace-item');
    items.forEach((li) => li.classList.remove('selected'));
    if (items[ord]) {
      items[ord].classList.add('selected');
      items[ord].scrollIntoView({ block: 'nearest' });
    }
    // Update detail panel
    const detail = this.container.querySelector('.gli-trace .gli-detail');
    if (detail) this._showCallDetail(detail, call);
  }

  // ── TRACE TAB ──────────────────────────────────────────────────────────

  /** Build the left-side frames panel with thumbnails. */
  _buildFramesPanel(container) {
    if (this.frames.length === 0) {
      container.appendChild(el('div', 'gli-empty', 'No frames'));
      return;
    }
    for (const frame of this.frames) {
      const item = el('div', 'gli-frame-item');
      if (frame === this.currentFrame) item.classList.add('selected');

      const label = el('div', 'gli-frame-label', `Frame ${frame.frameNumber}`);
      item.appendChild(label);

      // Thumbnail from frame.screenshot (canvas captured at end() time)
      const thumbWrap = el('div', 'gli-frame-thumb');
      if (frame.screenshot) {
        try {
          const img = document.createElement('canvas');
          const srcW = frame.screenshot.width, srcH = frame.screenshot.height;
          const maxW = 80, maxH = 60;
          const scale = Math.min(maxW / srcW, maxH / srcH);
          img.width = Math.max(1, Math.floor(srcW * scale));
          img.height = Math.max(1, Math.floor(srcH * scale));
          const ctx = img.getContext('2d');
          ctx.drawImage(frame.screenshot, 0, 0, img.width, img.height);
          thumbWrap.appendChild(img);
        } catch { /* ignore */ }
      }
      item.appendChild(thumbWrap);

      item.appendChild(el('div', 'gli-frame-calls', `${frame.calls.length} calls`));

      item.addEventListener('click', () => this.selectFrame(frame));
      container.appendChild(item);
    }
  }

  _navigateToResource(res) {
    const r = res.trackedObject || res;
    const type = r.type;
    const tabMap = {
      Texture: 'Textures',
      Buffer: 'Buffers',
      Program: 'Programs',
      Shader: 'Shaders',
      Framebuffer: 'Framebuffers',
      Renderbuffer: 'Renderbuffers',
    };
    const tabName = tabMap[type];
    if (!tabName) return;
    this.selectTab(tabName);
    // Select the resource in the now-active list. Search only within the
    // active tab's content to avoid matching Program items that include
    // "VS: [Shader N]" in their textContent.
    requestAnimationFrame(() => {
      const activeContent = this.container.querySelector('.gli-tab-content.active');
      if (!activeContent) return;
      const items = activeContent.querySelectorAll('.gli-res-item');
      const targetName = r.getName();
      for (const item of items) {
        // Match against just the primary name element to avoid false positives
        const nameEl = item.querySelector('.gli-res-name');
        const nameText = nameEl?.textContent || item.textContent;
        if (nameText === targetName || nameText.trim() === targetName) {
          item.click();
          item.scrollIntoView({ block: 'nearest' });
          return;
        }
      }
    });
  }

  _buildTrace(container) {
    // Trace-local toolbar at the top with the Redundant toggle + count
    const traceBar = el('div', 'gli-trace-bar');

    const redundantToggle = el('label', 'gli-toggle');
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = this._showRedundant;
    chk.addEventListener('change', () => {
      this._showRedundant = chk.checked;
      this._refreshActiveTab();
    });
    this._redundantCountEl = el('span', 'gli-redundant-count', '');
    redundantToggle.appendChild(chk);
    redundantToggle.appendChild(document.createTextNode(' Redundant '));
    redundantToggle.appendChild(this._redundantCountEl);
    traceBar.appendChild(redundantToggle);
    this._updateRedundantCount();

    container.appendChild(traceBar);

    const wrap = el('div', 'gli-trace');

    // Left panel: frame list with thumbnails
    const framesPanel = el('div', 'gli-frames-panel');
    this._buildFramesPanel(framesPanel);
    wrap.appendChild(framesPanel);

    const list = el('div', 'gli-trace-list');
    const rightPanel = el('div', 'gli-trace-right');

    if (!this.currentFrame) {
      list.textContent = 'No frame captured. Click Capture or press F12.';
      wrap.appendChild(list);
      wrap.appendChild(rightPanel);
      container.appendChild(wrap);
      return;
    }

    // Replay canvas preview in right panel
    const previewWrap = el('div', 'gli-preview-wrap');
    const previewLabel = el('div', 'gli-preview-label', 'Preview');
    previewWrap.appendChild(previewLabel);

    // We'll show the replay canvas here
    if (this._replayCanvas) {
      const canvasClone = el('canvas', 'gli-preview-canvas');
      canvasClone.width = 320;
      canvasClone.height = 240;
      this._previewCanvas = canvasClone;
      previewWrap.appendChild(canvasClone);
    }
    rightPanel.appendChild(previewWrap);

    // Call detail below the preview
    const detail = el('div', 'gli-detail');
    rightPanel.appendChild(detail);

    // Pre-compute redundant call patterns: how many times each redundant
    // (name + args-signature) pattern repeats in the frame. The "×N" badge
    // is rendered only on the FIRST occurrence of each pattern so the
    // badge counts sum to the total redundant count shown in the toolbar.
    const redundantPatternCount = new Map();
    const redundantPatternFirst = new Map(); // sig → ordinal of first occurrence
    for (const c of this.currentFrame.calls) {
      if (!c.isRedundant) continue;
      const sig = c.name + '(' + formatArgs(c.args) + ')';
      redundantPatternCount.set(sig, (redundantPatternCount.get(sig) || 0) + 1);
      if (!redundantPatternFirst.has(sig)) redundantPatternFirst.set(sig, c.ordinal);
    }

    let drawIndex = 0;
    for (const call of this.currentFrame.calls) {
      const isDraw = DRAW_CALL_NAMES.has(call.name);
      if (isDraw) drawIndex++;

      const li = el('div', 'gli-trace-item');
      if (isDraw) li.classList.add('draw');
      if (call.isRedundant) {
        li.classList.add('redundant');
        if (!this._showRedundant) li.classList.add('gli-dim-redundant');
      }
      if (call.error) li.classList.add('error');

      // Draw call indicator dot
      if (isDraw) {
        const dot = el('span', 'gli-draw-dot');
        dot.title = `Draw call #${drawIndex}`;
        li.appendChild(dot);
      } else {
        li.appendChild(el('span', 'gli-dot-spacer'));
      }

      // Call text with resource links
      const callText = el('span', 'gli-t-call');
      callText.appendChild(buildCallDOM(call, (res) => this._navigateToResource(res)));

      // Return value
      if (call.result != null) {
        const retSpan = document.createTextNode(' = ' + formatArg(call.result));
        callText.appendChild(retSpan);
      }
      li.appendChild(callText);

      // Redundant-pattern count badge — shown only on the FIRST occurrence
      // of each redundant pattern so the sum of badges = total redundant.
      if (call.isRedundant && this._showRedundant) {
        const sig = call.name + '(' + formatArgs(call.args) + ')';
        const n = redundantPatternCount.get(sig) || 1;
        const isFirst = redundantPatternFirst.get(sig) === call.ordinal;
        if (isFirst) {
          const badge = el('span', 'gli-redundant-badge', `\u00D7${n}`);
          badge.title = n > 1
            ? `This redundant call pattern repeats ${n} times this frame`
            : 'Redundant call';
          li.appendChild(badge);
        } else {
          // Subsequent redundant instance — faint indicator so users know
          // it's a repeat covered by the first-occurrence count
          const mark = el('span', 'gli-redundant-repeat', '\u21BA');
          mark.title = 'Repeat of an earlier redundant call';
          li.appendChild(mark);
        }
      }

      // Draw call action buttons (isolate)
      if (isDraw) {
        const actions = el('span', 'gli-t-actions');
        const isolateBtn = el('button', 'gli-t-isolate', '\u229A');
        isolateBtn.title = 'Isolate draw call';
        isolateBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._isolateDrawCall(call);
        });
        actions.appendChild(isolateBtn);
        li.appendChild(actions);
      }

      // Error tag
      if (call.error) {
        li.appendChild(el('span', 'gli-t-err', enumToString(call.error)));
      }

      li.addEventListener('click', () => {
        list.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
        li.classList.add('selected');
        this.selectedCall = call;
        this._callCounter.textContent = `${call.ordinal + 1} / ${this.currentFrame.calls.length}`;
        this._showCallDetail(detail, call);
        this.callSelected.fire(call);
        // Preview updates via callSelected listener in HostUI
        requestAnimationFrame(() => this._updatePreview());
      });

      list.appendChild(li);
    }

    wrap.appendChild(list);
    wrap.appendChild(rightPanel);
    container.appendChild(wrap);
  }

  /** Copy the replay canvas contents to the preview canvas. */
  _updatePreview() {
    if (!this._previewCanvas || !this._replayCanvas) return;
    try {
      const ctx = this._previewCanvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, this._previewCanvas.width, this._previewCanvas.height);

      const rgl = this._replayGL;
      if (rgl && rgl.getParameter(rgl.FRAMEBUFFER_BINDING)) {
        // Replay has a non-default framebuffer bound (e.g. isolating a
        // render-to-texture draw). drawImage would read the empty canvas
        // default FB, so read pixels from the bound FBO instead.
        const w = this._replayCanvas.width;
        const h = this._replayCanvas.height;
        const pixels = new Uint8Array(w * h * 4);
        rgl.readPixels(0, 0, w, h, rgl.RGBA, rgl.UNSIGNED_BYTE, pixels);
        // Upload to an offscreen 2D canvas (flipped Y — GL is bottom-up).
        const img = ctx.createImageData(w, h);
        for (let y = 0; y < h; y++) {
          const src = (h - 1 - y) * w * 4;
          const dst = y * w * 4;
          img.data.set(pixels.subarray(src, src + w * 4), dst);
        }
        const scratch = document.createElement('canvas');
        scratch.width = w;
        scratch.height = h;
        scratch.getContext('2d').putImageData(img, 0, 0);
        ctx.drawImage(scratch, 0, 0, this._previewCanvas.width, this._previewCanvas.height);
      } else {
        // Default framebuffer — drawImage can capture it directly.
        ctx.drawImage(this._replayCanvas, 0, 0, this._previewCanvas.width, this._previewCanvas.height);
      }
    } catch (e) { /* cross-origin or lost context */ }
  }

  /** Set the replay canvas reference so trace preview works. */
  setReplayCanvas(canvas) {
    this._replayCanvas = canvas;
    try {
      this._replayGL = canvas.getContext('webgl2') || canvas.getContext('webgl');
    } catch { this._replayGL = null; }
  }

  /** Render a typed array as a readable matrix/vector/list. */
  _renderTypedArrayRow(label, arr) {
    const r = el('div', 'gli-row');
    r.appendChild(el('span', 'gli-lbl', label));
    const val = el('span', 'gli-val');
    const n = arr.length;
    const fmt = (v) => Number.isInteger(v) ? String(v) : v.toFixed(4);

    let matN = 0;
    if (n === 4) matN = 2;
    else if (n === 9) matN = 3;
    else if (n === 16) matN = 4;

    if (matN > 0 && arr instanceof Float32Array) {
      // Render as a mat<N> grid (column-major, so transpose for display)
      const table = el('table', 'gli-matrix');
      for (let row = 0; row < matN; row++) {
        const tr = document.createElement('tr');
        for (let col = 0; col < matN; col++) {
          // Column-major: matrix[col * matN + row]
          const v = arr[col * matN + row];
          tr.appendChild(el('td', 'gli-mat-cell', fmt(v)));
        }
        table.appendChild(tr);
      }
      val.appendChild(el('span', 'gli-type-tag', `${arr.constructor.name}(${n}) mat${matN}`));
      val.appendChild(table);
    } else if (n <= 16) {
      // Render as inline array
      val.appendChild(el('span', 'gli-type-tag', `${arr.constructor.name}(${n})`));
      const list = document.createElement('span');
      list.textContent = '[' + Array.from(arr).map(fmt).join(', ') + ']';
      val.appendChild(list);
    } else {
      // Truncated preview for long arrays
      const head = Array.from(arr.subarray(0, 12)).map(fmt).join(', ');
      val.appendChild(el('span', 'gli-type-tag', `${arr.constructor.name}(${n})`));
      const list = document.createElement('span');
      list.textContent = `[${head}, … ${n - 12} more]`;
      val.appendChild(list);
    }
    r.appendChild(val);
    return r;
  }

  _showCallDetail(container, call) {
    container.innerHTML = '';

    const h = el('h3', 'gli-detail-title', call.name);
    container.appendChild(h);

    // Info table
    const tbl = el('div', 'gli-props');
    tbl.appendChild(row('Ordinal', call.ordinal));
    tbl.appendChild(row('Duration', call.duration.toFixed(3) + ' ms'));

    if (call.result != null) tbl.appendChild(row('Result', formatArgs([call.result])));
    if (call.error) tbl.appendChild(row('Error', enumToString(call.error), 'gli-err'));

    for (let i = 0; i < call.args.length; i++) {
      const a = call.args[i];
      if (isResource(a)) {
        const r = el('div', 'gli-row');
        r.appendChild(el('span', 'gli-lbl', `arg${i}`));
        const link = el('span', 'gli-res-link', resourceName(a));
        link.addEventListener('click', () => this._navigateToResource(a));
        r.appendChild(link);
        tbl.appendChild(r);
      } else if (a?.constructor?.name === 'WebGLUniformLocation' && a.sourceUniformName) {
        // Show uniform name
        const r = el('div', 'gli-row');
        r.appendChild(el('span', 'gli-lbl', `arg${i}`));
        r.appendChild(el('span', 'gli-val gli-name', `"${a.sourceUniformName}"`));
        tbl.appendChild(r);
      } else if (ArrayBuffer.isView(a)) {
        // Expand typed arrays inline (format matrices nicely)
        tbl.appendChild(this._renderTypedArrayRow(`arg${i}`, a));
      } else {
        tbl.appendChild(row(`arg${i}`, formatArg(a)));
      }
    }
    container.appendChild(tbl);

    // Stack trace
    if (call.stack) {
      container.appendChild(el('h4', null, 'Stack Trace'));
      const stackStr = typeof call.stack === 'string' ? call.stack : call.stack.join('\n');
      container.appendChild(this._buildStackView(stackStr));
    }
  }

  /**
   * Build a formatted stack-trace view with clickable source links and
   * inspector-internal frames collapsed by default.
   */
  _buildStackView(stackStr) {
    const pre = el('div', 'gli-stack');
    const lines = stackStr.split('\n').map((s) => s.trim()).filter(Boolean);

    // Drop the leading "Error" header that V8 includes.
    if (lines[0] === 'Error' || lines[0].startsWith('Error:')) lines.shift();

    // Regex matches either:
    //   at fnName (url:line:col)      — V8
    //   at url:line:col                — V8 anonymous
    //   fnName@url:line:col            — SpiderMonkey / WebKit
    //   url:line:col                   — bare
    const frameRE = /^(?:at\s+)?(?:(?<fn>[^()@]+?)\s*[@(])?(?<url>(?:https?|file|blob|webpack):\/\/[^\s)]+?|[^\s)]+?):(?<line>\d+):(?<col>\d+)\)?$/;

    const INTERNAL_RE = /\/src\/core\/(host|replay|shared|ui)\/|\/gli\.js|\/embed\.js|wrapFunction/;

    const userFrames = [];
    const internalFrames = [];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const m = raw.match(frameRE);
      const frame = m
        ? { fn: (m.groups.fn || '(anonymous)').trim(), url: m.groups.url, line: m.groups.line, col: m.groups.col, raw }
        : { raw, unparsed: true };
      if (frame.url && INTERNAL_RE.test(frame.url)) internalFrames.push(frame);
      else userFrames.push(frame);
    }

    const render = (frames, parent) => {
      frames.forEach((f, idx) => {
        const row = el('div', 'gli-stack-row');
        row.appendChild(el('span', 'gli-stack-idx', String(idx)));
        if (f.unparsed) {
          row.appendChild(el('span', 'gli-stack-raw', f.raw));
        } else {
          row.appendChild(el('span', 'gli-stack-fn', f.fn));
          const loc = el('a', 'gli-stack-loc');
          loc.href = f.url + ':' + f.line + ':' + f.col;
          loc.target = '_blank';
          loc.rel = 'noopener';
          loc.textContent = this._shortUrl(f.url) + ':' + f.line + ':' + f.col;
          loc.title = f.url + ':' + f.line + ':' + f.col + ' (opens in new tab)';
          row.appendChild(loc);
        }
        parent.appendChild(row);
      });
    };

    if (userFrames.length) {
      render(userFrames, pre);
    }

    if (internalFrames.length) {
      const toggle = el('div', 'gli-stack-toggle', `▸ ${internalFrames.length} internal frame${internalFrames.length === 1 ? '' : 's'}`);
      const internalBlock = el('div', 'gli-stack-internal');
      internalBlock.style.display = 'none';
      render(internalFrames, internalBlock);
      toggle.addEventListener('click', () => {
        const hidden = internalBlock.style.display === 'none';
        internalBlock.style.display = hidden ? '' : 'none';
        toggle.textContent = `${hidden ? '▾' : '▸'} ${internalFrames.length} internal frame${internalFrames.length === 1 ? '' : 's'}`;
      });
      pre.appendChild(toggle);
      pre.appendChild(internalBlock);
    }

    if (!userFrames.length && !internalFrames.length) {
      // Fall back to raw text if nothing parsed
      pre.textContent = stackStr;
    }

    return pre;
  }

  _shortUrl(url) {
    // Show just the filename + immediate parent dir for readability.
    try {
      const u = new URL(url);
      const parts = u.pathname.split('/').filter(Boolean);
      return parts.length <= 2 ? u.pathname : '…/' + parts.slice(-2).join('/');
    } catch {
      return url;
    }
  }

  /** Fire an isolate-draw event for HostUI to handle. */
  _isolateDrawCall(call) {
    if (this._onIsolateDraw) {
      this._onIsolateDraw(call);
      requestAnimationFrame(() => this._updatePreview());
    }
  }

  /** Register a callback for draw call isolation. */
  onIsolateDraw(fn) {
    this._onIsolateDraw = fn;
  }

  // ── CONSOLE TAB ────────────────────────────────────────────────────────

  _buildConsole(container) {
    const wrap = el('div', 'gli-console');

    // Toolbar with level filters + clear button
    const bar = el('div', 'gli-console-bar');
    this._consoleFilter = this._consoleFilter || new Set(['error', 'warn', 'info']);
    this._consoleSearch = this._consoleSearch || '';

    const mkFilter = (level, label, color) => {
      const active = this._consoleFilter.has(level);
      const btn = el('button', 'gli-tbtn gli-console-filter' + (active ? ' active' : ''));
      btn.dataset.level = level;
      btn.textContent = `${label} (${ConsoleBus.log.filter((e) => e.level === level).length})`;
      if (color) btn.style.borderLeft = `3px solid ${color}`;
      btn.addEventListener('click', () => {
        if (this._consoleFilter.has(level)) this._consoleFilter.delete(level);
        else this._consoleFilter.add(level);
        this._refreshActiveTab();
      });
      return btn;
    };
    bar.appendChild(mkFilter('error', 'Errors', '#f38ba8'));
    bar.appendChild(mkFilter('warn', 'Warnings', '#fab387'));
    bar.appendChild(mkFilter('info', 'Info', '#89b4fa'));

    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'gli-console-search';
    search.placeholder = 'Filter messages…';
    search.value = this._consoleSearch;
    search.addEventListener('input', () => {
      this._consoleSearch = search.value;
      this._refreshActiveTab();
    });
    bar.appendChild(search);

    const clearBtn = el('button', 'gli-tbtn', 'Clear');
    clearBtn.addEventListener('click', () => {
      ConsoleBus.clearLog();
      this._refreshActiveTab();
    });
    bar.appendChild(clearBtn);

    const countSpan = el('span', 'gli-console-count');
    bar.appendChild(countSpan);

    wrap.appendChild(bar);

    // Message list
    const listWrap = el('div', 'gli-console-list');

    const filter = this._consoleFilter;
    const search_q = this._consoleSearch.toLowerCase();
    const visible = ConsoleBus.log.filter((e) => {
      if (!filter.has(e.level)) return false;
      if (search_q && !e.message.toLowerCase().includes(search_q)) return false;
      return true;
    });

    countSpan.textContent = visible.length === ConsoleBus.log.length
      ? `${visible.length} messages`
      : `${visible.length} / ${ConsoleBus.log.length} messages`;

    if (visible.length === 0) {
      listWrap.appendChild(el('div', 'gli-empty', ConsoleBus.log.length
        ? 'No messages match the current filter.'
        : 'No messages yet. GL errors will appear here as they happen.'));
    } else {
      // Group identical consecutive entries (common with repeating errors)
      const groups = [];
      for (const e of visible) {
        const last = groups[groups.length - 1];
        if (last && last.entry.message === e.message && last.entry.level === e.level) {
          last.count++;
          last.lastTime = e.time;
        } else {
          groups.push({ entry: e, count: 1, lastTime: e.time });
        }
      }

      for (const g of groups) {
        const e = g.entry;
        const row = el('div', `gli-console-row gli-console-${e.level}`);
        row.appendChild(el('span', 'gli-console-time', (e.time / 1000).toFixed(2) + 's'));
        row.appendChild(el('span', 'gli-console-level', e.level.toUpperCase()));
        row.appendChild(el('span', 'gli-console-source', e.source));

        const msgCell = el('span', 'gli-console-msg');
        msgCell.appendChild(document.createTextNode(e.message));

        // Source-location link to user code (parsed from captured stack)
        if (e.userFrame) {
          const { fn, url, line, col } = e.userFrame;
          const link = document.createElement('a');
          link.className = 'gli-console-src';
          link.href = `${url}:${line}:${col}`;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = ` ← ${this._shortUrl(url)}:${line}:${col}`;
          link.title = `${fn} at ${url}:${line}:${col}\nClick to open source in a new tab`;
          msgCell.appendChild(link);
        }

        row.appendChild(msgCell);

        if (g.count > 1) {
          const cnt = el('span', 'gli-console-count-badge', `×${g.count}`);
          cnt.title = `This message repeated ${g.count} times`;
          row.appendChild(cnt);
        }
        listWrap.appendChild(row);
      }
    }

    wrap.appendChild(listWrap);
    container.appendChild(wrap);

    // Auto-scroll to bottom
    requestAnimationFrame(() => { listWrap.scrollTop = listWrap.scrollHeight; });

    // Live-refresh on new messages (only if still on Console tab)
    if (!this._consoleListenerInstalled) {
      ConsoleBus.messageLogged.addListener(this, () => {
        if (this._activeTab === 'Console') {
          // Throttle to once per animation frame
          if (!this._consolePending) {
            this._consolePending = true;
            requestAnimationFrame(() => {
              this._consolePending = false;
              if (this._activeTab === 'Console') this._refreshActiveTab();
            });
          }
        }
      });
      this._consoleListenerInstalled = true;
    }
  }

  // ── TIMELINE TAB ───────────────────────────────────────────────────────

  _buildTimeline(container) {
    if (!this.currentFrame) {
      container.appendChild(el('div', 'gli-empty', 'No frame captured.'));
      return;
    }

    const wrap = el('div', 'gli-timeline');
    const calls = this.currentFrame.calls;

    // ── Categorize each call ────────────────────────────────────────────
    // Category determines color and is used in the breakdown pie.
    const CATEGORIES = {
      draw:     { color: '#f9e2af', label: 'Draw / Clear' },
      redundant:{ color: '#f38ba8', label: 'Redundant' },
      uniform:  { color: '#b4befe', label: 'Uniforms' },
      state:    { color: '#74c7ec', label: 'State changes' },
      binding:  { color: '#a6e3a1', label: 'Resource binds' },
      upload:   { color: '#fab387', label: 'Data upload' },
      texture:  { color: '#cba6f7', label: 'Texture ops' },
      query:    { color: '#9399b2', label: 'Queries / info' },
      other:    { color: '#89b4fa', label: 'Other' },
    };

    function categorize(c) {
      if (c.isRedundant) return 'redundant';
      if (DRAW_CALL_NAMES.has(c.name)) return 'draw';
      if (c.name.startsWith('uniform')) return 'uniform';
      if (c.name.startsWith('bind')) return 'binding';
      if (/^(enable|disable|depthFunc|depthMask|blend|cullFace|frontFace|polygon|scissor|stencil|viewport|colorMask|lineWidth|clearColor|clearDepth|clearStencil|pixelStore|activeTexture|useProgram)/.test(c.name)) return 'state';
      if (/^(bufferData|bufferSubData|texImage|texSubImage|compressedTex|texStorage|renderbufferStorage|readPixels)/.test(c.name)) return 'upload';
      if (/^(texParameteri|texParameterf|generateMipmap|samplerParameteri|samplerParameterf)/.test(c.name)) return 'texture';
      if (c.name.startsWith('get') || c.name.startsWith('is') || c.name === 'checkFramebufferStatus') return 'query';
      return 'other';
    }

    const byCategory = new Map();
    const byFn = new Map();
    let totalDur = 0;
    let redundantCount = 0;
    let drawCount = 0;
    for (const c of calls) {
      const cat = categorize(c);
      if (!byCategory.has(cat)) byCategory.set(cat, { count: 0, dur: 0 });
      byCategory.get(cat).count++;
      byCategory.get(cat).dur += c.duration;
      if (!byFn.has(c.name)) byFn.set(c.name, { count: 0, dur: 0, redundant: 0 });
      byFn.get(c.name).count++;
      byFn.get(c.name).dur += c.duration;
      if (c.isRedundant) byFn.get(c.name).redundant++;
      totalDur += c.duration;
      if (c.isRedundant) redundantCount++;
      if (DRAW_CALL_NAMES.has(c.name)) drawCount++;
    }

    // ── Summary stats ───────────────────────────────────────────────────
    const stats = el('div', 'gli-tl-stats');
    const mkStat = (label, value, sub) => {
      const card = el('div', 'gli-tl-stat');
      card.appendChild(el('div', 'gli-tl-stat-v', String(value)));
      card.appendChild(el('div', 'gli-tl-stat-l', label));
      if (sub) card.appendChild(el('div', 'gli-tl-stat-s', sub));
      return card;
    };
    stats.appendChild(mkStat('Total calls', calls.length));
    stats.appendChild(mkStat('Draw calls', drawCount));
    stats.appendChild(mkStat('Redundant', `${redundantCount}`, calls.length ? `${((redundantCount / calls.length) * 100).toFixed(1)}%` : ''));
    stats.appendChild(mkStat('CPU time', totalDur.toFixed(2) + 'ms'));
    stats.appendChild(mkStat('Avg / call', (calls.length ? totalDur / calls.length : 0).toFixed(3) + 'ms'));
    wrap.appendChild(stats);

    // ── Legend ──────────────────────────────────────────────────────────
    const legend = el('div', 'gli-tl-legend');
    legend.appendChild(el('div', 'gli-tl-legend-title', 'Call categories'));
    for (const [key, info] of Object.entries(CATEGORIES)) {
      const entry = byCategory.get(key);
      if (!entry || !entry.count) continue;
      const row = el('div', 'gli-tl-legend-row');
      const swatch = el('span', 'gli-tl-swatch');
      swatch.style.background = info.color;
      row.appendChild(swatch);
      row.appendChild(el('span', 'gli-tl-legend-label', info.label));
      const pct = (entry.count / calls.length * 100).toFixed(1);
      row.appendChild(el('span', 'gli-tl-legend-count', `${entry.count}`));
      row.appendChild(el('span', 'gli-tl-legend-pct', `${pct}%`));
      row.appendChild(el('span', 'gli-tl-legend-dur', `${entry.dur.toFixed(2)}ms`));
      legend.appendChild(row);
    }
    wrap.appendChild(legend);

    // ── Stacked category bar ────────────────────────────────────────────
    const breakdownLabel = el('div', 'gli-chart-label', 'Category breakdown (proportional to call count)');
    wrap.appendChild(breakdownLabel);
    const breakdown = el('div', 'gli-tl-breakdown');
    for (const [key, info] of Object.entries(CATEGORIES)) {
      const entry = byCategory.get(key);
      if (!entry || !entry.count) continue;
      const seg = el('div', 'gli-tl-bd-seg');
      seg.style.flex = String(entry.count);
      seg.style.background = info.color;
      seg.title = `${info.label}: ${entry.count} calls (${(entry.count / calls.length * 100).toFixed(1)}%, ${entry.dur.toFixed(2)}ms)`;
      breakdown.appendChild(seg);
    }
    wrap.appendChild(breakdown);

    // ── Per-call duration chart ─────────────────────────────────────────
    const chartLabel = el('div', 'gli-chart-label', 'Per-call duration (ms) — click a bar to jump to the call');
    wrap.appendChild(chartLabel);

    const chart = el('div', 'gli-chart');
    const maxDur = Math.max(...calls.map((c) => c.duration), 0.001);

    for (const call of calls) {
      const bar = el('div', 'gli-bar');
      const cat = categorize(call);
      bar.style.background = CATEGORIES[cat].color;
      const pct = Math.max((call.duration / maxDur) * 100, 1);
      bar.style.height = `${pct}%`;
      bar.title = `#${call.ordinal} ${call.name} — ${call.duration.toFixed(3)}ms (${CATEGORIES[cat].label})`;
      bar.addEventListener('click', () => {
        this.selectTab('Trace');
        this._selectCallByOrdinal(call.ordinal);
      });
      chart.appendChild(bar);
    }
    wrap.appendChild(chart);

    // ── Top called functions ────────────────────────────────────────────
    const topHdr = el('div', 'gli-chart-label', 'Top functions by call count');
    wrap.appendChild(topHdr);

    const top = Array.from(byFn.entries()).sort((a, b) => b[1].count - a[1].count).slice(0, 15);
    const maxCount = top[0]?.[1].count || 1;
    const topTbl = el('table', 'gli-tl-fn-tbl');
    const hdr = document.createElement('tr');
    for (const h of ['Function', 'Calls', 'Redundant', 'Total ms', 'Distribution'])
      hdr.appendChild(el('th', null, h));
    topTbl.appendChild(hdr);

    for (const [name, info] of top) {
      const tr = document.createElement('tr');
      tr.appendChild(el('td', 'gli-name', name));
      tr.appendChild(el('td', 'gli-tl-num', String(info.count)));
      tr.appendChild(el('td', 'gli-tl-num', info.redundant ? `${info.redundant}` : ''));
      tr.appendChild(el('td', 'gli-tl-num', info.dur.toFixed(3)));
      const barCell = document.createElement('td');
      barCell.className = 'gli-tl-fn-bar-cell';
      const inner = el('div', 'gli-tl-fn-bar');
      inner.style.width = `${(info.count / maxCount) * 100}%`;
      barCell.appendChild(inner);
      tr.appendChild(barCell);
      topTbl.appendChild(tr);
    }
    wrap.appendChild(topTbl);

    container.appendChild(wrap);
  }

  // ── STATE TAB ──────────────────────────────────────────────────────────

  _buildState(container) {
    if (!this.currentFrame?.initialState) {
      container.appendChild(el('div', 'gli-empty', 'No frame captured.'));
      return;
    }

    const wrap = el('div', 'gli-state');

    // View selector: Init / Current / End
    const selectorBar = el('div', 'gli-state-selector');
    selectorBar.appendChild(el('span', 'gli-state-sel-label', 'View:'));
    const select = document.createElement('select');
    select.className = 'gli-sel';
    for (const [value, label] of [['init', 'Initial (frame start)'], ['current', 'Current (at selected call)'], ['end', 'End (frame end)']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      select.appendChild(opt);
    }
    this._stateView = this._stateView || 'init';
    select.value = this._stateView;
    select.addEventListener('change', () => {
      this._stateView = select.value;
      this._refreshActiveTab();
    });
    selectorBar.appendChild(select);

    // Status line for current view
    const status = el('span', 'gli-state-status');
    if (this._stateView === 'current') {
      status.textContent = this.selectedCall
        ? `at call #${this.selectedCall.ordinal}: ${this.selectedCall.name}`
        : '(click a call in the Trace tab first)';
    } else if (this._stateView === 'end') {
      status.textContent = this.currentFrame.endState
        ? '(after all calls in this frame)'
        : '(end state not captured)';
    } else {
      status.textContent = '(before any calls in this frame)';
    }
    selectorBar.appendChild(status);
    wrap.appendChild(selectorBar);

    // Pick the snapshot to display
    let state;
    if (this._stateView === 'end') {
      state = this.currentFrame.endState || this.currentFrame.initialState;
    } else if (this._stateView === 'current') {
      state = this._captureCurrentState() || this.currentFrame.initialState;
    } else {
      state = this.currentFrame.initialState;
    }
    const params = state.parameters || {};

    // Compute diff baseline (initial state) for change highlighting
    const initParamsByName = {};
    for (const [key, value] of Object.entries(this.currentFrame.initialState.parameters || {})) {
      initParamsByName[enumToString(parseInt(key))] = value;
    }

    // Resolve param keys to names
    const paramsByName = {};
    for (const [key, value] of Object.entries(params)) {
      const name = enumToString(parseInt(key));
      paramsByName[name] = value;
    }

    const showDiff = this._stateView !== 'init';

    // Grouped sections
    for (const group of STATE_GROUPS) {
      const section = el('div', 'gli-state-group');
      section.appendChild(el('h3', 'gli-group-title', group.name));

      const tbl = el('table', 'gli-state-tbl');
      for (const pName of group.params) {
        if (paramsByName[pName] !== undefined) {
          const tr = document.createElement('tr');
          // Highlight if value differs from init
          if (showDiff && this._stateDiffers(paramsByName[pName], initParamsByName[pName])) {
            tr.classList.add('gli-state-changed');
          }
          tr.appendChild(el('td', 'gli-state-key', pName));
          const valTd = el('td', 'gli-state-val');
          valTd.appendChild(this._renderStateValue(paramsByName[pName], pName));
          // Show init→current transition when diffing
          if (showDiff && this._stateDiffers(paramsByName[pName], initParamsByName[pName])) {
            const orig = el('span', 'gli-state-was');
            orig.textContent = ' (was ' + formatStateValue(initParamsByName[pName], pName) + ')';
            valTd.appendChild(orig);
          }
          tr.appendChild(valTd);
          tbl.appendChild(tr);
          delete paramsByName[pName]; // Remove to track ungrouped
        }
      }
      if (tbl.children.length > 0) {
        section.appendChild(tbl);
        wrap.appendChild(section);
      }
    }

    // Remaining ungrouped params
    const remaining = Object.entries(paramsByName);
    if (remaining.length > 0) {
      const section = el('div', 'gli-state-group');
      section.appendChild(el('h3', 'gli-group-title', 'Other'));
      const tbl = el('table', 'gli-state-tbl');
      for (const [name, value] of remaining) {
        const tr = document.createElement('tr');
        tr.appendChild(el('td', 'gli-state-key', name));
        const valTd = el('td', 'gli-state-val');
        valTd.appendChild(this._renderStateValue(value, name));
        tr.appendChild(valTd);
        tbl.appendChild(tr);
      }
      section.appendChild(tbl);
      wrap.appendChild(section);
    }

    // Vertex attribs
    if (state.attribs?.length) {
      const section = el('div', 'gli-state-group');
      section.appendChild(el('h3', 'gli-group-title', 'Vertex Attributes'));
      const tbl = el('table', 'gli-state-tbl');
      const hdr = document.createElement('tr');
      for (const h of ['#', 'Enabled', 'Size', 'Type', 'Stride', 'Normalized', 'Divisor']) {
        hdr.appendChild(el('th', null, h));
      }
      tbl.appendChild(hdr);
      for (let i = 0; i < state.attribs.length; i++) {
        const a = state.attribs[i];
        const tr = document.createElement('tr');
        if (!a.enabled) tr.classList.add('gli-dim');
        tr.appendChild(el('td', null, String(i)));
        tr.appendChild(el('td', null, a.enabled ? 'Yes' : 'No'));
        tr.appendChild(el('td', null, String(a.size)));
        tr.appendChild(el('td', null, enumToString(a.type)));
        tr.appendChild(el('td', null, String(a.stride)));
        tr.appendChild(el('td', null, a.normalized ? 'Yes' : 'No'));
        tr.appendChild(el('td', null, String(a.divisor || 0)));
        tbl.appendChild(tr);
      }
      section.appendChild(tbl);
      wrap.appendChild(section);
    }

    // Texture bindings
    if (state.textureBindings?.length) {
      const section = el('div', 'gli-state-group');
      section.appendChild(el('h3', 'gli-group-title', 'Texture Units'));
      const tbl = el('table', 'gli-state-tbl');
      const hdr = document.createElement('tr');
      for (const h of ['Unit', 'TEXTURE_2D', 'CUBE_MAP']) hdr.appendChild(el('th', null, h));
      tbl.appendChild(hdr);
      for (const b of state.textureBindings) {
        if (!b.texture2D && !b.textureCubeMap) continue;
        const tr = document.createElement('tr');
        tr.appendChild(el('td', null, enumToString(b.unit)));
        const td2d = document.createElement('td');
        td2d.appendChild(b.texture2D ? this._renderStateValue(b.texture2D) : document.createTextNode('-'));
        tr.appendChild(td2d);
        const tdCube = document.createElement('td');
        tdCube.appendChild(b.textureCubeMap ? this._renderStateValue(b.textureCubeMap) : document.createTextNode('-'));
        tr.appendChild(tdCube);
        tbl.appendChild(tr);
      }
      section.appendChild(tbl);
      wrap.appendChild(section);
    }

    container.appendChild(wrap);
  }

  /**
   * Capture a StateSnapshot at the currently-selected trace call by
   * reading the Controller's replay GL (which has been stepped to that
   * call via callSelected → stepUntil).
   */
  _captureCurrentState() {
    if (!this.selectedCall) return null;
    const gl = this._replayGL;
    if (!gl) return null;
    try {
      // Lazy import StateSnapshot — avoids pulling it into the UI bundle path
      // if State tab is never opened.
      if (!this._StateSnapshotCtor) {
        // Access via global; StateSnapshot is already loaded by CaptureContext
        // Fallback: return null if not available
        const mod = window.__gli_StateSnapshot;
        if (mod) this._StateSnapshotCtor = mod;
      }
      if (!this._StateSnapshotCtor) {
        // Use dynamic import
        import('../host/StateSnapshot.js').then((m) => {
          this._StateSnapshotCtor = m.StateSnapshot;
          this._refreshActiveTab();
        });
        return null;
      }
      return new this._StateSnapshotCtor(gl);
    } catch {
      return null;
    }
  }

  /** Loose equality for state values (handles arrays and resources). */
  _stateDiffers(a, b) {
    if (a === b) return false;
    if (a == null || b == null) return a !== b;
    if ((Array.isArray(a) || ArrayBuffer.isView(a)) && (Array.isArray(b) || ArrayBuffer.isView(b))) {
      if (a.length !== b.length) return true;
      for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return true;
      return false;
    }
    // Resource objects: compare by trackedObject identity
    if (a?.trackedObject || b?.trackedObject) {
      return (a?.trackedObject || a) !== (b?.trackedObject || b);
    }
    return a !== b;
  }

  /**
   * Render a state value as a DOM node. Resource values become clickable
   * links that navigate to the corresponding resource tab.
   */
  _renderStateValue(value, paramName) {
    // Resource object → clickable link
    if (value && (value.trackedObject || value.getName) && (value.trackedObject?.type || value.type)) {
      const tracked = value.trackedObject || value;
      const link = el('span', 'gli-res-link', tracked.getName?.() || value.getName?.());
      link.addEventListener('click', () => this._navigateToResource(tracked));
      return link;
    }
    // Everything else: plain text via existing formatter
    return document.createTextNode(formatStateValue(value, paramName));
  }

  // ── TEXTURES TAB ───────────────────────────────────────────────────────

  _buildTextures(container) {
    this._buildResourceTab(container, 'Texture', (detail, resource, version) => {
      const p = version.parameters || {};

      // Large preview with a download button + copy-to-clipboard button
      const preview = this._renderTexturePreview(resource);
      if (preview) {
        const previewWrap = el('div', 'gli-tex-preview-wrap');
        previewWrap.appendChild(preview);

        // Toolbar below the preview
        const previewBar = el('div', 'gli-tex-preview-bar');
        const name = resource.getName().replace(/[[\]\s]/g, '').toLowerCase() || 'texture';
        const w = p.width || preview.width;
        const h = p.height || preview.height;

        // Download PNG button
        const dlBtn = el('button', 'gli-tbtn', '⬇ Download PNG');
        dlBtn.title = 'Download this texture as a PNG file';
        dlBtn.addEventListener('click', () => {
          try {
            const a = document.createElement('a');
            a.href = preview.toDataURL('image/png');
            a.download = `${name}_${w}x${h}.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
          } catch (e) {
            alert('Download failed: ' + e.message);
          }
        });
        previewBar.appendChild(dlBtn);

        // Zoom button — shows full-size in an in-app modal (no popup needed,
        // works even in sandboxed previews)
        const zoomBtn = el('button', 'gli-tbtn', '🔍 Zoom');
        zoomBtn.title = 'Show full-size in a modal overlay';
        zoomBtn.addEventListener('click', () => {
          this._showImageModal(preview, `${resource.getName()} — ${w} × ${h}`);
        });
        previewBar.appendChild(zoomBtn);

        // Copy PNG dataURL to clipboard
        const copyBtn = el('button', 'gli-tbtn', '⧉ Copy dataURL');
        copyBtn.title = 'Copy the PNG data URL to the clipboard';
        copyBtn.addEventListener('click', async () => {
          try {
            const url = preview.toDataURL('image/png');
            await navigator.clipboard.writeText(url);
            copyBtn.textContent = '✓ Copied';
            setTimeout(() => { copyBtn.textContent = '⧉ Copy dataURL'; }, 1200);
          } catch (e) {
            alert('Copy failed: ' + e.message);
          }
        });
        previewBar.appendChild(copyBtn);

        // Dimensions label
        previewBar.appendChild(el('span', 'gli-tex-dims', `${w} × ${h}`));

        previewWrap.appendChild(previewBar);
        detail.appendChild(previewWrap);
      }

      // Image source URL(s) — extract from any texImage2D/texSubImage2D call
      // whose source was an HTMLImageElement / HTMLVideoElement / etc.
      const sourceLinks = this._extractTextureSourceURLs(version);
      if (sourceLinks.length) {
        detail.appendChild(el('h3', null, 'Source'));
        const sourceWrap = el('div', 'gli-tex-sources');
        for (const { url, kind, width, height } of sourceLinks) {
          const r = el('div', 'gli-row');
          r.appendChild(el('span', 'gli-lbl', kind));
          const a = document.createElement('a');
          a.className = 'gli-res-link';
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener';
          // Short display for long dataURLs
          const display = url.length > 80 ? url.slice(0, 77) + '…' : url;
          a.textContent = display;
          a.title = url.startsWith('data:') ? 'Click to open data URL in new tab' : url;
          r.appendChild(a);
          if (width && height) {
            r.appendChild(el('span', 'gli-tex-dims', ` ${width}×${height}`));
          }
          // Also add a download button for each source
          const dl = el('button', 'gli-tbtn gli-inline-btn', '⬇');
          dl.title = `Download ${kind.toLowerCase()}`;
          dl.addEventListener('click', (e) => {
            e.preventDefault();
            const a2 = document.createElement('a');
            a2.href = url;
            a2.download = `${kind.toLowerCase()}${width && height ? `_${width}x${height}` : ''}`;
            document.body.appendChild(a2);
            a2.click();
            a2.remove();
          });
          r.appendChild(dl);
          sourceWrap.appendChild(r);
        }
        detail.appendChild(sourceWrap);
      }

      // Parameters
      detail.appendChild(el('h3', null, 'Parameters'));
      const props = el('div', 'gli-props');
      if (p.width && p.height) props.appendChild(row('Size', `${p.width} x ${p.height}`));
      if (p.internalFormat != null) props.appendChild(row('Internal Format', enumToString(p.internalFormat)));
      if (p.format != null) props.appendChild(row('Format', enumToString(p.format)));
      if (p.type != null) props.appendChild(row('Type', enumToString(p.type)));
      if (p.target != null) props.appendChild(row('Target', enumToString(p.target)));
      if (p.minFilter != null) props.appendChild(row('MIN_FILTER', enumToString(p.minFilter)));
      if (p.magFilter != null) props.appendChild(row('MAG_FILTER', enumToString(p.magFilter)));
      if (p.wrapS != null) props.appendChild(row('WRAP_S', enumToString(p.wrapS)));
      if (p.wrapT != null) props.appendChild(row('WRAP_T', enumToString(p.wrapT)));
      detail.appendChild(props);

      // History
      if (version.calls?.length) {
        detail.appendChild(el('h3', null, 'History'));
        const hist = el('div', 'gli-history');
        for (const c of version.calls) {
          const line = el('div', 'gli-hist-call', `${c.name}(${formatArgs(c.args)})`);
          hist.appendChild(line);
        }
        detail.appendChild(hist);
      }

      // Usage in frame
      this._buildUsageSection(detail, resource);
    });
  }

  /**
   * Show an image (canvas or HTMLImage) in a full-viewport modal overlay
   * inside the inspector. No popup permissions needed, works in any env.
   */
  _showImageModal(canvasOrImage, title) {
    const modal = el('div', 'gli-modal');
    const backdrop = el('div', 'gli-modal-backdrop');
    const content = el('div', 'gli-modal-content');

    const header = el('div', 'gli-modal-header');
    header.appendChild(el('span', 'gli-modal-title', title || 'Preview'));
    const closeBtn = el('button', 'gli-modal-close', '✕');
    closeBtn.title = 'Close (Esc)';
    header.appendChild(closeBtn);
    content.appendChild(header);

    const body = el('div', 'gli-modal-body');
    // Clone the canvas so the original stays in the detail pane
    if (canvasOrImage instanceof HTMLCanvasElement) {
      const clone = document.createElement('canvas');
      clone.width = canvasOrImage.width;
      clone.height = canvasOrImage.height;
      clone.getContext('2d').drawImage(canvasOrImage, 0, 0);
      clone.className = 'gli-modal-img';
      body.appendChild(clone);
    } else if (canvasOrImage instanceof HTMLImageElement) {
      const img = new Image();
      img.src = canvasOrImage.src;
      img.className = 'gli-modal-img';
      body.appendChild(img);
    }
    content.appendChild(body);

    modal.appendChild(backdrop);
    modal.appendChild(content);
    this.container.appendChild(modal);

    const close = () => {
      modal.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    backdrop.addEventListener('click', close);
    closeBtn.addEventListener('click', close);
    document.addEventListener('keydown', onKey);
  }

  /**
   * Walk the captured frame to reconstruct the vertex-attribute layout
   * pointing at this buffer at the last draw call — { attribs, drawOrdinal }.
   * Returns { attribs: [], drawOrdinal: null } if the buffer isn't used.
   */
  _computeBufferStructure(bufferResource) {
    const result = { attribs: [], drawOrdinal: null };
    if (!this.currentFrame) return result;

    // Track current ARRAY_BUFFER_BINDING (tracked resource or null) and
    // per-attribute-index state. Apply state changes call-by-call; whenever
    // a draw call happens, snapshot the attribs pointing at bufferResource.
    let currentArrayBuffer = this.currentFrame.initialState?.parameters?.[0x8894] || null;
    // Resolve the TrackedBuffer behind the initial binding
    currentArrayBuffer = currentArrayBuffer?.trackedObject || currentArrayBuffer;

    const attribMap = new Map(); // index → { index, buffer, size, type, normalized, stride, offset, enabled }
    // Seed from initial state if available
    const initialAttribs = this.currentFrame.initialState?.attribs;
    if (initialAttribs) {
      for (let i = 0; i < initialAttribs.length; i++) {
        const a = initialAttribs[i];
        attribMap.set(i, {
          index: i,
          buffer: a.buffer?.trackedObject || a.buffer || null,
          size: a.size || 4,
          type: a.type || 0x1406 /* FLOAT */,
          normalized: !!a.normalized,
          stride: a.stride || 0,
          offset: a.offset || 0,
          enabled: !!a.enabled,
        });
      }
    }

    for (const call of this.currentFrame.calls) {
      // Track array-buffer binding
      if (call.name === 'bindBuffer') {
        const target = call.args[0];
        if (target === 0x8892 /* ARRAY_BUFFER */) {
          const buf = call.args[1];
          currentArrayBuffer = buf?.trackedObject || buf || null;
        }
      }
      // Track vertexAttribPointer: binds attrib[index] to currentArrayBuffer
      if (call.name === 'vertexAttribPointer') {
        const index = call.args[0];
        attribMap.set(index, {
          index,
          buffer: currentArrayBuffer,
          size: call.args[1],
          type: call.args[2],
          normalized: call.args[3],
          stride: call.args[4],
          offset: call.args[5],
          enabled: attribMap.get(index)?.enabled ?? false,
        });
      }
      if (call.name === 'enableVertexAttribArray') {
        const index = call.args[0];
        const cur = attribMap.get(index) || { index, enabled: false };
        cur.enabled = true;
        attribMap.set(index, cur);
      }
      if (call.name === 'disableVertexAttribArray') {
        const index = call.args[0];
        const cur = attribMap.get(index);
        if (cur) cur.enabled = false;
      }
      // On a draw call, snapshot enabled attribs that point at this buffer
      if (DRAW_CALL_NAMES.has(call.name) && call.name !== 'clear') {
        const snap = [];
        for (const a of attribMap.values()) {
          if (!a.enabled) continue;
          if (!a.buffer) continue;
          // Compare identity: TrackedBuffer equality or raw handle
          const aBuf = a.buffer?.trackedObject || a.buffer;
          if (aBuf === bufferResource) {
            snap.push(a);
          }
        }
        if (snap.length > 0) {
          result.attribs = snap.map((a) => ({ ...a }));
          result.drawOrdinal = call.ordinal;
        }
      }
    }
    return result;
  }

  /**
   * Scan a texture's recorded calls for HTMLImageElement / HTMLVideoElement
   * / HTMLCanvasElement / ImageBitmap sources and return usable source URLs.
   */
  _extractTextureSourceURLs(version) {
    const out = [];
    const seen = new Set();
    const calls = version.calls || [];
    for (const c of calls) {
      // texImage2D: source is the LAST arg (either 6-arg or 9-arg signature)
      // texSubImage2D: source is the last arg too
      // WebGL2 texImage3D: source can be at different positions, scan all args
      for (const arg of c.args) {
        if (!arg || typeof arg !== 'object') continue;
        let url = null;
        let kind = null;
        let width = null, height = null;
        if (arg instanceof HTMLImageElement) {
          url = arg.currentSrc || arg.src;
          kind = 'Image';
          width = arg.naturalWidth || arg.width;
          height = arg.naturalHeight || arg.height;
        } else if (arg instanceof HTMLVideoElement) {
          url = arg.currentSrc || arg.src;
          kind = 'Video';
          width = arg.videoWidth;
          height = arg.videoHeight;
        } else if (arg instanceof HTMLCanvasElement) {
          try {
            url = arg.toDataURL('image/png');
            kind = 'Canvas';
            width = arg.width;
            height = arg.height;
          } catch { /* tainted — skip */ }
        } else if (typeof ImageBitmap !== 'undefined' && arg instanceof ImageBitmap) {
          // ImageBitmap has no URL — show a dataURL preview via a scratch canvas
          try {
            const cv = document.createElement('canvas');
            cv.width = arg.width;
            cv.height = arg.height;
            cv.getContext('2d').drawImage(arg, 0, 0);
            url = cv.toDataURL('image/png');
            kind = 'ImageBitmap';
            width = arg.width;
            height = arg.height;
          } catch { /* ignore */ }
        }
        if (url && !seen.has(url)) {
          seen.add(url);
          out.push({ url, kind, width, height });
        }
      }
    }
    return out;
  }

  /**
   * Build a preview canvas from a texture's stored texImage2D call data,
   * for cases without a live GL context (imported frames, initial
   * rendering before context is ready, etc.)
   */
  _renderTexturePreviewFromData(resource) {
    try {
      const p = resource.currentVersion?.parameters || {};
      const w = p.width || 0;
      const h = p.height || 0;
      if (w <= 0 || h <= 0) return null;

      // Find the texImage2D call with pixel data (most recent wins)
      const calls = resource.currentVersion?.calls || [];
      let pixelData = null;
      let srcW = w, srcH = h;
      for (let i = calls.length - 1; i >= 0; i--) {
        const c = calls[i];
        if (c.name === 'texImage2D') {
          // 9-arg: (target, level, intFmt, width, height, border, fmt, type, data)
          if (c.args.length >= 9 && ArrayBuffer.isView(c.args[8])) {
            pixelData = c.args[8];
            srcW = c.args[3];
            srcH = c.args[4];
            break;
          }
          // 6-arg: (target, level, intFmt, fmt, type, source) — source may be
          // an HTMLImageElement already rehydrated to an Image
          if (c.args.length >= 6) {
            const src = c.args[5];
            if (src instanceof HTMLImageElement || src instanceof HTMLCanvasElement) {
              const canvas = document.createElement('canvas');
              canvas.width = Math.min(w, 512);
              canvas.height = Math.min(h, 512);
              canvas.className = 'gli-tex-canvas';
              const ctx = canvas.getContext('2d');
              const render = () => {
                try {
                  ctx.clearRect(0, 0, canvas.width, canvas.height);
                  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
                } catch { /* may be tainted */ }
              };
              if (src instanceof HTMLImageElement && !src.complete) {
                src.addEventListener('load', render, { once: true });
              } else {
                render();
              }
              return canvas;
            }
          }
        }
      }

      if (!pixelData) return null;

      // Build an ImageData from the raw pixel bytes (assumes RGBA byte)
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(srcW, 512);
      canvas.height = Math.min(srcH, 512);
      canvas.className = 'gli-tex-canvas';
      const ctx = canvas.getContext('2d');

      // If dimensions match exactly, use putImageData fast path
      const bytes = new Uint8Array(pixelData.buffer || pixelData, pixelData.byteOffset || 0, pixelData.byteLength || pixelData.length);
      if (srcW === canvas.width && srcH === canvas.height && bytes.length >= srcW * srcH * 4) {
        const img = ctx.createImageData(srcW, srcH);
        img.data.set(bytes.subarray(0, srcW * srcH * 4));
        ctx.putImageData(img, 0, 0);
      } else {
        // Use a scratch canvas to draw the full-size image then scale
        const src = document.createElement('canvas');
        src.width = srcW;
        src.height = srcH;
        const sctx = src.getContext('2d');
        const img = sctx.createImageData(srcW, srcH);
        img.data.set(bytes.subarray(0, srcW * srcH * 4));
        sctx.putImageData(img, 0, 0);
        ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
      }
      return canvas;
    } catch (e) {
      console.warn('[gli] imported texture preview failed:', e);
      return null;
    }
  }

  _renderTexturePreview(resource) {
    // Imported textures don't have a live GL handle — rebuild the preview
    // from the stored texImage2D / texSubImage2D pixel data instead.
    if (resource.imported || !this._context) {
      return this._renderTexturePreviewFromData(resource);
    }
    const rawgl = this._context.rawgl;
    const texTarget = resource.target;
    if (!texTarget) return this._renderTexturePreviewFromData(resource);

    try {
      const p = resource.currentVersion?.parameters || {};
      const w = p.width || 64;
      const h = p.height || 64;
      if (w <= 0 || h <= 0) return null;

      // Create a small canvas and draw the texture onto it
      const canvas = document.createElement('canvas');
      canvas.width = Math.min(w, 512);
      canvas.height = Math.min(h, 512);
      canvas.className = 'gli-tex-canvas';

      const tmpCanvas = document.createElement('canvas');
      tmpCanvas.width = canvas.width;
      tmpCanvas.height = canvas.height;
      const gl = tmpCanvas.getContext('webgl2') || tmpCanvas.getContext('webgl');
      if (!gl) return null;

      // Create blit shader
      const vs = gl.createShader(gl.VERTEX_SHADER);
      gl.shaderSource(vs, 'attribute vec2 p;varying vec2 v;void main(){v=p*.5+.5;gl_Position=vec4(p,0,1);}');
      gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(fs, 'precision mediump float;varying vec2 v;uniform sampler2D t;void main(){gl_FragColor=texture2D(t,v);}');
      gl.compileShader(fs);
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.useProgram(prog);

      // Read pixels from the original texture via rawgl
      const pixels = new Uint8Array(canvas.width * canvas.height * 4);
      const tmpFBO = rawgl.createFramebuffer();
      rawgl.bindFramebuffer(rawgl.FRAMEBUFFER, tmpFBO);
      rawgl.framebufferTexture2D(rawgl.FRAMEBUFFER, rawgl.COLOR_ATTACHMENT0, rawgl.TEXTURE_2D, texTarget, 0);
      const status = rawgl.checkFramebufferStatus(rawgl.FRAMEBUFFER);
      if (status === rawgl.FRAMEBUFFER_COMPLETE) {
        rawgl.readPixels(0, 0, canvas.width, canvas.height, rawgl.RGBA, rawgl.UNSIGNED_BYTE, pixels);
      }
      rawgl.bindFramebuffer(rawgl.FRAMEBUFFER, null);
      rawgl.deleteFramebuffer(tmpFBO);

      if (status !== rawgl.FRAMEBUFFER_COMPLETE) return null;

      // Upload those pixels to the preview texture
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      // Draw
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      // Flip Y since readPixels gives bottom-up
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      // Copy to visible canvas
      const ctx2d = canvas.getContext('2d');
      ctx2d.translate(0, canvas.height);
      ctx2d.scale(1, -1);
      ctx2d.drawImage(tmpCanvas, 0, 0);

      // Cleanup
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      const glExt = gl.getExtension('WEBGL_lose_context');
      if (glExt) glExt.loseContext();

      return canvas;
    } catch (e) {
      console.warn('[gli] Texture preview failed:', e);
      return null;
    }
  }

  // ── BUFFERS TAB ────────────────────────────────────────────────────────

  _buildBuffers(container) {
    this._buildResourceTab(container, 'Buffer', (detail, resource, version) => {
      const p = version.parameters || {};

      detail.appendChild(el('h3', null, 'Parameters'));
      const props = el('div', 'gli-props');
      props.appendChild(row('Target', p.target ? enumToString(p.target) : 'unknown'));
      props.appendChild(row('Usage', p.usage ? enumToString(p.usage) : 'unknown'));
      props.appendChild(row('Size', formatBytes(p.byteLength || 0)));
      detail.appendChild(props);

      // Vertex-attribute structure from the last draw that sourced this buffer
      const structure = this._computeBufferStructure(resource);
      if (structure.attribs.length > 0) {
        detail.appendChild(el('h3', null, `Structure (from last draw — #${structure.drawOrdinal})`));
        const tbl = el('table', 'gli-attr-tbl gli-struct-tbl');
        const hdr = document.createElement('tr');
        for (const h of ['#', 'offset', 'size', 'type', 'stride', 'normalized'])
          hdr.appendChild(el('th', null, h));
        tbl.appendChild(hdr);
        const sorted = structure.attribs.slice().sort((a, b) => a.offset - b.offset);
        for (const a of sorted) {
          const tr = document.createElement('tr');
          tr.appendChild(el('td', null, String(a.index)));
          tr.appendChild(el('td', null, String(a.offset)));
          tr.appendChild(el('td', null, String(a.size)));
          tr.appendChild(el('td', null, enumToString(a.type)));
          tr.appendChild(el('td', null, String(a.stride)));
          tr.appendChild(el('td', null, a.normalized ? 'true' : 'false'));
          tbl.appendChild(tr);
        }
        detail.appendChild(tbl);
      }

      // Buffer contents
      if (p.data && p.data.byteLength > 0) {
        detail.appendChild(el('h3', null, 'Contents'));

        // Toggle between float and hex views
        const viewToggle = el('div', 'gli-view-toggle');
        const floatBtn = el('button', 'gli-tbtn active', 'Float32');
        const hexBtn = el('button', 'gli-tbtn', 'Hex');
        const dataContainer = el('div', 'gli-buf-data');

        const showFloat = () => {
          floatBtn.classList.add('active');
          hexBtn.classList.remove('active');
          dataContainer.innerHTML = '';
          const floats = new Float32Array(p.data.buffer, p.data.byteOffset, Math.floor(p.data.byteLength / 4));
          const tbl = el('table', 'gli-data-tbl');

          // If we have a detected structure, lay rows out by stride/attribute
          // groups so each row is one vertex.
          const sortedAttribs = structure.attribs.length
            ? structure.attribs.slice().sort((a, b) => a.offset - b.offset)
            : null;
          const strideBytes = sortedAttribs?.[0]?.stride || 0;
          const useStructure = sortedAttribs && strideBytes > 0 && strideBytes % 4 === 0;

          if (useStructure) {
            const strideFloats = strideBytes / 4;
            // Header row: show attribute names / offsets
            const hdr = document.createElement('tr');
            hdr.appendChild(el('th', 'gli-data-idx', 'byte'));
            for (const a of sortedAttribs) {
              for (let k = 0; k < a.size; k++) {
                const label = `#${a.index}${a.size > 1 ? `[${k}]` : ''}`;
                const th = el('th', 'gli-data-val gli-data-attr-head', label);
                if (k === 0) th.classList.add('gli-attr-start');
                hdr.appendChild(th);
              }
            }
            tbl.appendChild(hdr);

            const maxVertices = Math.min(64, Math.floor(floats.length / strideFloats));
            for (let v = 0; v < maxVertices; v++) {
              const baseByte = v * strideBytes;
              const tr = document.createElement('tr');
              tr.appendChild(el('td', 'gli-data-idx', String(baseByte)));
              for (const a of sortedAttribs) {
                const attrFloatOffset = (v * strideBytes + a.offset) / 4;
                for (let k = 0; k < a.size; k++) {
                  const val = floats[attrFloatOffset + k];
                  const td = el('td', 'gli-data-val', val != null ? val.toFixed(4) : '-');
                  if (k === 0) td.classList.add('gli-attr-start');
                  tr.appendChild(td);
                }
              }
              tbl.appendChild(tr);
            }
            if (Math.floor(floats.length / strideFloats) > maxVertices) {
              const remaining = Math.floor(floats.length / strideFloats) - maxVertices;
              const tr = document.createElement('tr');
              const td = el('td', 'gli-data-note', `… ${remaining} more vertices`);
              td.colSpan = hdr.children.length;
              tr.appendChild(td);
              tbl.appendChild(tr);
            }
          } else {
            // Fallback: 4 floats per row
            const stride = 4;
            for (let i = 0; i < Math.min(floats.length, 256); i += stride) {
              const tr = document.createElement('tr');
              tr.appendChild(el('td', 'gli-data-idx', String(i)));
              for (let j = 0; j < stride && i + j < floats.length; j++) {
                tr.appendChild(el('td', 'gli-data-val', floats[i + j].toFixed(4)));
              }
              tbl.appendChild(tr);
            }
            if (floats.length > 256) {
              const tr = document.createElement('tr');
              const td = el('td', 'gli-data-note', `… ${floats.length - 256} more values`);
              td.colSpan = stride + 1;
              tr.appendChild(td);
              tbl.appendChild(tr);
            }
          }
          dataContainer.appendChild(tbl);
        };

        const showHex = () => {
          hexBtn.classList.add('active');
          floatBtn.classList.remove('active');
          dataContainer.innerHTML = '';
          const bytes = p.data;
          const pre = el('pre', 'gli-hex');
          let hex = '';
          const limit = Math.min(bytes.length, 512);
          for (let i = 0; i < limit; i += 16) {
            let line = i.toString(16).padStart(6, '0') + '  ';
            for (let j = 0; j < 16 && i + j < limit; j++) {
              line += bytes[i + j].toString(16).padStart(2, '0') + ' ';
            }
            hex += line + '\n';
          }
          if (bytes.length > 512) hex += `... ${bytes.length - 512} more bytes\n`;
          pre.textContent = hex;
          dataContainer.appendChild(pre);
        };

        floatBtn.addEventListener('click', showFloat);
        hexBtn.addEventListener('click', showHex);
        viewToggle.appendChild(floatBtn);
        viewToggle.appendChild(hexBtn);
        detail.appendChild(viewToggle);
        detail.appendChild(dataContainer);
        showFloat();
      }

      // History
      if (version.calls?.length) {
        detail.appendChild(el('h3', null, 'History'));
        const hist = el('div', 'gli-history');
        for (const c of version.calls) {
          hist.appendChild(el('div', 'gli-hist-call', `${c.name}(${formatArgs(c.args)})`));
        }
        detail.appendChild(hist);
      }

      this._buildUsageSection(detail, resource);
    });
  }

  // ── PROGRAMS TAB ───────────────────────────────────────────────────────

  _buildPrograms(container) {
    this._buildResourceTab(container, 'Program', (detail, resource, version) => {
      const p = version.parameters || {};

      // Status info queried from the replay GL (if mirrored)
      const gl = this._replayGL;
      const mirror = resource.mirror?.target;
      let linkStatus = p.linked;
      let validateStatus = false;
      let deleteStatus = false;
      let activeUniforms = resource.uniformInfos?.length || 0;
      let activeAttribs = resource.attribInfos?.length || 0;
      if (gl && mirror) {
        try {
          linkStatus = !!gl.getProgramParameter(mirror, gl.LINK_STATUS);
          gl.validateProgram(mirror);
          validateStatus = !!gl.getProgramParameter(mirror, gl.VALIDATE_STATUS);
          deleteStatus = !!gl.getProgramParameter(mirror, gl.DELETE_STATUS);
          activeUniforms = gl.getProgramParameter(mirror, gl.ACTIVE_UNIFORMS);
          activeAttribs = gl.getProgramParameter(mirror, gl.ACTIVE_ATTRIBUTES);
        } catch { /* ignore */ }
      }

      detail.appendChild(el('h3', null, 'Info'));
      const props = el('div', 'gli-props');
      props.appendChild(row('LINK_STATUS', linkStatus ? 'true' : 'false'));
      props.appendChild(row('VALIDATE_STATUS', validateStatus ? 'true' : 'false'));
      props.appendChild(row('DELETE_STATUS', deleteStatus ? 'true' : 'false'));
      props.appendChild(row('ACTIVE_UNIFORMS', String(activeUniforms)));
      props.appendChild(row('ACTIVE_ATTRIBUTES', String(activeAttribs)));
      detail.appendChild(props);

      // Gather last-set uniform values from the captured frame
      const lastUniformCall = new Map(); // name → last uniform* call for this program
      if (this.currentFrame) {
        let curProg = this.currentFrame.initialState?.parameters?.[0x8B8D /* CURRENT_PROGRAM */]?.trackedObject || null;
        for (const call of this.currentFrame.calls) {
          if (call.name === 'useProgram') {
            curProg = call.args[0]?.trackedObject || call.args[0] || null;
            continue;
          }
          if (call.name.startsWith('uniform') && call.name !== 'uniformBlockBinding') {
            const loc = call.args[0];
            const uName = loc?.sourceUniformName;
            const prog = loc?.sourceProgram || curProg;
            if (prog === resource && uName) {
              lastUniformCall.set(uName, call);
            }
          }
        }
      }

      // Uniforms table (ordinal, name, size, type, value)
      if (resource.uniformInfos?.length) {
        detail.appendChild(el('h3', null, 'Uniforms'));
        const tbl = el('table', 'gli-attr-tbl gli-prog-uniform-tbl');
        const hdr = document.createElement('tr');
        for (const h of ['ordinal', 'uniform name', 'size', 'type', 'value'])
          hdr.appendChild(el('th', null, h));
        tbl.appendChild(hdr);
        for (const u of resource.uniformInfos) {
          const tr = document.createElement('tr');
          tr.appendChild(el('td', 'gli-u-sets', String(u.index != null ? u.index : '-')));
          tr.appendChild(el('td', 'gli-name', u.name));
          tr.appendChild(el('td', null, String(u.size)));
          tr.appendChild(el('td', null, enumToString(u.type)));
          // Value cell
          const valTd = document.createElement('td');
          const last = lastUniformCall.get(u.name) || lastUniformCall.get(u.name.replace(/\[\d+\]$/, ''));
          if (last) valTd.appendChild(this._renderUniformValue(last));
          tr.appendChild(valTd);
          tbl.appendChild(tr);
        }
        detail.appendChild(tbl);
      }

      // Attributes table (ordinal, name, size, type)
      if (resource.attribInfos?.length) {
        detail.appendChild(el('h3', null, 'Attributes'));
        const tbl = el('table', 'gli-attr-tbl');
        const hdr = document.createElement('tr');
        for (const h of ['ordinal', 'attribute name', 'size', 'type'])
          hdr.appendChild(el('th', null, h));
        tbl.appendChild(hdr);
        for (const a of resource.attribInfos) {
          const tr = document.createElement('tr');
          tr.appendChild(el('td', 'gli-u-sets', String(a.index != null ? a.index : a.loc)));
          tr.appendChild(el('td', 'gli-name', a.name));
          tr.appendChild(el('td', null, String(a.size)));
          tr.appendChild(el('td', null, enumToString(a.type)));
          tbl.appendChild(tr);
        }
        detail.appendChild(tbl);
      }

      // Vertex shader source
      const vShader = p.vertexShader;
      if (vShader) {
        const src = vShader.currentVersion?.parameters?.source;
        if (src) {
          detail.appendChild(el('h3', null, 'Vertex Shader'));
          const pre = el('pre', 'gli-shader-src');
          pre.innerHTML = highlightGLSL(src);
          detail.appendChild(pre);
        }
      }

      // Fragment shader source
      const fShader = p.fragmentShader;
      if (fShader) {
        const src = fShader.currentVersion?.parameters?.source;
        if (src) {
          detail.appendChild(el('h3', null, 'Fragment Shader'));
          const pre = el('pre', 'gli-shader-src');
          pre.innerHTML = highlightGLSL(src);
          detail.appendChild(pre);
        }
      }

      this._buildUsageSection(detail, resource);
    });
  }

  // ── SHADERS TAB ────────────────────────────────────────────────────────

  _buildShaders(container) {
    this._buildResourceTab(container, 'Shader', (detail, resource, version) => {
      const p = version.parameters || {};

      detail.appendChild(el('h3', null, 'Info'));
      const props = el('div', 'gli-props');
      const typeLabel = p.shaderType === 0x8b31 ? 'Vertex Shader'
        : p.shaderType === 0x8b30 ? 'Fragment Shader'
        : (p.shaderType ? enumToString(p.shaderType) : 'Unknown');
      props.appendChild(row('Type', typeLabel));

      // Compile status — prefer the RAW (host) GL context since the user
      // edits apply to the running app, not the replay mirror.
      const hostGL = this._context?.rawgl;
      const hostTarget = resource.target;
      let compileOK = null;
      let infoLog = '';
      if (hostGL && hostTarget) {
        try {
          compileOK = !!hostGL.getShaderParameter(hostTarget, hostGL.COMPILE_STATUS);
          infoLog = hostGL.getShaderInfoLog(hostTarget) || '';
        } catch { /* ignore */ }
      }
      props.appendChild(row('COMPILE_STATUS', compileOK == null ? 'unknown' : (compileOK ? 'true' : 'false')));
      if (infoLog) props.appendChild(row('Info log', infoLog));
      if (p.source != null) {
        props.appendChild(row('Source length', `${p.source.length} chars`));
      }
      detail.appendChild(props);

      // Editable source with Apply / Revert controls
      if (p.source != null) {
        const editHeader = el('h3', null, 'Source');
        detail.appendChild(editHeader);

        const editorWrap = el('div', 'gli-shader-editor');
        const textarea = document.createElement('textarea');
        textarea.className = 'gli-shader-ta';
        textarea.spellcheck = false;
        textarea.value = p.source;
        // Dynamic row count based on content
        textarea.rows = Math.min(40, Math.max(10, p.source.split('\n').length + 1));
        editorWrap.appendChild(textarea);

        const controls = el('div', 'gli-shader-controls');
        const applyBtn = el('button', 'gli-tbtn', '✓ Apply & Recompile');
        applyBtn.title = 'Replace shader source, recompile, and relink all programs using it';
        const revertBtn = el('button', 'gli-tbtn', '↺ Revert');
        revertBtn.title = 'Restore the original source';
        const statusMsg = el('span', 'gli-shader-status');

        const originalSource = p.source;
        const setStatus = (text, kind) => {
          statusMsg.textContent = text;
          statusMsg.className = 'gli-shader-status' + (kind ? ' gli-shader-status-' + kind : '');
        };

        revertBtn.addEventListener('click', () => {
          textarea.value = originalSource;
          setStatus('Reverted to original.', 'info');
        });

        applyBtn.addEventListener('click', () => {
          const newSrc = textarea.value;
          if (!hostGL || !hostTarget) {
            setStatus('No GL context — cannot apply.', 'err');
            return;
          }
          try {
            // 1. Update shader source on the host context
            hostGL.shaderSource(hostTarget, newSrc);
            hostGL.compileShader(hostTarget);
            const ok = hostGL.getShaderParameter(hostTarget, hostGL.COMPILE_STATUS);
            const log = hostGL.getShaderInfoLog(hostTarget) || '';
            if (!ok) {
              // Revert GL-side to avoid leaving a broken shader
              hostGL.shaderSource(hostTarget, originalSource);
              hostGL.compileShader(hostTarget);
              setStatus('Compile error: ' + log, 'err');
              return;
            }
            // 2. Relink every program that uses this shader
            const programs = [];
            for (const r of this._context.resources.resources) {
              if (r.type === 'Program' && r.status === 0 && r.shaders?.includes(hostTarget)) {
                programs.push(r);
              }
            }
            const relinked = [];
            for (const prog of programs) {
              hostGL.linkProgram(prog.target);
              const linked = hostGL.getProgramParameter(prog.target, hostGL.LINK_STATUS);
              if (!linked) {
                const perr = hostGL.getProgramInfoLog(prog.target);
                setStatus(`Link failed on ${prog.getName()}: ${perr}`, 'err');
                // Revert
                hostGL.shaderSource(hostTarget, originalSource);
                hostGL.compileShader(hostTarget);
                hostGL.linkProgram(prog.target);
                return;
              }
              relinked.push(prog.getName());
            }
            // 3. Update the captured parameters so the inspector reflects the change
            resource.currentVersion.setParameters({ source: newSrc });
            setStatus(`✓ Recompiled & relinked ${relinked.length} program(s): ${relinked.join(', ') || '(none)'}`, 'ok');
          } catch (e) {
            setStatus('Exception: ' + e.message, 'err');
          }
        });

        controls.appendChild(applyBtn);
        controls.appendChild(revertBtn);
        controls.appendChild(statusMsg);
        editorWrap.appendChild(controls);
        detail.appendChild(editorWrap);

        // Live syntax-highlighted preview (below the editor, read-only)
        detail.appendChild(el('h3', null, 'Preview (highlighted)'));
        const preview = el('pre', 'gli-shader-src');
        preview.innerHTML = highlightGLSL(p.source);
        detail.appendChild(preview);
        // Update preview as user types
        textarea.addEventListener('input', () => {
          preview.innerHTML = highlightGLSL(textarea.value);
        });
      }

      // Programs that use this shader
      if (this.currentFrame) {
        const users = this.currentFrame.resourceVersions
          .filter((rv) => rv.resource.type === 'Program')
          .filter((rv) => rv.value.parameters.vertexShader === resource
                        || rv.value.parameters.fragmentShader === resource)
          .map((rv) => rv.resource);
        if (users.length) {
          detail.appendChild(el('h3', null, 'Used by Programs'));
          const wrap = el('div', 'gli-history');
          for (const prog of users) {
            const line = el('div', 'gli-hist-call gli-clickable');
            line.textContent = prog.getName();
            line.addEventListener('click', () => this._navigateToResource(prog));
            wrap.appendChild(line);
          }
          detail.appendChild(wrap);
        }
      }

      this._buildUsageSection(detail, resource);
    });
  }

  // ── UNIFORMS TAB ───────────────────────────────────────────────────────
  // Groups every uniform*() call in the frame by program and by uniform
  // name, showing the VALUE passed to each call (latest value highlighted).

  _buildUniforms(container) {
    const wrap = el('div', 'gli-state');
    if (!this.currentFrame) {
      wrap.appendChild(el('div', 'gli-empty', 'No frame captured.'));
      container.appendChild(wrap);
      return;
    }

    const calls = this.currentFrame.calls;
    // Collect uniform calls and associate each with the currently-bound program
    // by walking forward through useProgram calls.
    let currentProgram = this.currentFrame.initialState?.parameters?.[0x8B8D /* CURRENT_PROGRAM */]?.trackedObject || null;
    const groups = new Map(); // program (TrackedProgram or 'unknown') → Map(uniformName → array of calls)

    const addCall = (prog, name, call) => {
      const key = prog || 'unknown';
      if (!groups.has(key)) groups.set(key, new Map());
      const pm = groups.get(key);
      if (!pm.has(name)) pm.set(name, []);
      pm.get(name).push(call);
    };

    for (const call of calls) {
      if (call.name === 'useProgram') {
        currentProgram = call.args[0]?.trackedObject || call.args[0] || null;
        if (currentProgram && !currentProgram.getName && currentProgram.type) {
          // Already a tracked object
        }
        continue;
      }
      if (call.name.startsWith('uniform') && call.name !== 'uniformBlockBinding') {
        // First arg is WebGLUniformLocation with .sourceUniformName
        const loc = call.args[0];
        const uName = loc?.sourceUniformName || '(unknown)';
        const prog = loc?.sourceProgram || currentProgram;
        addCall(prog, uName, call);
      }
    }

    if (groups.size === 0) {
      wrap.appendChild(el('div', 'gli-empty', 'No uniform calls in this frame.'));
      container.appendChild(wrap);
      return;
    }

    for (const [prog, uniforms] of groups) {
      const section = el('div', 'gli-state-group');
      const title = el('h3', 'gli-group-title');
      if (prog === 'unknown' || !prog?.getName) {
        title.textContent = 'Unknown program';
      } else {
        title.appendChild(document.createTextNode('Program: '));
        const link = el('span', 'gli-res-link', prog.getName());
        link.addEventListener('click', () => this._navigateToResource(prog));
        title.appendChild(link);
      }
      section.appendChild(title);

      const tbl = el('table', 'gli-state-tbl gli-uniform-tbl');
      const hdr = document.createElement('tr');
      for (const h of ['Uniform', 'Type', 'Last Value', 'Sets', 'Calls'])
        hdr.appendChild(el('th', null, h));
      tbl.appendChild(hdr);

      // Try to get type info from the program
      const typeByName = {};
      if (prog?.uniformInfos) {
        for (const u of prog.uniformInfos) typeByName[u.name] = u;
      }

      // Sort uniforms alphabetically
      const sortedNames = Array.from(uniforms.keys()).sort();
      for (const uName of sortedNames) {
        const uCalls = uniforms.get(uName);
        const lastCall = uCalls[uCalls.length - 1];
        const info = typeByName[uName] || typeByName[uName.replace(/\[\d+\]$/, '')];

        const tr = document.createElement('tr');
        tr.appendChild(el('td', 'gli-name', uName));
        tr.appendChild(el('td', null, info ? enumToString(info.type) : lastCall.name));

        // Value cell — last value set for this uniform
        const valTd = document.createElement('td');
        valTd.appendChild(this._renderUniformValue(lastCall));
        tr.appendChild(valTd);

        tr.appendChild(el('td', 'gli-u-sets', String(uCalls.length)));

        // Clickable list of call ordinals
        const callsTd = document.createElement('td');
        callsTd.className = 'gli-u-calls';
        uCalls.forEach((c, idx) => {
          if (idx > 0) callsTd.appendChild(document.createTextNode(', '));
          const link = el('span', 'gli-res-link', '#' + c.ordinal);
          link.addEventListener('click', () => {
            this.selectTab('Trace');
            requestAnimationFrame(() => this._selectCallByOrdinal(c.ordinal));
          });
          callsTd.appendChild(link);
        });
        tr.appendChild(callsTd);

        tbl.appendChild(tr);
      }

      section.appendChild(tbl);
      wrap.appendChild(section);
    }

    container.appendChild(wrap);
  }

  /** Render the value passed to a uniform*() call as a readable string/matrix. */
  _renderUniformValue(call) {
    const fn = call.name;
    const args = call.args;
    // uniformMatrix*fv(location, transpose, value)
    if (fn.startsWith('uniformMatrix')) {
      const arr = args[2];
      if (ArrayBuffer.isView(arr)) {
        const wrap = document.createElement('span');
        const sz = fn === 'uniformMatrix2fv' ? 2 : fn === 'uniformMatrix3fv' ? 3 : 4;
        if (arr.length === sz * sz) {
          const table = el('table', 'gli-matrix gli-matrix-inline');
          for (let row = 0; row < sz; row++) {
            const tr = document.createElement('tr');
            for (let col = 0; col < sz; col++) {
              const v = arr[col * sz + row];
              tr.appendChild(el('td', 'gli-mat-cell', v.toFixed(2)));
            }
            table.appendChild(tr);
          }
          wrap.appendChild(table);
          return wrap;
        }
        return document.createTextNode(`[${Array.from(arr).slice(0, 4).map((v) => v.toFixed(2)).join(', ')}…]`);
      }
    }
    // uniform1i / uniform1f: scalar value
    if (/^uniform[1234][ifu]$/.test(fn)) {
      return document.createTextNode(args.slice(1).map((a) => typeof a === 'number' ? (Number.isInteger(a) ? String(a) : a.toFixed(4)) : String(a)).join(', '));
    }
    // uniform*v: array value
    if (/^uniform[1234][ifu]v$/.test(fn)) {
      const arr = args[1];
      if (ArrayBuffer.isView(arr)) {
        const items = Array.from(arr).slice(0, 8).map((v) => Number.isInteger(v) ? String(v) : v.toFixed(4));
        return document.createTextNode('[' + items.join(', ') + (arr.length > 8 ? ', …' : '') + ']');
      }
    }
    return document.createTextNode(formatArgs(args.slice(1)));
  }

  // ── FRAMEBUFFERS TAB ───────────────────────────────────────────────────

  _buildFramebuffers(container) {
    this._buildResourceTab(container, 'Framebuffer', (detail, resource, version) => {
      detail.appendChild(el('h3', null, 'Attachments'));
      const calls = version.calls || [];
      if (calls.length === 0) {
        detail.appendChild(el('div', 'gli-empty', 'No attachments recorded.'));
      } else {
        const tbl = el('table', 'gli-attr-tbl');
        const hdr = document.createElement('tr');
        for (const h of ['Attachment', 'Kind', 'Resource', 'Details'])
          hdr.appendChild(el('th', null, h));
        tbl.appendChild(hdr);

        for (const c of calls) {
          const tr = document.createElement('tr');
          if (c.name === 'framebufferTexture2D') {
            // [target, attachment, textarget, texture, level]
            const attachment = enumToString(c.args[1]);
            const textarget = enumToString(c.args[2]);
            const tex = c.args[3];
            const level = c.args[4];
            tr.appendChild(el('td', null, attachment));
            tr.appendChild(el('td', null, 'Texture'));
            const td = document.createElement('td');
            if (tex) {
              const link = el('span', 'gli-res-link', tex.getName?.() || tex.trackedObject?.getName?.() || 'Texture');
              link.addEventListener('click', () => this._navigateToResource(tex));
              td.appendChild(link);
            } else {
              td.textContent = 'null';
            }
            tr.appendChild(td);
            tr.appendChild(el('td', null, `${textarget}, level=${level}`));
          } else if (c.name === 'framebufferRenderbuffer') {
            // [target, attachment, rbTarget, renderbuffer]
            const attachment = enumToString(c.args[1]);
            const rbTarget = enumToString(c.args[2]);
            const rb = c.args[3];
            tr.appendChild(el('td', null, attachment));
            tr.appendChild(el('td', null, 'Renderbuffer'));
            const td = document.createElement('td');
            if (rb) {
              const link = el('span', 'gli-res-link', rb.getName?.() || rb.trackedObject?.getName?.() || 'Renderbuffer');
              link.addEventListener('click', () => this._navigateToResource(rb));
              td.appendChild(link);
            } else {
              td.textContent = 'null';
            }
            tr.appendChild(td);
            tr.appendChild(el('td', null, rbTarget));
          } else {
            tr.appendChild(el('td', null, c.name));
            tr.appendChild(el('td', null, ''));
            tr.appendChild(el('td', null, formatArgs(c.args)));
            tr.appendChild(el('td', null, ''));
          }
          tbl.appendChild(tr);
        }
        detail.appendChild(tbl);
      }

      // Status check from replay GL (if wrapped)
      try {
        const gl = this._replayGL;
        if (gl && resource.mirror?.target) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, resource.mirror.target);
          const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          detail.appendChild(el('h3', null, 'Status'));
          const props = el('div', 'gli-props');
          props.appendChild(row('checkFramebufferStatus', enumToString(status)));
          detail.appendChild(props);
        }
      } catch {}

      this._buildUsageSection(detail, resource);
    });
  }

  // ── RENDERBUFFERS TAB ──────────────────────────────────────────────────

  _buildRenderbuffers(container) {
    this._buildResourceTab(container, 'Renderbuffer', (detail, resource, version) => {
      const p = version.parameters || {};

      detail.appendChild(el('h3', null, 'Parameters'));
      const props = el('div', 'gli-props');
      if (p.width != null && p.height != null) props.appendChild(row('Size', `${p.width} x ${p.height}`));
      if (p.internalFormat != null) props.appendChild(row('Internal Format', enumToString(p.internalFormat)));
      if (p.samples != null) props.appendChild(row('Samples', p.samples));
      detail.appendChild(props);

      // History
      if (version.calls?.length) {
        detail.appendChild(el('h3', null, 'History'));
        const hist = el('div', 'gli-history');
        for (const c of version.calls) {
          hist.appendChild(el('div', 'gli-hist-call', `${c.name}(${formatArgs(c.args)})`));
        }
        detail.appendChild(hist);
      }

      this._buildUsageSection(detail, resource);
    });
  }

  // ── Generic resource tab builder ───────────────────────────────────────

  _buildResourceTab(container, typeName, buildDetail) {
    const wrap = el('div', 'gli-res-wrap');
    const list = el('div', 'gli-res-list');
    const detail = el('div', 'gli-res-detail');

    if (!this.currentFrame) {
      list.appendChild(el('div', 'gli-empty', 'No frame captured.'));
      wrap.appendChild(list);
      wrap.appendChild(detail);
      container.appendChild(wrap);
      return;
    }

    const resources = this.currentFrame.resourceVersions
      .filter((rv) => rv.resource.type === typeName && rv.resource.status === 0)
      .map((rv) => ({ resource: rv.resource, version: rv.value }));

    if (resources.length === 0) {
      list.appendChild(el('div', 'gli-empty', `No ${typeName}s`));
    }

    for (const { resource, version } of resources) {
      const item = el('div', 'gli-res-item');

      const nameRow = el('div', 'gli-res-name-row');

      const nameEl = el('span', 'gli-res-name', resource.getName());
      nameRow.appendChild(nameEl);

      // Type badge for Buffers — positioned at the right end of the row.
      // A = ARRAY_BUFFER, E = ELEMENT_ARRAY_BUFFER, U = UNIFORM_BUFFER, etc.
      if (typeName === 'Buffer') {
        const target = version.parameters?.target;
        let letter = '?';
        let cls = 'gli-buf-badge-other';
        if (target === 0x8892 /* ARRAY_BUFFER */) { letter = 'A'; cls = 'gli-buf-badge-array'; }
        else if (target === 0x8893 /* ELEMENT_ARRAY_BUFFER */) { letter = 'E'; cls = 'gli-buf-badge-element'; }
        else if (target === 0x8A11 /* UNIFORM_BUFFER */) { letter = 'U'; cls = 'gli-buf-badge-uniform'; }
        else if (target === 0x8C8E /* TRANSFORM_FEEDBACK_BUFFER */) { letter = 'T'; cls = 'gli-buf-badge-other'; }
        else if (target === 0x88EB /* PIXEL_PACK_BUFFER */) { letter = 'P'; cls = 'gli-buf-badge-other'; }
        else if (target === 0x88EC /* PIXEL_UNPACK_BUFFER */) { letter = 'P'; cls = 'gli-buf-badge-other'; }
        const badge = el('span', `gli-buf-badge ${cls}`, letter);
        badge.title = target ? enumToString(target) : 'Buffer (target unknown)';
        nameRow.appendChild(badge);
      }

      item.appendChild(nameRow);

      // Subtitle with extra info
      const p = version.parameters || {};
      let subtitle = '';
      if (typeName === 'Texture' && p.width && p.height) {
        subtitle = `${p.width} x ${p.height}`;
      } else if (typeName === 'Buffer' && p.byteLength) {
        subtitle = formatBytes(p.byteLength);
      } else if (typeName === 'Renderbuffer' && p.width && p.height) {
        subtitle = `${p.width} x ${p.height}`;
      } else if (typeName === 'Framebuffer') {
        const n = version.calls?.length || 0;
        subtitle = n ? `${n} attachment${n === 1 ? '' : 's'}` : 'No attachments';
      }
      if (subtitle) {
        item.appendChild(el('span', 'gli-res-sub', subtitle));
      }

      // Program: show linked shaders (VS: / FS:) as resource links
      if (typeName === 'Program') {
        const vs = p.vertexShader;
        const fs = p.fragmentShader;
        const linkedLabel = el('div', 'gli-res-sub', p.linked ? 'Linked' : 'Not linked');
        if (!p.linked) linkedLabel.style.color = 'var(--gli-error)';
        item.appendChild(linkedLabel);
        if (vs) {
          const line = el('div', 'gli-prog-shader');
          line.appendChild(el('span', 'gli-prog-lbl', 'VS:'));
          const link = el('span', 'gli-res-link', vs.getName());
          link.addEventListener('click', (e) => {
            e.stopPropagation();
            this._navigateToResource(vs);
          });
          line.appendChild(link);
          item.appendChild(line);
        }
        if (fs) {
          const line = el('div', 'gli-prog-shader');
          line.appendChild(el('span', 'gli-prog-lbl', 'FS:'));
          const link = el('span', 'gli-res-link', fs.getName());
          link.addEventListener('click', (e) => {
            e.stopPropagation();
            this._navigateToResource(fs);
          });
          line.appendChild(link);
          item.appendChild(line);
        }
      }

      // Texture thumbnail
      if (typeName === 'Texture') {
        const thumb = this._renderTexturePreview(resource);
        if (thumb) {
          thumb.classList.add('gli-thumb');
          item.insertBefore(thumb, nameRow);
        }
      }

      item.addEventListener('click', () => {
        list.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
        item.classList.add('selected');
        detail.innerHTML = '';
        detail.appendChild(el('h2', 'gli-res-title', `${resource.getName()} — ${typeName}`));
        buildDetail(detail, resource, version);
      });

      list.appendChild(item);
    }

    wrap.appendChild(list);
    wrap.appendChild(detail);
    container.appendChild(wrap);

    // Auto-select the first item so the user immediately sees detail
    // instead of an empty right panel.
    const firstItem = list.querySelector('.gli-res-item');
    if (firstItem && !list.querySelector('.gli-res-item.selected')) {
      firstItem.click();
    }
  }

  // ── Usage in frame ─────────────────────────────────────────────────────

  _buildUsageSection(container, resource) {
    if (!this.currentFrame) return;

    const usages = [];
    for (const call of this.currentFrame.calls) {
      for (let i = 0; i < call.args.length; i++) {
        const arg = call.args[i];
        if (arg === resource.target || arg?.trackedObject === resource) {
          usages.push(call);
          break;
        }
      }
    }

    if (usages.length === 0) return;

    container.appendChild(el('h3', null, `Usage in Frame ${this.currentFrame.frameNumber}`));
    const hist = el('div', 'gli-history');
    for (const c of usages) {
      const line = el('div', 'gli-hist-call gli-clickable');
      line.textContent = `${c.ordinal}: ${c.name}(${formatArgs(c.args)})`;
      line.addEventListener('click', () => {
        this.selectTab('Trace');
        this._selectCallByOrdinal(c.ordinal);
      });
      hist.appendChild(line);
    }
    container.appendChild(hist);
  }
}
