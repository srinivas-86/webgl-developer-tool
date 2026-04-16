// Basic unit tests for RedundancyChecker.
// Run with: node tests/unit/RedundancyChecker.test.js

import { RedundancyChecker } from '../../src/core/replay/RedundancyChecker.js';
import GL from '../../src/core/shared/GLConsts.js';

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

// ── Test: basic redundancy detection ──────────────────────────────────────

console.log('RedundancyChecker');
console.log('  basic redundancy detection:');
{
  const rc = new RedundancyChecker();

  // First call sets state — not redundant
  assert(!rc.processCall('depthFunc', [GL.LESS]), 'first depthFunc(LESS) is not redundant');

  // Same call again — redundant
  assert(rc.processCall('depthFunc', [GL.LESS]), 'second depthFunc(LESS) is redundant');

  // Different value — not redundant
  assert(!rc.processCall('depthFunc', [GL.LEQUAL]), 'depthFunc(LEQUAL) is not redundant');

  // Same new value — redundant
  assert(rc.processCall('depthFunc', [GL.LEQUAL]), 'second depthFunc(LEQUAL) is redundant');
}

// ── Test: enable/disable tracking ─────────────────────────────────────────

console.log('  enable/disable tracking:');
{
  const rc = new RedundancyChecker();

  assert(!rc.processCall('enable', [GL.DEPTH_TEST]), 'enable(DEPTH_TEST) not redundant');
  assert(rc.processCall('enable', [GL.DEPTH_TEST]), 'enable(DEPTH_TEST) again is redundant');
  assert(!rc.processCall('disable', [GL.DEPTH_TEST]), 'disable(DEPTH_TEST) not redundant');
  assert(rc.processCall('disable', [GL.DEPTH_TEST]), 'disable(DEPTH_TEST) again is redundant');
}

// ── Test: texture binding with active texture ─────────────────────────────

console.log('  texture binding with active texture unit:');
{
  const rc = new RedundancyChecker();
  const tex1 = { id: 1 };
  const tex2 = { id: 2 };

  rc.processCall('activeTexture', [GL.TEXTURE0]);
  assert(!rc.processCall('bindTexture', [GL.TEXTURE_2D, tex1]), 'bind tex1 to unit 0');
  assert(rc.processCall('bindTexture', [GL.TEXTURE_2D, tex1]), 'rebind tex1 to unit 0 is redundant');

  rc.processCall('activeTexture', [GL.TEXTURE1]);
  assert(!rc.processCall('bindTexture', [GL.TEXTURE_2D, tex1]), 'bind tex1 to unit 1 is NOT redundant');

  rc.processCall('activeTexture', [GL.TEXTURE0]);
  assert(rc.processCall('bindTexture', [GL.TEXTURE_2D, tex1]), 'tex1 on unit 0 still cached');
  assert(!rc.processCall('bindTexture', [GL.TEXTURE_2D, tex2]), 'bind tex2 to unit 0 not redundant');
}

// ── Test: blend func separate ─────────────────────────────────────────────

console.log('  blendFuncSeparate:');
{
  const rc = new RedundancyChecker();

  assert(!rc.processCall('blendFuncSeparate', [GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ZERO]),
    'first blendFuncSeparate not redundant');
  assert(rc.processCall('blendFuncSeparate', [GL.SRC_ALPHA, GL.ONE_MINUS_SRC_ALPHA, GL.ONE, GL.ZERO]),
    'same blendFuncSeparate is redundant');
  assert(!rc.processCall('blendFunc', [GL.ONE, GL.ONE]),
    'blendFunc(ONE,ONE) changes all 4 values');
}

// ── Test: array-valued state (viewport) ───────────────────────────────────

console.log('  array-valued state:');
{
  const rc = new RedundancyChecker();

  assert(!rc.processCall('viewport', [0, 0, 640, 480]), 'first viewport not redundant');
  assert(rc.processCall('viewport', [0, 0, 640, 480]), 'same viewport is redundant');
  assert(!rc.processCall('viewport', [0, 0, 800, 600]), 'different viewport not redundant');
}

// ── Test: stencil func separate ───────────────────────────────────────────

console.log('  stencilFuncSeparate:');
{
  const rc = new RedundancyChecker();

  assert(!rc.processCall('stencilFunc', [GL.ALWAYS, 0, 0xffffffff]),
    'stencilFunc sets front+back');
  assert(rc.processCall('stencilFuncSeparate', [GL.FRONT, GL.ALWAYS, 0, 0xffffffff]),
    'stencilFuncSeparate FRONT matches cached');
  assert(!rc.processCall('stencilFuncSeparate', [GL.FRONT, GL.LESS, 1, 0xff]),
    'stencilFuncSeparate FRONT with different values');
}

// ── Test: stats ───────────────────────────────────────────────────────────

console.log('  stats:');
{
  const rc = new RedundancyChecker();
  rc.processCall('depthFunc', [GL.LESS]);
  rc.processCall('depthFunc', [GL.LESS]);
  rc.processCall('depthFunc', [GL.LEQUAL]);
  const stats = rc.getStats();
  assert(stats.totalCalls === 3, `totalCalls is 3 (got ${stats.totalCalls})`);
  assert(stats.redundantCalls === 1, `redundantCalls is 1 (got ${stats.redundantCalls})`);
  assert(stats.percentage === '33.3', `percentage is 33.3 (got ${stats.percentage})`);
}

// ── Test: unknown calls are not redundant ─────────────────────────────────

console.log('  unknown calls:');
{
  const rc = new RedundancyChecker();
  assert(!rc.processCall('drawArrays', [GL.TRIANGLES, 0, 3]), 'drawArrays is never redundant');
  assert(!rc.processCall('drawArrays', [GL.TRIANGLES, 0, 3]), 'drawArrays again still not redundant');
}

// ── Summary ───────────────────────────────────────────────────────────────

console.log(`\n${passed + failed} tests, ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
