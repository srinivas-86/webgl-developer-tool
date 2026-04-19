// Tests for Info.js — DRAW_CALL_NAMES, classifyCall, DEFAULT_FRAME_SEPARATORS
import { DRAW_CALL_NAMES, DEFAULT_FRAME_SEPARATORS, classifyCall, FunctionType } from '../../src/core/shared/Info.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('Info');

// DRAW_CALL_NAMES
assert(DRAW_CALL_NAMES instanceof Set, 'DRAW_CALL_NAMES is a Set');
assert(DRAW_CALL_NAMES.has('drawArrays'), 'includes drawArrays');
assert(DRAW_CALL_NAMES.has('drawElements'), 'includes drawElements');
assert(DRAW_CALL_NAMES.has('clear'), 'includes clear');
assert(DRAW_CALL_NAMES.has('drawArraysInstanced'), 'includes drawArraysInstanced (WebGL2)');
assert(!DRAW_CALL_NAMES.has('bindBuffer'), 'excludes bindBuffer');
assert(!DRAW_CALL_NAMES.has('getError'), 'excludes getError');

// DEFAULT_FRAME_SEPARATORS — separators that end a frame
assert(Array.isArray(DEFAULT_FRAME_SEPARATORS), 'DEFAULT_FRAME_SEPARATORS is an array');
assert(DEFAULT_FRAME_SEPARATORS.length > 0, 'has at least one separator');

// classifyCall
const draw = classifyCall('drawElements');
assert(draw.type === FunctionType.DRAW, 'drawElements classifies as DRAW');
const generic = classifyCall('bindBuffer');
assert(generic.type === FunctionType.GENERIC, 'bindBuffer classifies as GENERIC');
const clear = classifyCall('clear');
assert(clear.type === FunctionType.DRAW, 'clear classifies as DRAW');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
