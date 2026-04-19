// Tests for ConsoleBus — GL error / info / warn logging.
import { log, messageLogged, logGLError, logInfo, logWarn, clearLog } from '../../src/core/shared/ConsoleBus.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { passed++; console.log(`  ✓ ${msg}`); }
  else { failed++; console.error(`  ✗ ${msg}`); }
}

console.log('ConsoleBus');

clearLog();
assert(log.length === 0, 'log starts empty after clear');

// logInfo
logInfo('test', 'hello');
assert(log.length === 1, 'logInfo pushes one entry');
assert(log[0].level === 'info', 'entry level is info');
assert(log[0].source === 'test', 'entry source is captured');
assert(log[0].message === 'hello', 'message stored');
assert(typeof log[0].time === 'number', 'time is a number');
assert(typeof log[0].id === 'number' && log[0].id > 0, 'id is assigned');

// logWarn
logWarn('app', 'careful');
assert(log.length === 2, 'logWarn pushes');
assert(log[1].level === 'warn', 'warn level');

// logGLError
logGLError(1280, 'INVALID_ENUM', 'enable', [9999]);
assert(log.length === 3, 'logGLError pushes');
assert(log[2].level === 'error', 'error level');
assert(log[2].source === 'gl', 'source is gl');
assert(log[2].code === 1280, 'numeric code stored');
assert(log[2].codeName === 'INVALID_ENUM', 'code name stored');
assert(log[2].callName === 'enable', 'call name stored');
assert(log[2].message.includes('INVALID_ENUM'), 'message includes codeName');
assert(log[2].message.includes('enable'), 'message includes callName');

// messageLogged fires on push
let fired = 0;
const lis = { fn: () => { fired++; } };
messageLogged.addListener(lis, lis.fn);
logInfo('x', 'fireTest');
assert(fired >= 1, 'messageLogged fired on push');

// clearLog
clearLog();
assert(log.length === 0, 'clearLog empties the log');

// IDs are monotonically increasing (not reset by clear)
logInfo('t', 'one');
const firstId = log[0].id;
logInfo('t', 'two');
assert(log[1].id > firstId, 'id strictly increases');

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
