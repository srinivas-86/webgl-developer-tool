// Tests for Settings — localStorage-backed persistent settings.

// Stub localStorage before importing Settings
const store = {};
globalThis.localStorage = {
  getItem(key) { return store[key] ?? null; },
  setItem(key, val) { store[key] = String(val); },
  removeItem(key) { delete store[key]; },
  clear() { for (const k of Object.keys(store)) delete store[k]; },
};

const { Settings, resetSettings } = await import('../../src/core/shared/Settings.js');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('Settings');

assert(typeof Settings === 'object', 'Settings is exported');
assert(typeof Settings.captureOnHotkey === 'boolean', 'captureOnHotkey has a default');
assert(typeof Settings.hotkeyCapture === 'string', 'hotkeyCapture has a default');
assert(Settings.collectStackTraces === true, 'collectStackTraces defaults to true');
assert(typeof Settings.traceLimit === 'number' && Settings.traceLimit > 0, 'traceLimit has a positive default');

// Proxy-backed — setting a value should persist
Settings.traceLimit = 1234;
assert(Settings.traceLimit === 1234, 'assignment updates value');
assert(store['__gli_next'] !== undefined, 'localStorage written');
const saved = JSON.parse(store['__gli_next']);
assert(saved.traceLimit === 1234, 'localStorage contains updated value');

// resetSettings restores defaults
resetSettings();
assert(Settings.traceLimit !== 1234, 'resetSettings restores defaults');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
