// Tests for Utilities.js — cloneValue, formatBytes, now, isWebGL2

// Stub DOM globals that Utilities uses (Node has none)
globalThis.HTMLImageElement = globalThis.HTMLImageElement || class HTMLImageElement {};
globalThis.HTMLCanvasElement = globalThis.HTMLCanvasElement || class HTMLCanvasElement {};
globalThis.HTMLVideoElement = globalThis.HTMLVideoElement || class HTMLVideoElement {};
globalThis.ImageBitmap = globalThis.ImageBitmap || class ImageBitmap {};
globalThis.ImageData = globalThis.ImageData || class ImageData {};

const { cloneValue, formatBytes, now, isWebGL2, internalCanvases } = await import('../../src/core/shared/Utilities.js');

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('Utilities');

// ── cloneValue ─────────────────────────────────────────────────────────
assert(cloneValue(null) === null, 'null passes through');
assert(cloneValue(undefined) === undefined, 'undefined passes through');
assert(cloneValue(42) === 42, 'numbers pass through');
assert(cloneValue('hello') === 'hello', 'strings pass through');
assert(cloneValue(true) === true, 'booleans pass through');

// Typed array — must be deep-copied (writing to clone shouldn't affect original)
const orig = new Uint8Array([1, 2, 3]);
const cloned = cloneValue(orig);
assert(cloned instanceof Uint8Array, 'Uint8Array clone is Uint8Array');
assert(cloned !== orig, 'Uint8Array is not same reference');
cloned[0] = 99;
assert(orig[0] === 1, 'mutating clone does not affect original');

// Float32Array
const fl = new Float32Array([1.5, 2.5]);
const flClone = cloneValue(fl);
assert(flClone instanceof Float32Array, 'Float32Array preserves type');
assert(flClone[0] === 1.5 && flClone[1] === 2.5, 'Float32Array values preserved');

// ArrayBuffer
const ab = new ArrayBuffer(8);
new Uint8Array(ab)[0] = 42;
const abClone = cloneValue(ab);
assert(abClone instanceof ArrayBuffer, 'ArrayBuffer clone is ArrayBuffer');
assert(abClone !== ab, 'ArrayBuffer is a new instance');

// Array
const arr = [1, 2, [3, 4]];
const arrClone = cloneValue(arr);
assert(Array.isArray(arrClone), 'Array clone is array');
assert(arrClone !== arr, 'Array clone is new reference');
assert(arrClone[2] !== arr[2], 'nested array is also cloned');
assert(arrClone[2][0] === 3, 'nested values preserved');

// Plain object
const obj = { a: 1, b: { c: 2 } };
const objClone = cloneValue(obj);
assert(objClone !== obj, 'object clone is new reference');
assert(objClone.a === 1, 'shallow values preserved');
assert(objClone.b !== obj.b, 'nested object is deep-cloned');
assert(objClone.b.c === 2, 'nested values preserved');

// WebGL handle-like (has constructor name starting with WebGL) — should be kept by reference
class WebGLTexture { constructor() { this.id = 1; } }
const tex = new WebGLTexture();
const texClone = cloneValue(tex);
assert(texClone === tex, 'WebGL handle kept by reference');

// ── formatBytes ────────────────────────────────────────────────────────
assert(formatBytes(0) === '0 B', '0 bytes formats correctly');
assert(formatBytes(512) === '512 B', '512 bytes formats correctly');
assert(formatBytes(1024).includes('KB') || formatBytes(1024).includes('K'), '1024 formats with K');
assert(formatBytes(1024 * 1024).includes('M'), '1MB formats with M');

// ── now ────────────────────────────────────────────────────────────────
const t1 = now();
const t2 = now();
assert(typeof t1 === 'number', 'now returns a number');
assert(t2 >= t1, 'monotonically increasing');

// ── isWebGL2 ───────────────────────────────────────────────────────────
// Without an actual GL context we can only test the negative cases
assert(isWebGL2(null) === false || isWebGL2(null) === undefined, 'null is not WebGL2');
assert(!isWebGL2({}), 'plain object is not WebGL2');

// isWebGL2 uses instanceof — stub the class and create an instance
globalThis.WebGL2RenderingContext = globalThis.WebGL2RenderingContext || class WebGL2RenderingContext {};
const webgl2Like = new globalThis.WebGL2RenderingContext();
assert(isWebGL2(webgl2Like) === true, 'WebGL2RenderingContext instance detected');

// ── internalCanvases ──────────────────────────────────────────────────
assert(internalCanvases instanceof WeakSet, 'internalCanvases is a WeakSet');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
