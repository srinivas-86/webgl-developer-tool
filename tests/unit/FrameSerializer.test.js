// Tests for FrameSerializer — export/import round-trip.
// Runs under Node (no DOM), so tests skip anything requiring document/canvas.

// Stub browser globals that FrameSerializer may encounter
globalThis.HTMLImageElement = globalThis.HTMLImageElement || class HTMLImageElement {};
globalThis.HTMLCanvasElement = globalThis.HTMLCanvasElement || class HTMLCanvasElement {};
globalThis.HTMLVideoElement = globalThis.HTMLVideoElement || class HTMLVideoElement {};

const { serializeFrame, deserializeFrame } = await import('../../src/core/host/FrameSerializer.js');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

// Stub document (deserializeFrame creates canvas/Image only when a screenshot
// is present — we'll omit the screenshot in these tests)
globalThis.document = globalThis.document || {};

console.log('FrameSerializer');

// Build a minimal mock frame
function mockShader(id, type, source) {
  return {
    type: 'Shader',
    id,
    status: 0,
    getName() { return `[Shader ${this.id}]`; },
    currentVersion: {
      parameters: { shaderType: type, source },
      calls: [],
    },
  };
}

function mockProgram(id, vs, fs) {
  return {
    type: 'Program',
    id,
    status: 0,
    getName() { return `[Program ${this.id}]`; },
    attribInfos: [{ index: 0, name: 'aPos', size: 3, type: 0x1406 }],
    uniformInfos: [{ index: 0, name: 'uMVP', size: 1, type: 0x8B5C }],
    currentVersion: {
      parameters: { linked: true, vertexShader: vs, fragmentShader: fs },
      calls: [],
    },
  };
}

function mockBuffer(id, target, data) {
  return {
    type: 'Buffer',
    id,
    status: 0,
    getName() { return `[Buffer ${this.id}]`; },
    currentVersion: {
      parameters: { target, usage: 0x88E4, byteLength: data.byteLength, data },
      calls: [
        { name: 'bufferData', args: [target, data, 0x88E4] },
      ],
    },
  };
}

const vs = mockShader(0, 0x8B31, 'attribute vec3 aPos; void main() { gl_Position = vec4(aPos, 1); }');
const fs = mockShader(1, 0x8B30, 'void main() { gl_FragColor = vec4(1); }');
const prog = mockProgram(2, vs, fs);
const buf = mockBuffer(3, 0x8892, new Uint8Array([1, 2, 3, 4, 5, 6]));

const frame = {
  frameNumber: 42,
  canvasInfo: { width: 640, height: 480, attributes: {} },
  screenshot: null,
  calls: [
    { ordinal: 0, name: 'useProgram', args: [prog], duration: 0.5, error: 0, result: null, isRedundant: false, stack: null },
    { ordinal: 1, name: 'bindBuffer', args: [0x8892, buf], duration: 0.3, error: 0, result: null, isRedundant: false, stack: null },
    { ordinal: 2, name: 'drawArrays', args: [0x0004, 0, 3], duration: 1.2, error: 0, result: null, isRedundant: false, stack: null },
  ],
  resourceVersions: [
    { resource: vs, value: vs.currentVersion },
    { resource: fs, value: fs.currentVersion },
    { resource: prog, value: prog.currentVersion },
    { resource: buf, value: buf.currentVersion },
  ],
  initialState: { parameters: { 2929: false, 35725: null }, attribs: [], textureBindings: [] },
  endState: { parameters: { 2929: true, 35725: prog }, attribs: [], textureBindings: [] },
};

// ── Serialize ──────────────────────────────────────────────────────────
const json = serializeFrame(frame);
assert(json.__gli_export === true, 'output is marked as inspector export');
assert(json.version >= 1, 'schema version present');
assert(json.frame.frameNumber === 42, 'frameNumber preserved');
assert(json.frame.calls.length === 3, 'all calls serialized');
assert(json.frame.resources.length === 4, 'all resources serialized');

// JSON-stringifiability
let jsonStr;
try { jsonStr = JSON.stringify(json); assert(true, 'JSON.stringify succeeds'); }
catch (e) { assert(false, 'JSON.stringify should not throw: ' + e.message); }

// Resource refs are placeholders, not inline objects
const useProgCall = json.frame.calls[0];
assert(useProgCall.args[0].__res === 'Program', 'Program arg encoded as __res');
assert(useProgCall.args[0].id === 2, 'resource id preserved');

const bindBufCall = json.frame.calls[1];
assert(bindBufCall.args[1].__res === 'Buffer', 'Buffer arg encoded as __res');

// Typed array encoded as __tarr base64
const bufRes = json.frame.resources.find((r) => r.id === 3);
const dataArg = bufRes.calls[0].args[1];
assert(dataArg.__tarr === 'Uint8Array', 'typed array encoded with __tarr marker');
assert(typeof dataArg.b64 === 'string' && dataArg.b64.length > 0, 'base64 payload present');
assert(dataArg.length === 6, 'length preserved');

// ── Deserialize (round-trip) ───────────────────────────────────────────
const rebuilt = deserializeFrame(JSON.parse(jsonStr));
assert(rebuilt.frameNumber === 42, 'frameNumber round-trips');
assert(rebuilt.calls.length === 3, 'calls count round-trips');
assert(rebuilt.resourceVersions.length === 4, 'resources count round-trips');
assert(rebuilt.imported === true, 'imported flag set');

// Resource stubs have expected shape
const importedProg = rebuilt.resourceVersions.find((rv) => rv.resource.type === 'Program').resource;
assert(importedProg.getName() === '[Program 2]', 'getName works on imported resource');
assert(importedProg.uniformInfos?.length === 1, 'uniformInfos preserved');
assert(importedProg.attribInfos?.length === 1, 'attribInfos preserved');

// Shader ref in Program's parameters resolved to actual stub (not __res placeholder)
assert(importedProg.currentVersion.parameters.vertexShader?.type === 'Shader',
  'vertexShader ref resolves to shader stub');
assert(importedProg.currentVersion.parameters.vertexShader?.id === 0,
  'vertexShader id preserved');

// Call args: resource placeholders resolved to stubs
const importedUseProg = rebuilt.calls[0];
assert(importedUseProg.args[0]?.type === 'Program', 'useProgram arg resolved to Program stub');
assert(importedUseProg.args[0]?.id === 2, 'Program id preserved');

// Typed array round-trip
const importedBuf = rebuilt.resourceVersions.find((rv) => rv.resource.type === 'Buffer').resource;
const rebuiltData = importedBuf.currentVersion.calls[0].args[1];
assert(rebuiltData.length === 6, 'rebuilt typed array has correct length');
assert(rebuiltData[0] === 1 && rebuiltData[5] === 6, 'rebuilt typed array values match');

// Shader source preserved
const importedVS = rebuilt.resourceVersions.find((rv) => rv.resource.id === 0).resource;
assert(importedVS.currentVersion.parameters.source.includes('aPos'),
  'shader source round-trips');

// Invalid input
try {
  deserializeFrame({ foo: 'bar' });
  assert(false, 'deserialize should throw on invalid input');
} catch (e) {
  assert(e.message.includes('valid'), 'throws helpful error on invalid input');
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
