// WebGL1 validation sample — rotating textured cube.
// Exercises: shaders, buffers, textures, FBO, draw calls, state changes.

const canvas = document.getElementById('c');
const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true });

if (!gl) {
  document.getElementById('info').textContent = 'WebGL not supported!';
  throw new Error('No WebGL');
}

// ── Shaders ────────────────────────────────────────────────────────────────────

const VERT = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec3 aNormal;
uniform mat4 uMVP;
uniform mat4 uModel;
varying vec2 vUV;
varying vec3 vNormal;
void main() {
  vUV = aUV;
  vNormal = mat3(uModel) * aNormal;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const FRAG = `
precision mediump float;
varying vec2 vUV;
varying vec3 vNormal;
uniform sampler2D uTex;
void main() {
  vec3 light = normalize(vec3(0.5, 1.0, 0.7));
  float d = max(dot(normalize(vNormal), light), 0.15);
  vec4 texColor = texture2D(uTex, vUV);
  gl_FragColor = vec4(texColor.rgb * d, texColor.a);
}`;

function compileShader(src, type) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.error(gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

const vs = compileShader(VERT, gl.VERTEX_SHADER);
const fs = compileShader(FRAG, gl.FRAGMENT_SHADER);
const prog = gl.createProgram();
gl.attachShader(prog, vs);
gl.attachShader(prog, fs);
gl.linkProgram(prog);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
  console.error(gl.getProgramInfoLog(prog));
}

const aPos = gl.getAttribLocation(prog, 'aPos');
const aUV = gl.getAttribLocation(prog, 'aUV');
const aNormal = gl.getAttribLocation(prog, 'aNormal');
const uMVP = gl.getUniformLocation(prog, 'uMVP');
const uModel = gl.getUniformLocation(prog, 'uModel');
const uTex = gl.getUniformLocation(prog, 'uTex');

// ── Cube geometry ──────────────────────────────────────────────────────────────

// pos(3) + uv(2) + normal(3) per vertex, 6 faces * 4 verts
const cubeVerts = new Float32Array([
  // Front face
  -1,-1, 1,  0,0,  0,0,1,
   1,-1, 1,  1,0,  0,0,1,
   1, 1, 1,  1,1,  0,0,1,
  -1, 1, 1,  0,1,  0,0,1,
  // Back
  -1,-1,-1,  1,0,  0,0,-1,
  -1, 1,-1,  1,1,  0,0,-1,
   1, 1,-1,  0,1,  0,0,-1,
   1,-1,-1,  0,0,  0,0,-1,
  // Top
  -1, 1,-1,  0,0,  0,1,0,
  -1, 1, 1,  0,1,  0,1,0,
   1, 1, 1,  1,1,  0,1,0,
   1, 1,-1,  1,0,  0,1,0,
  // Bottom
  -1,-1,-1,  0,1,  0,-1,0,
   1,-1,-1,  1,1,  0,-1,0,
   1,-1, 1,  1,0,  0,-1,0,
  -1,-1, 1,  0,0,  0,-1,0,
  // Right
   1,-1,-1,  1,0,  1,0,0,
   1, 1,-1,  1,1,  1,0,0,
   1, 1, 1,  0,1,  1,0,0,
   1,-1, 1,  0,0,  1,0,0,
  // Left
  -1,-1,-1,  0,0,  -1,0,0,
  -1,-1, 1,  1,0,  -1,0,0,
  -1, 1, 1,  1,1,  -1,0,0,
  -1, 1,-1,  0,1,  -1,0,0,
]);

const cubeIndices = new Uint16Array([
  0,1,2, 0,2,3,       // front
  4,5,6, 4,6,7,       // back
  8,9,10, 8,10,11,    // top
  12,13,14, 12,14,15,  // bottom
  16,17,18, 16,18,19,  // right
  20,21,22, 20,22,23,  // left
]);

const vbo = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
gl.bufferData(gl.ARRAY_BUFFER, cubeVerts, gl.STATIC_DRAW);

const ibo = gl.createBuffer();
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cubeIndices, gl.STATIC_DRAW);

// ── Texture (procedural checkerboard) ──────────────────────────────────────────

const TEX_SIZE = 64;
const texData = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
for (let y = 0; y < TEX_SIZE; y++) {
  for (let x = 0; x < TEX_SIZE; x++) {
    const on = ((x >> 3) ^ (y >> 3)) & 1;
    const i = (y * TEX_SIZE + x) * 4;
    texData[i]   = on ? 220 : 40;
    texData[i+1] = on ? 180 : 60;
    texData[i+2] = on ? 240 : 80;
    texData[i+3] = 255;
  }
}

const tex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, tex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TEX_SIZE, TEX_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, texData);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.generateMipmap(gl.TEXTURE_2D);

// ── FBO (render-to-texture pass then blit to screen — exercises FBO) ──────────

const fboTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, fboTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

const rbo = gl.createRenderbuffer();
gl.bindRenderbuffer(gl.RENDERBUFFER, rbo);
gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, canvas.width, canvas.height);

const fbo = gl.createFramebuffer();
gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, fboTex, 0);
gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rbo);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);

// ── Fullscreen quad for blitting ───────────────────────────────────────────────

const BLIT_VERT = `
attribute vec2 aPos;
varying vec2 vUV;
void main() {
  vUV = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const BLIT_FRAG = `
precision mediump float;
varying vec2 vUV;
uniform sampler2D uTex;
void main() {
  gl_FragColor = texture2D(uTex, vUV);
}`;

const bvs = compileShader(BLIT_VERT, gl.VERTEX_SHADER);
const bfs = compileShader(BLIT_FRAG, gl.FRAGMENT_SHADER);
const blitProg = gl.createProgram();
gl.attachShader(blitProg, bvs);
gl.attachShader(blitProg, bfs);
gl.linkProgram(blitProg);

const blitPosAttr = gl.getAttribLocation(blitProg, 'aPos');
const blitTexUnif = gl.getUniformLocation(blitProg, 'uTex');

const quadVBO = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

// ── Math helpers ───────────────────────────────────────────────────────────────

function mat4Perspective(fovY, aspect, near, far) {
  const f = 1.0 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f/aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far+near)*nf, -1,
    0, 0, 2*far*near*nf, 0
  ]);
}

function mat4RotateY(out, rad) {
  const s = Math.sin(rad), c = Math.cos(rad);
  out[0]=c;  out[1]=0; out[2]=-s; out[3]=0;
  out[4]=0;  out[5]=1; out[6]=0;  out[7]=0;
  out[8]=s;  out[9]=0; out[10]=c; out[11]=0;
  out[12]=0; out[13]=0;out[14]=0; out[15]=1;
}

function mat4RotateX(out, rad) {
  const s = Math.sin(rad), c = Math.cos(rad);
  out[0]=1; out[1]=0; out[2]=0;  out[3]=0;
  out[4]=0; out[5]=c; out[6]=s;  out[7]=0;
  out[8]=0; out[9]=-s;out[10]=c; out[11]=0;
  out[12]=0;out[13]=0;out[14]=0; out[15]=1;
}

function mat4Multiply(out, a, b) {
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      out[i*4+j] = 0;
      for (let k = 0; k < 4; k++) {
        out[i*4+j] += a[k*4+j] * b[i*4+k];
      }
    }
  }
}

function mat4Translate(out, x, y, z) {
  out[0]=1;out[1]=0;out[2]=0;out[3]=0;
  out[4]=0;out[5]=1;out[6]=0;out[7]=0;
  out[8]=0;out[9]=0;out[10]=1;out[11]=0;
  out[12]=x;out[13]=y;out[14]=z;out[15]=1;
}

// ── Render loop ────────────────────────────────────────────────────────────────

const proj = mat4Perspective(Math.PI / 4, canvas.width / canvas.height, 0.1, 100);
const view = new Float32Array(16);
const model = new Float32Array(16);
const rotY = new Float32Array(16);
const rotX = new Float32Array(16);
const mvp = new Float32Array(16);
const temp = new Float32Array(16);

mat4Translate(view, 0, 0, -5);

const STRIDE = 8 * 4; // 8 floats per vertex

function drawCube(angle) {
  mat4RotateY(rotY, angle);
  mat4RotateX(rotX, angle * 0.7);
  mat4Multiply(model, rotY, rotX);
  mat4Multiply(temp, view, model);
  mat4Multiply(mvp, proj, temp);

  gl.useProgram(prog);
  gl.uniformMatrix4fv(uMVP, false, mvp);
  gl.uniformMatrix4fv(uModel, false, model);
  gl.uniform1i(uTex, 0);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);

  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, STRIDE, 0);
  gl.enableVertexAttribArray(aUV);
  gl.vertexAttribPointer(aUV, 2, gl.FLOAT, false, STRIDE, 12);
  gl.enableVertexAttribArray(aNormal);
  gl.vertexAttribPointer(aNormal, 3, gl.FLOAT, false, STRIDE, 20);

  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.drawElements(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0);
}

let startTime = performance.now();

function frame() {
  const t = (performance.now() - startTime) / 1000;
  const angle = t;

  // Pass 1: render to FBO
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0.08, 0.08, 0.15, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  drawCube(angle);

  // Pass 2: blit FBO texture to screen
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.disable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);

  gl.useProgram(blitProg);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, fboTex);
  gl.uniform1i(blitTexUnif, 0);

  gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
  gl.enableVertexAttribArray(blitPosAttr);
  gl.vertexAttribPointer(blitPosAttr, 2, gl.FLOAT, false, 0, 0);

  // Disable attribs that the cube pass left enabled (aUV, aNormal)
  // to avoid reading from the wrong buffer with the wrong stride.
  gl.disableVertexAttribArray(aUV);
  gl.disableVertexAttribArray(aNormal);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  gl.disableVertexAttribArray(blitPosAttr);

  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
