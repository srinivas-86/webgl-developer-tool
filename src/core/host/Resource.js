// Resource — base class for tracked WebGL resources.
// Ported from upstream core/host/Resource.js, modernized to ESM.

import { EventSource } from '../shared/EventSource.js';
import { ResourceVersion } from './ResourceVersion.js';

let uniqueId = 0;

export class Resource {
  static ALIVE = 0;
  static DEAD = 1;

  constructor(gl, frameNumber, stack, target) {
    this.id = uniqueId++;
    this.status = Resource.ALIVE;
    this.defaultName = `res ${this.id}`;
    this.target = target;
    this.estimatedSize = 0;

    if (target) {
      target.trackedObject = this;
    }

    this.mirror = { gl: null, target: null, version: null };
    this.mirrorSets = { default: this.mirror };

    this.creationFrameNumber = frameNumber;
    this.creationStack = stack;
    this.deletionStack = null;

    this.previousVersion = null;
    this.currentVersion = new ResourceVersion();
    this.versionNumber = 0;
    this.dirty = true;
    this.cachedPreview = null;

    this.modified = new EventSource('modified');
    this.deleted = new EventSource('deleted');
  }

  getName() {
    if (this.target?.displayName) return this.target.displayName;
    // Use type-prefixed name like "[Texture 3]" if type is set
    if (this.type) return `[${this.type} ${this.id}]`;
    return this.defaultName;
  }

  setName(name) {
    if (this.target) {
      this.target.displayName = name;
      this.modified.fireDeferred(this);
    }
  }

  captureVersion() {
    this.dirty = false;
    return this.currentVersion;
  }

  markDirty(reset = false) {
    if (!this.dirty) {
      this.previousVersion = this.currentVersion;
      this.currentVersion = reset ? new ResourceVersion() : this.previousVersion.clone();
      this.versionNumber++;
      this.currentVersion.versionNumber = this.versionNumber;
      this.dirty = true;
      this.cachedPreview = null;
      this.modified.fireDeferred(this);
    } else {
      if (reset) {
        this.currentVersion = new ResourceVersion();
      }
      this.modified.fireDeferred(this);
    }
  }

  markDeleted(stack) {
    this.status = Resource.DEAD;
    this.deletionStack = stack;
    this.deleted.fireDeferred(this);
  }

  restoreVersion(gl, version, force = false, options = {}) {
    // Rebuild if the GL context changed, the target was disposed, the version
    // changed, or force is set. Without the target check, a dispose + re-open
    // would leave mirror.target=null but mirror.version=version and skip.
    if (force || this.mirror.version !== version || !this.mirror.target || this.mirror.gl !== gl) {
      this.disposeMirror();
      this.mirror.gl = gl;
      this.mirror.version = version;
      this.mirror.target = this.createTarget(gl, version, options);
      if (this.mirror.target) {
        this.mirror.target.trackedObject = this;
      }
    }
  }

  switchMirror(setName = 'default') {
    const oldMirror = this.mirror;
    let newMirror = this.mirrorSets[setName];
    if (oldMirror === newMirror) return;
    if (!newMirror) {
      newMirror = { gl: null, target: null, version: null };
      this.mirrorSets[setName] = newMirror;
    }
    this.mirror = newMirror;
  }

  disposeMirror() {
    // Subclasses override to delete the mirror target.
  }

  createTarget(_gl, _version, _options) {
    // Subclasses override to recreate the GL object from a version snapshot.
    return null;
  }

  getDependentResources() {
    return [];
  }
}
