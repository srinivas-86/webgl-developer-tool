// Window — the main inspector UI shell with tabs.
// Modern rewrite — all DOM created programmatically, no external template deps.

import './gli.css';
import { enumToString } from '../shared/GLConsts.js';
import { FunctionType, DRAW_CALL_NAMES } from '../shared/Info.js';
import { EventSource } from '../shared/EventSource.js';

/**
 * Format a Call's arguments for display.
 */
function formatArgs(args) {
  return Array.from(args)
    .map((a) => {
      if (a == null) return 'null';
      if (typeof a === 'number') {
        // If it looks like a GL enum (> 0x1000), resolve it
        if (a > 0x0fff && Number.isInteger(a)) return enumToString(a);
        return String(a);
      }
      if (typeof a === 'boolean') return String(a);
      if (typeof a === 'string') return `"${a}"`;
      if (ArrayBuffer.isView(a)) return `${a.constructor.name}(${a.length})`;
      if (a.trackedObject) return a.trackedObject.getName();
      if (a.getName) return a.getName();
      if (a.constructor?.name?.startsWith('WebGL')) return a.constructor.name;
      return String(a);
    })
    .join(', ');
}

export class InspectorWindow {
  constructor() {
    this.container = null;
    this.visible = false;
    this.frames = [];
    this.currentFrame = null;
    this.selectedCall = null;

    this.callSelected = new EventSource('callSelected');
    this.frameSelected = new EventSource('frameSelected');

    this._tabs = [];
    this._tabContents = new Map();
    this._activeTab = null;

    this._build();
  }

  _build() {
    // Main container
    const el = document.createElement('div');
    el.className = 'gli-window gli-hidden';
    this.container = el;

    // Toolbar
    const toolbar = document.createElement('div');
    toolbar.className = 'gli-toolbar';

    this._frameSelect = document.createElement('select');
    this._frameSelect.addEventListener('change', () => {
      const idx = this._frameSelect.selectedIndex;
      if (idx >= 0 && this.frames[idx]) {
        this.selectFrame(this.frames[idx]);
      }
    });
    toolbar.appendChild(this._frameSelect);

    this._frameInfo = document.createElement('span');
    this._frameInfo.className = 'gli-frame-info';
    toolbar.appendChild(this._frameInfo);

    el.appendChild(toolbar);

    // Tab bar
    const tabBar = document.createElement('div');
    tabBar.className = 'gli-tabs';
    this._tabBar = tabBar;
    el.appendChild(tabBar);

    // Tab content container
    this._contentArea = document.createElement('div');
    this._contentArea.style.cssText = 'flex:1;display:flex;overflow:hidden;';
    el.appendChild(this._contentArea);

    // Create default tabs
    this._createTab('Trace', () => this._buildTraceContent());
    this._createTab('Timeline', () => this._buildTimelineContent());
    this._createTab('State', () => this._buildStateContent());
    this._createTab('Textures', () => this._buildResourceContent('Texture'));
    this._createTab('Buffers', () => this._buildResourceContent('Buffer'));
    this._createTab('Programs', () => this._buildResourceContent('Program'));
    this._createTab('VAOs', () => this._buildResourceContent('VertexArrayObject'));

    this.selectTab('Trace');

    document.body.appendChild(el);
  }

  _createTab(name, buildFn) {
    const tab = document.createElement('div');
    tab.className = 'gli-tab';
    tab.textContent = name;
    tab.addEventListener('click', () => this.selectTab(name));
    this._tabBar.appendChild(tab);

    const content = document.createElement('div');
    content.className = 'gli-tab-content';
    content.dataset.tab = name;
    this._contentArea.appendChild(content);

    this._tabs.push({ name, tab, content, buildFn, built: false });
  }

  selectTab(name) {
    for (const t of this._tabs) {
      const active = t.name === name;
      t.tab.classList.toggle('active', active);
      t.content.classList.toggle('active', active);
      if (active && !t.built) {
        t.buildFn(t.content);
        t.built = true;
      }
    }
    this._activeTab = name;
  }

  show() {
    this.visible = true;
    this.container.classList.remove('gli-hidden');
  }

  hide() {
    this.visible = false;
    this.container.classList.add('gli-hidden');
  }

  toggle() {
    this.visible ? this.hide() : this.show();
  }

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
    this._frameInfo.textContent = `${frame.calls.length} calls`;
    this.frameSelected.fire(frame);
    this._refreshActiveTab();
  }

  _refreshActiveTab() {
    // Rebuild active tab content
    for (const t of this._tabs) {
      if (t.name === this._activeTab) {
        t.content.innerHTML = '';
        t.buildFn(t.content);
        t.built = true;
        break;
      }
    }
  }

  // ── Trace tab ─────────────────────────────────────────────────────────

  _buildTraceContent(container) {
    if (!container) container = this._getTabContent('Trace');
    const wrap = document.createElement('div');
    wrap.className = 'gli-trace';

    const list = document.createElement('ul');
    list.className = 'gli-trace-list';

    const detail = document.createElement('div');
    detail.className = 'gli-detail';
    detail.innerHTML = '<h3>Select a call</h3>';

    if (this.currentFrame) {
      for (const call of this.currentFrame.calls) {
        const li = document.createElement('li');
        li.className = 'gli-trace-item';
        if (call.type === 0) li.classList.add('mark');
        if (DRAW_CALL_NAMES.has(call.name)) li.classList.add('draw-call');
        if (call.isRedundant) li.classList.add('redundant');

        const ord = document.createElement('span');
        ord.className = 'gli-trace-ordinal';
        ord.textContent = call.ordinal;

        const name = document.createElement('span');
        name.className = 'gli-trace-name';
        name.textContent = `${call.name}(${formatArgs(call.args)})`;

        const dur = document.createElement('span');
        dur.className = 'gli-trace-duration';
        dur.textContent = call.duration > 0 ? `${call.duration.toFixed(2)}ms` : '';

        li.appendChild(ord);
        li.appendChild(name);

        if (call.error) {
          const err = document.createElement('span');
          err.className = 'gli-trace-error';
          err.textContent = enumToString(call.error);
          li.appendChild(err);
        }

        li.appendChild(dur);

        li.addEventListener('click', () => {
          list.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
          li.classList.add('selected');
          this.selectedCall = call;
          this._showCallDetail(detail, call);
          this.callSelected.fire(call);
        });

        list.appendChild(li);
      }
    }

    wrap.appendChild(list);
    wrap.appendChild(detail);
    container.appendChild(wrap);
  }

  _showCallDetail(el, call) {
    el.innerHTML = '';
    const h = document.createElement('h3');
    h.textContent = call.name;
    el.appendChild(h);

    const rows = [
      ['Ordinal', call.ordinal],
      ['Duration', `${call.duration.toFixed(3)} ms`],
      ['Result', call.result != null ? String(call.result) : 'void'],
    ];
    if (call.error) rows.push(['Error', enumToString(call.error)]);

    // Arguments
    for (let i = 0; i < call.args.length; i++) {
      rows.push([`arg${i}`, formatArgs([call.args[i]])]);
    }

    if (call.stack) {
      rows.push(['Stack', typeof call.stack === 'string' ? call.stack : call.stack.join('\n')]);
    }

    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'gli-detail-row';
      const l = document.createElement('span');
      l.className = 'gli-detail-label';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'gli-detail-value';
      v.textContent = String(value);
      row.appendChild(l);
      row.appendChild(v);
      el.appendChild(row);
    }
  }

  // ── Timeline tab ──────────────────────────────────────────────────────

  _buildTimelineContent(container) {
    if (!container) container = this._getTabContent('Timeline');
    const wrap = document.createElement('div');
    wrap.className = 'gli-timeline';

    if (!this.currentFrame) {
      wrap.textContent = 'No frame captured.';
      container.appendChild(wrap);
      return;
    }

    const bar = document.createElement('div');
    bar.className = 'gli-timeline-bar';

    const maxDur = Math.max(...this.currentFrame.calls.map((c) => c.duration), 0.001);
    for (const call of this.currentFrame.calls) {
      const seg = document.createElement('div');
      seg.className = 'gli-timeline-bar-segment';
      if (DRAW_CALL_NAMES.has(call.name)) seg.classList.add('draw-call');
      const pct = Math.max((call.duration / maxDur) * 100, 1);
      seg.style.height = `${pct}%`;
      seg.title = `${call.ordinal}: ${call.name} (${call.duration.toFixed(3)}ms)`;
      seg.addEventListener('click', () => {
        this.selectTab('Trace');
        // scroll to call (best effort)
        const items = this.container.querySelectorAll('.gli-trace-item');
        if (items[call.ordinal]) {
          items[call.ordinal].click();
          items[call.ordinal].scrollIntoView({ block: 'center' });
        }
      });
      bar.appendChild(seg);
    }

    wrap.appendChild(bar);
    container.appendChild(wrap);
  }

  // ── State tab ─────────────────────────────────────────────────────────

  _buildStateContent(container) {
    if (!container) container = this._getTabContent('State');
    if (!this.currentFrame?.initialState) {
      container.textContent = 'No frame captured.';
      return;
    }

    const table = document.createElement('table');
    table.className = 'gli-state-table';

    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>Parameter</th><th>Value</th></tr>';
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const params = this.currentFrame.initialState.parameters;
    for (const [key, value] of Object.entries(params)) {
      const tr = document.createElement('tr');
      const tdKey = document.createElement('td');
      tdKey.textContent = enumToString(parseInt(key));
      const tdVal = document.createElement('td');
      tdVal.textContent = formatStateValue(value);
      tr.appendChild(tdKey);
      tr.appendChild(tdVal);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    container.appendChild(table);
  }

  // ── Resource tabs (Textures, Buffers, Programs, VAOs) ─────────────────

  _buildResourceContent(typeName, container) {
    if (!container) container = this._getTabContent(typeName + (typeName === 'VertexArrayObject' ? '' : 's'));
    if (typeName === 'VertexArrayObject') container = this._getTabContent('VAOs');

    if (!this.currentFrame) {
      container.textContent = 'No frame captured.';
      return;
    }

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex:1;overflow:hidden;';

    const list = document.createElement('div');
    list.className = 'gli-resource-list';

    const detail = document.createElement('div');
    detail.className = 'gli-resource-detail';

    // Get resources of this type from frame
    const resources = this.currentFrame.resourceVersions
      .filter((rv) => rv.resource.type === typeName && rv.resource.status === 0)
      .map((rv) => ({ resource: rv.resource, version: rv.value }));

    for (const { resource, version } of resources) {
      const item = document.createElement('div');
      item.className = 'gli-resource-item';
      item.textContent = resource.getName();
      item.addEventListener('click', () => {
        list.querySelectorAll('.selected').forEach((e) => e.classList.remove('selected'));
        item.classList.add('selected');
        this._showResourceDetail(detail, resource, version, typeName);
      });
      list.appendChild(item);
    }

    if (resources.length === 0) {
      list.textContent = `No ${typeName}s`;
    }

    wrap.appendChild(list);
    wrap.appendChild(detail);
    container.appendChild(wrap);
  }

  _showResourceDetail(el, resource, version, typeName) {
    el.innerHTML = '';
    const h = document.createElement('h3');
    h.textContent = `${resource.getName()} (${typeName})`;
    el.appendChild(h);

    const params = version.parameters || {};
    for (const [key, value] of Object.entries(params)) {
      const row = document.createElement('div');
      row.className = 'gli-detail-row';
      const l = document.createElement('span');
      l.className = 'gli-detail-label';
      l.textContent = key;
      const v = document.createElement('span');
      v.className = 'gli-detail-value';
      v.textContent = formatStateValue(value);
      row.appendChild(l);
      row.appendChild(v);
      el.appendChild(row);
    }

    // Shader source
    if (typeName === 'Shader' && params.source) {
      const pre = document.createElement('pre');
      pre.className = 'gli-shader-source';
      pre.textContent = params.source;
      el.appendChild(pre);
    }

    // Program info
    if (typeName === 'Program') {
      if (resource.attribInfos?.length) {
        const h2 = document.createElement('h3');
        h2.textContent = 'Attributes';
        el.appendChild(h2);
        for (const a of resource.attribInfos) {
          const row = document.createElement('div');
          row.className = 'gli-detail-row';
          row.innerHTML = `<span class="gli-detail-label">loc ${a.loc}</span><span class="gli-detail-value">${a.name} (${enumToString(a.type)}, size ${a.size})</span>`;
          el.appendChild(row);
        }
      }
      if (resource.uniformInfos?.length) {
        const h2 = document.createElement('h3');
        h2.textContent = 'Uniforms';
        el.appendChild(h2);
        for (const u of resource.uniformInfos) {
          const row = document.createElement('div');
          row.className = 'gli-detail-row';
          row.innerHTML = `<span class="gli-detail-label">${u.name}</span><span class="gli-detail-value">${enumToString(u.type)}, size ${u.size}</span>`;
          el.appendChild(row);
        }
      }
    }

    // Texture preview
    if (typeName === 'Texture' && version.calls.length > 0) {
      const info = document.createElement('div');
      info.className = 'gli-detail-row';
      info.innerHTML = `<span class="gli-detail-label">Size</span><span class="gli-detail-value">${params.width} x ${params.height}</span>`;
      el.appendChild(info);
    }

    // Buffer info
    if (typeName === 'Buffer') {
      const info = document.createElement('div');
      info.className = 'gli-detail-row';
      info.innerHTML = `<span class="gli-detail-label">Size</span><span class="gli-detail-value">${params.byteLength} bytes</span>`;
      el.appendChild(info);
    }
  }

  _getTabContent(name) {
    const t = this._tabs.find((t) => t.name === name);
    return t ? t.content : null;
  }
}

function formatStateValue(value) {
  if (value == null) return 'null';
  if (typeof value === 'boolean') return String(value);
  if (typeof value === 'number') {
    if (value > 0x0fff && Number.isInteger(value)) return enumToString(value);
    return String(value);
  }
  if (ArrayBuffer.isView(value) || Array.isArray(value)) {
    return `[${Array.from(value).map((v) => (typeof v === 'number' ? v.toFixed(4) : String(v))).join(', ')}]`;
  }
  if (value?.trackedObject) return value.trackedObject.getName();
  if (value?.constructor?.name?.startsWith('WebGL')) return value.constructor.name;
  return String(value);
}
