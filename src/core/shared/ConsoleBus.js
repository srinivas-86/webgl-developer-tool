// ConsoleBus — message log consumed by the Console tab.
// Captures ONLY:
//  - GL errors emitted by CaptureContext (per GL call)
//  - Inspector-originated info / warn messages (explicitly logged)
// Each entry: { id, time, level, source, message, callName?, codeName? }

import { EventSource } from './EventSource.js';

const MAX_ENTRIES = 5000;
let _nextId = 1;

export const messageLogged = new EventSource('messageLogged');
export const log = [];

function push(entry) {
  entry.id = _nextId++;
  entry.time = performance.now();
  log.push(entry);
  if (log.length > MAX_ENTRIES) log.shift();
  messageLogged.fire(entry);
}

function formatArgs(args) {
  if (!args) return '';
  return Array.from(args).slice(0, 4).map((a) => {
    if (a == null) return String(a);
    if (typeof a === 'number') return String(a);
    if (a?.getName) return a.getName();
    if (a?.trackedObject) return a.trackedObject.getName();
    if (ArrayBuffer.isView(a)) return `${a.constructor.name}(${a.length})`;
    return typeof a;
  }).join(', ') + (args.length > 4 ? ', …' : '');
}

/** Log a GL error (called by CaptureContext after gl.getError). */
export function logGLError(code, codeName, callName, args) {
  push({
    level: 'error',
    source: 'gl',
    message: `${codeName} from ${callName}(${formatArgs(args)})`,
    callName,
    code,
    codeName,
  });
}

/** Log an inspector info message. */
export function logInfo(source, message) {
  push({ level: 'info', source: source || 'gli', message: String(message) });
}

/** Log an inspector warning. */
export function logWarn(source, message) {
  push({ level: 'warn', source: source || 'gli', message: String(message) });
}

/** Clear all entries (used by the Console tab's Clear button). */
export function clearLog() {
  log.length = 0;
  messageLogged.fire({ cleared: true });
}
