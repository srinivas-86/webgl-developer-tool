// ResourceVersion — snapshot of a resource's state at a point in time.

export class ResourceVersion {
  constructor() {
    this.versionNumber = 0;
    this.parameters = {};
    this.calls = [];
    this.extras = {};
  }

  clone() {
    const v = new ResourceVersion();
    v.versionNumber = this.versionNumber;
    v.parameters = { ...this.parameters };
    v.calls = this.calls.slice();
    v.extras = { ...this.extras };
    return v;
  }

  setParameters(params) {
    Object.assign(this.parameters, params);
  }

  pushCall(name, args) {
    this.calls.push({ name, args: Array.from(args) });
  }
}
