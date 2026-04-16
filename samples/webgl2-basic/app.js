// WebGL2 validation sample — UBO + instancing + transform feedback
// Draws multiple colored triangles using instanced rendering,
// with a uniform buffer object for shared projection/view matrices,
// and transform feedback to capture vertex positions.

const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl2');
if (!gl) {
  document.getElementById('info').textContent = 'WebGL2 not supported';
  throw new Error('WebGL2 not supported');
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const vsSource = `#version 300 es
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec3 a_instColor;
layout(location = 2) in vec2 a_instOffset;

layout(std140) uniform Camera {
  mat4 u_projection;
  mat4 u_view;
};

out vec3 v_color;
out vec2 v_pos;

void main() {
  vec2 pos = a_position * 0.15 + a_instOffset;
  gl_Position = u_projection * u_view * vec4(pos, 0.0, 1.0);
  v_color = a_instColor;
  v_pos = pos;
}`;

const fsSource = `#version 300 es
precision mediump float;
in vec3 v_color;
out vec4 fragColor;

void main() {
  fragColor = vec4(v_color, 1.0);
}`;

// Transform-feedback shader: passes positions through and writes them out
const tfVsSource = `#version 300 es
layout(location = 0) in vec2 a_position;
layout(location = 1) in vec3 a_instColor;
layout(location = 2) in vec2 a_instOffset;

layout(std140) uniform Camera {
  mat4 u_projection;
  mat4 u_view;
};

out vec2 tf_position;
out vec3 tf_color;

void main() {
  vec2 pos = a_position * 0.15 + a_instOffset;
  gl_Position = u_projection * u_view * vec4(pos, 0.0, 1.0);
  tf_position = pos;
  tf_color = a_instColor;
}`;

const tfFsSource = `#version 300 es
precision mediump float;
out vec4 fragColor;
void main() {
  fragColor = vec4(0.0);
}`;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function compileShader(type, source) {
  const s = gl.createShader(type);
  gl.shaderSource(s, source);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.error(gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function createProgram(vs, fs, tfVaryings) {
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  if (tfVaryings) {
    gl.transformFeedbackVaryings(p, tfVaryings, gl.INTERLEAVED_ATTRIBS);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(p));
    gl.deleteProgram(p);
    return null;
  }
  return p;
}

// ---------------------------------------------------------------------------
// Programs
// ---------------------------------------------------------------------------

const mainVS = compileShader(gl.VERTEX_SHADER, vsSource);
const mainFS = compileShader(gl.FRAGMENT_SHADER, fsSource);
const mainProgram = createProgram(mainVS, mainFS);

const tfVS = compileShader(gl.VERTEX_SHADER, tfVsSource);
const tfFS = compileShader(gl.FRAGMENT_SHADER, tfFsSource);
const tfProgram = createProgram(tfVS, tfFS, ['tf_position', 'tf_color']);

// ---------------------------------------------------------------------------
// Geometry — a triangle
// ---------------------------------------------------------------------------

const triVerts = new Float32Array([
   0.0,  0.5,
  -0.433, -0.25,
   0.433, -0.25,
]);

const posBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
gl.bufferData(gl.ARRAY_BUFFER, triVerts, gl.STATIC_DRAW);

// ---------------------------------------------------------------------------
// Instance data — 7 colored triangles in a ring
// ---------------------------------------------------------------------------

const NUM_INSTANCES = 7;
const instColors = new Float32Array(NUM_INSTANCES * 3);
const instOffsets = new Float32Array(NUM_INSTANCES * 2);

for (let i = 0; i < NUM_INSTANCES; i++) {
  const hue = i / NUM_INSTANCES;
  // Simple HSV→RGB (s=1, v=1)
  const h = hue * 6;
  const c = 1, x = 1 - Math.abs(h % 2 - 1);
  let r = 0, g = 0, b = 0;
  if (h < 1) { r = c; g = x; }
  else if (h < 2) { r = x; g = c; }
  else if (h < 3) { g = c; b = x; }
  else if (h < 4) { g = x; b = c; }
  else if (h < 5) { r = x; b = c; }
  else { r = c; b = x; }
  instColors[i * 3] = r;
  instColors[i * 3 + 1] = g;
  instColors[i * 3 + 2] = b;
}

const colorBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
gl.bufferData(gl.ARRAY_BUFFER, instColors, gl.STATIC_DRAW);

const offsetBuffer = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, offsetBuffer);
gl.bufferData(gl.ARRAY_BUFFER, instOffsets, gl.DYNAMIC_DRAW);

// ---------------------------------------------------------------------------
// VAO
// ---------------------------------------------------------------------------

const vao = gl.createVertexArray();
gl.bindVertexArray(vao);

// a_position (location 0)
gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

// a_instColor (location 1) — per instance
gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
gl.enableVertexAttribArray(1);
gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
gl.vertexAttribDivisor(1, 1);

// a_instOffset (location 2) — per instance
gl.bindBuffer(gl.ARRAY_BUFFER, offsetBuffer);
gl.enableVertexAttribArray(2);
gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0);
gl.vertexAttribDivisor(2, 1);

gl.bindVertexArray(null);

// ---------------------------------------------------------------------------
// Uniform Buffer Object (Camera)
// ---------------------------------------------------------------------------

function ortho(l, r, b, t, n, f) {
  return new Float32Array([
    2/(r-l), 0, 0, 0,
    0, 2/(t-b), 0, 0,
    0, 0, -2/(f-n), 0,
    -(r+l)/(r-l), -(t+b)/(t-b), -(f+n)/(f-n), 1,
  ]);
}

function identity() {
  return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
}

const aspect = canvas.width / canvas.height;
const projMatrix = ortho(-aspect, aspect, -1, 1, -1, 1);
const viewMatrix = identity();

const uboData = new Float32Array(32); // 2 mat4s
uboData.set(projMatrix, 0);
uboData.set(viewMatrix, 16);

const ubo = gl.createBuffer();
gl.bindBuffer(gl.UNIFORM_BUFFER, ubo);
gl.bufferData(gl.UNIFORM_BUFFER, uboData, gl.DYNAMIC_DRAW);

// Bind UBO to binding point 0
const cameraBlockIndex = gl.getUniformBlockIndex(mainProgram, 'Camera');
gl.uniformBlockBinding(mainProgram, cameraBlockIndex, 0);

const tfCameraBlockIndex = gl.getUniformBlockIndex(tfProgram, 'Camera');
gl.uniformBlockBinding(tfProgram, tfCameraBlockIndex, 0);

gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, ubo);

// ---------------------------------------------------------------------------
// Transform Feedback
// ---------------------------------------------------------------------------

// Output buffer: 3 verts × (vec2 pos + vec3 color) = 3 × 5 floats per instance
// But TF captures the stream output of ALL vertices drawn
const tfOutputSize = 3 * NUM_INSTANCES * (2 + 3) * 4; // bytes
const tfBuffer = gl.createBuffer();
gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, tfBuffer);
gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, tfOutputSize, gl.DYNAMIC_READ);

const tf = gl.createTransformFeedback();
gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, tfBuffer);
gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);

// ---------------------------------------------------------------------------
// Query — count primitives written by transform feedback
// ---------------------------------------------------------------------------

const tfQuery = gl.createQuery();

// ---------------------------------------------------------------------------
// Sampler — for demonstration (not strictly needed here but exercises the path)
// ---------------------------------------------------------------------------

const sampler = gl.createSampler();
gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
// Bind to unit 0 even though we don't use textures — just to exercise the sampler path
gl.bindSampler(0, sampler);

// ---------------------------------------------------------------------------
// Render loop
// ---------------------------------------------------------------------------

let frameCount = 0;

function render(time) {
  const t = time * 0.001;
  frameCount++;

  // Update instance offsets — orbit in a ring
  for (let i = 0; i < NUM_INSTANCES; i++) {
    const angle = t + (i / NUM_INSTANCES) * Math.PI * 2;
    const radius = 0.55;
    instOffsets[i * 2] = Math.cos(angle) * radius;
    instOffsets[i * 2 + 1] = Math.sin(angle) * radius;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, offsetBuffer);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, instOffsets);

  // Viewport + clear
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.1, 0.1, 0.18, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT);

  gl.bindVertexArray(vao);

  // --- Pass 1: Transform feedback (captures positions) ---
  gl.useProgram(tfProgram);
  gl.enable(gl.RASTERIZER_DISCARD);

  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, tf);
  gl.beginTransformFeedback(gl.TRIANGLES);
  gl.beginQuery(gl.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN, tfQuery);

  gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, NUM_INSTANCES);

  gl.endQuery(gl.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN);
  gl.endTransformFeedback();
  gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);

  gl.disable(gl.RASTERIZER_DISCARD);

  // --- Pass 2: Visible render ---
  gl.useProgram(mainProgram);
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 3, NUM_INSTANCES);

  gl.bindVertexArray(null);

  // Every 120 frames, read back TF query result (async, non-blocking)
  if (frameCount % 120 === 0) {
    checkQueryResult();
  }

  requestAnimationFrame(render);
}

function checkQueryResult() {
  const available = gl.getQueryParameter(tfQuery, gl.QUERY_RESULT_AVAILABLE);
  if (available) {
    const primCount = gl.getQueryParameter(tfQuery, gl.QUERY_RESULT);
    console.log(`[WebGL2 Sample] TF primitives written: ${primCount}`);
  }
}

// Create a sync fence every few seconds to exercise sync objects
let lastSyncTime = 0;
function maybeCreateSync(time) {
  if (time - lastSyncTime > 3000) {
    lastSyncTime = time;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    // Check and delete after a short delay
    setTimeout(() => {
      const status = gl.clientWaitSync(sync, 0, 0);
      if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) {
        console.log('[WebGL2 Sample] Sync signaled');
      }
      gl.deleteSync(sync);
    }, 100);
  }
}

function loop(time) {
  maybeCreateSync(time);
  render(time);
}

requestAnimationFrame(loop);
