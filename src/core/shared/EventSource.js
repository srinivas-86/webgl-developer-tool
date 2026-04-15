// Lightweight synchronous pub/sub used throughout the inspector.
// Ported from upstream core/shared/EventSource.js.
export class EventSource {
  /**
   * @param {string} name - for debugging
   */
  constructor(name = 'event') {
    this.name = name;
    /** @type {Array<{fn: Function, scope: any}>} */
    this._listeners = [];
    this._deferred = null;
  }

  addListener(scope, fn) {
    this._listeners.push({ fn, scope });
  }

  removeListener(scope, fn) {
    this._listeners = this._listeners.filter((l) => !(l.fn === fn && l.scope === scope));
  }

  removeAllListeners() {
    this._listeners.length = 0;
  }

  fire(...args) {
    // Copy so re-entrant add/remove during fire is safe.
    const listeners = this._listeners.slice();
    for (const { fn, scope } of listeners) {
      try {
        fn.apply(scope, args);
      } catch (err) {
        console.error(`[gli] listener for "${this.name}" threw:`, err);
      }
    }
  }

  /**
   * Coalesce many fires in the same tick into one.
   */
  fireDeferred(...args) {
    if (this._deferred) return;
    this._deferred = args;
    queueMicrotask(() => {
      const a = this._deferred;
      this._deferred = null;
      this.fire(...a);
    });
  }
}
