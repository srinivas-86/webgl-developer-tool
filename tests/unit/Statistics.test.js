// Tests for Statistics — per-frame call counts etc.
import { Statistics } from '../../src/core/host/Statistics.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('Statistics');

const stats = new Statistics();
assert(stats.callsPerFrame, 'has callsPerFrame counter');
assert(stats.callsPerFrame.value === 0, 'callsPerFrame starts at 0');

// Counter can increment
stats.callsPerFrame.value++;
stats.callsPerFrame.value++;
assert(stats.callsPerFrame.value === 2, 'counter can be incremented');

// beginFrame resets per-frame counters
stats.beginFrame();
assert(stats.callsPerFrame.value === 0, 'beginFrame resets callsPerFrame');

// endFrame should record/accumulate — just verify it runs without error
stats.callsPerFrame.value = 100;
stats.endFrame();
assert(true, 'endFrame runs without error');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
