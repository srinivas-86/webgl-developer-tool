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

// Regex to parse a V8 or SpiderMonkey/WebKit stack frame into its parts.
const FRAME_RE = /^(?:\s*at\s+)?(?:(?<fn>[^()@]+?)\s*[@(])?(?<url>(?:https?|file|blob|webpack):\/\/[^\s)]+?|[^\s)]+?):(?<line>\d+):(?<col>\d+)\)?$/;

// Any stack-line URL matching this is an inspector-internal frame — we skip
// past them so the link points at USER code.
const INTERNAL_RE = /\/src\/core\/(host|replay|shared|ui)\/|\/gli\.js|\/embed\.js|wrapFunction|ConsoleBus/;

/**
 * Walk a stack string, return the first non-internal frame's
 * { fn, url, line, col } — or null if the user's code can't be identified.
 */
function firstUserFrame(stackStr) {
  if (!stackStr) return null;
  const lines = stackStr.split('\n').map((s) => s.trim()).filter(Boolean);
  for (const raw of lines) {
    if (raw === 'Error' || raw.startsWith('Error:')) continue;
    const m = raw.match(FRAME_RE);
    if (!m) continue;
    if (INTERNAL_RE.test(m.groups.url)) continue;
    return {
      fn: (m.groups.fn || '(anonymous)').trim(),
      url: m.groups.url,
      line: m.groups.line,
      col: m.groups.col,
    };
  }
  return null;
}

/** Log a GL error (called by CaptureContext after gl.getError). */
export function logGLError(code, codeName, callName, args) {
  let userFrame = null;
  try {
    const stack = new Error().stack;
    userFrame = firstUserFrame(stack);
  } catch { /* ignore */ }

  push({
    level: 'error',
    source: 'gl',
    message: `${codeName} from ${callName}(${formatArgs(args)})`,
    callName,
    code,
    codeName,
    userFrame,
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
