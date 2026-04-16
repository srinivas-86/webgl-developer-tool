// Per-frame statistics counters. Ported from upstream core/host/Statistics.js.

export class Counter {
  constructor(name) {
    this.name = name;
    this.value = 0;
  }
  reset() {
    this.value = 0;
  }
}

export class Statistics {
  constructor() {
    this.callsPerFrame = new Counter('Calls/Frame');
    this.redundantCalls = new Counter('Redundant Calls');
    this.primitiveCount = new Counter('Primitives');
    this.frameTime = new Counter('Frame Time (ms)');
    this._frameStart = 0;
  }

  beginFrame() {
    this.callsPerFrame.reset();
    this.redundantCalls.reset();
    this.primitiveCount.reset();
    this._frameStart = performance.now();
  }

  endFrame() {
    this.frameTime.value = performance.now() - this._frameStart;
  }
}
