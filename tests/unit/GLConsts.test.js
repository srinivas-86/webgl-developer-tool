// Basic unit tests for GLConsts.
// Run with: node tests/unit/GLConsts.test.js

import GL, { enumToString } from '../../src/core/shared/GLConsts.js';

let passed = 0;
let failed = 0;

function assert(condition, msg) {
  if (condition) {
    passed++;
    console.log(`  ✓ ${msg}`);
  } else {
    failed++;
    console.error(`  ✗ ${msg}`);
  }
}

console.log('GLConsts');

console.log('  constant values:');
assert(GL.TRIANGLES === 0x0004, 'TRIANGLES === 0x0004');
assert(GL.DEPTH_TEST === 0x0b71, 'DEPTH_TEST === 0x0b71');
assert(GL.TEXTURE0 === 0x84c0, 'TEXTURE0 === 0x84c0');
assert(GL.UNIFORM_BUFFER === 0x8a11, 'UNIFORM_BUFFER === 0x8a11 (WebGL2)');
assert(GL.TRANSFORM_FEEDBACK === 0x8e22, 'TRANSFORM_FEEDBACK === 0x8e22 (WebGL2)');

console.log('  enumToString:');
assert(enumToString(GL.TRIANGLES) === 'TRIANGLES', 'enumToString(TRIANGLES)');
assert(enumToString(GL.DEPTH_TEST) === 'DEPTH_TEST', 'enumToString(DEPTH_TEST)');
assert(enumToString(0xdead).startsWith('0x'), 'unknown enum returns hex');

console.log('  completeness:');
assert(typeof GL.VERTEX_SHADER === 'number', 'has VERTEX_SHADER');
assert(typeof GL.FRAGMENT_SHADER === 'number', 'has FRAGMENT_SHADER');
assert(typeof GL.SYNC_GPU_COMMANDS_COMPLETE === 'number', 'has SYNC_GPU_COMMANDS_COMPLETE');
assert(typeof GL.ANY_SAMPLES_PASSED === 'number', 'has ANY_SAMPLES_PASSED');

console.log(`\n${passed + failed} tests, ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
