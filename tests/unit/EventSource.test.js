// Basic unit tests for EventSource.
// Run with: node tests/unit/EventSource.test.js

import { EventSource } from '../../src/core/shared/EventSource.js';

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

console.log('EventSource');

console.log('  subscribe and fire:');
{
  const es = new EventSource('test');
  let received = null;
  es.addListener(null, (data) => { received = data; });
  es.fire(42);
  assert(received === 42, 'listener receives fired value');
}

console.log('  multiple listeners:');
{
  const es = new EventSource('test');
  let count = 0;
  es.addListener(null, () => { count++; });
  es.addListener(null, () => { count++; });
  es.fire('x');
  assert(count === 2, 'both listeners called');
}

console.log('  removeListener:');
{
  const es = new EventSource('test');
  let count = 0;
  const cb = () => { count++; };
  const token = es.addListener(null, cb);
  es.fire('a');
  es.removeListener(null, cb);
  es.fire('b');
  assert(count === 1, 'listener not called after removal');
}

console.log(`\n${passed + failed} tests, ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
