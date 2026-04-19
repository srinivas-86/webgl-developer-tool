// Tests for ResourceVersion — per-resource snapshot of state and call history.
import { ResourceVersion } from '../../src/core/host/ResourceVersion.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('ResourceVersion');

// Construction
const rv = new ResourceVersion();
assert(rv.versionNumber === 0, 'starts at version 0');
assert(typeof rv.parameters === 'object', 'has parameters object');
assert(Array.isArray(rv.calls), 'has calls array');
assert(rv.calls.length === 0, 'calls starts empty');

// setParameters merges, doesn't replace
rv.setParameters({ width: 64, height: 64 });
assert(rv.parameters.width === 64 && rv.parameters.height === 64, 'setParameters stores values');
rv.setParameters({ format: 'RGBA' });
assert(rv.parameters.width === 64, 'old param preserved');
assert(rv.parameters.format === 'RGBA', 'new param added');

// setParameters overwrites on same key
rv.setParameters({ width: 128 });
assert(rv.parameters.width === 128, 'setParameters overwrites on same key');

// pushCall
rv.pushCall('texImage2D', [1, 2, 3]);
assert(rv.calls.length === 1, 'pushCall adds an entry');
assert(rv.calls[0].name === 'texImage2D', 'call name stored');
assert(Array.isArray(rv.calls[0].args), 'args is an array');
assert(rv.calls[0].args[0] === 1 && rv.calls[0].args[2] === 3, 'args values stored');

// clone creates an independent copy
rv.pushCall('bindTexture', ['TEXTURE_2D', 'tex']);
const cloned = rv.clone();
assert(cloned !== rv, 'clone is a new object');
assert(cloned.parameters !== rv.parameters, 'clone has own parameters object');
assert(cloned.parameters.width === 128, 'parameters copied');
assert(cloned.calls.length === 2, 'calls copied');
cloned.pushCall('newcall', []);
assert(rv.calls.length === 2 && cloned.calls.length === 3, 'mutating clone does not affect original');

// Parameters are shallow-copied, mutating a shallow key on clone should not affect original
cloned.setParameters({ width: 256 });
assert(rv.parameters.width === 128, 'mutating clone parameters does not affect original');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
