// localStorage-backed singleton settings. Ported from upstream core/shared/Settings.js.

const KEY = '__gli_next';

const DEFAULTS = Object.freeze({
  captureOnHotkey: true,
  hotkeyCapture: 'F12',
  hotkeyToggleUI: 'F11',
  popoutInspector: false,
  showStackTraces: true,
  collectStackTraces: true, // always on — needed for clickable error source links
  highlightRedundant: true,
  uiTheme: 'dark',
  traceLimit: 50000,
});

function load() {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

function save(state) {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(state));
  } catch {
    /* quota or storage disabled — silent */
  }
}

const state = load();

export const Settings = new Proxy(state, {
  set(t, k, v) {
    t[k] = v;
    save(t);
    return true;
  },
});

export function resetSettings() {
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, DEFAULTS);
  save(state);
}
