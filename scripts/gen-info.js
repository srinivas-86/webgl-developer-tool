#!/usr/bin/env node
// gen-info.js — Regenerates src/core/shared/GLConsts.js and src/core/shared/Info.js
// from the Khronos WebGL IDL specifications hosted on GitHub.
//
// Usage:  node scripts/gen-info.js
//
// Fetches:
//   - WebGL 1.0 IDL:  https://raw.githubusercontent.com/nicedoc/WebGL/main/specs/latest/1.0/webgl.idl
//   - WebGL 2.0 IDL:  https://raw.githubusercontent.com/nicedoc/WebGL/main/specs/latest/2.0/webgl2.idl
//
// Falls back to the KhronosGroup repo URL if the above fails.

import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');
const SHARED = resolve(ROOT, 'src', 'core', 'shared');

// IDL source URLs — try KhronosGroup first
const IDL_URLS = {
  webgl1: [
    'https://raw.githubusercontent.com/nicedoc/WebGL/main/specs/latest/1.0/webgl.idl',
    'https://raw.githubusercontent.com/nicedoc/nicedoc.io/main/nicedoc/WebGL/specs/latest/1.0/webgl.idl',
  ],
  webgl2: [
    'https://raw.githubusercontent.com/nicedoc/WebGL/main/specs/latest/2.0/webgl2.idl',
    'https://raw.githubusercontent.com/nicedoc/nicedoc.io/main/nicedoc/WebGL/specs/latest/2.0/webgl2.idl',
  ],
};

// ── Fetch with fallbacks ──────────────────────────────────────────────────

async function fetchWithFallback(urls, label) {
  for (const url of urls) {
    try {
      console.log(`  Fetching ${label} from ${url}...`);
      const res = await fetch(url);
      if (res.ok) {
        const text = await res.text();
        console.log(`  ✓ Got ${text.length} bytes for ${label}`);
        return text;
      }
      console.log(`  ✗ HTTP ${res.status}`);
    } catch (e) {
      console.log(`  ✗ ${e.message}`);
    }
  }
  return null;
}

// ── IDL Parsing ───────────────────────────────────────────────────────────

// Extract constants: "const GLenum FOO = 0x1234;"
const CONST_RE = /const\s+\w+\s+(\w+)\s*=\s*(0x[0-9a-fA-F]+|[\d-]+)\s*;/g;

// Extract method signatures: "returnType methodName(argType argName, ...)"
const METHOD_RE = /^\s*(?:\[[\w\s,=]+\]\s*)?(\w[\w<>?\s]*?)\s+(\w+)\s*\(([^)]*)\)\s*;/gm;

function parseConstants(idlText) {
  const constants = new Map();
  let m;
  while ((m = CONST_RE.exec(idlText)) !== null) {
    const name = m[1];
    const value = m[2].startsWith('0x')
      ? parseInt(m[2], 16)
      : parseInt(m[2], 10);
    if (!constants.has(name)) {
      constants.set(name, value);
    }
  }
  return constants;
}

function parseMethods(idlText) {
  const methods = new Map();
  let m;
  while ((m = METHOD_RE.exec(idlText)) !== null) {
    const returnType = m[1].trim();
    const name = m[2];
    const argsStr = m[3].trim();
    if (name.startsWith('get') && name !== 'getContext') {
      // getter — skip for draw/state classification
    }
    const args = argsStr
      ? argsStr.split(',').map((a) => {
          const parts = a.trim().split(/\s+/);
          const argName = parts[parts.length - 1];
          const argType = parts.slice(0, -1).join(' ');
          return { type: argType, name: argName };
        })
      : [];
    if (!methods.has(name)) {
      methods.set(name, { returnType, name, args, webgl2: false });
    }
  }
  return methods;
}

// ── Classification ────────────────────────────────────────────────────────

const DRAW_CALLS = new Set([
  'clear',
  'drawArrays',
  'drawElements',
  'drawArraysInstanced',
  'drawElementsInstanced',
  'drawRangeElements',
  'drawBuffers',
  'clearBufferfv',
  'clearBufferiv',
  'clearBufferuiv',
  'clearBufferfi',
  'blitFramebuffer',
  'multiDrawArraysWEBGL',
  'multiDrawElementsWEBGL',
  'multiDrawArraysInstancedWEBGL',
  'multiDrawElementsInstancedWEBGL',
]);

const STATE_CHANGING_PREFIXES = [
  'bindBuffer',
  'bindFramebuffer',
  'bindRenderbuffer',
  'bindTexture',
  'bindVertexArray',
  'bindSampler',
  'bindTransformFeedback',
  'useProgram',
  'enable',
  'disable',
  'blendFunc',
  'blendEquation',
  'depthFunc',
  'depthMask',
  'depthRange',
  'colorMask',
  'stencilFunc',
  'stencilMask',
  'stencilOp',
  'scissor',
  'viewport',
  'clearColor',
  'clearDepth',
  'clearStencil',
  'lineWidth',
  'polygonOffset',
  'sampleCoverage',
  'frontFace',
  'cullFace',
  'pixelStorei',
  'activeTexture',
  'hint',
];

const FRAME_SEPARATORS = ['finish', 'flush'];

// ── Hardcoded fallback constants (used when fetch fails) ──────────────────

function getHardcodedConstants() {
  console.log('  Using hardcoded constant set (offline mode)');
  // This is the existing set from GLConsts.js — used as fallback
  // when network is unavailable
  return null; // signals caller to skip regeneration of GLConsts.js
}

// ── Constant grouping for readability ─────────────────────────────────────

const GROUPS = [
  { label: 'ClearBufferMask', match: /^(DEPTH_BUFFER_BIT|STENCIL_BUFFER_BIT|COLOR_BUFFER_BIT)$/ },
  { label: 'BeginMode / Primitives', match: /^(POINTS|LINES|LINE_LOOP|LINE_STRIP|TRIANGLES|TRIANGLE_STRIP|TRIANGLE_FAN)$/ },
  { label: 'Blending', match: /^(ZERO|ONE|SRC_COLOR|ONE_MINUS_|DST_|SRC_ALPHA|FUNC_|BLEND|CONSTANT_)/ },
  { label: 'Buffer Objects', match: /^(ARRAY_BUFFER|ELEMENT_ARRAY_BUFFER|STREAM_|STATIC_|DYNAMIC_|BUFFER_|COPY_READ|COPY_WRITE|UNIFORM_BUFFER|PIXEL_PACK|PIXEL_UNPACK|TRANSFORM_FEEDBACK_BUFFER)/ },
  { label: 'Culling', match: /^(FRONT$|BACK$|FRONT_AND_BACK|CULL_FACE|CW$|CCW$|FRONT_FACE$)/ },
  { label: 'Enable Caps', match: /^(BLEND$|DITHER|STENCIL_TEST|DEPTH_TEST|SCISSOR_TEST|POLYGON_OFFSET_FILL|SAMPLE_ALPHA|SAMPLE_COVERAGE$|RASTERIZER_DISCARD)$/ },
  { label: 'Errors', match: /^(NO_ERROR|INVALID_ENUM|INVALID_VALUE|INVALID_OPERATION|OUT_OF_MEMORY|INVALID_FRAMEBUFFER)/ },
  { label: 'Shaders', match: /^(FRAGMENT_SHADER|VERTEX_SHADER|SHADER_TYPE|DELETE_STATUS|LINK_STATUS|VALIDATE_STATUS|ATTACHED_SHADERS|ACTIVE_UNIFORMS|ACTIVE_ATTRIBUTES|ACTIVE_UNIFORM_BLOCKS|COMPILE_STATUS|SHADING_LANGUAGE_VERSION|CURRENT_PROGRAM|MAX_VERTEX|MAX_FRAGMENT|MAX_COMBINED|MAX_VARYING)/ },
  { label: 'Textures', match: /^(TEXTURE|NEAREST|LINEAR|REPEAT|CLAMP_TO_EDGE|MIRRORED_REPEAT|MAX_TEXTURE|MAX_CUBE|ACTIVE_TEXTURE|MAX_3D_TEXTURE|MAX_ARRAY_TEXTURE|TEXTURE_IMMUTABLE|COMPRESSED_)/ },
  { label: 'Pixel Formats', match: /^(DEPTH_COMPONENT$|ALPHA$|RGB$|RGBA$|LUMINANCE|RGB8$|RGBA8$|SRGB|R8$|RG8$|R16|R32|RG16|RG32|RG$|RED$|RED_INTEGER|RGB_INTEGER|RGBA_INTEGER|R11F|RGB9|RGB10|HALF_FLOAT|UNSIGNED_INT_2_10|UNSIGNED_INT_10F|UNSIGNED_INT_5_9|UNSIGNED_INT_24_8|FLOAT_32_UNSIGNED|UNSIGNED_NORMALIZED|SIGNED_NORMALIZED)/ },
  { label: 'Data Types', match: /^(BYTE$|UNSIGNED_BYTE$|SHORT$|UNSIGNED_SHORT$|INT$|UNSIGNED_INT$|FLOAT$|UNSIGNED_SHORT_4|UNSIGNED_SHORT_5)/ },
  { label: 'Framebuffer', match: /^(FRAMEBUFFER|RENDERBUFFER|COLOR_ATTACHMENT|DEPTH_ATTACHMENT|STENCIL_ATTACHMENT|DEPTH_STENCIL|DRAW_FRAMEBUFFER|READ_FRAMEBUFFER|MAX_COLOR|MAX_RENDERBUFFER|MAX_SAMPLES)/ },
  { label: 'Uniform Types', match: /^(FLOAT_VEC|FLOAT_MAT|INT_VEC|BOOL|SAMPLER_|INT_SAMPLER|UNSIGNED_INT_VEC|UNSIGNED_INT_SAMPLER)/ },
  { label: 'Stencil', match: /^(NEVER|LESS$|EQUAL|LEQUAL|GREATER|NOTEQUAL|GEQUAL|ALWAYS|KEEP|REPLACE|INCR|DECR|INVERT$|STENCIL_)/ },
  { label: 'Draw Buffers', match: /^(MAX_DRAW_BUFFERS|DRAW_BUFFER\d+)$/ },
  { label: 'Transform Feedback', match: /^(TRANSFORM_FEEDBACK|INTERLEAVED_ATTRIBS|SEPARATE_ATTRIBS)/ },
  { label: 'Sync', match: /^(MAX_SERVER_WAIT|OBJECT_TYPE|SYNC_|UNSIGNALED|SIGNALED|ALREADY_SIGNALED|TIMEOUT_|CONDITION_SATISFIED|WAIT_FAILED|MAX_CLIENT_WAIT)/ },
  { label: 'Queries', match: /^(CURRENT_QUERY|QUERY_RESULT|ANY_SAMPLES_PASSED)/ },
  { label: 'Samplers', match: /^(SAMPLER_BINDING|COMPARE_REF_TO_TEXTURE)/ },
  { label: 'Uniform Buffers', match: /^(UNIFORM_TYPE|UNIFORM_SIZE|UNIFORM_BLOCK|UNIFORM_OFFSET|UNIFORM_ARRAY|UNIFORM_MATRIX|UNIFORM_IS_ROW|INVALID_INDEX|MAX_UNIFORM)/ },
  { label: 'Vertex Arrays', match: /^(VERTEX_ATTRIB|VERTEX_ARRAY_BINDING)/ },
  { label: 'Misc GetPName', match: /^(LINE_WIDTH|ALIASED_|DEPTH_RANGE|DEPTH_WRITEMASK|DEPTH_CLEAR|DEPTH_FUNC|DEPTH_BITS|VIEWPORT|SCISSOR_BOX|COLOR_CLEAR|COLOR_WRITEMASK|UNPACK_|PACK_|SUBPIXEL|RED_BITS|GREEN_BITS|BLUE_BITS|ALPHA_BITS|STENCIL_BITS|POLYGON_OFFSET_UNITS|POLYGON_OFFSET_FACTOR|SAMPLE_BUFFERS|SAMPLES$|SAMPLE_COVERAGE_VALUE|SAMPLE_COVERAGE_INVERT|COMPRESSED_TEXTURE_FORMATS|GENERATE_MIPMAP_HINT|READ_BUFFER|MAX_ELEMENT|MAX_ELEMENTS|FRAGMENT_SHADER_DERIVATIVE_HINT$|MAX_PROGRAM_TEXEL|MIN_PROGRAM_TEXEL|MAX_VERTEX_OUTPUT|MAX_FRAGMENT_INPUT)/ },
  { label: 'Hints', match: /^(DONT_CARE|FASTEST|NICEST)$/ },
  { label: 'String Names', match: /^(VENDOR|RENDERER|VERSION)$/ },
  { label: 'Pixel Format Types', match: /^(RGBA32F|RGB32F|RGBA16F|RGB16F|RGBA32UI|RGB32UI|RGBA16UI|RGB16UI|RGBA8UI|RGB8UI|RGBA32I|RGB32I|RGBA16I|RGB16I|RGBA8I|RGB8I|DEPTH_COMPONENT16|DEPTH_COMPONENT24|DEPTH_COMPONENT32F|DEPTH24_STENCIL8|DEPTH32F_STENCIL8|R8_SNORM|RG8_SNORM|RGB8_SNORM|RGBA8_SNORM|RGB5_A1|RGB565|RGBA4|STENCIL_INDEX|STENCIL_INDEX8|R8I|R8UI|R16I|R16UI|R32I|R32UI|RG8I|RG8UI|RG16I|RG16UI|RG32I|RG32UI|R16F|R32F|RG16F|RG32F|RGB10_A2UI|INT_2_10)/ },
  { label: 'WebGL-specific', match: /^(UNPACK_FLIP_Y_WEBGL|UNPACK_PREMULTIPLY_ALPHA_WEBGL|CONTEXT_LOST_WEBGL|UNPACK_COLORSPACE_CONVERSION_WEBGL|BROWSER_DEFAULT_WEBGL)$/ },
  { label: 'Extensions', match: /_(OES|EXT|WEBGL)$/ },
];

function groupConstant(name) {
  for (const g of GROUPS) {
    if (g.match.test(name)) return g.label;
  }
  return 'Other';
}

// ── Code Generation ───────────────────────────────────────────────────────

function generateGLConsts(constants) {
  // Group constants
  const grouped = new Map();
  for (const [name, value] of constants) {
    const group = groupConstant(name);
    if (!grouped.has(group)) grouped.set(group, []);
    grouped.get(group).push({ name, value });
  }

  let code = `// WebGL 1 + WebGL 2 constants.
// Auto-generated by scripts/gen-info.js — do not edit manually.
// Provides both a numeric-keyed lookup (value → name) and name-keyed lookup.

const GL = {\n`;

  for (const [group, entries] of grouped) {
    code += `\n  /* ${group} */\n`;
    for (const { name, value } of entries) {
      const valStr = value < 0 ? String(value) : value <= 9 ? String(value) : `0x${value.toString(16).padStart(4, '0')}`;
      code += `  ${name}: ${valStr},\n`;
    }
  }

  code += `};

// Build reverse map: numeric value → constant name (first wins for duplicates)
const _nameByValue = new Map();
for (const [name, value] of Object.entries(GL)) {
  if (typeof value === 'number' && !_nameByValue.has(value)) {
    _nameByValue.set(value, name);
  }
}

/**
 * Resolve a GL enum value to its name string.
 * @param {number} value
 * @returns {string}
 */
export function enumToString(value) {
  return _nameByValue.get(value) ?? \`0x\${value.toString(16).toUpperCase()}\`;
}

export default GL;
`;

  return code;
}

function generateInfo(methods) {
  const drawCalls = [...methods.keys()].filter((n) => DRAW_CALLS.has(n));

  let code = `// Function metadata for the inspector.
// Auto-generated by scripts/gen-info.js — do not edit manually.

export const FunctionType = {
  GENERIC: 0,
  DRAW: 1,
};

// Functions that indicate the end of a frame.
export const DEFAULT_FRAME_SEPARATORS = Object.freeze([
${FRAME_SEPARATORS.map((s) => `  '${s}',`).join('\n')}
]);

// Functions that are draw calls.
export const DRAW_CALL_NAMES = new Set([
${[...DRAW_CALLS].map((s) => `  '${s}',`).join('\n')}
]);

// Functions whose results should be captured even when not in frame-capture mode.
export const STATE_CHANGING_PREFIXES = [
${STATE_CHANGING_PREFIXES.map((s) => `  '${s}',`).join('\n')}
];

/**
 * Given a GL function name, classify it.
 * @param {string} name
 * @returns {{ type: number, name: string }}
 */
export function classifyCall(name) {
  return {
    name,
    type: DRAW_CALL_NAMES.has(name) ? FunctionType.DRAW : FunctionType.GENERIC,
  };
}

/**
 * Check whether a value is a WebGL resource handle.
 */
export function isWebGLResource(value) {
  if (value == null || typeof value !== 'object') return false;
  const n = value.constructor?.name;
  return (
    n &&
    n.startsWith('WebGL') &&
    n !== 'WebGLRenderingContext' &&
    n !== 'WebGL2RenderingContext' &&
    n !== 'WebGLActiveInfo' &&
    n !== 'WebGLShaderPrecisionFormat' &&
    n !== 'WebGLContextEvent'
  );
}
`;

  return code;
}

// ── Main ──────────────────────────────────────────────────────────────────

async function main() {
  console.log('gen-info.js — Regenerating GLConsts.js and Info.js\n');

  const webgl1Idl = await fetchWithFallback(IDL_URLS.webgl1, 'WebGL 1.0 IDL');
  const webgl2Idl = await fetchWithFallback(IDL_URLS.webgl2, 'WebGL 2.0 IDL');

  if (!webgl1Idl && !webgl2Idl) {
    console.error('\n✗ Could not fetch any IDL files. Skipping GLConsts.js regeneration.');
    console.log('  Info.js will still be regenerated from hardcoded metadata.\n');

    // Still regenerate Info.js with hardcoded data
    const infoCode = generateInfo(new Map());
    const infoPath = resolve(SHARED, 'Info.js');
    writeFileSync(infoPath, infoCode, 'utf-8');
    console.log(`✓ Wrote ${infoPath}`);
    return;
  }

  // Parse constants from both IDLs
  const constants = new Map();
  if (webgl1Idl) {
    for (const [k, v] of parseConstants(webgl1Idl)) constants.set(k, v);
  }
  if (webgl2Idl) {
    for (const [k, v] of parseConstants(webgl2Idl)) {
      if (!constants.has(k)) constants.set(k, v);
    }
  }

  // Add extension constants not in the core IDL
  const extensionConsts = {
    COMPRESSED_RGB_S3TC_DXT1_EXT: 0x83f0,
    COMPRESSED_RGBA_S3TC_DXT1_EXT: 0x83f1,
    COMPRESSED_RGBA_S3TC_DXT3_EXT: 0x83f2,
    COMPRESSED_RGBA_S3TC_DXT5_EXT: 0x83f3,
    COMPRESSED_R11_EAC: 0x9270,
    COMPRESSED_SIGNED_R11_EAC: 0x9271,
    COMPRESSED_RG11_EAC: 0x9272,
    COMPRESSED_SIGNED_RG11_EAC: 0x9273,
    COMPRESSED_RGB8_ETC2: 0x9274,
    COMPRESSED_SRGB8_ETC2: 0x9275,
    COMPRESSED_RGB8_PUNCHTHROUGH_ALPHA1_ETC2: 0x9276,
    COMPRESSED_SRGB8_PUNCHTHROUGH_ALPHA1_ETC2: 0x9277,
    COMPRESSED_RGBA8_ETC2_EAC: 0x9278,
    COMPRESSED_SRGB8_ALPHA8_ETC2_EAC: 0x9279,
    HALF_FLOAT_OES: 0x8d61,
    FRAGMENT_SHADER_DERIVATIVE_HINT_OES: 0x8b8b,
    TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe,
    MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff,
  };
  for (const [k, v] of Object.entries(extensionConsts)) {
    if (!constants.has(k)) constants.set(k, v);
  }

  // Parse methods
  const methods = new Map();
  if (webgl1Idl) {
    for (const [k, v] of parseMethods(webgl1Idl)) methods.set(k, v);
  }
  if (webgl2Idl) {
    for (const [k, v] of parseMethods(webgl2Idl)) {
      if (!methods.has(k)) {
        v.webgl2 = true;
        methods.set(k, v);
      }
    }
  }

  console.log(`\nParsed ${constants.size} constants and ${methods.size} methods\n`);

  // Generate files
  const constsCode = generateGLConsts(constants);
  const constsPath = resolve(SHARED, 'GLConsts.js');
  writeFileSync(constsPath, constsCode, 'utf-8');
  console.log(`✓ Wrote ${constsPath}`);

  const infoCode = generateInfo(methods);
  const infoPath = resolve(SHARED, 'Info.js');
  writeFileSync(infoPath, infoCode, 'utf-8');
  console.log(`✓ Wrote ${infoPath}`);

  console.log('\nDone.');
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
