'use strict';
/* Порт-Аврора 3D: Неоновый берег — весь код игры в одном файле */

/* ======================== render.js ======================== */
/* ============================================================
   ПОРТ-АВРОРА 3D — графический движок на чистом WebGL2
   Без библиотек: свои матрицы, шейдеры и пакетная отрисовка.
   Мир собирается из «коробок» (low-poly, как в играх начала 2000-х).
   ============================================================ */

const S = 1 / 12;   // 1 пиксель симуляции = 1/12 метра (клетка 64 px ≈ 5.3 м)
const glCanvas = document.getElementById('gl');
const gl = glCanvas.getContext('webgl2', { antialias: true });
// Телефон / планшет? (нужно с самого первого кадра)
// телефонный режим — только если основной ввод пальцем и нет мыши (ноутбук с сенсорным экраном остаётся ПК)
const IS_TOUCH = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches && navigator.maxTouchPoints > 0);
if (!gl) alert('Ваш браузер не поддерживает WebGL2 — игра не сможет запуститься.');

/* ===================== 1. МАТРИЦЫ ===================== */
function m4Perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}
function m4LookAt(e, t) {
  let zx = e[0] - t[0], zy = e[1] - t[1], zz = e[2] - t[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = zz, xz = -zx;
  l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;
  const xy = 0;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1
  ]);
}
function m4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}
function m4Invert(a) {
  const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3], a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
  const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11], a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return new Float32Array(16);
  det = 1 / det;
  return new Float32Array([
    (a11 * b11 - a12 * b10 + a13 * b09) * det, (a02 * b10 - a01 * b11 - a03 * b09) * det,
    (a31 * b05 - a32 * b04 + a33 * b03) * det, (a22 * b04 - a21 * b05 - a23 * b03) * det,
    (a12 * b08 - a10 * b11 - a13 * b07) * det, (a00 * b11 - a02 * b08 + a03 * b07) * det,
    (a32 * b02 - a30 * b05 - a33 * b01) * det, (a20 * b05 - a22 * b02 + a23 * b01) * det,
    (a10 * b10 - a11 * b08 + a13 * b06) * det, (a01 * b08 - a00 * b10 - a03 * b06) * det,
    (a30 * b04 - a31 * b02 + a33 * b00) * det, (a21 * b02 - a20 * b04 - a23 * b00) * det,
    (a11 * b07 - a10 * b09 - a12 * b06) * det, (a00 * b09 - a01 * b07 + a02 * b06) * det,
    (a31 * b01 - a30 * b03 - a32 * b00) * det, (a20 * b03 - a21 * b01 + a22 * b00) * det
  ]);
}

/* ===================== 2. ШЕЙДЕРЫ ===================== */
// Общая часть: освещение (солнце/луна + до 8 точечных источников) и туман
const COMMON = `
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uAmb; uniform vec3 uFogCol; uniform vec3 uCamPos;
uniform float uFogNear; uniform float uFogFar; uniform float uNight; uniform float uTime; uniform vec3 uSkyTop;
uniform vec4 uLights[8]; uniform vec3 uLightCol[8]; uniform int uNumLights;
vec3 lighting(vec3 p, vec3 n) {
  // полусферическое освещение: сверху — небо, снизу — отражённый от земли свет
  vec3 l = uAmb * (0.72 + 0.33 * n.y) + uSunCol * max(dot(n, uSunDir), 0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= uNumLights) break;
    vec3 d = uLights[i].xyz - p;
    float len = length(d);
    float a = clamp(1.0 - len / uLights[i].w, 0.0, 1.0);
    l += uLightCol[i] * a * a * (0.35 + 0.65 * max(dot(n, d / max(len, 0.001)), 0.0));
  }
  return l;
}
vec3 applyFog(vec3 c, vec3 p) {
  float f = clamp((length(p - uCamPos) - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
  return mix(c, uFogCol, f);
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

// Коробки (здания, машины, люди, пальмы) — инстансинг
const BOX_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec4 iM0;
layout(location=3) in vec4 iM1;
layout(location=4) in vec4 iM2;
layout(location=5) in vec4 iM3;
layout(location=6) in vec4 iCol;
layout(location=7) in float iMode;
uniform mat4 uVP;
out vec3 vWorld; out vec3 vNorm; out vec4 vCol; flat out float vMode; out float vTop;
void main() {
  mat4 m = mat4(iM0, iM1, iM2, iM3);
  vec4 w = m * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vNorm = mat3(m) * aNorm;
  vCol = iCol;
  vMode = iMode;
  vTop = (m * vec4(0.0, 0.5, 0.0, 1.0)).y;
  gl_Position = uVP * w;
}`;
const BOX_FS = `#version 300 es
precision highp float;
in vec3 vWorld; in vec3 vNorm; in vec4 vCol; flat in float vMode; in float vTop;
out vec4 outColor;
${COMMON}
void main() {
  vec3 n = normalize(vNorm);
  if (dot(n, uCamPos - vWorld) < 0.0) n = -n;     // двусторонние поверхности мешей
  vec3 base = vCol.rgb;
  vec3 emis = vCol.rgb * vCol.a * (0.45 + 0.75 * uNight);
  vec3 v = normalize(uCamPos - vWorld);
  float spec = 0.0, refl = 0.0;
  // режимы: 1..2 — здание с окнами, 3 — лакированная краска, 4 — стекло
  if (vMode > 0.5 && vMode < 2.5 && abs(n.y) < 0.5) {
    float u = abs(n.x) > 0.5 ? vWorld.z : vWorld.x;
    vec2 g = vec2(u / 2.7, (vWorld.y - 0.4) / 3.3);
    vec2 f = fract(g);
    // межэтажные полосы
    if (vWorld.y > 3.0 && f.y < 0.12) base *= 0.82;
    if (vWorld.y > 3.0 && vWorld.y < vTop - 1.0 && f.x > 0.17 && f.x < 0.83 && f.y > 0.28 && f.y < 0.86) {
      // рама окна
      bool frame = f.x < 0.21 || f.x > 0.79 || f.y < 0.32 || f.y > 0.82 || abs(f.x - 0.5) < 0.015;
      if (frame) base = vec3(0.92);
      else {
        float h = hash(floor(g) + vec2(vMode * 13.7, floor(n.x * 2.0 + n.z * 5.0)));
        base = mix(vec3(0.1, 0.15, 0.22), vec3(0.2, 0.3, 0.4), h);
        refl = 0.55; spec = 1.2;
        if (h > 0.5) emis += vec3(1.0, 0.8, 0.48) * uNight * (0.7 + 0.6 * h);
        // шторы
        if (h > 0.8 && f.y > 0.6) base = vec3(0.7, 0.55, 0.45);
      }
    }
  }
  if (vMode > 2.5 && vMode < 3.5) { spec = 1.0; refl = 0.18; }
  if (vMode > 3.5) { base = vec3(0.06, 0.08, 0.12); spec = 1.4; refl = 0.6; }
  // затенение у земли (ambient occlusion)
  base *= mix(0.68, 1.0, clamp(vWorld.y / 1.6, 0.0, 1.0));
  vec3 col = base * lighting(vWorld, n) + emis;
  // отражение неба и солнечный блик
  float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 skyR = mix(uFogCol, uSkyTop, clamp(reflect(-v, n).y, 0.0, 1.0));
  col = mix(col, skyR, refl * (0.25 + 0.75 * fr));
  vec3 hv = normalize(uSunDir + v);
  col += uSunCol * pow(max(dot(n, hv), 0.0), 70.0) * spec;
  // лёгкая насыщенность цвета
  col = mix(vec3(dot(col, vec3(0.299, 0.587, 0.114))), col, 1.12);
  // режим 5 — прозрачное стекло машин: сквозь него виден салон, по краям сильнее отражает
  float alpha = vMode > 4.5 ? mix(0.38, 0.9, fr) : 1.0;
  outColor = vec4(applyFog(col, vWorld), alpha);
}`;

// Земля (текстура карты)
const GROUND_VS = `#version 300 es
layout(location=0) in vec2 aPos;
uniform mat4 uVP; uniform float uSize; uniform vec2 uOrigin;
out vec3 vWorld; out vec2 vUv;
void main() {
  vWorld = vec3(aPos.x, 0.0, aPos.y);
  vUv = (aPos - uOrigin) / uSize;
  gl_Position = uVP * vec4(vWorld, 1.0);
}`;
const GROUND_FS = `#version 300 es
precision highp float;
in vec3 vWorld; in vec2 vUv;
uniform sampler2D uTex;
out vec4 outColor;
${COMMON}
void main() {
  vec4 t = texture(uTex, vUv);
  if (t.a < 0.5) discard;              // вода — видна волнующаяся гладь под землёй
  vec3 col = t.rgb * lighting(vWorld, vec3(0.0, 1.0, 0.0));
  outColor = vec4(applyFog(col, vWorld), 1.0);
}`;

// Океан с волнами
const OCEAN_VS = `#version 300 es
layout(location=0) in vec2 aPos;
uniform mat4 uVP; uniform float uTime;
out vec3 vWorld; out vec3 vNorm;
void main() {
  float x = aPos.x, z = aPos.y;
  float y = -0.45 + sin(x * 0.25 + uTime * 1.2) * 0.12 + cos(z * 0.21 + uTime * 0.9) * 0.12 + sin((x + z) * 0.6 + uTime * 2.0) * 0.04;
  float dx = cos(x * 0.25 + uTime * 1.2) * 0.03 + cos((x + z) * 0.6 + uTime * 2.0) * 0.024;
  float dz = -sin(z * 0.21 + uTime * 0.9) * 0.0252 + cos((x + z) * 0.6 + uTime * 2.0) * 0.024;
  vNorm = normalize(vec3(-dx, 1.0, -dz));
  vWorld = vec3(x, y, z);
  gl_Position = uVP * vec4(vWorld, 1.0);
}`;
const OCEAN_FS = `#version 300 es
precision highp float;
in vec3 vWorld; in vec3 vNorm;
uniform vec3 uSunDisk;
out vec4 outColor;
${COMMON}
void main() {
  vec3 n = normalize(vNorm);
  vec3 v = normalize(uCamPos - vWorld);
  float fr = pow(1.0 - max(dot(n, v), 0.0), 3.0);
  vec3 water = vec3(0.03, 0.33, 0.45);
  vec3 col = water * (uAmb + uSunCol * 0.7) + lighting(vWorld, n) * 0.0;
  col = mix(col, uFogCol, fr * 0.75);
  vec3 r = reflect(-uSunDisk, n);
  col += uSunCol * pow(max(dot(r, v), 0.0), 90.0) * 1.6;
  outColor = vec4(applyFog(col, vWorld), 1.0);
}`;

// Небо: градиент, солнце, звёзды
const SKY_VS = `#version 300 es
layout(location=0) in vec2 aPos;
out vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.9999, 1.0); }`;
const SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uCamPos; uniform vec3 uTop; uniform vec3 uHorizon;
uniform vec3 uSunDisk; uniform vec3 uSunCol; uniform float uNight; uniform float uTime;
out vec4 outColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * noise(p); p *= 2.03; a *= 0.5; } return s; }
void main() {
  vec4 p = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - uCamPos);
  float h = dir.y;
  vec3 c = mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55));
  if (h < 0.0) c = uHorizon * 0.95;
  float sd = max(dot(dir, uSunDisk), 0.0);
  c += uSunCol * pow(sd, 600.0) * 4.0 + uSunCol * pow(sd, 10.0) * 0.35 * (1.0 - uNight);
  // облака
  if (h > 0.0) {
    vec2 uv = dir.xz / (dir.y + 0.12) * 1.5 + vec2(uTime * 0.012, uTime * 0.004);
    float cl = smoothstep(0.48, 0.82, fbm(uv));
    vec3 cc = mix(vec3(1.0, 0.97, 0.95), uHorizon * 1.15 + 0.1, 0.45) * (0.35 + 0.65 * (1.0 - uNight));
    cc += uSunCol * pow(max(dot(dir, uSunDisk), 0.0), 6.0) * 0.5;
    c = mix(c, cc, cl * 0.75 * smoothstep(0.0, 0.2, h));
  }
  if (uNight > 0.3 && h > 0.04) {
    vec2 g = floor(dir.xz / (dir.y + 0.25) * 220.0);
    c += vec3(step(0.996, hash(g))) * (uNight - 0.3) * 1.3;
  }
  outColor = vec4(c, 1.0);
}`;

// Спрайты: частицы (смотрят в камеру) и плоские круги на земле (тени, следы, метки)
const SPRITE_VS = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 iPos;
layout(location=2) in vec4 iCol;
layout(location=3) in vec2 iFlag;
uniform mat4 uVP; uniform vec3 uCamRight; uniform vec3 uCamUp;
out vec2 vC; out vec4 vCol; flat out float vShape; out vec3 vWorld;
void main() {
  vec3 w;
  if (iFlag.x > 0.5) w = iPos.xyz + vec3(aCorner.x, 0.0, aCorner.y) * iPos.w;
  else w = iPos.xyz + (uCamRight * aCorner.x + uCamUp * aCorner.y) * iPos.w;
  vC = aCorner; vCol = iCol; vShape = iFlag.y; vWorld = w;
  gl_Position = uVP * vec4(w, 1.0);
}`;
const SPRITE_FS = `#version 300 es
precision highp float;
in vec2 vC; in vec4 vCol; flat in float vShape; in vec3 vWorld;
out vec4 outColor;
${COMMON}
void main() {
  float r = length(vC);
  float a;
  if (vShape < 0.5 || vShape > 2.5) a = 1.0 - smoothstep(0.15, 1.0, r);      // мягкий круг
  else if (vShape < 1.5) a = smoothstep(0.7, 0.8, r) * (1.0 - smoothstep(0.92, 1.0, r)); // кольцо
  else a = 1.0 - smoothstep(0.85, 1.0, r);                                     // чёткий круг
  a *= vCol.a;
  if (a < 0.01) discard;
  float f = clamp((length(vWorld - uCamPos) - uFogNear) / (uFogFar - uFogNear), 0.0, 1.0);
  vec3 c = mix(vCol.rgb, uFogCol, f);
  a *= 1.0 - f * 0.8;
  // shape 3 — светящаяся (аддитивная) частица
  outColor = vShape > 2.5 ? vec4(c * a, 0.0) : vec4(c * a, a);
}`;

function makeProgram(vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    u[info.name.replace('[0]', '')] = gl.getUniformLocation(p, info.name);
  }
  return { p, u };
}

/* ===================== 3. ПАКЕТЫ ОБЪЕКТОВ ===================== */
// Единичный куб: 24 вершины (позиция + нормаль)
function cubeGeometry() {
  const faces = [
    [[1, 0, 0], [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]]],
    [[-1, 0, 0], [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]]],
    [[0, 1, 0], [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, 1], [-1, -1, -1], [1, -1, -1], [1, -1, 1]]],
    [[0, 0, 1], [[1, -1, 1], [1, 1, 1], [-1, 1, 1], [-1, -1, 1]]],
    [[0, 0, -1], [[-1, -1, -1], [-1, 1, -1], [1, 1, -1], [1, -1, -1]]]
  ];
  const v = [], idx = [];
  faces.forEach(([n, quad], f) => {
    for (const q of quad) v.push(q[0] * 0.5, q[1] * 0.5, q[2] * 0.5, n[0], n[1], n[2]);
    const b = f * 4;
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  });
  return { v: new Float32Array(v), i: new Uint16Array(idx) };
}

const BOX_FLOATS = 21;   // матрица 16 + цвет/свечение 4 + режим 1
class BoxBatch {
  constructor(max, dynamic, geo = null) {
    this.max = max;
    this.geo = geo;
    this.n = 0;
    this.data = new Float32Array(max * BOX_FLOATS);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, geo ? geo.buf : R.cubeBuf);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geo ? geo.idx : R.cubeIdx);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const stride = BOX_FLOATS * 4;
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(2 + i);
      gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, stride, i * 16);
      gl.vertexAttribDivisor(2 + i, 1);
    }
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.FLOAT, false, stride, 64); gl.vertexAttribDivisor(6, 1);
    gl.enableVertexAttribArray(7); gl.vertexAttribPointer(7, 1, gl.FLOAT, false, stride, 80); gl.vertexAttribDivisor(7, 1);
    gl.bindVertexArray(null);
  }
  // Коробка: центр, размеры, поворот (yaw вокруг вертикали, pitch — наклон носа, roll — крен)
  push(cx, cy, cz, sx, sy, sz, yaw, col, emis = 0, mode = 0, pitch = 0, roll = 0) {
    if (this.n >= this.max) return;
    const o = this.n * BOX_FLOATS, d = this.data;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    let c0x = c, c0y = 0, c0z = s, c1x = 0, c1y = 1, c1z = 0, c2x = -s, c2y = 0, c2z = c;
    if (pitch) {
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const n0x = c0x * cp + c1x * sp, n0y = c0y * cp + c1y * sp, n0z = c0z * cp + c1z * sp;
      const n1x = -c0x * sp + c1x * cp, n1y = -c0y * sp + c1y * cp, n1z = -c0z * sp + c1z * cp;
      c0x = n0x; c0y = n0y; c0z = n0z; c1x = n1x; c1y = n1y; c1z = n1z;
    }
    if (roll) {
      const cr = Math.cos(roll), sr = Math.sin(roll);
      const n1x = c1x * cr + c2x * sr, n1y = c1y * cr + c2y * sr, n1z = c1z * cr + c2z * sr;
      const n2x = -c1x * sr + c2x * cr, n2y = -c1y * sr + c2y * cr, n2z = -c1z * sr + c2z * cr;
      c1x = n1x; c1y = n1y; c1z = n1z; c2x = n2x; c2y = n2y; c2z = n2z;
    }
    d[o] = c0x * sx; d[o + 1] = c0y * sx; d[o + 2] = c0z * sx; d[o + 3] = 0;
    d[o + 4] = c1x * sy; d[o + 5] = c1y * sy; d[o + 6] = c1z * sy; d[o + 7] = 0;
    d[o + 8] = c2x * sz; d[o + 9] = c2y * sz; d[o + 10] = c2z * sz; d[o + 11] = 0;
    d[o + 12] = cx; d[o + 13] = cy; d[o + 14] = cz; d[o + 15] = 1;
    d[o + 16] = col[0]; d[o + 17] = col[1]; d[o + 18] = col[2]; d[o + 19] = emis;
    d[o + 20] = mode;
    this.n++;
  }
  upload() {
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * BOX_FLOATS);
  }
  draw() {
    if (!this.n) return;
    gl.bindVertexArray(this.vao);
    if (this.geo) gl.drawElementsInstanced(gl.TRIANGLES, this.geo.count, this.geo.type, 0, this.n);
    else gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, this.n);
  }
}

const SPRITE_FLOATS = 10;
class SpriteBatch {
  constructor(max) {
    this.max = max;
    this.n = 0;
    this.data = new Float32Array(max * SPRITE_FLOATS);
    const corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    const st = SPRITE_FLOATS * 4;
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, st, 0); gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, st, 16); gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, st, 32); gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);
  }
  // flat: 1 — лежит на земле; shape: 0 мягкий, 1 кольцо, 2 круг, 3 светящийся
  push(x, y, z, size, r, g, b, a, flat, shape) {
    if (this.n >= this.max) return;
    const o = this.n * SPRITE_FLOATS, d = this.data;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = size;
    d[o + 4] = r; d[o + 5] = g; d[o + 6] = b; d[o + 7] = a;
    d[o + 8] = flat; d[o + 9] = shape;
    this.n++;
  }
  draw() {
    if (!this.n) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * SPRITE_FLOATS);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
  }
}

/* ===================== 4. ЦВЕТА ===================== */
const colorCache = {};
function col(c) {
  if (colorCache[c]) return colorCache[c];
  let r, g, b;
  if (c[0] === '#') {
    const n = parseInt(c.slice(1), 16);
    r = (n >> 16) / 255; g = ((n >> 8) & 255) / 255; b = (n & 255) / 255;
  } else {
    const m = c.match(/[\d.]+/g).map(Number);
    r = m[0] / 255; g = m[1] / 255; b = m[2] / 255;
  }
  return (colorCache[c] = [r, g, b]);
}
const C = {
  tire: col('#18181a'), glass: col('#1d2a3a'), white: col('#f2f2f2'), dead: col('#221e1c'),
  head: col('#fff6d0'), tail: col('#ff2020'), tailDim: col('#7a1010'), red: col('#ff2222'), blue: col('#2255ff'),
  cargo: col('#d8d8d0'), dark: col('#1a1a1a'), grey: col('#666666'), lampPole: col('#2b2b30'), bulb: col('#ffd890'),
  trunk1: col('#8b6b4a'), trunk2: col('#7a5c3e'), coco: col('#5a3a1a'), brown: col('#8b5a2b'), gold: col('#ffd75a'),
  green: col('#2ecc40'), capBlue: col('#0b1a4a'), money: col('#2e8b2e'), armor: col('#2a5bd7'), grenade: col('#2f4f2f'),
  tankDark: col('#2c3518'), tankTurret: col('#56682f'),
  rim: col('#c8ccd2'), bumper: col('#2e2e33'), plate: col('#f4f0c8'), shoe: col('#151515'),
  amber: col('#ffa020'), cargoRib: col('#bdbdb4'),
  // салон и лица
  dash: col('#24242a'), dashTop: col('#1a1a1e'), gauge: col('#7fdcff'), gauge2: col('#ffb060'), radio: col('#40ffa0'),
  headliner: col('#8a8478'), seat: col('#3a2c26'), pantsDark: col('#2a2f3a'), lips: col('#a8584e')
};
const LEAF_COLORS = ['#2e8b3a', '#3a9a40', '#277a32', '#45a845'].map(col);
const UMBRELLA_COLORS = ['#ff5fa2', '#20c5c5', '#ffcc33', '#ff7f50', '#9b59ff'].map(col);
const PANTS = ['#2d3436', '#e8e2d0', '#34495e', '#6d4c41', '#1e3a5f', '#555555'].map(col);

/* ===================== 5. СОСТОЯНИЕ РЕНДЕРА ===================== */
const R = {
  vp: null, invVP: null, right: [1, 0, 0], up: [0, 1, 0], w: 1, h: 1,
  cubeBuf: null, cubeIdx: null, progs: {}, staticBoxes: null, dynBoxes: null, sprites: null,
  groundVao: null, groundTex: null, oceanVao: null, oceanCount: 0, skyVao: null,
  lights: new Float32Array(32), lightCols: new Float32Array(24), numLights: 0,
  playerAlt: 0
};

/* ===================== 6. ТЕКСТУРА ЗЕМЛИ ===================== */
function buildGroundCanvas(gx0, gy0, N) {
  // карта большая, поэтому земля разбита на участки N×N клеток, у каждого своя текстура.
  // Рисуем в логическом масштабе 32 пикс/клетку, а холст ужимаем до 18 пикс/клетку
  const TP = 32;
  const maxTex = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const real = Math.min(18, Math.floor(maxTex / N));
  const cv = document.createElement('canvas');
  cv.width = cv.height = N * real;
  const g = cv.getContext('2d');
  g.scale(real / TP, real / TP);
  g.translate(-gx0 * TP, -gy0 * TP);
  const hsh = (x, y) => ((x * 73856093) ^ (y * 19349663)) & 255;
  for (let ty = gy0; ty < gy0 + N; ty++) {
    for (let tx = gx0; tx < gx0 + N; tx++) {
      const t = tileAt(tx, ty), X = tx * TP, Y = ty * TP, h = hsh(tx, ty);
      switch (t) {
        case T_WATER: g.clearRect(X, Y, TP, TP); break;
        case T_PIER: marinaGround(g, TP, tx, ty, X, Y); break;
        case T_ROAD: {
          const rk = roadKindAt(tx, ty);
          g.fillStyle = ROAD_COLORS[rk] || '#3c3c42'; g.fillRect(X, Y, TP, TP);
          g.fillStyle = 'rgba(255,255,255,0.04)';
          g.fillRect(X + (h % 28), Y + ((h * 7) % 28), 2, 2);
          if (rk === 'old' && h < 90) { g.fillStyle = h < 45 ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.05)'; g.fillRect(X + (h % 17), Y + ((h * 3) % 15), 9 + (h % 7), 6 + (h % 9)); }   // заплатки
          if (rk === 'highway') { g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(X, Y + (h % 3) * 10, TP, 1); }   // швы бетонных плит
          roadMarks(g, TP, tx, ty, X, Y);
          break;
        }
        case T_BRIDGE: g.clearRect(X, Y, TP, TP); break;
        case T_WALK: {
          g.fillStyle = h < 128 ? '#c2b9aa' : '#bcb3a3'; g.fillRect(X, Y, TP, TP);
          g.fillStyle = '#a89f90';
          g.fillRect(X, Y, TP, 1); g.fillRect(X, Y + 16, TP, 1); g.fillRect(X, Y, 1, TP); g.fillRect(X + 16, Y, 1, TP);
          g.fillStyle = '#e2dccf';
          if (tileAt(tx, ty - 1) === T_ROAD) g.fillRect(X, Y, TP, 2);
          if (tileAt(tx, ty + 1) === T_ROAD) g.fillRect(X, Y + TP - 2, TP, 2);
          if (tileAt(tx - 1, ty) === T_ROAD) g.fillRect(X, Y, 2, TP);
          if (tileAt(tx + 1, ty) === T_ROAD) g.fillRect(X + TP - 2, Y, 2, TP);
          break;
        }
        case T_BUILD: g.fillStyle = '#4e4a45'; g.fillRect(X, Y, TP, TP); break;
        case T_GRASS:
          g.fillStyle = h < 85 ? '#4c9a3c' : h < 170 ? '#52a242' : '#479238'; g.fillRect(X, Y, TP, TP);
          g.fillStyle = 'rgba(255,255,255,0.07)'; g.fillRect(X + (h % 26), Y + ((h * 3) % 26), 3, 3);
          g.fillStyle = 'rgba(0,0,0,0.06)'; g.fillRect(X + ((h * 5) % 26), Y + ((h * 11) % 26), 4, 2);
          break;
        case T_PATH: g.fillStyle = '#d4c191'; g.fillRect(X, Y, TP, TP); break;
        case T_GATE:
          // проезд ворот: бетон, жёлто-чёрная разметка и рельс, по которому едут створки
          g.fillStyle = '#8d8f93'; g.fillRect(X, Y, TP, TP);
          for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? '#1a1a1a' : '#f2c21a'; g.fillRect(X + i * 8, Y + 2, 8, 4); g.fillRect(X + i * 8, Y + TP - 6, 8, 4); }
          g.fillStyle = '#3a3a3e'; g.fillRect(X, Y + 15, TP, 2);
          break;
        case T_LOT:
          if (inAirport(tx, ty)) {
            // бетон аэродрома: плиты и жёлтая разметка рулёжки
            g.fillStyle = h < 128 ? '#8d8f93' : '#898b8f'; g.fillRect(X, Y, TP, TP);
            g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(X, Y, TP, 1); g.fillRect(X, Y, 1, TP);
            if (ty === AIRPORT.taxi.y || ty === AIRPORT.taxi2.y) { g.fillStyle = '#e8c23a'; g.fillRect(X, Y + 15, TP, 2); }
          } else {
            g.fillStyle = '#6a6a70'; g.fillRect(X, Y, TP, TP);
            g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(X, Y + 3, 1, TP - 6);
          }
          break;
        case T_RUNWAY: {
          const A = ty >= AIRPORT.runway2.y ? AIRPORT.runway2 : AIRPORT.runway;
          g.fillStyle = h < 128 ? '#37383c' : '#34353a'; g.fillRect(X, Y, TP, TP);
          g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(X + (h % 24), Y + ((h * 5) % 28), 6, 2);   // следы шин
          g.fillStyle = '#f2f2f2';
          if (ty === A.y) g.fillRect(X, Y + 2, TP, 2);                       // боковые линии
          if (ty === A.y + A.h - 1) g.fillRect(X, Y + TP - 4, TP, 2);
          if (ty === A.y + 1 && tx % 3 !== 0) g.fillRect(X, Y + TP - 1, TP, 2);   // осевая пунктирная
          // «зебра» порогов и номера полосы
          if (tx === A.x + 1 || tx === A.x + A.w - 2) for (let i = 0; i < 4; i++) g.fillRect(X + 4, Y + 4 + i * 7, TP - 8, 4);
          if (tx === A.x + 4 || tx === A.x + A.w - 5) g.fillRect(X + 6, Y + 6, TP - 12, TP - 12);
          break;
        }
        case T_SAND: {
          g.fillStyle = h < 128 ? '#efdcaa' : '#ead6a2'; g.fillRect(X, Y, TP, TP);
          g.fillStyle = 'rgba(150,120,60,0.15)';
          for (let i = 0; i < 4; i++) g.fillRect(X + ((h * (i + 3)) % 30), Y + ((h * (i + 7)) % 30), 2, 2);
          if (tileAt(tx + 1, ty) === T_WATER) { g.fillStyle = '#c9b07a'; g.fillRect(X + TP - 8, Y, 8, TP); g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillRect(X + TP - 3, Y, 3, TP); }
          break;
        }
      }
    }
  }
  estateGround(g, TP);
  helipadGround(g, TP, LOC.heliSpots);
  // мягкие тени от зданий (запечены в текстуру земли)
  const sh = document.createElement('canvas');
  sh.width = sh.height = cv.width;
  const sg = sh.getContext('2d');
  sg.scale(real / TP, real / TP);
  sg.translate(-gx0 * TP, -gy0 * TP);
  const k = TP / TILE;
  const near = b => b.x / TILE < gx0 + N + 4 && (b.x + b.w) / TILE > gx0 - 4 && b.y / TILE < gy0 + N + 6 && (b.y + b.h) / TILE > gy0 - 4;                 // пикселей текстуры на пиксель симуляции
  const pm = TP / (TILE * S);          // пикселей текстуры на метр
  sg.fillStyle = '#000';
  for (const b of buildings) {
    if (!near(b)) continue;
    const x0 = b.x * k, y0 = b.y * k, x1 = (b.x + b.w) * k, y1 = (b.y + b.h) * k;
    const L = b.h3d * 0.45 * pm, ox = -0.5 * L, oy = -0.85 * L;
    sg.beginPath();
    sg.moveTo(x0, y1); sg.lineTo(x1, y1); sg.lineTo(x1, y0);
    sg.lineTo(x1 + ox, y0 + oy); sg.lineTo(x0 + ox, y0 + oy); sg.lineTo(x0 + ox, y1 + oy);
    sg.closePath(); sg.fill();
  }
  for (const t of trees) { sg.beginPath(); sg.arc(t.x * k - 6, t.y * k - 9, 7, 0, Math.PI * 2); sg.fill(); }
  g.save();
  g.globalCompositeOperation = 'source-atop';   // только на суше, вода остаётся прозрачной
  g.globalAlpha = 0.38;
  g.filter = 'blur(4px)';
  g.drawImage(sh, gx0 * TP, gy0 * TP, N * TP, N * TP);
  // затемнение у основания стен
  g.globalAlpha = 0.45;
  g.filter = 'blur(3px)';
  g.strokeStyle = '#000';
  g.lineWidth = 5;
  for (const b of buildings) if (near(b)) g.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
  g.restore();
  return cv;
}

/* ===================== 7. СТАТИЧНЫЙ ГОРОД ===================== */
function addPalm(B, x, z, hgt) {
  addObstacle(x / S, z / S, 4);        // ствол — препятствие для людей и машин
  const lean = rand(0, Math.PI * 2), lx = Math.cos(lean), lz = Math.sin(lean);
  const segs = 6, seg = hgt / segs, bend = rand(0.6, 1.6);
  for (let i = 0; i < segs; i++) {
    const k = (i + 0.5) / segs;
    B.push(x + lx * k * k * bend, seg * (i + 0.5), z + lz * k * k * bend, 0.42 - k * 0.12, seg * 1.06, 0.42 - k * 0.12, lean + i, i % 2 ? C.trunk1 : C.trunk2);
  }
  const tx = x + lx * bend, tz = z + lz * bend, n = 7;
  const leaf = choice(LEAF_COLORS);
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2 + rand(-0.2, 0.2);
    B.push(tx + Math.cos(a) * 1.25, hgt - 0.3, tz + Math.sin(a) * 1.25, 2.8, 0.07, 0.62, a, leaf, 0, 0, -0.4);
  }
  B.push(tx, hgt - 0.2, tz, 0.6, 0.45, 0.6, 0, C.coco);
}

function buildStatic() {
  const B = R.staticBoxes;
  B.n = 0;
  // здания: у каждого свой стиль — стеклянный небоскрёб, офис, жилой дом с балконами, ар-деко, магазин
  for (const b of buildings) {
    if (b.style === 'house' || b.style === 'warehouse') { drawSmallBuilding(B, b); continue; }
    if (b.shape && b.shape !== 'box') { drawShapedBuilding(B, b); continue; }   // world.js: башни разной формы
    const cx = (b.x + b.w / 2) * S, cz = (b.y + b.h / 2) * S, w = b.w * S, d = b.h * S, h = b.h3d;
    const c = col(b.roof);
    const rim = col(b.edge);
    const st = b.style || 'deco';
    const FL = 3.3;                                          // высота этажа
    if (st === 'glass') {
      // нижняя часть во всю ширину, сверху — уступ поуже (как у настоящих небоскрёбов)
      const h1 = h * rand(0.55, 0.75), k = rand(0.68, 0.82);
      const tint = col(choice(['#2a4a66', '#1f3d4f', '#3a5570', '#28465a', '#4a5a6a']));
      B.push(cx, h1 / 2, cz, w, h1, d, 0, tint, 0, 4);
      B.push(cx, h1 + (h - h1) / 2, cz, w * k, h - h1, d * k, 0, tint, 0, 4);
      // стойки витража и межэтажные полосы
      for (const [ww, dd, y0, y1] of [[w, d, 0, h1], [w * k, d * k, h1, h]]) {
        const nx = Math.max(2, Math.round(ww / 3)), nz = Math.max(2, Math.round(dd / 3));
        for (let i = 1; i < nx; i++) B.push(cx - ww / 2 + ww * i / nx, (y0 + y1) / 2, cz, 0.12, y1 - y0, dd + 0.06, 0, rim);
        for (let i = 1; i < nz; i++) B.push(cx, (y0 + y1) / 2, cz - dd / 2 + dd * i / nz, ww + 0.06, y1 - y0, 0.12, 0, rim);
        for (let yy = y0 + FL * 2; yy < y1 - 1; yy += FL * 2) B.push(cx, yy, cz, ww + 0.08, 0.18, dd + 0.08, 0, rim);
        B.push(cx, y1 + 0.3, cz, ww + 0.3, 0.6, dd + 0.3, 0, rim);
      }
      // светящаяся корона на крыше
      B.push(cx, h + 1.4, cz, w * k * 0.7, 2.2, d * k * 0.7, 0, rim);
      B.push(cx, h + 2.6, cz, w * k * 0.72, 0.25, d * k * 0.72, 0, col(b.neon || '#bfefff'), 1.8);
      B.push(cx, h + 7, cz, 0.25, 9, 0.25, 0, C.grey);
      B.push(cx, h + 11.6, cz, 0.35, 0.35, 0.35, 0, C.red, 2.5);
    } else {
      B.push(cx, h / 2, cz, w, h, d, 0, c, 0, 1 + Math.random());
      if (st === 'office') {
        // ленточное остекление: сплошная полоса стекла на каждом этаже
        for (let yy = 4 + FL / 2; yy < h - 1.5; yy += FL) B.push(cx, yy, cz, w + 0.08, FL * 0.55, d + 0.08, 0, C.glass, 0, 4);
      } else if (st === 'apart') {
        // балконы: плиты и перила на двух длинных фасадах
        const along = w >= d, len = (along ? w : d) * 0.84;
        for (let yy = 4 + FL; yy < h - 2; yy += FL) for (const s of [-1, 1]) {
          const off = (along ? d : w) / 2 + 0.6;
          if (along) {
            B.push(cx, yy, cz + s * off, len, 0.16, 1.2, 0, rim);
            B.push(cx, yy + 0.5, cz + s * (off + 0.56), len, 0.9, 0.08, 0, C.glass, 0, 4);
          } else {
            B.push(cx + s * off, yy, cz, 1.2, 0.16, len, 0, rim);
            B.push(cx + s * (off + 0.56), yy + 0.5, cz, 0.08, 0.9, len, 0, C.glass, 0, 4);
          }
        }
      } else if (st === 'brick') {
        // кирпичный дом: ряды окон с белыми рамами, пилястры, пожарная лестница
        const nf = Math.max(2, Math.round(w / 3.2)), nd = Math.max(2, Math.round(d / 3.2));
        for (let yy = 4.4; yy < h - 1.2; yy += FL) {
          B.push(cx, yy, cz, w + 0.06, 1.5, d + 0.06, 0, col('#2b3340'), 0, 4);
          B.push(cx, yy - 0.82, cz, w + 0.16, 0.14, d + 0.16, 0, col('#e8e2d6'));
        }
        for (let i = 0; i <= nf; i++) for (const s of [-1, 1]) B.push(cx - w / 2 + w * i / nf, h / 2 + 1.5, cz + s * (d / 2 + 0.05), 0.5, h - 3, 0.14, 0, c);
        for (let i = 0; i <= nd; i++) for (const s of [-1, 1]) B.push(cx + s * (w / 2 + 0.05), h / 2 + 1.5, cz - d / 2 + d * i / nd, 0.14, h - 3, 0.5, 0, c);
        const fe = col('#1d1d20');
        for (let yy = 4; yy < h - 2; yy += FL) { B.push(cx + w * 0.25, yy, cz + d / 2 + 0.75, 2.6, 0.08, 1.4, 0, fe); B.push(cx + w * 0.25, yy + 0.55, cz + d / 2 + 1.42, 2.6, 1.1, 0.05, 0, fe); }
        if (h > 7) B.push(cx + w * 0.25, h / 2 + 1, cz + d / 2 + 1.0, 0.6, h - 4, 0.06, 0, fe, 0, 0, 0, 0);
      } else if (st === 'deco') {
        // ар-деко: вертикальные рёбра на фасаде и ступенчатая верхушка
        const nf = Math.max(2, Math.round(w / 4));
        for (let i = 0; i <= nf; i++) for (const s of [-1, 1]) B.push(cx - w / 2 + w * i / nf, h / 2 + 1.5, cz + s * (d / 2 + 0.15), 0.35, h - 3, 0.3, 0, rim);
        if (h > 16) {
          B.push(cx, h + 1.6, cz, w * 0.7, 3.2, d * 0.7, 0, c, 0, 1);
          B.push(cx, h + 3.6, cz, w * 0.4, 1.6, d * 0.4, 0, rim);
          if (b.neon) B.push(cx, h + 4.6, cz, 0.3, 2.2, 0.3, 0, col(b.neon), 2);
        }
      }
      // межэтажные выступы и карниз
      if (st !== 'office') for (let yy = 6.6; yy < h - 2; yy += 6.6) B.push(cx, yy, cz, w + 0.14, 0.14, d + 0.14, 0, rim);
      B.push(cx, h - 0.1, cz, w + 0.5, 0.4, d + 0.5, 0, rim);
    }
    // первый этаж: стеклянные витрины и козырёк
    B.push(cx, 1.45, cz, w + 0.08, 2.5, d + 0.08, 0, C.glass, 0, 4);
    B.push(cx, 2.95, cz, w + 0.3, 0.32, d + 0.3, 0, rim);
    for (let i = 0; i < 4; i++) B.push(cx - w / 2 + w * (i + 0.5) / 4, 1.45, cz, 0.3, 2.5, d + 0.12, 0, c);
    for (let i = 0; i < 4; i++) B.push(cx, 1.45, cz - d / 2 + d * (i + 0.5) / 4, w + 0.12, 2.5, 0.3, 0, c);
    // маркизы над витринами
    if (Math.random() < 0.6) {
      const ac = choice(UMBRELLA_COLORS);
      B.push(cx, 2.6, cz + d / 2 + 0.75, w * 0.8, 0.08, 1.5, 0, ac, 0, 0, 0, -0.35);
      B.push(cx, 2.6, cz - d / 2 - 0.75, w * 0.8, 0.08, 1.5, 0, ac, 0, 0, 0, 0.35);
    }
    // высоткам — водонапорный бак и антенна
    if (h > 28 && st !== "glass") {
      B.push(cx - w * 0.2, h + 1.7, cz - d * 0.2, 2.2, 2.2, 2.2, Math.random(), C.brown);
      B.push(cx + w * 0.22, h + 3, cz + d * 0.15, 0.15, 6, 0.15, 0, C.grey);
      B.push(cx + w * 0.22, h + 6.1, cz + d * 0.15, 0.25, 0.25, 0.25, 0, C.red, 2);
    }
    // бортик крыши (у стеклянной башни свой венец)
    if (st !== "glass") {
    B.push(cx, h + 0.3, cz - d / 2 + 0.15, w, 0.6, 0.3, 0, rim);
    B.push(cx, h + 0.3, cz + d / 2 - 0.15, w, 0.6, 0.3, 0, rim);
    B.push(cx - w / 2 + 0.15, h + 0.3, cz, 0.3, 0.6, d, 0, rim);
    B.push(cx + w / 2 - 0.15, h + 0.3, cz, 0.3, 0.6, d, 0, rim);
    // кондиционеры и вентиляция на крыше
    for (const dt of b.details) {
      B.push((b.x + dt.x + dt.w / 2) * S, h + 0.6, (b.y + dt.y + dt.h / 2) * S, dt.w * S, 1.2, dt.h * S, 0, C.grey);
    }
    }
    // неоновые полосы
    if (b.neon) {
      const nc = col(b.neon);
      for (const yy of st === "glass" ? [3.2] : [h - 0.6, 3.2]) {
        B.push(cx, yy, cz - d / 2 - 0.06, w + 0.1, 0.22, 0.12, 0, nc, 1.6);
        B.push(cx, yy, cz + d / 2 + 0.06, w + 0.1, 0.22, 0.12, 0, nc, 1.6);
        B.push(cx - w / 2 - 0.06, yy, cz, 0.12, 0.22, d + 0.1, 0, nc, 1.6);
        B.push(cx + w / 2 + 0.06, yy, cz, 0.12, 0.22, d + 0.1, 0, nc, 1.6);
      }
    }
    // вывески особых зданий
    if (b.icon === 'cross') {
      for (const s of [-1, 1]) {
        B.push(cx, h * 0.72, cz + s * (d / 2 + 0.12), 4, 1.2, 0.15, 0, C.red, 1.5);
        B.push(cx, h * 0.72, cz + s * (d / 2 + 0.12), 1.2, 4, 0.15, 0, C.red, 1.5);
      }
    } else if (b.icon === 'star') {
      B.push(cx - 3, h + 1.0, cz, 1.2, 0.8, 1.2, 0, C.red, 2);
      B.push(cx + 3, h + 1.0, cz, 1.2, 0.8, 1.2, 0, C.blue, 2);
      B.push(cx, h * 0.6, cz - d / 2 - 0.1, w * 0.6, 1.6, 0.15, 0, col('#e8e8ff'), 0.6);
    } else if (b.icon === 'gun') {
      B.push(cx, 5.5, cz - d / 2 - 0.25, w * 0.7, 2.2, 0.3, 0, col('#33ff66'), 1.8);
    } else if (b.icon === 'plane') {
      // терминал: стеклянный фасад к перрону и вывеска
      B.push(cx, h * 0.5, cz + d / 2 + 0.05, w * 0.94, h * 0.8, 0.12, 0, C.glass, 0, 4);
      B.push(cx, h + 1.6, cz + d / 2 - 1, w * 0.5, 2.2, 0.3, 0, col('#22f0ff'), 1.6);
      for (let i = -3; i <= 3; i++) B.push(cx + i * w / 7, h + 0.5, cz, 0.6, 1.0, d * 0.9, 0, rim);
    } else if (b.icon === 'tower') {
      // диспетчерская вышка: стеклянная кабина, крыша, антенна с огнём
      B.push(cx, h + 2, cz, w * 1.5, 3.2, d * 1.5, 0.785, C.glass, 0, 4);
      B.push(cx, h + 3.8, cz, w * 1.7, 0.4, d * 1.7, 0.785, rim);
      B.push(cx, h + 0.15, cz, w * 1.7, 0.3, d * 1.7, 0.785, rim);
      B.push(cx, h + 6, cz, 0.15, 4, 0.15, 0, C.grey);
      B.push(cx, h + 8.1, cz, 0.35, 0.35, 0.35, 0, C.red, 2.5);
    } else if (b.icon === 'hangar') {
      // ангар: полукруглая крыша из ступенек и большие ворота к перрону
      for (let i = 0; i < 5; i++) {
        const a = (i + 0.5) / 5 * Math.PI;
        B.push(cx + Math.cos(a) * w * 0.42, h + Math.sin(a) * 3, cz, w / 5 + 0.4, 0.5, d, 0, rim, 0, 0, a - Math.PI / 2);
      }
      B.push(cx, h * 0.45, cz + d / 2 + 0.06, w * 0.8, h * 0.85, 0.12, 0, col('#5d6670'));
      for (let i = -3; i <= 3; i++) B.push(cx + i * w * 0.11, h * 0.45, cz + d / 2 + 0.1, 0.08, h * 0.85, 0.06, 0, C.dark);
    }
  }
  // огни взлётной полосы, ветроуказатель
  for (const RW of [AIRPORT.runway, AIRPORT.runway2]) for (let tx = RW.x; tx < RW.x + RW.w; tx += 2) {
    const x = (tx + 0.5) * TILE * S;
    const edge = tx < RW.x + 2 ? col('#33ff66') : tx >= RW.x + RW.w - 2 ? col('#ff3333') : col('#fff3c0');
    B.push(x, 0.15, (RW.y + 0.05) * TILE * S, 0.25, 0.3, 0.25, 0, edge, 2.2);
    B.push(x, 0.15, (RW.y + RW.h - 0.05) * TILE * S, 0.25, 0.3, 0.25, 0, edge, 2.2);
  }
  const RW = AIRPORT.runway;
  for (const ty of [AIRPORT.taxi.y, AIRPORT.taxi2.y]) for (let tx = RW.x; tx < RW.x + RW.w; tx += 3) B.push((tx + 0.5) * TILE * S, 0.1, (ty + 0.5) * TILE * S, 0.2, 0.2, 0.2, 0, col('#3a8cff'), 2);
  marinaStatic(B);
  bridgeStatic(B);     // world.js: мосты с пилонами и арками
  fountainStatic(B);   // фонтаны на площадях
  trafficLightStatic(B);  // светофоры
  medianStatic(B);        // разделительные полосы и отбойники
  tunnelStatic(B);        // холм и тоннель
  overpassStatic(B);      // эстакада
  {
    const x = (RW.x + 6) * TILE * S, z = (RW.y - 2) * TILE * S;
    B.push(x, 3, z, 0.12, 6, 0.12, 0, C.grey);
    B.push(x + 1, 5.6, z, 2, 0.5, 0.5, 0, col('#ff7f1f'), 0.4);
  }
  // бетонная стена вокруг аэропорта с колючей проволокой и прожекторами
  {
    const T = TILE * S, concrete = col('#b9b4aa'), cap = col('#8e8a82'), wire = col('#55585c');
    for (let ty = AIR_Y0; ty <= AIR_Y1; ty++) for (let tx = AIR_X0; tx <= CITY_END; tx++) {
      if (!isAirWall(tx, ty)) continue;
      const x = (tx + 0.5) * T, z = (ty + 0.5) * T;
      const hz = ty === AIR_Y0 || ty === AIR_Y1;           // вдоль оси x
      const sx = hz ? T + 0.02 : 1.4, sz = hz ? 1.4 : T + 0.02;
      B.push(x, 2.5, z, sx, 5, sz, 0, concrete);
      B.push(x, 5.1, z, hz ? sx : 1.0, 0.25, hz ? 1.0 : sz, 0, cap);
      for (const s of [-0.25, 0.25]) B.push(x + (hz ? 0 : s), 5.55, z + (hz ? s : 0), hz ? sx : 0.06, 0.06, hz ? 0.06 : sz, 0, wire);
      B.push(x, 5.8, z, hz ? sx : 0.05, 0.05, hz ? 0.05 : sz, 0, wire);
      B.push(x, 1.2, z, hz ? sx + 0.01 : 0.72, 0.25, hz ? 0.72 : sz + 0.01, 0, col('#d33b3b'));   // красная полоса
      if ((tx + ty) % 4 === 0) {
        B.push(x, 6.2, z, 0.12, 1.4, 0.12, 0, C.grey);
        B.push(x, 6.9, z, 0.35, 0.25, 0.35, 0, C.bulb, 1.6);
      }
    }
    // башни у ворот и арка с вывеской
    const gz = (AIR_Y0 + 0.5) * T, gx0 = GATE.x0 * T, gx1 = (GATE.x1 + 1) * T;
    for (const x of [gx0 - T * 0.5, gx1 + T * 0.5]) {
      B.push(x, 6, gz, T * 0.9, 12, T * 0.9, 0, concrete);
      B.push(x, 12.3, gz, T * 1.05, 0.6, T * 1.05, 0, cap);
      B.push(x, 9, gz - T * 0.46, T * 0.5, 1.6, 0.1, 0, C.glass, 0, 4);
      for (const s of [-1, 1]) B.push(x, 4, gz + s * T * 0.47, 0.3, 0.3, 0.1, 0, C.amber, 2.5);
    }
    B.push((gx0 + gx1) / 2, 12.4, gz, gx1 - gx0 + T, 1.4, 1.0, 0, cap);                     // перекладина арки
    B.push((gx0 + gx1) / 2, 12.4, gz - 0.55, (gx1 - gx0) * 0.7, 1.0, 0.1, 0, col('#22f0ff'), 1.8);
    B.push((gx0 + gx1) / 2, 12.4, gz + 0.55, (gx1 - gx0) * 0.7, 1.0, 0.1, 0, col('#ff3fa4'), 1.8);
    B.push((gx0 + gx1) / 2, 0.1, gz, gx1 - gx0, 0.12, 0.3, 0, C.dark);                       // рельс створок
  }
  // фонари на углах кварталов
  for (const l of lamps) {
    const x = l.x * S, z = l.y * S;
    B.push(x, 3, z, 0.18, 6, 0.18, 0, C.lampPole);
    B.push(x, 6.05, z, 0.8, 0.22, 0.8, 0, C.lampPole);
    B.push(x, 5.88, z, 0.5, 0.12, 0.5, 0, C.bulb, 1.6);
  }
  // пальмы вдоль тротуаров
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    const t = tileAt(tx, ty);
    if (t === T_WALK) {
      const rd = (a, b) => { const t2 = tileAt(a, b); return t2 === T_ROAD || t2 === T_BRIDGE; };
      const corner = (rd(tx - 1, ty) || rd(tx + 1, ty)) && (rd(tx, ty - 1) || rd(tx, ty + 1));
      if (corner || (tx + ty) % 3 !== 0) continue;
      let ox = 0, oz = 0;
      if (tileAt(tx, ty - 1) === T_ROAD) oz = -0.28; else if (tileAt(tx, ty + 1) === T_ROAD) oz = 0.28;
      if (tileAt(tx - 1, ty) === T_ROAD) ox = -0.28; else if (tileAt(tx + 1, ty) === T_ROAD) ox = 0.28;
      if (!ox && !oz) continue;
      addPalm(B, (tx + 0.5 + ox) * TILE * S, (ty + 0.5 + oz) * TILE * S, rand(6.5, 10));
    } else if (t === T_SAND && Math.random() < 0.28) {
      addPalm(B, (tx + rand(0.2, 0.8)) * TILE * S, (ty + rand(0.2, 0.8)) * TILE * S, rand(7, 12));
    } else if (t === T_SAND && Math.random() < 0.12) {
      // пляжный зонтик и полотенце
      const x = (tx + rand(0.3, 0.7)) * TILE * S, z = (ty + rand(0.3, 0.7)) * TILE * S, uc = choice(UMBRELLA_COLORS);
      addObstacle(x / S, z / S, 2);
      B.push(x, 1.2, z, 0.08, 2.4, 0.08, 0, C.white);
      B.push(x, 2.45, z, 2.6, 0.12, 2.6, Math.random(), uc);
      B.push(x + 1.2, 0.03, z + 0.4, 1.8, 0.04, 0.9, 0, choice(UMBRELLA_COLORS));
    }
  }
  // деревья в парках
  for (const t of trees) addPalm(B, t.x * S, t.y * S, rand(6, 10));
  splitStatic();
}

// Город большой, поэтому статичные коробки делим на участки и рисуем только те,
// что попадают в кадр и не скрыты туманом
function splitStatic() {
  const B = R.staticBoxes, F = BOX_FLOATS, CH = 16 * TILE * S;
  const buckets = new Map();
  for (let i = 0; i < B.n; i++) {
    const o = i * F, key = Math.floor(B.data[o + 12] / CH) + ',' + Math.floor(B.data[o + 14] / CH);
    let list = buckets.get(key);
    if (!list) buckets.set(key, list = []);
    list.push(i);
  }
  R.chunks = [];
  for (const list of buckets.values()) {
    const b = new BoxBatch(list.length, false);
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (const i of list) {
      const o = i * F, d = B.data;
      b.data.set(d.subarray(o, o + F), b.n * F);
      b.n++;
      const r = 0.5 * (Math.hypot(d[o], d[o + 1], d[o + 2]) + Math.hypot(d[o + 4], d[o + 5], d[o + 6]) + Math.hypot(d[o + 8], d[o + 9], d[o + 10]));
      x0 = Math.min(x0, d[o + 12] - r); x1 = Math.max(x1, d[o + 12] + r);
      y0 = Math.min(y0, d[o + 13] - r); y1 = Math.max(y1, d[o + 13] + r);
      z0 = Math.min(z0, d[o + 14] - r); z1 = Math.max(z1, d[o + 14] + r);
    }
    b.upload();
    R.chunks.push({ b, x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 });
  }
  // временный сборщик больше не нужен
  if (B.buf) gl.deleteBuffer(B.buf);
  R.staticCount = B.n;
  R.staticBoxes = null;
}

// Участок виден, если его сфера внутри пирамиды камеры и ближе тумана
function chunkVisible(ch, planes, fogFar) {
  if (Math.hypot(ch.x - cam.eye[0], ch.y - cam.eye[1], ch.z - cam.eye[2]) - ch.r > fogFar + 10) return false;
  for (const p of planes) if (p[0] * ch.x + p[1] * ch.y + p[2] * ch.z + p[3] < -ch.r) return false;
  return true;
}
function frustumPlanes(m) {
  const row = i => [m[i], m[4 + i], m[8 + i], m[12 + i]];
  const r0 = row(0), r1 = row(1), r3 = row(3), r2 = row(2);
  const pl = [];
  for (const [a, s] of [[r0, 1], [r0, -1], [r1, 1], [r1, -1], [r2, 1], [r2, -1]]) {
    const p = [r3[0] + s * a[0], r3[1] + s * a[1], r3[2] + s * a[2], r3[3] + s * a[3]];
    const l = Math.hypot(p[0], p[1], p[2]);
    pl.push(p.map(v => v / l));
  }
  return pl;
}

/* ===================== 8. ИНИЦИАЛИЗАЦИЯ ===================== */
function renderInit() {
  R.progs.box = makeProgram(BOX_VS, BOX_FS);
  R.progs.ground = makeProgram(GROUND_VS, GROUND_FS);
  R.progs.ocean = makeProgram(OCEAN_VS, OCEAN_FS);
  R.progs.sky = makeProgram(SKY_VS, SKY_FS);
  R.progs.sprite = makeProgram(SPRITE_VS, SPRITE_FS);

  const cube = cubeGeometry();
  R.cubeBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, R.cubeBuf);
  gl.bufferData(gl.ARRAY_BUFFER, cube.v, gl.STATIC_DRAW);
  R.cubeIdx = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, R.cubeIdx);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cube.i, gl.STATIC_DRAW);

  // сборщик статичных коробок — только массив в памяти (на видеокарту идут готовые участки)
  R.staticBoxes = Object.assign(Object.create(BoxBatch.prototype), { max: 900000, n: 0, data: new Float32Array(900000 * BOX_FLOATS) });
  R.dynBoxes = new BoxBatch(14000, true);
  R.sprites = new SpriteBatch(4000);
  initMeshes();

  // земля
  const size = MAP_SIZE * TILE * S;
  R.groundSize = size;
  // земля — участками 2×2, у каждого своя текстура
  R.groundChunks = [];
  const GN = Math.ceil(MAP_SIZE / 2), cs = GN * TILE * S;
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  for (let cy = 0; cy < 2; cy++) for (let cx = 0; cx < 2; cx++) {
    const ox = cx * cs, oz = cy * cs;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const gb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([ox, oz, ox, oz + cs, ox + cs, oz, ox + cs, oz + cs]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, buildGroundCanvas(cx * GN, cy * GN, GN));
    gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    R.groundChunks.push({ vao, tex, ox, oz, size: cs });
  }

  // океан — сетка с волнами
  const N = 220, from = -1400, to = size + 1400, step = (to - from) / N;
  const v = [], idx = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) v.push(from + i * step, from + j * step);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  R.oceanVao = gl.createVertexArray();
  gl.bindVertexArray(R.oceanVao);
  const ob = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, ob);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const oi = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, oi);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(idx), gl.STATIC_DRAW);
  R.oceanCount = idx.length;
  gl.bindVertexArray(null);

  // небо — полноэкранный треугольник
  R.skyVao = gl.createVertexArray();
  gl.bindVertexArray(R.skyVao);
  const sb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, sb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  buildStatic();
}

/* ===================== 9. ОКРУЖЕНИЕ: НЕБО, СОЛНЦЕ, ТУМАН ===================== */
const SKY_KEYS = [
  { h: 0, top: [0.02, 0.01, 0.07], hor: [0.1, 0.06, 0.2], sun: [0.16, 0.2, 0.34], amb: [0.16, 0.15, 0.26] },
  { h: 5, top: [0.03, 0.02, 0.09], hor: [0.14, 0.08, 0.22], sun: [0.16, 0.2, 0.34], amb: [0.17, 0.16, 0.27] },
  { h: 6.5, top: [0.25, 0.3, 0.62], hor: [1.0, 0.62, 0.5], sun: [1.0, 0.62, 0.42], amb: [0.42, 0.34, 0.4] },
  { h: 9, top: [0.2, 0.5, 0.92], hor: [0.72, 0.87, 1.0], sun: [1.0, 0.95, 0.85], amb: [0.47, 0.52, 0.62] },
  { h: 16, top: [0.2, 0.48, 0.92], hor: [0.74, 0.87, 1.0], sun: [1.0, 0.95, 0.85], amb: [0.47, 0.52, 0.62] },
  { h: 18.3, top: [0.32, 0.2, 0.56], hor: [1.0, 0.5, 0.36], sun: [1.0, 0.55, 0.32], amb: [0.46, 0.33, 0.42] },
  { h: 19.7, top: [0.12, 0.05, 0.3], hor: [0.78, 0.26, 0.48], sun: [0.6, 0.32, 0.45], amb: [0.3, 0.21, 0.34] },
  { h: 21, top: [0.02, 0.01, 0.07], hor: [0.1, 0.06, 0.2], sun: [0.16, 0.2, 0.34], amb: [0.16, 0.15, 0.26] },
  { h: 24, top: [0.02, 0.01, 0.07], hor: [0.1, 0.06, 0.2], sun: [0.16, 0.2, 0.34], amb: [0.16, 0.15, 0.26] }
];
function computeEnv() {
  const h = (gameMinutes / 60) % 24;
  let i = 0;
  while (i < SKY_KEYS.length - 2 && SKY_KEYS[i + 1].h <= h) i++;
  const a = SKY_KEYS[i], b = SKY_KEYS[i + 1], t = (h - a.h) / (b.h - a.h);
  const mix3 = (p, q) => [lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t)];
  const th = (h - 6) / 12 * Math.PI;
  let sd = [Math.cos(th), Math.sin(th), -0.35];
  const l = Math.hypot(sd[0], sd[1], sd[2]);
  sd = sd.map(v => v / l);
  const night = clamp(darkness() / 0.65, 0, 1);
  const lightDir = sd[1] > 0.05 ? sd : [0.3, 0.85, 0.42];
  return {
    top: mix3(a.top, b.top), hor: mix3(a.hor, b.hor), sun: mix3(a.sun, b.sun), amb: mix3(a.amb, b.amb),
    sunDisk: sd, lightDir, night,
    fogNear: lerp(140, 70, night), fogFar: lerp(430, 260, night)
  };
}

function setCommon(pr, env) {
  const u = pr.u, s = (n) => (u[n] !== undefined ? u[n] : null);
  gl.uniformMatrix4fv(s('uVP'), false, R.vp);
  gl.uniform3fv(s('uSunDir'), env.lightDir);
  gl.uniform3fv(s('uSunCol'), env.sun);
  gl.uniform3fv(s('uAmb'), env.amb);
  gl.uniform3fv(s('uFogCol'), env.hor);
  gl.uniform3fv(s('uCamPos'), cam.eye);
  gl.uniform1f(s('uFogNear'), env.fogNear);
  gl.uniform1f(s('uFogFar'), env.fogFar);
  gl.uniform1f(s('uNight'), env.night);
  gl.uniform1f(s('uTime'), time);
  gl.uniform3fv(s('uSkyTop'), env.top);
  gl.uniform4fv(s('uLights'), R.lights);
  gl.uniform3fv(s('uLightCol'), R.lightCols);
  gl.uniform1i(s('uNumLights'), R.numLights);
}

/* ===================== 10. ТОЧЕЧНЫЕ ИСТОЧНИКИ СВЕТА ===================== */
function collectLights(env) {
  const list = [];
  // взрывы и выстрелы
  for (const f of flashes) {
    const k = clamp(f.life / f.max, 0, 1);
    list.push({ x: f.x * S, y: 2.5, z: f.y * S, r: f.r * S * 1.3, c: [3 * k, 1.6 * k, 0.6 * k], pr: 10 });
  }
  if (env.night > 0.15) {
    const lx = cam.look[0], lz = cam.look[2];
    // фары машины игрока
    const pc = player.inCar;
    if (pc && !pc.dead && pc.lightsOn) {
      list.push({ x: (pc.x + Math.cos(pc.angle) * 140) * S, y: 1.5, z: (pc.y + Math.sin(pc.angle) * 140) * S, r: 16, c: [1.4 * env.night, 1.3 * env.night, 1.0 * env.night], pr: 9 });
    }
    // мигалки ближайшей полицейской машины
    let best = null, bd = 1e9;
    for (const c of cars) if (c.sirenOn && !c.dead) { const d = Math.abs(c.x * S - lx) + Math.abs(c.y * S - lz); if (d < bd) { bd = d; best = c; } }
    if (best && bd < 120) {
      const red = Math.floor(time * 8) % 2;
      list.push({ x: best.x * S, y: 2.5, z: best.y * S, r: 14, c: red ? [2.2, 0.1, 0.1] : [0.1, 0.3, 2.4], pr: 8 });
    }
    // фонари рядом с камерой
    const near = [];
    for (const l of lamps) {
      const d = Math.abs(l.x * S - lx) + Math.abs(l.y * S - lz);
      if (d < 110) near.push({ l, d });
    }
    near.sort((a, b) => a.d - b.d);
    for (const { l } of near.slice(0, 6)) list.push({ x: l.x * S, y: 5.6, z: l.y * S, r: 17, c: [1.25 * env.night, 0.95 * env.night, 0.55 * env.night], pr: 1 });
  }
  list.sort((a, b) => b.pr - a.pr);
  R.numLights = Math.min(8, list.length);
  for (let i = 0; i < R.numLights; i++) {
    const L = list[i];
    R.lights.set([L.x, L.y, L.z, L.r], i * 4);
    R.lightCols.set(L.c, i * 3);
  }
}

/* ===================== 11. ДИНАМИЧЕСКИЕ ОБЪЕКТЫ ===================== */
// Каркас модели: позиция и оси после поворота (yaw — курс, pitch — тангаж, roll — крен).
// Детали задаются в локальных координатах: x — вперёд, y — вверх, z — вправо.
function makeFrame(X, Y, Z, yaw, pitch, roll) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  let c0 = [cy, 0, sy], c1 = [0, 1, 0], c2 = [-sy, 0, cy];
  if (pitch) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const n0 = [c0[0] * cp + c1[0] * sp, c0[1] * cp + c1[1] * sp, c0[2] * cp + c1[2] * sp];
    const n1 = [-c0[0] * sp + c1[0] * cp, -c0[1] * sp + c1[1] * cp, -c0[2] * sp + c1[2] * cp];
    c0 = n0; c1 = n1;
  }
  if (roll) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const n1 = [c1[0] * cr + c2[0] * sr, c1[1] * cr + c2[1] * sr, c1[2] * cr + c2[2] * sr];
    const n2 = [-c1[0] * sr + c2[0] * cr, -c1[1] * sr + c2[1] * cr, -c1[2] * sr + c2[2] * cr];
    c1 = n1; c2 = n2;
  }
  return { X, Y, Z, yaw, pitch, roll, c0, c1, c2 };
}
// Точка каркаса в мировых координатах
function fpos(f, lx, ly, lz) {
  return [f.X + f.c0[0] * lx + f.c1[0] * ly + f.c2[0] * lz, f.Y + f.c0[1] * lx + f.c1[1] * ly + f.c2[1] * lz, f.Z + f.c0[2] * lx + f.c1[2] * ly + f.c2[2] * lz];
}
// Коробка-деталь: dp/dr/dy — собственный доп. наклон, крен и поворот детали
function fpush(f, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) {
  const p = fpos(f, lx, ly, lz);
  R.dynBoxes.push(p[0], p[1], p[2], sx, sy, sz, f.yaw + dy, cl, emis, mode, f.pitch + dp, f.roll + dr);
}

function drawPickup3D(pk) {
  const D = R.dynBoxes;
  const X = pk.x * S, Z = pk.y * S, y = 0.8 + Math.sin(time * 3 + pk.x) * 0.15, r = time * 2;
  switch (pk.kind) {
    case 'money': D.push(X, y, Z, 0.55, 0.28, 0.3, r, C.money, 0.6); break;
    case 'health':
      D.push(X, y, Z, 0.5, 0.5, 0.5, r, C.white, 0.3);
      D.push(X, y, Z, 0.52, 0.14, 0.52, r, C.red, 1);
      D.push(X, y, Z, 0.14, 0.52, 0.52, r, C.red, 1);
      break;
    case 'armor': D.push(X, y, Z, 0.55, 0.6, 0.2, r, C.armor, 0.6); break;
    case 'weapon': D.push(X, y, Z, 0.7, 0.18, 0.18, r, C.gold, 0.8); D.push(X, y - 0.15, Z, 0.18, 0.3, 0.15, r, C.gold, 0.8); break;
  }
  R.sprites.push(X, y, Z, 0.9, 1, 0.9, 0.4, 0.25, 0, 3);
}

function marker3D(x, y, color, radius) {
  const c = col(color), X = x * S, Z = y * S;
  const pulse = 1 + Math.sin(time * 4) * 0.08;
  R.sprites.push(X, 0.07, Z, radius * S * pulse, c[0], c[1], c[2], 0.95, 1, 1);
  R.sprites.push(X, 0.06, Z, radius * S * pulse, c[0], c[1], c[2], 0.25, 1, 2);
  for (let i = 0; i < 4; i++) R.sprites.push(X, 0.6 + i * 0.7, Z, radius * S * 0.5, c[0], c[1], c[2], 0.16, 0, 3);
}

function buildDynamic(env) {
  const D = R.dynBoxes, SP = R.sprites;
  D.n = 0;
  meshesReset();
  estateDraw(env);
  SP.n = 0;
  const lx = cam.look[0] / S, lz = cam.look[2] / S;
  const near = (x, y, r) => Math.abs(x - lx) < r && Math.abs(y - lz) < r;

  // следы на земле (кровь, копоть)
  for (const d of decals) {
    if (!near(d.x, d.y, 2400)) continue;
    if (d.type === 'blood') SP.push(d.x * S, 0.03, d.y * S, d.r * S * 1.2, 0.35, 0, 0, 0.85, 1, 2);
    else if (d.type === 'scorch') SP.push(d.x * S, 0.03, d.y * S, d.r * S * 1.3, 0, 0, 0, 0.75, 1, 0);
    else SP.push(d.x * S, 0.03, d.y * S, d.r * S, 0, 0, 0, 0.35, 1, 0);
  }

  // метки
  if (shopOpen || near(LOC.shop.x, LOC.shop.y, 3000)) marker3D(LOC.shop.x, LOC.shop.y, '#33dd55', 32);
  marker3D(LOC.hospital.x, LOC.hospital.y, '#ff5555', 26);
  if (!mission) {
    for (const def of MISSIONS) { const g = def.giver(); if (near(g.x, g.y, 3000)) marker3D(g.x, g.y, '#ffcc00', 34); }
  } else if (mission.target) {
    marker3D(mission.target.x, mission.target.y, mission.def.color, mission.def.id === 'race' ? 90 : 42);
  }

  // предметы
  for (const pk of PICKUP_SPOTS) if (pk.respawn <= 0 && near(pk.x, pk.y, 2400)) drawPickup3D(pk);
  for (const pk of pickups) if (near(pk.x, pk.y, 2400)) drawPickup3D(pk);

  // машины
  for (const c of cars) if (near(c.x, c.y, c.T.fly ? 7000 : c.T.boat ? (c.T.small ? 3000 : 9000) : 2600)) drawCar3D(c, env);
  if (typeof netDraw3D === 'function') netDraw3D(env);

  // ворота аэропорта: две огромные створки разъезжаются в стороны
  if (near((GATE.x0 + GATE.x1 + 1) / 2 * TILE, AIR_Y0 * TILE, 3000)) {
    const D = R.dynBoxes, T = TILE * S, gz = (AIR_Y0 + 0.5) * T, gx0 = GATE.x0 * T, gx1 = (GATE.x1 + 1) * T;
    const half = (gx1 - gx0) / 2, o = GATE.open * half * 0.98, H = 9;
    const steel = col('#d8dde2'), bar = col('#7d848c'), yel = col('#f2c21a');
    for (const s of [-1, 1]) {
      const cx = s < 0 ? gx0 + half / 2 - o : gx1 - half / 2 + o;
      D.push(cx, H / 2, gz, half, 0.35, 0.5, 0, steel);                 // нижняя балка
      D.push(cx, H - 0.2, gz, half, 0.4, 0.5, 0, steel);                // верхняя балка
      D.push(cx, H * 0.5, gz, half, 0.3, 0.45, 0, steel);
      D.push(cx, 0.5, gz, half, 1.0, 0.55, 0, yel);
      for (let i = 0; i <= 14; i++) D.push(cx - half / 2 + half * i / 14, H / 2, gz, 0.16, H, 0.2, 0, i === 0 || i === 14 ? steel : bar);
      for (let i = 0; i < 6; i++) D.push(cx - half / 2 + half * (i + 0.5) / 6, 0.5, gz, half / 12, 1.02, 0.57, 0, C.dark);
      for (const k of [-0.3, 0.3]) D.push(cx + k * half, 0.15, gz, 0.6, 0.3, 0.6, 0, C.tire);   // колёса створки
    }
    // мигалки на башнях, пока ворота движутся
    if (GATE.moving && Math.floor(time * 4) % 2) for (const x of [gx0 - T * 0.5, gx1 + T * 0.5]) {
      D.push(x, 12.9, gz, 0.5, 0.5, 0.5, 0, C.amber, 3);
      SP.push(x, 12.9, gz, 3, 1, 0.6, 0.1, 0.9, 0, 3);
    }
  }

  trafficLightDynamic(D, SP, near);

  // люди
  for (const p of peds) {
    if (!near(p.x, p.y, 1900)) continue;
    const pants = PANTS[p.id % PANTS.length];
    if (p.dead) { drawDeadHuman(p.x, p.y, p.angle, col(p.color), col(p.skin), pants); continue; }
    if (p.state === 'dragged') {
      // водителя тащат из машины за ворот: сидит → выпрямляется, ноги волочатся
      drawHuman3D({ x: p.x, y: p.y, y3: p.dY3 || 0, lvl: p.lvl, angle: p.angle, anim: time * 9, moving: !!p.dMove, idle: time, lean: p.dLean || 0, sit: p.dSit || 0, guard: true,
        body: col(p.color), skin: col(p.skin), hair: col(p.hair), pants, kind: p.kind, scale: p.scale, fat: p.fat, female: p.female, look: Math.sin(time * 11) * 0.3 });
      continue;
    }
    if (p.state === 'knocked' && p.throwT > 0) {
      // толчок: водитель падает навзничь на асфальт
      const tm = p.throwMax || 0.6, k = 1 - p.throwT / tm, e = k * k * (3 - 2 * k);
      drawHuman3D({ x: lerp(p.tfx, p.x, e), y: lerp(p.tfy, p.y, e), y3: Math.sin(k * Math.PI) * 0.15 - e * 0.55, angle: p.angle, anim: time * 14, moving: true, idle: time, lean: -e * 1.35, guard: true,
        body: col(p.color), skin: col(p.skin), hair: col(p.hair), pants, kind: p.kind, scale: p.scale, fat: p.fat, female: p.female });
      continue;
    }
    if (p.state === 'knocked') { drawDeadHuman(p.x, p.y, p.angle + Math.PI, col(p.color), col(p.skin), pants, true); continue; }
    const armed = p.kind !== 'civ' && p.state === 'chase' && !(p.kind === 'cop' && stars() < 2);
    const sp = p.speedNow || 0;
    // стоящий человек поворачивает голову к игроку, если тот рядом
    let look = 0;
    if (sp === 0 && Math.hypot(player.x - p.x, player.y - p.y) < 220) look = clamp(angDiff(p.angle, Math.atan2(player.y - p.y, player.x - p.x)), -1.1, 1.1);
    drawHuman3D({
      x: p.x, y: p.y, angle: p.angle, anim: p.anim, idle: p.idle + p.id, moving: sp > 0, run: sp > 60,
      body: col(p.color), skin: col(p.skin), hair: col(p.hair), pants, shirt2: p.shirt2 ? col(p.shirt2) : null,
      weapon: armed ? p.weapon : null, aim: armed, kind: p.kind, punch: p.state === 'fight' && p.punchCd > 0.5,
      scale: p.scale, fat: p.fat, female: p.female, skirt: p.female && p.id % 2 === 0, phone: p.phone && !armed, bag: p.bag, look
    });
  }

  // игрок (во время посадки в машину его не видно — он уже на сиденье)
  const pl = player;
  if (!pl.inCar && !(pl.jack && pl.sitIn > 0.45) && !ESTATE.sleep) {
    if (pl.dead) drawDeadHuman(pl.x, pl.y, pl.angle, col(HERO.jacket), col(HERO.skin), col(HERO.pants));
    else {
      let targetAlt = 0;
      if (pl.jetpack) targetAlt = Math.max(5, (tileHeight[Math.floor(pl.y / TILE) * MAP_SIZE + Math.floor(pl.x / TILE)] || 0) + 3);
      else if (pl.inWater) targetAlt = -1.05;
      R.playerAlt = lerp(R.playerAlt, targetAlt, 0.08);
      const w = WEAPONS[pl.weapon];
      drawHuman3D({
        x: pl.x, y: pl.y, y3: R.playerAlt, angle: pl.angle, anim: pl.anim, idle: time, moving: pl.moving && !pl.jetpack, run: pl.moving && pl.running, kind: 'player',
        body: col(HERO.shirt), sleeve: col(HERO.jacket), jacket: col(HERO.jacket), skin: col(HERO.skin), hair: col(HERO.hair), pants: col(HERO.pants), shoes: col(HERO.shoes), fat: 1.1, scale: 1.04, beard: true,
        weapon: pl.jack ? 'fists' : pl.weapon, aim: pl.aiming && !pl.jack, punch: pl.punchT > 0 || (w.melee && pl.attackCd > w.rate - 0.15), jetpack: pl.jetpack,
        lvl: pl.lvl,
        lean: pl.jack ? pl.jack.lean || 0 : 0, grab: !!(pl.jack && pl.jack.grab && !(pl.punchT > 0))
      });
      if (pl.jetpack) {
        for (const s of [-0.14, 0.14]) {
          const fx = pl.x * S - Math.cos(pl.angle) * 0.3 - Math.sin(pl.angle) * s, fz = pl.y * S - Math.sin(pl.angle) * 0.3 + Math.cos(pl.angle) * s;
          SP.push(fx, R.playerAlt + 0.85, fz, 0.35 + Math.random() * 0.15, 1, 0.6, 0.15, 1, 0, 3);
        }
      }
    }
  } else R.playerAlt = 0;

  // пули — светящиеся трассеры
  for (const b of bullets) {
    const sp = Math.hypot(b.vx, b.vy) || 1, ln = 2.2;
    const dx = b.vx / sp, dy = b.vy / sp;
    D.push(b.x * S - dx * ln / 2, 1.35, b.y * S - dy * ln / 2, ln, 0.05, 0.05, Math.atan2(b.vy, b.vx), C.gold, 2.5);
  }
  // гранаты и ракеты
  for (const g of projectiles) {
    if (g.type === 'grenade') {
      const hgt = 0.15 + Math.max(0, Math.sin(Math.min(1, g.t / 0.7) * Math.PI) * 2.6);
      D.push(g.x * S, hgt, g.y * S, 0.22, 0.22, 0.22, time * 8, C.grenade, Math.floor(g.fuse * 6) % 2 ? 0.8 : 0);
      SP.push(g.x * S, 0.04, g.y * S, 0.25, 0, 0, 0, 0.4, 1, 0);
    } else {
      D.push(g.x * S, 1.4, g.y * S, 0.7, 0.16, 0.16, g.angle, C.grey);
      SP.push(g.x * S - Math.cos(g.angle) * 0.5, 1.4, g.y * S - Math.sin(g.angle) * 0.5, 0.5, 1, 0.6, 0.2, 1, 0, 3);
    }
  }

  // частицы (смотрят в камеру)
  for (const p of particles) {
    if (!near(p.x, p.y, 2000)) continue;
    const c = p._c || (p._c = p.color.split(',').map(n => n / 255));
    const age = p.max - p.life, k = clamp(p.life / p.max, 0, 1);
    let y, size = p.size * S * 1.6;
    if (p.type === 'smoke') { y = (p.h || 1) + age * 1.8; SP.push(p.x * S, y, p.y * S, size, c[0], c[1], c[2], k * 0.5, 0, 0); }
    else if (p.type === 'fire') { y = (p.h || 0.7) + age * 2.4; SP.push(p.x * S, y, p.y * S, size, c[0], c[1], c[2], k, 0, 3); }
    else {
      y = Math.max(0.05, (p.h || 1.1) + age * 3 - 6 * age * age);
      size = Math.max(0.07, p.size * S * 1.2);
      if (p.color === '150,0,0') SP.push(p.x * S, y, p.y * S, size, c[0], c[1], c[2], k, 0, 2);
      else SP.push(p.x * S, y, p.y * S, size, c[0], c[1], c[2], k, 0, 3);
    }
  }

  // ореолы фонарей ночью
  if (env.night > 0.2) {
    for (const l of lamps) {
      if (!near(l.x, l.y, 1900)) continue;
      SP.push(l.x * S, 5.75, l.y * S, 1.3, 1, 0.85, 0.5, 0.5 * env.night, 0, 3);
      SP.push(l.x * S, 0.05, l.y * S, 7, 1, 0.8, 0.45, 0.22 * env.night, 1, 3);
    }
  }
  D.upload();
}

/* ===================== 12. КАДР ===================== */
function renderFrame() {
  const dpr = Math.min(window.devicePixelRatio || 1, IS_TOUCH ? 1 : 1.5);   // на телефоне — меньше пикселей, игра быстрее
  const w = Math.floor(window.innerWidth * dpr), h = Math.floor(window.innerHeight * dpr);
  if (glCanvas.width !== w || glCanvas.height !== h) { glCanvas.width = w; glCanvas.height = h; }
  R.w = window.innerWidth; R.h = window.innerHeight;
  gl.viewport(0, 0, w, h);
  const insideCam = cam.inside && player.inCar;
  const proj = m4Perspective((insideCam ? 76 : 62) * Math.PI / 180, w / h, insideCam ? 0.05 : 0.25, 900);
  const view = m4LookAt(cam.eye, cam.look);
  R.vp = m4Mul(proj, view);
  R.invVP = m4Invert(R.vp);
  R.right = [view[0], view[4], view[8]];
  R.up = [view[1], view[5], view[9]];
  const env = computeEnv();
  R.env = env;
  collectLights(env);
  buildDynamic(env);

  gl.clearColor(env.hor[0], env.hor[1], env.hor[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.BLEND);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);

  // небо
  gl.disable(gl.DEPTH_TEST);
  gl.depthMask(false);
  let pr = R.progs.sky;
  gl.useProgram(pr.p);
  gl.uniformMatrix4fv(pr.u.uInvVP, false, R.invVP);
  gl.uniform3fv(pr.u.uCamPos, cam.eye);
  gl.uniform3fv(pr.u.uTop, env.top);
  gl.uniform3fv(pr.u.uHorizon, env.hor);
  gl.uniform3fv(pr.u.uSunDisk, env.sunDisk);
  gl.uniform3fv(pr.u.uSunCol, env.sun);
  gl.uniform1f(pr.u.uNight, env.night);
  gl.uniform1f(pr.u.uTime, time);
  gl.bindVertexArray(R.skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);

  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);
  // океан
  gl.disable(gl.CULL_FACE);
  pr = R.progs.ocean;
  gl.useProgram(pr.p);
  setCommon(pr, env);
  gl.uniform3fv(pr.u.uSunDisk, env.sunDisk);
  gl.bindVertexArray(R.oceanVao);
  gl.drawElements(gl.TRIANGLES, R.oceanCount, gl.UNSIGNED_INT, 0);
  // земля
  pr = R.progs.ground;
  gl.useProgram(pr.p);
  setCommon(pr, env);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(pr.u.uTex, 0);
  for (const gc of R.groundChunks) {
    gl.uniform1f(pr.u.uSize, gc.size);
    gl.uniform2f(pr.u.uOrigin, gc.ox, gc.oz);
    gl.bindTexture(gl.TEXTURE_2D, gc.tex);
    gl.bindVertexArray(gc.vao);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  gl.enable(gl.CULL_FACE);
  // коробки
  pr = R.progs.box;
  gl.useProgram(pr.p);
  setCommon(pr, env);
  const planes = frustumPlanes(R.vp);
  R.drawnChunks = 0;
  for (const ch of R.chunks) if (chunkVisible(ch, planes, env.fogFar)) { ch.b.draw(); R.drawnChunks++; }
  R.dynBoxes.draw();
  gl.disable(gl.CULL_FACE);
  meshesDraw();
  gl.enable(gl.CULL_FACE);
  // спрайты
  gl.disable(gl.CULL_FACE);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(-2, -2);
  pr = R.progs.sprite;
  gl.useProgram(pr.p);
  setCommon(pr, env);
  gl.uniform3fv(pr.u.uCamRight, R.right);
  gl.uniform3fv(pr.u.uCamUp, R.up);
  R.sprites.draw();
  gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  gl.bindVertexArray(null);
}

// Перевод точки мира в экранные координаты (для надписей HUD)
function projectToScreen(x, y, h) {
  const m = R.vp;
  if (!m) return { visible: false, x: 0, y: 0, dist: 1e9 };
  const X = x * S, Y = h, Z = y * S;
  const cx = m[0] * X + m[4] * Y + m[8] * Z + m[12];
  const cy = m[1] * X + m[5] * Y + m[9] * Z + m[13];
  const cw = m[3] * X + m[7] * Y + m[11] * Z + m[15];
  const dist = Math.hypot(X - cam.eye[0], Y - cam.eye[1], Z - cam.eye[2]);
  if (cw <= 0.1) return { visible: false, x: 0, y: 0, dist };
  return { visible: true, x: (cx / cw * 0.5 + 0.5) * R.w, y: (1 - (cy / cw * 0.5 + 0.5)) * R.h, dist };
}

/* ======================== meshes.js ======================== */
/* =====================================================================
   ПЛАВНЫЕ 3D-МОДЕЛИ (меши)
   Кузова машин, самолёты, люди и животные строятся из гладких
   поверхностей: сечения «протягиваются» вдоль оси (лофт), тела вращения
   (колёса, руль, фары) и сглаженные кубы (сиденья, мебель).
   Каждый вид меша рисуется одним вызовом с множеством экземпляров.
   ===================================================================== */

/* ---------- 1. Построение геометрии ---------- */
// Сетка из колец точек: rings[j][i] = [x, y, z]. Кольца замкнуты (closed) или нет.
// Нормали сглаживаются: каждая вершина берёт среднее нормалей соседних треугольников.
function gridGeo(rings, closed = true, capA = false, capB = false) {
  const M = rings[0].length, N = rings.length;
  const pos = [], idx = [];
  for (const r of rings) for (const p of r) pos.push(p[0], p[1], p[2]);
  const segI = closed ? M : M - 1;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < segI; i++) {
    const a = j * M + i, b = j * M + (i + 1) % M, c = (j + 1) * M + (i + 1) % M, d = (j + 1) * M + i;
    idx.push(a, b, c, a, c, d);
  }
  const g = { pos, idx, flat: [] };
  // крышки на концах: веер из центра (отдельные вершины — острый край)
  const cap = (r) => {
    let cx = 0, cy = 0, cz = 0;
    for (const p of r) { cx += p[0]; cy += p[1]; cz += p[2]; }
    cx /= M; cy /= M; cz /= M;
    g.flat.push({ c: [cx, cy, cz], r });
  };
  if (capA) cap(rings[0]);
  if (capB) cap(rings[N - 1]);
  return g;
}
// Собрать итоговые массивы: позиции + сглаженные нормали, плюс плоские крышки
function finishGeo(parts) {
  const v = [], ix = [];
  for (const g of parts) {
    const base = v.length / 6, n = g.pos.length / 3;
    const nor = new Float32Array(n * 3);
    for (let t = 0; t < g.idx.length; t += 3) {
      const a = g.idx[t] * 3, b = g.idx[t + 1] * 3, c = g.idx[t + 2] * 3, P = g.pos;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const wx = P[c] - P[a], wy = P[c + 1] - P[a + 1], wz = P[c + 2] - P[a + 2];
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      for (const k of [a, b, c]) { nor[k] += nx; nor[k + 1] += ny; nor[k + 2] += nz; }
    }
    for (let i = 0; i < n; i++) {
      const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1;
      v.push(g.pos[i * 3], g.pos[i * 3 + 1], g.pos[i * 3 + 2], nor[i * 3] / l, nor[i * 3 + 1] / l, nor[i * 3 + 2] / l);
    }
    for (const t of g.idx) ix.push(base + t);
    for (const f of g.flat) {
      const r = f.r, M = r.length;
      // нормаль крышки — по площади многоугольника
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < M; i++) {
        const p = r[i], q = r[(i + 1) % M];
        nx += (p[1] - q[1]) * (p[2] + q[2]); ny += (p[2] - q[2]) * (p[0] + q[0]); nz += (p[0] - q[0]) * (p[1] + q[1]);
      }
      const l = Math.hypot(nx, ny, nz) || 1;
      const b0 = v.length / 6;
      v.push(f.c[0], f.c[1], f.c[2], nx / l, ny / l, nz / l);
      for (const p of r) v.push(p[0], p[1], p[2], nx / l, ny / l, nz / l);
      for (let i = 0; i < M; i++) ix.push(b0, b0 + 1 + i, b0 + 1 + (i + 1) % M);
    }
  }
  return { v: new Float32Array(v), i: new Uint32Array(ix) };
}
const sgnPow = (x, e) => Math.sign(x) * Math.pow(Math.abs(x), e);

// Сфера радиуса 0.5
function sphereGeo(seg = 14) {
  const rings = [];
  for (let j = 0; j <= seg; j++) {
    const ph = -Math.PI / 2 + Math.PI * j / seg, r = [];
    for (let i = 0; i < seg * 2; i++) {
      const th = Math.PI * 2 * i / (seg * 2);
      r.push([Math.cos(ph) * Math.cos(th) * 0.5, Math.sin(ph) * 0.5, Math.cos(ph) * Math.sin(th) * 0.5]);
    }
    rings.push(r);
  }
  return gridGeo(rings, true);
}
// Сглаженный куб (суперэллипсоид) размером 1×1×1; e — «квадратность» (0.2 — почти куб, 1 — шар)
function rboxGeo(e = 0.25, seg = 12) {
  const rings = [];
  for (let j = 0; j <= seg; j++) {
    const ph = -Math.PI / 2 + Math.PI * j / seg, r = [];
    const cp = Math.cos(ph), sp = Math.sin(ph);
    for (let i = 0; i < seg * 2; i++) {
      const th = Math.PI * 2 * i / (seg * 2), ct = Math.cos(th), st = Math.sin(th);
      r.push([sgnPow(cp, e) * sgnPow(ct, e) * 0.5, sgnPow(sp, e) * 0.5, sgnPow(cp, e) * sgnPow(st, e) * 0.5]);
    }
    rings.push(r);
  }
  return gridGeo(rings, true);
}
// Тело вращения вокруг оси y: profile = [[радиус, высота], ...] снизу вверх
function latheGeo(profile, seg = 20, capA = true, capB = true) {
  const rings = profile.map(([rad, h]) => {
    const r = [];
    for (let i = 0; i < seg; i++) { const th = Math.PI * 2 * i / seg; r.push([Math.cos(th) * rad, h, Math.sin(th) * rad]); }
    return r;
  });
  return gridGeo(rings, true, capA && profile[0][0] > 0, capB && profile[profile.length - 1][0] > 0);
}
// Тор (бублик) в плоскости xz: большой радиус R, малый r
function torusGeo(R, r, seg = 24, side = 8) {
  const rings = [];
  for (let j = 0; j <= seg; j++) {
    const a = Math.PI * 2 * j / seg, ring = [];
    for (let i = 0; i < side; i++) {
      const b = Math.PI * 2 * i / side, rr = R + Math.cos(b) * r;
      ring.push([Math.cos(a) * rr, Math.sin(b) * r, Math.sin(a) * rr]);
    }
    rings.push(ring);
  }
  return gridGeo(rings, true);
}
// Повернуть геометрию: ось y модели становится осью axis ('x' или 'z')
function rotGeo(g, axis) {
  const P = g.pos;
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    if (axis === 'z') { P[i] = x; P[i + 1] = -z; P[i + 2] = y; }
    else { P[i] = y; P[i + 1] = -x; P[i + 2] = z; }
  }
  for (const f of g.flat) {
    const tr = p => axis === 'z' ? [p[0], -p[2], p[1]] : [p[1], -p[0], p[2]];
    f.c = tr(f.c); f.r = f.r.map(tr);
  }
  return g;
}

/* ---------- 2. Кривые профилей ---------- */
// Плавная интерполяция по ключам [[u, значение], ...] (косинусная — без изломов)
function curve(keys, u) {
  if (u <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (u <= keys[i][0]) {
      const a = keys[i - 1], b = keys[i], t = (u - a[0]) / (b[0] - a[0]);
      return a[1] + (b[1] - a[1]) * (1 - Math.cos(t * Math.PI)) / 2;
    }
  }
  return keys[keys.length - 1][1];
}
const smooth01 = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };

/* ---------- 3. Машины ---------- */
// Описание формы каждого кузова. u — позиция по длине (-1 корма, +1 нос).
// top — высота верхней линии (багажник, пояс, капот), wid — доля ширины,
// glass: g0..g1 — где стекло опирается на кузов, r0..r1 — крыша, roof — её высота.
// seat/eye/dash — для салона (u и метры).
const CAR_SPECS = {
  sedan: {
    L: 4.67, W: 1.92, clear: 0.27, wr: 0.35, wheels: [-0.62, 0.62], n: 3.2,
    top: [[-1, 0.78], [-0.93, 0.93], [-0.62, 0.99], [-0.45, 1.0], [0.3, 0.98], [0.62, 0.93], [0.92, 0.83], [1, 0.66]],
    wid: [[-1, 0.84], [-0.9, 0.97], [-0.6, 1], [0.7, 1], [0.93, 0.95], [1, 0.84]],
    glass: { g0: -0.6, r0: -0.33, r1: 0.16, g1: 0.42, roof: 1.43, inset: 0.8 },
    cut: [-0.52, 0.3], seat: -0.1, seatY: 0.5, eye: 1.17, dash: 0.33, dashY: 0.95,
    seats: 2, trim: '#2b2522', leather: '#d8c8a8'
  },
  hatch: {
    L: 4.0, W: 1.84, clear: 0.25, wr: 0.33, wheels: [-0.64, 0.64], n: 3,
    top: [[-1, 0.98], [-0.92, 1.02], [0.35, 0.96], [0.62, 0.92], [0.9, 0.82], [1, 0.66]],
    wid: [[-1, 0.9], [-0.9, 0.98], [0.7, 1], [0.93, 0.95], [1, 0.84]],
    glass: { g0: -0.95, r0: -0.86, r1: 0.12, g1: 0.42, roof: 1.5, inset: 0.8 },
    cut: [-0.6, 0.3], seat: -0.12, seatY: 0.5, eye: 1.2, dash: 0.33, dashY: 0.95,
    seats: 2, trim: '#26262a', leather: '#4a4a52'
  },
  sport: {
    L: 4.83, W: 2.0, clear: 0.17, wr: 0.35, wheels: [-0.63, 0.62], n: 3.6,
    top: [[-1, 0.72], [-0.88, 0.88], [-0.55, 0.92], [-0.2, 0.9], [0.3, 0.84], [0.7, 0.74], [0.95, 0.6], [1, 0.48]],
    wid: [[-1, 0.86], [-0.85, 1], [-0.45, 1.02], [0, 0.94], [0.5, 0.98], [0.9, 0.93], [1, 0.82]],
    glass: { g0: -0.48, r0: -0.26, r1: 0.0, g1: 0.33, roof: 1.17, inset: 0.76 },
    cut: [-0.4, 0.24], seat: -0.16, seatY: 0.36, eye: 0.98, dash: 0.24, dashY: 0.82,
    seats: 2, trim: '#1a1a1c', leather: '#b3262e', spoiler: true
  },
  muscle: {
    L: 4.9, W: 1.98, clear: 0.24, wr: 0.37, wheels: [-0.64, 0.62], n: 4,
    top: [[-1, 0.84], [-0.9, 0.96], [-0.55, 0.97], [0.5, 0.97], [0.9, 0.93], [1, 0.82]],
    wid: [[-1, 0.92], [-0.88, 1], [0.85, 1], [1, 0.9]],
    glass: { g0: -0.52, r0: -0.38, r1: -0.02, g1: 0.24, roof: 1.32, inset: 0.8 },
    cut: [-0.46, 0.2], seat: -0.2, seatY: 0.45, eye: 1.1, dash: 0.2, dashY: 0.95,
    seats: 2, trim: '#1c1c1e', leather: '#262628', scoop: true, stripes: true
  },
  suv: {
    L: 4.85, W: 2.04, clear: 0.42, wr: 0.44, wheels: [-0.62, 0.62], n: 4.5,
    top: [[-1, 1.08], [-0.92, 1.24], [0.45, 1.24], [0.62, 1.2], [0.9, 1.12], [1, 0.95]],
    wid: [[-1, 0.92], [-0.92, 1], [0.88, 1], [1, 0.9]],
    glass: { g0: -0.92, r0: -0.88, r1: 0.18, g1: 0.42, roof: 1.92, inset: 0.86 },
    cut: [-0.7, 0.3], seat: -0.08, seatY: 0.82, eye: 1.55, dash: 0.33, dashY: 1.22,
    seats: 3, trim: '#2a2a2e', leather: '#6b4a32', rails: true
  },
  van: {
    L: 5.3, W: 2.06, clear: 0.3, wr: 0.38, wheels: [-0.62, 0.66], n: 6,
    top: [[-1, 2.2], [-0.96, 2.28], [0.3, 2.28], [0.34, 1.2], [0.7, 1.12], [0.92, 1.02], [1, 0.86]],
    wid: [[-1, 0.95], [-0.96, 1], [0.9, 1], [1, 0.9]],
    glass: { g0: 0.3, r0: 0.3, r1: 0.36, g1: 0.62, roof: 2.22, inset: 0.92 },
    cut: [0.12, 0.5], seat: 0.36, seatY: 0.78, eye: 1.55, dash: 0.62, dashY: 1.15,
    seats: 1, trim: '#3a3a3e', leather: '#3d4250', panelVan: true
  },
  limo: {
    L: 6.6, W: 2.02, clear: 0.26, wr: 0.36, wheels: [-0.72, 0.72], n: 3.4,
    top: [[-1, 0.8], [-0.95, 0.94], [-0.72, 1.0], [0.48, 0.99], [0.72, 0.94], [0.95, 0.84], [1, 0.68]],
    wid: [[-1, 0.86], [-0.94, 0.98], [-0.7, 1], [0.78, 1], [0.95, 0.95], [1, 0.84]],
    glass: { g0: -0.7, r0: -0.55, r1: 0.3, g1: 0.5, roof: 1.45, inset: 0.82 },
    cut: [-0.62, 0.42], seat: 0.15, seatY: 0.5, eye: 1.17, dash: 0.44, dashY: 0.95,
    seats: 3, trim: '#1a1a1a', leather: '#e8dcc4'
  },
  truck: {
    L: 7.33, W: 2.5, clear: 0.45, wr: 0.5, wheels: [-0.46, -0.24, 0.66], n: 7,
    top: [[-1, 1.05], [0.28, 1.05], [0.32, 1.85], [0.9, 1.8], [0.96, 1.6], [1, 1.25]],
    wid: [[-1, 0.86], [0.28, 0.86], [0.32, 1], [1, 0.98]],
    glass: { g0: 0.32, r0: 0.33, r1: 0.88, g1: 0.98, roof: 2.85, inset: 0.94 },
    cut: [0.4, 0.86], seat: 0.58, seatY: 1.45, eye: 2.25, dash: 0.86, dashY: 1.85,
    seats: 1, trim: '#3a3a3e', leather: '#555a66', cargo: true
  },
  ambulance: {
    L: 5.67, W: 2.1, clear: 0.32, wr: 0.38, wheels: [-0.6, 0.66], n: 6,
    top: [[-1, 2.35], [-0.96, 2.42], [0.3, 2.42], [0.34, 1.25], [0.7, 1.15], [0.92, 1.04], [1, 0.88]],
    wid: [[-1, 0.96], [-0.96, 1], [0.9, 1], [1, 0.9]],
    glass: { g0: 0.3, r0: 0.3, r1: 0.36, g1: 0.62, roof: 2.3, inset: 0.92 },
    cut: [0.12, 0.5], seat: 0.36, seatY: 0.8, eye: 1.58, dash: 0.62, dashY: 1.18,
    seats: 1, trim: '#d8d8d8', leather: '#3d4250', panelVan: true
  }
};
CAR_SPECS.police = CAR_SPECS.sedan;
CAR_SPECS.taxi = CAR_SPECS.sedan;

// Поверхность кузова: высота низа с арками колёс, верх, полуширина
function carProfile(sp, u) {
  let yb = sp.clear;
  const hu = sp.L / 2;
  for (const w of sp.wheels) {
    const d = Math.abs(u - w) * hu, R = sp.wr + 0.07;
    if (d < R) yb = Math.max(yb, sp.clear + (Math.sqrt(R * R - d * d) + sp.wr - sp.clear) * 0.95);
  }
  // свесы бамперов чуть приподняты
  yb += smooth01((Math.abs(u) - 0.86) / 0.14) * 0.1;
  return { yb, yt: curve(sp.top, u), w: curve(sp.wid, u) * sp.W / 2 };
}
// Сечение кузова — суперэллипс. cut>0 — в салоне сверху «вырез» (видно, если смотреть изнутри)
function bodyRing(sp, u, M, cut, door = 0) {
  const { yb, yt, w } = carProfile(sp, u);
  const x = u * sp.L / 2, cy = (yb + yt) / 2, ry = (yt - yb) / 2, e = 2 / sp.n;
  const floor = sp.clear + 0.18, ring = [];
  for (let i = 0; i < M; i++) {
    const th = Math.PI * 2 * i / M, c = Math.cos(th), s = Math.sin(th);
    let z = w * sgnPow(c, e), y = cy + ry * sgnPow(s, e);
    if (cut > 0 && s > 0) {
      const inner = w - 0.11;
      const k = smooth01((inner - Math.abs(z)) / 0.05) * cut;     // 1 — внутри салона, 0 — над дверью
      y = y - (y - floor) * k;
      if (k > 0.02) z *= 1 - 0.04 * k;
    }
    // проём открытой двери водителя (левый борт): боковина опускается до порога
    if (door > 0 && c < 0) {
      const sill = yb + 0.16, kd = door * smooth01((-c - 0.08) / 0.3);
      if (y > sill) y = y - (y - sill) * kd;
      if (kd > 0.02 && s > -0.3) z *= 1 - 0.05 * kd;
    }
    ring.push([x, y, z]);
  }
  return ring;
}
function carBodyGeo(sp, withCut, withDoor) {
  const G = sp.glass, uh = G.g1 - 0.1 / sp.L;
  const dlen = sp.seats >= 2 && !sp.panelVan ? (G.g1 - (G.r0 + G.r1) / 2) * sp.L / 2 : sp.L * 0.28, du = 2 * dlen / sp.L;
  const rings = [], N = 64, M = 44;
  for (let j = 0; j <= N; j++) {
    const u = -1 + 2 * j / N;
    let cut = 0;
    if (withCut) cut = smooth01((u - sp.cut[0]) / 0.06) * smooth01((sp.cut[1] - u) / 0.06);
    const door = withDoor ? smooth01((u - (uh - du)) / 0.03) * smooth01((uh - u) / 0.03) : 0;
    rings.push(bodyRing(sp, u, M, cut, door));
  }
  return gridGeo(rings, true, true, true);
}
// Высота и ширина стекла (кабины) на позиции u
function glassProfile(sp, u) {
  const G = sp.glass;
  const base = curve(sp.top, u) - 0.03;
  let h;
  if (u < G.r0) h = smooth01((u - G.g0) / Math.max(0.001, G.r0 - G.g0));
  else if (u > G.r1) h = smooth01((G.g1 - u) / Math.max(0.001, G.g1 - G.r1));
  else h = 1;
  const top = base + (G.roof - base) * Math.pow(h, 0.8);
  return { yb: base, yt: top, wb: curve(sp.wid, u) * sp.W / 2 * 0.97, wt: curve(sp.wid, u) * sp.W / 2 * G.inset };
}
function carGlassGeo(sp) {
  const G = sp.glass, rings = [], N = 28, M = 32;
  for (let j = 0; j <= N; j++) {
    const u = G.g0 + (G.g1 - G.g0) * j / N;
    const g = glassProfile(sp, u), x = u * sp.L / 2, ring = [];
    const cy = (g.yb + g.yt) / 2, ry = Math.max(0.005, (g.yt - g.yb) / 2);
    for (let i = 0; i < M; i++) {
      const th = Math.PI * 2 * i / M, c = Math.cos(th), s = Math.sin(th);
      const y = cy + ry * sgnPow(s, 0.25);
      const t = (y - g.yb) / Math.max(0.01, g.yt - g.yb);
      ring.push([x, y, (g.wb + (g.wt - g.wb) * t) * sgnPow(c, 0.25)]);
    }
    rings.push(ring);
  }
  return gridGeo(rings, true, true, true);
}
// Крыша — тонкая панель цвета кузова поверх стекла
function carRoofGeo(sp) {
  const G = sp.glass, rings = [], N = 16, M = 24;
  const a = G.r0 - (G.r0 - G.g0) * 0.08, b = G.r1 + (G.g1 - G.r1) * 0.1;
  for (let j = 0; j <= N; j++) {
    const u = a + (b - a) * j / N;
    const g = glassProfile(sp, u), x = u * sp.L / 2, ring = [];
    const yt = g.yt + 0.035, yb = g.yt - 0.05, w = g.wt + 0.025;
    for (let i = 0; i < M; i++) {
      const th = Math.PI * 2 * i / M, c = Math.cos(th), s = Math.sin(th);
      ring.push([x, (yt + yb) / 2 + (yt - yb) / 2 * sgnPow(s, 0.4), w * sgnPow(c, 0.3)]);
    }
    rings.push(ring);
  }
  return gridGeo(rings, true, true, true);
}

/* ---------- 4. Самолёты ---------- */
// Фюзеляж: круглые сечения, нос и хвост сужаются
function fuselageGeo(L, R, noseK, tailUp, tailK) {
  const rings = [], N = 40, M = 28;
  for (let j = 0; j <= N; j++) {
    const u = -1 + 2 * j / N, x = u * L / 2;
    let r = R, yc = 0;
    if (u > 1 - noseK) { const t = (u - (1 - noseK)) / noseK; r = R * Math.sqrt(Math.max(0.0004, 1 - t * t)); yc = -R * 0.15 * t; }
    if (u < -1 + tailK) { const t = ((-1 + tailK) - u) / tailK; r = R * (1 - t * 0.82); yc = tailUp * t * t; }
    const ring = [];
    for (let i = 0; i < M; i++) { const th = Math.PI * 2 * i / M; ring.push([x, yc + Math.sin(th) * r, Math.cos(th) * r * 0.96]); }
    rings.push(ring);
  }
  return gridGeo(rings, true, true, true);
}
// Крыло с профилем (каплевидное сечение), сужается к концу; ось размаха — z (0..1), хорда — x
function wingGeo(root, tip, sweep, thick, dihedral = 0) {
  const rings = [], N = 10, M = 18;
  for (let j = 0; j <= N; j++) {
    const t = j / N, ch = root + (tip - root) * t, x0 = -sweep * t, z = t, y0 = dihedral * t;
    const ring = [];
    for (let i = 0; i < M; i++) {
      const a = Math.PI * 2 * i / M, c = Math.cos(a), s = Math.sin(a);
      const px = (c * 0.5) * ch, k = 0.5 + c * 0.5;                // 0 — задняя кромка, 1 — передняя
      const th = thick * ch * Math.sqrt(Math.max(0, 1 - c * c)) * (0.6 + 0.6 * k);
      ring.push([x0 + px, y0 + (s > 0 ? th : -th * 0.55), z]);
    }
    rings.push(ring);
  }
  return gridGeo(rings, true, true, true);
}

/* ---------- 5. Человек ---------- */
// Торс: сечения от таза к плечам (ширина плеч, талия, бёдра), высота 1
function torsoGeo(female) {
  const keys = female
    ? [[0, 0.82, 0.62], [0.18, 0.8, 0.6], [0.45, 0.62, 0.5], [0.7, 0.78, 0.66], [0.9, 0.86, 0.6], [1, 0.5, 0.42]]
    : [[0, 0.78, 0.6], [0.2, 0.76, 0.58], [0.48, 0.74, 0.56], [0.72, 0.9, 0.62], [0.92, 1, 0.6], [1, 0.52, 0.45]];
  const rings = [], M = 20;
  for (let j = 0; j <= 12; j++) {
    const t = j / 12;
    const wz = curve(keys.map(k => [k[0], k[1]]), t) * 0.5, wx = curve(keys.map(k => [k[0], k[2]]), t) * 0.5;
    const ring = [];
    for (let i = 0; i < M; i++) { const a = Math.PI * 2 * i / M; ring.push([Math.cos(a) * wx, t - 0.5, Math.sin(a) * wz]); }
    rings.push(ring);
  }
  return gridGeo(rings, true, true, true);
}

/* ---------- 6. Регистрация всех мешей ---------- */
function initMeshes() {
  const defs = {
    sphere: [sphereGeo(14)],
    sphereLo: [sphereGeo(8)],
    rbox: [rboxGeo(0.22, 10)],
    rboxSoft: [rboxGeo(0.45, 10)],
    cyl: [latheGeo([[0.5, -0.5], [0.5, 0.5]], 16)],
    cylLo: [latheGeo([[0.5, -0.5], [0.5, 0.5]], 8)],
    cone: [latheGeo([[0.5, -0.5], [0.0, 0.5]], 16)],
    // шина: скруглённый профиль, ось — z
    tire: [rotGeo(latheGeo([[0.3, -0.5], [0.42, -0.5], [0.49, -0.4], [0.5, -0.2], [0.5, 0.2], [0.49, 0.4], [0.42, 0.5], [0.3, 0.5]], 22, false, false), 'z')],
    // диск колеса с вогнутой серединой, ось — z
    rim: [rotGeo(latheGeo([[0.0, 0.3], [0.12, 0.28], [0.2, 0.15], [0.36, 0.05], [0.4, 0.2], [0.42, 0.3], [0.3, -0.3], [0.0, -0.3]], 20, false, false), 'z')],
    torus: [torusGeo(0.5, 0.1, 28, 8)],
    lens: [rotGeo(latheGeo([[0.5, -0.5], [0.5, 0.2], [0.42, 0.4], [0.25, 0.5], [0, 0.52]], 16, true, false), 'x')],
    torso: [torsoGeo(false)],
    torsoF: [torsoGeo(true)],
    wing: [wingGeo(1, 0.45, 0.35, 0.12, 0.04)],
    wingSwept: [wingGeo(1, 0.3, 0.9, 0.11, 0.08)],
    fin: [wingGeo(1, 0.5, 0.7, 0.1, 0)],
    finStraight: [wingGeo(1, 0.6, 0.25, 0.1, 0)],
    fuseProp: [fuselageGeo(1, 0.5, 0.28, 0.18, 0.4)],
    fuseJet: [fuselageGeo(1, 0.5, 0.12, 0.2, 0.3)],
    nacelle: [rotGeo(latheGeo([[0.38, -0.5], [0.5, -0.3], [0.5, 0.3], [0.44, 0.5]], 18, true, true), 'x')],
    prop: [rboxGeo(0.5, 6)]
  };
  for (const [type, sp] of Object.entries(CAR_SPECS)) {
    if (type === "police" || type === "taxi") continue;
    defs['body_' + type] = [carBodyGeo(sp, false)];
    defs['bodyCut_' + type] = [carBodyGeo(sp, true)];
    defs['bodyDoor_' + type] = [carBodyGeo(sp, true, true)];
    defs['glass_' + type] = [carGlassGeo(sp)];
    defs['roof_' + type] = [carRoofGeo(sp)];
  }
  if (typeof extraMeshDefs === 'function') Object.assign(defs, extraMeshDefs());
  R.meshes = {};
  for (const [name, parts] of Object.entries(defs)) {
    const geo = finishGeo(parts);
    const vb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, geo.v, gl.STATIC_DRAW);
    const ib = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.i, gl.STATIC_DRAW);
    const big = /^(body|glass|roof|fuse|wing|fin|hull)/.test(name);
    R.meshes[name] = new BoxBatch(big ? 220 : 2600, true, { buf: vb, idx: ib, count: geo.i.length, type: gl.UNSIGNED_INT });
  }
}
// Экземпляр меша (как коробка: центр, размеры-масштаб, поворот)
function mesh(name, cx, cy, cz, sx, sy, sz, yaw, cl, emis = 0, mode = 0, pitch = 0, roll = 0) {
  R.meshes[name].push(cx, cy, cz, sx, sy, sz, yaw, cl, emis, mode, pitch, roll);
}
// Меш в каркасе модели (локальные координаты x — вперёд, y — вверх, z — вправо)
function fmesh(name, f, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) {
  const p = fpos(f, lx, ly, lz);
  R.meshes[name].push(p[0], p[1], p[2], sx, sy, sz, f.yaw + dy, cl, emis, mode, f.pitch + dp, f.roll + dr);
}
function meshesReset() { for (const k in R.meshes) R.meshes[k].n = 0; }
function meshesDraw() {
  // сначала непрозрачное, потом стёкла с прозрачностью (без записи глубины)
  for (const k in R.meshes) { const b = R.meshes[k]; if (b.n) { b.upload(); if (!k.startsWith("glass_")) b.draw(); } }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  for (const k in R.meshes) if (k.startsWith("glass_") && R.meshes[k].n) R.meshes[k].draw();
  gl.depthMask(true);
  gl.disable(gl.BLEND);
}

/* ======================== models.js ======================== */
/* =====================================================================
   МОДЕЛИ: машины, салоны, самолёты, люди (из гладких мешей)
   ===================================================================== */

// Внешность героя: крепкий мужик с бородой, кожаная куртка, белая футболка, джинсы
const HERO = { jacket: '#4a2f20', shirt: '#efefea', skin: '#cf9a66', hair: '#17110c', pants: '#2b3d5c', shoes: '#3a2416' };
const MC = {
  chrome: col('#d9dde2'), trim: col('#26262a'), carpet: col('#1c1c1f'), black: col('#0d0d0f'),
  lensW: col('#f6f2e6'), drl: col('#e9f6ff'), red: col('#e0141e'), redDim: col('#5a0b0d'),
  plate: col('#f4f2e8'), screen: col('#1c6aa8'), needle: col('#ff5030'), ambient: col('#30d8ff'),
  eyeW: col('#f4f4f0'), pupil: col('#1d140e'), mouth: col('#8e4a42'), brow: col('#2a1d14'),
  rubber: col('#151517'), gear: col('#8a9096'), zebra: col('#f0f0ea')
};
const specOf = c => CAR_SPECS[c.type] || CAR_SPECS.sedan;
const meshType = c => (c.type === 'police' || c.type === 'taxi' || !CAR_SPECS[c.type]) ? 'sedan' : c.type;
const insideView = c => cam.inside && c === player.inCar;

// Кузов как каркас (крен и клевок); у самолёта — на высоте полёта
function vehicleFrame(c) {
  if (c.T.boat) return boatFrame(c);
  const X = c.x * S, Z = c.y * S, sink = c.sinking ? c.sinking * 0.8 : 0;
  if (c.T.fly) return makeFrame(X, c.alt + c.T.gear - sink, Z, c.angle, c.dead ? 0 : c.pitchA, c.dead ? 0 : c.bank);
  const idle = c.driver && !c.dead && Math.abs(c.speed) < 8 ? Math.sin(time * 47 + c.id) * 0.006 : 0;
  const gh = groundH(c.x, c.y, c.lvl), gp = gh ? groundPitch(c.x, c.y, c.angle, c.lvl) : 0;   // на мосту — выше и с наклоном
  return makeFrame(X, gh - sink + idle, Z, c.angle, (c.dead ? 0 : c.pitchVis) + gp, c.dead ? 0 : c.rollVis);
}
// Где сидит водитель, руль, приборная панель (локальные метры)
function cabinOf(c) {
  if (c.T.cab) return extraCabin(c);
  if (c.T.fly) {
    const L = c.T.len * S;
    return c.type === 'jet'
      ? { eyeX: L * 0.43, eyeY: 0.55, z: -0.45, xs: L * 0.41, ys: -0.15, xw: L * 0.455, yw: 0.2, xd: L * 0.47, yd: 0.42 }
      : { eyeX: L * 0.12, eyeY: 0.78, z: -0.26, xs: L * 0.1, ys: 0.05, xw: L * 0.19, yw: 0.48, xd: L * 0.22, yd: 0.62 };
  }
  if (c.type === 'tank') return { eyeX: -0.2, eyeY: 2.95, z: 0 };
  const sp = specOf(c), L = sp.L, W = sp.W, G = sp.glass;
  const xs = sp.seat * L / 2, eyeX = xs - 0.06;
  const xw = eyeX + 0.47, yw = sp.eye - 0.34;
  return {
    sp, L, W, xs, ys: sp.seatY, eyeX, eyeY: sp.eye, z: -W * 0.23, xw, yw,
    xd: Math.max(sp.dash * L / 2, xw + 0.14), yd: sp.dashY, roofY: G.roof,
    xr0: G.r0 * L / 2, xr1: G.r1 * L / 2
  };
}
function seatEye(c) {
  const cb = cabinOf(c);
  return fpos(vehicleFrame(c), cb.eyeX, cb.eyeY, cb.z);
}

// Цилиндр («кость») между двумя точками каркаса
function limb(f, ax, ay, az, bx, by, bz, w, cl, name = 'cyl', mode = 0) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.hypot(dx, dy, dz) || 0.001;
  const r = Math.asin(clamp(dz / len, -1, 1)), p = Math.atan2(-dx, dy);
  fmesh(name, f, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, w, len, w, cl, 0, mode, p, r);
}
// Точка на боковой поверхности кузова (z) на высоте y
function sideZ(sp, u, y) {
  const pr = carProfile(sp, u), cy = (pr.yb + pr.yt) / 2, ry = (pr.yt - pr.yb) / 2;
  const t = Math.min(1, Math.abs((y - cy) / ry));
  return pr.w * Math.pow(1 - Math.pow(t, sp.n), 1 / sp.n);
}
const yAt = (sp, u, k) => { const p = carProfile(sp, u); return p.yb + (p.yt - p.yb) * k; };

/* ---------------------- МАШИНЫ ---------------------- */
function drawCar3D(c, env) {
  if (c.T.heli) return drawHeli3D(c, env);
  if (c.T.boat) return drawBoat3D(c, env);
  if (c.T.fly && c.T.cab) return drawPlaneExtra(c, env);
  if (c.T.fly) return drawPlane3D(c, env);
  if (c.type === 'tank') return drawTank3D(c, env);
  const sp = specOf(c), mt = meshType(c), G = sp.glass;
  const SP = R.sprites, L = sp.L, W = sp.W, X = c.x * S, Z = c.y * S;
  const sink = c.sinking ? c.sinking * 0.8 : 0, dead = c.dead, inside = insideView(c);
  const GH = groundH(c.x, c.y, c.lvl);
  if (!sink) SP.push(X, 0.04 + GH, Z, L * 0.62, 0, 0, 0, 0.62, 1, 0);
  const f = vehicleFrame(c), wf = makeFrame(X, GH - sink, Z, c.angle, GH ? groundPitch(c.x, c.y, c.angle, c.lvl) : 0, 0);
  const K = cl => (dead ? C.dead : cl);
  let paint = K(col(c.type === 'ambulance' ? '#f4f4f4' : c.color));
  const near = Math.abs(X - cam.eye[0]) + Math.abs(Z - cam.eye[2]) < 55;
  const M = (name, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) =>
    fmesh(name, f, lx, ly, lz, sx, sy, sz, K(cl), dead ? 0 : emis, dead ? 0 : mode, dp, dr, dy);

  // кузов (вблизи — с вырезом салона, чтобы сквозь стёкла был виден интерьер), стёкла и крыша
  fmesh((near ? (c.doorOpen > 0.02 && !dead ? 'bodyDoor_' : 'bodyCut_') : 'body_') + mt, f, 0, 0, 0, 1, 1, 1, paint, 0, dead ? 0 : 3);
  if (!inside) fmesh('glass_' + mt, f, 0, 0, 0, 1, 1, 1, K(C.glass), 0, 5);
  const roofCol = c.type === 'police' ? K(C.white) : paint;
  fmesh('roof_' + mt, f, 0, 0, 0, 1, 1, 1, roofCol, 0, dead ? 0 : 3);

  // стойки кабины
  const gp0 = glassProfile(sp, G.g0 + 0.002), gp1 = glassProfile(sp, G.g1 - 0.002);
  const xA0 = G.g1 * L / 2, xA1 = G.r1 * L / 2, xC0 = G.g0 * L / 2, xC1 = G.r0 * L / 2;
  for (const s of [-1, 1]) {
    limb(f, xA0, gp1.yb + 0.03, s * gp1.wb * 0.98, xA1, G.roof, s * (glassProfile(sp, G.r1).wt + 0.01), 0.075, K(roofCol), 'cylLo', dead ? 0 : 3);
    limb(f, xC0, gp0.yb + 0.03, s * gp0.wb * 0.98, xC1, G.roof, s * (glassProfile(sp, G.r0).wt + 0.01), 0.11, K(roofCol), 'cylLo', dead ? 0 : 3);
    if (sp.seats >= 2 && !sp.panelVan) {
      const nB = c.type === 'limo' ? [0.12, -0.25] : [(G.r0 + G.r1) / 2 + 0.06];
      for (const ub of nB) {
        const g = glassProfile(sp, ub);
        limb(f, ub * L / 2, g.yb, s * g.wb, ub * L / 2, g.yt, s * g.wt, 0.085, K(roofCol), 'cylLo', dead ? 0 : 3);
      }
    }
    // зеркала
    M('rboxSoft', xA0 - 0.12, gp1.yb + 0.1, s * (gp1.wb + 0.14), 0.16, 0.13, 0.2, paint, 0, 3);
    M('rbox', xA0 - 0.2, gp1.yb + 0.1, s * (gp1.wb + 0.15), 0.02, 0.1, 0.17, C.glass, 0, 4);
    // ручки дверей и линии дверей
    const hy = yAt(sp, 0, 0.8);
    const doors = sp.panelVan ? [G.g1 - 0.08] : sp.seats >= 2 ? [G.g1 - 0.15, (G.r0 + G.r1) / 2 - 0.12] : [G.g1 - 0.2];
    for (const u of doors) M('rbox', u * L / 2, hy, s * (sideZ(sp, u, hy) + 0.01), 0.16, 0.035, 0.035, MC.chrome, 0, 3);
    const seams = sp.panelVan ? [G.g1 - 0.01, G.g0 - 0.02] : sp.seats >= 2 ? [G.g1 - 0.02, (G.r0 + G.r1) / 2 + 0.06, G.g0 + 0.04] : [G.g1 - 0.02, G.g0 + 0.1];
    for (const u of seams) {
      const p = carProfile(sp, u), ym = (p.yb + p.yt) / 2 + 0.05;
      M('rbox', u * L / 2, ym, s * (sideZ(sp, u, ym) + 0.002), 0.012, (p.yt - p.yb) * 0.75, 0.012, MC.black);
    }
    // чёрная накладка порогов
    M('rbox', 0, sp.clear + 0.09, s * (sideZ(sp, 0, sp.clear + 0.1) + 0.005), L * 0.5, 0.08, 0.03, MC.trim);
  }

  // колёса: шина, диск со спицами, тормоз
  const wz = W / 2 - 0.15;
  for (const wu of sp.wheels) for (const s of [-1, 1]) {
    const front = wu > 0, steer = front && !dead ? c.steerVis : 0;
    const r = sp.wr * (sp.wheels.length === 2 && !front && c.type === 'sport' ? 1.05 : 1), wd = c.type === 'truck' ? 0.36 : 0.26;
    const x = wu * L / 2, z = s * wz;
    fmesh('tire', wf, x, r, z, r * 2, r * 2, wd, K(MC.rubber), 0, 0, 0, 0, steer);
    fmesh('rim', wf, x, r, z + s * 0.01, r * 1.55, r * 1.55, wd * (s > 0 ? 0.9 : -0.9), K(C.rim), 0, dead ? 0 : 3, 0, 0, steer);
    fmesh('cyl', wf, x, r, z - s * 0.02, r * 1.1, 0.04, r * 1.1, K(C.grey), 0, 0, 0, Math.PI / 2, steer);   // тормозной диск
    const rot = -c.wheelRot;
    const nsp = sp.spokes || 5;
    for (let k = 0; k < nsp; k++) {
      const a = rot + k * Math.PI * 2 / nsp;
      fmesh('rbox', wf, x + Math.cos(a) * r * 0.3, r + Math.sin(a) * r * 0.3, z + s * wd * 0.42, r * 0.62, nsp > 6 ? 0.03 : 0.05, 0.03, K(C.rim), 0, dead ? 0 : 3, a, 0, steer);
    }
    fmesh('sphereLo', wf, x, r, z + s * wd * 0.48, 0.09, 0.09, 0.05, K(MC.chrome), 0, 3);
  }

  // свет: фары, ходовые огни, поворотники, задние фонари
  let sig = 0;
  if (c.turn) sig = ((c.turn.dir - c.dir + 4) % 4) === 1 ? 1 : -1;
  else if (Math.abs(c.steerVis) > 0.15 && c.driver) sig = Math.sign(c.steerVis);
  const blinkOn = Math.floor(time * 3) % 2 === 0;
  const playerCar = c.driver === 'player';
  const braking = c.speed < -5 || c.braking || (playerCar && (keys.KeyS || keys.ArrowDown || keys.Space)) || (c.driver && Math.abs(c.speed) < 3);
  const lit = !dead && (playerCar ? c.lightsOn : (c.driver && env.night > 0.3) || c.lightsOn);
  const headE = lit ? 1.8 + env.night * 1.6 : 0.12;
  const fx = L / 2 * 0.985, rx = -L / 2 * 0.99;
  const hy = yAt(sp, 0.97, 0.62), ty = yAt(sp, -0.97, 0.7);
  const hz = W / 2 * (c.type === 'van' || c.type === 'ambulance' || c.type === 'truck' ? 0.72 : 0.62);
  for (const s of [-1, 1]) {
    M('lens', fx - 0.04, hy, s * hz, 0.16, 0.15, 0.36, MC.lensW, headE, 0);
    M('rbox', fx - 0.02, hy - 0.11, s * hz, 0.04, 0.025, 0.34, MC.drl, c.driver && !dead ? 2.2 : 0.2);
    M('rbox', fx - 0.05, hy, s * (hz + 0.24), 0.05, 0.08, 0.12, C.amber, sig === s && blinkOn ? 3 : 0.2);
    M('lens', rx + 0.03, ty, s * hz, 0.1, 0.13, 0.42, braking ? MC.red : MC.redDim, braking ? 2.6 : lit ? 1.2 : 0.35, 0, 0, 0, Math.PI);
    M('rbox', rx + 0.02, ty - 0.12, s * (hz - 0.05), 0.04, 0.05, 0.2, sig === s && blinkOn ? C.amber : C.white, sig === s && blinkOn ? 3 : c.speed < -5 ? 2.2 : 0.05);
  }
  // решётка, бамперы, номера, выхлоп
  const gy = yAt(sp, 0.99, 0.35);
  M('rbox', fx + 0.005, gy, 0, 0.06, 0.2, W * 0.42, MC.black);
  M('rbox', fx + 0.02, gy + 0.11, 0, 0.04, 0.025, W * 0.44, MC.chrome, 0, 3);
  M('rboxSoft', fx - 0.02, sp.clear + 0.14, 0, 0.14, 0.16, W * 0.86, MC.trim);
  M('rboxSoft', rx + 0.02, sp.clear + 0.16, 0, 0.14, 0.18, W * 0.86, MC.trim);
  M('rbox', fx + 0.06, sp.clear + 0.26, 0, 0.02, 0.12, 0.46, MC.plate);
  M('rbox', rx - 0.03, yAt(sp, -0.99, 0.45), 0, 0.02, 0.12, 0.46, MC.plate);
  fmesh('cyl', f, rx - 0.04, sp.clear + 0.08, W * 0.3, 0.08, 0.2, 0.08, K(MC.chrome), 0, 3, Math.PI / 2);
  if (c.type === 'sport' || c.type === 'muscle') fmesh('cyl', f, rx - 0.04, sp.clear + 0.08, -W * 0.3, 0.08, 0.2, 0.08, K(MC.chrome), 0, 3, Math.PI / 2);

  carExtras(c, f, sp, M, paint, dead);
  // особые детали моделей
  const topY = u => curve(sp.top, u);
  if (sp.spoiler) {
    M('rbox', -L * 0.46, topY(-0.9) + 0.24, 0, 0.32, 0.04, W * 0.9, paint, 0, 3, -0.08);
    for (const s of [-1, 1]) M('rbox', -L * 0.45, topY(-0.9) + 0.12, s * W * 0.32, 0.12, 0.22, 0.03, MC.black);
    for (const s of [-1, 1]) M('rbox', -L * 0.08, yAt(sp, -0.15, 0.55), s * (sideZ(sp, -0.15, 0.55) + 0.005), 0.5, 0.14, 0.02, MC.black);
    M('rbox', rx - 0.02, sp.clear + 0.05, 0, 0.3, 0.05, W * 0.7, MC.black, 0, 0, 0.25);   // диффузор
  }
  if (sp.scoop) M('rboxSoft', L * 0.22, topY(0.45) + 0.06, 0, 0.7, 0.14, 0.5, paint, 0, 3);
  if (sp.stripes && !dead) for (let i = 0; i < 18; i++) {
    const u = -0.95 + i * 0.11;
    if (u > G.g0 - 0.03 && u < G.g1 + 0.03) continue;
    for (const s of [-1, 1]) M('rbox', u * L / 2, topY(u) + 0.006, s * 0.16, L * 0.06, 0.012, 0.14, C.white);
  }
  if (sp.rails) for (const s of [-1, 1]) {
    M('rbox', (G.r0 + G.r1) / 2 * L / 2, G.roof + 0.09, s * (glassProfile(sp, 0).wt - 0.06), (G.r1 - G.r0) * L / 2 * 0.95, 0.04, 0.05, MC.chrome, 0, 3);
    M('tire', -L / 2 - 0.08, yAt(sp, -0.95, 0.6), 0, 0.72, 0.72, 0.24, MC.rubber, 0, 0, 0, 0, Math.PI / 2);   // запаска сзади
  }
  if (c.type === 'police' || c.type === 'ambulance') {
    const by = (c.type === 'police' ? G.roof : curve(sp.top, 0.1)) + 0.1, bx = c.type === 'police' ? -L * 0.04 : L * 0.12;
    const fl = c.sirenOn && Math.floor(time * 8) % 2;
    M('rboxSoft', bx, by, 0, 0.3, 0.12, W * 0.75, MC.black);
    M('rboxSoft', bx, by + 0.02, -W * 0.2, 0.26, 0.12, W * 0.32, fl ? C.red : C.tailDim, c.sirenOn && fl ? 3 : 0.25);
    M('rboxSoft', bx, by + 0.02, W * 0.2, 0.26, 0.12, W * 0.32, c.sirenOn && !fl ? C.blue : C.capBlue, c.sirenOn && !fl ? 3 : 0.25);
    if (c.type === 'police') for (const s of [-1, 1]) {
      M('rbox', -L * 0.02, yAt(sp, -0.02, 0.55), s * (sideZ(sp, -0.02, yAt(sp, -0.02, 0.55)) + 0.006), L * 0.42, 0.28, 0.01, C.white);
      M('rbox', L / 2 + 0.12, sp.clear + 0.3, 0, 0.05, 0.36, W * 0.6, MC.black);
    }
    if (c.type === 'ambulance') for (const s of [-1, 1]) {
      M('rbox', -L * 0.25, 1.75, s * (W / 2 + 0.005), 0.9, 0.28, 0.01, C.red);
      M('rbox', -L * 0.25, 1.75, s * (W / 2 + 0.006), 0.28, 0.9, 0.01, C.red);
      M('rbox', -L * 0.1, 1.05, s * (W / 2 + 0.005), L * 0.8, 0.18, 0.01, C.red);
    }
  }
  if (c.type === 'taxi') M('rboxSoft', -L * 0.06, G.roof + 0.14, 0, 0.32, 0.17, 0.62, C.white, env.night > 0.2 ? 1.6 : 0.3);
  if (sp.panelVan) for (const s of [-1, 1]) M('rbox', -L * 0.25, 1.3, s * (W / 2 + 0.003), 0.012, 1.6, 0.012, MC.black);
  if (sp.cargo) {
    const cl = K(C.cargo);
    M('rbox', -L * 0.17, 1.95, 0, L * 0.64, 2.25, W * 1.02, cl, 0, 3);
    for (let i = -4; i <= 4; i++) M('rbox', -L * 0.17 + i * L * 0.072, 1.95, 0, 0.06, 2.27, W * 1.04, C.cargoRib);
    for (const s of [-1, 1]) {
      fmesh('cyl', f, L * 0.08, 0.85, s * (W / 2 - 0.2), 0.5, 1.0, 0.5, K(MC.chrome), 0, 3, Math.PI / 2);
      fmesh('cyl', f, L * 0.29, 3.0, s * (W / 2 - 0.25), 0.13, 1.1, 0.13, K(MC.chrome), 0, 3);
      M('rbox', L * 0.45, 2.05, s * (W / 2 + 0.3), 0.06, 0.45, 0.16, MC.black);
    }
  }

  // дверь водителя открывается при посадке и угоне
  if (c.doorOpen && !dead) {
    const a = Math.min(1, c.doorOpen) * 1.1, hx = G.g1 * L / 2 - 0.05, len = sp.seats >= 2 && !sp.panelVan ? (G.g1 - (G.r0 + G.r1) / 2) * L / 2 : L * 0.28;
    const p = carProfile(sp, G.g1 - 0.1), z0 = -W / 2;
    const cx = hx - Math.cos(a) * len / 2, cz = z0 - Math.sin(a) * len / 2;
    M('rboxSoft', cx, (p.yb + p.yt) / 2 + 0.05, cz, len, p.yt - p.yb - 0.1, 0.08, paint, 0, 3, 0, 0, a);
    M('rbox', cx, (p.yt + G.roof) / 2, cz, len * 0.85, G.roof - p.yt - 0.06, 0.03, C.glass, 0, 5, 0, 0, a);
  }
  // салон и водитель (вблизи)
  if (near && !sink) drawInterior(f, c, sp);
  const jackSeat = player.jack && player.jack.car === c && player.sitIn > 0.45;
  if ((c.driver || jackSeat) && !dead && !sink) drawSeated(f, c, c.jacked && !jackSeat ? -1.1 : Math.sin(time * 0.4 + c.id) * 0.25 * (playerCar ? 0 : 1));

  // свет фар на асфальте
  if (lit && !sink) {
    const k = 0.25 + env.night * 0.75, cs = Math.cos(c.angle), sn = Math.sin(c.angle);
    SP.push(X + cs * (L / 2 + 4), 0.06, Z + sn * (L / 2 + 4), 4.2, 1, 0.9, 0.6, 0.55 * k, 1, 3);
    SP.push(X + cs * (L / 2 + 9), 0.06, Z + sn * (L / 2 + 9), 5.5, 1, 0.9, 0.6, 0.3 * k, 1, 3);
    if (env.night > 0.2) for (const s of [1, -1]) {
      const p = fpos(f, fx + 0.1, hy, s * hz);
      SP.push(p[0], p[1], p[2], 0.7, 1, 0.95, 0.8, 0.7 * env.night, 0, 3);
    }
  }
  // выхлоп при разгоне
  if (!dead && c.driver && !sink) {
    const p = fpos(f, rx - 0.1, sp.clear + 0.08, W * 0.3), puff = c.pitchVis > 0.012 ? 0.35 : Math.abs(c.speed) < 5 ? 0.1 : 0;
    if (puff) SP.push(p[0] - Math.cos(c.angle) * 0.3, p[1] + 0.05, p[2] - Math.sin(c.angle) * 0.3, 0.25 + Math.random() * 0.2, 0.55, 0.55, 0.58, puff, 0, 0);
  }
}

/* ---------------------- САЛОН ---------------------- */
function drawInterior(f, c, sp) {
  const cb = cabinOf(c), L = sp.L, W = sp.W, G = sp.glass;
  const trim = col(sp.trim), leather = col(sp.leather), leather2 = col(shade(sp.leather, -18));
  const M = (name, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) => fmesh(name, f, lx, ly, lz, sx, sy, sz, cl, emis, mode, dp, dr, dy);
  const night = R.env.night, glow = 0.7 + night * 1.6;
  const inside = insideView(c);
  const zD = cb.z;
  // пол и обивка дверей
  const x0 = sp.cut[0] * L / 2, x1 = sp.cut[1] * L / 2;
  M('rbox', (x0 + x1) / 2, sp.clear + 0.2, 0, x1 - x0, 0.04, W * 0.8, MC.carpet);
  for (const s of [-1, 1]) {
    const zz = s * (W / 2 - 0.15);
    M('rboxSoft', (x0 + x1) / 2, sp.seatY + 0.16, zz, x1 - x0 - 0.05, 0.36, 0.05, trim);
    M('rboxSoft', (x0 + x1) / 2 + 0.1, sp.seatY + 0.2, zz - s * 0.05, (x1 - x0) * 0.45, 0.05, 0.09, leather2);      // подлокотник
    M('rbox', cb.xs + 0.4, sp.seatY + 0.33, zz - s * 0.035, 0.1, 0.03, 0.02, MC.chrome, 0, 3);                  // ручка
    M('cyl', cb.xs + 0.55, sp.seatY + 0.0, zz - s * 0.03, 0.16, 0.02, 0.16, MC.black, 0, 0, 0, Math.PI / 2);   // динамик
  }
  // передняя панель: основа, мягкий верх, козырёк приборов, подсветка
  M('rboxSoft', cb.xd + 0.25, cb.yd - 0.17, 0, 0.6, 0.36, W * 0.88, trim);
  M('rboxSoft', cb.xd + 0.2, cb.yd + 0.0, 0, 0.5, 0.07, W * 0.86, col(shade(sp.trim, 8)));
  M('rbox', cb.xd - 0.04, cb.yd - 0.09, 0, 0.01, 0.012, W * 0.7, MC.ambient, 0.6 + night * 2);
  M('rboxSoft', cb.xd + 0.04, cb.yd + 0.04, zD, 0.22, 0.12, 0.44, trim);
  // приборы: спидометр и тахометр со стрелками
  const spd = Math.min(1, Math.abs(c.speed) / c.T.maxSpeed), rpm = c.driver ? 0.15 + (Math.abs(c.speed) / c.T.maxSpeed * 4 % 1) * 0.7 : 0;
  for (const [dz, v] of [[-0.1, spd], [0.1, rpm]]) {
    M('cyl', cb.xd - 0.035, cb.yd - 0.02, zD + dz, 0.14, 0.01, 0.14, MC.black, 0, 0, Math.PI / 2);
    M('torus', cb.xd - 0.04, cb.yd - 0.02, zD + dz, 0.15, 0.15, 0.15, MC.chrome, 0, 3, Math.PI / 2);
    M('cyl', cb.xd - 0.042, cb.yd - 0.02, zD + dz, 0.11, 0.004, 0.11, MC.screen, glow * 0.5, 0, Math.PI / 2);
    const a = -2.3 + v * 4.6;
    M('rbox', cb.xd - 0.048, cb.yd - 0.02 + Math.cos(a) * 0.025, zD + dz + Math.sin(a) * 0.025, 0.004, 0.05, 0.006, MC.needle, 1.5, 0, 0, a);
  }
  // экран мультимедиа, вентиляция, бардачок
  const stc = Sound.station ? ['#1c6aa8', '#c23a8a', '#3aa86a', '#c8902a', '#6a4ac8'][Sound.station % 5] : '#1c2a38';
  M('rboxSoft', cb.xd - 0.03, cb.yd - 0.16, 0, 0.03, 0.15, 0.24, col(stc), glow);
  for (const z of [-W * 0.33, -0.12, 0.12, W * 0.33]) M('rboxSoft', cb.xd - 0.02, cb.yd - 0.06, z, 0.03, 0.06, 0.13, MC.black);
  M('rbox', cb.xd - 0.03, cb.yd - 0.25, -zD, 0.01, 0.012, 0.36, MC.black);
  // центральная консоль и рычаг КПП
  M('rboxSoft', cb.xs + 0.3, sp.seatY - 0.02, 0, 0.9, 0.26, 0.22, trim);
  M('cyl', cb.xs + 0.36, sp.seatY + 0.19, 0, 0.03, 0.18, 0.03, MC.chrome, 0, 3, -0.2);
  M('sphere', cb.xs + 0.38, sp.seatY + 0.28, 0, 0.065, 0.065, 0.065, MC.black);
  M('cyl', cb.xs + 0.1, sp.seatY + 0.12, 0, 0.08, 0.04, 0.08, MC.black);
  // руль: обод, три спицы, ступица с эмблемой; поворачивается
  const tl = 0.42, rot = (c.steerVis || 0) * 3;
  M('cyl', (cb.xw + cb.xd) / 2 + 0.04, cb.yw - 0.04, zD, 0.06, 0.32, 0.06, MC.black, 0, 0, Math.PI / 2 - 0.3);
  M('torus', cb.xw, cb.yw, zD, 0.38, 0.42, 0.38, MC.black, 0, 0, -Math.PI / 2 - tl);
  for (const k of [0, 2.1, -2.1]) {
    const a = Math.PI + k + rot;
    const uy = Math.cos(tl), ux = Math.sin(tl);
    const dy = Math.cos(a) * uy, dx = Math.cos(a) * ux, dz = Math.sin(a);
    M('rbox', cb.xw + dx * 0.09, cb.yw + dy * 0.09, zD + dz * 0.09, 0.03, 0.18, 0.05, trim, 0, 0, -tl, a);
  }
  M('cyl', cb.xw, cb.yw, zD, 0.11, 0.05, 0.11, trim, 0, 0, -Math.PI / 2 - tl);
  M('sphereLo', cb.xw - 0.03 * Math.cos(tl), cb.yw + 0.03 * Math.sin(tl), zD, 0.03, 0.03, 0.03, MC.chrome, 0, 3);
  // педали
  for (const dz of [-0.08, 0.06, 0.18]) M('rbox', cb.xd + 0.12, sp.clear + 0.32, zD + dz, 0.03, 0.12, 0.07, MC.black, 0, 0, 0.5);
  // сиденья: подушка, вставка, спинка с боковой поддержкой, подголовник
  const seat = (sx, sz, wide = 0.5) => {
    M('rboxSoft', sx + 0.05, sp.seatY - 0.06, sz, 0.52, 0.15, wide, leather);
    M('rboxSoft', sx + 0.07, sp.seatY + 0.0, sz, 0.42, 0.05, wide * 0.55, leather2);
    M('rboxSoft', sx - 0.22, sp.seatY + 0.3, sz, 0.15, 0.62, wide, leather, 0, 0, 0.22);
    M('rboxSoft', sx - 0.19, sp.seatY + 0.3, sz, 0.08, 0.5, wide * 0.55, leather2, 0, 0, 0.22);
    M('rboxSoft', sx - 0.31, sp.seatY + 0.72, sz, 0.11, 0.2, Math.min(0.28, wide * 0.6), leather, 0, 0, 0.22);
  };
  seat(cb.xs, zD); if (sp.seats >= 1) seat(cb.xs, -zD);
  if (sp.seats >= 2 && !sp.panelVan) seat(cb.xs - 0.95, 0, W * 0.78);
  if (sp.seats >= 3 && c.type === 'limo') {
    seat(cb.xs - 2.6, 0, W * 0.8);
    M('rboxSoft', cb.xs - 1.75, sp.seatY + 0.05, 0, 0.35, 0.45, W * 0.7, col('#3b2a1e'));          // мини-бар
    M('cyl', cb.xs - 1.75, sp.seatY + 0.35, 0.3, 0.06, 0.2, 0.06, col('#7a1c28'), 0, 4);             // бутылка
  }
  // потолок, зеркало заднего вида, солнцезащитные козырьки
  M('rboxSoft', (cb.xr0 + cb.xr1) / 2, G.roof - 0.07, 0, cb.xr1 - cb.xr0 + 0.2, 0.03, glassProfile(sp, 0).wt * 1.9, col('#cfc8ba'));
  M('rboxSoft', cb.xr1 - 0.08, G.roof - 0.15, 0, 0.04, 0.08, 0.26, MC.black);
  M('rbox', cb.xr1 - 0.1, G.roof - 0.15, 0, 0.005, 0.06, 0.23, C.glass, 0, 4);
  for (const s of [-1, 1]) M('rboxSoft', cb.xr1 - 0.12, G.roof - 0.1, s * 0.4, 0.22, 0.02, 0.34, col('#cfc8ba'), 0, 0, -0.2);
  // кнопка аварийки и часы
  M('rbox', cb.xd - 0.035, cb.yd - 0.07, 0.0, 0.01, 0.025, 0.04, C.red, 0.6);
}

// Водитель: торс, голова (поворачивается), руки на руле, ноги на педалях
function drawSeated(f, c, look) {
  const cb = cabinOf(c);
  const isPlayer = c.driver === 'player' || (player.jack && player.jack.car === c && player.sitIn > 0.45);
  const body = isPlayer ? col(HERO.jacket) : col(c.driverLook ? c.driverLook.body : '#777');
  const skin = isPlayer ? col(HERO.skin) : col(c.driverLook ? c.driverLook.skin : '#e0ac69');
  const hair = isPlayer ? col(HERO.hair) : col(c.driverLook ? c.driverLook.hair : '#222');
  const pants = isPlayer ? col(HERO.pants) : C.pantsDark;
  const inside = insideView(c);
  const hit = c.driverHit > 0 ? Math.sin(c.driverHit * 40) * 0.3 : 0;
  const x = cb.xs, y = cb.ys, z = cb.z;
  const sh = y + 0.62, hipX = x - 0.06;
  // ноги
  if (!c.T.fly || c.type === 'plane') for (const s of [-1, 1]) {
    const kz = z + s * 0.11, kx = x + 0.38, ky = y + 0.12;
    limb(f, hipX, y + 0.05, kz, kx, ky, kz, 0.14, pants);
    fmesh('sphereLo', f, kx, ky, kz, 0.14, 0.14, 0.14, pants);
    limb(f, kx, ky, kz, kx + 0.16, y - 0.3, kz, 0.11, pants);
    fmesh('rboxSoft', f, kx + 0.25, y - 0.35, kz, 0.24, 0.09, 0.11, MC.black);
  }
  // корпус и голова
  if (!inside) {
    fmesh('torso', f, x - 0.1, y + 0.33, z, 0.26, 0.6, 0.42, body, 0, 0, -0.18, hit * 0.2);
    fmesh('cyl', f, x - 0.06, y + 0.68, z, 0.1, 0.1, 0.1, skin);
    const hx = x - 0.04, hy = y + 0.83;
    fmesh('sphere', f, hx, hy, z, 0.22, 0.27, 0.21, skin, 0, 0, 0, hit, look + hit);
    fmesh('sphere', f, hx - 0.02, hy + 0.06, z, 0.235, 0.2, 0.225, hair, 0, 0, 0, hit, look + hit);
    const cs = Math.cos(look), sn = Math.sin(look);
    for (const s of [-1, 1]) fmesh('sphereLo', f, hx + 0.1 * cs - s * 0.045 * sn, hy + 0.02, z + 0.1 * sn + s * 0.045 * cs, 0.035, 0.035, 0.035, MC.pupil);
  }
  // руки на руле (с учётом поворота руля)
  const tl = 0.42, rot = (c.steerVis || 0) * 3;
  for (const s of [-1, 1]) {
    const a = s * 1.1 + rot;
    const hxp = cb.xw - Math.sin(tl) * Math.cos(a) * 0.17 * 0, hyp = cb.yw + Math.cos(a) * 0.17 * Math.cos(tl), hzp = z + Math.sin(a) * 0.17;
    const ex = x + 0.12, ey = sh - 0.25, ez = z + s * 0.24;
    if (!inside) {
      limb(f, x - 0.08, sh, z + s * 0.2, ex, ey, ez, 0.11, body);
      fmesh('sphereLo', f, ex, ey, ez, 0.1, 0.1, 0.1, body);
    }
    limb(f, inside ? (ex + hxp) / 2 : ex, inside ? (ey + hyp) / 2 - 0.02 : ey, inside ? (ez + hzp) / 2 : ez, hxp, hyp, hzp, 0.085, inside ? body : skin);
    fmesh('sphere', f, hxp + 0.01, hyp, hzp, 0.085, 0.09, 0.075, skin);
  }
}

/* ---------------------- ТАНК (бронированный) ---------------------- */
function drawTank3D(c, env) {
  const L = c.T.len * S, Wd = c.T.wid * S, X = c.x * S, Z = c.y * S, dead = c.dead;
  const sink = c.sinking ? c.sinking * 0.8 : 0;
  R.sprites.push(X, 0.04, Z, Math.max(L, Wd) * 0.68, 0, 0, 0, 0.6, 1, 0);
  const K = cl => (dead ? C.dead : cl);
  const f = vehicleFrame(c), wf = makeFrame(X, -sink, Z, c.angle, 0, 0);
  const body = K(col(c.color));
  for (const s of [1, -1]) {
    fmesh('rboxSoft', f, 0, 0.55, s * (Wd / 2 - 0.4), L, 1.1, 0.8, K(C.tankDark));
    for (let i = -2; i <= 2; i++) fmesh('tire', wf, i * L * 0.19, 0.45, s * (Wd / 2 - 0.35), 0.8, 0.8, 0.84, K(C.grey));
  }
  fmesh('rbox', f, 0, 1.15, 0, L * 0.86, 0.75, Wd * 0.72, body, 0, dead ? 0 : 3);
  fmesh('rbox', f, L * 0.42, 1.0, 0, 1.0, 0.6, Wd * 0.72, body, 0, 0, -0.45);
  const t = c.turret;
  mesh('rboxSoft', X, 1.85 - sink, Z, 2.7, 0.9, 2.4, t, K(C.tankTurret));
  mesh('cyl', X + Math.cos(t) * 2.8, 1.9 - sink, Z + Math.sin(t) * 2.8, 0.28, 3.4, 0.28, t, K(C.tankDark), 0, 0, -Math.PI / 2);
  mesh('cyl', X + Math.cos(t) * 4.4, 1.9 - sink, Z + Math.sin(t) * 4.4, 0.4, 0.5, 0.4, t, K(C.tankDark), 0, 0, -Math.PI / 2);
  if (!insideView(c)) mesh('cyl', X - Math.cos(t) * 0.5, 2.38 - sink, Z - Math.sin(t) * 0.5, 0.8, 0.22, 0.8, t, K(C.tankDark));
}

/* ---------------------- САМОЛЁТЫ ---------------------- */
function drawPlane3D(c, env) {
  const SP = R.sprites, T = c.T, dead = c.dead;
  const X = c.x * S, Z = c.y * S, L = T.len * S, span = T.span * S, g = T.gear;
  const sink = c.sinking ? c.sinking * 0.8 : 0, inside = insideView(c);
  if (!sink) SP.push(X, 0.05, Z, Math.max(L, span) * 0.5 * (1 + c.alt * 0.004), 0, 0, 0, clamp(0.55 - c.alt * 0.004, 0.08, 0.55), 1, 0);
  const f = vehicleFrame(c);
  const K = cl => (dead ? C.dead : cl);
  const M = (name, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) =>
    fmesh(name, f, lx, ly, lz, sx, sy, sz, K(cl), dead ? 0 : emis, dead ? 0 : mode, dp, dr, dy);
  const body = col(c.color);
  c.gearT = lerp(c.gearT === undefined ? 1 : c.gearT, c.alt < 25 ? 1 : 0, 0.03);
  const gt = c.gearT;
  const ail = clamp(c.bank * 0.6, -0.4, 0.4), elev = clamp(-c.vs * 0.03, -0.35, 0.35);
  const flap = clamp(1 - c.speed / (T.lift * 1.3), 0, 1) * 0.45;
  const strobe = !dead && (time * 1.2) % 1 < 0.06;
  let tipL, tipR, tail, nose;
  const exhausts = [];
  const UP = -Math.PI / 2;          // повернуть «крыло» вертикально (киль)

  if (c.type === 'plane') {
    const acc = col(c.color === '#f4f4f4' ? '#ff5fa2' : '#f4f4f4');
    if (!inside) M('fuseProp', 0, 0, 0, L, 1.35, 1.3, body, 0, 3);
    M('sphere', L * 0.14, 0.5, 0, L * 0.24, 0.75, 1.05, C.glass, 0, 5);                       // фонарь кабины
    M('rbox', -L * 0.05, 0.15, 0, L * 0.18, 0.28, 1.31, C.glass, 0, 4);                      // окна салона
    M('rbox', 0, -0.15, 0, L * 0.86, 0.12, 1.32, acc);                                       // полоса
    M('nacelle', L * 0.42, -0.05, 0, L * 0.16, 1.0, 1.0, body, 0, 3);                        // капот мотора
    M('cone', L * 0.53, -0.05, 0, 0.32, 0.35, 0.32, MC.chrome, 0, 3, UP);                    // кок винта
    for (const s of [1, -1]) {
      M('wing', L * 0.12, 0.72, 0, 1.7, 1, s * span / 2, body, 0, 3);                       // крыло
      M('rbox', L * 0.12 - 0.85, 0.7, s * (span / 2 - 1.4), 0.34, 0.06, 2.2, acc, 0, 3, s * ail);   // элерон
      M('rbox', L * 0.12 - 0.85, 0.68, s * 1.6, 0.36, 0.05, 1.8, body, 0, 3, -flap);                  // закрылок
      limb(f, L * 0.08, -0.35, s * 0.55, L * 0.1, 0.68, s * 1.9, 0.09, K(C.grey));             // подкос
      M('wing', -L * 0.45, 0.32, 0, 0.9, 0.7, s * 1.7, body, 0, 3);                         // стабилизатор
    }
    M('rbox', -L * 0.47 - 0.45, 0.32, 0, 0.28, 0.06, 3.2, acc, 0, 3, elev);                  // руль высоты
    M('fin', -L * 0.43, 0.35, 0, 1.4, 1, 1.6, acc, 0, 3, 0, UP);                              // киль
    const rpm = 8 + c.throttle * 60;
    if (rpm > 25 && !dead) { const p = fpos(f, L * 0.55, -0.05, 0); SP.push(p[0], p[1], p[2], 1.25, 0.2, 0.2, 0.22, 0.35, 0, 0); }
    else for (const k of [0, Math.PI / 2]) M('prop', L * 0.55, -0.05, 0, 0.07, 2.3, 0.2, MC.black, 0, 0, 0, c.propRot + k);
    if (gt > 0.05) {
      limb(f, L * 0.3, -0.5, 0, L * 0.3, -g + 0.3, 0, 0.09 * gt, K(MC.gear));
      M('tire', L * 0.3, -g + 0.27, 0, 0.52, 0.52, 0.18, MC.rubber);
      for (const s of [1, -1]) {
        limb(f, -L * 0.02, -0.55, s * 0.5, -L * 0.02, -g + 0.3, s * 1.2, 0.1 * gt, K(MC.gear));
        M('tire', -L * 0.02, -g + 0.3, s * 1.25, 0.6, 0.6, 0.22, MC.rubber);
      }
    }
    tipL = [L * 0.12 - 0.3, 0.76, -span / 2 - 0.05]; tipR = [L * 0.12 - 0.3, 0.76, span / 2 + 0.05];
    tail = [-L * 0.5, 1.9, 0]; nose = [L * 0.5, -0.4, 0];
  } else {
    const pink = col('#ff5fa2'), cyan = col('#22c5e0');
    if (!inside) M('fuseJet', 0, 0, 0, L, 2.4, 2.4, body, 0, 3);
    M('rbox', L * 0.465, 0.42, 0, 0.9, 0.32, 1.35, C.glass, 0, 4, -0.35);                    // стёкла кабины
    if (!inside) {
      for (let i = -12; i <= 13; i++) for (const s of [-1, 1]) M('rboxSoft', -L * 0.02 + i * L * 0.028, 0.38, s * 1.13, 0.18, 0.26, 0.03, C.glass, 0, 4);
      M('rbox', 0, -0.32, 0, L * 0.84, 0.18, 2.42, pink);                                     // ливрея
      M('rbox', 0, -0.55, 0, L * 0.82, 0.1, 2.38, cyan);
      for (const s of [-1, 1]) M('rbox', L * 0.32, 0.05, s * 1.17, 0.7, 1.4, 0.02, MC.black);   // дверь
    }
    for (const s of [1, -1]) {
      M('wingSwept', -L * 0.0, -0.75, s * 0.9, 4.4, 1, s * (span / 2 - 0.9), body, 0, 3);
      M('rbox', -L * 0.04 - 2.6, -0.7, s * span * 0.36, 0.5, 0.08, span * 0.16, body, 0, 3, s * ail, 0, s * 0.4);
      M('rbox', -L * 0.04 - 1.8, -0.78, s * span * 0.15, 0.7, 0.08, span * 0.16, body, 0, 3, -flap, 0, s * 0.25);
      // двигатель на пилоне, вентилятор крутится
      M('nacelle', L * 0.08, -1.6, s * 3.3, 3.0, 1.25, 1.25, C.rim, 0, 3);
      M('cyl', L * 0.08 + 1.48, -1.6, s * 3.3, 1.05, 0.03, 1.05, MC.black, 0, 0, UP);
      M('cone', L * 0.08 + 1.45, -1.6, s * 3.3, 0.35, 0.3, 0.35, MC.chrome, 0, 3, UP);
      for (const k of [0, 1.05, 2.1]) M('rbox', L * 0.08 + 1.42, -1.6, s * 3.3, 0.04, 0.95, 0.09, C.rim, 0, 0, 0, c.propRot * 0.5 + k);
      M('cone', L * 0.08 - 1.7, -1.6, s * 3.3, 0.7, 0.6, 0.7, MC.black, 0, 0, -UP);
      M('rboxSoft', L * 0.05, -0.95, s * 3.3, 1.6, 0.6, 0.24, body, 0, 3);
      M('wingSwept', -L * 0.45, 0.65, s * 0.3, 1.8, 0.8, s * 3.8, body, 0, 3);              // стабилизатор
      M('rbox', -L * 0.45 - 1.1, 0.68, s * 2.3, 0.4, 0.06, 2.6, body, 0, 3, elev, 0, s * 0.5);
      exhausts.push([L * 0.08 - 2.0, -1.6, s * 3.3]);
    }
    M('fin', -L * 0.4, 1.0, 0, 3.0, 1, 3.6, pink, 0, 3, 0, UP);
    M('fin', -L * 0.4 - 0.5, 2.6, 0.13, 1.0, 1, 0.5, C.white, 0, 0, 0, UP);
    if (gt > 0.05) {
      limb(f, L * 0.38, -1.1, 0, L * 0.38, -g + 0.4, 0, 0.16 * gt, K(MC.gear));
      M('tire', L * 0.38, -g + 0.4, 0, 0.8, 0.8, 0.32, MC.rubber);
      for (const s of [1, -1]) {
        limb(f, -L * 0.02, -1.0, s * 1.6, -L * 0.02, -g + 0.45, s * 1.6, 0.2 * gt, K(MC.gear));
        for (const dx of [-0.5, 0.5]) M('tire', -L * 0.02 + dx, -g + 0.45, s * 1.6, 0.9, 0.9, 0.38, MC.rubber);
      }
    }
    const sw = 0.9 * 4.4;
    tipL = [-sw, -0.75 + 0.08, -span / 2]; tipR = [-sw, -0.75 + 0.08, span / 2];
    tail = [-L * 0.5, 4.4, 0]; nose = [L * 0.5, -0.9, 0];
  }
  // пилот и приборная панель кабины
  const cb = cabinOf(c);
  if (c.driver && !dead) {
    const pc = col(c.driver === 'player' ? HERO.jacket : '#f2f2f2');
    if (!inside) {
      M('sphere', cb.eyeX - 0.04, cb.eyeY - 0.05, cb.z, 0.22, 0.27, 0.21, col('#e0ac69'));
      M('sphere', cb.eyeX - 0.06, cb.eyeY + 0.02, cb.z, 0.235, 0.18, 0.225, MC.black);
      M('torso', cb.eyeX - 0.1, cb.eyeY - 0.45, cb.z, 0.26, 0.55, 0.42, pc);
    }
  }
  M('rboxSoft', cb.xd, cb.yd, 0, 0.3, 0.32, c.type === 'jet' ? 1.6 : 0.95, MC.trim);
  for (let i = -1; i <= 1; i++) M('rbox', cb.xd - 0.16, cb.yd + 0.04, i * 0.3, 0.01, 0.16, 0.22, MC.screen, 0.8 + R.env.night * 1.5);
  M('rboxSoft', cb.xw, cb.yw, cb.z, 0.05, 0.06, 0.34, MC.black, 0, 0, 0, -c.bank * 1.5);     // штурвал
  limb(f, cb.xw, cb.yw - 0.03, cb.z, cb.xd - 0.1, cb.yw - 0.2, cb.z, 0.05, MC.black);
  // огни: левое крыло красное, правое зелёное, хвост мигает, стробы
  if (!dead) {
    M('sphereLo', tipL[0], tipL[1], tipL[2], 0.2, 0.2, 0.2, C.red, 2.6);
    M('sphereLo', tipR[0], tipR[1], tipR[2], 0.2, 0.2, 0.2, C.green, 2.6);
    const n = env.night;
    for (const [tp, r, gg, b] of [[tipL, 1, 0.15, 0.1], [tipR, 0.15, 1, 0.3]]) {
      const w = fpos(f, tp[0], tp[1], tp[2]);
      SP.push(w[0], w[1], w[2], strobe ? 2.2 : 0.7, strobe ? 1 : r, strobe ? 1 : gg, strobe ? 1 : b, strobe ? 1 : 0.35 + 0.5 * n, 0, 3);
    }
    if (Math.floor(time * 1.6) % 2 === 0) { const w = fpos(f, tail[0], tail[1], tail[2]); SP.push(w[0], w[1], w[2], 1.0, 1, 0.2, 0.2, 0.9, 0, 3); }
    if ((n > 0.2 || gt > 0.5) && c.driver) { const w = fpos(f, nose[0], nose[1], nose[2]); SP.push(w[0], w[1], w[2], 1.3, 1, 0.95, 0.8, 0.5 + 0.5 * n, 0, 3); }
    for (const e of exhausts) { const w = fpos(f, e[0], e[1], e[2]); SP.push(w[0], w[1], w[2], 0.5 + c.throttle * 0.9, 1, 0.55, 0.2, 0.25 + c.throttle * 0.6, 0, 3); }
  }
}

/* ---------------------- ЛЮДИ ---------------------- */
// Скелет: таз → бёдра/голени (колени гнутся), торс, плечи → плечевая кость/предплечье (локти), голова.
// Части тела — гладкие цилиндры со сферическими суставами, торс — анатомичный меш.
function drawHuman3D(o) {
  const SP = R.sprites;
  const sc = o.scale || 1, fw = o.fat || 1, gH0 = o.noGround ? 0 : groundH(o.x, o.y, o.lvl), oy3 = o.y3 || 0, by = oy3 + gH0;
  const mv = !!o.moving, run = mv && !!o.run;
  const ph = o.anim || 0, idle = o.idle || 0;
  const amp = mv ? (run ? 0.8 : 0.42) : 0;
  const bob = mv ? Math.abs(Math.cos(ph)) * (run ? 0.09 : 0.04) : Math.sin(idle * 1.7) * 0.006;
  const lean = run ? 0.2 : mv ? 0.05 : 0;
  const sway = mv ? Math.sin(ph) * 0.035 : Math.sin(idle * 0.6) * 0.012;
  const X = o.x * S, Z = o.y * S;
  if (oy3 > -0.5) SP.push(X + (oy3 > 1 ? 1.5 : 0), 0.05 + gH0, Z + (oy3 > 1 ? 1.5 : 0), oy3 > 1 ? 0.9 : 0.5 * fw, 0, 0, 0, 0.45, 1, 0);
  const sit = o.sit || 0;
  const f = makeFrame(X, by + bob - sit * 0.42 * sc, Z, o.angle, -lean - (o.lean || 0), sway);
  const J = (x, y, z, r, cl) => fmesh('sphereLo', f, x, y, z, r, r, r, cl);
  const hipY = 0.95 * sc, thigh = 0.46 * sc, shin = 0.44 * sc;
  // ноги
  for (const [s, side] of [[0, -1], [Math.PI, 1]]) {
    const p = ph + s, th = Math.sin(p) * amp * (1 - sit) + sit * 1.45;
    const bend = (mv ? Math.max(0, Math.cos(p)) * (run ? 1.4 : 0.75) + 0.08 : 0.04) * (1 - sit) + sit * 1.5;
    const z = side * 0.105 * fw;
    const kx = Math.sin(th) * thigh, ky = hipY - Math.cos(th) * thigh;
    const t2 = th - bend, ax = kx + Math.sin(t2) * shin, ay = ky - Math.cos(t2) * shin;
    limb(f, 0, hipY, z, kx, ky, z, 0.17 * fw, o.pants);
    J(kx, ky, z, 0.14 * Math.sqrt(fw), o.pants);
    limb(f, kx, ky, z, ax, ay, z, 0.13, o.pants);
    fmesh('rboxSoft', f, ax + 0.07, ay - 0.03, z, 0.27, 0.1, 0.12, o.shoes || C.shoe, 0, 0, t2 * 0.3);
  }
  // таз / юбка
  if (o.female && o.skirt) fmesh('cone', f, 0, hipY - 0.1, 0, 0.5 * fw, 0.42 * sc, 0.56 * fw, o.pants);
  else fmesh('rboxSoft', f, 0, hipY + 0.03, 0, 0.27 * fw, 0.2, 0.42 * fw, o.pants);
  // торс дышит
  const breath = 1 + Math.sin(idle * 1.9) * 0.015;
  const tY = hipY + 0.3 * sc;
  fmesh(o.female ? 'torsoF' : 'torso', f, 0, tY + 0.02, 0, 0.3 * fw * breath, 0.62 * sc, 0.5 * fw, o.body);
  fmesh('rbox', f, 0, hipY + 0.12, 0, 0.28 * fw, 0.05, 0.44 * fw, C.bumper);                   // ремень
  if (o.jacket) {                       // расстёгнутая кожаная куртка поверх футболки
    for (const s of [-1, 1]) fmesh('rboxSoft', f, 0.1 * fw, tY + 0.02, s * 0.15 * fw, 0.12 * fw, 0.6 * sc, 0.17 * fw, o.jacket, 0, 0, -0.05);
    fmesh('rboxSoft', f, -0.07 * fw, tY + 0.02, 0, 0.17 * fw, 0.62 * sc, 0.46 * fw, o.jacket);
    for (const s of [-1, 1]) fmesh('rboxSoft', f, 0.06, tY + 0.3 * sc, s * 0.12, 0.14, 0.06, 0.13, o.jacket, 0, 0, 0.5);   // воротник
  }
  if (o.shirt2 && !o.female && o.kind === 'civ') for (const s of [-1, 1]) fmesh('rbox', f, 0.14 * fw, tY + 0.05, s * 0.1, 0.03, 0.5 * sc, 0.1, o.shirt2, 0, 0, -0.08);   // куртка
  fmesh('cyl', f, 0.01, tY + 0.37 * sc, 0, 0.11, 0.14, 0.11, o.skin);                         // шея
  // руки
  const shY = tY + 0.24 * sc, shZ = (o.female ? 0.22 : 0.25) * fw, upper = 0.3 * sc, fore = 0.28 * sc;
  const w = o.weapon, armed = w && w !== 'fists';
  const twoHand = w === 'smg' || w === 'shotgun' || w === 'rpg' || w === 'minigun';
  const aimArm = o.aim && armed && w !== 'bat' && w !== 'grenade';
  const arm = (side, thU, thF, out = 0.06) => {
    const z0 = side * shZ, z1 = side * (shZ + 0.03 + out * 0.3);
    const ex = Math.sin(thU) * upper, ey = shY - Math.cos(thU) * upper;
    const hx = ex + Math.sin(thF) * fore, hy = ey - Math.cos(thF) * fore;
    J(0, shY, z0, 0.15 * fw, o.body);
    limb(f, 0, shY, z0, ex, ey, z1, 0.12, o.sleeve || o.body);
    J(ex, ey, z1, 0.1, o.short ? o.skin : (o.sleeve || o.body));
    limb(f, ex, ey, z1, hx, hy, z1, 0.095, o.short ? o.skin : (o.sleeve || o.body));
    fmesh('sphere', f, hx + Math.sin(thF) * 0.05, hy - Math.cos(thF) * 0.05, z1, 0.09, 0.11, 0.075, o.skin);
    return [hx + Math.sin(thF) * 0.08, hy - Math.cos(thF) * 0.08, z1];
  };
  const swing = mv ? Math.sin(ph) * amp * 0.9 : Math.sin(idle * 1.3) * 0.04;
  const elbow = run ? 1.3 : mv ? 0.35 : 0.12;
  let rHand;
  if (o.grab) rHand = arm(1, 1.3, 1.45, -0.35);
  else if (o.guard) rHand = arm(1, 0.9 + Math.sin(idle * 13) * 0.15, 2.8, 0.1);
  else if (o.punch) rHand = arm(1, 1.55, 1.55, 0);
  else if (aimArm) rHand = arm(1, 1.5, 1.55, 0);
  else if (w === 'bat') rHand = arm(1, 2.3, 2.9, 0.1);
  else if (o.phone && !armed) rHand = arm(1, 0.38, 2.72, 0.25);
  else rHand = arm(1, swing, swing + elbow);
  let lHand;
  if (aimArm && twoHand) lHand = arm(-1, 1.25, 1.45, -0.25);
  else if (o.grab) lHand = arm(-1, 1.3, 1.45, -0.35);
  else if (o.guard) lHand = arm(-1, 0.9 + Math.cos(idle * 11) * 0.15, 2.8, 0.1);
  else if (o.punch) lHand = arm(-1, 0.6, 2.0, 0);
  else lHand = arm(-1, -swing, -swing + elbow);
  if (o.phone && !armed) fmesh('rbox', f, rHand[0], rHand[1] + 0.02, rHand[2], 0.05, 0.14, 0.075, MC.black);
  if (o.bag && !armed) {
    fmesh('rboxSoft', f, lHand[0], lHand[1] - 0.2, lHand[2] - 0.05, 0.32, 0.26, 0.11, o.shirt2 || C.brown);
    limb(f, lHand[0], lHand[1], lHand[2], lHand[0], lHand[1] - 0.1, lHand[2] - 0.05, 0.02, MC.black);
  }
  if (armed) {
    if (w === 'bat') limb(f, rHand[0], rHand[1], rHand[2], rHand[0] - 0.25, rHand[1] + 0.8, rHand[2], 0.07, C.brown);
    else if (w === 'grenade') fmesh('sphere', f, rHand[0], rHand[1], rHand[2], 0.13, 0.15, 0.13, C.grenade);
    else {
      const len = w === 'pistol' ? 0.28 : w === 'rpg' ? 1.3 : w === 'minigun' ? 1.0 : 0.75;
      const th = w === 'rpg' || w === 'minigun' ? 0.18 : 0.08;
      const gz = aimArm && twoHand ? shZ * 0.4 : rHand[2];
      if (aimArm) {
        fmesh('rbox', f, rHand[0] + len / 2 - 0.1, rHand[1] + 0.03, gz, len, th, th, MC.black, 0, 3);
        if (w !== 'pistol') fmesh('rbox', f, rHand[0] - 0.05, rHand[1] - 0.06, gz, 0.07, 0.14, 0.05, MC.black, 0, 0, 0.3);
      } else fmesh('rbox', f, rHand[0] + 0.05, rHand[1] - 0.05, rHand[2] + 0.04, th, len * 0.8, th, MC.black, 0, 3, 0.3);
    }
  }
  // голова: лицо, глаза, брови, нос, рот, уши, причёска
  const look = (o.look || 0) + (mv ? 0 : Math.sin(idle * 0.45) * 0.45);
  const nod = mv ? Math.sin(ph * 2) * 0.03 : 0;
  const hY = tY + 0.55 * sc;
  const cs = Math.cos(look), sn = Math.sin(look);
  const H = (name, fx, fy, fz, sx, sy, sz, cl, mode = 0) => fmesh(name, f, fx * cs - fz * sn, hY + fy, fx * sn + fz * cs, sx, sy, sz, cl, 0, mode, nod, 0, look);
  H('sphere', 0.02, 0, 0, 0.23, 0.28, 0.21, o.skin);
  H('sphere', 0.08, -0.08, 0, 0.13, 0.1, 0.16, o.skin);                         // подбородок
  for (const s of [-1, 1]) {
    H('sphereLo', 0.11, 0.035, s * 0.05, 0.045, 0.035, 0.05, MC.eyeW);
    H('sphereLo', 0.13, 0.035, s * 0.05, 0.02, 0.025, 0.025, MC.pupil);
    H('rbox', 0.12, 0.085, s * 0.05, 0.02, 0.015, 0.06, o.hair || MC.brow);
    H('sphereLo', 0, 0.0, s * 0.11, 0.05, 0.09, 0.04, o.skin);
  }
  H('rboxSoft', 0.13, -0.01, 0, 0.06, 0.07, 0.04, o.skin);                      // нос
  H('rboxSoft', 0.12, -0.075, 0, 0.02, 0.02, 0.07, MC.mouth);
  if (o.kind === 'cop') {
    H('cyl', -0.01, 0.13, 0, 0.25, 0.09, 0.24, C.capBlue);
    H('rboxSoft', 0.12, 0.1, 0, 0.14, 0.025, 0.22, C.capBlue, 0);
    H('rbox', 0.12, 0.14, 0, 0.02, 0.04, 0.05, C.gold, 0, 3);
  } else if (o.kind === 'gang') {
    H('sphere', -0.01, 0.07, 0, 0.245, 0.2, 0.23, C.green);
    H('rboxSoft', 0.11, 0.08, 0, 0.12, 0.03, 0.2, C.green);
  } else {
    H('sphere', -0.025, 0.065, 0, 0.245, 0.2, 0.23, o.hair);
    if (o.female) {
      H('rboxSoft', -0.09, -0.08, 0, 0.12, 0.42, 0.24, o.hair);
      for (const s of [-1, 1]) H('rboxSoft', -0.01, -0.03, s * 0.105, 0.17, 0.26, 0.04, o.hair);
    } else H('rboxSoft', -0.08, -0.02, 0, 0.1, 0.18, 0.22, o.hair);
    if (o.beard) {                          // густая короткая борода, усы и бакенбарды
      H('sphere', 0.07, -0.1, 0, 0.17, 0.14, 0.2, o.hair);
      H('rboxSoft', 0.125, -0.05, 0, 0.035, 0.03, 0.11, o.hair);
      for (const s of [-1, 1]) H('rboxSoft', 0.04, -0.03, s * 0.1, 0.1, 0.14, 0.03, o.hair);
      fmesh('rbox', f, 0.06, hipY + 0.12, 0, 0.26, 0.05, 0.46, C.bumper);
      fmesh('rbox', f, 0.16, hipY + 0.12, 0, 0.03, 0.06, 0.08, C.gold, 0, 3);   // пряжка
    }
  }
  if (o.jetpack) for (const s of [-1, 1]) fmesh('cyl', f, -0.3, tY + 0.05, s * 0.13, 0.2, 0.55, 0.2, C.grey, 0, 3);
}

// Лежащий человек
function drawDeadHuman(x, y, angle, bodyC, skinC, pantsC, alive) {
  const f = makeFrame(x * S, groundH(x, y), y * S, angle, 0, 0);
  const wob = alive ? Math.sin(time * 6) * 0.05 : 0;
  fmesh('torso', f, 0, 0.15, 0, 0.3, 0.62, 0.48, bodyC, 0, 0, -Math.PI / 2);
  fmesh('sphere', f, 0.5, 0.14 + wob, 0.03, 0.27, 0.23, 0.22, skinC);
  limb(f, -0.3, 0.1, 0.12, -1.1, 0.08, 0.2, 0.16, pantsC);
  limb(f, -0.3, 0.1, -0.12, -1.05, 0.08, -0.3, 0.16, pantsC);
  limb(f, 0.25, 0.1, 0.25, 0.3, 0.08, 0.75, 0.11, bodyC);
  limb(f, 0.25, 0.1, -0.25, -0.05, 0.08, -0.7, 0.11, bodyC);
  fmesh('rboxSoft', f, -1.2, 0.08, 0.2, 0.25, 0.1, 0.12, C.shoe);
  fmesh('rboxSoft', f, -1.15, 0.08, -0.32, 0.25, 0.1, 0.12, C.shoe);
}

/* ======================== vehicles.js ======================== */
/* =====================================================================
   НОВЫЙ ТРАНСПОРТ: вертолёты, ещё самолёты, лодки и корабли, новые машины
   Данные (EXTRA_TYPES) добавляются в CAR_TYPES в game.js,
   новые формы кузовов — в CAR_SPECS (meshes.js), меши корпусов — в initMeshes.
   ===================================================================== */

/* ---------- 1. Характеристики ---------- */
const EXTRA_TYPES = {
  // новые машины
  super: { name: 'Гиперкар «Молния»', len: 55, wid: 25, maxSpeed: 620, accel: 520, turn: 2.9, hp: 85, mass: 0.95, cruise: 190, colors: ['#ff2d2d', '#b6ff1a', '#ff8c00', '#f4f4f4', '#141414', '#1e90ff'] },
  coupe: { name: 'Гран-туризмо «Аврора»', len: 57, wid: 24, maxSpeed: 500, accel: 400, turn: 2.7, hp: 100, mass: 1.05, cruise: 170, colors: ['#c0c6cc', '#0f2a5a', '#6a0f1a', '#0d0d0d', '#e8e0d0', '#2f4f3f'] },
  pickup: { name: 'Пикап «Мустанг-Ранчо»', len: 66, wid: 25, maxSpeed: 360, accel: 260, turn: 2.2, hp: 170, mass: 1.9, cruise: 140, colors: ['#151515', '#b22222', '#f0f0f0', '#3a5a7a', '#8a6a3a'] },
  // самолёты
  bizjet: { name: 'Бизнес-джет «Сокол»', len: 150, wid: 30, span: 140, maxSpeed: 1000, accel: 150, turn: 1.25, hp: 220, mass: 3, cruise: 0, colors: ['#f4f4f4', '#1d2b4a', '#c9a64a'], fly: true, lift: 450, gear: 1.35, cab: [0.36, 0.55, -0.32] },
  cargo: { name: 'Грузовой «Тяжеловоз»', len: 240, wid: 46, span: 260, maxSpeed: 680, accel: 80, turn: 0.8, hp: 420, mass: 8, cruise: 0, colors: ['#8a96a3', '#e6e6e6', '#3d4a5c'], fly: true, lift: 360, gear: 2.0, cab: [0.43, 1.25, -0.5] },
  stunt: { name: 'Пилотажный биплан «Вираж»', len: 75, wid: 22, span: 95, maxSpeed: 640, accel: 140, turn: 2.3, hp: 120, mass: 1.5, cruise: 0, colors: ['#e8202a', '#ffd400', '#1e5bd8'], fly: true, lift: 260, gear: 1.0, cab: [-0.08, 0.95, 0] },
  // вертолёты: Пробел — вверх, Shift — вниз, W/S — вперёд/назад, A/D — поворот
  heli: { name: 'Вертолёт «Стриж»', len: 130, wid: 30, span: 124, maxSpeed: 520, accel: 230, turn: 1.7, hp: 200, mass: 2, cruise: 0, colors: ['#1a1a1a', '#f4f4f4', '#c9a64a', '#b3122a'], fly: true, heli: true, lift: 0, gear: 0.35, rotorR: 5.2, cab: [0.25, 1.45, -0.38] },
  heliBig: { name: 'Вертолёт «Кит»', len: 190, wid: 40, span: 187, maxSpeed: 470, accel: 170, turn: 1.2, hp: 360, mass: 4, cruise: 0, colors: ['#e8ecef', '#2a3f5a', '#d23b2a'], fly: true, heli: true, lift: 0, gear: 0.5, rotorR: 7.8, cab: [0.3, 1.75, -0.5] },
  heliTandem: { name: 'Двухвинтовой «Тягач»', len: 220, wid: 42, span: 200, maxSpeed: 420, accel: 140, turn: 0.9, hp: 450, mass: 6, cruise: 0, colors: ['#5a6a4a', '#3d4a5c', '#c8a050'], fly: true, heli: true, lift: 0, gear: 0.55, rotorR: 7.6, cab: [0.4, 2.0, -0.5] },
  // лодки и корабли: boat — плавает, geo — корпус (длина, высота, ширина, осадка), cab — место рулевого
  jetski: { name: 'Гидроцикл «Волна»', len: 36, wid: 14, maxSpeed: 520, accel: 420, turn: 2.9, hp: 60, mass: 0.6, cruise: 0, colors: ['#ff3fa4', '#22c5e0', '#ffcc00', '#39ff6a'], boat: true, small: true, geo: { hull: 'hullV', L: 3.0, H: 0.8, W: 1.15, d: 0.25 }, cab: [-0.1, 2.15, 0], camH: 1.8 },
  speedboat: { name: 'Катер «Молния-Аква»', len: 90, wid: 31, maxSpeed: 560, accel: 330, turn: 1.9, hp: 140, mass: 1.6, cruise: 0, colors: ['#f4f4f4', '#d1182b', '#1d2b4a', '#ffcc00'], boat: true, small: true, geo: { hull: 'hullV', L: 7.5, H: 1.3, W: 2.6, d: 0.4 }, cab: [0.0, 2.4, -0.5], camH: 2.2 },
  fishing: { name: 'Рыбацкая лодка «Пеликан»', len: 96, wid: 36, maxSpeed: 260, accel: 150, turn: 1.3, hp: 200, mass: 3, cruise: 0, colors: ['#2a5a8a', '#b22222', '#2e7d4f', '#f0e6d0'], boat: true, small: true, geo: { hull: 'hullRound', L: 8, H: 1.9, W: 3.0, d: 0.7 }, cab: [0.08, 3.0, 0], camH: 3 },
  sailboat: { name: 'Парусная яхта «Ветерок»', len: 120, wid: 38, maxSpeed: 300, accel: 120, turn: 1.2, hp: 180, mass: 3, cruise: 0, colors: ['#f4f4f4', '#0f2a5a', '#7a1c28'], boat: true, small: true, geo: { hull: 'hullV', L: 10, H: 1.5, W: 3.2, d: 0.6 }, cab: [-0.38, 2.6, 0], camH: 3.5 },
  rib: { name: 'Надувная лодка «Дельфин»', len: 66, wid: 29, maxSpeed: 430, accel: 330, turn: 2.3, hp: 110, mass: 1.2, cruise: 0, colors: ['#ff7a1a', '#555b62', '#1d2b4a'], boat: true, small: true, geo: { hull: 'hullV', L: 5.5, H: 0.9, W: 2.4, d: 0.3 }, cab: [-0.05, 2.25, 0], camH: 2 },
  yacht: { name: 'Мегаяхта «Жемчужина»', len: 540, wid: 108, maxSpeed: 300, accel: 60, turn: 0.45, hp: 900, mass: 40, cruise: 0, colors: ['#f4f4f4', '#1d2b4a'], boat: true, geo: { hull: 'hullShip', L: 45, H: 5, W: 9, d: 1.6 }, cab: [0.12, 11.6, 0], camH: 9 },
  liner: { name: 'Круизный лайнер «Королева Авроры»', len: 1320, wid: 312, maxSpeed: 220, accel: 25, turn: 0.17, hp: 5000, mass: 400, cruise: 0, colors: ['#1d2a4a'], boat: true, geo: { hull: 'hullLiner', L: 110, H: 14, W: 26, d: 7 }, cab: [0.36, 30.5, 0], camH: 26 }
};
const BOAT_TYPES = ['jetski', 'speedboat', 'fishing', 'sailboat', 'rib', 'yacht', 'liner'];

/* ---------- 2. Новые кузова машин ---------- */
Object.assign(CAR_SPECS, {
  super: {
    L: 4.6, W: 2.05, clear: 0.12, wr: 0.36, wheels: [-0.63, 0.61], n: 3.2,
    top: [[-1, 0.8], [-0.85, 0.9], [-0.5, 0.93], [-0.1, 0.86], [0.4, 0.72], [0.8, 0.57], [1, 0.42]],
    wid: [[-1, 0.9], [-0.8, 1.04], [-0.4, 1.02], [0, 0.9], [0.5, 0.97], [0.9, 0.9], [1, 0.76]],
    glass: { g0: -0.36, r0: -0.12, r1: 0.04, g1: 0.42, roof: 1.12, inset: 0.68 },
    cut: [-0.28, 0.3], seat: -0.04, seatY: 0.3, eye: 0.92, dash: 0.3, dashY: 0.75,
    seats: 2, trim: '#111113', leather: '#f0a020', spoiler: true, spokes: 10, intakes: true
  },
  coupe: {
    L: 4.75, W: 1.96, clear: 0.2, wr: 0.35, wheels: [-0.62, 0.62], n: 3.4,
    top: [[-1, 0.8], [-0.9, 0.9], [-0.6, 0.94], [0.2, 0.92], [0.6, 0.85], [0.92, 0.72], [1, 0.56]],
    wid: [[-1, 0.86], [-0.9, 0.98], [-0.6, 1], [0.7, 1], [0.93, 0.95], [1, 0.84]],
    glass: { g0: -0.72, r0: -0.4, r1: 0.04, g1: 0.38, roof: 1.3, inset: 0.78 },
    cut: [-0.45, 0.25], seat: -0.12, seatY: 0.42, eye: 1.05, dash: 0.28, dashY: 0.88,
    seats: 2, trim: '#1d1d20', leather: '#7a2a1a', spokes: 10, chromeLine: true
  },
  pickup: {
    L: 5.5, W: 2.05, clear: 0.42, wr: 0.44, wheels: [-0.62, 0.6], n: 5,
    top: [[-1, 1.18], [-0.27, 1.18], [-0.2, 1.3], [0.45, 1.28], [0.65, 1.22], [0.92, 1.12], [1, 0.95]],
    wid: [[-1, 0.96], [-0.94, 1], [0.88, 1], [1, 0.92]],
    glass: { g0: -0.2, r0: -0.17, r1: 0.18, g1: 0.45, roof: 2.0, inset: 0.88 },
    cut: [-0.18, 0.32], seat: 0.0, seatY: 0.85, eye: 1.6, dash: 0.38, dashY: 1.28,
    seats: 2, trim: '#2a2a2e', leather: '#5a4a3a', bed: true, spokes: 6
  }
});
// красивее и старые: число спиц, хромированная линия окон
CAR_SPECS.sport.spokes = 10; CAR_SPECS.muscle.spokes = 8; CAR_SPECS.limo.chromeLine = true; CAR_SPECS.sedan.chromeLine = true; CAR_SPECS.suv.spokes = 6;

/* ---------- 3. Меши корпусов лодок ---------- */
// Корпус: k — форма днища (1 — острое V, больше — плоское дно), bowK — длина носа, rise — подъём киля к носу
function hullGeo(k, bowK, rise) {
  const rings = [], N = 40, MB = 14, MD = 6;
  for (let j = 0; j <= N; j++) {
    const u = -1 + 2 * j / N, x = u * 0.5;
    let b = 0.5;
    if (u > 1 - bowK) { const t = (u - (1 - bowK)) / bowK; b = 0.5 * Math.sqrt(Math.max(0.0016, 1 - t * t)); }
    if (u < -0.85) b *= 0.93 + 0.07 * ((u + 1) / 0.15);
    const keel = -0.5 + rise * Math.pow(Math.max(0, (u - 0.25) / 0.75), 2) + 0.08 * Math.max(0, (-0.8 - u) / 0.2);
    const deck = 0.5 + 0.09 * Math.pow(Math.max(0, u), 2);
    const ring = [];
    for (let i = 0; i <= MB; i++) { const t = -1 + 2 * i / MB; ring.push([x, keel + (deck - keel) * Math.pow(Math.abs(t), k), b * t]); }
    for (let i = 1; i < MD; i++) { const t = 1 - 2 * i / MD; ring.push([x, deck, b * t]); }
    rings.push(ring);
  }
  return gridGeo(rings, true, true, true);
}
function extraMeshDefs() {
  return {
    hullV: [hullGeo(1.0, 0.45, 0.55)],
    hullRound: [hullGeo(2.2, 0.35, 0.35)],
    hullShip: [hullGeo(3.0, 0.38, 0.25)],
    hullLiner: [hullGeo(6.0, 0.3, 0.3)]
  };
}

/* ---------- 4. Где сидит пилот / рулевой ---------- */
function extraCabin(c) {
  const T = c.T, L = T.boat ? T.geo.L : T.len * S, k = T.cab;
  const eyeX = L * k[0], eyeY = k[1], z = k[2];
  return { eyeX, eyeY, z, xs: eyeX - 0.05, ys: eyeY - 0.8, xw: eyeX + 0.45, yw: eyeY - 0.38, xd: eyeX + 0.8, yd: eyeY - 0.22 };
}
// Каркас лодки: качается на волнах, нос задирается на скорости
function boatFrame(c) {
  const T = c.T, s = T.small ? 1 : 0.12, sink = c.sinking ? c.sinking * 1.5 : 0;
  const ph = time + c.id * 1.7, plane = T.small ? clamp(c.speed / T.maxSpeed, 0, 1) : 0;
  const bob = Math.sin(ph * 1.4) * 0.07 * s + plane * 0.12;
  const pitch = c.dead ? 0.15 : Math.sin(ph * 1.1) * 0.03 * s + plane * 0.07 + (c.pitchVis || 0) * s;
  const roll = c.dead ? 0.3 : Math.sin(ph * 0.9 + 1) * 0.045 * s - (c.rollVis || 0) * 2 * s;
  return makeFrame(c.x * S, -0.45 + bob - sink, c.y * S, c.angle, pitch, roll);
}

/* ---------- 5. Физика лодок ---------- */
function boatBlocked(c, x, y, a) {
  const hl = c.T.len / 2 - 2, hw = c.T.wid / 2 - 2, cs = Math.cos(a), sn = Math.sin(a);
  const step = c.T.small ? 6 : 24;
  const nl = Math.max(2, Math.ceil(hl / step)), nw = Math.max(1, Math.ceil(hw / step));
  const pts = [];
  for (let i = -nl; i <= nl; i++) pts.push([hl * i / nl, hw * 0.75], [hl * i / nl, -hw * 0.75]);
  for (let i = -nw; i <= nw; i++) pts.push([hl, hw * 0.4 * i / nw], [-hl, hw * i / nw]);
  for (const [lx, ly] of pts) {
    const wx = x + lx * cs - ly * sn, wy = y + lx * sn + ly * cs;
    if (wx < -FLY_MARGIN || wy < -FLY_MARGIN || wx > WORLD + FLY_MARGIN || wy > WORLD + FLY_MARGIN) return true;
    const tt = tileAtPx(wx, wy);
    // под высоким мостом маленькие лодки проходят
    if (tt !== T_WATER && !(tt === T_BRIDGE && c.T.small && groundH(wx, wy) > 3.5)) return true;
  }
  return false;
}
function driveBoat(c, dt) {
  const T = c.T;
  const up = keys.KeyW || keys.ArrowUp, down = keys.KeyS || keys.ArrowDown;
  const steer = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
  if (up) c.speed = Math.min(T.maxSpeed, c.speed + T.accel * dt);
  else if (down) c.speed = Math.max(-T.maxSpeed * 0.3, c.speed - T.accel * 0.8 * dt);
  else c.speed *= Math.pow(T.small ? 0.55 : 0.85, dt);
  c.throttle = up ? 1 : 0;
  // лодка поворачивает и на малом ходу (водомёт/руль), но плавно
  c.steerIn = (c.steerIn || 0) + clamp(steer - (c.steerIn || 0), -3 * dt, 3 * dt);
  const k = clamp(Math.abs(c.speed) / (T.maxSpeed * 0.35), 0.25, 1) * Math.sign(c.speed || 1);
  c.angle += c.steerIn * T.turn * k * dt;
  boatMove(c, dt);
  // кильватерный след и брызги
  if (Math.abs(c.speed) > 60 && Math.random() < (T.small ? 0.6 : 0.3)) {
    const bx = c.x - Math.cos(c.angle) * c.T.len * 0.5, by = c.y - Math.sin(c.angle) * c.T.len * 0.5;
    addParticle({ x: bx + rand(-8, 8), y: by + rand(-8, 8), vx: rand(-10, 10), vy: rand(-10, 10), life: 1.4, max: 1.4, size: T.small ? 6 : 30, grow: T.small ? 10 : 40, color: '235,245,255', type: 'smoke' });
  }
}
function boatIdle(c, dt) {
  c.speed *= Math.pow(0.5, dt);
  c.throttle = 0;
  if (Math.abs(c.speed) > 2) boatMove(c, dt); else c.speed = 0;
}
// Лодка скользит: скорость движения догоняет направление носа (занос на воде)
function boatMove(c, dt) {
  const T = c.T;
  if (c.vx === undefined) { c.vx = 0; c.vy = 0; }
  const k = Math.min(1, (T.small ? 2.2 : 0.8) * dt);
  c.vx = lerp(c.vx, Math.cos(c.angle) * c.speed, k);
  c.vy = lerp(c.vy, Math.sin(c.angle) * c.speed, k);
  const nx = c.x + c.vx * dt, ny = c.y + c.vy * dt;
  if (!boatBlocked(c, nx, ny, c.angle)) { c.x = nx; c.y = ny; return; }
  const impact = Math.hypot(c.vx, c.vy);
  c.speed *= -0.25; c.vx *= -0.3; c.vy *= -0.3;
  if (impact > 120 && c.driver === 'player') {
    hurtCar(c, impact * 0.03, 'player');
    Sound.crash(clamp(impact / 300, 0.3, 1));
    cam.shake += impact * 0.015;
  }
}

/* ---------- 6. Физика вертолётов ---------- */
function flyHeli(c, dt) {
  const T = c.T;
  const fwd = ((keys.KeyW || keys.ArrowUp) ? 1 : 0) - ((keys.KeyS || keys.ArrowDown) ? 1 : 0);
  const steer = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
  const climb = (keys.Space ? 1 : 0) - ((keys.ShiftLeft || keys.ShiftRight) ? 1 : 0);
  // винт раскручивается несколько секунд
  c.throttle = Math.min(1, c.throttle + 0.35 * dt);
  const ready = c.throttle > 0.85, air = c.alt > 0.2;
  let vsT = 0;
  if (ready) vsT = climb > 0 ? 7.5 : climb < 0 ? -5.5 : 0;
  if (!air && vsT < 0) vsT = 0;
  c.vs = lerp(c.vs, vsT, Math.min(1, 2.2 * dt));
  if (c.alt >= MAX_ALT && c.vs > 0) c.vs = 0;
  if (air) {
    const target = fwd > 0 ? T.maxSpeed : fwd < 0 ? -T.maxSpeed * 0.35 : 0;
    c.speed += clamp(target - c.speed, -T.accel * dt, T.accel * dt);
    c.angle += steer * T.turn * dt;
  } else {
    c.speed *= Math.pow(0.02, dt);
    if (ready) c.angle += steer * T.turn * 0.5 * dt;
  }
  c.pitchA = lerp(c.pitchA, -clamp(c.speed / T.maxSpeed, -0.5, 1) * 0.2 - fwd * 0.05 * (air ? 1 : 0), Math.min(1, 3 * dt));
  c.bank = lerp(c.bank, air ? steer * (0.12 + 0.25 * Math.abs(c.speed) / T.maxSpeed) : 0, Math.min(1, 3 * dt));
  c.propRot += (4 + c.throttle * 26) * dt;
  movePlane(c, dt);
}
function heliIdle(c, dt) {
  c.throttle = Math.max(0, c.throttle - 0.15 * dt);
  c.propRot += c.throttle * 26 * dt;
  c.bank *= Math.pow(0.2, dt);
  if (c.alt > 0) {
    c.vs = lerp(c.vs, -4, Math.min(1, dt));             // авторотация: плавно садится
    c.speed *= Math.pow(0.5, dt);
    movePlane(c, dt);
  } else { c.alt = 0; c.vs = 0; c.speed = 0; c.pitchA = lerp(c.pitchA, 0, Math.min(1, 3 * dt)); }
}

/* ---------- 7. Отрисовка вертолётов ---------- */
const UPR = -Math.PI / 2;
function drawHeli3D(c, env) {
  const SP = R.sprites, T = c.T, dead = c.dead, inside = insideView(c);
  const X = c.x * S, Z = c.y * S, L = T.len * S, g = T.gear;
  SP.push(X, 0.05, Z, L * 0.45 * (1 + c.alt * 0.004), 0, 0, 0, clamp(0.55 - c.alt * 0.004, 0.08, 0.55), 1, 0);
  const f = vehicleFrame(c);
  const K = cl => (dead ? C.dead : cl);
  const M = (name, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) =>
    fmesh(name, f, lx, ly, lz, sx, sy, sz, K(cl), dead ? 0 : emis, dead ? 0 : mode, dp, dr, dy);
  const body = col(c.color), acc = col(c.color === '#f4f4f4' || c.color === '#e8ecef' ? '#d23b2a' : '#f2f2f2');
  const rot = c.propRot, spin = c.throttle;
  const rotor = (hx, hy, hz, Rr, n, tilt = 0) => {
    M('cyl', hx, hy - 0.25, hz, 0.22, 0.5, 0.22, MC.chrome, 0, 3);
    M('sphereLo', hx, hy, hz, 0.45, 0.3, 0.45, MC.black);
    for (let k = 0; k < n; k++) {
      const a = rot + k * Math.PI * 2 / n;
      M('rbox', hx + Math.cos(a) * Rr / 2, hy + 0.02, hz + Math.sin(a) * Rr / 2, Rr, 0.06, 0.32, MC.black, 0, 0, tilt, 0, a);
    }
    if (spin > 0.6 && !dead) { const p = fpos(f, hx, hy + 0.05, hz); SP.push(p[0], p[1], p[2], Rr, 0.15, 0.15, 0.17, 0.16 * spin, 1, 0); }
  };
  const skids = (x0, x1, zz, h) => {
    for (const s of [-1, 1]) {
      limb(f, x0, -g + 0.08, s * zz, x1, -g + 0.08, s * zz, 0.1, K(MC.gear));
      fmesh('sphereLo', f, x1 + 0.1, -g + 0.18, s * zz, 0.18, 0.2, 0.1, K(MC.gear));
      for (const x of [x0 + (x1 - x0) * 0.25, x0 + (x1 - x0) * 0.75]) limb(f, x, -g + 0.08, s * zz, x, h, s * zz * 0.55, 0.08, K(MC.gear));
    }
  };
  const cb = extraCabin(c);
  let lights;
  if (c.type === 'heli') {
    if (!inside) M('sphere', L * 0.17, 1.05, 0, 4.0, 2.1, 1.95, body, 0, 3);
    M('sphere', L * 0.27, 1.2, 0, 2.4, 1.6, 1.8, C.glass, 0, inside ? 4 : 5);
    M('rboxSoft', L * 0.06, 2.1, 0, 2.4, 0.7, 1.1, body, 0, 3);                        // кожух двигателя
    M('rbox', L * 0.15, 0.62, 0, 3.6, 0.1, 1.96, acc);                                   // полоса
    for (const s of [-1, 1]) M('rbox', L * 0.1, 1.15, s * 0.96, 1.1, 0.8, 0.04, C.glass, 0, 4);
    fmesh('cone', f, -L * 0.21, 1.45, 0, 0.75, L * 0.5, 0.65, K(body), 0, dead ? 0 : 3, Math.PI / 2);   // хвостовая балка
    M('finStraight', -L * 0.45, 1.6, 0, 1.0, 1.4, 1.5, body, 0, 3, 0, UPR);
    M('rbox', -L * 0.38, 1.6, 0, 0.55, 0.06, 1.9, body, 0, 3);
    rotor(L * 0.12, 2.75, 0, T.rotorR, 4);
    for (let k = 0; k < 2; k++) M('rbox', -L * 0.47, 2.05, 0.25, 0.08, 1.4, 0.05, MC.black, 0, 0, rot * 3 + k * Math.PI / 2);
    skids(L * 0.35, -L * 0.05, 1.0, 0.3);
    lights = { l: [-L * 0.38, 1.6, -0.95], r: [-L * 0.38, 1.6, 0.95], top: [L * 0.06, 2.5, 0], nose: [L * 0.36, 0.3, 0] };
  } else if (c.type === 'heliBig') {
    if (!inside) M('fuseProp', L * 0.08, 1.35, 0, L * 0.72, 2.6, 2.5, body, 0, 3);
    M('rbox', L * 0.4, 1.8, 0, 1.0, 0.7, 2.1, C.glass, 0, 4, -0.5);
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) M('rboxSoft', L * 0.2 - i * 1.3, 1.6, s * 1.24, 0.6, 0.55, 0.04, C.glass, 0, 4);
    for (const s of [-1, 1]) M('rbox', L * 0.02, 1.35, s * 1.25, 1.6, 1.5, 0.03, MC.black);    // сдвижная дверь
    M('rbox', L * 0.05, 0.55, 0, L * 0.6, 0.2, 2.52, acc);
    for (const s of [-1, 1]) M('nacelle', L * 0.1, 2.75, s * 0.7, 2.6, 0.75, 0.75, body, 0, 3);
    fmesh('cone', f, -L * 0.3, 1.9, 0, 0.9, L * 0.38, 0.8, K(body), 0, dead ? 0 : 3, Math.PI / 2);
    M('fin', -L * 0.47, 2.2, 0, 1.6, 1.4, 2.2, body, 0, 3, 0, UPR);
    for (const s of [-1, 1]) M('wing', -L * 0.4, 2.2, 0, 0.8, 0.6, s * 1.6, body, 0, 3);
    rotor(L * 0.08, 3.45, 0, T.rotorR, 5);
    for (let k = 0; k < 4; k++) M('rbox', -L * 0.48, 3.0, 0.3, 0.08, 1.9, 0.05, MC.black, 0, 0, rot * 3 + k * Math.PI / 4);
    for (const [x, z] of [[L * 0.33, 0], [-L * 0.05, 1.3], [-L * 0.05, -1.3]]) {
      limb(f, x, 0.3, z * 0.8, x, -g + 0.4, z, 0.13, K(MC.gear));
      M('tire', x, -g + 0.38, z, 0.75, 0.75, 0.3, MC.rubber);
    }
    lights = { l: [-L * 0.4, 2.2, -1.6], r: [-L * 0.4, 2.2, 1.6], top: [L * 0.08, 3.1, 0], nose: [L * 0.42, 0.7, 0] };
  } else {
    // двухвинтовой: длинный корпус, два несущих винта спереди и сзади
    if (!inside) M('rboxSoft', 0, 1.7, 0, L * 0.86, 3.0, 2.9, body, 0, 3);
    M('sphere', L * 0.41, 1.55, 0, 2.6, 2.6, 2.8, body, 0, 3);
    M('rbox', L * 0.47, 2.2, 0, 0.9, 0.8, 2.3, C.glass, 0, 4, -0.5);
    for (let i = 0; i < 7; i++) for (const s of [-1, 1]) M('rboxSoft', L * 0.3 - i * 1.5, 2.1, s * 1.46, 0.5, 0.5, 0.04, C.glass, 0, 4);
    M('rboxSoft', -L * 0.38, 3.8, 0, 3.6, 3.0, 1.6, body, 0, 3);                           // задний пилон
    for (const s of [-1, 1]) M('nacelle', -L * 0.3, 3.7, s * 1.3, 3.0, 0.9, 0.9, body, 0, 3);
    M('rboxSoft', 0, 3.2, 0, L * 0.6, 0.5, 1.2, body, 0, 3);
    M('rbox', 0, 0.75, 0, L * 0.85, 0.22, 2.92, acc);
    rotor(L * 0.36, 3.85, 0, T.rotorR, 3);
    rotor(-L * 0.39, 5.6, 0, T.rotorR, 3);
    for (const [x, z] of [[L * 0.3, 1.2], [L * 0.3, -1.2], [-L * 0.3, 1.35], [-L * 0.3, -1.35]]) {
      limb(f, x, 0.4, z * 0.9, x, -g + 0.4, z, 0.14, K(MC.gear));
      M('tire', x, -g + 0.38, z, 0.8, 0.8, 0.32, MC.rubber);
    }
    lights = { l: [0, 2.0, -1.5], r: [0, 2.0, 1.5], top: [-L * 0.38, 5.3, 0], nose: [L * 0.48, 0.6, 0] };
  }
  // пилот и приборы
  if (c.driver && !dead && !inside) heliPilot(f, cb, c);
  M('rboxSoft', cb.xd, cb.yd, 0, 0.3, 0.32, 1.2, MC.trim);
  for (let i = -1; i <= 1; i++) M('rbox', cb.xd - 0.16, cb.yd + 0.04, i * 0.32, 0.01, 0.16, 0.22, MC.screen, 0.8 + R.env.night * 1.5);
  limb(f, cb.xs + 0.45, cb.ys + 0.1, cb.z, cb.xs + 0.55, cb.ys + 0.75, cb.z, 0.05, K(MC.black));     // ручка управления
  navLights(f, c, env, lights.l, lights.r, lights.top, lights.nose, [], 1);
}
function heliPilot(f, cb, c) {
  const pc = col(c.driver === 'player' ? HERO.jacket : '#2a3a2a'), skin = col(c.driver === 'player' ? HERO.skin : '#e0ac69');
  fmesh('sphere', f, cb.eyeX - 0.04, cb.eyeY - 0.05, cb.z, 0.22, 0.27, 0.21, skin);
  fmesh('sphere', f, cb.eyeX - 0.06, cb.eyeY + 0.04, cb.z, 0.25, 0.22, 0.24, MC.black);      // шлем / наушники
  fmesh('torso', f, cb.eyeX - 0.1, cb.eyeY - 0.45, cb.z, 0.26, 0.55, 0.42, pc);
}
// Навигационные огни: красный слева, зелёный справа, мигающий маяк, посадочная фара
function navLights(f, c, env, tipL, tipR, tail, nose, exhausts, gt) {
  if (c.dead) return;
  const SP = R.sprites, n = env.night, strobe = (time * 1.2) % 1 < 0.06;
  fmesh('sphereLo', f, tipL[0], tipL[1], tipL[2], 0.2, 0.2, 0.2, C.red, 2.6);
  fmesh('sphereLo', f, tipR[0], tipR[1], tipR[2], 0.2, 0.2, 0.2, C.green, 2.6);
  for (const [tp, r, gg, b] of [[tipL, 1, 0.15, 0.1], [tipR, 0.15, 1, 0.3]]) {
    const w = fpos(f, tp[0], tp[1], tp[2]);
    SP.push(w[0], w[1], w[2], strobe ? 2.2 : 0.7, strobe ? 1 : r, strobe ? 1 : gg, strobe ? 1 : b, strobe ? 1 : 0.35 + 0.5 * n, 0, 3);
  }
  if (Math.floor(time * 1.6) % 2 === 0) { const w = fpos(f, tail[0], tail[1], tail[2]); SP.push(w[0], w[1], w[2], 1.0, 1, 0.2, 0.2, 0.9, 0, 3); }
  if ((n > 0.2 || gt > 0.5) && c.driver) { const w = fpos(f, nose[0], nose[1], nose[2]); SP.push(w[0], w[1], w[2], 1.3, 1, 0.95, 0.8, 0.5 + 0.5 * n, 0, 3); }
  for (const e of exhausts) { const w = fpos(f, e[0], e[1], e[2]); SP.push(w[0], w[1], w[2], 0.5 + c.throttle * 0.9, 1, 0.55, 0.2, 0.25 + c.throttle * 0.6, 0, 3); }
}

/* ---------- 8. Новые самолёты ---------- */
function drawPlaneExtra(c, env) {
  const SP = R.sprites, T = c.T, dead = c.dead, inside = insideView(c);
  const X = c.x * S, Z = c.y * S, L = T.len * S, span = T.span * S, g = T.gear;
  SP.push(X, 0.05, Z, Math.max(L, span) * 0.5 * (1 + c.alt * 0.004), 0, 0, 0, clamp(0.55 - c.alt * 0.004, 0.08, 0.55), 1, 0);
  const f = vehicleFrame(c);
  const K = cl => (dead ? C.dead : cl);
  const M = (name, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) =>
    fmesh(name, f, lx, ly, lz, sx, sy, sz, K(cl), dead ? 0 : emis, dead ? 0 : mode, dp, dr, dy);
  const body = col(c.color);
  c.gearT = lerp(c.gearT === undefined ? 1 : c.gearT, c.alt < 25 ? 1 : 0, 0.03);
  const gt = c.type === 'stunt' ? 1 : c.gearT;
  const ail = clamp(c.bank * 0.6, -0.4, 0.4), elev = clamp(-c.vs * 0.03, -0.35, 0.35);
  const rpm = 8 + c.throttle * 60;
  const prop = (x, y, z, d, n = 3) => {
    M('cone', x, y, z, 0.35, 0.4, 0.35, MC.chrome, 0, 3, UPR);
    if (rpm > 25 && !dead) { const p = fpos(f, x, y, z); SP.push(p[0], p[1], p[2], d * 0.55, 0.2, 0.2, 0.22, 0.35, 0, 0); }
    else for (let k = 0; k < n; k++) M('prop', x, y, z, 0.07, d, 0.22, MC.black, 0, 0, 0, c.propRot + k * Math.PI * 2 / n);
  };
  const wheelsAt = (list) => {
    if (gt <= 0.05) return;
    for (const [x, z, r, top] of list) {
      limb(f, x, top, z * 0.8, x, -g + r, z, 0.12 * gt, K(MC.gear));
      M('tire', x, -g + r, z, r * 2, r * 2, r * 0.7, MC.rubber);
    }
  };
  let tipL, tipR, tail, nose;
  const ex = [];
  if (c.type === 'bizjet') {
    const gold = col('#c9a64a'), dark = col(c.color === '#1d2b4a' ? '#f4f4f4' : '#1d2b4a');
    if (!inside) M('fuseJet', 0, 0, 0, L, 1.9, 1.9, body, 0, 3);
    M('rbox', L * 0.44, 0.35, 0, 0.8, 0.3, 1.1, C.glass, 0, 4, -0.4);
    if (!inside) for (let i = 0; i < 7; i++) for (const s of [-1, 1]) M('rboxSoft', L * 0.22 - i * 0.9, 0.25, s * 0.9, 0.42, 0.3, 0.03, C.glass, 0, 4);
    M('rbox', 0, -0.3, 0, L * 0.82, 0.1, 1.92, dark);
    M('rbox', 0, -0.17, 0, L * 0.8, 0.05, 1.93, gold, 0, 3);
    for (const s of [1, -1]) {
      M('wingSwept', -L * 0.02, -0.55, s * 0.7, 2.9, 1, s * (span / 2 - 0.7), body, 0, 3);
      M('fin', -L * 0.02 - 2.4, -0.2, s * (span / 2), 1.0, 0.8, 1.0, dark, 0, 3, 0, UPR);    // законцовки
      M('rbox', -L * 0.02 - 2.0, -0.5, s * span * 0.34, 0.4, 0.06, span * 0.14, body, 0, 3, s * ail);
      M('nacelle', -L * 0.26, 0.55, s * 1.35, 2.6, 0.95, 0.95, body, 0, 3);                    // двигатели на хвосте
      M('rbox', -L * 0.22, 0.4, s * 0.95, 0.9, 0.18, 0.5, body, 0, 3);
      M('cyl', -L * 0.26 + 1.28, 0.55, s * 1.35, 0.8, 0.03, 0.8, MC.black, 0, 0, UPR);
      ex.push([-L * 0.26 - 1.4, 0.55, s * 1.35]);
      M('wingSwept', -L * 0.47, 3.2, 0, 1.3, 0.6, s * 2.4, body, 0, 3);                      // Т-образное оперение
      M('rbox', -L * 0.47 - 0.8, 3.2, s * 1.4, 0.35, 0.05, 1.8, body, 0, 3, elev);
    }
    M('fin', -L * 0.4, 0.8, 0, 2.4, 1, 2.6, dark, 0, 3, 0, UPR);
    wheelsAt([[L * 0.36, 0, 0.3, -0.6], [-L * 0.05, 1.3, 0.38, -0.6], [-L * 0.05, -1.3, 0.38, -0.6]]);
    tipL = [-2.6, -0.2, -span / 2]; tipR = [-2.6, -0.2, span / 2]; tail = [-L * 0.5, 3.4, 0]; nose = [L * 0.5, -0.5, 0];
  } else if (c.type === 'cargo') {
    const dark = col('#3d4a5c');
    if (!inside) M('fuseProp', 0, 0.4, 0, L, 3.4, 3.3, body, 0, 3);
    M('rbox', L * 0.45, 1.25, 0, 1.0, 0.6, 1.9, C.glass, 0, 4, -0.45);
    M('rbox', 0, -0.3, 0, L * 0.8, 0.25, 3.32, dark);
    for (const s of [1, -1]) {
      M('wing', L * 0.05, 1.95, s * 1.2, 3.8, 1, s * (span / 2 - 1.2), body, 0, 3);
      M('rbox', L * 0.05 - 1.9, 1.95, s * (span / 2 - 2), 0.4, 0.07, 3.2, dark, 0, 3, s * ail);
      for (const zz of [3.4, 6.8]) {
        M('nacelle', L * 0.12, 1.55, s * zz, 3.4, 1.1, 1.1, body, 0, 3);
        prop(L * 0.12 + 1.85, 1.55, s * zz, 3.6, 4);
        ex.push([L * 0.12 - 1.6, 1.4, s * zz]);
      }
      M('rboxSoft', -L * 0.02, -1.1, s * 1.6, 4.5, 1.0, 0.9, body, 0, 3);                    // обтекатели шасси
      M('wing', -L * 0.43, 2.6, s * 0.6, 2.3, 0.7, s * 5.2, body, 0, 3);
      M('rbox', -L * 0.43 - 1.2, 2.6, s * 3.2, 0.45, 0.06, 4, body, 0, 3, elev);
    }
    M('fin', -L * 0.38, 2.6, 0, 4.2, 1, 5.2, body, 0, 3, 0, UPR);
    M('fin', -L * 0.4, 6.0, 0.17, 1.3, 1, 0.8, dark, 0, 0, 0, UPR);
    wheelsAt([[L * 0.37, 0, 0.42, -1.2], [-L * 0.02, 1.7, 0.55, -1.3], [-L * 0.02, -1.7, 0.55, -1.3], [-L * 0.08, 1.7, 0.55, -1.3], [-L * 0.08, -1.7, 0.55, -1.3]]);
    tipL = [L * 0.05 - 0.5, 2.0, -span / 2]; tipR = [L * 0.05 - 0.5, 2.0, span / 2]; tail = [-L * 0.45, 7.6, 0]; nose = [L * 0.5, -0.5, 0];
  } else {
    // биплан: два крыла со стойками, открытая кабина
    const acc = col(c.color === '#ffd400' ? '#e8202a' : '#ffd400');
    if (!inside) M('fuseProp', 0, 0.3, 0, L, 1.05, 1.0, body, 0, 3);
    for (const s of [1, -1]) {
      M('wing', L * 0.16, -0.12, s * 0.4, 1.35, 0.8, s * (span / 2 - 0.4), body, 0, 3);
      M('wing', L * 0.22, 1.35, 0, 1.35, 0.8, s * span / 2, acc, 0, 3);
      M('rbox', L * 0.22 - 0.65, 1.35, s * (span / 2 - 1.0), 0.3, 0.05, 1.6, body, 0, 3, s * ail);
      for (const zz of [span * 0.3, span * 0.45]) limb(f, L * 0.2, -0.05, s * zz, L * 0.22, 1.3, s * zz, 0.05, K(MC.chrome));
      limb(f, L * 0.2, 0.75, s * 0.4, L * 0.24, 1.3, s * 0.5, 0.05, K(MC.chrome));
      M('wing', -L * 0.44, 0.45, 0, 0.75, 0.6, s * 1.4, acc, 0, 3);
    }
    for (let i = 0; i < 4; i++) M('rbox', L * 0.1 - i * 0.8, 0.3, 0, 0.4, 1.06, 1.01, i % 2 ? acc : body, 0, 3);
    M('rbox', -L * 0.47 - 0.35, 0.45, 0, 0.25, 0.05, 2.4, body, 0, 3, elev);
    M('fin', -L * 0.42, 0.55, 0, 1.0, 1, 1.15, acc, 0, 3, 0, UPR);
    M('nacelle', L * 0.42, 0.3, 0, L * 0.15, 1.0, 1.0, MC.chrome, 0, 3);
    prop(L * 0.52, 0.3, 0, 2.0, 2);
    M('rbox', L * 0.02, 0.98, 0, 0.12, 0.3, 0.6, C.glass, 0, 4, -0.5);       // ветровое стекло
    wheelsAt([[L * 0.25, 0.75, 0.32, -0.1], [L * 0.25, -0.75, 0.32, -0.1]]);
    M('sphereLo', -L * 0.46, -g + 0.15, 0, 0.18, 0.18, 0.12, MC.rubber);
    tipL = [L * 0.2, 1.4, -span / 2]; tipR = [L * 0.2, 1.4, span / 2]; tail = [-L * 0.47, 1.6, 0]; nose = [L * 0.5, 0.2, 0];
    // дымовой шлейф пилотажника в воздухе
    if (c.alt > 5 && !dead && Math.random() < 0.7) addParticle({ x: c.x - Math.cos(c.angle) * T.len * 0.5, y: c.y - Math.sin(c.angle) * T.len * 0.5, vx: 0, vy: 0, life: 2.5, max: 2.5, size: 8, grow: 18, color: '255,255,255', type: 'smoke', z: c.alt });
  }
  const cb = extraCabin(c);
  if (c.driver && !dead && !inside) heliPilot(f, cb, c);
  M('rboxSoft', cb.xd, cb.yd, 0, 0.3, 0.32, c.type === 'cargo' ? 1.8 : 1.0, MC.trim);
  for (let i = -1; i <= 1; i++) M('rbox', cb.xd - 0.16, cb.yd + 0.04, i * 0.3, 0.01, 0.16, 0.22, MC.screen, 0.8 + R.env.night * 1.5);
  M('rboxSoft', cb.xw, cb.yw, cb.z, 0.05, 0.06, 0.34, MC.black, 0, 0, 0, -c.bank * 1.5);
  navLights(f, c, env, tipL, tipR, tail, nose, ex, gt);
}

/* ---------- 9. Лодки и корабли ---------- */
function drawBoat3D(c, env) {
  const SP = R.sprites, T = c.T, G = T.geo, dead = c.dead, inside = insideView(c);
  const f = boatFrame(c);
  const L = G.L, W = G.W, deck = G.H - G.d;
  const K = cl => (dead ? C.dead : cl);
  const M = (name, lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0, dp = 0, dr = 0, dy = 0) =>
    fmesh(name, f, lx, ly, lz, sx, sy, sz, K(cl), dead ? 0 : emis, dead ? 0 : mode, dp, dr, dy);
  const B = (lx, ly, lz, sx, sy, sz, cl, emis = 0, mode = 0) => fpush(f, lx, ly, lz, sx, sy, sz, K(cl), dead ? 0 : emis, dead ? 0 : mode);
  const hull = col(c.color), white = col('#f6f6f2'), wood = col('#b08458'), dark = col('#1d2b4a'), n = env.night;
  const warm = col('#ffe2a8');
  M(G.hull, 0, G.H / 2 - G.d, 0, L, G.H, W, hull, 0, 3);
  // кильватер и пена у носа
  const sp = Math.abs(c.speed) / T.maxSpeed;
  if (sp > 0.05 && !dead) {
    const bx = c.x * S, bz = c.y * S, fx = Math.cos(c.angle), fz = Math.sin(c.angle);
    for (let i = 0; i < 6; i++) {
      const d = L * 0.5 + i * L * 0.22;
      SP.push(bx - fx * d, -0.36, bz - fz * d, W * (0.5 + i * 0.35) * (0.6 + sp), 0.95, 0.98, 1, 0.42 * (1 - i / 6) * Math.min(1, sp * 3), 1, 0);
    }
    for (const s of [-1, 1]) SP.push(bx + fx * L * 0.42 - fz * s * W * 0.45, -0.3, bz + fz * L * 0.42 + fx * s * W * 0.45, W * 0.5 * (0.4 + sp), 1, 1, 1, 0.5 * sp, 1, 0);
  }
  const helm = (x, z, y) => {
    if (c.driver === 'player' && !inside) {
      const p = fpos(f, x, y, z);
      drawHuman3D({ x: p[0] / S, y: p[2] / S, y3: p[1], noGround: true, angle: c.angle, anim: 0, idle: time, moving: false, kind: 'player',
        body: col(HERO.shirt), sleeve: col(HERO.jacket), jacket: col(HERO.jacket), skin: col(HERO.skin), hair: col(HERO.hair), pants: col(HERO.pants), shoes: col(HERO.shoes), fat: 1.1, scale: 1.04, beard: true, weapon: 'fists' });
    }
  };
  const rail = (x0, x1, y, zz) => { for (const s of [-1, 1]) { B((x0 + x1) / 2, y + 0.9, s * zz, x1 - x0, 0.05, 0.05, MC.chrome, 0, 3); for (let x = x0; x <= x1; x += Math.max(1, (x1 - x0) / 10)) B(x, y + 0.45, s * zz, 0.04, 0.9, 0.04, MC.chrome, 0, 3); } };
  if (c.type === 'jetski') {
    M('rboxSoft', -0.15, deck + 0.05, 0, L * 0.62, 0.3, W * 0.78, white, 0, 3);
    M('rboxSoft', -0.55, deck + 0.28, 0, 1.0, 0.22, 0.45, MC.black);
    M('rboxSoft', 0.75, deck + 0.18, 0, 0.7, 0.32, 0.7, hull, 0, 3);
    limb(f, 0.55, deck + 0.25, 0, 0.3, deck + 0.75, 0, 0.07, K(MC.black));
    M('rbox', 0.3, deck + 0.78, 0, 0.06, 0.06, 0.8, MC.black);
    M('rbox', 0.85, deck + 0.4, 0, 0.05, 0.16, 0.45, C.glass, 0, 4, -0.6);
    helm(-0.25, 0, deck - 0.05);
  } else if (c.type === 'speedboat') {
    M('rbox', -0.4, deck - 0.02, 0, L * 0.72, 0.06, W * 0.86, white, 0, 3);
    M('rboxSoft', L * 0.28, deck + 0.05, 0, L * 0.36, 0.25, W * 0.7, white, 0, 3);
    M('rbox', L * 0.06, deck + 0.45, 0, 0.06, 0.55, W * 0.78, C.glass, 0, 4, -0.7);
    M('rbox', L * 0.07, deck + 0.18, 0, 0.12, 0.08, W * 0.8, MC.chrome, 0, 3);
    M('rboxSoft', -0.1, deck + 0.4, -0.5, 0.6, 0.8, 0.7, white, 0, 3);
    fmesh('torus', f, 0.15, deck + 0.85, -0.5, 0.42, 0.42, 0.42, K(MC.black), 0, 0, -0.9);
    M('rbox', 0.18, deck + 0.82, -0.5, 0.02, 0.12, 0.25, MC.screen, 0.8);
    M('rboxSoft', -0.7, deck + 0.3, 0.55, 0.6, 0.45, 0.7, col('#e8d8b8'));
    M('rboxSoft', -L * 0.36, deck + 0.3, 0, 1.0, 0.45, W * 0.72, col('#e8d8b8'));
    M('rboxSoft', -L * 0.36 - 0.35, deck + 0.65, 0, 0.3, 0.6, W * 0.72, col('#e8d8b8'));
    M('rboxSoft', -L / 2 - 0.25, deck - 0.05, 0, 0.6, 1.0, 0.55, MC.black, 0, 3);
    for (const s of [-1, 1]) M('rbox', -L * 0.12, deck - 0.4, s * (W / 2 - 0.02), L * 0.62, 0.12, 0.03, c.color === '#f4f4f4' ? col('#d1182b') : white);
    helm(-0.35, -0.5, deck);
  } else if (c.type === 'fishing') {
    M('rbox', 0, deck - 0.02, 0, L * 0.85, 0.06, W * 0.88, wood);
    B(0.3, deck + 1.0, 0, 2.2, 2.0, 2.2, white);
    B(0.3, deck + 1.5, 0, 2.24, 0.6, 2.24, C.glass, n > 0.3 ? 1 : 0, 4);
    B(0.3, deck + 2.08, 0, 2.6, 0.14, 2.6, hull);
    M('cyl', 1.6, deck + 2.6, 0, 0.16, 5.2, 0.16, white, 0, 3);
    limb(f, 1.6, deck + 2.3, 0, -L / 2 + 0.5, deck + 1.2, 0, 0.08, K(white));
    M('rboxSoft', -L * 0.3, deck + 0.3, 0.3, 1.6, 0.5, 1.4, col('#3a7a5a'));
    for (const [x, z] of [[-2.6, -0.9], [-1.9, -0.9]]) B(x, deck + 0.25, z, 0.5, 0.45, 0.6, col('#3a6ad0'));
    fmesh('torus', f, 0.3, deck + 1.2, 1.13, 0.6, 0.6, 0.6, K(col('#ff6a00')), 0, 0, 0, Math.PI / 2);
    rail(-L * 0.4, L * 0.3, deck, W / 2 - 0.1);
    helm(0.2, 0, deck);
  } else if (c.type === 'sailboat') {
    M('rbox', -0.3, deck - 0.02, 0, L * 0.8, 0.06, W * 0.86, wood);
    M('rboxSoft', 0.3, deck + 0.3, 0, 3.6, 0.6, W * 0.6, white, 0, 3);
    for (const s of [-1, 1]) M('rbox', 0.3, deck + 0.42, s * W * 0.3, 2.6, 0.16, 0.02, C.glass, 0, 4);
    M('cyl', 1.0, deck + 6.7, 0, 0.18, 13, 0.18, white, 0, 3);
    limb(f, 1.0, deck + 1.4, 0, -3.3, deck + 1.6, 0, 0.09, K(white));
    const tack = Math.sin(time * 0.3 + c.id) * 0.08 - c.steerIn * 0.2;
    M('finStraight', -1.1, deck + 1.6, 0, 4.4, 0.06, 11.5, col('#fbfbf6'), 0, 0, 0, UPR, tack);
    M('fin', 3.0, deck + 1.0, 0, 3.2, 0.05, 10.5, col('#fbfbf6'), 0, 0, 0, UPR, tack * 0.7);
    limb(f, 1.0, deck + 13, 0, L / 2, deck + 0.3, 0, 0.03, K(MC.black));
    rail(-L * 0.42, L * 0.38, deck, W / 2 - 0.1);
    fmesh('torus', f, -L * 0.38, deck + 0.9, 0, 0.7, 0.7, 0.7, K(MC.chrome), 0, 3, 0, Math.PI / 2);
    helm(-L * 0.38 - 0.6, 0, deck);
  } else if (c.type === 'rib') {
    for (const s of [-1, 1]) M('cyl', -0.2, deck - 0.05, s * (W / 2 - 0.25), 0.62, L * 0.86, 0.62, hull, 0, 0, Math.PI / 2);
    M('sphere', L * 0.38, deck - 0.05, 0, 1.3, 0.62, W - 0.3, hull);
    M('rbox', -0.3, deck - 0.2, 0, L * 0.75, 0.06, W * 0.6, col('#3a3e44'));
    M('rboxSoft', 0.25, deck + 0.35, 0, 0.6, 0.9, 0.6, col('#e8e8e8'), 0, 3);
    fmesh('torus', f, 0.45, deck + 0.82, 0, 0.36, 0.36, 0.36, K(MC.black), 0, 0, -0.9);
    M('rboxSoft', -L / 2 - 0.15, deck - 0.05, 0, 0.55, 0.95, 0.5, MC.black, 0, 3);
    helm(-0.25, 0, deck - 0.25);
  } else if (c.type === 'yacht') {
    // палубы-уступы с полосами тёмного стекла, ночью окна светятся
    M('rbox', -L * 0.02, deck - 0.02, 0, L * 0.86, 0.1, W * 0.9, wood);
    const lvl = [[0, -L * 0.07, L * 0.56, W * 0.84], [1, -L * 0.03, L * 0.42, W * 0.72], [2, L * 0.03, L * 0.24, W * 0.58]];
    for (const [i, x, l, w] of lvl) {
      const y = deck + 1.35 + i * 2.5;
      B(x, y, 0, l, 2.5, w, white);
      B(x, y + 0.15, 0, l + 0.04, 1.1, w + 0.04, n > 0.3 ? warm : C.glass, n > 0.3 ? 0.9 : 0, n > 0.3 ? 0 : 4);
      B(x + 0.5, y + 1.3, 0, l + 1.2, 0.14, w + 0.6, white);
    }
    B(L * 0.03, deck + 8.4, 0, 0.6, 3.2, 0.6, white);                                   // радарная мачта
    M('sphere', L * 0.03, deck + 10.2, 0, 1.2, 1.2, 1.2, white);
    M('rbox', L * 0.03, deck + 9.4, 0, 0.3, 0.12, 3.6, MC.black, 0, 0, 0, 0, time * 1.5);
    M('cyl', L * 0.33, deck + 0.4, 0, 3.2, 0.7, 3.2, white, 0, 3);                       // джакузи на носу
    M('cyl', L * 0.33, deck + 0.78, 0, 2.8, 0.05, 2.8, col('#36c2e0'), 0.4, 3);
    for (let i = 0; i < 4; i++) M('rboxSoft', -L * 0.4 + i * 0.9, deck + 0.3, 2.6, 0.7, 0.2, 1.9, col('#f4f4f4'));
    B(-L / 2 - 0.6, 0.2 - 0.05, 0, 1.6, 0.25, W * 0.8, wood);                           // площадка для купания
    M('rboxSoft', -L * 0.3, deck + 0.4, -2.2, 2.0, 0.8, 1.2, col('#36c2e0'), 0.2);    // мини-бассейн на корме
    rail(-L * 0.45, L * 0.42, deck, W / 2 - 0.2);
    for (const s of [-1, 1]) B(-L * 0.05, deck - 1.4, s * (W / 2 - 0.05), L * 0.7, 0.35, 0.06, dark);
    if (n > 0.2 || c.driver) for (const p of [[L * 0.48, deck + 1.0, 0], [-L * 0.48, deck + 1.0, 0]]) { const w = fpos(f, p[0], p[1], p[2]); SP.push(w[0], w[1], w[2], 1.1, 1, 0.95, 0.8, 0.8, 0, 3); }
  } else if (c.type === 'liner') {
    // круизный лайнер: белые палубы с балконами, труба, бассейн, шлюпки
    const lv = 8, dh = 2.9;
    B(0, deck - 0.6, 0, L * 0.98, 1.0, W * 1.0, white);                                  // белый пояс над тёмным корпусом
    for (let i = 0; i < lv; i++) {
      const l = L * (0.8 - i * 0.04), x = -L * 0.07 + i * 0.6, w = W * (0.96 - i * 0.012), y = deck + dh / 2 + i * dh;
      B(x, y, 0, l, dh, w, white);
      for (const s of [-1, 1]) B(x, y + 0.2, s * (w / 2 + 0.02), l * 0.97, 1.2, 0.08, n > 0.3 ? warm : C.glass, n > 0.3 ? 0.8 + (i % 2) * 0.3 : 0, n > 0.3 ? 0 : 4);
      B(x + l * 0.5 + 0.02, y + 0.2, 0, 0.08, 1.2, w * 0.8, n > 0.3 ? warm : C.glass, n > 0.3 ? 0.8 : 0, n > 0.3 ? 0 : 4);
    }
    const topY = deck + lv * dh;
    // мостик впереди
    B(L * 0.31, topY - dh * 1.5, 0, 4, dh, W * 1.08, white);
    B(L * 0.31 + 2.02, topY - dh * 1.5, 0, 0.1, 1.4, W * 1.0, C.glass, 0, 4);
    // палуба с бассейном и горками
    B(-L * 0.05, topY + 0.1, 0, L * 0.5, 0.2, W * 0.86, wood);
    B(-L * 0.03, topY + 0.3, 0, 14, 0.3, 8, col('#36c2e0'), 0.35, 3);
    B(-L * 0.18, topY + 0.3, 0, 8, 0.3, 6, col('#36c2e0'), 0.35, 3);
    fmesh('torus', f, -L * 0.1, topY + 3, W * 0.25, 6, 6, 6, K(col('#ffcc00')), 0, 3, Math.PI / 2);
    fmesh('torus', f, -L * 0.1, topY + 2, W * 0.25, 4.5, 4.5, 4.5, K(col('#ff3fa4')), 0, 3, Math.PI / 2, 0, 0.8);
    for (let i = 0; i < 10; i++) for (const s of [-1, 1]) M('rboxSoft', -L * 0.25 + i * 3, topY + 0.45, s * 9.5, 0.8, 0.2, 2, col('#f4f4f4'));
    // труба
    M('rboxSoft', -L * 0.3, topY + 5, 0, 9, 10, 6, col('#c8102e'), 0, 3);
    M('rboxSoft', -L * 0.3 - 0.2, topY + 9.6, 0, 8.6, 1.4, 5.6, MC.black);
    M('cyl', -L * 0.3, topY + 5.5, 3.02, 3.4, 0.08, 3.4, col('#ffcc33'), 0.6, 3, 0, Math.PI / 2);
    M('cyl', -L * 0.3, topY + 5.5, -3.02, 3.4, 0.08, 3.4, col('#ffcc33'), 0.6, 3, 0, Math.PI / 2);
    // спасательные шлюпки
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) M('rboxSoft', -L * 0.3 + i * 7, deck + dh * 2.2, s * (W / 2 + 0.6), 6, 1.6, 2.2, col('#ff7a1a'), 0, 3);
    // мачта и огни
    M('cyl', L * 0.3, topY + 4, 0, 0.4, 8, 0.4, white, 0, 3);
    for (const p of [[L * 0.3, topY + 8.3, 0], [-L * 0.48, deck + 2, 0], [L * 0.49, deck + 1, 0]]) { const w = fpos(f, p[0], p[1], p[2]); SP.push(w[0], w[1], w[2], 2.2, 1, 0.95, 0.85, 0.6 + n * 0.4, 0, 3); }
    // надпись-полоса и якоря
    for (const s of [-1, 1]) {
      B(L * 0.1, deck - 2.5, s * (W / 2 - 0.3), L * 0.5, 0.5, 0.1, col('#c9a64a'), 0.3, 3);
      M('sphereLo', L * 0.42, deck - 2.5, s * (W * 0.3), 1.0, 1.4, 0.3, MC.black);
    }
  }
}

/* ---------- 10. Детали машин: хром, пикап, гиперкар ---------- */
function carExtras(c, f, sp, M, paint, dead) {
  const L = sp.L, W = sp.W, G = sp.glass;
  if (sp.chromeLine && !dead) for (const s of [-1, 1]) {
    const u0 = G.g0 + 0.05, u1 = G.g1 - 0.05, um = (u0 + u1) / 2;
    const y = curve(sp.top, um) + 0.01;
    M('rbox', um * L / 2, y, s * (sideZ(sp, um, y) - 0.01), (u1 - u0) * L / 2, 0.025, 0.02, MC.chrome, 0, 3);
  }
  if (sp.bed) {
    // открытый кузов пикапа: тёмное дно, борта, дуга
    const u0 = -0.97, u1 = -0.28, x = (u0 + u1) / 2 * L / 2, l = (u1 - u0) * L / 2, top = curve(sp.top, -0.6);
    M('rbox', x, top + 0.005, 0, l, 0.02, W * 0.86, MC.black);
    for (const s of [-1, 1]) M('rbox', x, top + 0.05, s * W * 0.45, l, 0.1, 0.06, paint, 0, 3);
    M('rbox', u0 * L / 2 + 0.03, top + 0.05, 0, 0.06, 0.1, W * 0.9, paint, 0, 3);
    for (const s of [-1, 1]) limb(f, -0.42 * L / 2, top, s * W * 0.4, -0.42 * L / 2, top + 0.7, s * W * 0.36, 0.06, MC.chrome, 'cylLo', 3);
    M('rbox', -0.42 * L / 2, top + 0.72, 0, 0.08, 0.08, W * 0.74, MC.chrome, 0, 3);
    for (const s of [-1, 1]) M('rboxSoft', -0.33 * L / 2, top + 0.85, s * 0.45, 0.14, 0.14, 0.24, C.amber, 0.5);
  }
  if (sp.intakes) for (const s of [-1, 1]) {
    // воздухозаборники гиперкара и LED-полоса
    M('rboxSoft', -0.2 * L / 2, yAt(sp, -0.2, 0.45), s * (sideZ(sp, -0.2, yAt(sp, -0.2, 0.45)) - 0.03), 0.9, 0.26, 0.12, MC.black);
    M('rbox', 0.96 * L / 2, yAt(sp, 0.96, 0.75), s * W * 0.3, 0.05, 0.02, 0.4, MC.drl, dead ? 0 : 2.4);
  }
}

/* ---------- 11. Пристань «Лазурь» у аэропорта ---------- */
const T_PIER = 11;
const MARINA = {};
function marinaSetup() {
  const y0 = AIR_Y0, x0 = BEACH_X1 + 1;
  Object.assign(MARINA, { x0, y0, walkY: y0 + 1, longX: x0 + 13, fingers: [y0 + 7, y0 + 14, y0 + 21], fingerX1: x0 + 7, endY: AIR_Y1 - 2 });
}
function marinaTile(tx, ty) {
  const m = MARINA;
  if (!m.x0) return null;
  if (ty === m.walkY && tx >= m.x0 && tx <= m.longX + 1) return T_PIER;
  if ((tx === m.longX || tx === m.longX + 1) && ty >= m.walkY && ty <= m.endY) return T_PIER;
  if (m.fingers.includes(ty) && tx >= m.x0 && tx <= m.fingerX1) return T_PIER;
  return null;
}
// Стоянки лодок у причалов (в клетках)
function marinaSpots() {
  const m = MARINA, f = m.fingers;
  return [
    { type: 'jetski', x: m.x0 + 2.5, y: f[0] - 0.6, angle: 0 },
    { type: 'speedboat', x: m.x0 + 5, y: f[0] + 1.5, angle: 0 },
    { type: 'rib', x: m.x0 + 3, y: f[1] - 1.1, angle: 0 },
    { type: 'fishing', x: m.x0 + 4, y: f[1] + 1.6, angle: 0 },
    { type: 'sailboat', x: m.x0 + 4.5, y: f[2] - 1.6, angle: 0 },
    { type: 'jetski', x: m.x0 + 2.5, y: f[2] + 1.0, angle: 0 },
    { type: 'speedboat', x: m.x0 + 4, y: f[2] + 3.4, angle: 0 },
    { type: 'yacht', x: m.longX - 2.5, y: m.endY - 4.6, angle: Math.PI / 2 },
    { type: 'liner', x: m.longX + 4.6, y: m.y0 + 15, angle: Math.PI / 2 }
  ].map(s => ({ type: s.type, angle: s.angle, x: s.x * TILE, y: s.y * TILE }));
}
// Сваи, фонари, тумбы и домик пристани (в статическую геометрию)
function marinaStatic(B) {
  const T = TILE * S, wood = col('#6b4a2e'), post = col('#4a3220'), rope = col('#d8c8a0');
  for (let ty = MARINA.y0; ty <= AIR_Y1; ty++) for (let tx = MARINA.x0; tx <= MARINA.longX + 1; tx++) {
    if (tileAt(tx, ty) !== T_PIER) continue;
    const x = tx * T, z = ty * T;
    for (const [dx, dz] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) {
      const ex = tileAt(tx + (dx > 0.5 ? 1 : -1), ty) === T_WATER || tileAt(tx, ty + (dz > 0.5 ? 1 : -1)) === T_WATER;
      if (ex) B.push(x + dx * T, -0.5, z + dz * T, 0.35, 1.4, 0.35, 0, post);
    }
    B.push(x + T / 2, -0.12, z + T / 2, T, 0.2, T, 0, wood);
    if ((tx + ty) % 3 === 0) {
      const side = tileAt(tx, ty + 1) === T_WATER ? 0.92 : tileAt(tx, ty - 1) === T_WATER ? 0.08 : 0.5;
      B.push(x + 0.5 * T, 0.25, z + side * T, 0.3, 0.5, 0.3, 0, col('#2b2b30'));          // швартовая тумба
      B.push(x + 0.5 * T, 0.52, z + side * T, 0.4, 0.06, 0.4, 0, rope);
    }
    if ((tx * 7 + ty) % 5 === 0) { B.push(x + 0.15 * T, 2, z + 0.15 * T, 0.12, 4, 0.12, 0, C.lampPole); B.push(x + 0.15 * T, 4.1, z + 0.15 * T, 0.4, 0.3, 0.4, 0, C.bulb, 1.8); }
  }
  // домик капитана пристани
  const hx = (MARINA.x0 + 9.5) * T, hz = (MARINA.walkY - 0.5) * T;
  B.push(hx, 1.6, hz, 6, 3.2, 3, 0, col('#f2efe8'));
  B.push(hx, 3.35, hz, 6.6, 0.3, 3.6, 0, col('#2a5a8a'));
  B.push(hx, 1.8, hz + 1.52, 4, 1.2, 0.05, 0, C.glass, 0, 4);
  B.push(hx, 4.2, hz, 5, 1.1, 0.3, 0, col('#22c5e0'), 1.6);
}
function marinaGround(g, TP, tx, ty, X, Y) {
  g.fillStyle = '#8a6440'; g.fillRect(X, Y, TP, TP);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 0; i < TP; i += 5) { if (MARINA.fingers.includes(ty) || ty === MARINA.walkY) g.fillRect(X + i, Y, 1, TP); else g.fillRect(X, Y + i, TP, 1); }
}

/* ---------- 12. Вертолётные площадки ---------- */
function helipadGround(g, TP, list) {
  const k = TP / TILE;
  for (const s of list) {
    const x = s.x * k, y = s.y * k, r = 1.25 * TP;
    g.fillStyle = '#3c3c42'; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffcc33'; g.lineWidth = 2; g.beginPath(); g.arc(x, y, r * 0.85, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#ffffff';
    g.fillRect(x - r * 0.35, y - r * 0.45, r * 0.14, r * 0.9); g.fillRect(x + r * 0.21, y - r * 0.45, r * 0.14, r * 0.9); g.fillRect(x - r * 0.35, y - r * 0.07, r * 0.7, r * 0.14);
  }
}

/* ======================== estate.js ======================== */
/* =====================================================================
   ОСОБНЯК КАЯ ВОРОНА на берегу океана (к востоку от пляжа)
   Двухэтажный дом: холл, галерея, гостиная с камином, кухня-столовая,
   спальня, ванная и зоопарк под стеклянной крышей. Снаружи — гараж с
   рольставнями (открываются сами), бассейн, фонтан, теннисный корт, вертолётная площадка.
   Все размеры — в метрах от северо-западного угла участка (x — на восток, z — на юг).
   ===================================================================== */
const ESTATE = {
  tx0: 165, ty0: 22, tw: 21, th: 16,
  house: { x0: 32, z0: 10, x1: 90, z1: 62 },
  garage: { x0: 8, z0: 8, x1: 28, z1: 26, d0: 9.6, d1: 26.4 },
  pool: { x0: 95, z0: 18, x1: 107, z1: 54 },
  shutter: 0, frontDoor: 0, inside: false, inGarage: false, wasInside: false,
  cmds: [], rects: [], grid: null, animals: [], ready: false
};
const ESTATE_TS = () => TILE * S;          // метров в клетке
function inEstate(tx, ty) {
  const E = ESTATE;
  return tx >= E.tx0 && tx < E.tx0 + E.tw && ty >= E.ty0 && ty < E.ty0 + E.th;
}
// метры участка → пиксели мира и обратно
const estPx = (x, z) => ({ x: (ESTATE.x0 + x) / S, y: (ESTATE.z0 + z) / S });
const estLocal = (px, py) => [px * S - ESTATE.x0, py * S - ESTATE.z0];

/* ---------- Сборка: команды рисования и препятствия ---------- */
// слой: 0 — всегда, 1 — второй этаж и крыша дома (прячется, когда ты внутри), 2 — крыша гаража
function eBox(x, y, z, sx, sy, sz, c, emis = 0, mode = 0, layer = 0, yaw = 0, pitch = 0, roll = 0) {
  ESTATE.cmds.push([null, x, y, z, sx, sy, sz, yaw, typeof c === 'string' ? col(c) : c, emis, mode, pitch, roll, layer]);
}
function eMesh(name, x, y, z, sx, sy, sz, c, emis = 0, mode = 0, layer = 0, yaw = 0, pitch = 0, roll = 0) {
  ESTATE.cmds.push([name, x, y, z, sx, sy, sz, yaw, typeof c === 'string' ? col(c) : c, emis, mode, pitch, roll, layer]);
}
function eSolid(x0, z0, x1, z1, kind = null) {
  const m = 0.2;      // запас: стена для столкновений чуть толще, чем нарисована
  ESTATE.rects.push({ x0: Math.min(x0, x1) - m, z0: Math.min(z0, z1) - m, x1: Math.max(x0, x1) + m, z1: Math.max(z0, z1) + m, kind });
}
// Стена вдоль x (на высоте z) с проёмами gaps=[[a,b],...]; lintel — перемычка над дверью
function wallX(x0, x1, z, h, c, gaps = [], lintel = true, t = 0.4, layer = 0) {
  let a = x0;
  const segs = [];
  for (const [g0, g1] of gaps.slice().sort((p, q) => p[0] - q[0])) { segs.push([a, g0]); a = g1; if (lintel && h > 3) eBox((g0 + g1) / 2, (2.8 + h) / 2, z, g1 - g0, h - 2.8, t, c, 0, 0, layer); }
  segs.push([a, x1]);
  for (const [p, q] of segs) if (q - p > 0.01) { eBox((p + q) / 2, h / 2, z, q - p + t, h, t, c, 0, 0, layer); eSolid(p - t / 2, z - t / 2, q + t / 2, z + t / 2); }
}
function wallZ(z0, z1, x, h, c, gaps = [], lintel = true, t = 0.4, layer = 0) {
  let a = z0;
  const segs = [];
  for (const [g0, g1] of gaps.slice().sort((p, q) => p[0] - q[0])) { segs.push([a, g0]); a = g1; if (lintel && h > 3) eBox(x, (2.8 + h) / 2, (g0 + g1) / 2, t, h - 2.8, g1 - g0, c, 0, 0, layer); }
  segs.push([a, z1]);
  for (const [p, q] of segs) if (q - p > 0.01) { eBox(x, h / 2, (p + q) / 2, t, h, q - p + t, c, 0, 0, layer); eSolid(x - t / 2, p - t / 2, x + t / 2, q + t / 2); }
}
// Ряд окон на фасаде (стекло снаружи стены)
function windowsX(x0, x1, z, out, y0, y1, layer, skip = []) {
  for (let x = x0 + 2.5; x < x1 - 1.5; x += 4) {
    if (skip.some(([a, b]) => x > a - 1.5 && x < b + 1.5)) continue;
    eBox(x, (y0 + y1) / 2, z + out * 0.23, 2.4, y1 - y0, 0.06, C.glass, 0, 4, layer);
    eBox(x, y0 - 0.06, z + out * 0.3, 2.6, 0.12, 0.2, '#d9d2c4', 0, 0, layer);
    eBox(x, (y0 + y1) / 2, z + out * 0.26, 0.06, y1 - y0, 0.05, '#ffffff', 0, 0, layer);
  }
}
function windowsZ(z0, z1, x, out, y0, y1, layer, skip = []) {
  for (let z = z0 + 2.5; z < z1 - 1.5; z += 4) {
    if (skip.some(([a, b]) => z > a - 1.5 && z < b + 1.5)) continue;
    eBox(x + out * 0.23, (y0 + y1) / 2, z, 0.06, y1 - y0, 2.4, C.glass, 0, 4, layer);
    eBox(x + out * 0.3, y0 - 0.06, z, 0.2, 0.12, 2.6, '#d9d2c4', 0, 0, layer);
    eBox(x + out * 0.26, (y0 + y1) / 2, z, 0.05, y1 - y0, 0.06, '#ffffff', 0, 0, layer);
  }
}
// Пальма из мешей (ствол-сегменты и листья)
function ePalm(x, z, h) {
  for (let i = 0; i < 6; i++) {
    const t = i / 6, lean = Math.sin(t * 1.4) * 0.6;
    eMesh('cylLo', x + lean, h * (t + 1 / 12), z, 0.32 - t * 0.08, h / 6 + 0.05, 0.32 - t * 0.08, i % 2 ? '#8b6b4a' : '#7a5c3e');
  }
  for (let k = 0; k < 7; k++) {
    const a = k / 7 * Math.PI * 2;
    eMesh('rboxSoft', x + 0.6 + Math.cos(a) * 1.4, h - 0.15, z + Math.sin(a) * 1.4, 3.0, 0.08, 0.6, k % 2 ? '#2e8b3a' : '#3a9a40', 0, 0, 0, a, 0, -0.35);
  }
  eMesh('sphere', x + 0.6, h, z, 0.6, 0.5, 0.6, '#5a3a1a');
  eSolid(x - 0.4, z - 0.4, x + 0.4, z + 0.4);
}
// Растение в кадке
function ePlant(x, z, s = 1) {
  eMesh('cyl', x, 0.3 * s, z, 0.55 * s, 0.6 * s, 0.55 * s, '#e8e2d6', 0, 3);
  eMesh('sphere', x, 1.0 * s, z, 0.9 * s, 1.0 * s, 0.9 * s, '#3c8a3a');
  eMesh('sphere', x + 0.2 * s, 1.4 * s, z - 0.1 * s, 0.6 * s, 0.7 * s, 0.6 * s, '#4aa246');
}

function estateBuild() {
  const E = ESTATE, H = E.house, Gr = E.garage, P = E.pool;
  E.x0 = E.tx0 * TILE * S; E.z0 = E.ty0 * TILE * S; E.H = E.th * TILE * S;
  E.cmds = []; E.rects = [];
  const WHITE = '#f4efe6', INNER = '#efe8dc', TRIM = '#d6cdbd';
  const wood = '#8a5a34', woodD = '#5a3a22', marble = '#ece9e4', steel = '#c7ccd2', leather = '#3a2a22';
  const H1 = 4.4, H2 = 9;

  /* ---- ограда участка и ворота ---- */
  wallX(0.3, 111.5, 0.4, 2.2, WHITE, [], false, 0.5);
  wallX(0.3, 111.5, E.H - 0.4, 2.2, WHITE, [], false, 0.5);
  wallZ(0.4, E.H - 0.4, 0.4, 2.2, WHITE, [[38, 50]], false, 0.5);
  for (const z of [37.4, 50.6]) {
    eBox(0.4, 1.8, z, 1.2, 3.6, 1.2, TRIM);
    eMesh('sphere', 0.4, 3.9, z, 0.7, 0.7, 0.7, '#ffe9a8', 1.2);
  }
  // морская сторона — стеклянное ограждение
  eBox(111.6, 0.55, E.H / 2, 0.08, 1.1, E.H - 1, C.glass, 0, 4);
  eBox(111.6, 1.12, E.H / 2, 0.14, 0.06, E.H - 1, steel, 0, 3);
  eSolid(111.3, 0, 112.2, E.H);
  // живая изгородь вдоль ограды
  for (let x = 3; x < 110; x += 4) { eMesh('rboxSoft', x, 0.8, 1.4, 3.9, 1.6, 1.2, '#2f6e2c'); eMesh('rboxSoft', x, 0.8, E.H - 1.4, 3.9, 1.6, 1.2, '#2f6e2c'); }

  /* ---- подъездная площадка, фонтан, фонари, пальмы ---- */
  eBox(16, 0.03, 38, 30, 0.06, 24, '#cfc6b4', 0, 0);                 // мощёная площадка
  eBox(16, 0.035, 44, 32, 0.06, 6, '#bfb5a0');                         // дорога от ворот
  eBox(16.2, 0.03, 58, 29.5, 0.06, 12, '#cfc6b4');                    // открытая стоянка
  for (let i = 0; i <= 6; i++) eBox(2.2 + i * 4.6, 0.065, 58.5, 0.12, 0.01, 6, '#ffffff');
  eMesh('cyl', 18, 0.35, 38, 6, 0.7, 6, '#e9e3d6', 0, 3);
  eMesh('cyl', 18, 0.66, 38, 5.4, 0.06, 5.4, '#2fa6c8', 0.2, 3);
  eMesh('cyl', 18, 1.3, 38, 0.8, 1.4, 0.8, '#e9e3d6', 0, 3);
  eMesh('cyl', 18, 2.0, 38, 2.2, 0.2, 2.2, '#e9e3d6', 0, 3);
  eMesh('sphere', 18, 2.5, 38, 0.6, 0.6, 0.6, '#ffd75a', 0, 3);
  eSolid(15, 35, 21, 41);
  for (const [x, z] of [[4, 30], [1.6, 51.5], [30, 51.5], [26, 46]]) {
    eMesh('cyl', x, 2, z, 0.14, 4, 0.14, '#2b2b30');
    eMesh('sphere', x, 4.1, z, 0.45, 0.45, 0.45, '#fff2c8', 1.6);
  }
  for (const [x, z] of [[3, 68], [12, 68], [6, 74], [16, 82], [30, 4], [86, 4], [92, 66], [104, 70], [96, 80]]) ePalm(x, z, rand(7, 9));

  /* ---- дом: первый этаж ---- */
  const door = [33, 37];
  // внешние стены
  wallX(H.x0, H.x1, H.z0, H1, WHITE, [], false);
  wallX(H.x0, H.x1, H.z1, H1, WHITE, [], false);
  wallZ(H.z0, H.z1, H.x0, H1, WHITE, [door], true);
  wallZ(H.z0, H.z1, H.x1, H1, WHITE, [[20, 24], [32, 36]], true);
  // входная группа: колонны, козырёк, ступени
  for (const z of [31, 39]) eMesh('cyl', H.x0 - 3, H1 / 2, z, 0.7, H1, 0.7, WHITE, 0, 3);
  eBox(H.x0 - 1.8, H1 + 0.2, 35, 4, 0.4, 11, WHITE, 0, 0);
  for (let i = 0; i < 3; i++) eBox(H.x0 - 1.0 - i * 0.6, 0.08 + i * 0.0, 35, 1.2 + i * 1.2, 0.16 - i * 0.04, 6 + i, '#e6e0d4');
  eBox(H.x0 - 0.2, H1 - 0.8, 35, 0.3, 0.5, 4.6, '#c9a64a', 0, 3);                 // золотая табличка над дверью
  // окна первого этажа
  windowsX(H.x0, H.x1, H.z0, -1, 1.0, 3.3, 0);
  windowsX(H.x0, H.x1, H.z1, 1, 1.0, 3.3, 0);
  windowsZ(H.z0, H.z1, H.x0, -1, 1.0, 3.3, 0, [door]);
  windowsZ(H.z0, H.z1, H.x1, 1, 1.0, 3.3, 0, [[20, 24], [32, 36]]);
  // второй этаж и крыша (прячутся, когда ты внутри)
  for (const [x0, z0, x1, z1] of [[H.x0, H.z0, H.x1, H.z0], [H.x0, H.z1, H.x1, H.z1]]) eBox((x0 + x1) / 2, (H1 + H2) / 2, z0, x1 - x0 + 0.4, H2 - H1, 0.4, WHITE, 0, 0, 1);
  for (const x of [H.x0, H.x1]) eBox(x, (H1 + H2) / 2, (H.z0 + H.z1) / 2, 0.4, H2 - H1, H.z1 - H.z0 + 0.4, WHITE, 0, 0, 1);
  eBox((H.x0 + H.x1) / 2, H1 + 0.1, (H.z0 + H.z1) / 2, H.x1 - H.x0 + 0.8, 0.3, H.z1 - H.z0 + 0.8, TRIM, 0, 0, 1);   // межэтажный пояс
  windowsX(H.x0, H.x1, H.z0, -1, H1 + 1.0, H2 - 1.0, 1);
  windowsX(H.x0, H.x1, H.z1, 1, H1 + 1.0, H2 - 1.0, 1);
  windowsZ(H.z0, H.z1, H.x0, -1, H1 + 1.0, H2 - 1.0, 1);
  windowsZ(H.z0, H.z1, H.x1, 1, H1 + 1.0, H2 - 1.0, 1);
  // балкон над входом
  eBox(H.x0 - 1.5, H1 + 0.6, 35, 3, 0.15, 10, WHITE, 0, 0, 1);
  eBox(H.x0 - 2.95, H1 + 1.2, 35, 0.06, 1.0, 10, C.glass, 0, 4, 1);
  // крыша: над комнатами — плоская с парапетом, над зоопарком — стеклянный купол-навес
  eBox((H.x0 + H.x1) / 2, H2 + 0.15, (H.z0 + 38) / 2, H.x1 - H.x0 + 0.6, 0.3, 38 - H.z0 + 0.6, '#d8d2c6', 0, 0, 1);
  eBox((H.x0 + 44) / 2, H2 + 0.15, (38 + H.z1) / 2, 44 - H.x0 + 0.6, 0.3, H.z1 - 38 + 0.6, '#d8d2c6', 0, 0, 1);
  eBox(67, H2 + 0.6, 50, 46, 0.08, 24, C.glass, 0, 4, 1);
  for (let x = 46; x <= 88; x += 6) eBox(x, H2 + 0.65, 50, 0.15, 0.15, 24, steel, 0, 3, 1);
  for (let z = 40; z <= 60; z += 5) eBox(67, H2 + 0.65, z, 46, 0.15, 0.15, steel, 0, 3, 1);
  for (const z of [H.z0, H.z1]) eBox((H.x0 + H.x1) / 2, H2 + 0.6, z, H.x1 - H.x0 + 0.4, 0.9, 0.3, WHITE, 0, 0, 1);
  for (const x of [H.x0, H.x1]) eBox(x, H2 + 0.6, (H.z0 + H.z1) / 2, 0.3, 0.9, H.z1 - H.z0 + 0.4, WHITE, 0, 0, 1);
  // на крыше: зона отдыха, джакузи и солнечные панели
  for (let i = 0; i < 4; i++) eBox(40 + i * 4.5, H2 + 0.7, 16, 3.8, 0.08, 2.2, '#1d2f5a', 0, 4, 1, 0, 0, -0.3);
  eMesh('cyl', 75, H2 + 0.6, 20, 3.4, 0.9, 3.4, WHITE, 0, 3, 1);
  eMesh('cyl', 75, H2 + 1.02, 20, 3.0, 0.05, 3.0, '#36c2e0', 0.3, 3, 1);

  /* ---- внутренние стены ---- */
  wallX(H.x0, 44, 28, H1, INNER, [[36, 39]]);                          // ванная | холл
  wallX(H.x0, 44, 40, H1, INNER, [[36, 39]]);                          // холл | спальня
  wallZ(H.z0, 28, 44, H1, INNER);                                      // ванная | гостиная
  wallZ(40, H.z1, 44, H1, INNER);                                      // спальня | зоопарк
  wallZ(28, 30, 44, H1, INNER); wallZ(38, 40, 44, H1, INNER);
  wallX(44, H.x1, 30, H1, INNER, [[50, 54], [72, 76]]);                // галерея | гостиная, кухня
  wallZ(H.z0, 30, 64, H1, INNER, [[18, 22]]);                          // гостиная | кухня
  // стеклянная стена между галереей и зоопарком
  eSolid(44, 37.9, 59, 38.1); eSolid(67, 37.9, 90, 38.1);
  for (const [a, b] of [[44, 59], [67, 90]]) { eBox((a + b) / 2, 0.1, 38, b - a, 0.2, 0.2, steel, 0, 3); eBox((a + b) / 2, H1 - 0.1, 38, b - a, 0.2, 0.2, steel, 0, 3); }
  for (let x = 46; x < 89; x += 2.5) if (x < 59 || x > 67) eBox(x, H1 / 2, 38, 2.3, H1 - 0.2, 0.12, C.glass, 0, 4);

  /* ---- полы ---- */
  eBox(38, 0.04, 19, 12, 0.06, 18, '#e8ecef', 0, 3);                   // ванная: светлый мрамор
  eBox(38, 0.04, 51, 12, 0.06, 22, '#9a6a44', 0, 3);                   // спальня: паркет
  eBox(38, 0.04, 34, 12, 0.06, 12, marble, 0, 3);                      // холл: мрамор
  eBox(67, 0.04, 34, 46, 0.06, 8, marble, 0, 3);                       // галерея
  eBox(54, 0.04, 20, 20, 0.06, 20, '#a8744a', 0, 3);                   // гостиная: дуб
  eBox(77, 0.04, 20, 26, 0.06, 20, '#d8d8d4', 0, 3);                   // кухня: плитка
  for (let x = 66; x < 90; x += 2) eBox(x, 0.075, 20, 0.03, 0.01, 20, '#bdbdb8');
  for (let x = 46; x < 90; x += 4) eBox(x, 0.075, 34, 0.04, 0.01, 8, '#cfcac2');

  /* ---- холл: люстра, лестница, статуи ---- */
  for (let i = 0; i < 10; i++) eBox(35 + i * 0.85, 0.22 + i * 0.44, 29.2, 0.85, 0.44, 2.0, marble, 0, 3);   // лестница на 2-й этаж
  eBox(39, 2.2, 30.25, 9, 4.4, 0.1, '#c9a64a', 0, 3);
  eMesh('sphere', 38, 3.5, 34, 1.2, 0.9, 1.2, '#fff6d8', 1.8);
  for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; eMesh('sphereLo', 38 + Math.cos(a) * 1.1, 3.2, 34 + Math.sin(a) * 1.1, 0.22, 0.3, 0.22, '#fff1c0', 2); }
  eMesh('cyl', 38, 3.95, 34, 0.05, 0.9, 0.05, '#c9a64a', 0, 3);
  for (const z of [31.2, 38.8]) { eMesh('cyl', 42.5, 0.5, z, 0.8, 1.0, 0.8, '#2b2b30', 0, 3); eMesh('sphere', 42.5, 1.6, z, 0.8, 1.3, 0.8, '#ece9e4', 0, 3); eSolid(42, z - 0.5, 43, z + 0.5); }
  eBox(34, 0.07, 34, 4, 0.02, 3, '#7a1c28');            // ковёр у входа

  /* ---- галерея: картины, скамьи, скульптуры ---- */
  const arts = ['#ff5fa2', '#22c5e0', '#ffcc33', '#9b59ff', '#2ecc71', '#ff7f50', '#3a7bd5', '#e84393'];
  for (let i = 0; i < 8; i++) {
    const x = 47 + i * 5.3;
    if ((x > 49 && x < 55) || (x > 71 && x < 77)) continue;
    eBox(x, 2.3, 30.3, 2.6, 1.8, 0.08, '#c9a64a', 0, 3);
    eBox(x, 2.3, 30.36, 2.3, 1.5, 0.06, arts[i], 0.15);
    eBox(x + 0.3, 2.1, 30.4, 1.0, 0.8, 0.04, arts[(i + 3) % 8], 0.15);
  }
  for (const x of [56, 70, 82]) { eMesh('rboxSoft', x, 0.45, 34, 2.4, 0.18, 0.6, leather); eMesh('rbox', x, 0.2, 34, 2.2, 0.4, 0.4, '#2b2b30', 0, 3); eSolid(x - 1.2, 33.6, x + 1.2, 34.4); }
  ePlant(46, 36.5); ePlant(88.5, 31.5); ePlant(88.5, 36.5);

  /* ---- ванная ---- */
  eMesh('rboxSoft', 38, 0.35, 14, 2.0, 0.7, 1.0, '#ffffff', 0, 3);   // ванна
  eMesh('rboxSoft', 38, 0.62, 14, 1.7, 0.06, 0.75, '#5fc4e0', 0.15, 3);
  eMesh('cyl', 39.1, 0.9, 14, 0.05, 0.6, 0.05, steel, 0, 3);
  eSolid(37, 13.5, 39, 14.5);
  eBox(33.6, 0.06, 25.6, 3, 0.08, 4, '#dfe6ea', 0, 3);               // душевая
  eBox(35.1, 1.2, 25.6, 0.05, 2.4, 4, C.glass, 0, 4);
  eMesh('cyl', 32.6, 2.3, 25.6, 0.4, 0.04, 0.4, steel, 0, 3);
  eSolid(32, 23.6, 35.2, 27.6);
  eMesh('rbox', 43.4, 0.45, 18, 0.6, 0.9, 4, '#5a3a22', 0, 3);      // тумба с двумя раковинами
  eMesh('rbox', 43.4, 0.92, 18, 0.65, 0.06, 4.1, marble, 0, 3);
  for (const z of [16.8, 19.2]) { eMesh('cyl', 43.3, 0.97, z, 0.45, 0.08, 0.45, '#ffffff', 0, 3); eMesh('cyl', 43.65, 1.15, z, 0.04, 0.3, 0.04, steel, 0, 3); }
  eBox(43.75, 2.0, 18, 0.05, 1.3, 3.6, C.glass, 0, 4);              // зеркало
  eBox(43.72, 2.75, 18, 0.06, 0.06, 3.6, '#fff6e0', 1.8);
  eSolid(43, 16, 44, 20);
  eMesh('rboxSoft', 32.8, 0.35, 20.5, 0.7, 0.4, 0.5, '#ffffff', 0, 3);   // унитаз
  eMesh('rboxSoft', 32.5, 0.75, 20.5, 0.25, 0.5, 0.5, '#ffffff', 0, 3);
  eSolid(32.2, 20, 33.3, 21);
  eBox(41, 1.3, 10.3, 1.2, 0.04, 0.05, steel, 0, 3);
  eBox(41, 1.0, 10.35, 0.9, 0.6, 0.05, '#7ac0d8');                   // полотенце
  ePlant(42.8, 26.6, 0.8);
  eBox(38, 0.08, 18, 2.4, 0.03, 1.4, '#cfe8f0');

  /* ---- спальня ---- */
  eMesh('rboxSoft', 38, 0.25, 58.6, 2.5, 0.5, 2.6, woodD);            // кровать
  eMesh('rboxSoft', 38, 0.6, 58.5, 2.3, 0.3, 2.4, '#fbfbf8');
  eMesh('rboxSoft', 38, 0.78, 58.1, 2.36, 0.12, 1.7, '#2b4a7a');
  eMesh('rboxSoft', 38, 0.78, 59.3, 2.36, 0.1, 0.35, '#e8e0d0');
  for (const x of [37.4, 38.6]) eMesh('rboxSoft', x, 0.9, 60.1, 0.9, 0.22, 0.45, '#ffffff');
  eMesh('rboxSoft', 38, 1.15, 61.5, 2.7, 1.6, 0.25, '#6a4a3a');       // изголовье
  eSolid(36.7, 57.2, 39.3, 61.8);
  for (const x of [35.8, 40.2]) {
    eMesh('rbox', x, 0.3, 61.2, 0.7, 0.6, 0.5, woodD, 0, 3);
    eMesh('cyl', x, 0.75, 61.2, 0.2, 0.3, 0.2, '#c9a64a', 0, 3);
    eMesh('cone', x, 1.05, 61.2, 0.45, 0.35, 0.45, '#fff1d0', 0.9);
  }
  eMesh('rbox', 43.2, 1.25, 46, 1.0, 2.5, 4, wood, 0, 3);             // шкаф
  eBox(42.68, 1.25, 46, 0.02, 2.4, 0.03, '#2a1a10');
  for (const z of [45.8, 46.2]) eBox(42.65, 1.3, z, 0.04, 0.3, 0.04, '#c9a64a', 0, 3);
  eSolid(42.6, 44, 44, 48);
  eMesh('rbox', 32.7, 0.45, 47, 0.6, 0.9, 2.4, wood, 0, 3);           // комод и зеркало
  eBox(32.45, 1.8, 47, 0.05, 1.4, 1.2, C.glass, 0, 4);
  eSolid(32, 45.8, 33.1, 48.2);
  eBox(43.75, 1.9, 54, 0.06, 1.1, 1.9, '#111318', 0, 3);             // телевизор
  eBox(38, 0.06, 55, 4.5, 0.03, 3.2, '#c8b6a0');
  eMesh('rboxSoft', 34, 0.4, 42.6, 1.0, 0.8, 1.0, '#a85a5a');          // кресло
  eSolid(33.5, 42.1, 34.5, 43.1);
  ePlant(42.8, 41.4); ePlant(33, 52);

  /* ---- гостиная ---- */
  eBox(54, 1.0, 10.6, 3.6, 2.0, 0.6, '#b9ab94', 0, 0);              // камин
  eBox(54, 0.65, 10.85, 1.8, 1.0, 0.3, '#151214');
  eBox(54, 2.05, 10.7, 4.0, 0.15, 0.8, '#d9d2c4', 0, 3);
  eSolid(52, 10, 56, 11);
  eBox(54, 3.2, 10.28, 3.6, 1.6, 0.08, '#0f1116', 0, 3);            // большой телевизор
  // угловой диван
  eMesh('rbox', 54, 0.25, 21.5, 8, 0.5, 1.2, '#e8e2d6');
  eMesh('rbox', 54, 0.7, 22.1, 8, 0.8, 0.3, '#e8e2d6');
  eMesh('rbox', 49.5, 0.25, 19.5, 1.2, 0.5, 5, '#e8e2d6');
  eMesh('rbox', 48.9, 0.7, 19.5, 0.3, 0.8, 5, '#e8e2d6');
  for (const x of [51, 53.5, 56, 58]) eMesh('rboxSoft', x, 0.72, 21.8, 0.5, 0.45, 0.2, ['#ff5fa2', '#22c5e0', '#ffcc33', '#9b59ff'][Math.floor(x) % 4]);
  eSolid(49, 20.9, 58, 22.3); eSolid(48.7, 17, 50.1, 22.3);
  eMesh('rboxSoft', 54, 0.4, 17, 3, 0.06, 1.6, C.glass, 0, 4);       // стеклянный журнальный столик
  for (const [dx, dz] of [[-1.3, -0.6], [1.3, -0.6], [-1.3, 0.6], [1.3, 0.6]]) eMesh('cyl', 54 + dx, 0.2, 17 + dz, 0.06, 0.4, 0.06, steel, 0, 3);
  eMesh('cyl', 54, 0.48, 17, 0.5, 0.1, 0.5, '#e8b04a', 0, 3);
  eSolid(52.5, 16.2, 55.5, 17.8);
  eBox(54, 0.06, 18, 9, 0.03, 6, '#3a3550');            // ковёр
  for (const [x, z, a] of [[47.5, 13.5, 0.6], [60.5, 13.5, 2.5]]) { eMesh('rboxSoft', x, 0.4, z, 1.1, 0.8, 1.1, leather, 0, 0, 0, a); eSolid(x - 0.6, z - 0.6, x + 0.6, z + 0.6); }
  eMesh('rbox', 44.5, 1.2, 15, 0.5, 2.4, 6, woodD, 0, 3);            // книжный шкаф
  for (let r = 0; r < 4; r++) for (let i = 0; i < 12; i++) eBox(44.75, 0.45 + r * 0.55, 12.3 + i * 0.45, 0.25, 0.4 + ((i * 7 + r) % 3) * 0.04, 0.12, arts[(i + r) % 8]);
  eSolid(44, 12, 45, 18);
  // рояль
  eMesh('rboxSoft', 60, 0.95, 26.5, 2.0, 0.35, 1.5, '#0d0d0f', 0, 3);
  eMesh('rboxSoft', 60.4, 1.35, 26.2, 1.4, 0.05, 1.3, '#0d0d0f', 0, 3, 0, 0, 0, 0.5);
  eBox(59.05, 0.96, 26.5, 0.2, 0.04, 1.4, '#f4f4f0');
  for (const [dx, dz] of [[-0.8, -0.6], [0.8, -0.6], [0.6, 0.6]]) eMesh('cyl', 60 + dx, 0.4, 26.5 + dz, 0.1, 0.8, 0.1, '#0d0d0f', 0, 3);
  eSolid(59, 25.7, 61, 27.3);
  eMesh('cyl', 62.5, 0.9, 11.5, 0.05, 1.8, 0.05, '#2b2b30', 0, 3);   // торшер
  eMesh('cone', 62.5, 1.9, 11.5, 0.6, 0.45, 0.6, '#fff1d0', 0.9);
  ePlant(45.5, 28.5); ePlant(62.8, 28.5);

  /* ---- кухня и столовая ---- */
  eMesh('rbox', 76, 0.45, 10.7, 20, 0.9, 0.7, '#f4f4f2', 0, 3);      // нижние шкафы
  eMesh('rbox', 76, 0.92, 10.7, 20.1, 0.05, 0.75, '#2b2b30', 0, 3);  // столешница
  eBox(76, 1.45, 10.25, 20, 1.0, 0.04, '#d9e4ea', 0, 3);            // фартук
  eMesh('rbox', 76, 2.3, 10.5, 20, 0.8, 0.45, '#f4f4f2', 0, 3);      // верхние шкафы
  for (let x = 67; x < 86; x += 1.25) eBox(x, 0.6, 11.07, 0.02, 0.7, 0.02, '#c0c0c0');
  eSolid(66, 10, 86, 11.1);
  eMesh('rbox', 87.6, 1.05, 11, 1.4, 2.1, 0.9, steel, 0, 3);          // холодильник
  eBox(87.6, 1.05, 11.47, 0.02, 2.0, 0.02, '#555');
  for (const x of [87.45, 87.75]) eBox(x, 1.2, 11.5, 0.04, 0.6, 0.04, '#e0e0e0', 0, 3);
  eSolid(86.9, 10.5, 88.3, 11.5);
  for (const [dx, dz] of [[-0.25, -0.15], [0.25, -0.15], [-0.25, 0.15], [0.25, 0.15]]) eMesh('cyl', 74 + dx, 0.96, 10.8 + dz, 0.22, 0.02, 0.22, '#111', 0, 3);   // варочная панель
  eMesh('rbox', 74, 2.0, 10.6, 1.2, 0.5, 0.6, steel, 0, 3);           // вытяжка
  eMesh('rbox', 80, 0.93, 10.8, 0.8, 0.06, 0.5, '#9aa0a6', 0, 3);     // мойка
  eMesh('cyl', 80, 1.15, 10.5, 0.04, 0.45, 0.04, steel, 0, 3);
  eMesh('rboxSoft', 70, 1.08, 10.75, 0.35, 0.35, 0.3, '#2b2b30', 0, 3);   // кофемашина
  // остров со стульями
  eMesh('rbox', 76, 0.45, 18, 8, 0.9, 1.6, '#3a3a40', 0, 3);
  eMesh('rbox', 76, 0.93, 18, 8.3, 0.07, 1.9, '#f2efe8', 0, 3);
  eMesh('cyl', 74, 1.05, 18, 0.6, 0.15, 0.6, '#e8e2d6', 0, 3);
  for (const k of [0, 1, 2]) eMesh('sphere', 73.85 + k * 0.15, 1.17, 18 + (k - 1) * 0.12, 0.14, 0.14, 0.14, ['#ff4a3a', '#ffcc33', '#4ac24a'][k]);
  eSolid(71.9, 17.1, 80.1, 18.9);
  for (let i = 0; i < 4; i++) {
    const x = 73 + i * 2;
    eMesh('cyl', x, 0.75, 19.6, 0.5, 0.08, 0.5, leather);
    eMesh('cyl', x, 0.37, 19.6, 0.07, 0.75, 0.07, steel, 0, 3);
    eMesh('cyl', x, 0.03, 19.6, 0.4, 0.04, 0.4, steel, 0, 3);
  }
  for (let i = 0; i < 3; i++) { eMesh('cyl', 73.5 + i * 2.5, 3.4, 18, 0.02, 1.8, 0.02, '#222'); eMesh('sphere', 73.5 + i * 2.5, 2.45, 18, 0.45, 0.4, 0.45, '#fff1c0', 1.5); }
  // обеденный стол
  eMesh('rbox', 84, 0.76, 25, 3.2, 0.08, 1.3, wood, 0, 3);
  for (const [dx, dz] of [[-1.4, -0.5], [1.4, -0.5], [-1.4, 0.5], [1.4, 0.5]]) eMesh('rbox', 84 + dx, 0.37, 25 + dz, 0.08, 0.74, 0.08, woodD);
  for (const dx of [-1, 0, 1]) for (const s of [-1, 1]) {
    eMesh('rboxSoft', 84 + dx, 0.46, 25 + s * 1.0, 0.5, 0.08, 0.5, '#e8e2d6');
    eMesh('rboxSoft', 84 + dx, 0.85, 25 + s * 1.24, 0.5, 0.7, 0.07, '#e8e2d6');
  }
  eMesh('cyl', 84, 0.9, 25, 0.12, 0.22, 0.12, '#ffffff', 0, 3);
  eMesh('sphere', 84, 1.08, 25, 0.35, 0.3, 0.35, '#ff5fa2');
  eSolid(82.4, 24.3, 85.6, 25.7);
  eMesh('sphere', 84, 2.6, 25, 1.4, 0.5, 0.7, '#fff1c0', 1.4);
  ePlant(88.6, 28.6); ePlant(66, 28.6);

  /* ---- зоопарк под стеклянной крышей ---- */
  eBox(67, 0.04, 40, 46, 0.06, 4, '#cdbf9e');                        // дорожка для посетителей
  eBox(52, 0.05, 52, 16, 0.06, 20, '#d8bf86');                       // песок для слона
  eBox(68, 0.05, 52, 16, 0.06, 20, '#7fae4a');                       // саванна
  eBox(83, 0.05, 47, 14, 0.06, 10, '#9a8a54');                       // львы
  eBox(83, 0.05, 57, 14, 0.06, 10, '#6aa04a');                       // фламинго
  // ограждение: стекло на каменном цоколе
  eBox(67, 0.3, 42, 46, 0.6, 0.4, '#b9a98a');
  eBox(67, 1.1, 42, 46, 1.0, 0.06, C.glass, 0, 4);
  eSolid(44, 41.8, 90, 42.2);
  for (const x of [60, 76]) { eBox(x, 1.0, 52, 0.6, 2.0, 20, '#b9a98a'); eSolid(x - 0.3, 42, x + 0.3, 62); }
  eBox(83, 1.0, 52, 14, 2.0, 0.6, '#b9a98a'); eSolid(76, 51.7, 90, 52.3);
  // пруды, камни, деревья
  eMesh('cyl', 55, 0.08, 57, 6, 0.12, 4, '#3aa6c8', 0.15, 3);
  eMesh('cyl', 84, 0.08, 57.5, 9, 0.12, 6, '#3aa6c8', 0.15, 3);
  for (const [x, z, s] of [[47, 45, 2.2], [58, 46, 1.6], [79, 44, 2.4], [88, 49, 1.8], [62, 60, 1.4], [74, 45, 1.5]]) eMesh('sphere', x, s * 0.3, z, s * 1.4, s * 0.8, s, '#8a8070');
  eMesh('rboxSoft', 81, 1.0, 46, 4, 2.0, 2.6, '#9a8a70');            // скала для львов
  for (const [x, z] of [[64, 48], [72, 57], [49, 59]]) {          // акации
    eMesh('cyl', x, 3.0, z, 0.4, 6, 0.4, '#6b4a2a');
    eMesh('rboxSoft', x, 6.2, z, 5.5, 0.9, 4.5, '#4a8a32');
    eMesh('rboxSoft', x + 0.8, 6.7, z - 0.4, 3.5, 0.6, 3.0, '#5a9a3a');
  }
  for (let x = 47; x < 89; x += 7) { eMesh('cyl', x, 4.2, 40, 0.1, 8.4, 0.1, '#2b2b30', 0, 3); eMesh('sphere', x, 8.3, 40, 0.5, 0.4, 0.5, '#fff6d8', 1.2); }

  /* ---- гараж ---- */
  wallX(Gr.x0, Gr.x1, Gr.z0, 4.2, WHITE, [], false);
  wallZ(Gr.z0, Gr.z1, Gr.x0, 4.2, WHITE, [], false);
  wallZ(Gr.z0, Gr.z1, Gr.x1, 4.2, WHITE, [], false);
  wallX(Gr.x0, Gr.x1, Gr.z1, 4.2, WHITE, [[Gr.d0, Gr.d1]], false);
  eBox((Gr.d0 + Gr.d1) / 2, 3.9, Gr.z1, Gr.d1 - Gr.d0 + 0.4, 0.6, 0.45, WHITE);
  eMesh('cyl', (Gr.d0 + Gr.d1) / 2, 3.85, Gr.z1 + 0.35, 0.55, Gr.d1 - Gr.d0, 0.55, '#9aa0a6', 0, 3, 0, 0, Math.PI / 2);   // короб рольставни
  eSolid(Gr.d0, Gr.z1 - 0.3, Gr.d1, Gr.z1 + 0.3, 'shutter');
  eBox((Gr.x0 + Gr.x1) / 2, 0.04, (Gr.z0 + Gr.z1) / 2, Gr.x1 - Gr.x0, 0.06, Gr.z1 - Gr.z0, '#26282c', 0, 3);   // полированный пол
  for (const [x, z, sx, sz] of [[(Gr.x0 + Gr.x1) / 2, Gr.z0 + 0.25, Gr.x1 - Gr.x0 - 0.6, 0.05], [Gr.x0 + 0.25, (Gr.z0 + Gr.z1) / 2, 0.05, Gr.z1 - Gr.z0 - 0.6], [Gr.x1 - 0.25, (Gr.z0 + Gr.z1) / 2, 0.05, Gr.z1 - Gr.z0 - 0.6]]) {
    eBox(x, 1.6, z, sx, 2.6, sz, '#3a3d44', 0, 3);                  // тёмные стеновые панели
    eBox(x, 2.95, z, sx, 0.06, sz, '#22f0ff', 1.8);                 // LED-подсветка
    eBox(x, 0.25, z, sx, 0.05, sz, '#ff3fa4', 1.4);
  }
  for (let x = 11.2; x < 26; x += 3.4) eBox(x - 1.7, 0.075, 17, 0.08, 0.01, 14, '#f2c21a');
  eBox((Gr.x0 + Gr.x1) / 2, 4.35, (Gr.z0 + Gr.z1) / 2, Gr.x1 - Gr.x0 + 0.6, 0.3, Gr.z1 - Gr.z0 + 0.6, '#d8d2c6', 0, 0, 2);
  for (let x = 11; x < 27; x += 4) eBox(x, 3.9, 17, 0.25, 0.05, 10, '#f4fbff', 2.2);
  eMesh('rbox', 18, 0.5, 8.6, 6, 1.0, 0.8, '#b03a2e', 0, 3);          // верстак с инструментами
  eBox(18, 1.9, 8.25, 6, 1.6, 0.05, '#4a4d52');
  for (let i = 0; i < 10; i++) eBox(15.4 + i * 0.55, 1.9 + (i % 3) * 0.3, 8.3, 0.08, 0.35, 0.05, '#c7ccd2', 0, 3);
  eSolid(15, 8, 21, 9.1);
  for (let i = 0; i < 4; i++) eMesh('tire', 8.8, 0.36 + i * 0.25, 12, 0.72, 0.72, 0.25, '#151517', 0, 0, 0, Math.PI / 2, 0, Math.PI / 2);
  eSolid(8.2, 11.4, 9.4, 12.6);
  eBox((Gr.d0 + Gr.d1) / 2, 4.15, Gr.z1 + 0.25, 10, 0.25, 0.1, '#ff3fa4', 1.6);   // неоновая полоса над воротами

  /* ---- терраса у бассейна ---- */
  eBox(101, 0.06, 36, 20, 0.08, 52, '#b08458', 0, 0);                // деревянный настил
  eMesh('rbox', (P.x0 + P.x1) / 2, 0.11, (P.z0 + P.z1) / 2, P.x1 - P.x0 + 1.2, 0.12, P.z1 - P.z0 + 1.2, '#f2efe8', 0, 3);
  eMesh('rbox', (P.x0 + P.x1) / 2, 0.125, (P.z0 + P.z1) / 2, P.x1 - P.x0, 0.12, P.z1 - P.z0, '#21b8d6', 0.25, 3);
  for (let z = P.z0 + 2; z < P.z1; z += 3) eBox((P.x0 + P.x1) / 2, 0.19, z, P.x1 - P.x0 - 0.5, 0.005, 0.06, '#5fe0f4', 0.4);
  for (const x of [P.x0 + 0.4, P.x1 - 0.4]) { eMesh('torus', x, 0.7, P.z0 + 0.2, 0.5, 0.5, 0.5, '#d9dde2', 0, 3, 0, Math.PI / 2); }
  // шезлонги и зонтики
  for (let i = 0; i < 6; i++) {
    const z = 20 + i * 5.5;
    eMesh('rboxSoft', 93.2, 0.35, z, 1.9, 0.12, 0.7, '#ffffff', 0, 3, 0, 0, 0.02);
    eMesh('rboxSoft', 92.4, 0.6, z, 0.7, 0.1, 0.7, '#ffffff', 0, 3, 0, 0.55);
    eMesh('rboxSoft', 93.6, 0.48, z, 0.9, 0.05, 0.6, ['#ff5fa2', '#22c5e0', '#ffcc33'][i % 3]);
    eSolid(92.2, z - 0.4, 94.2, z + 0.4);
    if (i % 2 === 0) {
      eMesh('cyl', 93.2, 1.3, z + 2.7, 0.06, 2.6, 0.06, '#e8e2d6');
      eMesh('cone', 93.2, 2.6, z + 2.7, 2.8, 0.6, 2.8, ['#ff5fa2', '#22c5e0', '#ffcc33'][i % 3]);
    }
  }
  eMesh('cyl', 101, 0.4, 58, 4, 0.8, 4, '#f2efe8', 0, 3);            // джакузи
  eMesh('cyl', 101, 0.82, 58, 3.5, 0.05, 3.5, '#5fe0f4', 0.4, 3);
  eSolid(99, 56, 103, 60);
  eMesh('rbox', 101, 0.55, 13.5, 6, 1.1, 1.0, '#5a3a22', 0, 3);       // бар у бассейна
  eMesh('rbox', 101, 1.13, 13.5, 6.2, 0.07, 1.2, '#f2efe8', 0, 3);
  for (let i = 0; i < 5; i++) eMesh('cyl', 99 + i, 1.3, 13.4, 0.12, 0.3, 0.12, ['#7a1c28', '#2e8b3a', '#c9a64a', '#22c5e0', '#ff5fa2'][i], 0, 4);
  eSolid(98, 13, 104, 14);
  // теннисный корт и вертолётная площадка — разметка на земле, сетка и огни
  eBox(32, 0.5, 74, 0.04, 0.9, 12.6, '#f2f2f2', 0, 0);                  // сетка
  eBox(32, 0.97, 74, 0.08, 0.07, 12.8, '#ffffff', 0, 3);
  for (const z of [67.6, 80.4]) eMesh('cyl', 32, 0.55, z, 0.1, 1.1, 0.1, '#2b2b30', 0, 3);
  for (const [x, z] of [[20.3, 74], [43.7, 74]]) { eBox(x, 1.5, z, 0.05, 3, 16, '#1d3a2a', 0, 0); }   // ограждение корта
  for (const [x, z] of [[66, 70], [74, 70], [66, 78], [74, 78]]) eMesh('sphere', x, 0.1, z, 0.3, 0.2, 0.3, '#33ff66', 2);
  E.ready = true;

  // сетка для быстрой проверки столкновений (клетки 4 м)
  E.grid = new Map();
  E.rects.forEach((r, i) => {
    for (let gz = Math.floor(r.z0 / 4); gz <= Math.floor(r.z1 / 4); gz++)
      for (let gx = Math.floor(r.x0 / 4); gx <= Math.floor(r.x1 / 4); gx++) {
        const k = gz * 64 + gx;
        if (!E.grid.has(k)) E.grid.set(k, []);
        E.grid.get(k).push(i);
      }
  });

  // животные зоопарка: где живут (вольер) и как двигаются
  E.animals = [];
  const add = (type, x0, z0, x1, z1, n, speed) => { for (let i = 0; i < n; i++) E.animals.push({ type, box: [x0, z0, x1, z1], x: rand(x0 + 2, x1 - 2), z: rand(z0 + 2, z1 - 2), a: rand(0, 6.28), tx: 0, tz: 0, t: 0, anim: rand(0, 6), speed, moving: false, seed: Math.random() * 10 }); };
  add('elephant', 45, 43.5, 59.5, 61, 2, 0.9);
  add('giraffe', 61, 43.5, 75.5, 61, 2, 1.1);
  add('zebra', 61, 43.5, 75.5, 61, 3, 1.5);
  add('lion', 77, 43, 89.5, 51.5, 2, 1.2);
  add('flamingo', 77, 53, 89.5, 61.5, 6, 0.4);
  E.animals.forEach((a, i) => { if (a.type === 'elephant' && i === 1) a.small = true; });
}

/* ---------- Препятствия ---------- */
function estateSolid(px, py) {
  const E = ESTATE;
  if (!E.ready) return false;
  const [x, z] = estLocal(px, py);
  if (x < -1 || z < -1 || x > 113 || z > 86) return false;
  const list = E.grid.get(Math.floor(z / 4) * 64 + Math.floor(x / 4));
  if (!list) return false;
  for (const i of list) {
    const r = E.rects[i];
    if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) {
      if (r.kind === 'shutter' && E.shutter > 0.85) continue;
      return true;
    }
  }
  return false;
}
// Бассейн: человек плавает, машина не заедет
function estatePool(px, py) {
  const [x, z] = estLocal(px, py), P = ESTATE.pool;
  return x > P.x0 && x < P.x1 && z > P.z0 && z < P.z1;
}
function estateInHouse(px, py) {
  const [x, z] = estLocal(px, py), H = ESTATE.house;
  return x > H.x0 - 0.3 && x < H.x1 + 0.3 && z > H.z0 - 0.3 && z < H.z1 + 0.3;
}
function estateInGarage(px, py) {
  const [x, z] = estLocal(px, py), G = ESTATE.garage;
  return x > G.x0 && x < G.x1 && z > G.z0 && z < G.z1;
}

/* ---------- Каждый кадр: рольставни, животные ---------- */
function estateUpdate(dt) {
  const E = ESTATE;
  if (!E.ready) return;
  const who = player.inCar || player;
  const [x, z] = estLocal(who.x, who.y);
  // рольставни гаража: подъехал (или подошёл) — поднимаются, отъехал — опускаются
  const G = E.garage, gx = (G.d0 + G.d1) / 2;
  let want = Math.abs(x - gx) < 13 && z > G.z0 && z < G.z1 + 13;
  if (!want && E.shutter > 0) for (const c of cars) {
    const [cx, cz] = estLocal(c.x, c.y);
    if (Math.abs(cx - gx) < 9 && Math.abs(cz - G.z1) < 3) { want = true; break; }
  }
  const before = E.shutter;
  E.shutter = clamp(E.shutter + (want ? 0.45 : -0.35) * dt, 0, 1);
  if ((before === 0 && E.shutter > 0) || (before === 1 && E.shutter < 1)) {
    Sound.noise(1.6, 260, 0.15); Sound.tone(90, 1.4, 'sawtooth', 0.04, 80);
    if (want) showMessage('Гараж открывается…', 1.5, '#ffcc66');
  }
  E.shutterMoving = E.shutter !== before;
  // входные стеклянные двери открываются сами
  const nearDoor = !player.inCar && Math.abs(x - E.house.x0) < 4 && Math.abs(z - 35) < 4;
  E.frontDoor = clamp(E.frontDoor + (nearDoor ? 2.5 : -1.5) * dt, 0, 1);
  // внутри дома / гаража — прячем крышу
  E.inside = estateInHouse(who.x, who.y);
  E.inGarage = estateInGarage(who.x, who.y);
  if (E.inside && !E.wasInside && !player.inCar) showMessage('Добро пожаловать домой, Кай!', 2.5, '#ffcc66');
  E.wasInside = E.inside;
  if (E.sleep) updateSleep(dt);
  if (E.tennis) updateTennis(dt);
  // звери гуляют по вольерам
  for (const a of E.animals) {
    a.t -= dt;
    if (a.t <= 0) {
      const [x0, z0, x1, z1] = a.box;
      if (Math.random() < 0.45) { a.moving = false; a.t = rand(2, 6); }
      else { a.tx = rand(x0 + 1.5, x1 - 1.5); a.tz = rand(z0 + 1.5, z1 - 1.5); a.moving = true; a.t = 12; }
    }
    if (a.moving) {
      const dx = a.tx - a.x, dz = a.tz - a.z, d = Math.hypot(dx, dz);
      if (d < 0.4) { a.moving = false; a.t = rand(2, 6); }
      else {
        const want = Math.atan2(dz, dx);
        a.a += angDiff(a.a, want) * Math.min(1, 2 * dt);
        const v = a.speed * (a.small ? 0.8 : 1) * Math.max(0, Math.cos(angDiff(a.a, want)));
        a.x += Math.cos(a.a) * v * dt; a.z += Math.sin(a.a) * v * dt;
        a.anim += dt * (2.2 + a.speed * 1.5);
      }
    }
  }
}

/* ---------- Отрисовка (каждый кадр, когда участок рядом) ---------- */
function estateDraw(env) {
  const E = ESTATE;
  if (!E.ready) return;
  const cxw = E.x0 + 56, czw = E.z0 + 42;
  if (Math.abs(cam.eye[0] - cxw) > 330 || Math.abs(cam.eye[2] - czw) > 330) return;
  const D = R.dynBoxes, X0 = E.x0, Z0 = E.z0;
  for (const c of E.cmds) {
    if (c[13] === 1 && E.inside) continue;
    if (c[13] === 2 && E.inGarage) continue;
    if (c[0]) R.meshes[c[0]].push(X0 + c[1], c[2], Z0 + c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11], c[12]);
    else D.push(X0 + c[1], c[2], Z0 + c[3], c[4], c[5], c[6], c[7], c[8], c[9], c[10], c[11], c[12]);
  }
  // рольставни из ламелей: поднимаются и сворачиваются в короб
  const G = E.garage, w = G.d1 - G.d0, hVis = 3.6 * (1 - E.shutter);
  if (hVis > 0.05) {
    D.push(X0 + (G.d0 + G.d1) / 2, 3.6 - hVis / 2, Z0 + G.z1 + 0.05, w, hVis, 0.12, 0, col('#c9ced4'), 0, 3);
    for (let y = 3.6 - 0.18; y > 3.6 - hVis; y -= 0.18) D.push(X0 + (G.d0 + G.d1) / 2, y, Z0 + G.z1 + 0.12, w, 0.025, 0.02, 0, col('#8a9096'));
  }
  if (E.shutterMoving && Math.floor(time * 4) % 2) R.sprites.push(X0 + G.d1 + 0.6, 3.6, Z0 + G.z1 + 0.5, 1.4, 1, 0.6, 0.1, 0.9, 0, 3);
  // входные двери — две стеклянные створки разъезжаются
  const o = E.frontDoor * 1.9;
  for (const s of [-1, 1]) D.push(X0 + E.house.x0, 1.5, Z0 + 35 + s * (1 + o), 0.1, 3.0, 2.0, 0, C.glass, 0, 4);
  // огонь в камине и экран телевизора
  for (let i = 0; i < 3; i++) R.sprites.push(X0 + 54 + rand(-0.5, 0.5), 0.5 + Math.random() * 0.4, Z0 + 10.95, 0.5 + Math.random() * 0.3, 1, 0.5 + Math.random() * 0.3, 0.1, 0.8, 0, 3);
  const tvc = [[0.2, 0.5, 1], [1, 0.3, 0.6], [0.3, 0.9, 0.5], [1, 0.8, 0.2]][((Math.floor(time / 3) % 4) + 4) % 4] || [0.2, 0.5, 1];
  D.push(X0 + 54, 3.2, Z0 + 10.35, 3.4, 1.45, 0.02, 0, tvc, 1.4);
  D.push(X0 + 43.71, 1.9, Z0 + 54, 0.02, 1.0, 1.8, 0, tvc, 1.2);
  // блики на воде бассейна
  const P = E.pool;
  for (let i = 0; i < 6; i++) {
    const t = time * 0.4 + i * 1.7;
    R.sprites.push(X0 + P.x0 + 2 + ((i * 3.7 + Math.sin(t)) % (P.x1 - P.x0 - 4)), 0.2, Z0 + P.z0 + 3 + ((i * 6.1 + t * 1.3) % (P.z1 - P.z0 - 6)), 1.6, 0.7, 1, 1, 0.25, 1, 3);
  }
  // струи фонтана
  for (let i = 0; i < 4; i++) R.sprites.push(X0 + 18 + rand(-0.3, 0.3), 2.6 + Math.random() * 0.9, Z0 + 38 + rand(-0.3, 0.3), 0.35, 0.7, 0.9, 1, 0.6, 0, 0);
  // звери
  for (const a of E.animals) drawAnimal(a, X0, Z0);
  if (E.sleep) drawSleeper(X0, Z0);
  if (E.tennis) drawTennis(X0, Z0);
}

/* ---------- Звери ---------- */
function drawAnimal(a, X0, Z0) {
  const f = makeFrame(X0 + a.x, 0, Z0 + a.z, a.a, 0, 0);
  const ph = a.anim, mv = a.moving, sw = mv ? 0.3 : 0, idle = time + a.seed;
  const legs = (lx, lz, top, len, w, cl, hoof) => {
    for (const [x, z, p] of [[lx, lz, 0], [lx, -lz, Math.PI], [-lx, lz, Math.PI], [-lx, -lz, 0]]) {
      const th = Math.sin(ph + p) * sw;
      const kx = x + Math.sin(th) * len * 0.5, ky = top - Math.cos(th) * len * 0.5;
      const fx = kx + Math.sin(th * 0.4) * len * 0.5, fy = Math.max(0.05, top - len);
      limb(f, x, top, z, kx, ky, z, w, cl);
      limb(f, kx, ky, z, fx, fy, z, w * 0.85, cl);
      fmesh('cylLo', f, fx, 0.06, z, w, 0.12, w, hoof);
    }
  };
  if (a.type === 'elephant') {
    const k = a.small ? 0.6 : 1, g = col('#8d8b88'), gD = col('#77746f');
    const F = makeFrame(X0 + a.x, 0, Z0 + a.z, a.a, 0, 0);
    const L = (x, y, z, sx, sy, sz, cl, name = 'sphere', dp = 0, dr = 0, dy = 0) => fmesh(name, F, x * k, y * k, z * k, sx * k, sy * k, sz * k, cl, 0, 0, dp, dr, dy);
    for (const [x, z, p] of [[1.0, 0.55, 0], [1.0, -0.55, Math.PI], [-1.0, 0.55, Math.PI], [-1.0, -0.55, 0]]) {
      const th = Math.sin(ph + p) * sw * 0.6;
      limb(F, x * k, 1.9 * k, z * k, (x + Math.sin(th) * 1.7) * k, 0.1 * k, z * k, 0.65 * k, g);
      fmesh('cylLo', F, (x + Math.sin(th) * 1.7) * k, 0.08 * k, z * k, 0.72 * k, 0.16 * k, 0.72 * k, col('#d8d2c4'));
    }
    L(0, 2.35, 0, 3.4, 2.3, 2.1, g);
    L(1.9, 2.9, 0, 1.4, 1.4, 1.25, g);
    const flap = Math.sin(idle * 2.2) * 0.25;
    for (const s of [-1, 1]) L(1.6, 2.95, s * 0.8, 0.18, 1.4, 1.2, gD, 'rboxSoft', 0, 0, s * (0.5 + flap));
    // хобот из сегментов качается
    let px = 2.5, py = 2.6;
    for (let i = 0; i < 5; i++) {
      const an = -1.2 - i * 0.18 + Math.sin(idle * 1.3 + i * 0.6) * 0.25;
      const nx = px + Math.cos(an) * 0.45, ny = py + Math.sin(an) * 0.45;
      limb(F, px * k, py * k, 0, nx * k, ny * k, 0, (0.34 - i * 0.04) * k, g);
      px = nx; py = ny;
    }
    if (!a.small) for (const s of [-1, 1]) fmesh('cone', F, 2.4 * k, 2.1 * k, s * 0.35 * k, 0.14, 0.8, 0.14, col('#f4efe2'), 0, 0, -1.9);
    for (const s of [-1, 1]) L(2.35, 3.1, s * 0.42, 0.09, 0.09, 0.09, MC.pupil);
    limb(F, -1.7 * k, 2.6 * k, 0, -2.0 * k, 1.5 * k + Math.sin(idle * 3) * 0.1, Math.sin(idle * 2) * 0.2, 0.08 * k, g);
  } else if (a.type === 'giraffe') {
    const y1 = col('#d9a24a'), sp = col('#8a5428');
    legs(0.75, 0.3, 2.3, 2.2, 0.24, y1, MC.black);
    fmesh('sphere', f, 0, 2.6, 0, 2.5, 1.35, 1.1, y1);
    for (const [x, y, z] of [[0.3, 2.9, 0.4], [-0.4, 2.6, 0.45], [0.5, 2.4, -0.46], [-0.3, 2.9, -0.4], [0, 2.3, 0.47], [-0.7, 2.4, -0.42]]) fmesh('sphereLo', f, x, y, z, 0.4, 0.3, 0.06, sp);
    const nod = Math.sin(idle * 0.8) * 0.15;
    const hx = 1.75 + nod * 0.5, hy = 5.4 + nod;
    limb(f, 0.8, 2.9, 0, hx - 0.15, hy - 0.2, 0, 0.42, y1);
    for (let i = 1; i < 4; i++) fmesh('sphereLo', f, 0.8 + (hx - 0.95) * i / 4, 2.9 + (hy - 3.1) * i / 4, 0.18, 0.28, 0.22, 0.06, sp);
    fmesh('rboxSoft', f, hx + 0.15, hy, 0, 0.75, 0.32, 0.3, y1, 0, 0, -0.3);
    for (const s of [-1, 1]) { fmesh('cylLo', f, hx, hy + 0.3, s * 0.08, 0.06, 0.25, 0.06, sp); fmesh('sphereLo', f, hx + 0.1, hy + 0.08, s * 0.15, 0.08, 0.08, 0.08, MC.pupil); }
    limb(f, 0.95, 3.2, 0, hx - 0.2, hy - 0.1, 0, 0.12, sp);
    limb(f, -1.0, 2.7, 0, -1.25, 1.6, Math.sin(idle * 2) * 0.2, 0.05, y1);
  } else if (a.type === 'zebra') {
    const w = MC.zebra, b = MC.black;
    legs(0.65, 0.25, 1.2, 1.15, 0.13, w, b);
    fmesh('sphere', f, 0, 1.3, 0, 1.9, 0.95, 0.78, w);
    for (let i = -3; i <= 3; i++) {
      const t = i / 3.6, rr = Math.sqrt(1 - t * t);
      fmesh('torus', f, i * 0.25, 1.3, 0, 0.98 * rr, 0.45, 0.8 * rr, b, 0, 0, Math.PI / 2);
    }
    const nod = mv ? Math.sin(ph * 2) * 0.05 : Math.sin(idle * 0.7) * 0.25 - 0.2;
    limb(f, 0.75, 1.5, 0, 1.15, 1.9 + nod, 0, 0.36, w);
    for (let i = 0; i < 3; i++) fmesh('torus', f, 0.82 + i * 0.12, 1.6 + i * 0.12 + nod * i / 3, 0, 0.4, 0.4, 0.38, b, 0, 0, Math.PI / 2 - 0.6);
    fmesh('rboxSoft', f, 1.4, 1.85 + nod, 0, 0.65, 0.28, 0.25, w, 0, 0, -0.6);
    fmesh('rboxSoft', f, 1.68, 1.68 + nod, 0, 0.18, 0.18, 0.2, b, 0, 0, -0.6);
    fmesh('rboxSoft', f, 0.95, 1.95 + nod, 0, 0.6, 0.14, 0.06, b, 0, 0, -0.8);
    limb(f, -0.95, 1.5, 0, -1.15, 0.9, Math.sin(idle * 3) * 0.15, 0.04, b);
  } else if (a.type === 'lion') {
    const t1 = col('#c8963e'), mane = col('#7a4a1e');
    const male = a === ESTATE.animals.find(q => q.type === 'lion');
    legs(0.55, 0.22, 0.75, 0.72, 0.17, t1, t1);
    fmesh('sphere', f, 0, 0.9, 0, 1.75, 0.75, 0.72, t1);
    const hx = 1.05, hy = 1.15 + (mv ? 0 : Math.sin(idle * 0.6) * 0.05);
    if (male) fmesh('sphere', f, hx - 0.1, hy, 0, 0.75, 0.9, 0.9, mane);
    fmesh('sphere', f, hx + 0.12, hy, 0, 0.5, 0.48, 0.44, t1);
    fmesh('rboxSoft', f, hx + 0.38, hy - 0.1, 0, 0.25, 0.22, 0.25, col('#e0c090'));
    fmesh('sphereLo', f, hx + 0.52, hy - 0.04, 0, 0.08, 0.06, 0.1, MC.black);
    for (const s of [-1, 1]) { fmesh('sphereLo', f, hx + 0.32, hy + 0.08, s * 0.12, 0.07, 0.07, 0.07, MC.pupil); fmesh('sphereLo', f, hx + 0.05, hy + 0.25, s * 0.2, 0.14, 0.14, 0.08, t1); }
    const tw = Math.sin(idle * 2.5) * 0.3;
    limb(f, -0.85, 1.0, 0, -1.6, 0.8, tw, 0.06, t1);
    fmesh('sphereLo', f, -1.65, 0.78, tw * 1.07, 0.18, 0.18, 0.18, mane);
  } else if (a.type === 'flamingo') {
    const pk = col('#ff7fa8'), pkD = col('#ff5f90');
    const oneLeg = !mv && Math.sin(a.seed * 3 + time * 0.05) > 0;
    const th = mv ? Math.sin(ph) * 0.4 : 0;
    limb(f, 0, 1.0, 0.07, Math.sin(th) * 0.5, 0.5, 0.07, 0.04, pkD);
    limb(f, Math.sin(th) * 0.5, 0.5, 0.07, 0, 0.03, 0.07, 0.035, pkD);
    if (oneLeg) limb(f, 0, 1.0, -0.07, 0.25, 0.72, -0.07, 0.04, pkD);
    else { limb(f, 0, 1.0, -0.07, -Math.sin(th) * 0.5, 0.5, -0.07, 0.04, pkD); limb(f, -Math.sin(th) * 0.5, 0.5, -0.07, 0, 0.03, -0.07, 0.035, pkD); }
    fmesh('sphere', f, 0, 1.12, 0, 0.6, 0.34, 0.32, pk);
    fmesh('sphere', f, -0.25, 1.15, 0, 0.35, 0.2, 0.3, pkD);
    const dip = mv ? 0 : Math.max(0, Math.sin(idle * 0.5 + a.seed)) * 0.9;
    limb(f, 0.22, 1.2, 0, 0.32, 1.6 - dip * 0.6, 0, 0.07, pk);
    limb(f, 0.32, 1.6 - dip * 0.6, 0, 0.42, 1.85 - dip * 1.3, 0, 0.06, pk);
    fmesh('sphereLo', f, 0.45, 1.9 - dip * 1.3, 0, 0.12, 0.11, 0.11, pk);
    fmesh('cone', f, 0.56, 1.86 - dip * 1.3, 0, 0.06, 0.16, 0.06, MC.black, 0, 0, -2.2);
  }
}

/* ---------- Машины в гараже ---------- */
function estateSpawnCars() {
  const G = ESTATE.garage;
  const types = ['super', 'sport', 'sedan', 'suv', 'van'];
  const colors = ['#ff2d2d', '#ffcc00', '#111111', '#f0f0f0', '#2e86c1'];
  types.forEach((t, i) => {
    const p = estPx(11.2 + i * 3.4, 17.5);
    const c = makeCar(t, p.x, p.y, Math.PI / 2, null);
    c.keep = true; c.color = colors[i];
    cars.push(c);
  });
  // открытая стоянка у дома: гиперкары, гран-туризмо, маслкар, пикап и лимузин
  const out = [['super', '#b6ff1a'], ['coupe', '#c0c6cc'], ['muscle', '#ff6a00'], ['coupe', '#0f2a5a'], ['pickup', '#151515'], ['limo', '#0d0d0d']];
  out.forEach(([t, cl], i) => {
    const p = estPx(4.5 + i * 4.6, 58);
    const c = makeCar(t, p.x, p.y, -Math.PI / 2, null);
    c.keep = true; c.color = cl;
    cars.push(c);
  });
  // личный вертолёт на площадке
  const hp = estPx(70, 74);
  const h = makeCar('heli', hp.x, hp.y, Math.PI, null);
  h.keep = true; h.color = '#1a1a1a';
  cars.push(h);
}

/* ---------- Земля участка: газон, дорожки, корт, вертолётная площадка ---------- */
function estateGround(g, TP) {
  const E = ESTATE, k = TP / (TILE * S);          // пикселей холста на метр
  const X = x => E.tx0 * TP + x * k, Y = z => E.ty0 * TP + z * k;
  g.fillStyle = '#3f8a36'; g.fillRect(X(0), Y(0), E.tw * TP, E.th * TP);
  for (let i = 0; i < 400; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)'; g.fillRect(X(rand(0, 112)), Y(rand(0, 85)), 3, 3); }
  // полосы стриженого газона
  for (let z = 0; z < 85; z += 4) { g.fillStyle = 'rgba(255,255,255,0.04)'; g.fillRect(X(0), Y(z), 112 * k, 2 * k); }
  // дорожки
  g.fillStyle = '#d8cdb6';
  g.fillRect(X(30), Y(62), 4 * k, 12 * k);
  g.fillRect(X(90), Y(8), 22 * k, 2 * k);
  g.fillRect(X(44), Y(62), 2 * k, 20 * k);
  // теннисный корт
  g.fillStyle = '#3a7a5a'; g.fillRect(X(20), Y(66), 24 * k, 16 * k);
  g.fillStyle = '#2f5f9a'; g.fillRect(X(22), Y(68), 20 * k, 12 * k);
  g.strokeStyle = '#ffffff'; g.lineWidth = 1;
  g.strokeRect(X(22), Y(68), 20 * k, 12 * k);
  g.beginPath(); g.moveTo(X(32), Y(68)); g.lineTo(X(32), Y(80)); g.moveTo(X(22), Y(74)); g.lineTo(X(42), Y(74)); g.stroke();
  // вертолётная площадка
  g.fillStyle = '#3c3c42'; g.beginPath(); g.arc(X(70), Y(74), 7 * k, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#ffcc33'; g.lineWidth = 2; g.beginPath(); g.arc(X(70), Y(74), 6 * k, 0, Math.PI * 2); g.stroke();
  g.fillStyle = '#ffffff';
  g.fillRect(X(68), Y(71), 0.8 * k, 6 * k); g.fillRect(X(71.2), Y(71), 0.8 * k, 6 * k); g.fillRect(X(68), Y(73.6), 4 * k, 0.8 * k);
}
// На мини-карте: дом, бассейн, гараж
function estateMini(m, ms) {
  const E = ESTATE, k = ms / (TILE * S);
  const X = x => E.tx0 * ms + x * k, Y = z => E.ty0 * ms + z * k;
  m.fillStyle = '#4fa040'; m.fillRect(X(0), Y(0), E.tw * ms, E.th * ms);
  m.fillStyle = '#f4efe6'; m.fillRect(X(32), Y(10), 58 * k, 52 * k);
  m.fillStyle = '#9aa0a6'; m.fillRect(X(8), Y(8), 20 * k, 18 * k);
  m.fillStyle = '#21b8d6'; m.fillRect(X(95), Y(18), 12 * k, 36 * k);
}

/* =====================================================================
   ДЕЙСТВИЯ В ОСОБНЯКЕ: сон на кровати и теннис
   F у кровати — лечь спать (8 часов проходят за пару секунд, здоровье восстановится).
   F на корте — начать / закончить партию в теннис.
   ===================================================================== */
const BED = { x: 38, z: 59.5 };
const COURT = { x0: 22, x1: 42, z0: 68, z1: 80, net: 32 };
function estateAction() {
  const p = player, E = ESTATE;
  if (p.inCar || p.dead || !E.ready) return false;
  const [x, z] = estLocal(p.x, p.y);
  if (E.sleep) return true;
  if (E.tennis) { endTennis('Партия прервана'); return true; }
  if (Math.hypot(x - BED.x, z - BED.z) < 3.8 && E.inside) {
    E.sleep = { t: 0, from: { x: p.x, y: p.y } };
    showMessage('Спокойной ночи, Кай…', 2, '#ccf');
    return true;
  }
  if (x > COURT.x0 - 2.5 && x < COURT.x1 + 2.5 && z > COURT.z0 - 2.5 && z < COURT.z1 + 2.5) { startTennis(); return true; }
  return false;
}
// Подсказки, когда стоишь рядом
function estateHint() {
  const p = player, E = ESTATE;
  if (p.inCar || !E.ready || E.sleep || E.tennis) return null;
  const [x, z] = estLocal(p.x, p.y);
  if (E.inside && Math.hypot(x - BED.x, z - BED.z) < 3.8) return 'F — лечь спать';
  if (x > COURT.x0 - 2.5 && x < COURT.x1 + 2.5 && z > COURT.z0 - 2.5 && z < COURT.z1 + 2.5) return 'F — сыграть в теннис';
  return null;
}
function updateSleep(dt) {
  const E = ESTATE, s = E.sleep;
  s.t += dt;
  if (s.t > 0.8 && s.t < 3.8) gameMinutes += 160 * dt;       // ночь проходит
  if (s.t >= 4.6) {
    E.sleep = null;
    player.hp = 100;
    heat = 0;
    const q = estPx(BED.x - 2.2, BED.z - 0.5);
    player.x = q.x; player.y = q.y;
    showBig('ДОБРОЕ УТРО!', '#ffcc66', 2.5);
    showMessage('Ты выспался: здоровье восстановлено, розыск снят.', 3, '#9f9');
  }
}

/* ---------- Теннис ---------- */
function startTennis() {
  const E = ESTATE;
  E.tennis = { score: [0, 0], server: 0, state: 'serve', t: 0, ball: null, opp: { x: 38, z: 74, a: Math.PI, anim: 0, moving: false, swing: 0 }, swing: 0, bounces: 0, side: 0, last: -1 };
  const q = estPx(25, 74);
  player.x = q.x; player.y = q.y; player.angle = 0;
  cam.yaw = 0; cam.pitch = 0.32;
  showBig('ТЕННИС', '#c8ff3a', 2);
  showMessage('Двигайся WASD. Пробел или ЛКМ — удар (когда мяч рядом). До 5 очков. F — выйти.', 6, '#fff');
  tennisServe();
}
function endTennis(text) {
  ESTATE.tennis = null;
  if (text) showMessage(text, 2.5, '#c8ff3a');
}
function tennisServe() {
  const T = ESTATE.tennis;
  T.state = 'serve'; T.t = 0; T.bounces = 0; T.last = -1;
  if (T.server === 0) {
    const [x, z] = estLocal(player.x, player.y);
    T.ball = { x: x + 0.5, z: z + 0.3, y: 1.0, vx: 0, vz: 0, vy: 0, held: 0 };
  } else T.ball = { x: T.opp.x - 0.5, z: T.opp.z - 0.3, y: 1.0, vx: 0, vz: 0, vy: 0, held: 1 };
}
// Удар: мяч летит в точку на половине соперника
function tennisHit(who, power = 1) {
  const T = ESTATE.tennis, b = T.ball;
  const tx = who === 0 ? rand(35.5, 40.5) : rand(23.5, 28.5);
  let tz = rand(69.3, 78.7);
  if (who === 0) {                                  // A/D — куда направить мяч
    if (keys.KeyA) tz = rand(69.3, 72.5);
    if (keys.KeyD) tz = rand(75.5, 78.7);
  }
  const fl = rand(0.95, 1.2) / power;
  b.held = -1;
  b.y = Math.max(b.y, 0.9);
  b.vx = (tx - b.x) / fl; b.vz = (tz - b.z) / fl;
  b.vy = (-b.y + 0.5 * 9.8 * fl * fl) / fl;
  T.last = who; T.bounces = 0; T.side = who; T.state = 'play';
  Sound.tone(520, 0.05, 'square', 0.12, 260);
}
function tennisPoint(winner, why) {
  const T = ESTATE.tennis;
  T.score[winner]++;
  T.state = 'point'; T.t = 0; T.server = winner;
  showMessage((winner === 0 ? 'Очко тебе! ' : 'Очко сопернику. ') + why, 1.8, winner === 0 ? '#9f9' : '#f99');
  if (T.score[winner] >= 5) {
    const won = winner === 0;
    showBig(won ? 'ТЫ ПОБЕДИЛ!' : 'ПОРАЖЕНИЕ', won ? '#c8ff3a' : '#f66', 3);
    if (won) { player.money += 500; showMessage('Приз за победу: $500', 3, '#3d5'); }
    T.state = 'over';
  }
}
function updateTennis(dt) {
  const E = ESTATE, T = E.tennis, p = player, b = T.ball, o = T.opp;
  if (p.inCar || p.dead) { endTennis(); return; }
  // игрок держится на своей половине
  let [px, pz] = estLocal(p.x, p.y);
  px = clamp(px, COURT.x0 - 2, COURT.net - 0.6); pz = clamp(pz, COURT.z0 - 1.8, COURT.z1 + 1.8);
  const q = estPx(px, pz); p.x = q.x; p.y = q.y;
  if (!p.moving) p.angle += angDiff(p.angle, Math.atan2(b.z - pz, Math.max(1, b.x - px))) * Math.min(1, 6 * dt);
  // замах игрока
  const swingKey = mouse.down || keys.Space;
  if (swingKey && !T.prevKey && T.swing <= 0) { T.swing = 0.35; p.punchT = 0.3; Sound.noise(0.12, 1800, 0.08); }
  T.prevKey = swingKey;
  if (T.swing > 0) T.swing -= dt;
  if (o.swing > 0) o.swing -= dt;
  T.t += dt;
  if (T.state === 'over') { if (T.t > 3) endTennis(); return; }
  if (T.state === 'point') { b.vy -= 9.8 * dt; b.x += b.vx * dt * 0.3; b.z += b.vz * dt * 0.3; b.y = Math.max(0.07, b.y + b.vy * dt); if (T.t > 1.6) tennisServe(); return; }
  if (T.state === 'serve') {
    if (T.server === 0) {
      b.x = px + 0.45; b.z = pz + 0.3; b.y = 1.0 + Math.abs(Math.sin(T.t * 3)) * 0.8;
      if (T.swing > 0.25) tennisHit(0, 1.05);
    } else {
      b.x = o.x - 0.45; b.z = o.z - 0.3; b.y = 1.0 + Math.abs(Math.sin(T.t * 3)) * 0.8;
      if (T.t > 1.4) { o.swing = 0.35; tennisHit(1, 1.0); }
    }
  } else {
    // полёт мяча
    b.vy -= 9.8 * dt;
    const ox = b.x;
    b.x += b.vx * dt; b.z += b.vz * dt; b.y += b.vy * dt;
    // сетка
    if ((ox - COURT.net) * (b.x - COURT.net) <= 0 && b.y < 0.95) { b.vx *= -0.2; b.x = ox; tennisPoint(1 - T.last, 'Мяч в сетке.'); return; }
    if (b.y <= 0.07) {
      b.y = 0.07; b.vy = -b.vy * 0.72; b.vx *= 0.85; b.vz *= 0.85;
      Sound.tone(300, 0.03, 'sine', 0.1);
      const side = b.x < COURT.net ? 0 : 1;
      const inside = b.x > COURT.x0 && b.x < COURT.x1 && b.z > COURT.z0 && b.z < COURT.z1;
      if (T.bounces === 0 && (!inside || side === T.last)) { tennisPoint(1 - T.last, 'Аут!'); return; }
      T.bounces++;
      if (T.bounces >= 2) { tennisPoint(T.last, side === 0 ? 'Ты не достал мяч.' : 'Соперник не достал мяч.'); return; }
    }
    // удар игрока
    const near = (x, z) => Math.hypot(b.x - x, b.z - z) < 1.9 && b.y < 2.7;
    if (T.last === 1 && b.x < COURT.net && T.swing > 0 && near(px, pz)) tennisHit(0, 1 + Math.random() * 0.15);
    // удар соперника (иногда промахивается)
    if (T.last === 0 && b.x > COURT.net && near(o.x, o.z) && !T.oppMiss) {
      if (Math.random() < 0.8) { o.swing = 0.35; tennisHit(1, 1); } else T.oppMiss = true;
    }
    if (T.last === 1) T.oppMiss = false;
    if (b.x < COURT.x0 - 8 || b.x > COURT.x1 + 8 || b.z < COURT.z0 - 8 || b.z > COURT.z1 + 8) tennisPoint(T.bounces ? T.last : 1 - T.last, 'Мяч улетел.');
  }
  // соперник бежит к мячу
  let gx = 38, gz = 74;
  if (T.state === 'play' && T.last === 0) {
    // где мяч будет на высоте ~1 м после отскока
    gx = clamp(b.x + b.vx * 0.9, COURT.net + 1.5, COURT.x1 + 2); gz = clamp(b.z + b.vz * 0.9, COURT.z0 - 1, COURT.z1 + 1);
  } else if (T.state === 'serve' && T.server === 1) { gx = 40; gz = 76; }
  const dx = gx - o.x, dz = gz - o.z, d = Math.hypot(dx, dz);
  o.moving = d > 0.3;
  if (o.moving) {
    const v = Math.min(d, 5.2 * dt);
    o.x += dx / d * v; o.z += dz / d * v;
    o.anim += dt * 10;
  }
  o.a = Math.atan2(b.z - o.z, b.x - o.x);
}
function drawTennis(X0, Z0) {
  const T = ESTATE.tennis, b = T.ball, o = T.opp;
  // мяч и его тень
  mesh('sphereLo', X0 + b.x, b.y, Z0 + b.z, 0.13, 0.13, 0.13, col('#d4ff3a'), 0.4);
  R.sprites.push(X0 + b.x, 0.03, Z0 + b.z, 0.12, 0, 0, 0, 0.5, 1, 0);
  // соперник в белой форме
  const op = estPx(o.x, o.z);
  drawHuman3D({ x: op.x, y: op.y, angle: o.a, anim: o.anim, idle: time, moving: o.moving, run: o.moving, kind: 'civ',
    body: col('#f4f4f4'), skin: col('#8d5524'), hair: col('#111'), pants: col('#f4f4f4'), shoes: col('#ffffff'), punch: o.swing > 0 });
  racket(X0 + o.x, Z0 + o.z, o.a, o.swing > 0);
  const p = player;
  racket(p.x * S, p.y * S, p.angle, T.swing > 0);
}
// Ракетка в правой руке
function racket(X, Z, a, swing) {
  const f = makeFrame(X, 0, Z, a, 0, 0);
  const hx = swing ? 0.6 : 0.12, hy = swing ? 1.4 : 0.85, hz = swing ? 0.32 : 0.36;
  const ex = swing ? hx + 0.45 : hx + 0.05, ey = swing ? hy + 0.25 : hy - 0.5;
  limb(f, hx, hy, hz, ex, ey, hz, 0.035, MC.black);
  const cx = ex + (ex - hx) * 0.45, cy = ey + (ey - hy) * 0.45;
  fmesh('torus', f, cx, cy, hz, 0.42, 0.55, 0.42, col('#ff3f6a'), 0, 3, swing ? 0.5 : 0, Math.PI / 2);
  fmesh('cyl', f, cx, cy, hz, 0.36, 0.01, 0.48, col('#f2f2f2'), 0, 0, swing ? 0.5 : 0, Math.PI / 2);
}
// Спящий Кай под одеялом
function drawSleeper(X0, Z0) {
  mesh('sphere', X0 + BED.x, 0.98, Z0 + 60.2, 0.24, 0.21, 0.27, col(HERO.skin));
  mesh('sphere', X0 + BED.x, 1.04, Z0 + 60.32, 0.25, 0.2, 0.24, col(HERO.hair));
  mesh('sphere', X0 + BED.x, 0.95, Z0 + 60.05, 0.18, 0.15, 0.12, col(HERO.hair));
  mesh('rboxSoft', X0 + BED.x, 0.9, Z0 + 58.7, 0.75, 0.28, 1.9, col('#2b4a7a'));
  if (Math.floor(time * 1.5) % 2 === 0) R.sprites.push(X0 + BED.x + 0.3, 1.6 + (time % 1.3) * 0.5, Z0 + 60.4, 0.25, 0.8, 0.85, 1, 0.8, 0, 3);
}
// Затемнение экрана во сне, счёт тенниса и подсказки
function estateHUD() {
  const E = ESTATE;
  if (E.sleep) {
    const t = E.sleep.t, a = t < 0.8 ? t / 0.8 : t > 3.8 ? Math.max(0, 1 - (t - 3.8) / 0.8) : 1;
    ctx.fillStyle = `rgba(5,5,20,${a})`; ctx.fillRect(0, 0, W, H);
    if (a > 0.6) hudText('Z z z …', W / 2, H / 2, 40, '#ccf', 'center');
  }
  if (E.tennis) {
    const T = E.tennis;
    ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(W / 2 - 170, 70, 340, 56);
    hudText(`ТЫ  ${T.score[0]} : ${T.score[1]}  СОПЕРНИК`, W / 2, 104, 26, '#c8ff3a', 'center');
    hudText(T.state === 'serve' && T.server === 0 ? 'Твоя подача — жми Пробел' : 'Пробел/ЛКМ — удар · A/D — направление · F — выйти', W / 2, 140, 14, '#fff', 'center');
  }
  const hint = estateHint();
  if (hint) hudText(hint, W / 2, H - 120, 20, '#ffe680', 'center');
}

/* ======================== world.js ======================== */
/* =====================================================================
   БОЛЬШОЙ МИР: четыре города, кольцевая дорога и мосты через реку.
   Все дороги — по 4 клетки (по две полосы в каждую сторону).
   Карта:  северо-запад — Порт-Аврора (старый город, аэропорт, пляж, особняк, пристань)
           северо-восток — Нью-Аврора (деловой центр, небоскрёбы)
           юго-восток   — Сан-Ривьера (курорт) внутри кольцевой дороги
           юго-запад    — Южные Холмы (частные дома и склады)
   Между ними — река Аврора, через неё четыре моста.
   ===================================================================== */
const ROAD_W = 4;
const CITY_P = 12;                       // шаг сетки: дорога 4 + квартал 8
let vroad = null, hroad = null;          // начало вертикальной / горизонтальной дороги под клеткой или -1
let railMask = null;                     // вода у края моста — там перила (не проехать)
let CUR_CITY = null;                     // город, который сейчас строится

const CITIES = [
  { name: 'Порт-Аврора', x0: 1, y0: 1, nbx: 13, nby: 13, kind: 'old' },
  { name: 'Нью-Аврора', x0: 220, y0: 13, nbx: 10, nby: 14, kind: 'business', land: [216, 9, 347, 188] },
  { name: 'Сан-Ривьера', x0: 232, y0: 232, nbx: 9, nby: 9, kind: 'resort', land: [214, 214, 357, 357] },
  { name: 'Южные Холмы', x0: 1, y0: 220, nbx: 14, nby: 10, kind: 'suburb', land: [1, 216, 176, 347] }
];
CITIES.forEach(C => { C.x1 = C.x0 + C.nbx * CITY_P + ROAD_W - 1; C.y1 = C.y0 + C.nby * CITY_P + ROAD_W - 1; });
// кольцевая дорога вокруг Сан-Ривьеры: начала четырёх сторон (каждая шириной 4 клетки)
const RING = { a: 216, b: 352 };
// трассы и мосты: ax — вдоль какой оси идёт дорога, b — первая клетка поперёк, from..to — клетки вдоль
const HIGHWAYS = [
  { ax: 'x', b: 61, from: 161, to: 219, name: 'Мост Восхода', style: 'suspension' },
  { ax: 'y', b: 280, from: 185, to: 231, name: 'Арочный мост', style: 'arch' },
  { ax: 'x', b: 280, from: 173, to: 231, name: 'Большой Речной мост', style: 'suspension' },
  { ax: 'y', b: 1, from: 161, to: 219, name: 'Западный мост', style: 'beam' },
  { ax: 'x', b: 280, from: 344, to: 351 },
  { ax: 'y', b: 280, from: 344, to: 351 }
];
const BRIDGES = [];

/* ---------- клетки дорог ---------- */
const tIdx = (tx, ty) => ty * MAP_SIZE + tx;
function inMap(tx, ty) { return tx >= 0 && ty >= 0 && tx < MAP_SIZE && ty < MAP_SIZE; }
function vRoadAt(tx, ty) { return inMap(tx, ty) ? vroad[tIdx(tx, ty)] : -1; }
function hRoadAt(tx, ty) { return inMap(tx, ty) ? hroad[tIdx(tx, ty)] : -1; }

// Положить отрезок дороги (по воде — мост)
function paintRoad(ax, b, from, to) {
  for (let t = from; t <= to; t++) for (let l = 0; l < ROAD_W; l++) {
    const tx = ax === 'x' ? t : b + l, ty = ax === 'x' ? b + l : t;
    if (!inMap(tx, ty)) continue;
    const i = tIdx(tx, ty);
    map[i] = (map[i] === T_WATER || map[i] === T_BRIDGE) ? T_BRIDGE : T_ROAD;
    if (ax === 'x') hroad[i] = b; else vroad[i] = b;
  }
}

/* ---------- полоса движения ----------
   lane 0 — правая (крайняя) полоса, lane 1 — левая (ближе к центру).
   Движение правостороннее: на юг и на запад — первые две клетки дороги. */
function laneCoord(dir, start, lane) {
  if (dir === 1 || dir === 2) return (start + (lane === 0 ? 0.5 : 1.5)) * TILE;
  return (start + (lane === 0 ? 3.5 : 2.5)) * TILE;
}

/* ---------- высота земли (мосты горбатые) ---------- */
const BRIDGE_RAMP = 11;
function groundH(px, py, lvl) {
  // lvl === 1 — объект наверху эстакады
  const up = lvl === 1 && OVERPASSES.length ? overpassH(px, py) : 0;
  if (!BRIDGES.length) return up;
  const tx = px / TILE, ty = py / TILE;
  for (const br of BRIDGES) {
    const along = br.ax === 'x' ? tx : ty, across = br.ax === 'x' ? ty : tx;
    if (across < br.b - 0.6 || across > br.b + ROAD_W + 0.6 || along < br.a0 || along > br.a1 + 1) continue;
    const d = Math.min(along - br.a0, br.a1 + 1 - along);
    const k = clamp(d / br.ramp, 0, 1);
    return br.H * k * k * (3 - 2 * k) + up;
  }
  return up;
}
// наклон дороги вдоль направления angle (для машин на въезде на мост)
function groundPitch(px, py, angle, lvl) {
  const d = 24, c = Math.cos(angle), s = Math.sin(angle);
  const a = groundH(px + c * d, py + s * d, lvl), b = groundH(px - c * d, py - s * d, lvl);
  if (a === 0 && b === 0) return 0;
  return Math.atan2(a - b, 2 * d * S);
}
function bridgeAt(px, py) {
  const tx = px / TILE, ty = py / TILE;
  for (const br of BRIDGES) {
    const along = br.ax === 'x' ? tx : ty, across = br.ax === 'x' ? ty : tx;
    if (across >= br.b - 1 && across <= br.b + ROAD_W + 1 && along >= br.a0 - 1 && along <= br.a1 + 2) return br;
  }
  return null;
}

/* ---------- город на сетке ---------- */
function cityAt(tx, ty) {
  for (const C of CITIES) if (tx >= C.x0 && tx <= C.x1 && ty >= C.y0 && ty <= C.y1) return C;
  return null;
}
function landOf(tx, ty) {
  for (const C of CITIES) if (C.land && tx >= C.land[0] && tx <= C.land[2] && ty >= C.land[1] && ty <= C.land[3]) return C;
  return null;
}
// тип квартала: в старом городе — особые кварталы, в новых — по характеру города
function assignBlockTypes(C) {
  C.types = [];
  for (let by = 0; by < C.nby; by++) for (let bx = 0; bx < C.nbx; bx++) {
    let t = 'city';
    const r = Math.random();
    if (C.kind === 'old') t = blockType(bx, by);
    else if (C.kind === 'business') t = r < 0.1 ? 'park' : r < 0.13 ? 'lake' : r < 0.25 ? 'brick' : 'city';
    else if (C.kind === 'resort') t = r < 0.16 ? 'park' : r < 0.2 ? 'lake' : r < 0.28 ? 'plaza' : 'city';
    else if (C.kind === 'suburb') t = r < 0.52 ? 'houses' : r < 0.7 ? 'industrial' : r < 0.82 ? 'park' : r < 0.86 ? 'lake' : 'brick';
    C.types.push(t);
  }
  // в каждом новом городе — центральная площадь с фонтаном
  if (C.kind !== 'old') C.types[Math.floor(C.nby / 2) * C.nbx + Math.floor(C.nbx / 2)] = 'plaza';
}
function cityTile(C, tx, ty) {
  const lx = (tx - C.x0) % CITY_P, ly = (ty - C.y0) % CITY_P;
  if (lx < ROAD_W || ly < ROAD_W) return T_ROAD;
  const bx = Math.floor((tx - C.x0) / CITY_P), by = Math.floor((ty - C.y0) / CITY_P);
  const bl = lx - ROAD_W, bt = ly - ROAD_W;
  if (bl === 0 || bt === 0 || bl === 7 || bt === 7) return T_WALK;
  const type = C.types[by * C.nbx + bx];
  if (type === 'park') return (bl === 3 || bl === 4 || bt === 3 || bt === 4) ? T_PATH : T_GRASS;
  if (type === 'plaza') return (bl >= 2 && bl <= 5 && bt >= 2 && bt <= 5) ? T_PATH : T_GRASS;
  if (type === 'lake') return (bl >= 2 && bl <= 5 && bt >= 2 && bt <= 5) ? T_WATER : T_GRASS;
  if (type === 'garage') return bt >= 4 ? T_LOT : T_BUILD;
  if (type === 'industrial') return bt >= 4 ? T_LOT : T_BUILD;
  if (type === 'houses') return T_GRASS;
  return T_BUILD;
}
function paintCity(C) {
  for (let ty = C.y0; ty <= C.y1; ty++) for (let tx = C.x0; tx <= C.x1; tx++) {
    const t = cityTile(C, tx, ty), i = tIdx(tx, ty);
    map[i] = t;
    if (t === T_ROAD) {
      const lx = (tx - C.x0) % CITY_P, ly = (ty - C.y0) % CITY_P;
      if (lx < ROAD_W) vroad[i] = tx - lx;
      if (ly < ROAD_W) hroad[i] = ty - ly;
    }
  }
}

// Цвета фасадов по характеру города
const CITY_PALETTES = {
  business: ['#9fb4c8', '#c9ced6', '#8aa0b5', '#d8d4cc', '#b7c4cf', '#a7b0bd', '#e6e2da', '#7f93a8'],
  resort: ['#ffd1dc', '#bdf0e6', '#ffe7a8', '#ffc4a3', '#d9c8ff', '#c8f0c0', '#fff1d6', '#a9e4ff'],
  suburb: ['#c96f53', '#b55a44', '#d9a066', '#e8d8b8', '#9c6b4e', '#d2b48c', '#c98b6b', '#efe3c8'],
  brick: ['#a4503a', '#8f4232', '#b5634a', '#9a5a45', '#7e3b2c']
};
function cityRoof(kind) { return choice(CITY_PALETTES[kind] || ROOF_COLORS); }

// Здания квартала
function buildCityBlocks(C) {
  CUR_CITY = C;
  for (let by = 0; by < C.nby; by++) for (let bx = 0; bx < C.nbx; bx++) {
    const type = C.types[by * C.nbx + bx];
    const ox = C.x0 + bx * CITY_P + ROAD_W, oy = C.y0 + by * CITY_P + ROAD_W;   // угол квартала (тротуар)
    const ix = ox + 1, iy = oy + 1;                                              // внутренняя часть 6×6
    if (type === 'city' && C.kind === 'business' && Math.random() < 0.24) {
      // целый квартал — одна огромная башня
      const b = makeBuilding(ix, iy, 6, 6, { h3d: rand(75, 160), style: Math.random() < 0.7 ? 'glass' : 'office' });
      b.shape = choice(['round', 'twin', 'podium', 'stepped']); b.flip = randInt(0, 3);
    } else if (type === 'city' && C.kind === 'resort' && Math.random() < 0.35) {
      // курортный отель-уступами и виллы рядом
      const b = makeBuilding(ix, iy, 6, 3, { h3d: rand(24, 46), style: choice(['deco', 'apart']) });
      b.shape = choice(['stepped', 'L']); b.flip = randInt(0, 3);
      splitBlock(ix, iy + 3, 6, 3, 1, false);
    } else if (type === 'city' && C.kind === 'old' && Math.random() < 0.12) {
      const b = makeBuilding(ix, iy, 6, 6, { h3d: rand(18, 34), style: choice(['apart', 'brick']) });
      b.shape = 'court'; b.flip = randInt(0, 3);
    } else if (type === 'city' || type === 'gang') splitBlock(ix, iy, 6, 6, 0, type === 'gang');
    else if (type === 'brick') { CUR_CITY = Object.assign({}, C, { kind: 'brickBlock' }); splitBlock(ix, iy, 6, 6, 1, false); CUR_CITY = C; }
    else if (type === 'hospital') makeBuilding(ix, iy, 6, 6, { roof: '#f0f0f0', h3d: 16, neon: null, label: 'БОЛЬНИЦА', labelColor: '#ff5555', icon: 'cross' });
    else if (type === 'police') makeBuilding(ix, iy, 6, 6, { roof: '#7d93c4', h3d: 13, neon: null, label: 'ПОЛИЦИЯ', labelColor: '#9cf', icon: 'star' });
    else if (type === 'shop') makeBuilding(ix, iy, 6, 6, { roof: '#c46a4f', h3d: 8, neon: '#39ff6a', label: 'АРСЕНАЛ', labelColor: '#33dd55', icon: 'gun' });
    else if (type === 'garage') makeBuilding(ix, iy, 6, 3, { roof: '#9a9a78', h3d: 7, neon: '#ff8a1f', label: 'ГАРАЖ', labelColor: '#ffcc33' });
    else if (type === 'industrial') {
      makeBuilding(ix, iy, 6, 3, { roof: choice(['#8c939b', '#a3a8ad', '#7d858c', '#b0a58f']), h3d: rand(7, 11), style: 'warehouse', neon: Math.random() < 0.3 ? '#ff8a1f' : null });
    } else if (type === 'houses') {
      // четыре дома с садиками, деревья посередине
      for (const [dx, dy] of [[0, 0], [4, 0], [0, 4], [4, 4]]) {
        const hx = ix + dx, hy = iy + dy;
        for (let y = hy; y < hy + 2; y++) for (let x = hx; x < hx + 2; x++) map[tIdx(x, y)] = T_BUILD;
        const b = makeBuilding(hx, hy, 2, 2, { roof: cityRoof('suburb'), h3d: rand(4.2, 6.5), style: 'house', neon: null });
        b.roofTile = choice(['#7a2e22', '#4a4f57', '#8b4a2b', '#3d5a3c', '#5b3a2a']);
      }
      for (let k = 0; k < 3; k++) trees.push({ x: (ix + 2 + rand(0.2, 1.8)) * TILE, y: (iy + 2 + rand(0.2, 1.8)) * TILE, r: 18, c: '#3a7a30' });
    } else if (type === 'park' || type === 'lake' || type === 'plaza') {
      for (let ly = 1; ly <= 6; ly++) for (let lx = 1; lx <= 6; lx++) {
        const tx = ox + lx, ty = oy + ly;
        if (tileAt(tx, ty) === T_GRASS && Math.random() < (type === 'plaza' ? 0.6 : 0.45)) {
          trees.push({ x: (tx + rand(0.2, 0.8)) * TILE, y: (ty + rand(0.2, 0.8)) * TILE, r: rand(16, 26), c: choice(['#2f6b2a', '#3a7a30', '#2a5e26', '#46873a']) });
        }
      }
      if (type === 'plaza') fountains.push({ x: (ox + 4) * TILE, y: (oy + 4) * TILE });
    }
    // фонари на углах квартала
    for (const [lx, ly] of [[0, 0], [7, 0], [0, 7], [7, 7]]) lamps.push({ x: (ox + lx + 0.5) * TILE, y: (oy + ly + 0.5) * TILE });
  }
  CUR_CITY = null;
}
const fountains = [];

/* ---------- весь мир ---------- */
function generateWorld() {
  vroad = new Int16Array(MAP_SIZE * MAP_SIZE).fill(-1);
  hroad = new Int16Array(MAP_SIZE * MAP_SIZE).fill(-1);
  railMask = new Uint8Array(MAP_SIZE * MAP_SIZE);
  const OLD = CITIES[0];
  CITIES.forEach(assignBlockTypes);
  // 1) старый район (северо-запад) и вода
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    let t = T_WATER;
    if (tx < 200 && ty < 200) {
      if (inEstate(tx, ty)) t = T_ESTATE;
      else if (tx >= BEACH_X0 && tx <= BEACH_X1 && ty >= 1 && ty <= AIR_Y1) t = T_SAND;
      else if (marinaTile(tx, ty) !== null) t = T_PIER;
      else if (inAirport(tx, ty)) t = airportTile(tx, ty);
    }
    map[tIdx(tx, ty)] = t;
  }
  // 2) берега новых городов: трава, по краю — песок
  for (const C of CITIES) {
    if (!C.land) continue;
    const [x0, y0, x1, y1] = C.land;
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const edge = tx === x0 || ty === y0 || tx === x1 || ty === y1;
      map[tIdx(tx, ty)] = edge ? T_SAND : T_GRASS;
    }
  }
  // 3) сетки улиц
  for (const C of CITIES) paintCity(C);
  // 4) кольцевая и трассы с мостами
  for (const s of [RING.a, RING.b]) { paintRoad('x', s, RING.a, RING.b + ROAD_W - 1); paintRoad('y', s, RING.a, RING.b + ROAD_W - 1); }
  for (const h of HIGHWAYS) paintRoad(h.ax, h.b, h.from, h.to);
  // 5) мосты: непрерывные участки над водой
  for (const h of HIGHWAYS) {
    let a0 = -1;
    for (let t = h.from; t <= h.to + 1; t++) {
      const tx = h.ax === 'x' ? t : h.b, ty = h.ax === 'x' ? h.b : t;
      const isB = t <= h.to && tileAt(tx, ty) === T_BRIDGE;
      if (isB && a0 < 0) a0 = t;
      if (!isB && a0 >= 0) {
        const len = t - a0;
        if (len >= 6) BRIDGES.push({ ax: h.ax, b: h.b, a0, a1: t - 1, H: Math.min(10, 2 + len * 0.2), ramp: Math.min(BRIDGE_RAMP, len / 2), style: h.style || 'beam', name: h.name || 'Мост' });
        a0 = -1;
      }
    }
  }
  // перила: вода вдоль моста непроходима
  for (const br of BRIDGES) for (let t = br.a0 - 1; t <= br.a1 + 1; t++) for (const l of [-1, ROAD_W]) {
    const tx = br.ax === 'x' ? t : br.b + l, ty = br.ax === 'x' ? br.b + l : t;
    if (inMap(tx, ty) && map[tIdx(tx, ty)] === T_WATER) railMask[tIdx(tx, ty)] = 1;
  }
  carveTunnels();          // холм с тоннелем на кольцевой
  // 6) здания всех городов
  for (const C of CITIES) buildCityBlocks(C);
  buildOverpasses();
  buildTrafficLights();
  assignShapes();
  buildMedians();
  // 7) деревья и пальмы на берегах новых городов
  for (const C of CITIES) {
    if (!C.land) continue;
    const [x0, y0, x1, y1] = C.land;
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      if (map[tIdx(tx, ty)] === T_GRASS && !cityAt(tx, ty) && Math.random() < 0.08)
        trees.push({ x: (tx + rand(0.2, 0.8)) * TILE, y: (ty + rand(0.2, 0.8)) * TILE, r: rand(16, 24), c: choice(['#2f6b2a', '#3a7a30', '#46873a']) });
    }
  }
  // фонари вдоль трасс и кольцевой (на суше)
  const lampRow = (ax, b, from, to) => {
    for (let t = from; t <= to; t += 6) for (const side of [-1, ROAD_W]) {
      const tx = ax === 'x' ? t : b + side, ty = ax === 'x' ? b + side : t;
      const tt = tileAt(tx, ty);
      if (tt === T_GRASS || tt === T_SAND) lamps.push({ x: (tx + 0.5 + (ax === 'x' ? 0 : side < 0 ? 0.35 : -0.35)) * TILE, y: (ty + 0.5 + (ax === 'x' ? (side < 0 ? 0.35 : -0.35) : 0)) * TILE });
    }
  };
  for (const s of [RING.a, RING.b]) { lampRow('x', s, RING.a, RING.b + 3); lampRow('y', s, RING.a, RING.b + 3); }
  for (const h of HIGHWAYS) lampRow(h.ax, h.b, h.from, h.to);
}

// Точка на дороге: полоса и направление движения
function roadSpotAt(x, y) {
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  if (!inMap(tx, ty)) return null;
  const vs = vroad[tIdx(tx, ty)], hs = hroad[tIdx(tx, ty)];
  if (vs >= 0 && hs < 0) {
    const l = tx - vs, dir = l < 2 ? 1 : 3, lane = (l === 0 || l === 3) ? 0 : 1;
    return { x: laneCoord(dir, vs, lane), y: (ty + 0.5) * TILE, dir, lane };
  }
  if (hs >= 0 && vs < 0) {
    const l = ty - hs, dir = l < 2 ? 2 : 0, lane = (l === 0 || l === 3) ? 0 : 1;
    return { x: (tx + 0.5) * TILE, y: laneCoord(dir, hs, lane), dir, lane };
  }
  return null;
}

// Название места для подсказки внизу экрана
function worldPlaceName(x, y) {
  const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
  if (tunnelCeil(x, y)) return TUNNELS[0].name;
  const opn = typeof opAt === 'function' ? opAt(x, y) : null;
  if (opn) return opn.name;
  const br = bridgeAt(x, y);
  if (br) return br.name;
  if ((tx >= RING.a && tx <= RING.b + 3 && ((ty >= RING.a && ty < RING.a + 4) || (ty >= RING.b && ty < RING.b + 4))) ||
      (ty >= RING.a && ty <= RING.b + 3 && ((tx >= RING.a && tx < RING.a + 4) || (tx >= RING.b && tx < RING.b + 4)))) return 'Кольцевая дорога';
  const C = landOf(tx, ty);
  if (C) {
    if (C.kind === 'business') return ty < 60 ? 'Нью-Аврора · Северные Башни' : ty < 130 ? 'Нью-Аврора · Сити' : 'Нью-Аврора · Набережная';
    if (C.kind === 'resort') return 'Сан-Ривьера';
    if (C.kind === 'suburb') return tx < 90 ? 'Южные Холмы · Сады' : 'Южные Холмы · Промзона';
  }
  if (tileAt(tx, ty) === T_WATER && (tx >= 186 || ty >= 193)) return 'Река Аврора';
  return null;
}

// Высота и стиль зданий в новых городах
function pickCityLook(kind, core, tw, th) {
  const r = Math.random();
  let h, style;
  if (kind === 'business') {
    // деловой центр: стеклянные башни, к центру выше
    h = rand(16, 32) * (1 + 3.6 * core);
    if (Math.random() < 0.18 + core * 0.3) h *= rand(1.4, 1.9);
    if (tw * th <= 4) h = Math.min(h, 40);
    h = Math.min(h, 200);
    style = h > 55 ? (r < 0.65 ? 'glass' : 'office') : r < 0.45 ? 'office' : r < 0.75 ? 'brick' : 'glass';
  } else if (kind === 'resort') {
    // курорт: пастельные отели и виллы ар-деко
    h = rand(8, 18) * (1 + 1.6 * core);
    if (Math.random() < 0.1) h *= 1.8;
    style = r < 0.45 ? 'deco' : r < 0.85 ? 'apart' : 'shop';
    if (style === 'shop') h = Math.min(h, rand(6, 10));
  } else if (kind === 'brickBlock') {
    h = rand(11, 24); style = 'brick';
  } else {
    // пригород: невысокие кирпичные дома и магазины
    h = rand(6, 13); style = r < 0.55 ? 'brick' : r < 0.85 ? 'shop' : 'deco';
    if (style === 'shop') h = Math.min(h, 8);
  }
  return { h, style };
}

// Разметка 4-полосной дороги на текстуре земли (TP — пикселей на клетку)
function roadMarks(g, TP, tx, ty, X, Y) {
  const vs = vRoadAt(tx, ty), hs = hRoadAt(tx, ty);
  if (vs >= 0 && hs >= 0) return;                       // перекрёсток — чистый асфальт
  const vert = vs >= 0, l = vert ? tx - vs : ty - hs;
  // линия вдоль дороги: pos — смещение поперёк (0..TP), dashed — пунктир
  const line = (pos, w, color, dashed) => {
    g.fillStyle = color;
    if (dashed) { for (const a of [2, 18]) vert ? g.fillRect(X + pos, Y + a, w, 11) : g.fillRect(X + a, Y + pos, 11, w); }
    else vert ? g.fillRect(X + pos, Y, w, TP) : g.fillRect(X, Y + pos, TP, w);
  };
  const W = 'rgba(245,245,245,0.75)', YL = '#e8c23a';
  const rk = roadKindAt(tx, ty), edge = rk === 'highway' ? YL : W;
  const median = rk === 'highway' || rk === 'avenue' || rk === 'boulevard';
  if (l === 0) { line(2, 1.2, edge, false); if (rk === 'highway') line(4.5, 0.8, 'rgba(255,255,255,0.25)', true); }
  if (l === 3) { line(TP - 3.2, 1.2, edge, false); if (rk === 'highway') line(TP - 5.3, 0.8, 'rgba(255,255,255,0.25)', true); }
  if (l === 1) {
    line(0, 1, W, true);
    if (median) { g.fillStyle = rk === 'highway' ? '#8d8a83' : '#cfc8b5'; vert ? g.fillRect(X + TP - 4, Y, 4, TP) : g.fillRect(X, Y + TP - 4, TP, 4); }
    else if (rk === 'residential') line(TP - 1, 1.4, W, true);
    else line(TP - 2.2, 1.2, YL, false);
  }
  if (l === 2) {
    if (median) { g.fillStyle = rk === 'highway' ? '#8d8a83' : '#cfc8b5'; vert ? g.fillRect(X, Y, 4, TP) : g.fillRect(X, Y, TP, 4); }
    else if (rk !== 'residential') line(1, 1.2, YL, false);
    line(TP - 1, 1, W, true);
  }
  // пешеходный переход у перекрёстка
  const nA = vert ? [tx, ty - 1] : [tx - 1, ty], nB = vert ? [tx, ty + 1] : [tx + 1, ty];
  const inter = ([a, b]) => vRoadAt(a, b) >= 0 && hRoadAt(a, b) >= 0;
  const zA = inter(nA), zB = inter(nB);
  if (zA || zB) {
    g.fillStyle = 'rgba(240,240,240,0.85)';
    const o = zA ? 3 : TP - 13;
    for (let i = 0; i < 6; i++) vert ? g.fillRect(X + 2 + i * 5.2, Y + o, 3, 10) : g.fillRect(X + o, Y + 2 + i * 5.2, 10, 3);
    // стоп-линия перед переходом на своей полосе
    const incoming = vert ? (zB ? l < 2 : l >= 2) : (zB ? l >= 2 : l < 2);
    if (incoming) { g.fillStyle = 'rgba(250,250,250,0.9)'; const s = zA ? 15 : TP - 17; vert ? g.fillRect(X, Y + s, TP, 2) : g.fillRect(X + s, Y, 2, TP); }
  }
}

/* =====================================================================
   3D: частные дома, склады, мосты, фонтаны (вызывается из buildStatic)
   ===================================================================== */
function drawSmallBuilding(B, b) {
  const cx = (b.x + b.w / 2) * S, cz = (b.y + b.h / 2) * S, w = b.w * S, d = b.h * S, h = b.h3d;
  const wallC = col(b.roof), T = TILE * S;
  if (b.style === 'house') {
    const roofC = col(b.roofTile || '#7a2e22'), frame = col('#f4f1ea'), glass = C.glass;
    // дом занимает 2×2 клетки: сам дом поменьше, вокруг — садик с забором
    const hw = w * 0.62, hd = d * 0.6, hx = cx, hz = cz - d * 0.08;
    B.push(cx, 0.06, cz, w, 0.12, d, 0, col('#4f9a3e'));                     // газон
    B.push(hx, h / 2, hz, hw, h, hd, 0, wallC, 0, 1);
    B.push(hx, 0.3, hz, hw + 0.3, 0.6, hd + 0.3, 0, col('#8d8a84'));          // цоколь
    const along = hw >= hd, span = along ? hd : hw, len = along ? hw : hd;
    const rh = span * 0.42, half = span / 2, slope = Math.atan2(rh, half), sl = Math.hypot(rh, half) + 0.45;
    for (const s of [-1, 1]) {
      if (along) B.push(hx, h + rh / 2, hz + s * half / 2, len + 0.7, 0.2, sl, 0, roofC, 0, 0, 0, s * slope);
      else B.push(hx + s * half / 2, h + rh / 2, hz, len + 0.7, 0.2, sl, Math.PI / 2, roofC, 0, 0, 0, -s * slope);
    }
    // фронтон (под крышей) и труба
    B.push(hx, h + rh * 0.32, hz, along ? len : span * 0.5, rh * 0.62, along ? span * 0.5 : len, 0, wallC);
    B.push(hx + (along ? len * 0.28 : half * 0.45), h + rh * 0.85, hz + (along ? half * 0.45 : len * 0.28), 0.6, 1.8, 0.6, 0, col('#7b4a3a'));
    // дверь, крыльцо, окна с рамами
    B.push(hx, 1.05, hz + hd / 2 + 0.05, 1.0, 2.1, 0.1, 0, col('#5a3a24'));
    B.push(hx, 0.15, hz + hd / 2 + 0.8, 2.2, 0.3, 1.4, 0, col('#b9b4aa'));
    B.push(hx, 2.4, hz + hd / 2 + 0.7, 2.4, 0.12, 1.5, 0, roofC);
    for (const s of [-1, 1]) {
      for (const [px, pz, sx, sz] of [[hx + s * hw * 0.3, hz + hd / 2 + 0.04, 1.3, 0.06], [hx + s * hw * 0.3, hz - hd / 2 - 0.04, 1.3, 0.06], [hx + s * (hw / 2 + 0.04), hz, 0.06, 1.3]]) {
        B.push(px, 1.6, pz, sx + (sx > 0.1 ? 0.2 : 0.02), 1.4, sz + (sz > 0.1 ? 0.2 : 0.02), 0, frame);
        B.push(px, 1.6, pz, sx, 1.15, sz, 0, glass, 0, 4);
      }
    }
    // забор и почтовый ящик
    const fc = col('#f0ece4');
    for (const s of [-1, 1]) {
      B.push(cx, 0.45, cz + s * (d / 2 - 0.1), w, 0.9, 0.08, 0, fc);
      B.push(cx + s * (w / 2 - 0.1), 0.45, cz, 0.08, 0.9, d, 0, fc);
    }
    B.push(cx + w * 0.3, 0.6, cz + d / 2 - 0.3, 0.3, 0.3, 0.5, 0, col('#c23a3a'));
    return;
  }
  // склад: гофрированные стены, ворота к площадке, рампа, контейнеры
  const dark = col(shade(b.roof, -30));
  B.push(cx, h / 2, cz, w, h, d, 0, wallC, 0, 1);
  for (let x = -w / 2 + 1; x < w / 2; x += 2) for (const s of [-1, 1]) B.push(cx + x, h / 2, cz + s * (d / 2 + 0.06), 0.18, h, 0.12, 0, dark);
  B.push(cx, h + 0.35, cz, w + 0.5, 0.7, d + 0.5, 0, dark);
  for (let x = -w / 2 + 3; x < w / 2 - 2; x += 6) B.push(cx + x, h + 0.75, cz, 1.4, 0.2, d * 0.8, 0, C.glass, 0, 4);   // световые фонари на крыше
  const nDoors = Math.max(2, Math.floor(w / 9));
  for (let i = 0; i < nDoors; i++) {
    const x = cx - w / 2 + w * (i + 0.5) / nDoors;
    B.push(x, 2.3, cz + d / 2 + 0.08, 3.6, 4.6, 0.1, 0, col('#c9c9c2'));
    for (let y = 0.5; y < 4.6; y += 0.5) B.push(x, y, cz + d / 2 + 0.14, 3.6, 0.05, 0.04, 0, col('#9a9a94'));
    B.push(x, 0.6, cz + d / 2 + 1.2, 4, 1.2, 2.2, 0, col('#a8a49c'));
    B.push(x + 2.1, 4.9, cz + d / 2 + 0.3, 0.4, 0.25, 0.4, 0, C.bulb, 1.4);
  }
  if (b.neon) B.push(cx, h - 1.3, cz + d / 2 + 0.15, w * 0.4, 1.2, 0.1, 0, col(b.neon), 1.6);
  const cols = ['#c23a2a', '#2a6ac2', '#2a9a4a', '#d8a020', '#6a6a72'];
  for (const s of [-1, 1]) if (Math.random() < 0.8) {
    const x = cx + s * w * 0.28, z = cz + d / 2 + T * 1.8, cc = col(choice(cols));
    B.push(x, 1.3, z, 6, 2.6, 2.4, 0, cc);
    for (let k = -2; k <= 2; k++) B.push(x + k * 1.2, 1.3, z, 0.08, 2.6, 2.46, 0, col(shade(choice(cols), -40)));
    if (Math.random() < 0.5) B.push(x, 3.9, z, 6, 2.6, 2.4, 0, col(choice(cols)));
  }
}

// Мосты: настил с разметкой, перила, опоры в воде, фонари, у больших — пилоны с тросами или арка
function bridgeStatic(B) {
  const T = TILE * S;
  const asphalt = col('#3a3b40'), girder = col('#b9b6ae'), rail = col('#d8d8dc'), steel = col('#c0392b');
  for (const br of BRIDGES) {
    const X = br.ax === 'x';
    const len = br.a1 - br.a0 + 1, mid = br.b + ROAD_W / 2;
    const P = (al, ac, y) => X ? [al * T, y, ac * T] : [ac * T, y, al * T];
    const yaw = X ? 0 : Math.PI / 2;
    const hAt = al => X ? groundH(al * TILE, mid * TILE) : groundH(mid * TILE, al * TILE);
    const towerCol = br.style === 'suspension' ? (br.b === 61 ? col('#d4553a') : col('#e8e4dc')) : girder;
    for (let t = br.a0 - 0.5; t <= br.a1 + 1; t += 0.5) {
      const al = t + 0.25, h = hAt(al), pitch = Math.atan2(hAt(al + 0.3) - hAt(al - 0.3), 0.6 * T);
      const p = P(al, mid, h - 0.45);
      B.push(p[0], p[1], p[2], T * 0.52, 0.9, ROAD_W * T + 3.2, yaw, asphalt, 0, 0, pitch);         // настил
      const g = P(al, mid, h - 1.3);
      B.push(g[0], g[1], g[2], T * 0.52, 0.9, ROAD_W * T + 2.4, yaw, girder, 0, 0, pitch);          // балка снизу
      // тротуары и перила
      for (const s of [-1, 1]) {
        const ac = mid + s * (ROAD_W / 2 + 0.15);
        const sw = P(al, ac, h + 0.12);
        B.push(sw[0], sw[1], sw[2], T * 0.52, 0.25, 1.2, yaw, girder, 0, 0, pitch);
        const r = P(al, mid + s * (ROAD_W / 2 + 0.3), h + 0.75);
        B.push(r[0], r[1], r[2], T * 0.52, 0.1, 0.12, yaw, rail, 0, 0, pitch);
        const r2 = P(al, mid + s * (ROAD_W / 2 + 0.3), h + 0.45);
        B.push(r2[0], r2[1], r2[2], T * 0.08, 0.6, 0.1, yaw, rail, 0, 0, pitch);
      }
      // разметка: двойная жёлтая по центру и пунктир между полосами
      const ym = P(al, mid, h + 0.02);
      for (const o of [-0.12, 0.12]) { const q = P(al, mid + o / T, h + 0.02); B.push(q[0], q[1], q[2], T * 0.5, 0.03, 0.12, yaw, col('#e8c23a'), 0, 0, pitch); }
      if (Math.floor(t * 2) % 3 === 0) for (const o of [-1, 1]) { const q = P(al, mid + o, h + 0.02); B.push(q[0], q[1], q[2], T * 0.45, 0.03, 0.12, yaw, col('#eeeeee'), 0, 0, pitch); }
      // опоры в воду
      if (Math.round(t * 2) % 12 === 0 && t > br.a0 && t < br.a1) for (const s of [-1, 1]) {
        const top = h - 1.7, bot = -4;
        const q = P(al, mid + s * 1.3, (top + bot) / 2);
        B.push(q[0], q[1], q[2], 2.2, top - bot, 2.2, yaw, girder);
      }
      // фонари на мосту
      if (Math.round(t * 2) % 10 === 5) for (const s of [-1, 1]) {
        const q = P(al, mid + s * (ROAD_W / 2 + 0.25), h + 3.2);
        B.push(q[0], q[1], q[2], 0.18, 6, 0.18, 0, C.lampPole);
        const lq = P(al, mid + s * (ROAD_W / 2 - 0.1), h + 6.1);
        B.push(lq[0], lq[1], lq[2], 0.9, 0.2, 0.9, 0, C.lampPole);
        B.push(lq[0], lq[1] - 0.15, lq[2], 0.55, 0.1, 0.55, 0, C.bulb, 1.6);
      }
    }
    // висячий мост: два пилона и провисающие тросы с подвесками
    if (br.style === 'suspension') {
      const t1 = br.a0 + len * 0.27, t2 = br.a0 + len * 0.73, H = 34;
      for (const tt of [t1, t2]) {
        const h = hAt(tt);
        for (const s of [-1, 1]) {
          const q = P(tt, mid + s * (ROAD_W / 2 + 0.55), (h + H) / 2 - 2);
          B.push(q[0], q[1], q[2], 2.0, h + H + 4, 1.6, yaw, towerCol);
        }
        for (const y of [h + 9, h + H - 4, h + H]) { const q = P(tt, mid, y); B.push(q[0], q[1], q[2], 1.6, 1.4, ROAD_W * T + 6, yaw, towerCol); }
        const q = P(tt, mid, h + H + 1.2); B.push(q[0], q[1], q[2], 0.6, 0.6, 0.6, 0, C.red, 2.5);
      }
      // трос: якорь у начала — пилон — провис — пилон — якорь в конце
      const cableY = al => {
        const top = hAt(t1) + H - 1;
        if (al <= t1) return hAt(br.a0) + 2 + (top - hAt(br.a0) - 2) * Math.pow((al - br.a0) / (t1 - br.a0), 1.3);
        if (al >= t2) return hAt(br.a1) + 2 + (top - hAt(br.a1) - 2) * Math.pow((br.a1 + 1 - al) / (br.a1 + 1 - t2), 1.3);
        const u = (al - t1) / (t2 - t1);
        return top - (top - hAt((t1 + t2) / 2) - 2.5) * (1 - Math.pow(2 * u - 1, 2));
      };
      for (const s of [-1, 1]) {
        const ac = mid + s * (ROAD_W / 2 + 0.55);
        for (let al = br.a0; al < br.a1 + 1; al += 0.5) {
          const y0 = cableY(al), y1 = cableY(al + 0.5), c0 = P(al + 0.25, ac, (y0 + y1) / 2);
          const pitch = Math.atan2(y1 - y0, 0.5 * T), L = Math.hypot(y1 - y0, 0.5 * T);
          B.push(c0[0], c0[1], c0[2], L + 0.1, 0.4, 0.4, yaw, towerCol, 0, 0, pitch);
          if (Math.round(al * 2) % 2 === 0 && Math.abs(al - t1) > 0.6 && Math.abs(al - t2) > 0.6) {
            const h = hAt(al), hy = (y0 + h) / 2, hq = P(al, ac, hy);
            if (y0 - h > 1.2) B.push(hq[0], hq[1], hq[2], 0.1, y0 - h, 0.1, 0, rail);
          }
        }
      }
    }
    // арочный мост: две красные стальные арки над дорогой
    if (br.style === 'arch') {
      const A0 = br.a0 + 1.5, A1 = br.a1 - 0.5, AH = 18;
      for (const s of [-1, 1]) {
        const ac = mid + s * (ROAD_W / 2 + 0.5);
        for (let al = A0; al < A1; al += 0.5) {
          const u0 = (al - A0) / (A1 - A0), u1 = (al + 0.5 - A0) / (A1 - A0);
          const y0 = hAt(al) + AH * Math.sin(Math.PI * u0), y1 = hAt(al + 0.5) + AH * Math.sin(Math.PI * u1);
          const c0 = P(al + 0.25, ac, (y0 + y1) / 2);
          B.push(c0[0], c0[1], c0[2], Math.hypot(y1 - y0, 0.5 * T) + 0.15, 1.1, 0.9, yaw, steel, 0, 0, Math.atan2(y1 - y0, 0.5 * T));
          if (Math.round(al * 2) % 3 === 0) { const h = hAt(al), q = P(al, ac, (y0 + h) / 2); if (y0 - h > 1) B.push(q[0], q[1], q[2], 0.14, y0 - h, 0.14, 0, steel); }
        }
      }
      for (let al = A0 + 3; al < A1 - 3; al += 3) {
        const u = (al - A0) / (A1 - A0), y = hAt(al) + AH * Math.sin(Math.PI * u);
        if (y - hAt(al) > 6) { const q = P(al, mid, y); B.push(q[0], q[1], q[2], 0.5, 0.5, ROAD_W * T + 1, yaw, steel); }
      }
    }
  }
}

function fountainStatic(B) {
  const stone = col('#d9d2c3'), water = col('#4fb6e8');
  for (const f of fountains) {
    const x = f.x * S, z = f.y * S;
    addObstacle(f.x, f.y, 40);
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * Math.PI * 2;
      B.push(x + Math.cos(a) * 3.2, 0.4, z + Math.sin(a) * 3.2, 1.75, 0.8, 0.5, a + Math.PI / 2, stone);
    }
    B.push(x, 0.5, z, 6.2, 0.1, 6.2, 0, water, 0.25, 4);
    B.push(x, 1.2, z, 0.8, 2.4, 0.8, 0, stone);
    B.push(x, 2.45, z, 2.4, 0.25, 2.4, 0.4, stone);
    B.push(x, 2.6, z, 2.1, 0.08, 2.1, 0.4, water, 0.3, 4);
    B.push(x, 3.3, z, 0.3, 1.4, 0.3, 0, stone);
  }
}

/* =====================================================================
   СВЕТОФОРЫ — на каждом перекрёстке с 3–4 направлениями.
   Цикл 24 с: по горизонтали зелёный 9 с, жёлтый 2, все красные 1;
   потом так же по вертикали. У каждого перекрёстка свой сдвиг.
   ===================================================================== */
const LIGHTS = [];
let lightGrid = null;
const LIGHT_CYCLE = 24;
function buildTrafficLights() {
  LIGHTS.length = 0;
  lightGrid = new Int32Array(MAP_SIZE * MAP_SIZE).fill(-1);
  const seen = new Set();
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    const i = tIdx(tx, ty), vs = vroad[i], hs = hroad[i];
    if (vs < 0 || hs < 0) continue;
    const key = vs * 1000 + hs;
    if (seen.has(key)) continue;
    seen.add(key);
    const arm = {
      w: hRoadAt(vs - 1, hs + 1) === hs, e: hRoadAt(vs + ROAD_W, hs + 1) === hs,
      n: vRoadAt(vs + 1, hs - 1) === vs, s: vRoadAt(vs + 1, hs + ROAD_W) === vs
    };
    const cnt = arm.w + arm.e + arm.n + arm.s;
    if (cnt < 3 || map[tIdx(vs + 1, hs + 1)] === T_BRIDGE) continue;
    const id = LIGHTS.length;
    LIGHTS.push({ vs, hs, arm, off: ((vs * 7 + hs * 13) % LIGHT_CYCLE) });
    for (let dy = 0; dy < ROAD_W; dy++) for (let dx = 0; dx < ROAD_W; dx++) lightGrid[tIdx(vs + dx, hs + dy)] = id;
  }
}
// сигнал для оси движения: 'g' зелёный, 'y' жёлтый, 'r' красный
function lightFor(L, horiz) {
  const t = ((typeof time === 'number' ? time : 0) + L.off) % LIGHT_CYCLE;
  if (horiz) return t < 9 ? 'g' : t < 11 ? 'y' : 'r';
  return t >= 12 && t < 21 ? 'g' : t >= 21 && t < 23 ? 'y' : 'r';
}
function lightAtTile(tx, ty) { return inMap(tx, ty) && lightGrid ? lightGrid[tIdx(tx, ty)] : -1; }
// Расстояние (px) от бампера до стоп-линии, если впереди красный; иначе null
function redLightAhead(c) {
  if (!lightGrid) return null;
  const dv = DIRS[c.dir], front = c.T.len / 2;
  if (lightAtTile(Math.floor(c.x / TILE), Math.floor(c.y / TILE)) >= 0) return null;   // уже на перекрёстке — проезжаем
  const fx = c.x + dv.x * front, fy = c.y + dv.y * front;
  for (let d = 6; d <= 170; d += 16) {
    const id = lightAtTile(Math.floor((fx + dv.x * d) / TILE), Math.floor((fy + dv.y * d) / TILE));
    if (id < 0) continue;
    const L = LIGHTS[id], horiz = c.dir === 0 || c.dir === 2;
    const st = lightFor(L, horiz);
    let gap;
    if (c.dir === 0) gap = L.vs * TILE - fx; else if (c.dir === 2) gap = fx - (L.vs + ROAD_W) * TILE;
    else if (c.dir === 1) gap = L.hs * TILE - fy; else gap = fy - (L.hs + ROAD_W) * TILE;
    gap -= 14;   // стоп-линия перед переходом
    if (st === 'g') return null;
    if (st === 'y' && gap < 30) return null;   // уже не успеть остановиться — проезжаем
    return Math.max(0, gap);
  }
  return null;
}

// Позиции светофоров: для каждого въезда — столб на ближнем правом углу и стрела над полосами
function lightPoles(L) {
  const { vs, hs, arm } = L, res = [], o = 0.35;
  // dir: куда едут машины, которых регулирует этот столб
  if (arm.w) res.push({ dir: 0, px: vs - o, py: hs + ROAD_W + o, ex: vs - o, ey: hs + 2.1, face: Math.PI });
  if (arm.e) res.push({ dir: 2, px: vs + ROAD_W + o, py: hs - o, ex: vs + ROAD_W + o, ey: hs + 1.9, face: 0 });
  if (arm.n) res.push({ dir: 1, px: vs - o, py: hs - o, ex: vs + 1.9, ey: hs - o, face: -Math.PI / 2 });
  if (arm.s) res.push({ dir: 3, px: vs + ROAD_W + o, py: hs + ROAD_W + o, ex: vs + 2.1, ey: hs + ROAD_W + o, face: Math.PI / 2 });
  return res;
}
const LIGHT_H = 5.6;
function trafficLightStatic(B) {
  const pole = col('#2a2d33'), box = col('#15171b'), back = col('#c9a227');
  const T = TILE * S;
  for (const L of LIGHTS) for (const p of lightPoles(L)) {
    const x = p.px * T, z = p.py * T, ex = p.ex * T, ez = p.ey * T;
    B.push(x, 0.15, z, 0.6, 0.3, 0.6, 0, pole);                   // основание
    B.push(x, LIGHT_H / 2, z, 0.22, LIGHT_H, 0.22, 0, pole);       // столб
    const ax = (x + ex) / 2, az = (z + ez) / 2, len = Math.hypot(ex - x, ez - z);
    B.push(ax, LIGHT_H - 0.1, az, Math.abs(ex - x) + 0.16, 0.14, Math.abs(ez - z) + 0.16, 0, pole);   // стрела
    // секция над полосами и маленькая на столбе
    const fx = Math.cos(p.face), fz = Math.sin(p.face);
    for (const [hx, hz, hy] of [[ex, ez, LIGHT_H - 0.75], [x + fx * 0.25, z + fz * 0.25, 3.0]]) {
      B.push(hx, hy, hz, 0.46, 1.3, 0.46, 0, box);
      B.push(hx - fx * 0.24, hy, hz - fz * 0.24, Math.abs(fz) * 0.6 + 0.05, 1.45, Math.abs(fx) * 0.6 + 0.05, 0, back);   // жёлтая рамка-экран сзади
    }
    // кнопка перехода
    B.push(x - fz * 0.18, 1.1, z + fx * 0.18, 0.12, 0.2, 0.12, 0, col('#e8e2cc'));
    addObstacle(p.px * TILE, p.py * TILE, 7);
  }
}
const LIGHT_COLS = { r: [1, 0.12, 0.08], y: [1, 0.72, 0.05], g: [0.1, 1, 0.35] };
const LIGHT_OFF = [0.16, 0.16, 0.17];
function trafficLightDynamic(D, SP, nearFn) {
  const T = TILE * S;
  for (const L of LIGHTS) {
    if (!nearFn((L.vs + 2) * TILE, (L.hs + 2) * TILE, 1700)) continue;
    for (const p of lightPoles(L)) {
      const st = lightFor(L, p.dir === 0 || p.dir === 2);
      const fx = Math.cos(p.face), fz = Math.sin(p.face);
      const x = p.px * T, z = p.py * T, ex = p.ex * T, ez = p.ey * T;
      for (const [hx, hz, hy, big] of [[ex, ez, LIGHT_H - 0.75, 1], [x + fx * 0.25, z + fz * 0.25, 3.0, 0]]) {
        ['r', 'y', 'g'].forEach((k, j) => {
          const on = st === k, cc = on ? LIGHT_COLS[k] : LIGHT_OFF;
          const ly = hy + 0.4 - j * 0.4;
          D.push(hx + fx * 0.24, ly, hz + fz * 0.24, 0.26, 0.26, 0.26, 0, cc, on ? 3 : 0);
          if (on && big) SP.push(hx + fx * 0.4, ly, hz + fz * 0.4, 1.3, cc[0], cc[1], cc[2], 0.55, 0, 3);
        });
      }
    }
  }
}

/* =====================================================================
   ФОРМЫ ЗДАНИЙ — не только коробки:
   stepped — ступенчатая башня, podium — башня на подиуме, L — Г-образный дом,
   twin — башни-близнецы, round — круглая стеклянная башня, court — дом-«П» с двором
   ===================================================================== */
function assignShapes() {
  for (const b of buildings) {
    if (b.icon || b.label || b.shape || !['glass', 'office', 'deco', 'apart', 'brick'].includes(b.style)) continue;
    const tw = Math.round((b.w + 6) / TILE), th = Math.round((b.h + 6) / TILE), big = tw >= 3 && th >= 3;
    const r = Math.random();
    let s = 'box';
    if (b.h3d > 45 && big) s = r < 0.25 ? 'round' : r < 0.45 ? 'twin' : r < 0.7 ? 'stepped' : r < 0.9 ? 'podium' : 'box';
    else if (b.h3d > 22 && big) s = r < 0.3 ? 'stepped' : r < 0.55 ? 'podium' : r < 0.75 ? 'L' : 'box';
    else if (big) s = b.style === 'apart' && r < 0.4 ? 'court' : r < 0.35 ? 'L' : r < 0.45 ? 'stepped' : 'box';
    else if (tw >= 2 && th >= 2 && r < 0.25) s = 'L';
    b.shape = s;
    b.flip = randInt(0, 3);
  }
}

// Одна «секция» здания: объём, полосы окон, карниз
function bldMass(B, b, cx, cz, w, d, y0, y1, c, rim, glass) {
  if (y1 - y0 < 0.5 || w < 0.5 || d < 0.5) return;
  if (glass) {
    B.push(cx, (y0 + y1) / 2, cz, w, y1 - y0, d, 0, c, 0, 4);
    const nx = Math.max(2, Math.round(w / 3)), nz = Math.max(2, Math.round(d / 3));
    for (let i = 1; i < nx; i++) B.push(cx - w / 2 + w * i / nx, (y0 + y1) / 2, cz, 0.12, y1 - y0, d + 0.06, 0, rim);
    for (let i = 1; i < nz; i++) B.push(cx, (y0 + y1) / 2, cz - d / 2 + d * i / nz, w + 0.06, y1 - y0, 0.12, 0, rim);
    for (let yy = y0 + 6.6; yy < y1 - 1; yy += 6.6) B.push(cx, yy, cz, w + 0.08, 0.18, d + 0.08, 0, rim);
  } else {
    B.push(cx, (y0 + y1) / 2, cz, w, y1 - y0, d, 0, c, 0, 1 + Math.random());
    if (b.style === 'office') for (let yy = Math.max(4, y0) + 1.65; yy < y1 - 1.5; yy += 3.3) B.push(cx, yy, cz, w + 0.08, 1.8, d + 0.08, 0, C.glass, 0, 4);
    else for (let yy = y0 + 6.6; yy < y1 - 2; yy += 6.6) B.push(cx, yy, cz, w + 0.14, 0.14, d + 0.14, 0, rim);
  }
  B.push(cx, y1 + 0.25, cz, w + 0.4, 0.5, d + 0.4, 0, rim);
}
// круглая башня: стены из 16 граней + кольца-перекрытия
function bldRound(B, cx, cz, r, y0, y1, c, rim) {
  const N = 16, side = 2 * r * Math.tan(Math.PI / N) + 0.08;
  for (let i = 0; i < N; i++) {
    const a = i / N * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    B.push(cx + ca * (r - 0.4), (y0 + y1) / 2, cz + sa * (r - 0.4), 0.8, y1 - y0, side, a, c, 0, 4);
    for (let yy = y0 + 6.6; yy < y1 - 1; yy += 6.6) B.push(cx + ca * (r + 0.02), yy, cz + sa * (r + 0.02), 0.16, 0.2, side + 0.05, a, rim);
    B.push(cx + ca * (r - 0.2), y1 + 0.3, cz + sa * (r - 0.2), 0.6, 0.6, side + 0.1, a, rim);
  }
  for (let i = 0; i < 4; i++) B.push(cx, y1 - 0.2, cz, r * 1.85, 0.4, r * 0.8, i * Math.PI / 4, rim);   // крыша
}
function drawShapedBuilding(B, b) {
  const cx = (b.x + b.w / 2) * S, cz = (b.y + b.h / 2) * S, w = b.w * S, d = b.h * S, h = b.h3d;
  const c = b.style === 'glass' ? col(choice(['#2a4a66', '#1f3d4f', '#3a5570', '#28465a', '#4a5a6a'])) : col(b.roof);
  const rim = col(b.edge), glass = b.style === 'glass';
  const sx = b.flip & 1 ? -1 : 1, sz = b.flip & 2 ? -1 : 1;
  let roofH = h, crown = null;
  switch (b.shape) {
    case 'stepped': {
      const t = [[1, 0, 0.45], [0.78, 0.45, 0.78], [0.56, 0.78, 1]];
      for (const [k, a0, a1] of t) bldMass(B, b, cx, cz, w * k, d * k, h * a0, h * a1, c, rim, glass);
      crown = [w * 0.4, d * 0.4];
      break;
    }
    case 'podium': {
      const ph = Math.min(12, h * 0.28);
      bldMass(B, b, cx, cz, w, d, 0, ph, col(b.roof), rim, false);
      const kw = 0.58, kd = 0.58, ox = sx * w * 0.14, oz = sz * d * 0.14;
      bldMass(B, b, cx + ox, cz + oz, w * kw, d * kd, ph, h, c, rim, glass);
      // сад на крыше подиума
      B.push(cx - ox * 1.9, ph + 0.6, cz - oz * 1.9, w * 0.3, 0.3, d * 0.3, 0, col('#4f8f3e'));
      crown = [w * kw * 0.5, d * kd * 0.5, cx + ox, cz + oz];
      break;
    }
    case 'L': {
      // длинное крыло во всю ширину и крыло поуже во всю глубину
      const h2 = h * rand(0.55, 0.9);
      bldMass(B, b, cx, cz + sz * d * 0.25, w, d * 0.5, 0, h, c, rim, glass);
      bldMass(B, b, cx + sx * w * 0.25, cz - sz * d * 0.25, w * 0.5, d * 0.5, 0, h2, c, rim, glass);
      // двор: газон и скамейки
      B.push(cx - sx * w * 0.25, 0.08, cz - sz * d * 0.25, w * 0.48, 0.16, d * 0.48, 0, col('#5a9a48'));
      B.push(cx - sx * w * 0.25, 0.9, cz - sz * d * 0.25, 0.8, 1.8, 0.8, 0, col('#d9d2c3'));
      crown = null; roofH = h;
      break;
    }
    case 'court': {
      // дом буквой «П» с зелёным двором
      const t = Math.min(w, d) * 0.32;
      bldMass(B, b, cx, cz + sz * (d / 2 - t / 2), w, t, 0, h, c, rim, false);
      bldMass(B, b, cx - w / 2 + t / 2, cz - sz * t / 2, t, d - t, 0, h, c, rim, false);
      bldMass(B, b, cx + w / 2 - t / 2, cz - sz * t / 2, t, d - t, 0, h, c, rim, false);
      B.push(cx, 0.08, cz - sz * t / 2, w - 2 * t, 0.16, d - t, 0, col('#5a9a48'));
      for (let i = 0; i < 3; i++) B.push(cx + (i - 1) * (w - 2 * t) * 0.3, 1.6, cz - sz * t / 2, 1.2, 3.2, 1.2, 0, col('#2f6b2a'));
      break;
    }
    case 'twin': {
      const ph = Math.min(10, h * 0.2);
      bldMass(B, b, cx, cz, w, d, 0, ph, col(b.roof), rim, false);
      const tw = w * 0.4, td = d * 0.62;
      bldMass(B, b, cx - w * 0.26, cz, tw, td, ph, h, c, rim, glass);
      bldMass(B, b, cx + w * 0.26, cz, tw, td, ph, h * 0.86, c, rim, glass);
      // переход между башнями
      B.push(cx, h * 0.62, cz, w * 0.14, 3.2, td * 0.4, 0, glass ? c : C.glass, 0, 4);
      B.push(cx, h * 0.62 + 1.7, cz, w * 0.16, 0.25, td * 0.44, 0, rim);
      for (const [x, hh] of [[cx - w * 0.26, h], [cx + w * 0.26, h * 0.86]]) {
        B.push(x, hh + 4.5, cz, 0.3, 9, 0.3, 0, C.grey);
        B.push(x, hh + 9.2, cz, 0.4, 0.4, 0.4, 0, C.red, 2.5);
      }
      break;
    }
    case 'round': {
      const r = Math.min(w, d) / 2 * 0.95;
      bldMass(B, b, cx, cz, w, d, 0, 5.5, col(b.roof), rim, false);     // подиум
      bldRound(B, cx, cz, r * 0.9, 5.5, h, c, rim);
      bldRound(B, cx, cz, r * 0.62, h, h + 6, c, rim);
      B.push(cx, h + 6.6, cz, r * 0.9, 0.3, r * 0.9, 0.785, col(b.neon || '#bfefff'), 1.8);
      B.push(cx, h + 12, cz, 0.3, 11, 0.3, 0, C.grey);
      B.push(cx, h + 17.6, cz, 0.4, 0.4, 0.4, 0, C.red, 2.5);
      break;
    }
  }
  if (crown) {
    const [cw, cd, ccx = cx, ccz = cz] = crown;
    B.push(ccx, roofH + 1.4, ccz, cw, 2.2, cd, 0, rim);
    B.push(ccx, roofH + 2.6, ccz, cw * 1.03, 0.25, cd * 1.03, 0, col(b.neon || '#ffe7a0'), 1.6);
    if (roofH > 40) { B.push(ccx, roofH + 8, ccz, 0.25, 10, 0.25, 0, C.grey); B.push(ccx, roofH + 13.2, ccz, 0.35, 0.35, 0.35, 0, C.red, 2.5); }
  }
  // первый этаж: витрины по периметру участка (кроме двора)
  if (b.shape !== 'L' && b.shape !== 'court') {
    B.push(cx, 1.45, cz, w + 0.08, 2.5, d + 0.08, 0, C.glass, 0, 4);
    B.push(cx, 2.95, cz, w + 0.3, 0.32, d + 0.3, 0, rim);
  }
  if (b.neon) {
    const nc = col(b.neon);
    B.push(cx, 3.2, cz - d / 2 - 0.06, w + 0.1, 0.22, 0.12, 0, nc, 1.6);
    B.push(cx, 3.2, cz + d / 2 + 0.06, w + 0.1, 0.22, 0.12, 0, nc, 1.6);
  }
}

/* =====================================================================
   ВИДЫ ДОРОГ
   highway — кольцевая и трассы: светлый бетон, жёлтые края, отбойник посередине
   avenue  — главные проспекты делового центра: разделительная полоса с деревьями
   boulevard — бульвары курорта: тёплый асфальт и пальмы посередине
   old     — старый город: тёмный асфальт с заплатками
   residential — пригород: светлый асфальт, белая пунктирная осевая
   street  — обычная улица
   ===================================================================== */
function cityRoadMajor(C, b, vert) {
  const o = vert ? C.x0 : C.y0, i = Math.round((b - o) / CITY_P), n = vert ? C.nbx : C.nby;
  return i % 3 === 0 && i > 0 && i < n;
}
function roadKindAt(tx, ty) {
  const vs = vRoadAt(tx, ty), hs = hRoadAt(tx, ty);
  const C = cityAt(tx, ty);
  if (!C) return 'highway';
  const major = vs >= 0 && hs < 0 ? cityRoadMajor(C, vs, true) : hs >= 0 && vs < 0 ? cityRoadMajor(C, hs, false) : false;
  if (C.kind === 'old') return 'old';
  if (C.kind === 'business') return major ? 'avenue' : 'street';
  if (C.kind === 'resort') return major ? 'boulevard' : 'street';
  return 'residential';
}
const ROAD_COLORS = { highway: '#4b4c51', avenue: '#2e2f35', boulevard: '#4a4044', old: '#37363a', residential: '#48484c', street: '#3c3c42' };

const MEDIANS = [];
function buildMedians() {
  MEDIANS.length = 0;
  const isInter = (x, y) => vRoadAt(x, y) >= 0 && hRoadAt(x, y) >= 0;
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    if (map[tIdx(tx, ty)] !== T_ROAD || isInter(tx, ty) || (typeof overpassAtTile === 'function' && overpassAtTile(tx, ty))) continue;
    const vs = vRoadAt(tx, ty), hs = hRoadAt(tx, ty);
    const vert = vs >= 0;
    if ((vert ? tx - vs : ty - hs) !== 1) continue;            // осевая — между 2-й и 3-й клеткой
    // у перекрёстка разделителя нет: там поворачивают налево
    if (vert ? (isInter(tx, ty - 1) || isInter(tx, ty + 1)) : (isInter(tx - 1, ty) || isInter(tx + 1, ty))) continue;
    const kind = roadKindAt(tx, ty);
    if (kind !== 'highway' && kind !== 'avenue' && kind !== 'boulevard') continue;
    const m = { x: vert ? (vs + 2) * TILE : (tx + 0.5) * TILE, y: vert ? (ty + 0.5) * TILE : (hs + 2) * TILE, vert, kind, k: vert ? ty : tx };
    MEDIANS.push(m);
    if (kind !== 'highway' && m.k % 2 === 0) trees.push({ x: m.x, y: m.y, r: kind === 'boulevard' ? 15 : 13, c: kind === 'boulevard' ? '#3a7a30' : '#2f6b2a', median: true });
  }
}
function medianStatic(B) {
  const T = TILE * S, concrete = col('#b9b6ae'), cap = col('#d8d4ca'), curb = col('#d6cfbd'), green = col('#5a9a48'), stripe = col('#f2c21a');
  for (const m of MEDIANS) {
    const x = m.x * S, z = m.y * S, L = T + 0.02;
    const sx = (a, b) => m.vert ? a : b;
    if (m.kind === 'highway') {
      // бетонный отбойник «нью-джерси»
      B.push(x, 0.28, z, sx(0.75, L), 0.56, sx(L, 0.75), 0, concrete);
      B.push(x, 0.72, z, sx(0.34, L), 0.4, sx(L, 0.34), 0, concrete);
      B.push(x, 0.95, z, sx(0.4, L), 0.08, sx(L, 0.4), 0, cap);
      if (m.k % 3 === 0) B.push(x, 0.6, z, sx(0.8, 0.12), 0.18, sx(0.12, 0.8), 0, stripe, 0.6);   // катафот
      for (let i = -2; i <= 2; i++) addObstacle(m.x + (m.vert ? 0 : i * 13), m.y + (m.vert ? i * 13 : 0), 8);
    } else {
      // бордюр и газон разделительной полосы
      B.push(x, 0.12, z, sx(1.5, L), 0.24, sx(L, 1.5), 0, curb);
      B.push(x, 0.26, z, sx(1.2, L - 0.1), 0.08, sx(L - 0.1, 1.2), 0, green);
      if (m.k % 2 === 1) for (const s of [-0.3, 0.3]) B.push(x + (m.vert ? 0 : s * T), 0.55, z + (m.vert ? s * T : 0), 0.7, 0.6, 0.7, 0.785, col(m.kind === 'boulevard' ? '#c96fa0' : '#3f7d34'));   // кусты / цветы
    }
  }
}

/* =====================================================================
   ТОННЕЛЬ «ГОРНЫЙ» — кольцевая дорога проходит сквозь холм (запад кольца)
   ===================================================================== */
const TUNNELS = [];
const TUNNEL_CEIL = 7.0;
function hillHeight(t, tx, ty) {
  // поперёк: вершина над дорогой, к краям склон; вдоль: у порталов скалистая стенка
  const xc = t.b + 2, dx = tx + 0.5 - xc;
  const half = dx < 0 ? xc - t.x0 : t.x1 + 1 - xc;
  const kx = clamp(1 - (dx / half) * (dx / half), 0, 1);
  const along = Math.min(ty - t.a0, t.a1 + 1 - ty);
  const ky = clamp(0.62 + along / 10, 0, 1);
  const n = Math.sin(tx * 1.7 + ty * 0.9) * 0.9 + Math.sin(ty * 0.37) * 1.6;
  return Math.max(1.2, (t.H * Math.pow(kx, 0.6) + n) * ky);
}
function carveTunnels() {
  TUNNELS.length = 0;
  const t = { b: RING.a, a0: 292, a1: 340, x0: 213, x1: 231, H: 19, name: 'Тоннель «Горный»' };
  for (let ty = t.a0; ty <= t.a1; ty++) for (let tx = t.x0; tx <= t.x1; tx++) {
    if (!inMap(tx, ty)) continue;
    const i = tIdx(tx, ty);
    if (map[i] === T_ROAD || map[i] === T_WATER) continue;
    map[i] = T_BUILD;
    tileHeight[i] = Math.max(tileHeight[i], hillHeight(t, tx, ty));
  }
  TUNNELS.push(t);
}
// потолок тоннеля над точкой (или 0, если не в тоннеле)
function tunnelCeil(px, py) {
  const tx = px / TILE, ty = py / TILE;
  for (const t of TUNNELS) if (tx >= t.b && tx < t.b + ROAD_W && ty >= t.a0 && ty < t.a1 + 1) return TUNNEL_CEIL;
  return 0;
}
function tunnelAt(px, py) {
  const tx = px / TILE, ty = py / TILE;
  for (const t of TUNNELS) if (tx >= t.x0 - 0.5 && tx < t.x1 + 1.5 && ty >= t.a0 - 0.5 && ty < t.a1 + 1.5) return t;
  return null;
}
function tunnelStatic(B) {
  const T = TILE * S;
  const earth = col('#5f8a42'), rock = col('#9a9286'), grassC = [col('#4f8f3e'), col('#58983f'), col('#467f36')];
  const tileW = col('#e4e0d6'), band = col('#2a64a8'), ceil = col('#3a3a40'), lamp = col('#fff0c0'), conc = col('#b8b3a8'), dark = col('#1c1c20');
  for (const t of TUNNELS) {
    const x0 = t.b * T, x1 = (t.b + ROAD_W) * T, z0 = t.a0 * T, z1 = (t.a1 + 1) * T;
    // холм: столбики по пол-клетки, сверху трава
    for (let ty = t.a0; ty <= t.a1; ty++) for (let tx = t.x0; tx <= t.x1; tx++) for (let q = 0; q < 4; q++) {
      const fx = tx + (q & 1) * 0.5 + 0.25, fy = ty + (q >> 1) * 0.5 + 0.25;
      const h = hillHeight(t, fx - 0.25, fy - 0.25);
      const road = fx >= t.b && fx < t.b + ROAD_W;
      const yb = road ? TUNNEL_CEIL + 0.4 : 0;
      if (h - yb < 0.6) continue;
      const cx = fx * T, cz = fy * T;
      B.push(cx, (yb + h - 0.5) / 2, cz, T / 2 + 0.02, h - 0.5 - yb, T / 2 + 0.02, 0, (tx + ty + q) % 7 === 0 ? rock : earth);
      B.push(cx, h - 0.25, cz, T / 2 + 0.04, 0.5, T / 2 + 0.04, 0, grassC[(tx * 3 + ty + q) % 3]);
    }
    // ели на холме
    for (let k = 0; k < 46; k++) {
      const fx = rand(t.x0 + 0.5, t.x1 + 0.5), fy = rand(t.a0 + 1, t.a1);
      if (fx > t.b - 0.5 && fx < t.b + ROAD_W + 0.5) continue;
      const h = hillHeight(t, Math.floor(fx), Math.floor(fy)), x = fx * T, z = fy * T, s = rand(0.8, 1.3);
      B.push(x, h + 0.8 * s, z, 0.35, 1.6 * s, 0.35, 0, col('#5a4030'));
      for (let j = 0; j < 3; j++) B.push(x, h + (1.6 + j * 1.3) * s, z, (2.6 - j * 0.7) * s, 1.3 * s, (2.6 - j * 0.7) * s, j * 0.4, col(j % 2 ? '#2f5f2a' : '#285224'));
    }
    // стены тоннеля: кафель, синяя полоса, тротуарчик
    for (const [wx, s] of [[x0, -1], [x1, 1]]) {
      B.push(wx - s * 0.25, TUNNEL_CEIL / 2, (z0 + z1) / 2, 0.5, TUNNEL_CEIL, z1 - z0, 0, tileW, 0.45);   // кафель подсвечен лампами
      B.push(wx - s * 0.52, 1.5, (z0 + z1) / 2, 0.06, 0.5, z1 - z0, 0, band, 0.3);
      B.push(wx - s * 0.9, 0.12, (z0 + z1) / 2, 0.8, 0.24, z1 - z0, 0, conc);
    }
    // потолок и светильники вдоль полос
    B.push((x0 + x1) / 2, TUNNEL_CEIL + 0.2, (z0 + z1) / 2, x1 - x0 + 0.8, 0.4, z1 - z0, 0, ceil);
    for (let z = z0 + 1.5; z < z1 - 1; z += 2.6) for (const lx of [0.33, 0.67])
      B.push(x0 + (x1 - x0) * lx, TUNNEL_CEIL - 0.05, z, 0.5, 0.1, 1.6, 0, lamp, 2.4);
    // вентиляторы под потолком
    for (let z = z0 + 18; z < z1 - 10; z += 40) for (const lx of [0.3, 0.7]) {
      B.push(x0 + (x1 - x0) * lx, TUNNEL_CEIL - 0.7, z, 1.1, 1.1, 3.2, 0, col('#9aa0a6'));
      B.push(x0 + (x1 - x0) * lx, TUNNEL_CEIL - 0.7, z - 1.62, 0.9, 0.9, 0.05, 0, dark);
    }
    // порталы: бетонная рамка с козырьком и жёлто-чёрной полосой
    for (const [z, s] of [[z0, -1], [z1, 1]]) {
      B.push((x0 + x1) / 2, TUNNEL_CEIL + 1.6, z + s * 0.3, x1 - x0 + 3, 3.2, 0.9, 0, conc);
      for (const wx of [x0 - 0.9, x1 + 0.9]) B.push(wx, (TUNNEL_CEIL + 3.2) / 2, z + s * 0.3, 1.8, TUNNEL_CEIL + 3.2, 0.9, 0, conc);
      for (let i = 0; i < 10; i++) B.push(x0 + (x1 - x0) * (i + 0.5) / 10, TUNNEL_CEIL + 0.35, z + s * 0.8, (x1 - x0) / 10, 0.4, 0.1, 0, i % 2 ? dark : col('#f2c21a'), 0.3);
      B.push((x0 + x1) / 2, TUNNEL_CEIL + 2.2, z + s * 0.8, 9, 1.3, 0.12, 0, col('#1d6b3a'), 0.4);    // зелёное табло
      B.push((x0 + x1) / 2, TUNNEL_CEIL + 2.2, z + s * 0.86, 7.6, 0.25, 0.05, 0, col('#f4f4f4'), 0.8);
    }
  }
}

/* =====================================================================
   ЭСТАКАДА — улица Нью-Авроры поднимается над тремя перекрёстками.
   Два уровня: машины на эстакаде (lvl 1) и под ней (lvl 0) не мешают друг другу.
   ===================================================================== */
const OVERPASSES = [];
let SOLID_LVL = 0;                 // уровень того, кто сейчас двигается (для solidAt)
function buildOverpasses() {
  OVERPASSES.length = 0;
  const C = CITIES[1], k = 7, b = C.y0 + k * CITY_P;
  const vs = i => C.x0 + i * CITY_P;
  const op = { ax: 'x', b, a0: vs(2) + ROAD_W, a1: vs(6) - 1, H: 6.8, ramp: 7.6, cross: [vs(3), vs(4), vs(5)], name: 'Эстакада «Сити»' };
  // на перекрёстках под эстакадой остаётся только поперечная улица
  for (const v of op.cross) for (let ty = b; ty < b + ROAD_W; ty++) for (let tx = v; tx < v + ROAD_W; tx++) hroad[tIdx(tx, ty)] = -1;
  OVERPASSES.push(op);
}
function opCross(op, along) { return op.cross.some(v => along >= v && along < v + ROAD_W); }
function opHAlong(op, along) {
  const d = Math.min(along - op.a0, op.a1 + 1 - along);
  const k = clamp(d / op.ramp, 0, 1);
  return op.H * k * k * (3 - 2 * k);
}
function opAt(px, py) {
  for (const op of OVERPASSES) {
    const along = (op.ax === 'x' ? px : py) / TILE, across = (op.ax === 'x' ? py : px) / TILE;
    if (along >= op.a0 && along < op.a1 + 1 && across >= op.b && across < op.b + ROAD_W) return op;
  }
  return null;
}
function overpassAtTile(tx, ty) { return opAt((tx + 0.5) * TILE, (ty + 0.5) * TILE); }
function overpassH(px, py) {
  const op = opAt(px, py);
  return op ? opHAlong(op, (op.ax === 'x' ? px : py) / TILE) : 0;
}
// стены и перила для двух уровней
function overpassSolid(x, y, lvl) {
  for (const op of OVERPASSES) {
    const along = (op.ax === 'x' ? x : y) / TILE, across = (op.ax === 'x' ? y : x) / TILE;
    if (along < op.a0 || along >= op.a1 + 1) continue;
    const h = opHAlong(op, along);
    if (lvl === 1) {
      if (h > 1.0 && across > op.b - 2 && across < op.b + ROAD_W + 2 && (across < op.b + 0.05 || across >= op.b + ROAD_W - 0.05)) return true;
    } else if (across >= op.b && across < op.b + ROAD_W && h > 0.9 && !opCross(op, along)) return true;
  }
  return false;
}
// уровень объекта: заехал с конца эстакады — наверху, с поперечной улицы — внизу
function updateLevel(e) {
  if (!OVERPASSES.length) return;
  const op = opAt(e.x, e.y);
  if (!op) { e.lvl = 0; e.opIn = false; return; }
  if (!e.opIn) {
    const along = (op.ax === 'x' ? e.x : e.y) / TILE;
    e.lvl = Math.min(along - op.a0, op.a1 + 1 - along) < 2.5 ? 1 : (e.lvl || 0);
    e.opIn = true;
  }
}
function overpassStatic(B) {
  const T = TILE * S;
  const asphalt = col('#34353a'), conc = col('#b4b0a6'), under = col('#8e8a82'), rail = col('#d8d8dc'), wall = col('#a8a398');
  for (const op of OVERPASSES) {
    const mid = op.b + ROAD_W / 2;
    const P = (al, ac, y) => [al * T, y, ac * T];
    for (let t = op.a0; t < op.a1 + 1; t += 0.5) {
      const al = t + 0.25, h = opHAlong(op, al), pitch = Math.atan2(opHAlong(op, al + 0.3) - opHAlong(op, al - 0.3), 0.6 * T);
      if (h < 0.05) continue;
      const cross = opCross(op, al);
      const p = P(al, mid, h - 0.35);
      B.push(p[0], p[1], p[2], T * 0.52, 0.7, ROAD_W * T + 1.6, 0, asphalt, 0, 0, pitch);      // полотно
      const g = P(al, mid, h - 1.0);
      if (h > 2.2) B.push(g[0], g[1], g[2], T * 0.52, 0.7, ROAD_W * T + 0.6, 0, under, 0, 0, pitch);   // балки снизу
      // насыпь на въездах — сплошная подпорная стенка; над улицами — пролёт на опорах
      const ramp = Math.min(al - op.a0, op.a1 + 1 - al) < op.ramp;
      if (ramp && !cross && h > 0.3) {
        const q = P(al, mid, (h - 0.7) / 2);
        B.push(q[0], q[1], q[2], T * 0.52, h - 0.7, ROAD_W * T + 1.4, 0, wall);
      } else if (!cross && Math.round(t * 2) % 4 === 0) {
        for (const s of [-1, 1]) {
          const q = P(al, mid + s * 1.1, (h - 1.3) / 2);
          B.push(q[0], q[1], q[2], 1.6, h - 1.3, 1.6, 0, conc);
          const cap = P(al, mid + s * 1.1, h - 1.5);
          B.push(cap[0], cap[1], cap[2], 2.0, 0.4, 2.6, 0, conc);
        }
      }
      // бетонные отбойники по краям и разметка
      for (const s of [-1, 1]) {
        const r = P(al, mid + s * (ROAD_W / 2 + 0.08), h + 0.45);
        B.push(r[0], r[1], r[2], T * 0.52, 0.9, 0.45, 0, conc, 0, 0, pitch);
        if (h > 1.5) { const r2 = P(al, mid + s * (ROAD_W / 2 + 0.08), h + 1.15); B.push(r2[0], r2[1], r2[2], T * 0.52, 0.08, 0.08, 0, rail, 0, 0, pitch); }
      }
      for (const o of [-0.12, 0.12]) { const q = P(al, mid + o / T, h + 0.02); B.push(q[0], q[1], q[2], T * 0.5, 0.03, 0.12, 0, col('#e8c23a'), 0, 0, pitch); }
      if (Math.floor(t * 2) % 3 === 0) for (const o of [-1, 1]) { const q = P(al, mid + o, h + 0.02); B.push(q[0], q[1], q[2], T * 0.45, 0.03, 0.12, 0, col('#eeeeee'), 0, 0, pitch); }
      // фонари на эстакаде
      if (Math.round(t * 2) % 10 === 3 && h > 2) for (const s of [-1, 1]) {
        const q = P(al, mid + s * (ROAD_W / 2 + 0.1), h + 3.4);
        B.push(q[0], q[1], q[2], 0.18, 6, 0.18, 0, C.lampPole);
        const lq = P(al, mid + s * (ROAD_W / 2 - 0.3), h + 6.3);
        B.push(lq[0], lq[1], lq[2], 0.9, 0.2, 0.9, 0, C.lampPole);
        B.push(lq[0], lq[1] - 0.15, lq[2], 0.55, 0.1, 0.55, 0, C.bulb, 1.6);
      }
    }
    // табличка габарита над каждой улицей под эстакадой
    for (const v of op.cross) for (const s of [-1, 1]) {
      const q = P(v + 2, mid + s * (ROAD_W / 2 + 0.2), op.H - 1.6);
      B.push(q[0], q[1], q[2], 2.2, 0.5, 0.1, 0, col('#f2c21a'), 0.4);
    }
  }
}

/* ======================== game.js ======================== */
/* ============================================================
   ПОРТ-АВРОРА 3D: НЕОНОВЫЙ БЕРЕГ — игровая логика и интерфейс
   Чистый JavaScript + WebGL2 (render.js) + Web Audio API. Без библиотек.
   Мир симулируется на плоской карте (x, y в «пикселях»),
   а render.js рисует его в 3D (1 пиксель = 1/12 метра).
   ============================================================ */

/* ===================== 1. КОНСТАНТЫ И УТИЛИТЫ ===================== */
const TILE = 64;                                  // размер клетки карты в пикселях
const BLOCKS = 13;                                // кварталов по каждой стороне (город 13×13)
const ROAD_STARTS = Array.from({ length: BLOCKS + 1 }, (_, i) => 1 + i * 12);  // дороги шириной 4 клетки (по 2 полосы)
const CITY_END = ROAD_STARTS[BLOCKS] + 3;         // последняя клетка старого города
const BEACH_X0 = CITY_END + 1, BEACH_X1 = CITY_END + 4;   // пляж на востоке
const AIR_Y0 = CITY_END + 1, AIR_Y1 = CITY_END + 32;      // аэропорт на юге (две полосы)
const MAP_SIZE = 360;                             // вся карта: 4 города, река, мосты, кольцевая
const AIR_X0 = 5;                                 // западная стена аэропорта (левее — Западный мост)
const WORLD = TILE * MAP_SIZE;                    // размер мира в пикселях
const FLY_MARGIN = 12000;                         // насколько далеко за карту можно улететь на самолёте

// Типы клеток
const T_WATER = 0, T_ROAD = 1, T_WALK = 2, T_BUILD = 3, T_GRASS = 4, T_PATH = 5, T_LOT = 6, T_SAND = 7, T_RUNWAY = 8;
const T_GATE = 9, T_ESTATE = 10, T_BRIDGE = 12;                                 // огромные ворота аэропорта
// Ворота аэропорта: клетки tx0..tx1 в северной стене; open — 0 (закрыты) .. 1 (открыты)
const GATE = { x0: 30, x1: 35, open: 0 };

// Направления движения: 0 — восток, 1 — юг, 2 — запад, 3 — север
const DIRS = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const choice = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const distXY = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

// Кратчайшая разница углов (-PI..PI)
function angDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// Осветлить/затемнить цвет #rrggbb
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255);
  const g = clamp(((n >> 8) & 255) + amt, 0, 255);
  const b = clamp((n & 255) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}

/* ===================== 2. ХОЛСТ ИНТЕРФЕЙСА (поверх 3D) ===================== */
const canvas = document.getElementById('hud');
const ctx = canvas.getContext('2d');
let W = 0, H = 0;

function resize() {
  W = canvas.width = window.innerWidth;
  H = canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

// Путь прямоугольника со скруглёнными углами
function rrPath(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

/* ===================== 3. ГЕНЕРАЦИЯ ГОРОДА ===================== */
const map = new Uint8Array(MAP_SIZE * MAP_SIZE);
const tileHeight = new Float32Array(MAP_SIZE * MAP_SIZE);   // высота зданий по клеткам (метры)

const buildings = [];
const trees = [];
const lamps = [];

// Столбы, сквозь которые нельзя пройти и проехать (пальмы, фонари).
// Хранятся по клеткам карты — так проверка быстрая.
const obstacleGrid = new Map();
function addObstacle(x, y, r) {
  const key = Math.floor(y / TILE) * MAP_SIZE + Math.floor(x / TILE);
  let list = obstacleGrid.get(key);
  if (!list) obstacleGrid.set(key, list = []);
  list.push({ x, y, r });
}
// Вытолкнуть круг радиуса r из всех столбов рядом. true — было касание
function pushFromObstacles(e, r) {
  const tx = Math.floor(e.x / TILE), ty = Math.floor(e.y / TILE);
  let hit = false;
  for (let j = ty - 1; j <= ty + 1; j++) for (let i = tx - 1; i <= tx + 1; i++) {
    const list = obstacleGrid.get(j * MAP_SIZE + i);
    if (!list) continue;
    for (const o of list) {
      const dx = e.x - o.x, dy = e.y - o.y, d = Math.hypot(dx, dy), m = o.r + r;
      if (d < m) {
        const k = (m - d) / (d || 0.01);
        e.x += (d ? dx : 1) * k; e.y += dy * k;
        hit = true;
      }
    }
  }
  return hit;
}
// Есть ли столб в точке (для машин)
function obstacleAt(x, y, pad = 0) {
  const list = obstacleGrid.get(Math.floor(y / TILE) * MAP_SIZE + Math.floor(x / TILE));
  if (!list) return false;
  for (const o of list) if (Math.hypot(x - o.x, y - o.y) < o.r + pad) return true;
  return false;
}

// Особые кварталы (bx, by — номер квартала 0..BLOCKS-1)
const SPECIAL_BLOCKS = {
  '0,0': 'hospital', '2,2': 'park', '0,4': 'park', '4,1': 'lake',
  '5,5': 'police', '1,4': 'shop', '3,4': 'gang', '5,0': 'garage',
  '7,7': 'park', '8,2': 'park', '2,8': 'lake', '6,8': 'park', '8,5': 'park', '9,9': 'park',
  '11,3': 'park', '10,10': 'lake', '12,7': 'park', '4,11': 'park', '12,12': 'park', '9,12': 'gang', '1,11': 'lake'
};
function blockType(bx, by) { return SPECIAL_BLOCKS[bx + ',' + by] || 'city'; }

// Центр клетки квартала (lx, ly — 0..9 внутри квартала, 0 и 9 — тротуар)
function blockPos(bx, by, lx, ly) {
  // старые координаты внутри квартала 0..9 переводим в новые 0..7 (квартал стал меньше, дороги шире)
  const m = v => v <= 0 ? 0 : v >= 9 ? 7 : clamp(Math.round(v * 7 / 9), 1, 6);
  lx = m(lx); ly = m(ly);
  return { x: (5 + bx * 12 + lx + 0.5) * TILE, y: (5 + by * 12 + ly + 0.5) * TILE };
}

function tileAt(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= MAP_SIZE || ty >= MAP_SIZE) return T_WATER;
  return map[ty * MAP_SIZE + tx];
}
function tileAtPx(x, y) { return tileAt(Math.floor(x / TILE), Math.floor(y / TILE)); }
// Непроходимо для игрока и машин: здания и край мира
function solidAt(x, y) {
  if (x < 0 || y < 0 || x >= WORLD || y >= WORLD) return true;
  if (OVERPASSES.length && overpassSolid(x, y, SOLID_LVL)) return true;   // стены эстакады (свои для каждого уровня)
  const t = tileAtPx(x, y);
  if (railMask && railMask[Math.floor(y / TILE) * MAP_SIZE + Math.floor(x / TILE)]) return true;   // перила моста
  return t === T_BUILD || (t === T_GATE && GATE.open < 0.85) || (t === T_ESTATE && estateSolid(x, y));
}
// Стена вокруг аэропорта (по периметру, кроме ворот)
function isAirWall(tx, ty) {
  if (!inAirport(tx, ty)) return false;
  if (ty === AIR_Y0) return tx < GATE.x0 || tx > GATE.x1;
  return ty === AIR_Y1 || tx === AIR_X0 || tx === CITY_END;
}
// Клетки, по которым гуляют пешеходы
function pedTileOk(t) { return t === T_WALK || t === T_GRASS || t === T_PATH || t === T_LOT || t === T_SAND; }
function inAirport(tx, ty) { return ty >= AIR_Y0 && ty <= AIR_Y1 && tx >= AIR_X0 && tx <= CITY_END; }
function pedBlockedWalk(x, y) { return !pedTileOk(tileAtPx(x, y)); }
function pedBlockedFree(x, y) { const t = tileAtPx(x, y); return t === T_BUILD || t === T_WATER || (OVERPASSES.length && overpassSolid(x, y, 0)); }
function worldEdge(x, y) { return x < 0 || y < 0 || x >= WORLD || y >= WORLD; }

// Пастельные фасады в стиле приморского ар-деко 80-х
const ROOF_COLORS = ['#f4a6c0', '#9fe3d9', '#ffd6a5', '#fdf3a0', '#cdb4db', '#a0c4ff', '#f5f5f0', '#e8dcc8', '#b8e0d2', '#f7c5a8', '#d6d6d6', '#88b7c9', '#ffb3a7', '#c9f2c7'];
const NEON_COLORS = ['#ff3fa4', '#22f0ff', '#b44dff', '#ff8a1f', '#39ff6a'];

// Высота и стиль здания: в центре города — небоскрёбы, к окраинам — дома ниже
function pickBuildingLook(tx, ty, tw, th) {
  const C = CUR_CITY || CITIES[0];
  const midX = (C.x0 + C.x1) / 2, midY = (C.y0 + C.y1) / 2, half = Math.max(C.x1 - C.x0, C.y1 - C.y0) / 2;
  const d = Math.min(1, Math.max(Math.abs(tx + tw / 2 - midX), Math.abs(ty + th / 2 - midY)) / half);
  if (C.kind !== 'old') return pickCityLook(C.kind, Math.pow(1 - d, 1.6), tw, th);
  const core = Math.pow(1 - d, 1.6);
  let h = rand(9, 22) * (1 + 3.2 * core);
  if (Math.random() < 0.12 + core * 0.25) h *= rand(1.5, 2.2);         // отдельные высотки
  if (tw * th <= 4) h = Math.min(h, 22);                                 // маленький участок — невысокий дом
  h = Math.min(h, 140);
  let style;
  const r = Math.random();
  if (h > 60) style = r < 0.6 ? 'glass' : 'office';
  else if (h > 28) style = r < 0.35 ? 'office' : r < 0.7 ? 'apart' : r < 0.85 ? 'deco' : 'glass';
  else style = r < 0.35 ? 'deco' : r < 0.7 ? 'apart' : 'shop';
  if (style === 'shop') h = Math.min(h, rand(7, 12));
  return { h, style };
}

// Создать здание (координаты в клетках)
function makeBuilding(tx, ty, tw, th, opts = {}) {
  const roof = opts.roof || (CUR_CITY && CUR_CITY.kind !== 'old' ? cityRoof(CUR_CITY.kind === 'brickBlock' ? 'brick' : CUR_CITY.kind) : choice(ROOF_COLORS));
  const look = opts.h3d ? { h: opts.h3d, style: opts.style || "deco" } : pickBuildingLook(tx, ty, tw, th);
  if (opts.style) look.style = opts.style;
  const b = {
    x: tx * TILE + 3, y: ty * TILE + 3, w: tw * TILE - 6, h: th * TILE - 6,
    roof, wall: shade(roof, -40), wall2: shade(roof, -65), edge: shade(roof, 25),
    height: opts.height || rand(0.05, 0.13),
    label: opts.label || null, labelColor: opts.labelColor || '#fff', icon: opts.icon || null,
    details: [],
    // 3D: высота в метрах (иногда — высотка) и неоновая подсветка
    h3d: look.h, style: opts.icon ? "special" : look.style,
    neon: opts.neon !== undefined ? opts.neon : (Math.random() < 0.4 ? choice(NEON_COLORS) : null)
  };
  for (let y = ty; y < ty + th; y++) for (let x = tx; x < tx + tw; x++) tileHeight[y * MAP_SIZE + x] = Math.max(tileHeight[y * MAP_SIZE + x], b.h3d);
  const n = randInt(1, 4);
  for (let i = 0; i < n; i++) {
    const dw = rand(12, 24), dh = rand(12, 24);
    b.details.push({ x: rand(10, b.w - dw - 10), y: rand(10, b.h - dh - 10), w: dw, h: dh });
  }
  buildings.push(b);
  return b;
}

// Рекурсивно режем квартал на здания
function splitBlock(tx, ty, tw, th, depth, gang) {
  const stop = (tw <= 3 && th <= 3) || depth >= 3 || (depth >= 1 && Math.random() < 0.3);
  if (stop) {
    makeBuilding(tx, ty, tw, th, gang ? { roof: choice(['#5d6a58', '#6a5555', '#56606e', '#64644e']), h3d: rand(6, 12), neon: Math.random() < 0.3 ? '#39ff6a' : null } : {});
    return;
  }
  if (tw >= th && tw >= 4) {
    const s = randInt(2, tw - 2);
    splitBlock(tx, ty, s, th, depth + 1, gang);
    splitBlock(tx + s, ty, tw - s, th, depth + 1, gang);
  } else if (th >= 4) {
    const s = randInt(2, th - 2);
    splitBlock(tx, ty, tw, s, depth + 1, gang);
    splitBlock(tx, ty + s, tw, th - s, depth + 1, gang);
  } else {
    makeBuilding(tx, ty, tw, th);
  }
}

function generateCity() {
  marinaSetup();
  generateWorld();             // world.js: все города, кольцевая, мосты, здания
  // 3) Аэропорт: терминал, диспетчерская вышка, ангары
  const A = AIRPORT;
  makeBuilding(A.term.x, A.term.y, A.term.w, A.term.h, { roof: '#e9eef2', h3d: 13, neon: '#22f0ff', label: 'АЭРОПОРТ', labelColor: '#7fe0ff', icon: 'plane' });
  makeBuilding(A.tower.x, A.tower.y, 3, 3, { roof: '#d8dde2', h3d: 30, neon: '#ff3fa4', icon: 'tower' });
  makeBuilding(A.term2.x, A.term2.y, A.term2.w, A.term2.h, { roof: '#e9eef2', h3d: 11, neon: '#ff3fa4', icon: 'plane' });
  for (const h of A.hangars) makeBuilding(h.x, h.y, h.w, h.h, { roof: '#9aa3ad', h3d: 11, neon: null, icon: 'hangar' });
  // стена аэропорта высотой 5 м (самолёт, задевший её, разобьётся)
  for (let ty = AIR_Y0; ty <= AIR_Y1; ty++) for (let tx = AIR_X0; tx <= CITY_END; tx++) if (isAirWall(tx, ty)) tileHeight[ty * MAP_SIZE + tx] = 5;
  // фонари вдоль перрона
  for (let tx = A.apron.x; tx <= A.apron.x + A.apron.w; tx += 6) lamps.push({ x: (tx + 0.5) * TILE, y: (A.apron.y + A.apron.h + 0.5) * TILE });
  // столбы: деревья в парках и фонари
  for (const t of trees) addObstacle(t.x, t.y, 4);
  for (const l of lamps) addObstacle(l.x, l.y, 3);
}

// Планировка аэропорта (в клетках)
const AIRPORT = {
  term: { x: 50, y: AIR_Y0 + 1, w: 24, h: 4 },
  tower: { x: 44, y: AIR_Y0 + 1 },
  term2: { x: 77, y: AIR_Y0 + 1, w: 11, h: 4 },
  hangars: [{ x: 90, y: AIR_Y0 + 2, w: 9, h: 4 }, { x: 102, y: AIR_Y0 + 2, w: 9, h: 4 }, { x: 114, y: AIR_Y0 + 2, w: 9, h: 4 }],
  heliport: { x: 128, y: AIR_Y0 + 2, w: 24, h: 10 },   // вертолётная площадка
  apron: { x: 38, y: AIR_Y0 + 6, w: 90, h: 5 },        // перрон, где стоят самолёты
  park: { x: 8, y: AIR_Y0 + 2, w: 30, h: 8 },          // автостоянка
  taxi: { y: AIR_Y0 + 12 },                            // рулёжная дорожка
  runway: { x: 8, y: AIR_Y0 + 15, w: CITY_END - 12, h: 4 },  // взлётная полоса
  taxi2: { y: AIR_Y0 + 22 },
  runway2: { x: 14, y: AIR_Y0 + 25, w: CITY_END - 24, h: 4 }  // вторая полоса
};
function airportTile(tx, ty) {
  const A = AIRPORT;
  if (isAirWall(tx, ty)) return T_BUILD;                                    // бетонная стена
  if (ty === AIR_Y0) return T_GATE;                                         // единственный въезд — ворота
  const inR = (r, w, h) => tx >= r.x && tx < r.x + w && ty >= r.y && ty < r.y + h;
  if (inR(A.runway, A.runway.w, A.runway.h) || inR(A.runway2, A.runway2.w, A.runway2.h)) return T_RUNWAY;
  if (inR(A.term, A.term.w, A.term.h) || inR(A.term2, A.term2.w, A.term2.h) || inR(A.tower, 3, 3)) return T_BUILD;
  if (inR(A.heliport, A.heliport.w, A.heliport.h)) return T_LOT;
  const R2 = A.runway2;
  if (ty === A.taxi2.y && tx >= R2.x && tx < R2.x + R2.w) return T_LOT;
  if (ty > A.runway.y + A.runway.h - 1 && ty < R2.y && (tx === R2.x || tx === R2.x + 1 || tx === R2.x + R2.w - 1 || tx === R2.x + R2.w - 2)) return T_LOT;
  for (const h of A.hangars) if (inR(h, h.w, h.h)) return T_BUILD;
  if (ty === A.taxi.y && tx >= A.runway.x && tx < A.runway.x + A.runway.w) return T_LOT;
  if (inR(A.apron, A.apron.w, A.apron.h)) return T_LOT;
  if (ty > A.apron.y + A.apron.h - 1 && ty < A.taxi.y && (tx === 60 || tx === 61 || tx === 95 || tx === 96)) return T_LOT;
  if (ty > A.taxi.y && ty < A.runway.y && (tx === A.runway.x || tx === A.runway.x + 1 || tx === A.runway.x + A.runway.w - 1 || tx === A.runway.x + A.runway.w - 2)) return T_LOT;
  if (inR(A.park, A.park.w, A.park.h)) return T_LOT;
  if (ty === AIR_Y0 + 1 && tx >= A.park.x && tx < A.apron.x + A.apron.w) return T_LOT;   // подъезд
  return T_GRASS;
}

// Важные места города
const LOC = {};
function setupLocations() {
  LOC.hospital = blockPos(0, 0, 5, 9);
  LOC.shop = blockPos(1, 4, 5, 0);
  LOC.garage = blockPos(5, 0, 5, 7);
  LOC.start = blockPos(1, 1, 5, 9);
  LOC.gangCenter = blockPos(3, 4, 5, 5);
  const A = AIRPORT;
  LOC.airport = { x: (A.term.x + A.term.w / 2) * TILE, y: (A.apron.y + 1) * TILE };
  // стоянки самолётов: тип, место (в клетках) и куда смотрит нос
  const ay = A.apron.y + 2.5, H = A.heliport;
  LOC.heliSpots = [
    { type: 'heli', x: H.x + 3, y: H.y + 3 }, { type: 'heliBig', x: H.x + 10, y: H.y + 3 },
    { type: 'heliTandem', x: H.x + 18, y: H.y + 3.5 }, { type: 'heli', x: H.x + 3, y: H.y + 7.5 }, { type: 'heliBig', x: H.x + 11, y: H.y + 7.5 }
  ].map(s => ({ type: s.type, angle: 0, x: s.x * TILE, y: s.y * TILE }));
  LOC.planeSpots = [
    { type: 'plane', x: 43, y: ay, angle: Math.PI / 2 },
    { type: 'stunt', x: 49, y: ay, angle: Math.PI / 2 },
    { type: 'jet', x: 60, y: ay, angle: Math.PI / 2 },
    { type: 'jet', x: 76, y: ay, angle: Math.PI / 2 },
    { type: 'bizjet', x: 91, y: ay, angle: Math.PI / 2 },
    { type: 'bizjet', x: 101, y: ay, angle: Math.PI / 2 },
    { type: 'cargo', x: 116, y: ay - 0.3, angle: Math.PI / 2 },
    { type: 'plane', x: A.runway.x + 3, y: A.runway.y + 2, angle: 0 },        // готов к взлёту
    { type: 'bizjet', x: A.runway2.x + 4, y: A.runway2.y + 2, angle: 0 }
  ].map(s => ({ type: s.type, angle: s.angle, x: s.x * TILE, y: s.y * TILE })).concat(LOC.heliSpots, marinaSpots());
  LOC.marina = { x: (MARINA.x0 + 9.5) * TILE, y: (MARINA.walkY + 0.5) * TILE };
}

// Названия районов
const DISTRICTS = [
  ['Северный Порт', 'Маячный Мыс', 'Старый Рынок'],
  ['Зелёные Сады', 'Центр', 'Деловой Квартал'],
  ['Ржавые Доки', 'Тихие Холмы', 'Южный Залив']
];
function districtAt(x, y) {
  const wn = worldPlaceName(x, y);
  if (wn) return wn;
  const tx = x / TILE, ty = y / TILE;
  if (tx >= BEACH_X0 - 0.5) return 'Неоновый Пляж';
  if (ty >= AIR_Y0) return 'Аэропорт «Чайка»';
  const bx = clamp(Math.floor((tx - 5) / 12), 0, BLOCKS - 1);
  const by = clamp(Math.floor((ty - 5) / 12), 0, BLOCKS - 1);
  return DISTRICTS[Math.floor(by * 3 / BLOCKS)][Math.floor(bx * 3 / BLOCKS)];
}

// Мини-карта рисуется один раз в отдельный холст
const MINI_SCALE = 3;
const mini = document.createElement('canvas');
function renderMiniMap() {
  mini.width = mini.height = MAP_SIZE * MINI_SCALE;
  const m = mini.getContext('2d');
  const colors = { [T_WATER]: '#1f4f7a', [T_ROAD]: '#5a5a5e', [T_WALK]: '#8a8a84', [T_BUILD]: '#2a2a30', [T_GRASS]: '#3c7a34', [T_PATH]: '#a99a70', [T_LOT]: '#666', [T_SAND]: '#e8d590', [T_RUNWAY]: '#3a3a3e', [T_GATE]: '#ffcc33', [T_ESTATE]: '#4fa040', [T_PIER]: '#a0784a', [T_BRIDGE]: '#b8b8c0' };
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    m.fillStyle = colors[tileAt(tx, ty)];
    m.fillRect(tx * MINI_SCALE, ty * MINI_SCALE, MINI_SCALE, MINI_SCALE);
  }
  estateMini(m, MINI_SCALE);
}

/* ===================== 4. ЗВУК (Web Audio API, без файлов) ===================== */
const Sound = {
  ac: null, master: null, noiseBuf: null,
  init() {
    if (this.ac) { if (this.ac.state === 'suspended') this.ac.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ac = new AC();
    this.master = this.ac.createGain();
    this.master.gain.value = 0.45;
    this.master.connect(this.ac.destination);
    // буфер белого шума
    const len = this.ac.sampleRate;
    this.noiseBuf = this.ac.createBuffer(1, len, this.ac.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    // двигатель: пила + квадрат через фильтр
    this.engOsc = this.ac.createOscillator(); this.engOsc.type = 'sawtooth'; this.engOsc.frequency.value = 50;
    this.engOsc2 = this.ac.createOscillator(); this.engOsc2.type = 'square'; this.engOsc2.frequency.value = 25;
    this.engFilter = this.ac.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 450;
    this.engGain = this.ac.createGain(); this.engGain.gain.value = 0;
    this.engOsc.connect(this.engFilter); this.engOsc2.connect(this.engFilter);
    this.engFilter.connect(this.engGain); this.engGain.connect(this.master);
    this.engOsc.start(); this.engOsc2.start();
    // сирена: квадрат, частота качается LFO
    this.sirOsc = this.ac.createOscillator(); this.sirOsc.type = 'square'; this.sirOsc.frequency.value = 750;
    this.sirLfo = this.ac.createOscillator(); this.sirLfo.frequency.value = 1.6;
    this.sirLfoGain = this.ac.createGain(); this.sirLfoGain.gain.value = 220;
    this.sirLfo.connect(this.sirLfoGain); this.sirLfoGain.connect(this.sirOsc.frequency);
    this.sirGain = this.ac.createGain(); this.sirGain.gain.value = 0;
    this.sirOsc.connect(this.sirGain); this.sirGain.connect(this.master);
    this.sirOsc.start(); this.sirLfo.start();
    // клаксон: два квадратных тона (терция) через фильтр, звучит пока держишь E
    this.hornGain = this.ac.createGain(); this.hornGain.gain.value = 0;
    const hf = this.ac.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 1800;
    for (const f of [370, 466]) { const o = this.ac.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(hf); o.start(); }
    hf.connect(this.hornGain); this.hornGain.connect(this.master);
    // радио
    this.radioGain = this.ac.createGain();
    this.radioGain.gain.value = 0.32;
    this.radioGain.connect(this.master);
  },
  /* ---- Радио в машине: синтвейв, который сочиняется на лету ---- */
  station: 1, rNext: 0, rStep: 0,
  STATIONS: [
    null,
    { name: 'НЕОН FM', bpm: 112, chords: [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]], lead: 'square' },
    { name: 'ВОЛНА 86', bpm: 92, chords: [[50, 53, 57], [46, 50, 53], [53, 57, 60], [48, 52, 55]], lead: 'triangle' }
  ],
  nextStation() {
    this.station = (this.station + 1) % this.STATIONS.length;
    const st = this.STATIONS[this.station];
    showMessage(st ? '📻 ' + st.name : '📻 Радио выключено', 2, '#ff9be0');
    this.rStep = 0;
  },
  note(midi, t, dur, type, vol, filt = 2000) {
    const f = 440 * Math.pow(2, (midi - 69) / 12);
    const o = this.ac.createOscillator();
    o.type = type;
    o.frequency.value = f;
    const fl = this.ac.createBiquadFilter();
    fl.type = 'lowpass';
    fl.frequency.value = filt;
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(fl); fl.connect(g); g.connect(this.radioGain);
    o.start(t); o.stop(t + dur + 0.05);
  },
  drum(kind, t) {
    if (kind === 'kick') {
      const o = this.ac.createOscillator(), g = this.ac.createGain();
      o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.15);
      g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      o.connect(g); g.connect(this.radioGain); o.start(t); o.stop(t + 0.3);
    } else {
      const src = this.ac.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = this.ac.createBiquadFilter();
      f.type = kind === 'hat' ? 'highpass' : 'bandpass';
      f.frequency.value = kind === 'hat' ? 7000 : 1800;
      const g = this.ac.createGain();
      const len = kind === 'hat' ? 0.04 : 0.18;
      g.gain.setValueAtTime(kind === 'hat' ? 0.15 : 0.5, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + len);
      src.connect(f); f.connect(g); g.connect(this.radioGain);
      src.start(t, Math.random() * 0.5); src.stop(t + len + 0.02);
    }
  },
  playStep(st, step, t) {
    const chord = st.chords[Math.floor(step / 16) % st.chords.length];
    const s = step % 16;
    if (s % 4 === 0) this.drum('kick', t);
    if (s === 4 || s === 12) this.drum('snare', t);
    if (s % 2 === 0) this.drum('hat', t);
    if (s % 2 === 0) this.note(chord[0] - 24 + (s % 4 === 2 ? 12 : 0), t, 0.2, 'sawtooth', 0.22, 600);
    const arp = [0, 1, 2, 1, 2, 0, 2, 1];
    this.note(chord[arp[s % 8]] + 12, t, 0.15, st.lead, 0.07, 3000);
    if (s === 0) for (const n of chord) this.note(n, t, 2.0, 'triangle', 0.05, 1200);
  },
  updateRadio() {
    const st = this.STATIONS[this.station];
    if (!st || !player.inCar || player.dead || paused) { this.rNext = 0; return; }
    const now = this.ac.currentTime, dur = 60 / st.bpm / 4;
    if (this.rNext < now) this.rNext = now + 0.05;
    while (this.rNext < now + 0.2) {
      this.playStep(st, this.rStep, this.rNext);
      this.rNext += dur;
      this.rStep = (this.rStep + 1) % 64;
    }
  },
  // Шумовой всплеск (выстрел, взрыв, удар)
  horn(on) {
    if (!this.ac) return;
    this.hornGain.gain.setTargetAtTime(on ? 0.22 : 0, this.ac.currentTime, 0.015);
  },
  noise(dur, freq, vol, type = 'lowpass', freqEnd = null, delay = 0) {
    if (!this.ac || vol <= 0.003) return;
    const t = this.ac.currentTime + delay;
    const src = this.ac.createBufferSource();
    src.buffer = this.noiseBuf; src.loop = true;
    const f = this.ac.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
  },
  // Тон (писк, бас, мелодия)
  tone(freq, dur, type = 'square', vol = 0.2, freqEnd = null, delay = 0) {
    if (!this.ac || vol <= 0.003) return;
    const t = this.ac.currentTime + delay;
    const o = this.ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    const g = this.ac.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  },
  // Громкость в зависимости от расстояния до игрока
  volAt(x, y) { return clamp(1 - distXY(x, y, player.x, player.y) / 1200, 0, 1); },
  shot(kind, v = 1) {
    switch (kind) {
      case 'pistol': this.noise(0.18, 2600, 0.5 * v); this.tone(160, 0.08, 'square', 0.15 * v, 50); break;
      case 'smg': this.noise(0.09, 3200, 0.35 * v); this.tone(120, 0.05, 'square', 0.1 * v, 60); break;
      case 'shotgun': this.noise(0.4, 1400, 0.7 * v, 'lowpass', 300); this.tone(90, 0.2, 'sine', 0.4 * v, 40); break;
      case 'minigun': this.noise(0.06, 3500, 0.25 * v); break;
      case 'rocket': this.noise(0.6, 900, 0.4 * v, 'bandpass', 200); break;
      case 'throw': this.tone(400, 0.12, 'triangle', 0.1 * v, 200); break;
      case 'swing': this.noise(0.12, 1800, 0.12 * v, 'bandpass', 600); break;
    }
  },
  explosion(v = 1) { this.noise(1.3, 1200, 0.9 * v, 'lowpass', 60); this.tone(70, 0.9, 'sine', 0.6 * v, 25); },
  punch(v = 1) { this.noise(0.07, 900, 0.4 * v); this.tone(130, 0.07, 'triangle', 0.3 * v, 60); },
  crash(v = 1) { this.noise(0.3, 1500, 0.5 * v, 'lowpass', 200); this.tone(80, 0.2, 'square', 0.2 * v, 40); },
  pickup() { this.tone(660, 0.08, 'square', 0.15); this.tone(990, 0.12, 'square', 0.15, null, 0.08); },
  door() { this.tone(180, 0.06, 'square', 0.12, 90); this.noise(0.05, 700, 0.15, 'lowpass', null, 0.05); },
  click() { this.tone(900, 0.03, 'square', 0.08); },
  cheat() { [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.15, 'square', 0.15, null, i * 0.08)); },
  success() { [392, 523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.25, null, i * 0.11)); },
  fail() { [400, 300, 200].forEach((f, i) => this.tone(f, 0.3, 'sawtooth', 0.15, null, i * 0.18)); },
  splash() { this.noise(0.5, 1200, 0.4, 'bandpass', 300); },
  // Постоянные звуки: двигатель и сирена
  update() {
    if (!this.ac) return;
    const t = this.ac.currentTime;
    const c = player.inCar;
    if (c && !player.dead && !paused) {
      const r = clamp(Math.abs(c.speed) / c.T.maxSpeed, 0, 1);
      const base = c.type === 'tank' ? 30 : c.type === 'truck' ? 35 : 45;
      this.engOsc.frequency.setTargetAtTime(base + r * 140, t, 0.05);
      this.engOsc2.frequency.setTargetAtTime((base + r * 140) / 2, t, 0.05);
      this.engGain.gain.setTargetAtTime(0.07 + r * 0.05, t, 0.1);
    } else {
      this.engGain.gain.setTargetAtTime(0, t, 0.1);
    }
    let siren = 0;
    if (!paused) for (const car of cars) {
      if (car.sirenOn && !car.dead) {
        const v = this.volAt(car.x, car.y);
        if (v > siren) siren = v;
      }
    }
    this.sirGain.gain.setTargetAtTime(siren * 0.045, t, 0.2);
    this.updateRadio();
  }
};

/* ===================== 5. ДАННЫЕ: МАШИНЫ И ОРУЖИЕ ===================== */
// Какие машины ездят по городу (чем чаще в списке — тем чаще встречаются)
const TRAFFIC_TYPES = ['sedan', 'sedan', 'sedan', 'hatch', 'hatch', 'suv', 'suv', 'van', 'sport', 'muscle', 'truck', 'limo', 'coupe', 'pickup', 'pickup', 'super'];
const CAR_TYPES = {
  sedan: { name: 'Седан «Вега»', len: 56, wid: 27, maxSpeed: 340, accel: 260, turn: 2.6, hp: 100, mass: 1, cruise: 140, colors: ['#c0392b', '#2e86c1', '#d4ac0d', '#7d3c98', '#1e8449', '#cccccc', '#555555', '#e67e22'] },
  sport: { name: 'Спорткар «Комета»', len: 58, wid: 27, maxSpeed: 520, accel: 430, turn: 3.0, hp: 80, mass: 0.9, cruise: 180, colors: ['#ff2d55', '#ffcc00', '#00d2ff', '#ff6a00', '#222222'] },
  truck: { name: 'Грузовик «Титан»', len: 88, wid: 34, maxSpeed: 250, accel: 150, turn: 1.8, hp: 220, mass: 3, cruise: 110, colors: ['#8e6e4e', '#5d6d7e', '#a04000', '#2e4053'] },
  police: { name: 'Патрульная машина', len: 58, wid: 28, maxSpeed: 440, accel: 370, turn: 2.9, hp: 130, mass: 1.1, cruise: 150, colors: ['#1b2a4a'] },
  ambulance: { name: 'Скорая помощь', len: 68, wid: 30, maxSpeed: 360, accel: 250, turn: 2.3, hp: 150, mass: 1.6, cruise: 140, colors: ['#f2f2f2'] },
hatch: { name: 'Хэтчбек «Колибри»', len: 48, wid: 23, maxSpeed: 320, accel: 270, turn: 2.9, hp: 90, mass: 0.85, cruise: 135, colors: ['#e74c3c', '#f1c40f', '#3498db', '#ecf0f1', '#2ecc71', '#9b59b6'] },  suv: { name: 'Внедорожник «Барс»', len: 58, wid: 25, maxSpeed: 350, accel: 250, turn: 2.4, hp: 150, mass: 1.6, cruise: 140, colors: ['#1c1c1c', '#f0f0f0', '#5d6d7e', '#7b241c', '#1f3a5f', '#4a5a3a'] },  van: { name: 'Фургон «Бриз»', len: 64, wid: 25, maxSpeed: 290, accel: 190, turn: 2.2, hp: 140, mass: 1.8, cruise: 120, colors: ['#f4f4f4', '#d4ac0d', '#2e86c1', '#a04000', '#7f8c8d'] },  limo: { name: 'Лимузин «Император»', len: 79, wid: 24, maxSpeed: 330, accel: 200, turn: 1.9, hp: 160, mass: 2, cruise: 120, colors: ['#0d0d0d', '#f4f4f4', '#2c2c34'] },  muscle: { name: 'Маслкар «Гром»', len: 59, wid: 24, maxSpeed: 480, accel: 400, turn: 2.6, hp: 110, mass: 1.15, cruise: 160, colors: ['#ff6a00', '#c0392b', '#1a5276', '#111111', '#f1c40f', '#27ae60'] },
  tank: { name: 'Танк «Носорог»', len: 84, wid: 50, maxSpeed: 210, accel: 200, turn: 1.6, hp: 3000, mass: 12, cruise: 100, colors: ['#4b5a2e'] },
  // Самолёты: fly — летает, lift — скорость отрыва (пикс/с), span — размах крыльев
  plane: { name: 'Самолёт «Чайка»', len: 100, wid: 30, span: 130, maxSpeed: 760, accel: 95, turn: 1.4, hp: 180, mass: 2.5, cruise: 0, colors: ['#f4f4f4', '#ffcc33', '#ff5fa2', '#3fa9f5'], fly: true, lift: 330, gear: 1.05 },
  jet: { name: 'Лайнер «Альбатрос»', len: 220, wid: 42, span: 230, maxSpeed: 1150, accel: 130, turn: 1.0, hp: 320, mass: 6, cruise: 0, colors: ['#eef1f5'], fly: true, lift: 520, gear: 1.9 }
};
Object.assign(CAR_TYPES, EXTRA_TYPES);          // вертолёты, новые самолёты, лодки и машины (vehicles.js)

const WEAPONS = {
  fists: { name: 'Кулаки', melee: true, range: 30, dmg: 9, rate: 0.35 },
  bat: { name: 'Бита', melee: true, range: 42, dmg: 26, rate: 0.55 },
  pistol: { name: 'Пистолет', dmg: 25, rate: 0.3, speed: 950, spread: 0.04, pellets: 1, sound: 'pistol' },
  smg: { name: 'Автомат', dmg: 14, rate: 0.09, speed: 1050, spread: 0.08, pellets: 1, sound: 'smg' },
  shotgun: { name: 'Дробовик', dmg: 13, rate: 0.85, speed: 900, spread: 0.22, pellets: 7, sound: 'shotgun' },
  grenade: { name: 'Гранаты', throw: true, rate: 0.8 },
  rpg: { name: 'Гранатомёт', rocket: true, rate: 1.1 },
  minigun: { name: 'Пулемёт', dmg: 16, rate: 0.045, speed: 1100, spread: 0.1, pellets: 1, sound: 'minigun' }
};
const WEAPON_ORDER = ['fists', 'bat', 'pistol', 'smg', 'shotgun', 'grenade', 'rpg', 'minigun'];

// Товары магазина «Арсенал»
const SHOP_ITEMS = [
  { name: 'Бита', price: 200, give() { giveWeapon('bat', 1); } },
  { name: 'Пистолет +36', price: 500, give() { giveWeapon('pistol', 36); } },
  { name: 'Автомат +120', price: 1500, give() { giveWeapon('smg', 120); } },
  { name: 'Дробовик +16', price: 1200, give() { giveWeapon('shotgun', 16); } },
  { name: 'Гранаты ×5', price: 800, give() { giveWeapon('grenade', 5); } },
  { name: 'Гранатомёт ×4', price: 6000, give() { giveWeapon('rpg', 4); } },
  { name: 'Бронежилет', price: 1000, give() { player.armor = 100; } },
  { name: 'Аптечка', price: 300, give() { player.hp = 100; } }
];

/* ===================== 6. СОСТОЯНИЕ ИГРЫ ===================== */
let cars = [], peds = [], bullets = [], projectiles = [], particles = [], decals = [], pickups = [], flashes = [];
let time = 0;                 // реальное время игры (сек)
let gameMinutes = 9 * 60;     // игровые часы (1 реальная секунда = 1 игровая минута)
let heat = 0;                 // уровень розыска (звёзды = целая часть)
let hideTimer = 0;            // сколько секунд игрока не видит полиция
let timeScale = 1;
let started = false, paused = false;
let spawnTimer = 0;
let lastDistrict = '';
let shopOpen = false;

const cheats = { god: false, neverWanted: false, infAmmo: false, infOxygen: false, fast: false };

const player = {
  x: 0, y: 0, angle: 0, moveAngle: 0, anim: 0,
  hp: 100, armor: 0, money: 500,
  ammo: { fists: Infinity }, weapon: 'fists',
  inCar: null, oxygen: 100, inWater: false, jetpack: false,
  attackCd: 0, dead: false, deadTimer: 0, hurtFlash: 0
};

// Камера от третьего лица: yaw — куда смотрит (угол на карте), pitch — наклон вниз
const cam = { shake: 0, yaw: 0, pitch: 0.25, lastLook: -10, eye: [0, 10, 0], look: [0, 0, 0], tx: 0, ty: 0, tz: 0 };
const keys = {};
const mouse = { down: false, right: false };
const settings = { sens: 1 };

const stars = () => Math.min(6, Math.floor(heat));

/* ===================== 7. СООБЩЕНИЯ НА ЭКРАНЕ ===================== */
const messages = [];
let bigMsg = null;
function showMessage(text, life = 3, color = '#fff') {
  messages.push({ text, life, color });
  if (messages.length > 4) messages.shift();
}
function showBig(text, color = '#ffcc33', life = 3) { bigMsg = { text, color, life, max: life }; }

/* ===================== 8. ЧАСТИЦЫ, СЛЕДЫ, ВСПЫШКИ ===================== */
function addParticle(p) {
  if (particles.length > 700) particles.shift();
  particles.push(p);
}
function spawnSmoke(x, y, dark) {
  addParticle({ x, y, vx: rand(-15, 15), vy: rand(-15, 15), life: rand(1, 2), max: 2, size: rand(6, 11), grow: 14, color: dark ? '50,50,50' : '160,160,160', type: 'smoke' });
}
function spawnFire(x, y) {
  addParticle({ x: x + rand(-8, 8), y: y + rand(-8, 8), vx: rand(-15, 15), vy: rand(-15, 15), life: rand(0.3, 0.7), max: 0.7, size: rand(5, 11), grow: -6, color: choice(['255,120,20', '255,200,50', '255,80,10']), type: 'fire' });
}
function spawnSparks(x, y, n, color = '255,220,120') {
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2), s = rand(60, 260);
    addParticle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.1, 0.35), max: 0.35, size: 2, grow: 0, color, type: 'spark' });
  }
}
function spawnBlood(x, y, n) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, Math.PI * 2), s = rand(30, 140);
    addParticle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.2, 0.5), max: 0.5, size: rand(2, 4), grow: 0, color: '150,0,0', type: 'spark' });
  }
}
function addDecal(x, y, r, type) {
  if (decals.length > 140) decals.shift();
  decals.push({ x, y, r, type, rot: rand(0, Math.PI * 2) });
}
function addFlash(x, y, r, life) { flashes.push({ x, y, r, life, max: life }); }

/* ===================== 9. СОЗДАНИЕ СУЩНОСТЕЙ ===================== */
const CIV_COLORS = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#f39c12', '#16a085', '#d35400', '#7f8c8d', '#e84393', '#fdcb6e', '#2d3436', '#00cec9'];
const SKINS = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];

function makePed(kind, x, y) {
  const p = {
    id: ++uidCounter, kind, x, y, angle: rand(0, Math.PI * 2), anim: rand(0, 10),
    hp: kind === 'civ' ? 40 : 60, state: 'walk', dir: randInt(0, 3),
    speed: rand(16, 24), timer: rand(2, 6),
    color: kind === 'cop' ? '#1e3a8a' : kind === 'gang' ? '#1f6b2a' : choice(CIV_COLORS),
    skin: choice(SKINS), hair: choice(['#222', '#4a2c0a', '#888', '#b8860b', '#111']),
    aggressive: kind !== 'civ' || Math.random() < 0.25,
    weapon: kind === 'cop' ? 'pistol' : kind === 'gang' ? choice(['pistol', 'pistol', 'smg']) : null,
    shootCd: rand(0.5, 1.5), punchCd: 0, dead: false, deadTimer: 0,
    fx: 0, fy: 0, hostile: false, mission: false,
    // внешность: рост, комплекция, причёска, привычки
    scale: rand(0.9, 1.08), fat: Math.random() < 0.25 ? rand(1.15, 1.4) : rand(0.88, 1.08),
    female: kind === 'civ' && Math.random() < 0.5,
    phone: kind === 'civ' && Math.random() < 0.18, bag: kind === 'civ' && Math.random() < 0.25,
    shirt2: choice(CIV_COLORS), pause: 0, speedNow: 0, idle: rand(0, 10)
  };
  if (p.female) p.speed *= 0.93;
  return p;
}
let uidCounter = 0;

function makeCar(type, x, y, angle, driver) {
  const T = CAR_TYPES[type];
  return {
    id: ++uidCounter, type, T, x, y, angle, speed: 0,
    dir: ((Math.round(angle / (Math.PI / 2)) % 4) + 4) % 4,
    hp: T.hp, maxHp: T.hp, color: choice(T.colors), driver,
    lastInter: -1, turn: null, panic: 0, blockedT: 0, ignoreT: 0,
    burnT: null, dead: false, sinking: 0, turret: angle,
    chase: false, sirenOn: false, stuck: 0, reverseT: 0, revSteer: 1, deployed: false,
    mission: false, lastHitBy: null, smokeT: 0,
    // для красивой 3D-картинки: вращение колёс, поворот передних колёс, крен и клевок кузова
    wheelRot: 0, steerVis: 0, rollVis: 0, pitchVis: 0, prevAngle: angle, prevSpeed: 0,
    // для самолётов: высота (м), вертикальная скорость (м/с), газ 0..1, крен, тангаж, винт
    alt: 0, vs: 0, throttle: 0, bank: 0, pitchA: 0, propRot: 0, keep: false,
    // двери, фары, клаксон и внешность водителя
    doorOpen: 0, jacked: false, lightsOn: false, horn: false, braking: false, driverHit: 0,
    driverLook: { body: choice(CIV_COLORS), skin: choice(SKINS), hair: choice(['#222', '#4a2c0a', '#888', '#b8860b', '#111']) }
  };
}

// Найти точку на дороге (полоса и направление движения) в кольце вокруг точки
function findRoadSpot(cx, cy, minD, maxD, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const a = rand(0, Math.PI * 2), d = rand(minD, maxD);
    const s = roadSpotAt(cx + Math.cos(a) * d, cy + Math.sin(a) * d);
    if (s && !bridgeAt(s.x, s.y) && !opAt(s.x, s.y)) return s;
  }
  return null;
}

// Найти точку на тротуаре/газоне
function findWalkSpot(cx, cy, minD, maxD, okFn = t => t === T_WALK || t === T_SAND, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const a = rand(0, Math.PI * 2), d = rand(minD, maxD);
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    if (worldEdge(x, y)) continue;
    if (okFn(tileAtPx(x, y))) return { x, y };
  }
  return null;
}

function carNear(x, y, r) { return cars.some(c => distXY(c.x, c.y, x, y) < r); }

/* ===================== 10. ДВИЖЕНИЕ И СТОЛКНОВЕНИЯ ===================== */
// Движение круга со скольжением вдоль стен. Возвращает true, если упёрлись
function moveCircle(e, dx, dy, r, blocked) {
  let hit = false;
  const sx = e.x, sy = e.y;
  // проверяем 9 точек круга (углы, середины сторон, центр) — тонкие стены не «проскакиваются»
  const hitAt = (x, y) => { for (const ox of [-r, 0, r]) for (const oy of [-r, 0, r]) if (blocked(x + ox, y + oy)) return true; return false; };
  const nx = e.x + dx;
  if (!hitAt(nx, e.y)) e.x = nx; else hit = true;
  const ny = e.y + dy;
  if (!hitAt(e.x, ny)) e.y = ny; else hit = true;
  // пальмы и фонари: сквозь них не пройти (летящий на ранце пролетает над ними)
  if (blocked !== worldEdge && pushFromObstacles(e, 5)) {
    hit = true;
    if (blocked(e.x, e.y)) { e.x = sx; e.y = sy; }
  }
  return hit;
}

// Точки по периметру машины для проверки столкновений со зданиями
function carBlocked(c, x, y, a) {
  const hl = c.T.len / 2 - 2, hw = c.T.wid / 2 - 2;
  const cs = Math.cos(a), sn = Math.sin(a);
  // точки по всему периметру с шагом не больше ~8 пикселей (чтобы не проехать сквозь тонкую стену)
  const nl = Math.max(2, Math.ceil(hl / 4)), nw = Math.max(1, Math.ceil(hw / 4));
  const pts = [];
  for (let i = -nl; i <= nl; i++) { pts.push([hl * i / nl, hw], [hl * i / nl, -hw]); }
  for (let i = -nw + 1; i < nw; i++) { pts.push([hl, hw * i / nw], [-hl, hw * i / nw]); }
  for (const [lx, ly] of pts) {
    const wx = x + lx * cs - ly * sn, wy = y + lx * sn + ly * cs;
    if (solidAt(wx, wy) || obstacleAt(wx, wy, 2)) return true;
  }
  return false;
}

// Локальные координаты точки относительно машины, если точка внутри (с запасом pad)
function pointInCar(c, px, py, pad = 0) {
  if (c.alt > 2.5) return null;          // самолёт в воздухе — на земле его не задеть
  const dx = px - c.x, dy = py - c.y;
  const cs = Math.cos(c.angle), sn = Math.sin(c.angle);
  const lx = dx * cs + dy * sn, ly = -dx * sn + dy * cs;
  if (Math.abs(lx) < c.T.len / 2 + pad && Math.abs(ly) < c.T.wid / 2 + pad) return { lx, ly };
  return null;
}

// Вытолкнуть персонажа из машины
function pushOutOfCar(e, c, r) {
  const loc = pointInCar(c, e.x, e.y, r);
  if (!loc) return false;
  const cs = Math.cos(c.angle), sn = Math.sin(c.angle);
  const ox = c.T.len / 2 + r - Math.abs(loc.lx), oy = c.T.wid / 2 + r - Math.abs(loc.ly);
  let nx, ny;
  if (ox < oy) { const s = Math.sign(loc.lx) || 1; nx = e.x + cs * ox * s; ny = e.y + sn * ox * s; }
  else { const s = Math.sign(loc.ly) || 1; nx = e.x - sn * oy * s; ny = e.y + cs * oy * s; }
  if (!solidAt(nx, ny)) { e.x = nx; e.y = ny; }
  return true;
}

// Физическое движение машины (для игрока, полиции в погоне, брошенных машин)
// движение с учётом уровня (на эстакаде или под ней)
function physicsMove(c, dt) {
  SOLID_LVL = c.lvl || 0;
  try { return physicsMove0(c, dt); } finally { SOLID_LVL = 0; }
}
function physicsMove0(c, dt) {
  const vx = Math.cos(c.angle) * c.speed * dt, vy = Math.sin(c.angle) * c.speed * dt;
  if (!carBlocked(c, c.x + vx, c.y + vy, c.angle)) { c.x += vx; c.y += vy; return false; }
  const impact = Math.abs(c.speed);
  if (!carBlocked(c, c.x + vx, c.y, c.angle)) { c.x += vx; c.speed *= 0.92; }
  else if (!carBlocked(c, c.x, c.y + vy, c.angle)) { c.y += vy; c.speed *= 0.92; }
  else {
    c.speed *= -0.25;
    if (impact > 110) {
      hurtCar(c, impact * 0.04, c.driver === 'player' ? 'player' : 'car');
      spawnSparks(c.x + Math.cos(c.angle) * c.T.len / 2, c.y + Math.sin(c.angle) * c.T.len / 2, 6);
      if (c === player.inCar) { Sound.crash(clamp(impact / 300, 0.3, 1)); cam.shake += impact * 0.02; }
    }
  }
  return true;
}

function moveCarSafe(c, dx, dy) {
  if (!carBlocked(c, c.x + dx, c.y + dy, c.angle)) { c.x += dx; c.y += dy; }
}

// Три круга вдоль машины для столкновений машина-машина
function carCircles(c) {
  const off = c.T.len / 2 - c.T.wid / 2, r = c.T.wid / 2 + 1;
  const cx = Math.cos(c.angle) * off, cy = Math.sin(c.angle) * off;
  return [{ x: c.x + cx, y: c.y + cy, r }, { x: c.x - cx, y: c.y - cy, r }, { x: c.x, y: c.y, r }];
}

function ownerOf(c) { return c.driver === 'player' ? 'player' : 'car'; }

function carCollisions() {
  for (let i = 0; i < cars.length; i++) {
    const a = cars[i];
    if (a.sinking || a.alt > 2) continue;
    for (let j = i + 1; j < cars.length; j++) {
      const b = cars[j];
      if (b.sinking || b.alt > 2 || (a.lvl || 0) !== (b.lvl || 0)) continue;
      if (Math.abs(a.x - b.x) > 100 || Math.abs(a.y - b.y) > 100) continue;
      const ca = carCircles(a), cb = carCircles(b);
      let hit = null;
      for (const p of ca) for (const q of cb) {
        const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 0.01;
        const ov = p.r + q.r - d;
        if (ov > 0 && (!hit || ov > hit.ov)) hit = { nx: dx / d, ny: dy / d, ov };
      }
      if (!hit) continue;
      const ma = a.T.mass * (a.dead ? 2 : 1), mb = b.T.mass * (b.dead ? 2 : 1), tot = ma + mb;
      moveCarSafe(a, -hit.nx * hit.ov * mb / tot, -hit.ny * hit.ov * mb / tot);
      moveCarSafe(b, hit.nx * hit.ov * ma / tot, hit.ny * hit.ov * ma / tot);
      // сила удара
      const vax = Math.cos(a.angle) * a.speed, vay = Math.sin(a.angle) * a.speed;
      const vbx = Math.cos(b.angle) * b.speed, vby = Math.sin(b.angle) * b.speed;
      const rel = (vax - vbx) * hit.nx + (vay - vby) * hit.ny;
      if (rel > 40) {
        const dmg = rel * 0.06;
        hurtCar(a, dmg * (b.T.mass > 5 ? 4 : 1) * (mb / tot) * 2, ownerOf(b));
        hurtCar(b, dmg * (a.T.mass > 5 ? 4 : 1) * (ma / tot) * 2, ownerOf(a));
        a.speed *= lerp(0.3, 0.9, ma / tot);
        b.speed *= lerp(0.3, 0.9, mb / tot);
        if (a.driver === 'ai') a.panic = 4;
        if (b.driver === 'ai') b.panic = 4;
        if (rel > 100 && (a === player.inCar || b === player.inCar)) {
          Sound.crash(clamp(rel / 300, 0.3, 1));
          cam.shake += rel * 0.02;
          spawnSparks((a.x + b.x) / 2, (a.y + b.y) / 2, 8);
          const other = a === player.inCar ? b : a;
          if (other.type === 'police' && !other.dead) crime(0.15, 1);
        }
      }
    }
  }
}

// Машины сбивают людей
function carPedCollisions() {
  for (const c of cars) {
    if (c.sinking) continue;
    const sp = Math.abs(c.speed);
    for (const p of peds) {
      if (p.dead || Math.abs(p.x - c.x) > 70 || Math.abs(p.y - c.y) > 70 || (p.lvl || 0) !== (c.lvl || 0)) continue;
      if (!pointInCar(c, p.x, p.y, 9)) continue;
      if (sp > 70 && !c.dead) {
        const owner = c.driver === 'player' ? 'player' : 'car';
        hurtPed(p, sp * 0.35, owner, c.x, c.y);
        if (sp > 150 && c === player.inCar) cam.shake += 3;
      }
      pushOutOfCar(p, c, 9);
    }
    // игрок пешком
    if (!player.inCar && !player.dead && !player.jetpack && Math.abs(player.x - c.x) < 70 && Math.abs(player.y - c.y) < 70 && (player.lvl || 0) === (c.lvl || 0)) {
      if (pointInCar(c, player.x, player.y, 9)) {
        if (sp > 90 && !c.dead) { hurtPlayer(sp * 0.1); spawnBlood(player.x, player.y, 6); }
        pushOutOfCar(player, c, 9);
      }
    }
  }
}

// Прямая видимость (нет зданий между точками)
function lineOfSight(ax, ay, bx, by) {
  const d = distXY(ax, ay, bx, by), steps = Math.ceil(d / 24);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (tileAtPx(lerp(ax, bx, t), lerp(ay, by, t)) === T_BUILD) return false;
  }
  return true;
}

/* ===================== 11. УРОН, ПРЕСТУПЛЕНИЯ, РОЗЫСК ===================== */
// Добавить розыск: add — прибавка, minStar — минимум звёзд
function crime(add, minStar) {
  if (cheats.neverWanted || player.dead) return;
  heat = Math.min(6.99, Math.max(heat, minStar) + add);
  if (minStar > 0) hideTimer = 0;
}

function hurtPlayer(d) {
  if (cheats.god || player.dead) return;
  if (player.armor > 0) {
    const a = Math.min(player.armor, d);
    player.armor -= a;
    d -= a;
  }
  player.hp -= d;
  player.hurtFlash = 0.3;
  if (player.hp <= 0) { player.hp = 0; playerDie(); }
}

function hurtPed(p, dmg, owner, fx, fy) {
  if (p.dead) return;
  p.hp -= dmg;
  spawnBlood(p.x, p.y, 4);
  if (owner === 'player') {
    if (p.kind === 'cop') crime(0.25, 1);
    else if (p.kind === 'civ') crime(0.08, 0);
  }
  if (p.hp <= 0) { killPed(p, owner); return; }
  // реакция на удар
  if (p.kind === 'civ') {
    // многие дают сдачи, если их ударить (особенно мужчины)
    if (owner === 'player' && !player.inCar && p.hp > 15 && (p.aggressive || (!p.female && Math.random() < 0.7) || Math.random() < 0.25)) {
      p.aggressive = true; p.state = 'fight'; p.timer = 12; p.punchCd = Math.min(p.punchCd, 0.35);
      if (Math.random() < 0.5) showMessage(choice(['«Ты чего творишь?!»', '«Ну всё, держись!»', '«Сейчас получишь!»', '«Эй! Получай!»']), 1.6, '#ffb080');
    }
    else flee(p, fx, fy);
  } else if (p.kind === 'gang' && owner === 'player') {
    makeGangHostile(p.x, p.y);
  }
}

function killPed(p, owner) {
  p.dead = true;
  p.state = 'dead';
  p.deadTimer = 25;
  addDecal(p.x, p.y, rand(12, 18), 'blood');
  if (owner === 'player') {
    if (p.kind === 'cop') crime(0.7, 2);
    else if (p.kind === 'civ') crime(0.35, 1);
    else crime(0.1, 0);
  }
  // добыча
  pickups.push({ kind: 'money', amount: randInt(5, p.kind === 'gang' ? 150 : 60), x: p.x + rand(-6, 6), y: p.y + rand(-6, 6), life: 30 });
  if (p.kind === 'cop' && Math.random() < 0.4) pickups.push({ kind: 'weapon', wid: 'pistol', amount: 12, x: p.x + 10, y: p.y, life: 30 });
  if (p.kind === 'gang' && Math.random() < 0.3) pickups.push({ kind: 'weapon', wid: 'smg', amount: 30, x: p.x + 10, y: p.y, life: 30 });
}

function flee(p, fx, fy) {
  if (p.kind !== 'civ' || p.dead || p.state === 'fight') return;
  p.state = 'flee';
  p.fx = fx; p.fy = fy;
  p.timer = rand(4, 7);
}

// Люди рядом с выстрелом/взрывом разбегаются
function alertPeds(x, y, r, byPlayer) {
  for (const p of peds) {
    if (p.dead) continue;
    if (distXY(p.x, p.y, x, y) < r) {
      if (p.kind === 'civ') flee(p, x, y);
    }
  }
  for (const c of cars) if (c.driver === 'ai' && distXY(c.x, c.y, x, y) < r) c.panic = 6;
  // стрельба рядом с полицией
  if (byPlayer && heat < 1) {
    for (const p of peds) {
      if (p.kind === 'cop' && !p.dead && distXY(p.x, p.y, x, y) < 450 && lineOfSight(p.x, p.y, x, y)) { crime(0, 1); break; }
    }
  }
}

function makeGangHostile(x, y) {
  for (const p of peds) if (p.kind === 'gang' && !p.dead && distXY(p.x, p.y, x, y) < 500) p.hostile = true;
}

function hurtCar(c, dmg, owner) {
  if (c.dead || dmg <= 0) return;
  c.hp -= dmg;
  if (owner) c.lastHitBy = owner;
  if (c.hp <= 0 && c.burnT === null) {
    c.burnT = dmg > 70 ? 0.15 : 3;    // загорелась — скоро взрыв
    if (owner === 'player' && c.type === 'police') crime(0.3, 1);
  }
}

function explodeCar(c) {
  c.dead = true;
  c.burnT = null;
  c.speed = 0;
  c.sirenOn = false;
  c.chase = false;
  const owner = c.lastHitBy;
  if (c.driver === 'player') { exitCar(true); hurtPlayer(120); }
  c.driver = null;
  explode(c.x, c.y, 120, 110, owner === 'player' ? 'player' : 'car');
  if (owner === 'player') crime(0.3, 1);
}

// Взрыв: урон всем вокруг, частицы, звук, тряска камеры
function explode(x, y, radius, dmg, owner) {
  if (owner === 'player' && typeof netExplosion === 'function') netExplosion(x, y, radius, dmg);
  for (let i = 0; i < 26; i++) {
    const a = rand(0, Math.PI * 2), s = rand(40, 260);
    addParticle({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(0.4, 0.9), max: 0.9, size: rand(10, 20), grow: -8, color: choice(['255,140,20', '255,210,60', '255,80,10']), type: 'fire' });
  }
  for (let i = 0; i < 14; i++) spawnSmoke(x + rand(-30, 30), y + rand(-30, 30), true);
  spawnSparks(x, y, 20);
  addDecal(x, y, rand(40, 55), 'scorch');
  addFlash(x, y, 380, 0.6);
  Sound.explosion(Sound.volAt(x, y) * 0.9 + 0.1);
  cam.shake += 18 * Sound.volAt(x, y);
  for (const p of peds) {
    if (p.dead) continue;
    const d = distXY(p.x, p.y, x, y);
    if (d < radius) {
      hurtPed(p, dmg * (1 - d / radius) + 20, owner, x, y);
      const a = Math.atan2(p.y - y, p.x - x);
      moveCircle(p, Math.cos(a) * 30, Math.sin(a) * 30, 8, pedBlockedFree);
    }
  }
  for (const c of cars) {
    if (c.dead) continue;
    const d = distXY(c.x, c.y, x, y);
    if (d < radius + c.T.len / 2) hurtCar(c, dmg * clamp(1 - d / (radius + c.T.len / 2), 0.2, 1) * 1.2, owner);
  }
  if (!player.inCar && !player.dead) {
    const d = distXY(player.x, player.y, x, y);
    if (d < radius) hurtPlayer(dmg * (1 - d / radius) * 0.9);
  }
  alertPeds(x, y, 550, owner === 'player');
}

/* ===================== 12. ОРУЖИЕ И СТРЕЛЬБА ===================== */
function giveWeapon(id, ammo) {
  const w = WEAPONS[id];
  if (w.melee) player.ammo[id] = Infinity;
  else player.ammo[id] = (player.ammo[id] || 0) + ammo;
}
function ownedWeapons() { return WEAPON_ORDER.filter(id => player.ammo[id] !== undefined); }
function switchWeapon(d) {
  const list = ownedWeapons();
  let i = list.indexOf(player.weapon);
  i = (i + d + list.length) % list.length;
  player.weapon = list[i];
  Sound.click();
}

// Универсальный выстрел: src — кто стреляет, owner — 'player' / 'cop' / 'gang'
function fireWeapon(src, angle, wid, owner, ignoreCar, targetDist = 250) {
  const w = WEAPONS[wid];
  const ox = src.x + Math.cos(angle) * 16, oy = src.y + Math.sin(angle) * 16;
  const vol = owner === 'player' ? 1 : Sound.volAt(src.x, src.y);
  if (w.melee) { meleeAttack(src, angle, w); return; }
  if (w.throw) {
    const d = clamp(targetDist, 80, 420);
    projectiles.push({ type: 'grenade', x: ox, y: oy, vx: Math.cos(angle) * d * 2.5, vy: Math.sin(angle) * d * 2.5, fuse: 2, owner, t: 0 });
    Sound.shot('throw', vol);
    return;
  }
  if (w.rocket) {
    projectiles.push({ type: 'rocket', x: ox, y: oy, vx: Math.cos(angle) * 650, vy: Math.sin(angle) * 650, life: 2, owner, ignoreCar, angle });
    Sound.shot('rocket', vol);
    alertPeds(ox, oy, 350, owner === 'player');
    return;
  }
  const dmgMul = owner === 'player' ? 1 : 0.4;   // NPC стреляют слабее
  for (let i = 0; i < w.pellets; i++) {
    const a = angle + rand(-w.spread, w.spread);
    const sp = w.speed * rand(0.9, 1.1);
    bullets.push({ x: ox, y: oy, px: ox, py: oy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.75, dmg: w.dmg * dmgMul, owner, ignoreCar, shooter: src });
  }
  addParticle({ x: ox + Math.cos(angle) * 6, y: oy + Math.sin(angle) * 6, vx: 0, vy: 0, life: 0.05, max: 0.05, size: 7, grow: 0, color: '255,230,120', type: 'fire' });
  addFlash(ox, oy, 120, 0.06);
  Sound.shot(w.sound, vol);
  alertPeds(ox, oy, 380, owner === 'player');
}

// Ближний бой (кулаки, бита)
function meleeAttack(src, angle, w) {
  let hit = false;
  for (const p of peds) {
    if (p === src || p.dead) continue;
    const d = dist(p, src);
    if (d < w.range + 10 && Math.abs(angDiff(angle, Math.atan2(p.y - src.y, p.x - src.x))) < 1.0) {
      hurtPed(p, w.dmg, 'player', src.x, src.y);
      moveCircle(p, Math.cos(angle) * 12, Math.sin(angle) * 12, 8, pedBlockedFree);
      hit = true;
      break;
    }
  }
  if (!hit && src === player && typeof netMelee === 'function') hit = netMelee(src, angle, w);
  if (!hit) {
    // удар по машине
    const hx = src.x + Math.cos(angle) * w.range, hy = src.y + Math.sin(angle) * w.range;
    for (const c of cars) {
      if (!c.dead && pointInCar(c, hx, hy, 4)) { hurtCar(c, w.dmg * 0.4, 'player'); spawnSparks(hx, hy, 4); hit = true; break; }
    }
  }
  if (hit) Sound.punch(); else Sound.shot('swing');
}

// Атака игрока
function playerAttack() {
  const p = player;
  if (p.attackCd > 0 || p.dead) return;
  // танк стреляет снарядами
  if (p.inCar && p.inCar.type === 'tank') {
    const c = p.inCar;
    p.attackCd = 1.0;
    const tx = c.x + Math.cos(c.turret) * 60, ty = c.y + Math.sin(c.turret) * 60;
    projectiles.push({ type: 'rocket', x: tx, y: ty, vx: Math.cos(c.turret) * 800, vy: Math.sin(c.turret) * 800, life: 1.6, owner: 'player', ignoreCar: c, angle: c.turret });
    Sound.shot('shotgun'); Sound.shot('rocket');
    cam.shake += 6;
    return;
  }
  const w = WEAPONS[p.weapon];
  if (p.inCar && (w.melee || w.throw)) return;    // из машины только огнестрел
  const ammo = p.ammo[p.weapon];
  if (!w.melee && ammo <= 0 && !cheats.infAmmo) {
    p.attackCd = 0.4;
    Sound.click();
    showMessage('Нет патронов!', 1, '#f66');
    return;
  }
  p.attackCd = w.rate;
  const aim = aimAngle();
  let src = p, ignore = null;
  if (p.inCar) {
    const c = p.inCar;
    ignore = c;
    src = { x: c.x + Math.cos(aim) * c.T.wid * 0.6, y: c.y + Math.sin(aim) * c.T.wid * 0.6 };
  }
  fireWeapon(src, aim, p.weapon, 'player', ignore, clamp(430 - cam.pitch * 380, 120, 430));
  if (!w.melee && !cheats.infAmmo) p.ammo[p.weapon]--;
}

// Игрок целится туда, куда смотрит камера (перекрестие в центре экрана)
function aimAngle() { return cam.yaw; }

function updateBullets(dt) {
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    let remove = false;
    const steps = 3;
    for (let s = 0; s < steps && !remove; s++) {
      b.x += b.vx * dt / steps;
      b.y += b.vy * dt / steps;
      if (solidAt(b.x, b.y)) { spawnSparks(b.x, b.y, 3); remove = true; break; }
      // машины
      for (const c of cars) {
        if (c === b.ignoreCar || c.sinking || Math.abs(c.x - b.x) > 60 || Math.abs(c.y - b.y) > 60) continue;
        if (pointInCar(c, b.x, b.y)) {
          hurtCar(c, b.dmg * 0.6, b.owner);
          spawnSparks(b.x, b.y, 3);
          remove = true;
          break;
        }
      }
      if (remove) break;
      // люди
      for (const p of peds) {
        if (p.dead || p === b.shooter) continue;
        if (b.owner === 'cop' && p.kind === 'cop') continue;
        if (b.owner === 'gang' && p.kind === 'gang') continue;
        if (Math.abs(p.x - b.x) < 11 && Math.abs(p.y - b.y) < 11) {
          hurtPed(p, b.dmg, b.owner, b.x - b.vx * 0.1, b.y - b.vy * 0.1);
          remove = true;
          break;
        }
      }
      if (typeof netBulletHit === 'function' && netBulletHit(b)) { remove = true; break; }
      if (remove) break;
      // игрок
      if (b.owner !== 'player' && !player.inCar && !player.dead && Math.abs(player.x - b.x) < 11 && Math.abs(player.y - b.y) < 11) {
        hurtPlayer(b.dmg);
        spawnBlood(b.x, b.y, 4);
        remove = true;
      }
    }
    b.life -= dt;
    if (remove || b.life <= 0) bullets.splice(i, 1);
  }
}

function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const g = projectiles[i];
    let boom = false;
    if (g.type === 'grenade') {
      g.t += dt;
      const nx = g.x + g.vx * dt, ny = g.y + g.vy * dt;
      if (solidAt(nx, g.y)) g.vx *= -0.5; else g.x = nx;
      if (solidAt(g.x, ny)) g.vy *= -0.5; else g.y = ny;
      const f = Math.exp(-2.5 * dt);
      g.vx *= f; g.vy *= f;
      g.fuse -= dt;
      if (g.fuse <= 0) boom = true;
    } else {
      // ракета
      g.x += g.vx * dt; g.y += g.vy * dt;
      g.life -= dt;
      spawnSmoke(g.x - g.vx * 0.02, g.y - g.vy * 0.02, false);
      if (solidAt(g.x, g.y) || g.life <= 0) boom = true;
      for (const c of cars) if (!boom && c !== g.ignoreCar && !c.sinking && pointInCar(c, g.x, g.y, 4)) boom = true;
      for (const p of peds) if (!boom && !p.dead && distXY(p.x, p.y, g.x, g.y) < 14) boom = true;
    }
    if (boom) {
      explode(g.x, g.y, g.type === 'grenade' ? 110 : 120, 130, g.owner);
      projectiles.splice(i, 1);
    }
  }
}

/* ===================== 13. МАШИНЫ: ВОЖДЕНИЕ И ИИ ===================== */
// Управление машиной игроком
function driveCar(c, dt) {
  const up = keys.KeyW || keys.ArrowUp, down = keys.KeyS || keys.ArrowDown;
  const left = keys.KeyA || keys.ArrowLeft, right = keys.KeyD || keys.ArrowRight;
  const handbrake = keys.Space && c.type !== 'tank';
  const T = c.T;
  const broken = c.hp < c.maxHp * 0.15 ? 0.6 : 1;   // разбитая машина едет хуже
  if (up) {
    if (c.speed < 0) c.speed += T.accel * 2 * dt;
    else c.speed = Math.min(T.maxSpeed * broken, c.speed + T.accel * dt);
  } else if (down) {
    if (c.speed > 0) c.speed -= T.accel * 1.8 * dt;
    else c.speed = Math.max(-T.maxSpeed * 0.4, c.speed - T.accel * 0.7 * dt);
  } else {
    const f = 120 * dt;
    c.speed = Math.abs(c.speed) < f ? 0 : c.speed - Math.sign(c.speed) * f;
  }
  if (handbrake) {
    const f = 550 * dt;
    c.speed = Math.abs(c.speed) < f ? 0 : c.speed - Math.sign(c.speed) * f;
  }
  // руль поворачивается плавно, а на скорости — меньше (машину не дёргает)
  const steerIn = (right ? 1 : 0) - (left ? 1 : 0);
  c.steerIn = c.steerIn || 0;
  const rate = steerIn ? 3.0 : 6;          // руль крутится ещё плавнее
  c.steerIn += clamp(steerIn - c.steerIn, -rate * dt, rate * dt);
  const steer = Math.abs(c.steerIn) < 0.02 ? 0 : c.steerIn;
  if (steer) {
    const v = Math.abs(c.speed);
    const factor = clamp(c.speed / 120, -1, 1) * (handbrake ? 1 : 0.62 + 0.38 * Math.min(1, 150 / Math.max(150, v)));
    const na = c.angle + steer * T.turn * 0.68 * factor * dt * (handbrake ? 1.6 : 1);
    if (!carBlocked(c, c.x, c.y, na)) c.angle = na;
  }
  // с сиреной машины впереди уступают дорогу
  if (c.sirenOn) { c.sirT = (c.sirT || 0) - dt; if (c.sirT <= 0) { c.sirT = 0.6; hornScare(c); } }
  if (handbrake && Math.abs(c.speed) > 150 && steer) {
    // следы шин при заносе
    if (Math.random() < 0.5) addDecal(c.x - Math.cos(c.angle) * c.T.len * 0.35, c.y - Math.sin(c.angle) * c.T.len * 0.35, 5, 'skid');
    spawnSmoke(c.x - Math.cos(c.angle) * c.T.len * 0.4, c.y - Math.sin(c.angle) * c.T.len * 0.4, false);
  }
  physicsMove(c, dt);
  if (c.type === 'tank') c.turret = aimAngle();
}

/* ---------- САМОЛЁТЫ ----------
   W / S — газ больше / меньше (на земле S ещё и тормоз)
   A / D — поворот (в воздухе самолёт кренится)
   Пробел — нос вверх (взлёт и набор высоты), Shift — нос вниз (снижение)
   Взлететь можно, только разогнавшись. Слишком резкая посадка или удар о дом — взрыв. */
const MAX_ALT = 260;     // потолок полёта, метры

function flyPlane(c, dt) {
  const T = c.T;
  const up = keys.KeyW || keys.ArrowUp, down = keys.KeyS || keys.ArrowDown;
  const steer = ((keys.KeyD || keys.ArrowRight) ? 1 : 0) - ((keys.KeyA || keys.ArrowLeft) ? 1 : 0);
  const pitchIn = (keys.Space ? 1 : 0) - ((keys.ShiftLeft || keys.ShiftRight) ? 1 : 0);
  const air = c.alt > 0.3;
  // газ и скорость
  c.throttle = clamp(c.throttle + ((up ? 1 : 0) - (down ? 1 : 0)) * 0.55 * dt, 0, 1);
  const target = c.throttle * T.maxSpeed;
  c.speed += clamp(target - c.speed, -T.accel * 0.5 * dt, T.accel * dt);
  if (!air && down) c.speed = Math.max(0, c.speed - 260 * dt);     // тормоза шасси
  c.speed = Math.max(0, c.speed);
  // поворот: в воздухе через крен, на земле — рулением передним колесом
  c.bank = lerp(c.bank, air ? steer * 0.65 : 0, Math.min(1, 2.5 * dt));
  if (air) c.angle += (c.bank / 0.65) * T.turn * dt;
  else if (steer) {
    const na = c.angle + steer * clamp(c.speed / 120, 0, 1) * 1.1 * dt;
    if (!carBlocked(c, c.x, c.y, na)) c.angle = na;
  }
  // подъёмная сила: 0 — мало скорости, 1 — можно лететь
  const lift = clamp((c.speed - T.lift * 0.8) / (T.lift * 0.4), 0, 1);
  let vsTarget;
  if (lift <= 0) vsTarget = air ? -10 : 0;                     // сваливание
  else vsTarget = pitchIn * 14 * lift - (1 - lift) * 5;
  if (c.alt <= 0 && vsTarget < 0) vsTarget = 0;
  // у самой земли при достаточной скорости самолёт сам выравнивается (мягкая посадка)
  if (air && c.alt < 6 && lift > 0.4) vsTarget = Math.max(vsTarget, -3);
  c.vs = lerp(c.vs, vsTarget, Math.min(1, 1.6 * dt));
  if (c.alt >= MAX_ALT && c.vs > 0) c.vs = 0;
  c.pitchA = lerp(c.pitchA, (air || c.vs > 0.2) ? clamp(c.vs / 28, -0.45, 0.45) : 0, Math.min(1, 4 * dt));
  c.propRot += (8 + c.throttle * 60) * dt;
  movePlane(c, dt);
}

// Перемещение самолёта и проверка столкновений
function movePlane(c, dt) {
  const air = c.alt > 0;
  const vx = Math.cos(c.angle) * c.speed * dt, vy = Math.sin(c.angle) * c.speed * dt;
  if (!air && c.vs <= 0) {
    // на земле — как машина (здания и столбы мешают)
    c.alt = 0;
    physicsMove(c, dt);
    return;
  }
  c.x = clamp(c.x + vx, -FLY_MARGIN, WORLD + FLY_MARGIN);
  c.y = clamp(c.y + vy, -FLY_MARGIN, WORLD + FLY_MARGIN);
  c.alt = clamp(c.alt + c.vs * dt, 0, MAX_ALT);
  // врезались в дом?
  const tx = Math.floor(c.x / TILE), ty = Math.floor(c.y / TILE);
  const roof = (tx >= 0 && ty >= 0 && tx < MAP_SIZE && ty < MAP_SIZE) ? tileHeight[ty * MAP_SIZE + tx] : 0;
  if (roof > 0 && c.alt < roof + 0.5) {
    c.x -= vx * 2; c.y -= vy * 2;
    crashPlane(c, 'Самолёт врезался в здание!');
    return;
  }
  // касание земли
  if (c.alt <= 0) {
    c.alt = 0;
    if (c.vs < -8 || tileAtPx(c.x, c.y) === T_BUILD) crashPlane(c, 'Жёсткая посадка!');
    else if (c.driver === 'player') { showMessage('Посадка!', 1.5, '#9f9'); cam.shake += 4; }
    c.vs = 0;
  }
}

function crashPlane(c, text) {
  if (c.dead) return;
  if (c.driver === 'player') showBig(text, '#f55', 2.5);
  c.alt = 0; c.vs = 0;
  c.lastHitBy = c.driver === 'player' ? null : c.lastHitBy;
  explodeCar(c);
  cam.shake += 25;
}

// Самолёт без пилота: на земле катится и тормозит, в воздухе падает
function planeIdle(c, dt) {
  c.throttle = 0;
  c.bank *= Math.pow(0.3, dt);
  c.propRot += c.speed * 0.02 * dt;
  if (c.alt > 0) {
    c.vs -= 9.8 * dt;
    c.pitchA = lerp(c.pitchA, -0.4, Math.min(1, dt));
    movePlane(c, dt);
  } else {
    c.alt = 0; c.vs = 0;
    c.pitchA = lerp(c.pitchA, 0, Math.min(1, 4 * dt));
    const f = 150 * dt;
    c.speed = Math.abs(c.speed) < f ? 0 : c.speed - Math.sign(c.speed) * f;
    if (c.speed) physicsMove(c, dt);
  }
}

// Стоянки самолётов в аэропорту: если самолёт угнали или взорвали, ставим новый
function refillPlanes(force) {
  for (const s of LOC.planeSpots) {
    if (!force && distXY(s.x, s.y, player.x, player.y) < 1100) continue;   // не на глазах у игрока
    if (cars.some(c => !c.dead && !c.sinking && distXY(c.x, c.y, s.x, s.y) < 160)) continue;
    const c = makeCar(s.type, s.x, s.y, s.angle, null);
    c.keep = true;
    c.color = s.type === 'jet' ? '#eef1f5' : choice(c.T.colors);
    cars.push(c);
  }
}

// Есть ли препятствие перед машиной ИИ
function obstacleAhead(c) {
  const fx = Math.cos(c.angle), fy = Math.sin(c.angle);
  const look = c.T.len / 2 + 30 + c.speed * 0.45;
  const test = (o, hw) => {
    const dx = o.x - c.x, dy = o.y - c.y;
    const lx = dx * fx + dy * fy;
    if (lx <= 0 || lx > look + hw) return false;
    const ly = -dx * fy + dy * fx;
    return Math.abs(ly) < c.T.wid / 2 + hw + 4;
  };
  for (const o of cars) {
    if (o === c || o.sinking || o.alt > 2 || Math.abs(o.x - c.x) > 250 || Math.abs(o.y - c.y) > 250 || (o.lvl || 0) !== (c.lvl || 0)) continue;
    if (test(o, o.T.wid / 2)) { c.ahead = o; return true; }
  }
  if (!player.dead && !player.inCar && !player.jetpack && test(player, 8)) return true;
  for (const p of peds) {
    if (p.dead || Math.abs(p.x - c.x) > 200 || Math.abs(p.y - c.y) > 200) continue;
    if (test(p, 8)) return true;
  }
  return false;
}

// Выбор поворота на перекрёстке (vs, hs — начала вертикальной и горизонтальной дорог)
function planTurn(c, vs, hs) {
  const can = d => d === 0 ? hRoadAt(vs + ROAD_W, hs + 1) === hs : d === 2 ? hRoadAt(vs - 1, hs + 1) === hs
    : d === 1 ? vRoadAt(vs + 1, hs + ROAD_W) === vs : vRoadAt(vs + 1, hs - 1) === vs;
  const straight = c.dir, right = (c.dir + 1) % 4, left = (c.dir + 3) % 4;
  const opts = [];
  if (can(straight)) opts.push(straight, straight, straight);
  if (can(right)) opts.push(right);
  if (can(left)) opts.push(left);
  if (!opts.length) { c.turn = null; c.dir = (c.dir + 2) % 4; c.lane = 0; return; }   // тупик — разворот
  const nd = choice(opts);
  if (nd === c.dir) { c.turn = null; return; }
  // направо — в правую полосу, налево — в левую
  const lane = nd === right ? 0 : 1;
  const at = laneCoord(nd, nd === 1 || nd === 3 ? vs : hs, lane);
  c.turn = { dir: nd, at, lane };
}

// Водитель бросает машину (например, если её вытолкнуло с дороги)
function abandonCar(c) {
  const side = { x: c.x - Math.sin(c.angle) * (c.T.wid / 2 + 14), y: c.y + Math.cos(c.angle) * (c.T.wid / 2 + 14) };
  if (!solidAt(side.x, side.y)) {
    const p = makePed(c.driver === 'cop' ? 'cop' : 'civ', side.x, side.y);
    peds.push(p);
  }
  c.driver = null;
}

// ИИ обычного трафика: едет по полосам, поворачивает на перекрёстках
function updateAICar(c, dt) {
  const T = c.T;
  const dv = DIRS[c.dir];
  if (c.ignoreT > 0) c.ignoreT -= dt;
  let target = T.cruise * (c.panic > 0 ? 1.7 : 1);
  if (c.turn) target = Math.min(target, 110);
  // светофор: на красный тормозим плавно до стоп-линии (паникующие и скорая с сиреной — едут)
  const red = c.panic > 0 || c.sirenOn ? null : redLightAhead(c);
  if (red !== null) target = Math.min(target, red < 4 ? 0 : Math.sqrt(red) * 18);
  c.queued = red !== null && red < 60;
  c.ahead = null;
  if (c.ignoreT <= 0 && obstacleAhead(c)) {
    target = 0;
    // стоим в очереди на светофоре — это не «застряли»
    c.queued = (red !== null && red < 60) || !!(c.ahead && c.ahead.queued && c.ahead.speed < 30);
    if (!c.queued) c.blockedT += dt;
    if (c.blockedT > 5) { c.ignoreT = 1.5; c.blockedT = 0; }
  } else c.blockedT = Math.max(0, c.blockedT - dt);
  if (c.speed < target) c.speed = Math.min(target, c.speed + T.accel * 0.7 * dt);
  else c.speed = Math.max(target, c.speed - 500 * dt);

  c.x += dv.x * c.speed * dt;
  c.y += dv.y * c.speed * dt;
  if (c.yieldT > 0) c.yieldT -= dt;

  // держимся своей полосы (смена полосы — плавно, с поворотом кузова)
  const ctx = Math.floor(c.x / TILE), cty = Math.floor(c.y / TILE);
  const horiz = c.dir === 0 || c.dir === 2;
  let rs = horiz ? hRoadAt(ctx, cty) : vRoadAt(ctx, cty);
  if (rs < 0 && c.lvl === 1) { const op = opAt(c.x, c.y); if (op) rs = op.b; }   // на эстакаде над перекрёстком
  if (rs < 0) { abandonCar(c); return; }
  const want = laneCoord(c.dir, rs, c.lane || 0), cur = horiz ? c.y : c.x, delta = want - cur;
  const kL = Math.min(1, (Math.abs(delta) > 20 ? 1.6 : 4) * dt);
  if (horiz) c.y += delta * kL; else c.x += delta * kL;
  const sgn = c.dir === 0 || c.dir === 3 ? 1 : -1;
  const tilt = clamp(delta * 0.005, -0.28, 0.28) * sgn * Math.min(1, c.speed / 80);
  c.angle += angDiff(c.angle, c.dir * Math.PI / 2 + tilt) * Math.min(1, 8 * dt);

  // перекрёстки
  const vs = vRoadAt(ctx, cty), hs = hRoadAt(ctx, cty);
  if (vs >= 0 && hs >= 0) {
    const key = vs * 1000 + hs;
    if (c.lastInter !== key) { c.lastInter = key; planTurn(c, vs, hs); }
  }
  if (c.turn) {
    const t = c.turn;
    let passed;
    if (c.dir === 0) passed = c.x >= t.at;
    else if (c.dir === 2) passed = c.x <= t.at;
    else if (c.dir === 1) passed = c.y >= t.at;
    else passed = c.y <= t.at;
    if (passed) {
      if (c.dir === 0 || c.dir === 2) c.x = t.at; else c.y = t.at;
      c.dir = t.dir;
      c.lane = t.lane;
      c.turn = null;
    }
  }

  // патрульные на 4+ звёздах начинают погоню, если видят игрока
  if (c.type === 'police' && stars() >= 4) {
    const tg = player.inCar || player;
    if (dist(c, tg) < 500 && lineOfSight(c.x, c.y, tg.x, tg.y)) startChase(c);
  }
}

function startChase(c) {
  c.chase = true;
  c.driver = 'cop';
  c.sirenOn = true;
  c.turn = null;
}

// ИИ полицейской погони
function updateChaseCar(c, dt) {
  const tgt = player.inCar || player;
  const d = dist(c, tgt);
  if (stars() === 0 || player.dead) {
    // погоня окончена — машина просто останавливается
    c.chase = false;
    c.sirenOn = false;
    c.speed *= 0.95;
    physicsMove(c, dt);
    return;
  }
  if (c.reverseT > 0) {
    c.reverseT -= dt;
    c.speed = Math.max(c.speed - 600 * dt, -160);
    c.angle -= c.revSteer * 1.8 * dt;
    physicsMove(c, dt);
    return;
  }
  const desired = Math.atan2(tgt.y - c.y, tgt.x - c.x);
  const da = angDiff(c.angle, desired);
  c.angle += clamp(da, -2.6 * dt, 2.6 * dt) * (Math.abs(c.speed) > 20 ? 1 : 0.4);
  let targetSpeed = c.T.maxSpeed * 0.85 * (stars() >= 6 ? 1.15 : 1);
  if (!player.inCar && d < 220) targetSpeed = d < 130 ? 0 : 120;
  if (Math.abs(da) > 1.2) targetSpeed *= 0.5;
  if (c.speed < targetSpeed) c.speed += c.T.accel * dt;
  else c.speed = Math.max(targetSpeed, c.speed - 500 * dt);
  const hit = physicsMove(c, dt);
  if (hit || (Math.abs(c.speed) < 15 && targetSpeed > 50)) c.stuck += dt;
  else c.stuck = Math.max(0, c.stuck - dt);
  if (c.stuck > 1) { c.stuck = 0; c.reverseT = 0.9; c.revSteer = Math.random() < 0.5 ? -1 : 1; }
  // полицейские выходят из машины, если игрок пешком
  if (!player.inCar && d < 180 && !c.deployed && Math.abs(c.speed) < 60) {
    c.deployed = true;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      const px = c.x - Math.sin(c.angle) * (c.T.wid / 2 + 14) * s, py = c.y + Math.cos(c.angle) * (c.T.wid / 2 + 14) * s;
      if (!solidAt(px, py)) { const cop = makePed('cop', px, py); cop.state = 'chase'; peds.push(cop); }
    }
    c.driver = null;
    c.chase = false;
  }
}

function updateCars(dt) {
  for (const c of cars) {
    if (c !== player.inCar) updateLevel(c);
    // в воде машина тонет
    if (!c.T.boat && !c.sinking && c.alt < 0.3 && c.vs <= 0 && tileAtPx(c.x, c.y) === T_WATER) {
      c.sinking = 0.001;
      Sound.splash();
      if (c.driver === 'player') exitCar(true);
      c.driver = null;
      c.chase = false;
      c.sirenOn = false;
    }
    if (c.sinking) {
      c.sinking += dt;
      c.speed *= Math.pow(0.1, dt);
      c.x += Math.cos(c.angle) * c.speed * dt;
      c.y += Math.sin(c.angle) * c.speed * dt;
      continue;
    }
    if (c.dead) {
      c.speed *= Math.pow(0.05, dt);
      if (Math.abs(c.speed) > 1) physicsMove(c, dt);
      if (Math.random() < 0.08) spawnSmoke(c.x + rand(-10, 10), c.y + rand(-10, 10), true);
      continue;
    }
    if (c.T.heli) { if (c.driver === 'player') flyHeli(c, dt); else heliIdle(c, dt); }
    else if (c.T.boat) { if (c.driver === 'player') driveBoat(c, dt); else boatIdle(c, dt); }
    else if (c.T.fly) { if (c.driver === 'player') flyPlane(c, dt); else planeIdle(c, dt); }
    else if (c.jacked) { /* угоняют: машина стоит (см. updateJack) */ }
    else if (c.driver === 'player') driveCar(c, dt);
    else if (c.chase) updateChaseCar(c, dt);
    else if (c.driver === 'ai' || c.driver === 'cop') updateAICar(c, dt);
    else {
      // пустая машина катится и останавливается
      const f = 200 * dt;
      c.speed = Math.abs(c.speed) < f ? 0 : c.speed - Math.sign(c.speed) * f;
      if (c.speed) physicsMove(c, dt);
    }
    if (c.panic > 0) c.panic -= dt;
    // живость в 3D: колёса крутятся, передние поворачивают, кузов кренится в поворотах и клюёт при торможении
    if (dt > 0) {
      const turnRate = angDiff(c.prevAngle, c.angle) / dt;
      const acc = (c.speed - c.prevSpeed) / dt;
      c.prevAngle = c.angle; c.prevSpeed = c.speed;
      const k = Math.min(1, 8 * dt);
      c.wheelRot += c.speed * S / 0.34 * dt;
      c.steerVis = lerp(c.steerVis, clamp(turnRate * 0.35 * Math.sign(c.speed || 1), -0.5, 0.5), k);
      c.rollVis = lerp(c.rollVis, clamp(-turnRate * c.speed * S * 0.006, -0.07, 0.07), k);
      c.pitchVis = lerp(c.pitchVis, clamp(acc * S * 0.012, -0.05, 0.04), k);
      c.braking = acc < -40 && c.speed > 5;
      c.doorOpen = c.jacked ? c.doorOpen : Math.max(0, (c.doorOpen || 0) - dt * 1.6);
      if (c.driverHit > 0) c.driverHit -= dt;
    }
    // дым и огонь при повреждениях
    const r = c.hp / c.maxHp;
    c.smokeT -= dt;
    if (c.smokeT <= 0 && r < 0.45) {
      c.smokeT = r < 0.2 ? 0.04 : 0.12;
      const fx = c.x + Math.cos(c.angle) * c.T.len * 0.3, fy = c.y + Math.sin(c.angle) * c.T.len * 0.3;
      spawnSmoke(fx, fy, r < 0.25);
      if (r < 0.2 || c.burnT !== null) spawnFire(fx, fy);
    }
    if (c.burnT !== null) {
      spawnFire(c.x + rand(-15, 15), c.y + rand(-10, 10));
      c.burnT -= dt;
      if (c.burnT <= 0) explodeCar(c);
    }
  }
  cars = cars.filter(c => c.sinking < 2.5 || c.mission);
}

/* ===================== 14. ПЕШЕХОДЫ И ПОЛИЦИЯ ===================== */
function pickWalkDir(p) {
  const opts = [];
  for (let d = 0; d < 4; d++) {
    const dv = DIRS[d];
    if (pedTileOk(tileAtPx(p.x + dv.x * TILE * 0.6, p.y + dv.y * TILE * 0.6))) opts.push(d);
  }
  const noBack = opts.filter(d => d !== (p.dir + 2) % 4);
  if (noBack.length) p.dir = choice(noBack);
  else if (opts.length) p.dir = choice(opts);
  else p.dir = randInt(0, 3);
  p.timer = rand(3, 9);
}

function updatePed(p, dt) {
  if (p.dead) { p.deadTimer -= dt; return; }
  p.idle = (p.idle || 0) + dt;
  // сбитый с ног (например, выкинутый из машины) лежит, потом встаёт
  if (p.state === 'dragged') { p.speedNow = 0; return; }   // его вытаскивают из машины (см. updateJack)
  if (p.state === 'knocked') {
    p.speedNow = 0;
    if (p.throwT > 0) p.throwT -= dt;
    p.timer -= dt;
    if (p.timer <= 0) {
      if (p.aggressive && p.kind === 'civ') { p.state = 'fight'; p.timer = 8; }
      else flee(p, player.x, player.y);
    }
    return;
  }
  p.punchCd -= dt;
  p.shootCd -= dt;
  const target = player.inCar || player;
  const pd = dist(p, target);
  let speed = 0, moveAng = p.angle;
  let face = null;

  // полиция и банда решают, нападать ли
  if (p.kind === 'cop') {
    if (stars() > 0 && !player.dead) p.state = 'chase';
    else if (p.state === 'chase') { p.state = 'walk'; pickWalkDir(p); }
  }
  if (p.kind === 'gang') {
    if (p.hostile && !player.dead && pd < 700) p.state = 'chase';
    else if (p.state === 'chase') { p.state = 'walk'; pickWalkDir(p); }
  }

  switch (p.state) {
    case 'walk': {
      // люди иногда останавливаются: оглядываются, говорят по телефону
      if (p.pause > 0) {
        p.pause -= dt;
        if (pd < 160 && !player.dead) face = Math.atan2(target.y - p.y, target.x - p.x);   // смотрят на игрока
        break;
      }
      if (Math.random() < dt * 0.07) { p.pause = rand(1.5, 4.5); break; }
      const onOk = pedTileOk(tileAtPx(p.x, p.y));
      const dv = DIRS[p.dir];
      speed = p.speed;
      moveAng = Math.atan2(dv.y, dv.x);
      const hit = moveCircle(p, dv.x * speed * dt, dv.y * speed * dt, 8, onOk ? pedBlockedWalk : pedBlockedFree);
      p.timer -= dt;
      if (hit || p.timer <= 0) pickWalkDir(p);
      break;
    }
    case 'flee': {
      const a = Math.atan2(p.y - p.fy, p.x - p.fx) + Math.sin(p.anim * 0.3) * 0.4;
      speed = 70;
      moveAng = a;
      const hit = moveCircle(p, Math.cos(a) * speed * dt, Math.sin(a) * speed * dt, 8, pedBlockedFree);
      if (hit) { p.fx = p.x + rand(-80, 80); p.fy = p.y + rand(-80, 80); }
      p.timer -= dt;
      if (p.timer <= 0) { p.state = 'walk'; pickWalkDir(p); }
      break;
    }
    case 'fight': {
      p.timer -= dt;
      if (player.dead || pd > 450 || player.inCar || p.timer <= 0) { p.state = 'walk'; pickWalkDir(p); break; }
      moveAng = Math.atan2(target.y - p.y, target.x - p.x);
      face = moveAng;
      if (pd > 22) {
        speed = 75;
        moveCircle(p, Math.cos(moveAng) * speed * dt, Math.sin(moveAng) * speed * dt, 8, pedBlockedFree);
      } else if (p.punchCd <= 0) {
        p.punchCd = 0.8;
        hurtPlayer(6);
        Sound.punch(0.7);
      }
      break;
    }
    case 'chase': {
      moveAng = Math.atan2(target.y - p.y, target.x - p.x);
      face = moveAng;
      const armed = p.kind === 'gang' || stars() >= 2;
      const los = pd < 420 && lineOfSight(p.x, p.y, target.x, target.y);
      if (armed && los && pd < 340) {
        if (pd > 170) {
          speed = 45;
          moveCircle(p, Math.cos(moveAng) * speed * dt, Math.sin(moveAng) * speed * dt, 8, pedBlockedFree);
        }
        if (p.shootCd <= 0) {
          p.shootCd = p.kind === 'cop' ? rand(0.8, 1.4) : rand(0.6, 1.2);
          fireWeapon(p, moveAng + rand(-0.12, 0.12), p.weapon || 'pistol', p.kind, null);
        }
      } else if (!armed && pd < 24 && !player.inCar) {
        if (p.punchCd <= 0) { p.punchCd = 0.9; hurtPlayer(7); Sound.punch(0.7); }
      } else {
        speed = 85;
        const hit = moveCircle(p, Math.cos(moveAng) * speed * dt, Math.sin(moveAng) * speed * dt, 8, pedBlockedFree);
        if (hit) {
          // обход препятствия
          const s = (p.id % 2 ? 1 : -1);
          moveCircle(p, -Math.sin(moveAng) * speed * dt * s, Math.cos(moveAng) * speed * dt * s, 8, pedBlockedFree);
        }
      }
      break;
    }
  }
  // плавный поворот вместо резкого — люди не «щёлкают», как роботы
  const want = face !== null ? face : speed > 0 ? moveAng : p.angle;
  p.angle += angDiff(p.angle, want) * Math.min(1, (face !== null ? 14 : 8) * dt);
  p.speedNow = speed;
  if (speed > 0) p.anim += dt * (speed > 60 ? 7 + speed * 0.06 : 3.2 + speed * 0.12);
}

/* ===================== 15. ИГРОК ===================== */
function updatePlayer(dt) {
  const me = player.inCar || player;
  updateLevel(me);
  if (player.inCar) { player.lvl = me.lvl; player.opIn = me.opIn; }
  SOLID_LVL = me.lvl || 0;
  try { updatePlayer0(dt); } finally { SOLID_LVL = 0; }
}
function updatePlayer0(dt) {
  const p = player;
  if (p.hurtFlash > 0) p.hurtFlash -= dt;
  if (p.dead) {
    p.deadTimer -= dt;
    if (p.deadTimer <= 0) respawn();
    return;
  }
  p.attackCd -= dt;
  if (p.punchT > 0) p.punchT -= dt;
  if (p.jack) { updateJack(dt); return; }
  if (ESTATE.sleep) { p.moving = false; return; }
  const wantFire = mouse.down || keys.Space;

  if (p.inCar) {
    p.x = p.inCar.x;
    p.y = p.inCar.y;
    // стрельба из машины: мышью (пробел — ручник), из танка — мышью и пробелом
    if (!p.inCar.T.fly && (mouse.down || (keys.Space && p.inCar.type === 'tank'))) playerAttack();
    p.oxygen = Math.min(100, p.oxygen + 30 * dt);
    p.inWater = false;
    return;
  }

  // ходьба относительно камеры
  let fwd = 0, side = 0;
  if (keys.KeyW || keys.ArrowUp) fwd += 1;
  if (keys.KeyS || keys.ArrowDown) fwd -= 1;
  if (keys.KeyA || keys.ArrowLeft) side -= 1;
  if (keys.KeyD || keys.ArrowRight) side += 1;
  const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
  let mx = cy * fwd - sy * side, my = sy * fwd + cy * side;
  const run = keys.ShiftLeft || keys.ShiftRight;
  p.inWater = !p.jetpack && (tileAtPx(p.x, p.y) === T_WATER || (tileAtPx(p.x, p.y) === T_ESTATE && estatePool(p.x, p.y)));
  let sp = p.jetpack ? 300 : run ? 105 : 55;
  if (p.inWater) sp = 35;
  p.moving = !!(mx || my);
  p.running = !!run;
  if (p.moving) {
    const l = Math.hypot(mx, my);
    mx /= l; my /= l;
    moveCircle(p, mx * sp * dt, my * sp * dt, 9, p.jetpack ? worldEdge : solidAt);
    p.moveAngle = Math.atan2(my, mx);
    p.anim += dt * (run ? 10.5 : 7);
  }
  // при прицеливании персонаж смотрит туда же, куда камера
  p.aiming = !ESTATE.tennis && (mouse.right || mouse.down || !!keys.Space);
  if (p.aiming) p.angle = cam.yaw;
  else if (p.moving) p.angle += angDiff(p.angle, p.moveAngle) * Math.min(1, 12 * dt);

  if (p.jetpack) {
    spawnFire(p.x - Math.cos(p.angle) * 10, p.y - Math.sin(p.angle) * 10);
    if (Math.random() < 0.3) spawnSmoke(p.x, p.y, false);
  }

  // кислород под водой
  if (p.inWater) {
    if (!cheats.infOxygen) p.oxygen -= 9 * dt;
    if (p.oxygen <= 0) { p.oxygen = 0; hurtPlayer(15 * dt); }
    if (Math.random() < 0.15) addParticle({ x: p.x + rand(-10, 10), y: p.y + rand(-10, 10), vx: 0, vy: -10, life: 0.6, max: 0.6, size: 3, grow: 4, color: '200,230,255', type: 'smoke' });
  } else {
    p.oxygen = Math.min(100, p.oxygen + 30 * dt);
  }

  if (wantFire && !shopOpen && !ESTATE.tennis) playerAttack();
}

// Сесть в ближайшую машину или выйти
function enterExit() {
  const p = player;
  if (p.dead || p.jack) return;
  if (p.jetpack) { p.jetpack = false; showMessage('Реактивный ранец снят', 2); return; }
  if (!p.inCar && estateAction()) return;          // кровать, теннис
  if (p.inCar) { exitCar(false); return; }
  let best = null, bd = 80;
  for (const c of cars) {
    if (c.dead || c.sinking) continue;
    if (c.alt > 2) continue;
    // к самолёту можно подойти сбоку, к лодке и кораблю — с любого места у борта
    const d = (c.T.boat || c.T.heli) && pointInCar(c, p.x, p.y, 70) ? 0 : dist(c, p) - (c.T.fly ? c.T.len * 0.3 : 0);
    if (d < bd) { bd = d; best = c; }
  }
  if (!best) return;
  // у обычных машин — сцена угона: подойти, открыть дверь, (вытащить водителя), сесть
  if (!best.T.fly && !best.T.boat && best.type !== 'tank') {
    if (Math.abs(best.speed) > 260) { showMessage('Машина едет слишком быстро!', 1.2, '#f66'); return; }
    const withDriver = best.driver === 'ai' || best.driver === 'cop';
    p.jack = { car: best, t: 0, driver: withDriver, punched: 0, out: false,
      T: withDriver ? [0.5, 1.0, 2.6, 3.9, 4.25, 4.85] : [0.4, 0.8, 0.8, 0.8, 0.85, 1.4] };
    best.jacked = true;
    if (withDriver) best.panic = 0;
    return;
  }
  boardCar(best);
}

// Точка у двери водителя (левая сторона машины)
function driverDoor(c, extra = 12) {
  const a = c.angle, fx = Math.cos(a), fy = Math.sin(a);
  return { x: c.x + fx * c.T.len * 0.05 + fy * (c.T.wid / 2 + extra), y: c.y + fy * c.T.len * 0.05 - fx * (c.T.wid / 2 + extra) };
}

// Сцена угона по времени:
// T0 — подошли к двери, T1 — дверь открыта, T2 — закончили бить, T3 — вытащили и швырнули,
// T4 — вернулись к двери, T5 — сели и закрыли дверь
function updateJack(dt) {
  const p = player, j = p.jack, c = j.car, T = j.T;
  if (c.dead || c.sinking || p.dead || c.alt > 2) { endJackDrag(j); p.jack = null; c.jacked = false; return; }
  j.t += dt;
  c.speed *= Math.pow(0.01, dt);                  // машина останавливается
  if (Math.abs(c.speed) > 2) physicsMove(c, dt);
  const a = c.angle, fx = Math.cos(a), fy = Math.sin(a);
  const lx = fy, ly = -fx;                        // «влево» от машины — сторона водителя
  const faceCar = a + Math.PI / 2;                // лицом к двери
  const doorFar = driverDoor(c, 14), doorIn = driverDoor(c, 3);
  const outPt = { x: doorFar.x + lx * 16 - fx * 8, y: doorFar.y + ly * 16 - fy * 8 };
  j.lean = 0; j.grab = false;
  // камера сама уходит чуть вбок — видно и героя, и водителя в салоне
  cam.yaw += angDiff(cam.yaw, faceCar - 0.95) * Math.min(1, 2.2 * dt);
  cam.pitch += (0.32 - cam.pitch) * Math.min(1, 2 * dt);
  cam.lastLook = time;

  if (j.t < T[0]) {                               // подходим к двери
    const k = Math.min(1, 9 * dt);
    p.x = lerp(p.x, doorFar.x, k); p.y = lerp(p.y, doorFar.y, k);
    p.angle += angDiff(p.angle, faceCar) * k;
    p.moving = true; p.anim += dt * 10;
  } else if (j.t < T[1]) {                        // тянем ручку, дверь открывается
    p.x = doorFar.x; p.y = doorFar.y; p.angle = faceCar; p.moving = false;
    if (!j.opened) { j.opened = true; Sound.door(); }
    c.doorOpen = (j.t - T[0]) / (T[1] - T[0]);
    j.grab = true;
  } else if (j.driver && j.t < T[2]) {            // наклоняемся в салон и бьём
    c.doorOpen = 1;
    const k = clamp((j.t - T[1]) / 0.25, 0, 1);
    p.x = lerp(doorFar.x, doorIn.x, k); p.y = lerp(doorFar.y, doorIn.y, k); p.angle = faceCar; p.moving = false;
    j.lean = 0.38 * k;
    const n = Math.floor((j.t - T[1] - 0.2) / 0.34);
    if (n >= 0 && n > j.punched - 1 && j.punched < 4) {
      j.punched++;
      p.punchT = 0.2;
      c.driverHit = 0.35;
      Sound.punch();
      spawnBlood(c.x + lx * 4, c.y + ly * 4, 2);
      cam.shake += 1.5;
    }
  } else if (j.driver && j.t < T[3]) {            // хватаем за ворот и вытаскиваем
    c.doorOpen = 1;
    if (!j.ex) startJackDrag(j, c);
    const k = (j.t - T[2]) / (T[3] - T[2]), e = k * k * (3 - 2 * k);
    const ex = j.ex;
    const seat = { x: c.x + lx * 5 + fx * 2, y: c.y + ly * 5 + fy * 2 };
    // водитель: сначала выдёргивается с сиденья к двери, потом его волокут спиной вперёд
    const k1 = clamp(k / 0.35, 0, 1), k2 = clamp((k - 0.35) / 0.65, 0, 1);
    const atDoor = { x: doorIn.x - lx * 2, y: doorIn.y - ly * 2 };
    if (k < 0.35) { ex.x = lerp(seat.x, atDoor.x, k1); ex.y = lerp(seat.y, atDoor.y, k1); }
    else { ex.x = lerp(atDoor.x, outPt.x + fx * 6, k2); ex.y = lerp(atDoor.y, outPt.y + fy * 6, k2); }
    ex.angle = faceCar;                           // смотрит на героя, ноги волочатся
    ex.dSit = 1 - k1;                             // ещё сидит — потом выпрямляется
    ex.dY3 = -0.05 * (1 - k1) + Math.sin(k2 * Math.PI) * 0.05;
    ex.dLean = -0.15 - 0.35 * Math.sin(k2 * Math.PI);    // откинулся назад, его тянут
    ex.dMove = k > 0.3;
    // герой пятится назад, держа водителя
    const pk = clamp((k - 0.1) / 0.9, 0, 1);
    const back = { x: outPt.x + lx * 20, y: outPt.y + ly * 20 };
    p.x = lerp(doorIn.x, back.x, pk * pk * (3 - 2 * pk)); p.y = lerp(doorIn.y, back.y, pk * pk * (3 - 2 * pk));
    p.angle = faceCar; p.moving = pk > 0 && pk < 1; p.anim -= dt * 7;   // шаги назад
    j.grab = true; j.lean = 0.12 - 0.1 * e;
    if (k1 > 0 && k1 < 1 && !j.yank) { j.yank = true; Sound.punch(0.8); cam.shake += 1.2; }
  } else {
    if (j.driver && !j.thrown) throwJackDriver(j, c, lx, ly);
    const t0 = j.driver ? T[3] : T[1];
    // возвращаемся к двери и садимся
    const k = clamp((j.t - t0) / Math.max(0.01, T[4] - t0), 0, 1);
    if (k < 1) {
      p.x = lerp(p.x, doorFar.x, Math.min(1, 10 * dt)); p.y = lerp(p.y, doorFar.y, Math.min(1, 10 * dt));
      p.angle += angDiff(p.angle, faceCar) * Math.min(1, 10 * dt);
      p.moving = distXY(p.x, p.y, doorFar.x, doorFar.y) > 4; if (p.moving) p.anim += dt * 10;
      c.doorOpen = 1;
    } else {
      p.x = doorFar.x; p.y = doorFar.y; p.angle = faceCar; p.moving = false;
      const s = clamp((j.t - T[4]) / (T[5] - T[4]), 0, 1);
      p.sitIn = s;
      c.doorOpen = s > 0.6 ? Math.max(0, 1 - (s - 0.6) / 0.4) : 1;
    }
  }
  if (j.t >= T[5]) {
    p.jack = null; p.sitIn = 0;
    c.jacked = false; c.doorOpen = 0;
    boardCar(c);
  }
}
// водитель становится отдельным человеком, которого тащат
function startJackDrag(j, c) {
  const ex = makePed(c.driver === 'cop' ? 'cop' : 'civ', c.x, c.y);
  if (c.driverLook) { ex.color = c.driverLook.body; ex.skin = c.driverLook.skin; ex.hair = c.driverLook.hair; }
  ex.state = 'dragged';
  ex.lvl = c.lvl; ex.opIn = c.opIn;
  ex.copDriver = c.driver === 'cop';
  ex.hp -= 10;
  peds.push(ex);
  j.ex = ex;
  c.driver = null;
  if (c.type === 'police') crime(0.5, 1); else crime(0.15, 0);
}
// финальный толчок: водитель падает на асфальт
function throwJackDriver(j, c, lx, ly) {
  j.thrown = true;
  const ex = j.ex;
  if (!ex) return;
  ex.tfx = ex.x; ex.tfy = ex.y;
  let fx = ex.x + lx * 14, fy = ex.y + ly * 14;
  if (solidAt(fx, fy)) { fx = ex.x; fy = ex.y; }
  ex.x = fx; ex.y = fy;
  ex.state = 'knocked';
  ex.throwT = 0.45; ex.throwMax = 0.45;
  ex.timer = 2.6;
  player.punchT = 0.3;
  Sound.punch(1.2);
  cam.shake += 2;
}
function endJackDrag(j) {
  if (j && j.ex && j.ex.state === 'dragged') { j.ex.state = 'knocked'; j.ex.timer = 1.5; }
}

function boardCar(best) {
  const p = player;
  // у самолёта и танка пилота просто выталкиваем
  if (best.driver === 'ai' || best.driver === 'cop') {
    const side = driverDoor(best, 16);
    const pos = solidAt(side.x, side.y) ? { x: p.x, y: p.y } : side;
    const ex = makePed(best.driver === 'cop' ? 'cop' : 'civ', pos.x, pos.y);
    if (ex.kind === 'civ') { if (ex.aggressive) { ex.state = 'fight'; ex.timer = 8; } else flee(ex, p.x, p.y); }
    peds.push(ex);
    Sound.punch();
    if (best.type === 'police') crime(0.5, 1); else crime(0.15, 0);
  }
  best.driver = 'player';
  if (typeof R !== 'undefined' && R.env && R.env.night > 0.5) best.lightsOn = true;   // ночью фары уже горят
  best.chase = false;
  best.turn = null;
  if (best.type !== 'police') best.sirenOn = false;
  p.inCar = best;
  Sound.door();
  showMessage(best.T.name, 2, '#9cf');
  if (best.T.heli) showMessage('Вертолёт: подождите, пока раскрутится винт. Пробел — вверх, Shift — вниз, W/S — вперёд/назад, A/D — поворот.', 8, '#ffe680');
  else if (best.T.fly) showMessage('W/S — газ, A/D — поворот, Пробел — нос вверх, Shift — вниз. Разгонитесь и жмите Пробел!', 8, '#ffe680');
  else if (best.T.boat) showMessage('W/S — газ и задний ход, A/D — руль. F у причала — сойти на берег.', 6, '#9cf');
}

function exitCar(force) {
  const p = player, c = p.inCar;
  if (!c) return;
  if (!force && c.alt > 1) { showMessage('Сначала приземлитесь!', 1.5, '#f66'); return; }
  if (!force && Math.abs(c.speed) > 200) { showMessage('Слишком быстро, чтобы выйти!', 1.2, '#f66'); return; }
  const off = c.T.wid / 2 + 14;
  // выходим через дверь водителя (слева), если там стена — через правую
  const opts = [
    { x: c.x + Math.sin(c.angle) * off, y: c.y - Math.cos(c.angle) * off },
    { x: c.x - Math.sin(c.angle) * off, y: c.y + Math.cos(c.angle) * off },
    { x: c.x - Math.cos(c.angle) * (c.T.len / 2 + 14), y: c.y - Math.sin(c.angle) * (c.T.len / 2 + 14) }
  ];
  // с лодки — на причал или берег, если рядом есть суша
  let pos = null;
  if (c.T.boat) {
    for (let k = 0; k < 8 && !pos; k++) {
      const a = c.angle + k * Math.PI / 4, rr = (Math.abs(Math.cos(k * Math.PI / 4)) * c.T.len + Math.abs(Math.sin(k * Math.PI / 4)) * c.T.wid) / 2 + 16;
      const o = { x: c.x + Math.cos(a) * rr, y: c.y + Math.sin(a) * rr };
      if (tileAtPx(o.x, o.y) !== T_WATER && !solidAt(o.x, o.y)) pos = o;
    }
  }
  pos = pos || opts.find(o => !solidAt(o.x, o.y)) || { x: c.x, y: c.y };
  p.x = pos.x; p.y = pos.y;
  p.angle = c.angle - Math.PI / 2;
  p.inCar = null;
  c.driver = null;
  c.horn = false;
  c.doorOpen = 1;           // дверь видна открытой и закрывается сама
  Sound.horn(false);
  cam.inside = false;
  Sound.door();
}

function playerDie() {
  const p = player;
  if (p.dead) return;
  if (p.inCar) exitCar(true);
  p.dead = true;
  p.jetpack = false;
  p.deadTimer = 3.5;
  showBig('ВЫ ПОГИБЛИ', '#e22', 3.5);
  Sound.fail();
  if (mission) failMission('Вы погибли');
}

// Появление у больницы
function respawn() {
  const p = player;
  const lost = Math.min(p.money, Math.max(100, Math.floor(p.money * 0.1)));
  p.money -= lost;
  p.x = LOC.hospital.x; p.y = LOC.hospital.y;
  p.hp = 100; p.armor = 0; p.oxygen = 100;
  p.dead = false;
  heat = 0;
  hideTimer = 0;
  // полиция теряет интерес
  peds = peds.filter(q => q.kind !== 'cop' || distXY(q.x, q.y, p.x, p.y) > 900);
  for (const c of cars) if (c.chase) { c.chase = false; c.sirenOn = false; c.driver = null; }
  cam.tx = p.x * S; cam.tz = p.y * S;
  showMessage(`Больница «Святая Аврора»: счёт за лечение -$${lost}`, 4, '#f99');
}

/* ===================== 16. РОЗЫСК И ПОЯВЛЕНИЕ ПОЛИЦИИ ===================== */
function updateWanted(dt) {
  if (cheats.neverWanted) heat = 0;
  const s = stars();
  if (s === 0) { heat = Math.min(heat, 0.99); hideTimer = 0; return; }
  // видит ли кто-то из полиции игрока
  const tg = player.inCar || player;
  let seen = false;
  for (const p of peds) {
    if (p.kind === 'cop' && !p.dead && distXY(p.x, p.y, tg.x, tg.y) < 500 && lineOfSight(p.x, p.y, tg.x, tg.y)) { seen = true; break; }
  }
  if (!seen) for (const c of cars) {
    if (c.chase && !c.dead && distXY(c.x, c.y, tg.x, tg.y) < 600 && lineOfSight(c.x, c.y, tg.x, tg.y)) { seen = true; break; }
  }
  if (seen) hideTimer = 0;
  else {
    hideTimer += dt;
    if (hideTimer > 5 + s * 1.5) {
      heat = s - 1;            // потеряли одну звезду
      hideTimer = 0;
      if (heat < 1) { heat = 0; showMessage('Розыск снят', 2, '#9f9'); }
    }
  }
}

function manageSpawns(dt) {
  spawnTimer -= dt;
  if (spawnTimer > 0) return;
  spawnTimer = 0.35;
  const px = player.x, py = player.y;
  const viewR = 900;   // ≈ 75 м — дальше туман и здания скрывают появление
  const ringMin = viewR + 60, ringMax = viewR + 450, removeR = viewR + 1000;

  // удалить далёких и давно мёртвых
  peds = peds.filter(p => p.mission || (distXY(p.x, p.y, px, py) < removeR && !(p.dead && p.deadTimer <= 0)));
  cars = cars.filter(c => c.mission || c === player.inCar || (c.keep && !c.dead && !c.sinking) || distXY(c.x, c.y, px, py) < removeR + 300);
  refillPlanes(false);

  const night = darkness() > 0.4;
  // мирные жители: считаем только тех, кто рядом, и подселяем ближе — но вне кадра (за спиной камеры)
  peds = peds.filter(p => p.kind !== 'civ' || p.mission || p.state === 'fight' || distXY(p.x, p.y, px, py) < 1500);
  const civ = peds.filter(p => p.kind === 'civ' && !p.dead).length;
  const want = (night ? 40 : 70) * (cityAt(px / TILE, py / TILE) ? 1 : 0.4);
  for (let k = 0; k < 3 && civ + k < want; k++) {
    const s = findWalkSpot(px, py, 380, 1250, undefined, 40);
    if (!s) break;
    const dx = s.x - px, dy = s.y - py, d = Math.hypot(dx, dy);
    const front = (dx * Math.cos(cam.yaw) + dy * Math.sin(cam.yaw)) / d;
    if (d < viewR + 60 && front > -0.2) continue;   // в кадре — не появляемся из воздуха
    peds.push(makePed('civ', s.x, s.y));
  }
  // трафик
  const traffic = cars.filter(c => c.driver === 'ai').length;
  if (traffic < 24) {
    const s = findRoadSpot(px, py, ringMin, ringMax);
    if (s && !carNear(s.x, s.y, 120)) {
      const r = Math.random();
      const type = Math.random() < 0.08 ? 'police' : Math.random() < 0.05 ? 'ambulance' : choice(TRAFFIC_TYPES);
      const c = makeCar(type, s.x, s.y, s.dir * Math.PI / 2, 'ai');
      c.dir = s.dir;
      c.lane = s.lane;
      c.speed = c.T.cruise;
      cars.push(c);
    }
  }
  // банда «Змеи» в своём квартале
  if (distXY(px, py, LOC.gangCenter.x, LOC.gangCenter.y) < 1500) {
    const gang = peds.filter(p => p.kind === 'gang' && !p.dead).length;
    if (gang < 6) {
      const s = findWalkSpot(LOC.gangCenter.x, LOC.gangCenter.y, 250, 340);
      if (s && distXY(s.x, s.y, px, py) > viewR * 0.7) peds.push(makePed('gang', s.x, s.y));
    }
  }
  // полиция
  const st = stars();
  if (st > 0) {
    const cops = peds.filter(p => p.kind === 'cop' && !p.dead).length;
    if (cops < Math.min(12, st * 2)) {
      const s = findWalkSpot(px, py, ringMin, ringMax, t => pedTileOk(t) || t === T_ROAD);
      if (s) { const cop = makePed('cop', s.x, s.y); cop.state = 'chase'; peds.push(cop); }
    }
    if (st >= 4) {
      const chasers = cars.filter(c => c.chase && !c.dead).length;
      if (chasers < (st - 3) * 2 + (st === 6 ? 1 : 0)) {
        const s = findRoadSpot(px, py, ringMin + 100, ringMax + 200);
        if (s && !carNear(s.x, s.y, 120)) {
          const c = makeCar('police', s.x, s.y, s.dir * Math.PI / 2, 'cop');
          startChase(c);
          c.speed = 200;
          cars.push(c);
        }
      }
    }
  }
}

/* ===================== 17. ПОДБИРАЕМЫЕ ПРЕДМЕТЫ ===================== */
const PICKUP_SPOTS = [];
function setupPickups() {
  const add = (kind, pos, extra = {}) => PICKUP_SPOTS.push(Object.assign({ kind, x: pos.x, y: pos.y, respawn: 0 }, extra));
  add('health', blockPos(2, 2, 4, 4));
  add('health', blockPos(0, 4, 4, 4));
  add('armor', blockPos(5, 4, 5, 9));
  add('weapon', blockPos(0, 1, 9, 5), { wid: 'pistol', amount: 24 });
  add('weapon', blockPos(2, 0, 0, 5), { wid: 'bat', amount: 1 });
  add('weapon', blockPos(4, 4, 5, 0), { wid: 'shotgun', amount: 10 });
  add('weapon', blockPos(3, 5, 9, 9), { wid: 'smg', amount: 60 });
  add('weapon', blockPos(5, 2, 0, 0), { wid: 'grenade', amount: 3 });
  add('money', blockPos(4, 1, 0, 0), { amount: 500 });
}

function applyPickup(pk) {
  const p = player;
  switch (pk.kind) {
    case 'money': p.money += pk.amount; showMessage('+$' + pk.amount, 1.2, '#7f7'); break;
    case 'health': if (p.hp >= 100) return false; p.hp = 100; showMessage('Здоровье восстановлено', 1.5, '#f77'); break;
    case 'armor': if (p.armor >= 100) return false; p.armor = 100; showMessage('Бронежилет', 1.5, '#7af'); break;
    case 'weapon': giveWeapon(pk.wid, pk.amount); showMessage(WEAPONS[pk.wid].name + (WEAPONS[pk.wid].melee ? '' : ' +' + pk.amount), 1.5, '#ff7'); break;
  }
  Sound.pickup();
  return true;
}

function updatePickups(dt) {
  const p = player;
  for (const s of PICKUP_SPOTS) {
    if (s.respawn > 0) { s.respawn -= dt; continue; }
    if (!p.dead && distXY(s.x, s.y, p.x, p.y) < 28 && applyPickup(s)) s.respawn = 45;
  }
  for (let i = pickups.length - 1; i >= 0; i--) {
    const pk = pickups[i];
    pk.life -= dt;
    if (!p.dead && distXY(pk.x, pk.y, p.x, p.y) < (p.inCar ? 40 : 24) && applyPickup(pk)) { pickups.splice(i, 1); continue; }
    if (pk.life <= 0) pickups.splice(i, 1);
  }
}

/* ===================== 18. МИССИИ ===================== */
let mission = null;          // активная миссия: { def, d, text, target, time }
let markerCooldown = 0;

const MISSIONS = [
  {
    id: 'delivery', title: 'ГОРЯЧАЯ ДОСТАВКА', reward: 3000, color: '#ffcc00',
    giver: () => blockPos(1, 0, 5, 9),
    desc: 'Найди жёлтую «Комету» и пригони её в гараж на северо-востоке.',
    start(d) {
      const s = findRoadSpot(player.x, player.y, 1500, 2600, 80) || findRoadSpot(player.x, player.y, 700, 3000, 80);
      d.car = makeCar('sport', s.x, s.y, s.dir * Math.PI / 2, null);
      d.car.color = '#ffcc00';
      d.car.mission = true;
      cars.push(d.car);
    },
    update(d, m) {
      if (d.car.dead || d.car.sinking) return failMission('«Комета» уничтожена!');
      if (player.inCar === d.car) {
        m.target = LOC.garage;
        m.text = 'Доставь «Комету» в гараж (жёлтая отметка)';
        if (dist(d.car, LOC.garage) < 80 && Math.abs(d.car.speed) < 60) { exitCar(true); return completeMission(); }
      } else {
        m.target = d.car;
        m.text = 'Найди и угони жёлтую «Комету» (F)';
      }
    },
    cleanup(d) { if (d.car) d.car.mission = false; }
  },
  {
    id: 'escape', title: 'ХВОСТ', reward: 3500, color: '#4aa3ff',
    giver: () => blockPos(2, 1, 9, 5),
    desc: 'Тебя сдали полиции! Уйди от погони — сбрось все звёзды.',
    start(d) { cheats.neverWanted = false; heat = Math.max(heat, 4.2); hideTimer = 0; d.t = 0; },
    update(d, m) {
      d.t += 1 / 60;
      m.target = null;
      m.text = 'Оторвись от полиции! Звёзд: ' + stars();
      if (stars() === 0 && d.t > 1) completeMission();
    }
  },
  {
    id: 'gang', title: 'ВОЙНА БАНД', reward: 5000, color: '#ff4444',
    giver: () => blockPos(3, 3, 5, 9),
    desc: 'Банда «Змеи» захватила квартал на юге. Уничтожь всех!',
    start(d) {
      d.members = [];
      for (let i = 0; i < 8; i++) {
        const s = findWalkSpot(LOC.gangCenter.x, LOC.gangCenter.y, 250, 380, t => t === T_WALK || t === T_ROAD, 60) || LOC.gangCenter;
        const g = makePed('gang', s.x, s.y);
        g.hostile = true; g.mission = true; g.hp = 70;
        peds.push(g);
        d.members.push(g);
      }
      if (!player.ammo.pistol) { giveWeapon('pistol', 30); showMessage('Тебе выдали пистолет', 3, '#ff7'); }
    },
    update(d, m) {
      const alive = d.members.filter(p => !p.dead);
      m.text = 'Уничтожь банду «Змеи». Осталось: ' + alive.length;
      let best = null, bd = Infinity;
      for (const g of alive) { const dd = dist(g, player); if (dd < bd) { bd = dd; best = g; } }
      m.target = best;
      if (!alive.length) completeMission();
    },
    cleanup(d) { if (d.members) d.members.forEach(p => { p.mission = false; }); }
  },
  {
    id: 'race', title: 'УЛИЧНАЯ ГОНКА', reward: 4000, color: '#33ff88',
    giver: () => blockPos(4, 3, 0, 5),
    desc: 'Пройди все чекпоинты НА МАШИНЕ, пока не вышло время!',
    start(d, m) {
      // маршрут по перекрёсткам
      let ix = clamp(Math.round((player.x / TILE - 3) / 12), 0, 13), iy = clamp(Math.round((player.y / TILE - 3) / 12), 0, 13);
      d.cps = [];
      let prev = null, total = 0, last = { x: player.x, y: player.y };
      for (let i = 0; i < 8; i++) {
        for (let k = 0; k < 2; k++) {
          const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => {
            const nx = ix + dx, ny = iy + dy;
            return nx >= 0 && ny >= 0 && nx < ROAD_STARTS.length && ny < ROAD_STARTS.length && !(prev && prev[0] === nx && prev[1] === ny);
          });
          const [dx, dy] = choice(opts);
          prev = [ix, iy];
          ix += dx; iy += dy;
        }
        const cp = { x: (ROAD_STARTS[ix] + 2) * TILE, y: (ROAD_STARTS[iy] + 2) * TILE };
        total += dist(cp, last);
        last = cp;
        d.cps.push(cp);
      }
      d.i = 0;
      m.time = 20 + total / 230;
    },
    update(d, m) {
      const cp = d.cps[d.i];
      m.target = cp;
      m.text = player.inCar ? `Чекпоинт ${d.i + 1} из ${d.cps.length}` : 'Садись в машину! (F)';
      if (player.inCar && dist(player, cp) < 95) {
        d.i++;
        Sound.pickup();
        m.time += 2;
        if (d.i >= d.cps.length) completeMission();
      }
    }
  },
  {
    id: 'courier', title: 'КУРЬЕР', reward: 2500, color: '#cc66ff',
    giver: () => blockPos(1, 2, 5, 0),
    desc: 'Забери посылку и доставь её получателю за отведённое время.',
    start(d, m) {
      d.stage = 0;
      d.pick = findWalkSpot(player.x, player.y, 700, 1100, undefined, 80) || blockPos(2, 3, 0, 0);
      d.drop = findWalkSpot(d.pick.x, d.pick.y, 1400, 2200, undefined, 80) || blockPos(4, 5, 9, 9);
      m.time = 100;
    },
    update(d, m) {
      if (d.stage === 0) {
        m.target = d.pick;
        m.text = 'Забери посылку (фиолетовая отметка)';
        if (dist(player, d.pick) < 50) { d.stage = 1; Sound.pickup(); showMessage('Посылка у тебя! Вези получателю.', 2.5, '#c8f'); }
      } else {
        m.target = d.drop;
        m.text = 'Доставь посылку получателю';
        if (dist(player, d.drop) < 50) completeMission();
      }
    }
  }
];

function startMission(def) {
  mission = { def, d: {}, text: '', target: null, time: null };
  def.start(mission.d, mission);
  showBig(def.title, def.color, 3);
  showMessage(def.desc, 5, '#fff');
  Sound.cheat();
}
function endMission() {
  if (mission && mission.def.cleanup) mission.def.cleanup(mission.d);
  mission = null;
  markerCooldown = 4;
}
function completeMission() {
  const r = mission.def.reward;
  player.money += r;
  showBig('МИССИЯ ВЫПОЛНЕНА!', '#7f7', 3.5);
  showMessage('Награда: +$' + r, 4, '#7f7');
  Sound.success();
  endMission();
}
function failMission(reason) {
  showBig('МИССИЯ ПРОВАЛЕНА', '#f55', 3.5);
  showMessage(reason, 4, '#f99');
  Sound.fail();
  endMission();
}

function updateMissions(dt) {
  if (markerCooldown > 0) markerCooldown -= dt;
  if (mission) {
    if (mission.time !== null) {
      mission.time -= dt;
      if (mission.time <= 0) { failMission('Время вышло!'); return; }
    }
    mission.def.update(mission.d, mission);
    return;
  }
  if (player.dead || markerCooldown > 0) return;
  for (const def of MISSIONS) {
    const g = def.giver();
    if (distXY(g.x, g.y, player.x, player.y) < 40) { startMission(def); break; }
  }
}

/* ===================== 19. ЧИТ-КОДЫ ===================== */
// Чтобы добавить новый код — просто добавьте объект в этот массив
const CHEATS = [
  {
    code: 'HESOYAM', desc: 'Здоровье, броня, +$250 000, ремонт',
    run() {
      player.hp = 100; player.armor = 100; player.money += 250000;
      if (player.inCar) { const c = player.inCar; c.hp = c.maxHp; c.burnT = null; }
    }
  },
  { code: 'BAGUVIX', desc: () => 'Бессмертие: ' + (cheats.god ? 'ВКЛ' : 'ВЫКЛ'), run() { cheats.god = !cheats.god; } },
  {
    code: 'LXGIWYL', desc: 'Набор оружия №1',
    run() { giveWeapon('bat', 1); giveWeapon('pistol', 100); giveWeapon('shotgun', 40); giveWeapon('smg', 300); }
  },
  {
    code: 'UZUMYMW', desc: 'Набор тяжёлого оружия',
    run() { giveWeapon('grenade', 20); giveWeapon('rpg', 20); giveWeapon('minigun', 1500); player.weapon = 'minigun'; }
  },
  {
    code: 'AEZAKMI', desc: () => 'Розыск отключён: ' + (cheats.neverWanted ? 'ВКЛ' : 'ВЫКЛ'),
    run() { cheats.neverWanted = !cheats.neverWanted; if (cheats.neverWanted) heat = 0; }
  },
  { code: 'TURNDOWNTHEHEAT', desc: 'Розыск снят', run() { heat = 0; hideTimer = 0; } },
  { code: 'BRINGITON', desc: 'Шесть звёзд розыска!', run() { cheats.neverWanted = false; heat = 6.5; hideTimer = 0; } },
  {
    code: 'AIWPRTON', desc: 'Танк «Носорог» доставлен',
    run() {
      const a = player.inCar ? player.inCar.angle : player.angle;
      let x = player.x + Math.cos(a) * 110, y = player.y + Math.sin(a) * 110;
      const tank = makeCar('tank', x, y, a, null);
      if (carBlocked(tank, x, y, a)) {
        const s = findRoadSpot(player.x, player.y, 80, 300, 60);
        if (s) { tank.x = s.x; tank.y = s.y; tank.angle = s.dir * Math.PI / 2; }
      }
      cars.push(tank);
    }
  },
  {
    code: 'ROCKETMAN', desc: 'Реактивный ранец (F — снять)',
    run() { if (player.inCar) exitCar(true); player.jetpack = true; }
  },
  { code: 'CVWKXAM', desc: () => 'Бесконечный кислород: ' + (cheats.infOxygen ? 'ВКЛ' : 'ВЫКЛ'), run() { cheats.infOxygen = !cheats.infOxygen; } },
  {
    code: 'SPEEDITUP', desc: () => 'Ускорение игры: ' + (cheats.fast ? 'ВКЛ' : 'ВЫКЛ'),
    run() { cheats.fast = !cheats.fast; timeScale = cheats.fast ? 1.5 : 1; }
  },
  { code: 'FULLCLIP', desc: () => 'Бесконечные патроны: ' + (cheats.infAmmo ? 'ВКЛ' : 'ВЫКЛ'), run() { cheats.infAmmo = !cheats.infAmmo; } },
  {
    // SDFG — весь арсенал: всё оружие, полные патроны и бронежилет
    code: 'SDFG', desc: 'АРСЕНАЛ: всё оружие и патроны!',
    run() {
      giveWeapon('bat', 1); giveWeapon('pistol', 300); giveWeapon('smg', 900); giveWeapon('shotgun', 200);
      giveWeapon('grenade', 50); giveWeapon('rpg', 50); giveWeapon('minigun', 2000);
      player.armor = 100;
      player.weapon = 'minigun';
    }
  }
];

let cheatBuffer = '';
function handleCheatLetter(letter) {
  cheatBuffer = (cheatBuffer + letter).slice(-32);
  for (const ch of CHEATS) {
    if (cheatBuffer.endsWith(ch.code)) {
      cheatBuffer = '';
      if (player.dead) return;
      ch.run();
      const d = typeof ch.desc === 'function' ? ch.desc() : ch.desc;
      showBig('ЧИТ АКТИВИРОВАН', '#ffcc33', 2.5);
      showMessage(d, 3, '#ffe680');
      Sound.cheat();
      return;
    }
  }
}

/* ===================== 20. ВВОД ===================== */
window.addEventListener('keydown', e => {
  if (!started) return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
  Sound.init();
  if (e.code === 'Escape') { togglePause(); return; }
  if (e.repeat) return;
  keys[e.code] = true;
  // буква для чит-кода (по физической клавише — работает и на русской раскладке)
  if (e.code.startsWith('Key')) handleCheatLetter(e.code.slice(3));
  if (paused) return;
  if (e.code === 'KeyF') enterExit();
  // Q: в машине — фары, пешком — предыдущее оружие
  if (e.code === 'KeyQ') {
    if (player.inCar) {
      player.inCar.lightsOn = !player.inCar.lightsOn;
      Sound.click();
      showMessage(player.inCar.lightsOn ? 'Фары включены' : 'Фары выключены', 1.2, '#ffe680');
    } else switchWeapon(-1);
  }
  // E: в машине — клаксон (пока держишь), пешком — следующее оружие
  if (e.code === 'KeyE') {
    const pc = player.inCar;
    if (pc && (pc.type === 'police' || pc.type === 'ambulance')) {
      // у полиции и скорой E включает и выключает сирену с мигалками
      pc.sirenOn = !pc.sirenOn;
      Sound.click();
      showMessage(pc.sirenOn ? 'Сирена включена' : 'Сирена выключена', 1.2, pc.sirenOn ? '#6af' : '#ccc');
    } else if (pc) { pc.horn = true; Sound.horn(true); hornScare(pc); }
    else switchWeapon(1);
  }
  // V: вид из салона / вид сзади
  if (e.code === 'KeyV' && player.inCar) {
    cam.inside = !cam.inside;
    showMessage(cam.inside ? 'Вид из салона (V — снаружи)' : 'Вид снаружи', 1.5, '#9cf');
  }
  if (e.code === 'KeyR' && player.inCar) Sound.nextStation();
  if (shopOpen && e.code.startsWith('Digit')) buyItem(parseInt(e.code.slice(5), 10) - 1);
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'KeyE') { Sound.horn(false); if (player.inCar) player.inCar.horn = false; }
});

// От гудка пешеходы впереди машины отскакивают, а машины впереди уступают
function hornScare(c) {
  const fx = Math.cos(c.angle), fy = Math.sin(c.angle);
  for (const p of peds) {
    if (p.dead || p.kind !== 'civ') continue;
    const dx = p.x - c.x, dy = p.y - c.y, ahead = dx * fx + dy * fy;
    if (ahead > 0 && ahead < 350 && Math.abs(-dx * fy + dy * fx) < 90) {
      if (Math.random() < 0.6) flee(p, c.x, c.y); else { p.pause = 1.2; }
    }
  }
  // машины впереди уступают дорогу: перестраиваются в соседнюю полосу
  for (const o of cars) {
    if (o === c || o.driver !== 'ai' || o.dead || o.chase || o.T.fly || o.T.boat || o.turn || o.yieldT > 0) continue;
    const dx = o.x - c.x, dy = o.y - c.y, ahead = dx * fx + dy * fy, side = -dx * fy + dy * fx;
    if (ahead > 20 && ahead < 560 && Math.abs(side) < 40 && Math.abs(angDiff(o.angle, c.angle)) < 0.8) {
      o.lane = 1 - (o.lane || 0);
      o.yieldT = 3.5;
    }
  }
}
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.down = false; });

// Мышь: обзор через Pointer Lock (курсор захватывается по клику)
document.addEventListener('mousemove', e => {
  if (document.pointerLockElement !== canvas || paused) return;
  cam.yaw += e.movementX * 0.0025 * settings.sens;
  cam.pitch = clamp(cam.pitch + e.movementY * 0.0022 * settings.sens, -0.3, 1.2);
  cam.lastLook = time;
});
canvas.addEventListener('mousedown', e => {
  Sound.init();
  if (!started || paused) return;
  if (document.pointerLockElement !== canvas) { lockPointer(); return; }
  if (e.button === 0) mouse.down = true;
  if (e.button === 2) mouse.right = true;
});
window.addEventListener('mouseup', e => {
  if (e.button === 0) mouse.down = false;
  if (e.button === 2) mouse.right = false;
});
canvas.addEventListener('contextmenu', e => e.preventDefault());
// Esc снимает захват курсора — ставим игру на паузу
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement !== canvas && started && !paused && !BigMap.open) togglePause();
});
let wheelCd = 0;
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (!started || paused || performance.now() < wheelCd) return;
  wheelCd = performance.now() + 120;
  switchWeapon(e.deltaY > 0 ? 1 : -1);
}, { passive: false });

// Захват курсора (браузер может отказать — это не ошибка)
function lockPointer() {
  try { const r = canvas.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* повторим по клику */ }
}

function togglePause() {
  paused = !paused;
  document.getElementById('pauseScreen').classList.toggle('hidden', !paused);
  for (const k in keys) keys[k] = false;
  mouse.down = false;
  mouse.right = false;
  if (paused) { if (document.pointerLockElement) document.exitPointerLock(); }
  else { lockPointer(); }
}

function buyItem(i) {
  const item = SHOP_ITEMS[i];
  if (!item) return;
  if (player.money < item.price) { showMessage('Не хватает денег!', 1.5, '#f66'); Sound.click(); return; }
  player.money -= item.price;
  item.give();
  showMessage('Куплено: ' + item.name, 1.5, '#7f7');
  Sound.pickup();
}

/* ===================== 21. ВРЕМЯ СУТОК И КАМЕРА ===================== */
// Насколько темно (0 — день, 0.65 — глубокая ночь)
function darkness() {
  const h = (gameMinutes / 60) % 24;
  const N = 0.65;
  if (h >= 21 || h < 5) return N;
  if (h < 7) return N * (1 - (h - 5) / 2);
  if (h >= 18) return N * ((h - 18) / 3);
  return 0;
}

// Камера от третьего лица (в метрах; S = 1/12 из render.js)
function updateCamera(dt) {
  const p = player, c = p.inCar;
  const tg = c || p;
  // вид из салона: камера в глазах водителя, мышью можно оглядываться
  if (c && cam.inside) {
    if (time - cam.lastLook > 1.0) {
      cam.yaw += angDiff(cam.yaw, c.angle) * Math.min(1, 4 * dt);
      cam.pitch = lerp(cam.pitch, 0.3, Math.min(1, 3 * dt));
    }
    cam.yaw = c.angle + clamp(angDiff(c.angle, cam.yaw), -2.4, 2.4);
    const e = seatEye(c);
    const lp = clamp(cam.pitch - 0.3, -0.7, 0.7) + 0.08 + (c.T.fly ? -c.pitchA : 0);
    const shx = rand(-1, 1) * cam.shake * 0.004;
    cam.eye = [e[0] + shx, e[1] + shx, e[2]];
    cam.look = [e[0] + Math.cos(cam.yaw) * Math.cos(lp) * 6, e[1] - Math.sin(lp) * 6, e[2] + Math.sin(cam.yaw) * Math.cos(lp) * 6];
    cam.tx = c.x * S; cam.tz = c.y * S; cam.ty = e[1];
    cam.shake = Math.min(30, cam.shake) * Math.exp(-6 * dt);
    return;
  }
  // в машине камера сама возвращается за спину, если мышь давно не трогали
  const fly = c && c.T.fly;
  if (c && time - cam.lastLook > (fly ? 0.6 : 1.2)) {
    const back = c.speed < -40 ? c.angle + Math.PI : c.angle;
    if (Math.abs(c.speed) > 25) cam.yaw += angDiff(cam.yaw, back) * Math.min(1, (fly ? 3 : 2.5) * dt);
    cam.pitch = lerp(cam.pitch, fly ? 0.22 - c.pitchA * 0.6 : 0.3, Math.min(1, 2 * dt));
  }
  let dist3 = c ? (c.type === 'truck' || c.type === 'tank' ? 12.5 : 9.5) + Math.abs(c.speed) * S * 0.08 : (p.jetpack ? 9 : 5.2);
  if (fly) dist3 = c.T.len * S * 1.6 + 6 + Math.abs(c.speed) * S * 0.05;
  let headY = c ? (fly ? c.alt + c.T.gear + 1.5 : 1.9) : 1.65;
  if (c && c.T.boat) { dist3 = Math.min(80, 7 + c.T.len * S * 0.8) + Math.abs(c.speed) * S * 0.05; headY = c.T.camH; }
  if (!c) headY += (typeof R !== "undefined" ? R.playerAlt : 0);
  if (!fly && !(c && c.T.boat)) headY += groundH(tg.x, tg.y, tg.lvl);   // на мосту камера поднимается вместе с дорогой
  // плавное следование за целью
  const k = 1 - Math.exp(-14 * dt);
  cam.tx = lerp(cam.tx, tg.x * S, k);
  cam.tz = lerp(cam.tz, tg.y * S, k);
  cam.ty = lerp(cam.ty, headY, k);
  const fx = Math.cos(cam.yaw), fz = Math.sin(cam.yaw);
  // при прицеливании камера сдвигается за правое плечо
  const shoulder = !c && p.aiming ? 0.7 : 0;
  const ox = cam.tx - fz * shoulder, oz = cam.tz + fx * shoulder;
  let d = dist3;
  // камера не должна залезать в здания
  // в доме камера смотрит сверху (крыша скрыта), чтобы стены не загораживали
  const indoor = typeof ESTATE !== 'undefined' && (ESTATE.inside || ESTATE.inGarage);
  if (indoor) { dist3 = Math.min(dist3 + 1.5, c ? 9 : 6.5); d = dist3; }
  const pUse = indoor ? Math.max(cam.pitch, 0.75) : cam.pitch;
  const hd = Math.cos(pUse), vd = Math.sin(pUse);
  for (let s = 1; s <= 20; s++) {
    const dd = dist3 * s / 20;
    const ex = ox - fx * dd * hd, ez = oz - fz * dd * hd, ey = cam.ty + dd * vd;
    const tx = Math.floor(ex / S / TILE), tzz = Math.floor(ez / S / TILE);
    if (tx < 0 || tzz < 0 || tx >= MAP_SIZE || tzz >= MAP_SIZE) continue;
    if (!indoor && tileHeight[tzz * MAP_SIZE + tx] > ey - 0.3) { d = Math.max(2.4, dd - dist3 / 20); break; }
  }
  const shx = rand(-1, 1) * cam.shake * 0.02, shy = rand(-1, 1) * cam.shake * 0.02;
  cam.eye = [ox - fx * d * hd + shx, Math.max(0.5, cam.ty + d * vd + shy), oz - fz * d * hd];
  cam.look = [ox + fx * 3, cam.ty + 0.3 - Math.min(0, cam.pitch) * 2, oz + fz * 3];
  // в тоннеле камера не поднимается выше потолка
  const tc = tunnelCeil(cam.eye[0] / S, cam.eye[2] / S) || tunnelCeil(tg.x, tg.y);
  if (tc) cam.eye[1] = Math.min(cam.eye[1], tc - 0.8);
  cam.shake = Math.min(30, cam.shake) * Math.exp(-6 * dt);
}

/* ===================== 22. ГЛАВНОЕ ОБНОВЛЕНИЕ ===================== */
function update(dt) {
  time += dt;
  gameMinutes += dt;
  updateGps(dt);
  if (typeof netTick === 'function') netTick(dt);
  updatePlayer(dt);
  updateCars(dt);
  updateGate(dt);
  estateUpdate(dt);
  for (const p of peds) updatePed(p, dt);
  carCollisions();
  carPedCollisions();
  updateBullets(dt);
  updateProjectiles(dt);
  updatePickups(dt);
  updateWanted(dt);
  manageSpawns(dt);
  updateMissions(dt);
  updateCamera(dt);

  // частицы
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.96; p.vy *= 0.96;
    p.size = Math.max(0.5, p.size + p.grow * dt);
  }
  for (let i = flashes.length - 1; i >= 0; i--) { flashes[i].life -= dt; if (flashes[i].life <= 0) flashes.splice(i, 1); }
  for (let i = messages.length - 1; i >= 0; i--) { messages[i].life -= dt; if (messages[i].life <= 0) messages.splice(i, 1); }
  if (bigMsg) { bigMsg.life -= dt; if (bigMsg.life <= 0) bigMsg = null; }

  // магазин
  shopOpen = !player.inCar && !player.dead && distXY(player.x, player.y, LOC.shop.x, LOC.shop.y) < 55;

  // название района
  const dname = districtAt(player.x, player.y);
  if (dname !== lastDistrict) { lastDistrict = dname; districtShow = 3; }
  // въезд в другой город — крупная надпись с его названием
  const cityNow = landOf(Math.floor(player.x / TILE), Math.floor(player.y / TILE)) || (cityAt(Math.floor(player.x / TILE), Math.floor(player.y / TILE)));
  if (cityNow && cityNow !== lastCity) {
    if (lastCity !== undefined) showBig(cityNow.name.toUpperCase(), CITY_TITLE_COLORS[cityNow.kind] || '#ff5fa2', 3);
    lastCity = cityNow;
  }
  if (districtShow > 0) districtShow -= dt;
}
let districtShow = 0;
let lastCity;
const CITY_TITLE_COLORS = { old: '#ff5fa2', business: '#5fd0ff', resort: '#ffb347', suburb: '#8cff7a' };

/* ===================== 25. ИНТЕРФЕЙС (HUD) ===================== */
function hudText(str, x, y, size, color, align = 'left') {
  ctx.font = `bold ${size}px "Trebuchet MS", Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, size / 5);
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.strokeText(str, x, y);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function bar(x, y, w, h, v, col, bg) {
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = col;
  ctx.fillRect(x, y, w * clamp(v, 0, 1), h);
}

// Силуэт оружия (для HUD и предметов)
function drawWeaponShape(id, col) {
  ctx.fillStyle = col;
  switch (id) {
    case 'fists':
      rrPath(ctx, -14, -10, 26, 20, 6); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      for (let i = 0; i < 3; i++) ctx.fillRect(-8 + i * 7, -10, 2, 9);
      break;
    case 'bat':
      ctx.save(); ctx.rotate(-0.5);
      ctx.fillRect(-28, -2, 20, 4);
      ctx.beginPath(); ctx.moveTo(-8, -2); ctx.lineTo(28, -5); ctx.lineTo(28, 5); ctx.lineTo(-8, 2); ctx.fill();
      ctx.restore();
      break;
    case 'pistol':
      ctx.fillRect(-14, -8, 28, 8);
      ctx.fillRect(-14, -2, 9, 14);
      break;
    case 'smg':
      ctx.fillRect(-22, -7, 42, 8);
      ctx.fillRect(-4, 0, 6, 14);
      ctx.fillRect(-22, -4, 7, 12);
      ctx.fillRect(10, 0, 4, 8);
      break;
    case 'shotgun':
      ctx.fillRect(-28, -5, 56, 5);
      ctx.fillRect(-28, -3, 14, 9);
      ctx.fillRect(0, 0, 14, 4);
      break;
    case 'grenade':
      ctx.beginPath(); ctx.arc(0, 3, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(-4, -11, 8, 6);
      ctx.strokeStyle = col; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(8, -9, 4, 0, Math.PI * 2); ctx.stroke();
      break;
    case 'rpg':
      ctx.fillRect(-28, -4, 50, 8);
      ctx.beginPath(); ctx.moveTo(22, -7); ctx.lineTo(32, 0); ctx.lineTo(22, 7); ctx.fill();
      ctx.fillRect(-6, 4, 5, 9);
      break;
    case 'minigun':
      for (let i = -1; i <= 1; i++) ctx.fillRect(-6, i * 4 - 1, 34, 3);
      ctx.fillRect(-26, -8, 22, 16);
      ctx.fillRect(-14, 8, 6, 8);
      break;
  }
}

function drawStar(cx, cy, r, fill, stroke) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5;
    const rr = i % 2 ? r * 0.45 : r;
    ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke(); }
}

// Радар: поворачивается вместе с камерой (вперёд — всегда вверх)
function drawMinimap() {
  // на телефоне радар сверху слева (внизу слева — джойстик)
  const R = IS_TOUCH ? 62 : 90, cx = R + (IS_TOUCH ? 12 : 20), cy = IS_TOUCH ? R + 12 : H - R - 20;
  const range = 1500, s = R / range;
  const ref = player.inCar || player;
  const rot = -cam.yaw - Math.PI / 2;
  const cr = Math.cos(rot), sr = Math.sin(rot);
  const toMini = (x, y) => {
    const dx = (x - ref.x) * s, dy = (y - ref.y) * s;
    return { x: cx + dx * cr - dy * sr, y: cy + dx * sr + dy * cr };
  };
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = '#1f4f7a'; ctx.fill();
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  const k = MINI_SCALE / TILE, big = range * 1.45;
  ctx.globalAlpha = 0.9;
  ctx.drawImage(mini, (ref.x - big) * k, (ref.y - big) * k, big * 2 * k, big * 2 * k, -big * s, -big * s, big * 2 * s, big * 2 * s);
  ctx.globalAlpha = 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const dot = (x, y, c, r = 3) => { const m = toMini(x, y); ctx.fillStyle = c; ctx.beginPath(); ctx.arc(m.x, m.y, r, 0, Math.PI * 2); ctx.fill(); };
  for (const p of peds) if (p.kind === 'cop' && !p.dead && p.state === 'chase') dot(p.x, p.y, Math.floor(time * 6) % 2 ? '#f33' : '#33f', 3);
  for (const c of cars) if (c.chase) dot(c.x, c.y, Math.floor(time * 6) % 2 ? '#33f' : '#f33', 4);
  for (const p of peds) if (p.kind === 'gang' && p.hostile && !p.dead) dot(p.x, p.y, '#2f2', 2.5);
  drawGpsOnMini(toMini);
  if (typeof netDrawMini === 'function') netDrawMini(toMini, cx, cy, R);
  ctx.restore();

  // значки, прижатые к краю радара
  const edgeIcon = (x, y, c, label) => {
    let m = toMini(x, y);
    const dx = m.x - cx, dy = m.y - cy, d = Math.hypot(dx, dy);
    if (d > R - 8) m = { x: cx + dx / d * (R - 8), y: cy + dy / d * (R - 8) };
    ctx.fillStyle = c; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(m.x, m.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    if (label) { ctx.fillStyle = '#000'; ctx.font = 'bold 10px Arial'; ctx.textAlign = 'center'; ctx.fillText(label, m.x, m.y + 4); }
  };
  edgeIcon(LOC.shop.x, LOC.shop.y, '#3d5', '$');
  edgeIcon(LOC.hospital.x, LOC.hospital.y, '#f66', 'H');
  edgeIcon(LOC.airport.x, LOC.airport.y, '#7fe0ff', '✈');
  edgeIcon(LOC.home.x, LOC.home.y, '#ff9f1a', '⌂');
  edgeIcon(LOC.marina.x, LOC.marina.y, '#22c5e0', '⚓');
  if (!mission) for (const def of MISSIONS) { const g = def.giver(); edgeIcon(g.x, g.y, '#fc0', '!'); }
  else if (mission.target) edgeIcon(mission.target.x, mission.target.y, mission.def.color, '●');
  if (waypoint) edgeIcon(waypoint.x, waypoint.y, '#c64dff', '▼');

  // игрок — стрелка (направление относительно камеры)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((player.inCar ? player.inCar.angle : player.angle) + rot);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#111'; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#ff5fa2'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R + 2, 0, Math.PI * 2); ctx.stroke();
  // север
  const n = toMini(ref.x, ref.y - range * 0.85);
  hudText('С', n.x, n.y + 5, 13, '#fff', 'center');
}

// Надписи над объектами мира («!», «$», вывески, цель миссии)
function drawWorldLabels() {
  const lab = (x, y, h, text, color, size, maxD = 1800) => {
    if (distXY(x, y, player.x, player.y) > maxD) return;
    const p = projectToScreen(x, y, h);
    if (!p.visible || p.x < -50 || p.x > W + 50 || p.y < -50 || p.y > H + 50) return;
    const sc = clamp(1.5 - p.dist / 90, 0.45, 1.3);
    hudText(text, p.x, p.y, size * sc, color, 'center');
  };
  if (!mission) for (const def of MISSIONS) { const g = def.giver(); lab(g.x, g.y, 2.8 + Math.sin(time * 3) * 0.2, '!', '#ffcc00', 44); }
  lab(LOC.shop.x, LOC.shop.y, 2.8, '$ АРСЕНАЛ', '#33dd55', 24);
  lab(LOC.hospital.x, LOC.hospital.y, 2.8, '✚ БОЛЬНИЦА', '#ff6666', 24);
  lab(LOC.marina.x, LOC.marina.y, 6, '⚓ ПРИЧАЛ «ЛАЗУРЬ»', '#22c5e0', 28, 4000);
  if (!ESTATE.inside) lab(estPx(60, 36).x, estPx(60, 36).y, 12, '⌂ МОЙ ДОМ', '#ffb347', 30, 5000);
  for (const b of buildings) if (b.label === 'ПОЛИЦИЯ' || b.label === 'ГАРАЖ') lab(b.x + b.w / 2, b.y + b.h / 2, b.h3d + 3, b.label, b.labelColor, 28, 3500);
  lab((GATE.x0 + GATE.x1 + 1) / 2 * TILE, AIR_Y0 * TILE, 13.2, 'АЭРОПОРТ «ЧАЙКА»', '#7fe0ff', 30, 4000);
  if (waypoint) lab(waypoint.x, waypoint.y, 5 + Math.sin(time * 4) * 0.3, '▼ МЕТКА', '#d97bff', 30, 1e9);
  if (mission && mission.target) {
    const t = mission.target;
    lab(t.x, t.y, 4 + Math.sin(time * 5) * 0.3, '▼', mission.def.color, 38, 1e9);
  }
}

function drawHUD() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const p = player;
  const R = W - 24;
  // покраснение при уроне
  if (p.hurtFlash > 0) {
    ctx.fillStyle = `rgba(255,0,0,${p.hurtFlash})`;
    ctx.fillRect(0, 0, W, H);
  }
  drawWorldLabels();
  if (typeof netLabels === 'function') { netLabels(); netHud(); }
  // перекрестие прицела
  if (!p.dead && (!p.inCar || p.inCar.type === 'tank' || mouse.right) && (p.aiming || !WEAPONS[p.weapon].melee || p.inCar)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 2;
    const g = p.aiming ? 5 : 8;
    ctx.beginPath();
    ctx.moveTo(W / 2 - g - 8, H / 2); ctx.lineTo(W / 2 - g, H / 2);
    ctx.moveTo(W / 2 + g, H / 2); ctx.lineTo(W / 2 + g + 8, H / 2);
    ctx.moveTo(W / 2, H / 2 - g - 8); ctx.lineTo(W / 2, H / 2 - g);
    ctx.moveTo(W / 2, H / 2 + g); ctx.lineTo(W / 2, H / 2 + g + 8);
    ctx.stroke();
  }
  // подсказка про захват мыши
  if (document.pointerLockElement !== canvas && !paused && !IS_TOUCH) {
    hudText('Кликните по экрану, чтобы управлять камерой мышью', W / 2, 40, 18, '#ffe680', 'center');
  }
  // радио
  if (p.inCar && Sound.STATIONS[Sound.station]) {
    hudText('📻 ' + Sound.STATIONS[Sound.station].name + (IS_TOUCH ? '' : '  (R — сменить)'), IS_TOUCH ? W / 2 : W - 30, IS_TOUCH ? H - 14 : H - 110, 15, '#ff9be0', IS_TOUCH ? 'center' : 'right');
  }
  // время
  const hh = Math.floor(gameMinutes / 60) % 24, mm = Math.floor(gameMinutes % 60);
  hudText(`${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, R, 40, 28, '#fff', 'right');
  // деньги
  hudText('$' + String(Math.max(0, Math.floor(p.money))).padStart(8, '0'), R, 76, 30, '#7CFC7C', 'right');
  // звёзды розыска
  const s = stars();
  for (let i = 0; i < 6; i++) {
    const filled = i < s;
    const blink = filled && hideTimer > 1 && Math.floor(time * 4) % 2;
    drawStar(R - 13 - (5 - i) * 31, 104, 13, filled ? (blink ? '#8a7520' : '#ffd700') : 'rgba(0,0,0,0.35)', filled ? '#000' : 'rgba(255,255,255,0.35)');
  }
  // полоски здоровья, брони, кислорода
  let y = 128;
  bar(R - 190, y, 190, 12, p.hp / 100, cheats.god ? '#ffd700' : '#e33', '#511');
  y += 20;
  if (p.armor > 0) { bar(R - 190, y, 190, 10, p.armor / 100, '#5aa0ff', '#123'); y += 18; }
  if (p.oxygen < 100) { bar(R - 190, y, 190, 8, p.oxygen / 100, '#9ef', '#244'); y += 16; }
  if (p.inCar) {
    const c = p.inCar;
    bar(R - 190, y, 190, 8, c.hp / c.maxHp, '#ccc', '#333');
    hudText('машина', R - 196, y + 8, 11, '#ccc', 'right');
    y += 16;
  }
  // активные читы
  const act = [];
  if (cheats.god) act.push('БЕССМЕРТИЕ');
  if (cheats.infAmmo) act.push('∞ ПАТРОНЫ');
  if (cheats.infOxygen) act.push('∞ КИСЛОРОД');
  if (cheats.neverWanted) act.push('БЕЗ РОЗЫСКА');
  if (cheats.fast) act.push('×1.5');
  if (p.jetpack) act.push('РАНЕЦ');
  if (act.length) hudText(act.join(' · '), R, y + 14, 12, '#ffe680', 'right');

  // оружие
  const bx = R - 335, by = 16;
  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  rrPath(ctx, bx, by, 110, 92, 10); ctx.fill();
  ctx.strokeStyle = '#ffcc33'; ctx.lineWidth = 2; ctx.stroke();
  const shownWeapon = p.inCar && p.inCar.type === 'tank' ? 'rpg' : p.weapon;
  ctx.save(); ctx.translate(bx + 55, by + 38); drawWeaponShape(shownWeapon, '#eee'); ctx.restore();
  hudText(p.inCar && p.inCar.type === 'tank' ? 'Пушка' : WEAPONS[p.weapon].name, bx + 55, by + 72, 13, '#fff', 'center');
  if (!WEAPONS[p.weapon].melee && !(p.inCar && p.inCar.type === 'tank')) {
    hudText(cheats.infAmmo ? '∞' : String(p.ammo[p.weapon]), bx + 55, by + 88, 14, '#ffd75a', 'center');
  }

  drawMinimap();

  // район
  if (districtShow > 0) {
    ctx.globalAlpha = clamp(districtShow, 0, 1);
    hudText(lastDistrict, W - 30, H - 40, 30, '#ffd', 'right');
    ctx.globalAlpha = 1;
  }
  // скорость
  if (p.inCar) hudText(Math.round(Math.abs(p.inCar.speed) * S * 3.6) + ' км/ч', IS_TOUCH ? W / 2 : W - 30, IS_TOUCH ? H - 36 : H - 80, 20, '#fff', IS_TOUCH ? 'center' : 'right');
  if (p.inCar && p.inCar.T.fly) {
    const pc = p.inCar;
    hudText('Высота: ' + Math.round(pc.alt) + ' м   Газ: ' + Math.round(pc.throttle * 100) + '%', W - 30, H - 135, 18, '#7fe0ff', 'right');
    if (pc.alt < 0.3 && pc.speed < pc.T.lift * 1.1) hudText('Разгон: W, взлёт: Пробел', W - 30, H - 160, 15, '#ffe680', 'right');
  }

  // миссия
  if (mission) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    const tw = 560;
    rrPath(ctx, W / 2 - tw / 2, H - 70, tw, 50, 10); ctx.fill();
    hudText(mission.text, W / 2, H - 40, 18, mission.def.color, 'center');
    if (mission.time !== null) hudText('⏱ ' + Math.ceil(mission.time) + ' с', W / 2, H - 82, 22, mission.time < 10 ? '#f55' : '#fff', 'center');
    // стрелка к цели за краем экрана
    const t = mission.target;
    if (t) {
      const pr = projectToScreen(t.x, t.y, 1.5);
      if (!pr.visible || pr.x < 0 || pr.y < 0 || pr.x > W || pr.y > H) {
        const a = angDiff(cam.yaw, Math.atan2(t.y - player.y, t.x - player.x)) - Math.PI / 2;
        const ex = W / 2 + Math.cos(a) * (Math.min(W, H) / 2 - 50), ey = H / 2 + Math.sin(a) * (Math.min(W, H) / 2 - 50);
        ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
        ctx.fillStyle = mission.def.color; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(-10, -14); ctx.lineTo(-4, 0); ctx.lineTo(-10, 14); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.restore();
      }
    }
  }

  // сообщения
  let my = H - (mission ? 140 : 90);
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    ctx.globalAlpha = clamp(m.life, 0, 1);
    hudText(m.text, W / 2, my, 20, m.color, 'center');
    my -= 28;
  }
  ctx.globalAlpha = 1;
  if (bigMsg) {
    const a = clamp(bigMsg.life, 0, 1);
    const sc = 1 + Math.max(0, bigMsg.life - bigMsg.max + 0.25) * 2;
    ctx.globalAlpha = a;
    ctx.save(); ctx.translate(W / 2, H * 0.3); ctx.scale(sc, sc);
    hudText(bigMsg.text, 0, 0, 52, bigMsg.color, 'center');
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // магазин
  if (shopOpen) {
    const w = 330, h = 52 + SHOP_ITEMS.length * 30;
    const x = W / 2 - w / 2, y2 = H / 2 - h / 2;
    ctx.fillStyle = 'rgba(10,10,20,0.88)';
    rrPath(ctx, x, y2, w, h, 12); ctx.fill();
    ctx.strokeStyle = '#33dd55'; ctx.lineWidth = 3; ctx.stroke();
    hudText('АРСЕНАЛ — нажми 1-8', W / 2, y2 + 32, 20, '#33dd55', 'center');
    SHOP_ITEMS.forEach((it, i) => {
      const ok = p.money >= it.price;
      hudText(`${i + 1}. ${it.name}`, x + 20, y2 + 64 + i * 30, 17, ok ? '#fff' : '#777');
      hudText('$' + it.price, x + w - 20, y2 + 64 + i * 30, 17, ok ? '#7f7' : '#a55', 'right');
    });
  }

  // подсказки
  if (!p.inCar && !p.dead && !p.jetpack && !p.jack) {
    for (const c of cars) {
      if (!c.dead && !c.sinking && dist(c, p) < 80) { hudText('F — сесть в машину', W / 2, H / 2 + 70, 16, '#fff', 'center'); break; }
    }
  }
  if (p.dead) {
    ctx.fillStyle = 'rgba(80,0,0,0.35)';
    ctx.fillRect(0, 0, W, H);
  }
}

/* ===================== 26. ГЛАВНЫЙ ЦИКЛ ===================== */
let lastFrame = performance.now();
function loop(now) {
  requestAnimationFrame(loop);      // сразу заказываем следующий кадр — даже если в этом будет ошибка, игра не замрёт
  // время кадра не бывает отрицательным (метка кадра может быть чуть раньше старта)
  const dt = clamp((now - lastFrame) / 1000, 0, 0.05) || 0;
  lastFrame = Math.max(lastFrame, now);
  if (started && !paused && !BigMap.open) update(dt * timeScale);
  if (!started) {                    // на стартовом экране — облёт вокруг героя
    time += dt;
    gameMinutes = 18.6 * 60;         // закат для заставки
    cam.yaw += dt * 0.12;
    cam.pitch = 0.35;
    updateCamera(dt);
  }
  renderFrame();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (started) { drawHUD(); estateHUD(); if (BigMap.open) drawBigMap(); }
  Sound.update();
}

/* ===================== 27. ЗАПУСК ===================== */
function init() {
  generateCity();
  estateBuild();
  setupLocations();
  LOC.home = estPx(26, 44);
  LOC.start = LOC.home;
  renderMiniMap();
  setupPickups();
  renderInit();
  refillPlanes(true);
  player.x = LOC.start.x;
  player.y = LOC.start.y;
  player.angle = 0;
  cam.yaw = 0;
  cam.tx = player.x * S;
  cam.tz = player.y * S;
  cam.ty = 1.6;
  lastDistrict = districtAt(player.x, player.y);
  // стартовое наполнение города
  for (let i = 0; i < 50; i++) {
    const s = findWalkSpot(player.x, player.y, 120, 1200, undefined, 40);
    if (s) peds.push(makePed('civ', s.x, s.y));
  }
  for (let i = 0; i < 18; i++) {
    const s = findRoadSpot(player.x, player.y, 150, 1500);
    if (s && !carNear(s.x, s.y, 120)) {
      const c = makeCar(choice(TRAFFIC_TYPES), s.x, s.y, s.dir * Math.PI / 2, 'ai');
      c.dir = s.dir;
      c.lane = s.lane;
      c.speed = c.T.cruise;
      cars.push(c);
    }
  }
  // припаркованная машина рядом со стартом
  const park = findRoadSpot(player.x, player.y, 60, 200, 60);
  if (park) cars.push(makeCar('sport', park.x, park.y, park.dir * Math.PI / 2, null));
  estateSpawnCars();

  document.getElementById('startBtn').addEventListener('click', () => {
    document.getElementById('startScreen').classList.add('hidden');
    started = true;
    Sound.init();
    cam.yaw = 0;
    cam.pitch = 0.25;
    lockPointer();
    showBig('ПОРТ-АВРОРА', '#ff5fa2', 3);
    showMessage('Жёлтые «!» — миссии. Зелёный «$» — магазин оружия. R в машине — радио.', 6, '#fff');
  });
  // клик по экрану паузы — продолжить
  document.getElementById('pauseScreen').addEventListener('click', () => { if (paused) togglePause(); });
  requestAnimationFrame(loop);
}

init();

// Ворота аэропорта открываются сами, когда к ним подъезжаешь (или подходишь), и закрываются за тобой
function updateGate(dt) {
  const gx = (GATE.x0 + GATE.x1 + 1) / 2 * TILE, gy = (AIR_Y0 + 0.5) * TILE;
  const who = player.inCar || player;
  let want = !player.dead && Math.abs(who.x - gx) < 330 && Math.abs(who.y - gy) < 300;
  // пока в проёме кто-то есть — не закрываем
  if (!want && GATE.open > 0) for (const c of cars) if (!c.dead && Math.abs(c.x - gx) < 200 && Math.abs(c.y - gy) < 40) { want = true; break; }
  const before = GATE.open;
  GATE.open = clamp(GATE.open + (want ? 0.4 : -0.3) * dt, 0, 1);
  if ((before === 0 && GATE.open > 0) || (before === 1 && GATE.open < 1)) {
    Sound.noise(1.2, 160, 0.25);
    Sound.tone(70, 1.2, 'sawtooth', 0.06, 55);
    if (want) showMessage('Аэропорт «Чайка»: ворота открываются', 2, '#7fe0ff');
  }
  GATE.moving = GATE.open !== before;
}

/* ======================== bigmap.js ======================== */
/* =====================================================================
   БОЛЬШАЯ КАРТА (TAB) + МЕТКА + GPS-МАРШРУТ
   TAB — открыть/закрыть, колёсико — масштаб, перетаскивание — сдвиг,
   левый клик — поставить метку, правый клик — убрать метку.
   ===================================================================== */
const BigMap = { open: false, zoom: 1, cx: 0, cy: 0, drag: null, img: null, hover: null };
let waypoint = null;          // { x, y } в пикселях мира
let gpsPath = null;           // массив точек { x, y }
let gpsTimer = 0;

const BM_K = 4;               // пикселей картинки на клетку
function buildBigMapImage() {
  const c = document.createElement('canvas');
  c.width = c.height = MAP_SIZE * BM_K;
  const m = c.getContext('2d');
  const colors = {
    [T_WATER]: '#1d5a8a', [T_ROAD]: '#3b3c42', [T_WALK]: '#9a978c', [T_BUILD]: '#6d6a66', [T_GRASS]: '#4f8f3e',
    [T_PATH]: '#bca97a', [T_LOT]: '#76767a', [T_SAND]: '#ead9a0', [T_RUNWAY]: '#2c2c30', [T_GATE]: '#ffcc33',
    [T_ESTATE]: '#5ca84a', [T_PIER]: '#a0784a', [T_BRIDGE]: '#c9c9d2'
  };
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    m.fillStyle = colors[tileAt(tx, ty)] || '#000';
    m.fillRect(tx * BM_K, ty * BM_K, BM_K, BM_K);
  }
  // разметка дорог: тонкая жёлтая осевая
  m.fillStyle = 'rgba(255,214,90,0.55)';
  for (let ty = 0; ty < MAP_SIZE; ty++) for (let tx = 0; tx < MAP_SIZE; tx++) {
    const i = ty * MAP_SIZE + tx, vs = vroad[i], hs = hroad[i];
    if (vs >= 0 && hs >= 0) continue;
    if (vs >= 0 && tx === vs + 2) m.fillRect(tx * BM_K - 0.5, ty * BM_K, 1, BM_K);
    if (hs >= 0 && ty === hs + 2) m.fillRect(tx * BM_K, ty * BM_K - 0.5, BM_K, 1);
  }
  // крыши зданий своими цветами
  const k = BM_K / TILE;
  for (const b of buildings) {
    m.fillStyle = shade(b.roof, -10);
    m.fillRect(b.x * k, b.y * k, b.w * k, b.h * k);
    m.strokeStyle = 'rgba(0,0,0,0.35)'; m.lineWidth = 0.6;
    m.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
  }
  for (const t of trees) { m.fillStyle = '#2d6a28'; m.fillRect(t.x * k - 1, t.y * k - 1, 2, 2); }
  // холм над тоннелем — зелёный, эстакада — светлая полоса
  for (const t of TUNNELS) for (let ty = t.a0; ty <= t.a1; ty++) for (let tx = t.x0; tx <= t.x1; tx++) {
    if (map[ty * MAP_SIZE + tx] !== T_BUILD) continue;
    const h = hillHeight(t, tx, ty);
    m.fillStyle = h > 12 ? '#3d6e30' : h > 6 ? '#4a8a3a' : '#5a9a46';
    m.fillRect(tx * BM_K, ty * BM_K, BM_K, BM_K);
  }
  for (const t of TUNNELS) { m.fillStyle = 'rgba(40,40,46,0.55)'; m.fillRect(t.b * BM_K, t.a0 * BM_K, ROAD_W * BM_K, (t.a1 - t.a0 + 1) * BM_K); }
  for (const op of OVERPASSES) { m.fillStyle = '#b8b4aa'; m.fillRect(op.a0 * BM_K, op.b * BM_K, (op.a1 - op.a0 + 1) * BM_K, ROAD_W * BM_K); m.fillStyle = '#e8c23a'; m.fillRect(op.a0 * BM_K, (op.b + 2) * BM_K - 0.5, (op.a1 - op.a0 + 1) * BM_K, 1); }
  if (typeof estateMini === 'function') estateMini(m, BM_K);
  BigMap.img = c;
}

function bigMapScale() { return Math.min(W, H) * 0.94 / WORLD * BigMap.zoom; }
function bmToScreen(x, y) { const s = bigMapScale(); return { x: W / 2 + (x - BigMap.cx) * s, y: H / 2 + (y - BigMap.cy) * s }; }
function bmToWorld(sx, sy) { const s = bigMapScale(); return { x: BigMap.cx + (sx - W / 2) / s, y: BigMap.cy + (sy - H / 2) / s }; }
function bmClamp() {
  BigMap.zoom = clamp(BigMap.zoom, 1, 10);
  BigMap.cx = clamp(BigMap.cx, 0, WORLD);
  BigMap.cy = clamp(BigMap.cy, 0, WORLD);
}

function openBigMap() {
  if (!BigMap.img) buildBigMapImage();
  BigMap.open = true;
  const ref = player.inCar || player;
  BigMap.cx = ref.x; BigMap.cy = ref.y;
  BigMap.zoom = 3;
  bmClamp();
  for (const k in keys) keys[k] = false;
  mouse.down = false; mouse.right = false;
  if (document.pointerLockElement) document.exitPointerLock();
}
function closeBigMap() {
  BigMap.open = false;
  BigMap.drag = null;
  lockPointer();
}

function setWaypoint(x, y) {
  waypoint = { x: clamp(x, 0, WORLD - 1), y: clamp(y, 0, WORLD - 1) };
  gpsTimer = 0;
  updateGps(0, true);
  Sound.click();
  showMessage('Метка поставлена — следуйте по фиолетовой линии', 2, '#d97bff');
}
function clearWaypoint() { waypoint = null; gpsPath = null; }

/* ---------- GPS: поиск пути по клеткам (в ширину) ---------- */
let gpsPrev = null, gpsQueue = null;
function gpsPassable(t, car) {
  if (car) return t === T_ROAD || t === T_BRIDGE || t === T_GATE || t === T_RUNWAY;
  return t !== T_BUILD && t !== T_WATER;
}
function nearestPassable(tx, ty, car) {
  for (let r = 0; r < 30; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
    const x = tx + dx, y = ty + dy;
    if (x >= 0 && y >= 0 && x < MAP_SIZE && y < MAP_SIZE && gpsPassable(tileAt(x, y), car)) return { x, y };
  }
  return null;
}
function findGpsPath(fx, fy, tx, ty, car) {
  const N = MAP_SIZE * MAP_SIZE;
  if (!gpsPrev) { gpsPrev = new Int32Array(N); gpsQueue = new Int32Array(N); }
  const a = nearestPassable(Math.floor(fx / TILE), Math.floor(fy / TILE), car);
  const b = nearestPassable(Math.floor(tx / TILE), Math.floor(ty / TILE), car);
  if (!a || !b) return null;
  gpsPrev.fill(-1);
  const s = a.y * MAP_SIZE + a.x, goal = b.y * MAP_SIZE + b.x;
  let qh = 0, qt = 0;
  gpsQueue[qt++] = s; gpsPrev[s] = s;
  while (qh < qt) {
    const cur = gpsQueue[qh++];
    if (cur === goal) break;
    const cx = cur % MAP_SIZE, cy = (cur / MAP_SIZE) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = cx + (d === 0 ? 1 : d === 2 ? -1 : 0), ny = cy + (d === 1 ? 1 : d === 3 ? -1 : 0);
      if (nx < 0 || ny < 0 || nx >= MAP_SIZE || ny >= MAP_SIZE) continue;
      const ni = ny * MAP_SIZE + nx;
      if (gpsPrev[ni] !== -1 || !gpsPassable(map[ni], car)) continue;
      gpsPrev[ni] = cur;
      gpsQueue[qt++] = ni;
    }
  }
  if (gpsPrev[goal] === -1) return null;
  // путь от цели к старту, упрощаем — оставляем только повороты
  const pts = [];
  let cur = goal, lastDir = -1;
  while (true) {
    const p = gpsPrev[cur];
    const dir = p === cur ? -2 : (p - cur);
    if (dir !== lastDir) pts.push({ x: (cur % MAP_SIZE + 0.5) * TILE, y: (((cur / MAP_SIZE) | 0) + 0.5) * TILE });
    lastDir = dir;
    if (p === cur) break;
    cur = p;
  }
  pts.reverse();
  pts.push({ x: tx, y: ty });
  return pts;
}
function updateGps(dt, force) {
  if (!waypoint) return;
  const ref = player.inCar || player;
  if (distXY(ref.x, ref.y, waypoint.x, waypoint.y) < 160) {
    clearWaypoint();
    showMessage('Вы на месте!', 2, '#d97bff');
    Sound.click();
    return;
  }
  gpsTimer -= dt;
  if (gpsTimer > 0 && !force) return;
  gpsTimer = 1.2;
  const car = !!(player.inCar && !player.inCar.T.boat && !player.inCar.T.fly);
  if (player.inCar && (player.inCar.T.fly || player.inCar.T.boat)) { gpsPath = [{ x: ref.x, y: ref.y }, { x: waypoint.x, y: waypoint.y }]; return; }
  gpsPath = findGpsPath(ref.x, ref.y, waypoint.x, waypoint.y, car) || [{ x: ref.x, y: ref.y }, { x: waypoint.x, y: waypoint.y }];
  if (gpsPath.length) gpsPath[0] = { x: ref.x, y: ref.y };
}
function drawGpsOnMini(toMini) {
  if (!gpsPath || gpsPath.length < 2) return;
  ctx.strokeStyle = '#c64dff'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  const ref = player.inCar || player;
  const p0 = toMini(ref.x, ref.y); ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < gpsPath.length; i++) { const p = toMini(gpsPath[i].x, gpsPath[i].y); ctx.lineTo(p.x, p.y); }
  ctx.stroke();
}

/* ---------- рисование большой карты ---------- */
function drawBigMap() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = 'rgba(6,10,22,0.96)';
  ctx.fillRect(0, 0, W, H);
  const s = bigMapScale();
  const o = bmToScreen(0, 0);
  ctx.imageSmoothingEnabled = BigMap.zoom < 3;
  ctx.drawImage(BigMap.img, o.x, o.y, WORLD * s, WORLD * s);
  ctx.imageSmoothingEnabled = true;
  ctx.strokeStyle = '#ff5fa2'; ctx.lineWidth = 2;
  ctx.strokeRect(o.x, o.y, WORLD * s, WORLD * s);

  // светофоры при сильном приближении
  if (BigMap.zoom >= 5) for (const L of LIGHTS) {
    const p = bmToScreen((L.vs + 2) * TILE, (L.hs + 2) * TILE);
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) continue;
    ctx.fillStyle = lightFor(L, true) === 'g' ? '#3f6' : '#f43';
    ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fill();
  }

  // GPS-маршрут
  if (gpsPath && gpsPath.length > 1) {
    ctx.strokeStyle = '#c64dff'; ctx.lineWidth = Math.max(3, s * TILE * 0.8); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    gpsPath.forEach((q, i) => { const p = bmToScreen(q.x, q.y); i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // названия городов, мостов, тоннеля и эстакады
  const label = (x, y, text, size, color) => {
    const p = bmToScreen(x, y);
    if (p.x < -200 || p.y < -50 || p.x > W + 200 || p.y > H + 50) return;
    hudText(text, p.x, p.y, size, color, 'center');
  };
  const big = clamp(14 + BigMap.zoom * 3, 16, 34);
  for (const C of CITIES) label((C.x0 + C.x1) / 2 * TILE, (C.y0 + C.y1) / 2 * TILE, C.name.toUpperCase(), big, '#fff');
  if (BigMap.zoom >= 1.6) for (const br of BRIDGES) {
    const a = (br.a0 + br.a1) / 2, b = br.b + 2;
    label((br.ax === 'x' ? a : b) * TILE, (br.ax === 'x' ? b : a) * TILE - 14 / s, br.name, 13, '#ffe08a');
  }
  if (BigMap.zoom >= 1.6) {
    for (const t of TUNNELS) label((t.b + 2) * TILE, (t.a0 + t.a1) / 2 * TILE, '⛰ ' + t.name, 13, '#9f9');
    for (const op of OVERPASSES) label((op.a0 + op.a1) / 2 * TILE, (op.b - 1) * TILE, op.name, 13, '#9ff');
  }
  if (BigMap.zoom >= 1.6) label((RING.a + RING.b) / 2 * TILE + 0, (RING.a - 1.5) * TILE, 'КОЛЬЦЕВАЯ ДОРОГА', 13, '#ffd27a');

  // значки
  const icon = (x, y, c, t) => {
    const p = bmToScreen(x, y);
    ctx.fillStyle = c; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#000'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'center'; ctx.fillText(t, p.x, p.y + 4);
  };
  icon(LOC.shop.x, LOC.shop.y, '#3d5', '$');
  icon(LOC.hospital.x, LOC.hospital.y, '#f66', 'H');
  icon(LOC.airport.x, LOC.airport.y, '#7fe0ff', '✈');
  icon(LOC.home.x, LOC.home.y, '#ff9f1a', '⌂');
  icon(LOC.marina.x, LOC.marina.y, '#22c5e0', '⚓');
  if (!mission) for (const def of MISSIONS) { const g = def.giver(); icon(g.x, g.y, '#fc0', '!'); }
  else if (mission.target) icon(mission.target.x, mission.target.y, mission.def.color, '●');

  // метка
  if (waypoint) {
    const p = bmToScreen(waypoint.x, waypoint.y);
    ctx.fillStyle = '#c64dff'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - 9, p.y - 16); ctx.arc(p.x, p.y - 20, 9, Math.PI * 0.8, Math.PI * 2.2); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y - 20, 3.5, 0, Math.PI * 2); ctx.fill();
  }

  if (typeof netDrawBig === 'function') netDrawBig();
  // игрок
  const ref = player.inCar || player;
  const pp = bmToScreen(ref.x, ref.y);
  ctx.save(); ctx.translate(pp.x, pp.y); ctx.rotate(ref.angle);
  ctx.fillStyle = '#fff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -8); ctx.lineTo(-4, 0); ctx.lineTo(-8, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();

  // курсор: название места под ним
  if (BigMap.hover) {
    const w = bmToWorld(BigMap.hover.x, BigMap.hover.y);
    if (w.x >= 0 && w.y >= 0 && w.x < WORLD && w.y < WORLD) {
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(BigMap.hover.x - 12, BigMap.hover.y); ctx.lineTo(BigMap.hover.x + 12, BigMap.hover.y);
      ctx.moveTo(BigMap.hover.x, BigMap.hover.y - 12); ctx.lineTo(BigMap.hover.x, BigMap.hover.y + 12); ctx.stroke();
      hudText(districtAt(w.x, w.y), BigMap.hover.x + 16, BigMap.hover.y - 10, 14, '#ffe', 'left');
    }
  }

  // заголовок и подсказки
  hudText('КАРТА', W / 2, 40, 30, '#ff5fa2', 'center');
  hudText('Колёсико — приблизить  ·  Перетащить — двигать  ·  ЛКМ — поставить метку  ·  ПКМ — убрать метку  ·  TAB — закрыть',
    W / 2, H - 18, 14, '#ddd', 'center');
  if (waypoint) {
    const d = Math.round(distXY(ref.x, ref.y, waypoint.x, waypoint.y) * S);
    hudText('До метки: ' + (d > 1000 ? (d / 1000).toFixed(1) + ' км' : d + ' м'), W / 2, 66, 16, '#d97bff', 'center');
  }
}

/* ---------- ввод (перехватываем раньше игры, пока карта открыта) ---------- */
window.addEventListener('keydown', e => {
  if (!started || paused) return;
  if (e.code === 'Tab') {
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    BigMap.open ? closeBigMap() : openBigMap();
    return;
  }
  if (!BigMap.open) return;
  if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeBigMap(); return; }
  if (e.code === 'Equal' || e.code === 'NumpadAdd') BigMap.zoom *= 1.3;
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') BigMap.zoom /= 1.3;
  const step = 60 / bigMapScale();
  if (e.code === 'KeyW' || e.code === 'ArrowUp') BigMap.cy -= step;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') BigMap.cy += step;
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') BigMap.cx -= step;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') BigMap.cx += step;
  bmClamp();
  e.preventDefault(); e.stopImmediatePropagation();
}, true);
window.addEventListener('mousedown', e => {
  if (!BigMap.open) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (e.button === 0) BigMap.drag = { x: e.clientX, y: e.clientY, cx: BigMap.cx, cy: BigMap.cy, moved: 0 };
  if (e.button === 2) { clearWaypoint(); Sound.click(); }
}, true);
window.addEventListener('mousemove', e => {
  if (!BigMap.open) return;
  BigMap.hover = { x: e.clientX, y: e.clientY };
  const d = BigMap.drag;
  if (!d) return;
  const s = bigMapScale();
  d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y));
  BigMap.cx = d.cx - (e.clientX - d.x) / s;
  BigMap.cy = d.cy - (e.clientY - d.y) / s;
  bmClamp();
}, true);
window.addEventListener('mouseup', e => {
  if (!BigMap.open) return;
  e.stopImmediatePropagation();
  const d = BigMap.drag;
  BigMap.drag = null;
  if (e.button === 0 && d && d.moved < 6) {
    const w = bmToWorld(e.clientX, e.clientY);
    if (w.x >= 0 && w.y >= 0 && w.x < WORLD && w.y < WORLD) setWaypoint(w.x, w.y);
  }
}, true);
window.addEventListener('wheel', e => {
  if (!BigMap.open) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const before = bmToWorld(e.clientX, e.clientY);
  BigMap.zoom *= e.deltaY < 0 ? 1.2 : 1 / 1.2;
  bmClamp();
  const after = bmToWorld(e.clientX, e.clientY);
  BigMap.cx += before.x - after.x; BigMap.cy += before.y - after.y;
  bmClamp();
}, { capture: true, passive: false });
window.addEventListener('contextmenu', e => { if (BigMap.open) e.preventDefault(); }, true);

/* ======================== net.js ======================== */
/* ===================================================================
   ОНЛАЙН: игра с другом.
   Работает на опубликованной странице игры: все, кто открыл её сейчас,
   видят друг друга — пешком и в машинах, могут драться и стрелять.
   Каждый игрок сообщает своё состояние (место, машину, здоровье),
   остальные рисуют его. Прохожие и поток машин у каждого свои.
   Без онлайна (файл на компьютере) игра работает как обычно.
   =================================================================== */
const NET = {
  room: null, on: false, me: null, status: '', sendT: 0,
  peers: new Map(),     // peer → { tgt, x, y, a, ghost, color, ... }
  hitsOut: {},          // peer → сколько урона я нанёс ему (всего)
  applied: {},          // peer → сколько урона от него я уже получил
  name: '', joinedMsg: new Set()
};
const NET_COLORS = ['#2a6cff', '#18b85a', '#e8a317', '#b03cff', '#ff4d4d', '#18c8c8'];

function netSetStatus(t, color) {
  NET.status = t;
  const el = document.getElementById('netStatus');
  if (el) { el.textContent = t; el.style.color = color || '#9fe'; }
}
function netNum(v, lo, hi, def = 0) { return typeof v === 'number' && isFinite(v) ? clamp(v, lo, hi) : def; }
function netStr(v, n) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').slice(0, n) : ''; }
function netColorFor(peer) { let h = 0; for (let i = 0; i < peer.length; i++) h = (h * 31 + peer.charCodeAt(i)) >>> 0; return NET_COLORS[h % NET_COLORS.length]; }

function netInit() {
  try { NET.name = localStorage.getItem('pa_nick') || ''; } catch (e) { NET.name = ''; }
  const inp = document.getElementById('nickInput');
  if (inp) {
    inp.value = NET.name;
    inp.addEventListener('input', () => { NET.name = netStr(inp.value, 16); try { localStorage.setItem('pa_nick', NET.name); } catch (e) {} });
    inp.addEventListener('keydown', e => e.stopPropagation());
  }
  if (!(window.claude && typeof window.claude.use === 'function')) {
    netSetStatus('Онлайн работает на опубликованной странице игры. Сейчас — одиночная игра.', '#aaa');
    return;
  }
  netSetStatus('Подключение к онлайну…', '#ffd36b');
  let done = false;
  window.claude.use('room').then(room => {
    done = true;
    if (!room) { netSetStatus('Онлайн сейчас недоступен — одиночная игра.', '#aaa'); return; }
    NET.room = room; NET.on = true;
    netSetStatus('Онлайн включён. Друг откроет эту же страницу — и вы увидите друг друга.', '#7f7');
    room.onPeers(ch => {
      for (const p of ch.left) {
        const q = NET.peers.get(p.peer);
        if (q && started) showMessage((q.name || 'Друг') + ' вышел из игры', 3, '#fc6');
        NET.peers.delete(p.peer);
      }
      for (const p of ch.peers) {
        if (p.sameTab) { NET.me = p.peer; continue; }
        if (p.kind !== 'viewer') continue;
        netPeer(p);
      }
    }, () => { NET.on = false; netSetStatus('Онлайн отключён — одиночная игра.', '#aaa'); });
    room.onConnection(ok => { if (NET.on) netSetStatus(ok ? 'Онлайн включён. Друг откроет эту же страницу — и вы увидите друг друга.' : 'Связь пропала, переподключаюсь…', ok ? '#7f7' : '#fc6'); });
  }).catch(() => { done = true; netSetStatus('Онлайн сейчас недоступен — одиночная игра.', '#aaa'); });
  setTimeout(() => { if (!done) netSetStatus('Онлайн не отвечает — пока одиночная игра.', '#aaa'); }, 15000);
}

// новое состояние другого игрока
function netPeer(p) {
  const pr = p.presence || {};
  if (pr.g !== 1) return;                 // ещё не в игре (на стартовом экране)
  let q = NET.peers.get(p.peer);
  const car = pr.car && typeof pr.car === 'object' && CAR_TYPES[pr.car.t] ? pr.car : null;
  const tgt = {
    x: netNum(pr.x, 0, WORLD, WORLD / 2), y: netNum(pr.y, 0, WORLD, WORLD / 2), a: netNum(pr.a, -100, 100),
    lvl: pr.lvl === 1 ? 1 : 0, mv: !!pr.mv, run: !!pr.run, aim: !!pr.aim, punch: !!pr.pu,
    w: typeof pr.w === 'string' && WEAPONS[pr.w] ? pr.w : 'fists',
    hp: netNum(pr.hp, 0, 1000, 100), dead: !!pr.dead,
    car: car ? { t: car.t, c: netStr(car.c, 9) || '#888', a: netNum(car.a, -100, 100), sp: netNum(car.sp, -3000, 3000), alt: netNum(car.alt, 0, 2000), door: netNum(car.door, 0, 1) } : null
  };
  const name = netStr(pr.nm, 16) || 'Друг';
  if (!q) {
    q = { peer: p.peer, x: tgt.x, y: tgt.y, a: tgt.a, ca: tgt.car ? tgt.car.a : 0, alt: 0, anim: 0, ghost: null, color: netColorFor(p.peer), name, tgt, t: time };
    NET.peers.set(p.peer, q);
    // урон, нанесённый мне раньше (до того как я его увидел), не засчитываем
    const h = pr.hit && typeof pr.hit === 'object' ? pr.hit : {};
    NET.applied[p.peer] = NET.me ? netNum(h[NET.me], 0, 1e9) : 0;
    if (started && !NET.joinedMsg.has(p.peer)) { NET.joinedMsg.add(p.peer); showMessage(name + ' в игре! Отмечен на радаре и карте.', 5, '#7f7'); Sound.click && Sound.click(); }
  }
  // прыжок на большое расстояние (возрождение) — без плавного полёта
  if (Math.hypot(tgt.x - q.x, tgt.y - q.y) > 900) { q.x = tgt.x; q.y = tgt.y; }
  q.tgt = tgt; q.name = name; q.t = time;
  // урон от его ударов и пуль по мне
  const hit = pr.hit && typeof pr.hit === 'object' ? pr.hit : null;
  if (hit && NET.me) {
    const total = netNum(hit[NET.me], 0, 1e9);
    const prev = NET.applied[p.peer] || 0;
    if (total > prev) {
      const d = Math.min(total - prev, 200);
      NET.applied[p.peer] = total;
      if (started && !player.dead) {
        if (player.inCar) hurtCar(player.inCar, d * 0.6, 'net'); else { hurtPlayer(d); spawnBlood(player.x, player.y, 4); }
        cam.shake += 2;
      }
    } else if (total < prev) NET.applied[p.peer] = total;
  }
}

// каждый кадр: сглаживаем движение друзей и шлём своё состояние
function netTick(dt) {
  if (!NET.on) return;
  const k = Math.min(1, dt * 10);
  for (const q of NET.peers.values()) {
    const t = q.tgt;
    q.x += (t.x - q.x) * k; q.y += (t.y - q.y) * k;
    q.a += angDiff(q.a, t.a) * k;
    if (t.car) {
      q.ca += angDiff(q.ca, t.car.a) * k;
      q.alt += (t.car.alt - q.alt) * k;
      if (!q.ghost || q.ghost.type !== t.car.t) { q.ghost = makeCar(t.car.t, q.x, q.y, q.ca, 'net'); q.ghost.netGhost = true; }
      const g = q.ghost;
      g.x = q.x; g.y = q.y; g.angle = q.ca; g.speed = t.car.sp; g.color = t.car.c; g.alt = q.alt; g.doorOpen = t.car.door; g.lvl = t.lvl;
      g.wheelRot += g.speed * S * dt / 0.35;
    } else q.ghost = null;
    if (t.mv) q.anim += dt * (t.run ? 14 : 9);
  }
  NET.sendT -= dt;
  if (NET.sendT > 0) return;
  NET.sendT = 1 / 15;
  const p = player, c = p.inCar;
  const st = {
    g: started ? 1 : null, nm: NET.name || null,
    x: Math.round(c ? c.x : p.x), y: Math.round(c ? c.y : p.y), a: +p.angle.toFixed(2), lvl: (c || p).lvl || 0,
    mv: !!p.moving, run: !!p.running, aim: !!p.aiming, pu: p.punchT > 0 || (WEAPONS[p.weapon].melee && p.attackCd > WEAPONS[p.weapon].rate - 0.15),
    w: p.weapon, hp: Math.round(p.hp), dead: !!p.dead,
    car: c ? { t: c.type, c: c.color, a: +c.angle.toFixed(3), sp: Math.round(c.speed), alt: +(c.alt || 0).toFixed(1), door: +(c.doorOpen || 0).toFixed(2) } : null,
    hit: Object.keys(NET.hitsOut).length ? NET.hitsOut : null
  };
  NET.room.presence(st).catch(() => {});
}

// попадание моей пули / удара по другу
function netHitPeer(q, dmg) {
  NET.hitsOut[q.peer] = Math.round(((NET.hitsOut[q.peer] || 0) + dmg) * 10) / 10;
  if (!q.tgt.car) spawnBlood(q.x, q.y, 4); else spawnSparks(q.x, q.y, 4);
  Sound.punch && Sound.punch();
}
function netBulletHit(b) {
  if (!NET.on || b.owner !== 'player') return false;
  for (const q of NET.peers.values()) {
    if (q.tgt.dead) continue;
    const r = q.tgt.car ? 22 : 11;
    if (Math.abs(q.x - b.x) < r && Math.abs(q.y - b.y) < r) { netHitPeer(q, b.dmg); return true; }
  }
  return false;
}
function netMelee(src, angle, w) {
  if (!NET.on) return false;
  for (const q of NET.peers.values()) {
    if (q.tgt.dead || q.tgt.car) continue;
    const d = Math.hypot(q.x - src.x, q.y - src.y);
    if (d < w.range + 10 && Math.abs(angDiff(angle, Math.atan2(q.y - src.y, q.x - src.x))) < 1.0) { netHitPeer(q, w.dmg); return true; }
  }
  return false;
}
function netExplosion(x, y, r, dmg) {
  if (!NET.on) return;
  for (const q of NET.peers.values()) {
    if (q.tgt.dead) continue;
    const d = Math.hypot(q.x - x, q.y - y);
    if (d < r) NET.hitsOut[q.peer] = Math.round(((NET.hitsOut[q.peer] || 0) + dmg * (1 - d / r)) * 10) / 10;
  }
}

/* ---------- рисование ---------- */
function netDraw3D(env) {
  if (!NET.on) return;
  for (const q of NET.peers.values()) {
    const t = q.tgt;
    if (Math.hypot(q.x - player.x, q.y - player.y) > 4000) continue;
    if (q.ghost) { drawCar3D(q.ghost, env); continue; }
    const jacket = col(q.color);
    if (t.dead) { drawDeadHuman(q.x, q.y, q.a, jacket, col(HERO.skin), col('#222')); continue; }
    drawHuman3D({
      x: q.x, y: q.y, angle: q.a, anim: q.anim, idle: time, moving: t.mv, run: t.run, kind: 'player', lvl: t.lvl,
      body: col('#f0f0f0'), sleeve: jacket, jacket, skin: col('#c58c5c'), hair: col('#2a1a10'), pants: col('#26262e'), shoes: col('#111'),
      scale: 1.02, weapon: t.w, aim: t.aim, punch: t.punch
    });
  }
}
function netLabels() {
  if (!NET.on) return;
  for (const q of NET.peers.values()) {
    const d = Math.hypot(q.x - player.x, q.y - player.y);
    if (d > 2500) continue;
    const pr = projectToScreen(q.x, q.y, q.tgt.car ? 2.6 : 2.3);
    if (!pr.visible) continue;
    const sc = clamp(1.4 - pr.dist / 120, 0.6, 1.2);
    hudText(q.name, pr.x, pr.y, 17 * sc, q.color, 'center');
    // полоска здоровья
    const w = 46 * sc, hp = clamp(q.tgt.hp / 100, 0, 1);
    ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(pr.x - w / 2, pr.y + 4, w, 5);
    ctx.fillStyle = hp > 0.35 ? '#4f4' : '#f44'; ctx.fillRect(pr.x - w / 2, pr.y + 4, w * hp, 5);
  }
}
function netDrawMini(toMini, cx, cy, R) {
  if (!NET.on) return;
  for (const q of NET.peers.values()) {
    let m = toMini(q.x, q.y);
    const dx = m.x - cx, dy = m.y - cy, d = Math.hypot(dx, dy);
    if (d > R - 8) m = { x: cx + dx / d * (R - 8), y: cy + dy / d * (R - 8) };
    ctx.fillStyle = q.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(m.x, m.y, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
}
function netDrawBig() {
  if (!NET.on) return;
  for (const q of NET.peers.values()) {
    const p = bmToScreen(q.x, q.y);
    ctx.fillStyle = q.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(p.x, p.y, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.font = 'bold 14px Arial'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = '#000';
    ctx.strokeText(q.name, p.x, p.y - 14); ctx.fillStyle = '#fff'; ctx.fillText(q.name, p.x, p.y - 14);
  }
}
function netHud() {
  if (!NET.on || !started) return;
  const n = NET.peers.size;
  const txt = n ? '🌐 Онлайн: ' + (n + 1) + ' игрока' + (n > 0 ? ' — G: к другу' : '') : '🌐 Онлайн: ждём друга…';
  hudText(txt, W / 2, IS_TOUCH ? H - 60 : 30, 16, n ? '#7f7' : '#fc6', 'center');
}
// G — переместиться к другу (если потерялись)
function netGoToFriend() {
  if (!NET.on || !NET.peers.size || player.dead) return;
  let best = null;
  for (const q of NET.peers.values()) if (!best || q.t > best.t) best = q;
  const s = findRoadSpot(best.x, best.y, 40, 260, 40) || { x: best.x + 40, y: best.y };
  if (player.inCar) exitCar(true);
  player.x = s.x; player.y = s.y; player.lvl = best.tgt.lvl;
  showMessage('Вы рядом с ' + best.name, 2, '#7f7');
}
window.addEventListener('keydown', e => { if (e.code === 'KeyG' && started && !paused && !BigMap.open) netGoToFriend(); });

netInit();

/* ======================== touch.js ======================== */
/* =====================================================================
   УПРАВЛЕНИЕ НА ТЕЛЕФОНЕ
   Левый джойстик — ходьба и руль, правая половина экрана — камера (води пальцем),
   кнопки справа меняются по ситуации: пешком, в машине, в самолёте/вертолёте, в лодке.
   На компьютере ничего этого не видно.
   ===================================================================== */
// IS_TOUCH объявлен в render.js (он нужен ещё до загрузки этого файла)

(function setupTouch() {
  if (!IS_TOUCH) return;
  document.body.classList.add('touch');
  const ui = document.createElement('div');
  ui.id = 'touchUI';
  ui.innerHTML = `
    <div id="tLook"></div>
    <div id="tStick"><div id="tKnob"></div></div>
    <div id="tPause" class="tbtn small">⏸</div>
    <div id="tButtons">
      <div class="tbtn big fire" data-act="fire">🔫<span>ОГОНЬ</span></div>
      <div class="tbtn" data-act="aim">🎯<span>ЦЕЛЬ</span></div>
      <div class="tbtn" data-key="KeyF">F<span id="tFlabel">СЕСТЬ</span></div>
      <div class="tbtn" data-key="Space" id="tSpace">⬆<span id="tSpaceLabel">ТОРМОЗ</span></div>
      <div class="tbtn" data-key="ShiftLeft" id="tShift">⬇<span>ВНИЗ</span></div>
      <div class="tbtn" data-key="KeyE" id="tE">▶<span id="tElabel">ОРУЖИЕ</span></div>
      <div class="tbtn" data-key="KeyQ" id="tQ">◀<span id="tQlabel">ОРУЖИЕ</span></div>
      <div class="tbtn" data-key="KeyV" id="tV">👁<span>ВИД</span></div>
      <div class="tbtn" data-key="KeyR" id="tR">📻<span>РАДИО</span></div>
      <div class="tbtn" data-key="KeyG" id="tG">👥<span>К ДРУГУ</span></div>
    </div>
    <div id="tShop"></div>
    <div id="tRotate">Поверни телефон горизонтально 📱↻</div>`;
  document.body.appendChild(ui);
  // на маленьком экране кнопка «ИГРАТЬ» — сразу под названием, без прокрутки
  const sb = document.getElementById('startBtn'), story = document.querySelector('#startScreen .story');
  if (sb && story) story.parentNode.insertBefore(sb, story);

  // магазин: кнопки 1–8 появляются у «Арсенала»
  const shop = document.getElementById('tShop');
  for (let i = 1; i <= 8; i++) {
    const b = document.createElement('div');
    b.className = 'tbtn small'; b.textContent = i; b.dataset.key = 'Digit' + i;
    shop.appendChild(b);
  }

  const press = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code, key: code }));

  // кнопки: нажатие = клавиша, отпускание = отпустить клавишу
  ui.querySelectorAll('.tbtn').forEach(b => {
    const start = e => {
      e.preventDefault(); e.stopPropagation();
      if (typeof Sound !== 'undefined') Sound.init();
      b.classList.add('on');
      if (b.id === 'tPause') { if (started) togglePause(); return; }
      if (b.dataset.act === 'fire') mouse.down = true;
      else if (b.dataset.act === 'aim') mouse.right = !mouse.right;
      else if (b.dataset.key) press(b.dataset.key, true);
    };
    const end = e => {
      e.preventDefault(); e.stopPropagation();
      b.classList.remove('on');
      if (b.dataset.act === 'fire') mouse.down = false;
      else if (b.dataset.key) press(b.dataset.key, false);
    };
    b.addEventListener('touchstart', start, { passive: false });
    b.addEventListener('touchend', end, { passive: false });
    b.addEventListener('touchcancel', end, { passive: false });
  });

  // джойстик
  const stick = document.getElementById('tStick'), knob = document.getElementById('tKnob');
  let stickId = null, sx = 0, sy = 0;
  const setDir = (dx, dy) => {
    const t = 0.35;
    keys.KeyW = dy < -t; keys.KeyS = dy > t; keys.KeyA = dx < -t; keys.KeyD = dx > t;
    // далеко отклонил пешком — бег (в самолёте/вертолёте Shift — «вниз», там не трогаем)
    if (!player.inCar) keys.ShiftLeft = Math.hypot(dx, dy) > 0.9;
  };
  stick.addEventListener('touchstart', e => {
    e.preventDefault();
    if (typeof Sound !== 'undefined') Sound.init();
    const t = e.changedTouches[0], r = stick.getBoundingClientRect();
    stickId = t.identifier; sx = r.left + r.width / 2; sy = r.top + r.height / 2;
    moveStick(t);
  }, { passive: false });
  const moveStick = t => {
    const R = stick.offsetWidth / 2;
    let dx = (t.clientX - sx) / R, dy = (t.clientY - sy) / R;
    const l = Math.hypot(dx, dy);
    if (l > 1) { dx /= l; dy /= l; }
    knob.style.transform = `translate(${dx * R * 0.6}px, ${dy * R * 0.6}px)`;
    setDir(dx, dy);
  };
  const endStick = () => {
    stickId = null;
    knob.style.transform = '';
    keys.KeyW = keys.KeyS = keys.KeyA = keys.KeyD = false;
    if (!player.inCar) keys.ShiftLeft = false;
  };

  // камера: веди пальцем по правой части экрана
  const look = document.getElementById('tLook');
  let lookId = null, lx = 0, ly = 0;
  look.addEventListener('touchstart', e => {
    e.preventDefault();
    if (typeof Sound !== 'undefined') Sound.init();
    const t = e.changedTouches[0];
    lookId = t.identifier; lx = t.clientX; ly = t.clientY;
  }, { passive: false });

  window.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      if (t.identifier === stickId) moveStick(t);
      else if (t.identifier === lookId && started && !paused) {
        cam.yaw += (t.clientX - lx) * 0.006 * settings.sens;
        cam.pitch = clamp(cam.pitch + (t.clientY - ly) * 0.005 * settings.sens, -0.3, 1.2);
        cam.lastLook = time;
        lx = t.clientX; ly = t.clientY;
      }
    }
    if (started) e.preventDefault();
  }, { passive: false });
  const touchEnd = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === stickId) endStick();
      if (t.identifier === lookId) lookId = null;
    }
  };
  window.addEventListener('touchend', touchEnd);
  window.addEventListener('touchcancel', touchEnd);

  // при старте — во весь экран и горизонтально (где браузер разрешает)
  document.getElementById('startBtn').addEventListener('click', () => {
    const el = document.documentElement;
    try { const r = (el.requestFullscreen || el.webkitRequestFullscreen || (() => null)).call(el); if (r && r.catch) r.catch(() => {}); } catch (e) { /* нет полноэкранного режима */ }
    try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (e) { /* не поддерживается */ }
  });

  // чит-коды на телефоне: поле ввода в меню паузы (русские буквы переводятся в латинские по раскладке)
  const RU = 'ЙЦУКЕНГШЩЗФЫВАПРОЛДЯЧСМИТЬ', EN = 'QWERTYUIOPASDFGHJKLZXCVBNM';
  const box = document.createElement('div');
  box.id = 'tCheat';
  box.innerHTML = '<input id="tCheatIn" placeholder="чит-код, например SDFG" autocomplete="off"><button id="tCheatBtn">ВВЕСТИ</button>';
  document.querySelector('#pauseScreen .panel').appendChild(box);
  box.addEventListener('click', e => e.stopPropagation());
  document.getElementById('tCheatBtn').addEventListener('click', () => {
    const inp = document.getElementById('tCheatIn');
    for (const ch of inp.value.toUpperCase()) {
      const i = RU.indexOf(ch);
      const l = i >= 0 ? EN[i] : ch;
      if (l >= 'A' && l <= 'Z') handleCheatLetter(l);
    }
    inp.value = '';
    togglePause();
  });

  // подписи и видимость кнопок по ситуации
  const $ = id => document.getElementById(id);
  const show = (id, on) => { $(id).style.display = on ? '' : 'none'; };
  setInterval(() => {
    ui.style.display = started ? '' : 'none';
    const c = player.inCar, T = c && c.T;
    const air = T && T.fly, boat = T && T.boat;
    $('tFlabel').textContent = c ? 'ВЫЙТИ' : (typeof estateHint === 'function' && estateHint()) ? 'ДЕЙСТВИЕ' : 'СЕСТЬ';
    show('tSpace', !!c);
    $('tSpaceLabel').textContent = air ? 'ВВЕРХ' : 'ТОРМОЗ';
    show('tShift', !!air);
    $('tQlabel').textContent = c ? 'ФАРЫ' : 'ОРУЖИЕ';
    $('tElabel').textContent = c ? ((c.type === 'police' || c.type === 'ambulance') ? 'СИРЕНА' : 'СИГНАЛ') : 'ОРУЖИЕ';
    show('tQ', !air && !boat); show('tE', !air && !boat);
    show('tV', !!c); show('tR', !!c);
    shop.style.display = shopOpen ? '' : 'none';
  }, 250);
})();
