// FrameSerializer — save/load captured frames as JSON.
// Resource handles are replaced with { __res: type, id } placeholders;
// typed arrays become { __tarr: Uint8Array, base64: "..." }.
// On import, placeholders resolve to reconstructed "imported" resources
// that expose the same shape as TrackedBuffer/Texture/etc. (read-only).

const SCHEMA_VERSION = 1;

function uint8ToBase64(u8) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(s);
}

function base64ToUint8(b64) {
  const binary = atob(b64);
  const u8 = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) u8[i] = binary.charCodeAt(i);
  return u8;
}

/** Convert a captured value into a JSON-safe shape. */
function encodeValue(v, seen) {
  if (v == null) return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') return v;
  if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
    return {
      __tarr: v.constructor.name,
      b64: uint8ToBase64(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)),
      length: v.length,
    };
  }
  if (Array.isArray(v)) return v.map((x) => encodeValue(x, seen));
  // Tracked resource objects
  if (v.type && typeof v.getName === 'function') {
    return { __res: v.type, id: v.id };
  }
  if (v.trackedObject) {
    return { __res: v.trackedObject.type, id: v.trackedObject.id };
  }
  if (v.sourceProgram && v.sourceUniformName) {
    return { __uloc: true, program: v.sourceProgram.id, name: v.sourceUniformName };
  }
  // WebGL handle without tracked — skip
  if (v.constructor?.name?.startsWith('WebGL')) return { __webgl: v.constructor.name };
  if (v instanceof HTMLImageElement) return { __img: v.src };
  if (v instanceof HTMLVideoElement) return { __video: v.currentSrc };
  if (v instanceof HTMLCanvasElement) {
    try { return { __canvas: v.toDataURL('image/png') }; } catch { return { __canvas: null }; }
  }
  // Plain object
  if (seen.has(v)) return { __cycle: true };
  seen.add(v);
  const out = {};
  for (const k of Object.keys(v)) {
    try { out[k] = encodeValue(v[k], seen); } catch {}
  }
  return out;
}

function decodeValue(v, resources) {
  if (v == null) return v;
  if (typeof v !== 'object') return v;
  if (v.__tarr) {
    const bytes = base64ToUint8(v.b64);
    const Ctor = globalThis[v.__tarr];
    if (Ctor) return new Ctor(bytes.buffer, bytes.byteOffset, v.length);
    return bytes;
  }
  if (v.__res) return resources[v.__res + ':' + v.id] || { id: v.id, type: v.__res, getName: () => `[${v.__res} ${v.id}]` };
  if (v.__uloc) return { sourceProgram: resources['Program:' + v.program], sourceUniformName: v.name };
  if (v.__webgl) return null;
  if (v.__img) { const img = new Image(); img.src = v.__img; return img; }
  if (v.__canvas) { const img = new Image(); img.src = v.__canvas; return img; }
  if (Array.isArray(v)) return v.map((x) => decodeValue(x, resources));
  const out = {};
  for (const k of Object.keys(v)) out[k] = decodeValue(v[k], resources);
  return out;
}

/**
 * Serialize a captured Frame (+ its resourceVersions) to a plain JSON object
 * ready for JSON.stringify.
 */
export function serializeFrame(frame) {
  const seen = new WeakSet();

  // Resources: dump each tracked resource's current version parameters
  const resources = [];
  if (frame.resourceVersions) {
    for (const rv of frame.resourceVersions) {
      const r = rv.resource;
      const v = rv.value;
      resources.push({
        type: r.type,
        id: r.id,
        name: r.getName(),
        parameters: encodeValue(v.parameters || {}, seen),
        calls: (v.calls || []).map((c) => ({ name: c.name, args: encodeValue(Array.from(c.args), seen) })),
        attribInfos: r.attribInfos ? encodeValue(r.attribInfos, seen) : undefined,
        uniformInfos: r.uniformInfos ? encodeValue(r.uniformInfos, seen) : undefined,
      });
    }
  }

  // Calls
  const calls = frame.calls.map((c) => ({
    ordinal: c.ordinal,
    name: c.name,
    args: encodeValue(Array.from(c.args), seen),
    duration: c.duration,
    error: c.error || 0,
    result: encodeValue(c.result, seen),
    isRedundant: c.isRedundant,
    stack: c.stack || null,
  }));

  // State snapshots
  const encodeState = (s) => {
    if (!s) return null;
    return {
      parameters: encodeValue(s.parameters || {}, seen),
      attribs: s.attribs ? encodeValue(s.attribs, seen) : null,
      textureBindings: s.textureBindings ? encodeValue(s.textureBindings, seen) : null,
    };
  };

  // Screenshot as data URL
  let screenshotURL = null;
  if (frame.screenshot) {
    try { screenshotURL = frame.screenshot.toDataURL('image/png'); } catch {}
  }

  return {
    __gli_export: true,
    version: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    frame: {
      frameNumber: frame.frameNumber,
      canvasInfo: frame.canvasInfo,
      calls,
      resources,
      initialState: encodeState(frame.initialState),
      endState: encodeState(frame.endState),
      screenshot: screenshotURL,
    },
  };
}

/** Rebuild a Frame-shaped object from a JSON payload. */
export function deserializeFrame(json) {
  if (!json || !json.__gli_export) throw new Error('Not a valid WebGL Developer Tool export');
  const data = json.frame;

  // 1. Rebuild resource stubs (read-only) keyed by type:id
  const resources = {};
  const resourceList = [];
  for (const r of data.resources || []) {
    const stub = {
      type: r.type,
      id: r.id,
      status: 0,
      _name: r.name,
      getName() { return this._name || `[${this.type} ${this.id}]`; },
      currentVersion: {
        parameters: {},
        calls: (r.calls || []).map((c) => ({ name: c.name, args: [] })),
      },
      attribInfos: r.attribInfos || [],
      uniformInfos: r.uniformInfos || [],
      mirror: { gl: null, target: null, version: null },
      target: null,
      imported: true,
    };
    resources[r.type + ':' + r.id] = stub;
    resourceList.push({ resource: stub, stubData: r });
  }

  // 2. Resolve parameters and call args now that all resources exist
  for (const { resource, stubData } of resourceList) {
    resource.currentVersion.parameters = decodeValue(stubData.parameters || {}, resources);
    resource.currentVersion.calls = (stubData.calls || []).map((c) => ({
      name: c.name,
      args: decodeValue(c.args || [], resources),
    }));
    // Also rehydrate vertexShader/fragmentShader refs to actual stub objects
    const p = resource.currentVersion.parameters;
    if (p.vertexShader && p.vertexShader.id != null && p.vertexShader.type) {
      p.vertexShader = resources[p.vertexShader.type + ':' + p.vertexShader.id] || p.vertexShader;
    }
    if (p.fragmentShader && p.fragmentShader.id != null && p.fragmentShader.type) {
      p.fragmentShader = resources[p.fragmentShader.type + ':' + p.fragmentShader.id] || p.fragmentShader;
    }
  }

  // 3. Rebuild calls
  const calls = (data.calls || []).map((c) => ({
    ordinal: c.ordinal,
    name: c.name,
    args: decodeValue(c.args || [], resources),
    duration: c.duration || 0,
    error: c.error || 0,
    result: decodeValue(c.result, resources),
    isRedundant: !!c.isRedundant,
    stack: c.stack || null,
  }));

  // 4. Rebuild state snapshots
  const decState = (s) => s ? {
    parameters: decodeValue(s.parameters || {}, resources),
    attribs: s.attribs ? decodeValue(s.attribs, resources) : null,
    textureBindings: s.textureBindings ? decodeValue(s.textureBindings, resources) : null,
  } : null;

  // 5. Rebuild screenshot
  let screenshot = null;
  if (data.screenshot) {
    const canvas = document.createElement('canvas');
    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d').drawImage(img, 0, 0);
    };
    img.src = data.screenshot;
    screenshot = canvas;
    // Set dimensions immediately in case the image was a data URL
    try {
      const m = data.screenshot.match(/data:image\/[^;]+;base64,(.*)/);
      if (m) {
        // Parse PNG IHDR (bytes 16..24 = width, height)
        const b = atob(m[1]);
        const w = (b.charCodeAt(16) << 24) | (b.charCodeAt(17) << 16) | (b.charCodeAt(18) << 8) | b.charCodeAt(19);
        const h = (b.charCodeAt(20) << 24) | (b.charCodeAt(21) << 16) | (b.charCodeAt(22) << 8) | b.charCodeAt(23);
        canvas.width = w; canvas.height = h;
      }
    } catch {}
  }

  return {
    frameNumber: data.frameNumber,
    canvasInfo: data.canvasInfo,
    calls,
    resourceVersions: resourceList.map(({ resource }) => ({
      resource,
      value: resource.currentVersion,
    })),
    initialState: decState(data.initialState),
    endState: decState(data.endState),
    screenshot,
    uniformValues: [], // replay not supported for imported frames
    imported: true,
  };
}
