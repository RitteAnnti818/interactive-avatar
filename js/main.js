'use strict';

// 전신 아바타 메인 코드
// HW1: mat4.clone으로 부모 frame을 물려받는 계층 구조
// HW2: 텍스처 로딩, 조명 셰이더, 카메라 전환, requestAnimationFrame 루프

const canvas = document.getElementById('glCanvas');
const statusText = document.getElementById('status');
const gl = canvas.getContext('webgl2', { stencil: true }); // 그림자 겹침 방지용 stencil

if (!gl) {
  statusText.textContent = '오류: 이 브라우저는 WebGL2를 지원하지 않습니다.';
  throw new Error('WebGL2 not available');
}

const { mat4, mat3, vec3, vec4 } = glMatrix;
const toRad = glMatrix.glMatrix.toRadian;

// ---------------- 셰이더 ----------------

function createShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader 컴파일 오류:\n${message}`);
  }
  return shader;
}

function createProgram(vertexSource, fragmentSource) {
  const program = gl.createProgram();
  gl.attachShader(program, createShader(gl.VERTEX_SHADER, vertexSource));
  gl.attachShader(program, createShader(gl.FRAGMENT_SHADER, fragmentSource));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Program 연결 오류:\n${gl.getProgramInfoLog(program)}`);
  }
  return program;
}

const program = createProgram(PHONG_VERTEX_SHADER, PHONG_FRAGMENT_SHADER);
gl.useProgram(program);

const uniformNames = [
  'uModelMatrix', 'uViewMatrix', 'uProjectionMatrix', 'uNormalMatrix',
  'uCameraPosition', 'uLightPositions', 'uLightColors', 'uAmbientColor',
  'uBaseColor', 'uKa', 'uKd', 'uKs', 'uShininess',
  'uUseTexture', 'uTexture', 'uUVScale', 'uEmissive',
  'uSkinning', 'uBones', 'uDarkBackFace', 'uUseRegions', 'uLipTint', 'uHairColor',
  'uExpression', 'uShadowPass', 'uShadowMatrix',
];
const loc = {};
uniformNames.forEach((name) => { loc[name] = gl.getUniformLocation(program, name); });

// ---------------- 메시 ----------------

function createMesh(data) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  const attributes = [[data.positions, 0, 3], [data.normals, 1, 3], [data.texCoords, 2, 2]];
  if (data.weights) attributes.push([data.weights, 3, 3]);
  if (data.regions) attributes.push([data.regions, 4, 3]);
  (data.expressionOffsets || []).forEach((array, i) => attributes.push([array, 5 + i, 3]));
  (data.expressionNormals || []).forEach((array, i) => attributes.push([array, 8 + i, 3]));
  attributes.forEach(([array, location, size]) => {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, array, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  });

  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);

  gl.bindVertexArray(null);
  return { vao, count: data.indices.length };
}

// 몸통 단면 (옷깃 frame 기준, 목 -> 어깨 -> 가슴 -> 허리 -> 밑단)
// 목둘레 크기는 FLAME 목 굵기를 재서 맞춤
const TORSO_PROFILE = [
  { y: -0.40, w: 0.24, d: 0.21, z: -0.02 },
  { y: -0.46, w: 0.31, d: 0.245, z: -0.04 },
  { y: -0.53, w: 0.47, d: 0.29, z: -0.07, n: 2.3 },
  { y: -0.60, w: 0.64, d: 0.33, z: -0.08, n: 2.6 },
  { y: -0.70, w: 0.72, d: 0.35, z: -0.08, n: 2.7 },
  { y: -0.85, w: 0.74, d: 0.36, z: -0.07, n: 2.6 },
  { y: -1.05, w: 0.73, d: 0.37, z: -0.05, n: 2.4 },
  { y: -1.35, w: 0.65, d: 0.34, z: -0.05, n: 2.3 },
  { y: -1.65, w: 0.60, d: 0.32, z: -0.05, n: 2.2 },
  { y: -1.95, w: 0.63, d: 0.34, z: -0.05, n: 2.3 },
  { y: -2.25, w: 0.67, d: 0.36, z: -0.05, n: 2.4 },
];

// 바지 엉덩이 부분 (골반 frame 기준). 위쪽은 스웨터 안으로 들어감
const HIPS_PROFILE = [
  { y: 0.45, w: 0.52, d: 0.27, z: -0.05 },
  { y: 0.10, w: 0.64, d: 0.35, z: -0.05, n: 2.3 },
  { y: -0.15, w: 0.67, d: 0.37, z: -0.05, n: 2.4 },
  { y: -0.33, w: 0.56, d: 0.32, z: -0.04, n: 2.2 },
  { y: -0.50, w: 0.34, d: 0.24, z: -0.03 },
];

// 팔다리용: 길이 1, 아래로 갈수록 가늘어짐. scale로 굵기와 길이를 정함
const LIMB_PROFILE = [
  { y: 0, w: 1, d: 1 },
  { y: -0.3, w: 0.97, d: 0.97 },
  { y: -0.7, w: 0.86, d: 0.86 },
  { y: -1, w: 0.78, d: 0.78 },
];

const meshes = {
  sphere: createMesh(createSphere(64, 64)),
  smallSphere: createMesh(createSphere(20, 32)),
  hemisphere: createMesh(createSphere(24, 48, Math.PI / 2)),
  cube: createMesh(createCube()),
  cylinder: createMesh(createCylinder(32)),
  rim: createMesh(createTorus(1.0, 0.09, 48, 12)),
  lash: createMesh(createTorus(1.0, 0.06, 48, 6)),
  torso: createMesh(createLoft(TORSO_PROFILE, 64, { top: -0.5 })),
  hips: createMesh(createLoft(HIPS_PROFILE, 48, { bottom: -0.54 })),
  limb: createMesh(createLoft(LIMB_PROFILE, 32)),
};

// ---------------- 텍스처, 재질 ----------------

const textures = {
  skin: createSkinTexture(gl),
  eye: createEyeTexture(gl),
  floor: createFloorTexture(gl),
  backdrop: createBackdropTexture(gl),
  knit: createKnitTexture(gl),
  denim: createDenimTexture(gl),
  hair: createHairTexture(gl),
};

const filterModes = getFilterModes(gl);
let filterModeIndex = 0;

// 바닥 이미지: Poly Haven "Herringbone Parquet" (CC0)
let floorTextureStatus = '로딩 중';
loadImageInto(gl, textures.floor, 'assets/textures/herringbone_parquet_diff_1k.jpg', {}, (status) => {
  floorTextureStatus = status === 'loaded' ? '헤링본 이미지' : '로딩 실패(체커)';
  // uploadTexture가 필터를 기본값으로 바꾸므로 현재 모드를 다시 적용
  if (status === 'loaded') setTextureFilter(gl, textures.floor, filterModes[filterModeIndex]);
});

const MATERIALS = {
  // 피부는 넓고 약한 하이라이트, 눈은 좁고 강한 하이라이트, 옷은 거의 무광
  skin: { color: [1, 1, 1], ka: 0.42, kd: 0.85, ks: 0.08, shininess: 14, texture: textures.skin },
  eye: { color: [1, 1, 1], ka: 0.4, kd: 0.8, ks: 0.9, shininess: 160, texture: textures.eye },
  lash: { color: [0.07, 0.05, 0.04], ka: 0.4, kd: 0.5, ks: 0.1, shininess: 8, texture: null },
  metal: { color: [0.78, 0.74, 0.66], ka: 0.25, kd: 0.35, ks: 1.0, shininess: 90, texture: null },
  knit: { color: [1, 1, 1], ka: 0.45, kd: 0.85, ks: 0.03, shininess: 4, texture: textures.knit, uvScale: [2, 3] },
  sleeve: { color: [1, 1, 1], ka: 0.45, kd: 0.85, ks: 0.03, shininess: 4, texture: textures.knit, uvScale: [0.6, 2] },
  denim: { color: [1, 1, 1], ka: 0.45, kd: 0.85, ks: 0.05, shininess: 6, texture: textures.denim, uvScale: [2, 2] },
  jeans: { color: [1, 1, 1], ka: 0.45, kd: 0.85, ks: 0.05, shininess: 6, texture: textures.denim, uvScale: [1, 3] },
  shoe: { color: [0.92, 0.91, 0.88], ka: 0.4, kd: 0.8, ks: 0.35, shininess: 30, texture: null },
  sole: { color: [0.3, 0.27, 0.25], ka: 0.4, kd: 0.7, ks: 0.1, shininess: 10, texture: null },
  floor: { color: [1, 1, 1], ka: 0.4, kd: 0.8, ks: 0.2, shininess: 24, texture: textures.floor, uvScale: [4, 4] },
  backdrop: { color: [1, 1, 1], ka: 0.6, kd: 0.6, ks: 0.0, shininess: 1, texture: textures.backdrop },
  hair: { color: [0.2, 0.13, 0.09], ka: 0.4, kd: 0.75, ks: 0.25, shininess: 20, texture: textures.hair, uvScale: [3, 1] },
  lip: { color: [0.92, 0.6, 0.58], ka: 0.4, kd: 0.8, ks: 0.3, shininess: 28, texture: textures.skin },
  lightBulb: { color: [1.0, 0.95, 0.8], emissive: true },
  marker: { color: [0.45, 0.85, 1.0], emissive: true },
};

// FLAME 머리는 원통 투영 UV라 둘레 방향이 길어서 u를 더 반복
MATERIALS.flameSkin = { ...MATERIALS.skin, uvScale: [5, 2.5] };
// 두피 쪽 머리카락 색 (볼륨 메시 아래로 비쳐 보이는 부분이라 조금 어둡게)
const FLAME_REGION_COLORS = { lipTint: [0.9, 0.66, 0.64], hair: [0.15, 0.1, 0.07] };

// ---------------- 머리 리그 ----------------
// FLAME 로딩 전이나 실패했을 때는 기본 도형 머리를 쓴다.
// 눈, 안경, 시선 계산은 rig 값만 보기 때문에 두 머리 모두 같은 코드로 동작

const PRIMITIVE_RIG = {
  name: '기본 도형',
  pivotY: 0.34,
  eyes: [[-0.14, 0.5, 0.36], [0.14, 0.5, 0.36]],
  eyeRadius: 0.075,
  glasses: { y: 0.5, z: 0.49, rimX: 0.14, rimScale: [0.11, 0.1], armX: 0.37, armHalfLength: 0.23 },
};

let rig = PRIMITIVE_RIG;
let flameHead = null;
let flameStatus = '로딩 중';

function makeFlameRig(meta) {
  const eyeY = meta.eyes[1].center[1];
  const z = meta.bridgeZ + 0.015;
  return {
    name: 'FLAME',
    pivotY: 0.6, // 목 아랫부분이 옷 안에 들어가도록
    eyes: meta.eyes.map((eye) => eye.center),
    eyeRadius: meta.eyes[0].radius,
    glasses: {
      y: eyeY,
      z,
      rimX: meta.eyes[1].center[0],
      rimScale: [0.09, 0.08],
      armX: meta.templeHalfWidth + 0.015,
      armHalfLength: (z - meta.earFrontZ) / 2,
    },
  };
}

function toMeshData(data, withRegions) {
  return {
    positions: new Float32Array(data.positions),
    normals: new Float32Array(data.normals),
    texCoords: new Float32Array(data.texCoords),
    weights: new Float32Array(data.weights),
    regions: withRegions ? new Float32Array(data.regions) : null,
    expressionOffsets: (data.expressionOffsets || []).map((array) => new Float32Array(array)),
    expressionNormals: (data.expressionNormals || []).map((array) => new Float32Array(array)),
    indices: new Uint16Array(data.indices),
  };
}

// 외부 모델: FLAME 2023 Open 머리 (tools/convert_flame.py로 변환)
fetch('assets/models/flame_head.json')
  .then((response) => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  })
  .then((data) => {
    flameHead = {
      mesh: createMesh(toMeshData(data, true)),
      hair: data.hair ? createMesh(toMeshData(data.hair, false)) : null,
      meta: data.meta,
    };
    rig = makeFlameRig(data.meta);
    flameStatus = 'FLAME';
  })
  .catch((error) => {
    flameStatus = '로딩 실패(기본 도형)';
    console.warn('FLAME 로딩 실패, 로컬 서버로 실행했는지 확인:', error);
  });

// ---------------- 조명 ----------------

// 주광은 아바타 주위를 도는 위치(각도)로 정하고, 보조광은 왼쪽에 고정
// K로 조명 색 프리셋을 바꾸고, L로 주광 회전을 켜고 끔
const LIGHT_PRESETS = [
  { name: '낮', key: [0.95, 0.9, 0.82], fill: [0.3, 0.35, 0.45], ambient: [0.34, 0.35, 0.4] },
  { name: '노을', key: [1.0, 0.6, 0.32], fill: [0.22, 0.28, 0.55], ambient: [0.3, 0.25, 0.3] },
  { name: '무대', key: [1.1, 1.05, 1.0], fill: [0.55, 0.15, 0.45], ambient: [0.12, 0.12, 0.16] },
];
const KEY_LIGHT = { radius: 4.2, height: 2.6, speed: 45 };

const lights = {
  positions: [[2.4, 2.6, 3.4], [-3.5, 1.2, 0.0]],
  colors: [LIGHT_PRESETS[0].key.slice(), LIGHT_PRESETS[0].fill.slice()],
  ambient: LIGHT_PRESETS[0].ambient.slice(),
  presetIndex: 0,
  angle: 35,
  orbiting: false,
};

function updateLights(dt, center) {
  if (lights.orbiting) lights.angle += KEY_LIGHT.speed * dt;
  const a = toRad(lights.angle);
  lights.positions[0] = [center[0] + KEY_LIGHT.radius * Math.sin(a), KEY_LIGHT.height, center[2] + KEY_LIGHT.radius * Math.cos(a)];
  lights.positions[1] = [center[0] - 3.5, 1.2, center[2]];

  // 프리셋을 바꾸면 색이 서서히 바뀜
  const preset = LIGHT_PRESETS[lights.presetIndex];
  const k = 1 - Math.exp(-dt * 3);
  const blend = (current, goal) => current.forEach((value, i) => { current[i] = value + (goal[i] - value) * k; });
  blend(lights.colors[0], preset.key);
  blend(lights.colors[1], preset.fill);
  blend(lights.ambient, preset.ambient);
  MATERIALS.lightBulb.color = lights.colors[0].map((value) => Math.min(1, value));
}

// ---------------- 아바타 상태 ----------------

// 아바타 단위: FLAME 미터 x4 (1 = 25cm). root frame에서 scale로 월드 크기에 맞춤
const AVATAR_SCALE = 0.35;
const FLOOR_Y = -1.76;
const PELVIS_HEIGHT = 3.85;
const SPINE_LENGTH = 1.23;   // 골반 -> 몸통 frame
const NECK_LENGTH = 0.42;    // 몸통 -> 목 frame
const COLLAR_HEIGHT = NECK_LENGTH + 0.6; // 몸통 -> 옷깃 (FLAME 머리 회전 중심 높이)
const HEAD_SCALE = 1.08; // 몸에 비해 머리가 작아 보여서 살짝 키움
const ARM = { shoulder: [0.68, 0.19, -0.07], upper: 1.25, fore: 1.1 };
const LEG = { hipX: 0.32, hipY: -0.25, thigh: 1.7, shin: 1.65 };

const HEAD_LIMITS = { yaw: 70, pitch: 35, roll: 20 };
const HEAD_SPEED = 80;
const WALK_SPEED = 1.1;    // 월드 단위/초
const BACK_SPEED = 0.6;
const TURN_SPEED = 100;    // 도/초
const STRIDE = 1.6;        // 걸음 한 주기에 이동하는 거리
const ROOM_SIZE = 8;       // 바닥 반폭
const BACK_WALL_Z = -6;
const AREA = { minX: -6, maxX: 6, minZ: -4.5, maxZ: 6 };

const avatar = {
  x: 0,
  z: 0,
  heading: 0,      // 0이면 +Z(카메라 쪽)를 봄
  walkPhase: 0,
  walkAmount: 0,   // 0 서 있음 ~ 1 걷는 중
  waving: false,
  waveAmount: 0,
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  gaze: [{ yaw: 0, pitch: 0 }, { yaw: 0, pitch: 0 }], // [0]: x<0 쪽 눈
  jawOpen: 0,
  showGlasses: false,
  autoHead: { yaw: 0, pitch: 0 },  // 시선을 따라 고개가 자동으로 돌아간 양
  moveTarget: null,                // 클릭한 바닥 위치 [x, z]
  expressionIndex: 0,
  expressionWeights: [0, 0, 0],    // 미소, 놀람, 졸림
};

const EXPRESSIONS = ['기본', '미소', '놀람', '졸림'];
// 표정마다 눈꺼풀 높이도 같이 바꿈 (놀라면 크게 뜨고, 웃으면 살짝, 졸리면 많이 감음)
const EXPRESSION_LID = [-14, -38, 4];

const JAW_OPEN_MAX = 16;

// 눈꺼풀(위쪽 반구)을 X축으로 돌리는 각도. 음수면 위로 올라감
// -22도면 홍채 윗부분을 살짝 덮음, 88도면 눈을 다 덮음
const LID_ANGLE = { open: -22, closed: 88 };

const BLINK_CLOSE_TIME = 0.07;
const BLINK_OPEN_TIME = 0.13;
const blink = { elapsed: -1, nextAt: 2.0 };

function startBlink() {
  if (blink.elapsed < 0) blink.elapsed = 0;
}

function updateBlink(now, dt) {
  if (blink.elapsed < 0 && now >= blink.nextAt) startBlink();
  if (blink.elapsed < 0) return;
  blink.elapsed += dt;
  if (blink.elapsed > BLINK_CLOSE_TIME + BLINK_OPEN_TIME) {
    blink.elapsed = -1;
    blink.nextAt = now + 2 + Math.random() * 4;
  }
}

// 0 = 뜸, 1 = 감음
function getBlinkAmount() {
  const t = blink.elapsed;
  if (t < 0) return 0;
  if (t < BLINK_CLOSE_TIME) return t / BLINK_CLOSE_TIME;
  const s = Math.min(1, (t - BLINK_CLOSE_TIME) / BLINK_OPEN_TIME);
  return 1 - s * s * (3 - 2 * s);
}

// ---------------- 그리기 함수 ----------------

function drawPart(mesh, modelMatrix, material) {
  gl.uniformMatrix4fv(loc.uModelMatrix, false, modelMatrix);
  gl.uniformMatrix3fv(loc.uNormalMatrix, false, mat3.normalFromMat4(mat3.create(), modelMatrix));
  setMaterial(material);
  gl.bindVertexArray(mesh.vao);
  gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
}

// 스키닝 메시. bones = [목 아래, 머리, 턱] 월드 행렬
function drawSkinned(mesh, bones, material, regionColors) {
  const boneData = new Float32Array(16 * bones.length);
  bones.forEach((bone, i) => boneData.set(bone, i * 16));
  gl.uniform1i(loc.uSkinning, 1);
  gl.uniformMatrix4fv(loc.uBones, false, boneData);
  if (regionColors) {
    gl.uniform1i(loc.uDarkBackFace, 1);
    gl.uniform1i(loc.uUseRegions, 1);
    gl.uniform3fv(loc.uLipTint, regionColors.lipTint);
    gl.uniform3fv(loc.uHairColor, regionColors.hair);
  }

  gl.uniform3fv(loc.uExpression, avatar.expressionWeights);

  setMaterial(material);
  gl.bindVertexArray(mesh.vao);
  gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);

  gl.uniform1i(loc.uSkinning, 0);
  gl.uniform1i(loc.uDarkBackFace, 0);
  gl.uniform1i(loc.uUseRegions, 0);
}

function setMaterial(material) {
  gl.uniform3fv(loc.uBaseColor, material.color);
  gl.uniform1i(loc.uEmissive, material.emissive ? 1 : 0);
  gl.uniform1f(loc.uKa, material.ka ?? 0);
  gl.uniform1f(loc.uKd, material.kd ?? 0);
  gl.uniform1f(loc.uKs, material.ks ?? 0);
  gl.uniform1f(loc.uShininess, material.shininess ?? 1);
  gl.uniform2fv(loc.uUVScale, material.uvScale || [1, 1]);

  const useTexture = Boolean(material.texture);
  gl.uniform1i(loc.uUseTexture, useTexture ? 1 : 0);
  if (useTexture) {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, material.texture);
    gl.uniform1i(loc.uTexture, 0);
  }
}

// HW1 방식: scale은 복사본에만 적용해서 자식에게 안 넘어가게
function geometry(frame, translate, scale) {
  const m = mat4.clone(frame);
  mat4.translate(m, m, translate);
  mat4.scale(m, m, scale);
  return m;
}

function child(parent, translate) {
  const m = mat4.clone(parent);
  mat4.translate(m, m, translate);
  return m;
}

// ---------------- 계층 구조 ----------------
// root(위치, 방향) - pelvis - body - neck - head - jaw
//                         |      └ shoulder - elbow - wrist (x2)
//                         └ hip - knee - ankle (x2)

// 걷기/손 흔들기 포즈 각도 (도)
function computePose(now) {
  const a = avatar.walkAmount;
  const w = avatar.waveAmount;
  const phase = avatar.walkPhase;
  const breathe = Math.sin(now * 1.6);

  const legs = [0, 1].map((i) => {
    const p = phase + i * Math.PI;
    const hip = a * 22 * Math.sin(p);
    const knee = a * (4 + 48 * Math.max(0, Math.cos(p)));
    return { hip, knee, ankle: hip - knee };
  });

  const arms = [0, 1].map((i) => {
    const p = phase + i * Math.PI;
    const walkSwing = -a * 18 * Math.sin(p);
    const walk = {
      abduct: 5 + breathe * 0.8,
      swing: walkSwing,
      bend: 6 + a * (10 + 14 * Math.max(0, -Math.sin(p))),
      raise: 0,
      palm: 0,
    };
    // 오른손(i=0)만 흔듦: 팔을 옆으로 들고 팔꿈치를 세워서 좌우로
    const blend = i === 0 ? w : 0;
    const wave = { abduct: 80, swing: 12, bend: 8, raise: 100 + 22 * Math.sin(now * 8), palm: 90 };
    const mix = (key) => walk[key] + (wave[key] - walk[key]) * blend;
    return { abduct: mix('abduct'), swing: mix('swing'), bend: mix('bend'), raise: mix('raise'), palm: mix('palm') };
  });

  return {
    legs,
    arms,
    bob: -a * 0.16 * Math.abs(Math.sin(phase)),
    pelvisTwist: a * 5 * Math.sin(phase),
    chestTwist: -a * 6 * Math.sin(phase),
  };
}

function buildSkeleton(now) {
  const pose = computePose(now);

  const root = mat4.create();
  mat4.translate(root, root, [avatar.x, FLOOR_Y, avatar.z]);
  mat4.rotateY(root, root, toRad(avatar.heading));
  mat4.scale(root, root, [AVATAR_SCALE, AVATAR_SCALE, AVATAR_SCALE]);

  const pelvis = child(root, [0, PELVIS_HEIGHT + pose.bob, 0]);
  mat4.rotateY(pelvis, pelvis, toRad(pose.pelvisTwist));

  const body = child(pelvis, [0, SPINE_LENGTH, 0]);
  mat4.rotateY(body, body, toRad(pose.chestTwist - pose.pelvisTwist));

  // 키보드로 돌린 각도 + 시선을 따라 돌아간 각도. 목이 30%, 머리가 70%
  const headYaw = clamp(avatar.headYaw + avatar.autoHead.yaw, HEAD_LIMITS.yaw);
  const headPitch = clamp(avatar.headPitch + avatar.autoHead.pitch, HEAD_LIMITS.pitch);
  const neck = child(body, [0, NECK_LENGTH, 0]);
  mat4.rotateY(neck, neck, toRad(headYaw * 0.3 - pose.chestTwist));

  // headBase: 머리 회전 전. FLAME 스키닝에서 목 아래쪽 뼈로 씀
  const headBase = child(neck, [0, rig.pivotY, 0]);
  mat4.scale(headBase, headBase, [HEAD_SCALE, HEAD_SCALE, HEAD_SCALE]);
  const head = mat4.clone(headBase);
  mat4.rotateY(head, head, toRad(headYaw * 0.7));
  mat4.rotateX(head, head, toRad(-headPitch));
  mat4.rotateZ(head, head, toRad(avatar.headRoll));

  // 턱: 관절 위치를 중심으로 회전 T(p) R T(-p)
  const jaw = mat4.clone(head);
  if (flameHead) {
    const pivot = flameHead.meta.jawPivot;
    mat4.translate(jaw, jaw, pivot);
    mat4.rotateX(jaw, jaw, toRad(avatar.jawOpen));
    mat4.translate(jaw, jaw, pivot.map((value) => -value));
  }

  // 팔: side -1이 아바타의 오른쪽
  const arms = [-1, 1].map((side, i) => {
    const p = pose.arms[i];
    const shoulder = child(body, [side * ARM.shoulder[0], ARM.shoulder[1], ARM.shoulder[2]]);
    mat4.rotateZ(shoulder, shoulder, toRad(side * p.abduct));
    mat4.rotateX(shoulder, shoulder, toRad(-p.swing));

    const elbow = child(shoulder, [0, -ARM.upper, 0]);
    mat4.rotateZ(elbow, elbow, toRad(side * p.raise));
    mat4.rotateX(elbow, elbow, toRad(-p.bend));

    const wrist = child(elbow, [0, -ARM.fore, 0]);
    mat4.rotateY(wrist, wrist, toRad(-side * p.palm));
    return { side, shoulder, elbow, wrist };
  });

  // 다리: 발목은 발이 바닥과 평행하게 hip - knee 만큼 돌림
  const legs = [-1, 1].map((side, i) => {
    const p = pose.legs[i];
    const hip = child(pelvis, [side * LEG.hipX, LEG.hipY, 0]);
    mat4.rotateY(hip, hip, toRad(-pose.pelvisTwist));
    mat4.rotateX(hip, hip, toRad(-p.hip));

    const knee = child(hip, [0, -LEG.thigh, 0]);
    mat4.rotateX(knee, knee, toRad(p.knee));

    const ankle = child(knee, [0, -LEG.shin, 0]);
    mat4.rotateX(ankle, ankle, toRad(p.ankle));
    return { side, hip, knee, ankle };
  });

  return { root, pelvis, body, neck, headBase, head, jaw, arms, legs };
}

// 기본 도형 머리 (FLAME 대신)
function drawPrimitiveHead(neck, head) {
  drawPart(meshes.cylinder, geometry(neck, [0, 0, 0], [0.17, rig.pivotY + 0.1, 0.17]), MATERIALS.skin);

  drawPart(meshes.sphere, geometry(head, [0, 0.42, 0.02], [0.38, 0.5, 0.42]), MATERIALS.skin);
  drawPart(meshes.sphere, geometry(head, [0, 0.52, -0.04], [0.4, 0.46, 0.42]), MATERIALS.hair);
  drawPart(meshes.sphere, geometry(head, [0, 0.38, 0.42], [0.06, 0.09, 0.08]), MATERIALS.skin);
  [-1, 1].forEach((side) => {
    drawPart(meshes.sphere, geometry(head, [side * 0.38, 0.42, 0], [0.04, 0.09, 0.06]), MATERIALS.skin);
  });

  drawPart(meshes.sphere, geometry(head, [0, 0.235, 0.395], [0.085, 0.018, 0.03]), MATERIALS.lip);
  drawPart(meshes.sphere, geometry(head, [0, 0.205, 0.388], [0.078, 0.022, 0.032]), MATERIALS.lip);

  [-1, 1].forEach((side, i) => {
    const brow = child(head, [side * 0.15, 0.64 + Math.max(0, avatar.gaze[i].pitch) * 0.0015, 0.365]);
    mat4.rotateY(brow, brow, toRad(side * 22));
    mat4.rotateZ(brow, brow, toRad(-side * 8));
    mat4.scale(brow, brow, [0.085, 0.016, 0.03]);
    drawPart(meshes.sphere, brow, MATERIALS.hair);
  });
}

function drawFlameHead(skeleton) {
  const bones = [skeleton.headBase, skeleton.head, skeleton.jaw];
  drawSkinned(flameHead.mesh, bones, MATERIALS.flameSkin, FLAME_REGION_COLORS);
  if (flameHead.hair) drawSkinned(flameHead.hair, bones, MATERIALS.hair);
}

function drawEyes(head) {
  const blinkAmount = getBlinkAmount();
  const eyeScale = [rig.eyeRadius, rig.eyeRadius, rig.eyeRadius];
  const lidRadius = rig.eyeRadius * 1.09;
  const lidMaterial = flameHead ? MATERIALS.flameSkin : MATERIALS.skin;

  // 눈알과 눈꺼풀은 형제 관계 (눈꺼풀이 좌우 시선을 따라 돌면 어색해서)
  [0, 1].forEach((i) => {
    const gaze = avatar.gaze[i];
    const socket = child(head, rig.eyes[i]);

    const eye = mat4.clone(socket);
    mat4.rotateY(eye, eye, toRad(gaze.yaw));
    mat4.rotateX(eye, eye, toRad(-gaze.pitch));
    mat4.rotateX(eye, eye, Math.PI / 2); // 구의 극(+Y)이 정면(+Z)으로
    mat4.scale(eye, eye, eyeScale);
    drawPart(meshes.sphere, eye, MATERIALS.eye);

    // 위를 보면 눈꺼풀도 조금 따라 올라감
    const w = flameHead ? avatar.expressionWeights : [0, 0, 0];
    const expressionLid = w.reduce((sum, weight, k) => sum + weight * (EXPRESSION_LID[k] - LID_ANGLE.open), 0);
    const openAngle = LID_ANGLE.open + expressionLid - gaze.pitch * 0.6;
    const lidAngle = openAngle + (LID_ANGLE.closed - openAngle) * blinkAmount;
    const lid = mat4.clone(socket);
    mat4.rotateX(lid, lid, toRad(lidAngle));
    mat4.scale(lid, lid, [lidRadius, lidRadius, lidRadius]);
    drawPart(meshes.hemisphere, lid, lidMaterial);

    // 속눈썹 라인: 눈꺼풀 테두리를 따라 얇은 토러스
    const lash = mat4.clone(lid);
    mat4.rotateX(lash, lash, Math.PI / 2);
    mat4.scale(lash, lash, [1.0, 1.0, 1.4]);
    drawPart(meshes.lash, lash, MATERIALS.lash);
  });
}

function drawGlasses(head) {
  const g = rig.glasses;
  const glasses = child(head, [0, g.y, g.z]);
  const rimOuter = g.rimX + g.rimScale[0];
  const hingeHalf = (g.armX - rimOuter) / 2;
  const bridgeHalf = Math.max(0.01, g.rimX - g.rimScale[0]);
  [-1, 1].forEach((side) => {
    drawPart(meshes.rim, geometry(glasses, [side * g.rimX, 0, 0], [g.rimScale[0], g.rimScale[1], g.rimScale[0]]), MATERIALS.metal);
    drawPart(meshes.cube, geometry(glasses, [side * (rimOuter + hingeHalf), 0.02, 0], [hingeHalf, 0.008, 0.008]), MATERIALS.metal);
    drawPart(meshes.cube, geometry(glasses, [side * g.armX, 0.02, -g.armHalfLength], [0.008, 0.008, g.armHalfLength]), MATERIALS.metal);
  });
  drawPart(meshes.cube, geometry(glasses, [0, 0.02, 0], [bridgeHalf, 0.008, 0.008]), MATERIALS.metal);
}

// 니트 소매 끝이나 옷깃 같은 고리 (토러스를 눕혀서 사용)
function drawRibRing(frame, offset, width, depth, height, material) {
  const ring = child(frame, offset);
  mat4.rotateX(ring, ring, Math.PI / 2);
  mat4.scale(ring, ring, [width, depth, height]);
  drawPart(meshes.rim, ring, material);
}

function drawTorso(skeleton) {
  const collar = child(skeleton.body, [0, COLLAR_HEIGHT, 0]);
  drawPart(meshes.torso, collar, MATERIALS.knit);
  drawRibRing(collar, [0, -0.41, -0.02], 0.235, 0.205, 0.3, MATERIALS.knit);
  drawRibRing(collar, [0, -2.23, -0.05], 0.62, 0.33, 0.4, MATERIALS.knit);

  drawPart(meshes.hips, skeleton.pelvis, MATERIALS.denim);
}

function drawArm(arm) {
  const { shoulder, elbow, wrist, side } = arm;
  drawPart(meshes.smallSphere, geometry(shoulder, [0, 0, 0], [0.18, 0.18, 0.19]), MATERIALS.sleeve);
  drawPart(meshes.limb, geometry(shoulder, [0, 0, 0], [0.18, ARM.upper, 0.19]), MATERIALS.sleeve);
  drawPart(meshes.smallSphere, geometry(elbow, [0, 0, 0], [0.142, 0.142, 0.15]), MATERIALS.sleeve);
  drawPart(meshes.limb, geometry(elbow, [0, 0, 0], [0.145, ARM.fore, 0.15]), MATERIALS.sleeve);
  drawRibRing(wrist, [0, 0.04, 0], 0.112, 0.115, 0.35, MATERIALS.sleeve);

  // 손: 손목, 손바닥, 손가락(살짝 앞으로 굽힘), 엄지
  drawPart(meshes.smallSphere, geometry(wrist, [0, -0.02, 0], [0.075, 0.09, 0.095]), MATERIALS.skin);
  drawPart(meshes.smallSphere, geometry(wrist, [0, -0.19, 0], [0.06, 0.2, 0.135]), MATERIALS.skin);
  const fingers = child(wrist, [0, -0.33, 0.01]);
  mat4.rotateX(fingers, fingers, toRad(-12));
  mat4.scale(fingers, fingers, [0.05, 0.17, 0.125]);
  drawPart(meshes.smallSphere, geometry(fingers, [0, -0.5, 0], [1, 1, 1]), MATERIALS.skin);
  const thumb = child(wrist, [-side * 0.03, -0.14, 0.11]);
  mat4.rotateX(thumb, thumb, toRad(-20));
  mat4.scale(thumb, thumb, [0.048, 0.13, 0.05]);
  drawPart(meshes.smallSphere, thumb, MATERIALS.skin);
}

function drawLeg(leg) {
  const { hip, knee, ankle } = leg;
  drawPart(meshes.limb, geometry(hip, [0, 0.1, 0], [0.29, LEG.thigh + 0.1, 0.31]), MATERIALS.jeans);
  drawPart(meshes.smallSphere, geometry(knee, [0, 0, 0], [0.24, 0.24, 0.25]), MATERIALS.jeans);
  drawPart(meshes.limb, geometry(knee, [0, 0, 0], [0.24, LEG.shin + 0.05, 0.25]), MATERIALS.jeans);

  // 신발: 발목 frame의 자식
  drawPart(meshes.smallSphere, geometry(ankle, [0, -0.08, 0.16], [0.19, 0.17, 0.44]), MATERIALS.shoe);
  drawPart(meshes.cube, geometry(ankle, [0, -0.225, 0.16], [0.19, 0.025, 0.44]), MATERIALS.sole);
}

function drawAvatar(skeleton) {
  drawTorso(skeleton);
  skeleton.arms.forEach(drawArm);
  skeleton.legs.forEach(drawLeg);

  if (flameHead) drawFlameHead(skeleton);
  else drawPrimitiveHead(skeleton.neck, skeleton.head);

  drawEyes(skeleton.head);
  if (avatar.showGlasses) drawGlasses(skeleton.head);
}

// 클릭한 목적지 표시 (바닥에 눕힌 고리, 살짝 커졌다 작아짐)
function drawMoveMarker(now) {
  if (!avatar.moveTarget) return;
  const size = 0.18 + 0.03 * Math.sin(now * 6);
  const marker = child(mat4.create(), [avatar.moveTarget[0], FLOOR_Y + 0.01, avatar.moveTarget[1]]);
  mat4.rotateX(marker, marker, Math.PI / 2);
  mat4.scale(marker, marker, [size, size, 0.3]);
  drawPart(meshes.rim, marker, MATERIALS.marker);
}

// 평면 투영 그림자: 점광원 L에서 바닥 평면 P(y = h)로 투영하는 행렬
// M = (P·L) I - L Pᵀ
function makeShadowMatrix(light, h) {
  const L = [light[0], light[1], light[2], 1];
  const P = [0, 1, 0, -h];
  const dot = P[0] * L[0] + P[1] * L[1] + P[2] * L[2] + P[3] * L[3];
  const m = mat4.create();
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      m[col * 4 + row] = (row === col ? dot : 0) - L[row] * P[col];
    }
  }
  return m;
}

// 아바타를 바닥에 납작하게 한 번 더 그림. 삼각형이 겹치는 곳이 더 진해지지 않도록
// stencil로 픽셀마다 한 번만 그리게 함
function drawShadow(skeleton) {
  gl.uniformMatrix4fv(loc.uShadowMatrix, false, makeShadowMatrix(lights.positions[0], FLOOR_Y + 0.004));
  gl.uniform1i(loc.uShadowPass, 1);
  gl.enable(gl.BLEND);
  // 색만 섞고 알파는 1로 유지 (알파가 바뀌면 캔버스가 투명해져서 페이지 배경이 비침)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
  gl.enable(gl.STENCIL_TEST);
  gl.stencilFunc(gl.EQUAL, 0, 0xff);
  gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
  gl.depthMask(false);

  drawAvatar(skeleton);

  gl.depthMask(true);
  gl.disable(gl.STENCIL_TEST);
  gl.disable(gl.BLEND);
  gl.uniform1i(loc.uShadowPass, 0);
}

function drawStudio() {
  const world = mat4.create();
  drawPart(meshes.cube, geometry(world, [0, FLOOR_Y - 0.02, 0], [ROOM_SIZE, 0.02, ROOM_SIZE]), MATERIALS.floor);
  drawPart(meshes.cube, geometry(world, [0, 1.5, BACK_WALL_Z], [ROOM_SIZE, 3.5, 0.02]), MATERIALS.backdrop);
  drawPart(meshes.sphere, geometry(world, lights.positions[0], [0.06, 0.06, 0.06]), MATERIALS.lightBulb);
}

// ---------------- 카메라 ----------------
// height: 아바타 발바닥 기준 바라보는 높이 (아바타 단위)
// follow: true면 아바타가 도는 방향을 따라 카메라도 돈다

const CAMERA_PRESETS = [
  { name: '전신 정면', yaw: 0, pitch: 6, distance: 4.6, height: 3.5, follow: false },
  { name: '얼굴 클로즈업', yaw: 0, pitch: 2, distance: 1.15, height: 6.2, follow: true },
  { name: '측면', yaw: 90, pitch: 5, distance: 4.6, height: 3.5, follow: false },
  { name: '뒤에서 따라가기', yaw: 180, pitch: 12, distance: 4.2, height: 4.6, follow: true },
];

const camera = { yaw: 0, pitch: 6, distance: 4.6, target: [0, FLOOR_Y + 3.5 * AVATAR_SCALE, 0] };
const cameraGoal = { yawOffset: 0, pitch: 6, distance: 4.6, height: 3.5, follow: false };
let cameraPresetName = CAMERA_PRESETS[0].name;

function setCameraPreset(index) {
  const preset = CAMERA_PRESETS[index];
  Object.assign(cameraGoal, {
    yawOffset: preset.yaw, pitch: preset.pitch, distance: preset.distance,
    height: preset.height, follow: preset.follow,
  });
  cameraPresetName = preset.name;
}

function getCameraPosition() {
  const yaw = toRad(camera.yaw);
  const pitch = toRad(camera.pitch);
  const t = camera.target;
  // 뒤쪽 벽을 뚫고 나가지 않게 거리를 줄임
  let distance = camera.distance;
  const dirZ = Math.cos(yaw) * Math.cos(pitch);
  if (dirZ < 0) distance = Math.min(distance, (t[2] - BACK_WALL_Z - 0.3) / -dirZ);
  return [
    t[0] + distance * Math.sin(yaw) * Math.cos(pitch),
    t[1] + distance * Math.sin(pitch),
    t[2] + distance * dirZ,
  ];
}

function updateCamera(dt) {
  // 지수 감쇠로 부드럽게 따라감
  const k = 1 - Math.exp(-dt * 6);
  const goalYaw = cameraGoal.yawOffset + (cameraGoal.follow ? avatar.heading : 0);
  let diff = goalYaw - camera.yaw;
  diff = ((diff + 540) % 360) - 180; // 가까운 쪽으로 돌도록
  camera.yaw += diff * k;
  camera.pitch += (cameraGoal.pitch - camera.pitch) * k;
  camera.distance += (cameraGoal.distance - camera.distance) * k;

  const goalTarget = [avatar.x, FLOOR_Y + getTargetHeight() * AVATAR_SCALE, avatar.z];
  for (let i = 0; i < 3; i++) camera.target[i] += (goalTarget[i] - camera.target[i]) * k;
}

// 휠로 가까이 갈수록 바라보는 높이를 상반신 쪽으로 올림
// (전신 높이 그대로 확대하면 허리나 다리만 크게 보임)
const UPPER_BODY_HEIGHT = 5.5; // 가슴과 얼굴 사이
const ZOOM_BLEND = { far: 4.0, near: 1.6 };

function getTargetHeight() {
  const base = cameraGoal.height;
  if (base >= UPPER_BODY_HEIGHT) return base; // 얼굴 클로즈업은 원래 높이 유지
  let t = (ZOOM_BLEND.far - camera.distance) / (ZOOM_BLEND.far - ZOOM_BLEND.near);
  t = Math.max(0, Math.min(1, t));
  t = t * t * (3 - 2 * t);
  return base + (UPPER_BODY_HEIGHT - base) * t;
}

let dragging = false;
let lastMouse = [0, 0];

let mouseDownAt = [0, 0];

canvas.addEventListener('mousedown', (event) => {
  dragging = true;
  lastMouse = [event.clientX, event.clientY];
  mouseDownAt = [event.clientX, event.clientY];
});
window.addEventListener('mouseup', (event) => {
  dragging = false;
  // 거의 안 움직이고 뗐으면 드래그가 아니라 클릭 -> 그 위치로 걸어감
  const moved = Math.hypot(event.clientX - mouseDownAt[0], event.clientY - mouseDownAt[1]);
  if (event.target === canvas && moved < 5) setMoveTargetFromMouse(event);
});
window.addEventListener('mousemove', (event) => {
  if (!dragging) return;
  const dx = event.clientX - lastMouse[0];
  const dy = event.clientY - lastMouse[1];
  lastMouse = [event.clientX, event.clientY];
  cameraGoal.yawOffset -= dx * 0.4;
  cameraGoal.pitch = Math.max(-20, Math.min(60, cameraGoal.pitch + dy * 0.3));
  cameraPresetName = '자유 시점';
});
canvas.addEventListener('wheel', (event) => {
  event.preventDefault();
  cameraGoal.distance = Math.max(0.6, Math.min(8, cameraGoal.distance + event.deltaY * 0.003));
}, { passive: false });

// ---------------- 시선 추적 (자유 기능) ----------------
// 마우스 좌표 -> NDC -> inverse(P*V)로 광선을 만들고 얼굴 앞 평면과 교차시킨 뒤
// 머리 frame의 역행렬로 머리 기준 좌표로 바꿔서 눈마다 yaw/pitch를 구함

const GAZE_MODES = ['마우스 추적', '카메라 응시', '정면'];
const GAZE_LIMITS = { yaw: 35, pitch: 25 };
// 평면이 얼굴에 너무 가까우면 사시처럼 모이고, 너무 멀면 눈 움직임이 작아서 중간으로
const GAZE_PLANE_RATIO = 0.5;
let gazeModeIndex = 0;

const mouse = { inside: false, ndc: [0, 0] };

canvas.addEventListener('mousemove', (event) => {
  const rect = canvas.getBoundingClientRect();
  mouse.ndc = [
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    1 - ((event.clientY - rect.top) / rect.height) * 2,
  ];
  mouse.inside = true;
});
canvas.addEventListener('mouseleave', () => { mouse.inside = false; });

function unproject(inverseViewProjection, x, y, z) {
  const p = vec4.transformMat4(vec4.create(), [x, y, z, 1], inverseViewProjection);
  return vec3.fromValues(p[0] / p[3], p[1] / p[3], p[2] / p[3]);
}

function getGazeTargetWorld(head, viewMatrix, projectionMatrix, cameraPosition) {
  const mode = GAZE_MODES[gazeModeIndex];
  if (mode === '카메라 응시') return vec3.clone(cameraPosition);
  if (mode !== '마우스 추적' || !mouse.inside) return null;

  const viewProjection = mat4.multiply(mat4.create(), projectionMatrix, viewMatrix);
  const inverseViewProjection = mat4.invert(mat4.create(), viewProjection);
  if (!inverseViewProjection) return null;
  const near = unproject(inverseViewProjection, mouse.ndc[0], mouse.ndc[1], -1);
  const far = unproject(inverseViewProjection, mouse.ndc[0], mouse.ndc[1], 1);
  const direction = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), far, near));

  // 평면: 두 눈 중간과 카메라 사이 지점을 지나고 카메라 쪽을 향함
  const eyeMidLocal = vec3.lerp(vec3.create(), rig.eyes[0], rig.eyes[1], 0.5);
  const eyeMid = vec3.transformMat4(vec3.create(), eyeMidLocal, head);
  const anchor = vec3.lerp(vec3.create(), eyeMid, cameraPosition, GAZE_PLANE_RATIO);
  const normal = vec3.normalize(vec3.create(), vec3.subtract(vec3.create(), cameraPosition, eyeMid));
  const denominator = vec3.dot(direction, normal);
  if (Math.abs(denominator) < 1e-4) return null;
  const t = vec3.dot(vec3.subtract(vec3.create(), anchor, near), normal) / denominator;
  if (t < 0) return null;

  return vec3.scaleAndAdd(vec3.create(), near, direction, t);
}

// 클릭 이동: 시선 추적과 같은 방법으로 광선을 만들고 바닥 평면(y = FLOOR_Y)과 교차
let lastInverseViewProjection = null;

function setMoveTargetFromMouse(event) {
  if (!lastInverseViewProjection) return;
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  const y = 1 - ((event.clientY - rect.top) / rect.height) * 2;
  const near = unproject(lastInverseViewProjection, x, y, -1);
  const far = unproject(lastInverseViewProjection, x, y, 1);
  const dirY = far[1] - near[1];
  if (dirY >= 0) return; // 바닥을 향하지 않는 광선
  const t = (FLOOR_Y - near[1]) / dirY;
  const hitX = near[0] + (far[0] - near[0]) * t;
  const hitZ = near[2] + (far[2] - near[2]) * t;
  avatar.moveTarget = [
    Math.max(AREA.minX, Math.min(AREA.maxX, hitX)),
    Math.max(AREA.minZ, Math.min(AREA.maxZ, hitZ)),
  ];
}

// 눈만 돌리기에 각도가 크면 고개도 같이 돌아가게 함 (사람은 보통 눈+고개를 같이 씀)
// 몸통 frame 기준으로 목표 방향을 구해서 그 일부만큼 고개를 돌림
function updateAutoHead(dt, targetWorld, body) {
  let goalYaw = 0;
  let goalPitch = 0;
  if (targetWorld) {
    const local = vec3.transformMat4(vec3.create(), targetWorld, mat4.invert(mat4.create(), body));
    const eyeY = (rig.eyes[0][1] + rig.eyes[1][1]) / 2;
    const dx = local[0];
    const dy = local[1] - (NECK_LENGTH + rig.pivotY + eyeY * HEAD_SCALE);
    const dz = local[2];
    if (dz > 0.3) {
      goalYaw = clamp(Math.atan2(dx, dz) * 180 / Math.PI * 0.7, 55);
      goalPitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI * 0.5, 20);
    }
  }
  const k = 1 - Math.exp(-dt * 3); // 고개는 눈보다 천천히
  avatar.autoHead.yaw += (goalYaw - avatar.autoHead.yaw) * k;
  avatar.autoHead.pitch += (goalPitch - avatar.autoHead.pitch) * k;
}

function updateGaze(dt, skeleton, viewMatrix, projectionMatrix, cameraPosition) {
  const head = skeleton.head;
  const targetWorld = getGazeTargetWorld(head, viewMatrix, projectionMatrix, cameraPosition);
  updateAutoHead(dt, targetWorld, skeleton.body);

  let targetLocal = null;
  if (targetWorld) {
    const inverseHead = mat4.invert(mat4.create(), head);
    targetLocal = vec3.transformMat4(vec3.create(), targetWorld, inverseHead);
  }

  const k = 1 - Math.exp(-dt * 14);
  [0, 1].forEach((i) => {
    let goalYaw = 0;
    let goalPitch = 0;

    if (targetLocal) {
      // 눈 frame이 rotateY(yaw) -> rotateX(-pitch) 순서라서 atan2로 바로 구할 수 있음
      const eyeCenter = rig.eyes[i];
      const dx = targetLocal[0] - eyeCenter[0];
      const dy = targetLocal[1] - eyeCenter[1];
      const dz = targetLocal[2] - eyeCenter[2];
      if (dz > 0.05) { // 머리 뒤쪽이면 그냥 정면
        goalYaw = clamp(Math.atan2(dx, dz) * 180 / Math.PI, GAZE_LIMITS.yaw);
        goalPitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI, GAZE_LIMITS.pitch);
      }
    }

    avatar.gaze[i].yaw += (goalYaw - avatar.gaze[i].yaw) * k;
    avatar.gaze[i].pitch += (goalPitch - avatar.gaze[i].pitch) * k;
  });
}

// ---------------- 키보드 ----------------

const keysDown = new Set();

function resetAvatar() {
  Object.assign(avatar, {
    x: 0, z: 0, heading: 0, headYaw: 0, headPitch: 0, headRoll: 0,
    waving: false, moveTarget: null, expressionIndex: 0,
  });
  lights.angle = 35;
  lights.orbiting = false;
  lights.presetIndex = 0;
  setCameraPreset(0);
}

// 패널에서 누른 키를 강조 (시연 영상에서 어떤 키를 눌렀는지 보이게)
function highlightKey(key, on) {
  document.querySelectorAll(`kbd[data-key="${key}"]`).forEach((el) => el.classList.toggle('on', on));
}

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (key.startsWith('arrow') || key === ' ') event.preventDefault();
  keysDown.add(key);
  highlightKey(key, true);

  if (['1', '2', '3', '4'].includes(key)) setCameraPreset(Number(key) - 1);
  if (key === 'g') avatar.showGlasses = !avatar.showGlasses;
  if (key === 't') gazeModeIndex = (gazeModeIndex + 1) % GAZE_MODES.length;
  if (key === 'b') startBlink();
  if (key === 'h') avatar.waving = !avatar.waving;
  if (key === 'x') avatar.expressionIndex = (avatar.expressionIndex + 1) % EXPRESSIONS.length;
  if (key === 'l') lights.orbiting = !lights.orbiting;
  if (key === 'k') lights.presetIndex = (lights.presetIndex + 1) % LIGHT_PRESETS.length;
  if (key === 'f') {
    filterModeIndex = (filterModeIndex + 1) % filterModes.length;
    setTextureFilter(gl, textures.floor, filterModes[filterModeIndex]);
  }
  if (key === 'r') resetAvatar();
});
window.addEventListener('keyup', (event) => {
  const key = event.key.toLowerCase();
  keysDown.delete(key);
  highlightKey(key, false);
});
window.addEventListener('blur', () => {
  keysDown.forEach((key) => highlightKey(key, false));
  keysDown.clear();
});

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

function updateAvatar(dt) {
  const step = HEAD_SPEED * dt;
  if (keysDown.has('arrowleft')) avatar.headYaw -= step;
  if (keysDown.has('arrowright')) avatar.headYaw += step;
  if (keysDown.has('arrowup')) avatar.headPitch += step;
  if (keysDown.has('arrowdown')) avatar.headPitch -= step;
  if (keysDown.has('q')) avatar.headRoll += step;
  if (keysDown.has('e')) avatar.headRoll -= step;
  avatar.headYaw = clamp(avatar.headYaw, HEAD_LIMITS.yaw);
  avatar.headPitch = clamp(avatar.headPitch, HEAD_LIMITS.pitch);
  avatar.headRoll = clamp(avatar.headRoll, HEAD_LIMITS.roll);

  // 이동: W/S 앞뒤, A/D 회전
  if (['w', 'a', 's', 'd'].some((key) => keysDown.has(key))) avatar.moveTarget = null;
  if (keysDown.has('a')) avatar.heading += TURN_SPEED * dt;
  if (keysDown.has('d')) avatar.heading -= TURN_SPEED * dt;
  let speed = 0;
  if (keysDown.has('w')) speed += WALK_SPEED;
  if (keysDown.has('s')) speed -= BACK_SPEED;

  // 클릭한 곳으로 이동: 먼저 그쪽으로 돌고, 어느 정도 향하면 걸어감
  if (avatar.moveTarget) {
    const dx = avatar.moveTarget[0] - avatar.x;
    const dz = avatar.moveTarget[1] - avatar.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.05) {
      avatar.moveTarget = null;
    } else {
      let diff = Math.atan2(dx, dz) * 180 / Math.PI - avatar.heading;
      diff = ((diff % 360) + 540) % 360 - 180;
      const turn = TURN_SPEED * 1.8 * dt;
      avatar.heading += Math.max(-turn, Math.min(turn, diff));
      if (Math.abs(diff) < 45) speed = WALK_SPEED * Math.min(1, distance / 0.3 + 0.3);
    }
  }

  const h = toRad(avatar.heading);
  avatar.x = Math.max(AREA.minX, Math.min(AREA.maxX, avatar.x + Math.sin(h) * speed * dt));
  avatar.z = Math.max(AREA.minZ, Math.min(AREA.maxZ, avatar.z + Math.cos(h) * speed * dt));

  // 멈추면 다리가 자연스럽게 모이도록 walkAmount를 서서히 0으로
  const moving = speed !== 0;
  avatar.walkAmount += ((moving ? 1 : 0) - avatar.walkAmount) * (1 - Math.exp(-dt * 6));
  if (moving) {
    avatar.walkPhase += dt * 2 * Math.PI * speed / STRIDE;
  } else {
    // 다리가 모이는 위상(0 또는 π)으로 천천히 맞춤
    const target = Math.round(avatar.walkPhase / Math.PI) * Math.PI;
    avatar.walkPhase += (target - avatar.walkPhase) * (1 - Math.exp(-dt * 4));
  }

  avatar.waveAmount += ((avatar.waving ? 1 : 0) - avatar.waveAmount) * (1 - Math.exp(-dt * 5));

  avatar.expressionWeights = avatar.expressionWeights.map((weight, i) => {
    const goal = avatar.expressionIndex === i + 1 ? 1 : 0;
    return weight + (goal - weight) * (1 - Math.exp(-dt * 6));
  });

  const jawGoal = keysDown.has('m') ? JAW_OPEN_MAX : 0;
  avatar.jawOpen += (jawGoal - avatar.jawOpen) * (1 - Math.exp(-dt * 12));
}

// ---------------- 상태 표시 ----------------

if (location.protocol === 'file:') document.getElementById('warning').style.display = 'block';

// 처음 안내 문구는 키보드, 클릭, 휠 중 하나를 쓰거나 15초가 지나면 사라짐
const hint = document.getElementById('hint');
function hideHint() { hint.classList.add('hide'); }
['keydown', 'mousedown', 'wheel'].forEach((type) => window.addEventListener(type, hideHint, { once: true }));
setTimeout(hideHint, 15000);
const loadingLabel = document.getElementById('loading');

const statusCells = {};
['camera', 'gaze', 'expression', 'head', 'light', 'floor', 'model', 'fps'].forEach((name) => {
  statusCells[name] = document.getElementById(`st-${name}`);
});
const fpsCounter = { frames: 0, elapsed: 0, value: 0, lastUpdate: 0 };

// DOM을 매 프레임 바꾸면 무거워서 0.25초마다 갱신
function updateStatus(now, dt) {
  fpsCounter.frames++;
  fpsCounter.elapsed += dt;
  if (now - fpsCounter.lastUpdate < 0.25) return;
  fpsCounter.lastUpdate = now;
  if (fpsCounter.elapsed > 0) fpsCounter.value = fpsCounter.frames / fpsCounter.elapsed;
  fpsCounter.frames = 0;
  fpsCounter.elapsed = 0;

  const expression = flameHead ? EXPRESSIONS[avatar.expressionIndex] : `${EXPRESSIONS[avatar.expressionIndex]} (FLAME 머리에서만)`;
  const values = {
    camera: cameraPresetName,
    gaze: GAZE_MODES[gazeModeIndex],
    expression,
    head: `좌우 ${avatar.headYaw.toFixed(0)}°, 상하 ${avatar.headPitch.toFixed(0)}°, 기울기 ${avatar.headRoll.toFixed(0)}°`,
    light: `${LIGHT_PRESETS[lights.presetIndex].name}${lights.orbiting ? ', 회전 중' : ''}`,
    floor: `${floorTextureStatus} / ${filterModes[filterModeIndex].name}`,
    model: flameStatus,
    fps: fpsCounter.value.toFixed(0),
  };
  if (flameStatus !== '로딩 중') loadingLabel.classList.add('hide');
  Object.entries(values).forEach(([name, text]) => {
    if (statusCells[name] && statusCells[name].textContent !== text) statusCells[name].textContent = text;
  });
}

// ---------------- 렌더 루프 ----------------

gl.enable(gl.DEPTH_TEST);

let lastTime = 0;

// 캔버스 표시 크기에 맞춰 실제 픽셀 수를 바꿈 (창 크기, 고해상도 화면 대응)
// 투영 행렬은 canvas.width / canvas.height로 비율을 계산하므로 찌그러지지 않음
function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function render(nowMs) {
  resizeCanvas();
  const now = nowMs * 0.001;
  const dt = Math.min(now - lastTime, 0.05);
  lastTime = now;

  updateAvatar(dt);
  updateBlink(now, dt);
  updateCamera(dt);
  updateLights(dt, camera.target);

  const cameraPosition = getCameraPosition();
  const viewMatrix = mat4.lookAt(mat4.create(), cameraPosition, camera.target, [0, 1, 0]);
  const projectionMatrix = mat4.perspective(mat4.create(), toRad(40), canvas.width / canvas.height, 0.05, 50);

  // frame을 먼저 계산해 두고 시선 계산과 그리기에 같이 씀
  const skeleton = buildSkeleton(now);
  updateGaze(dt, skeleton, viewMatrix, projectionMatrix, cameraPosition);
  lastInverseViewProjection = mat4.invert(mat4.create(), mat4.multiply(mat4.create(), projectionMatrix, viewMatrix));

  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.clearColor(0.08, 0.09, 0.11, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);

  gl.uniformMatrix4fv(loc.uViewMatrix, false, viewMatrix);
  gl.uniformMatrix4fv(loc.uProjectionMatrix, false, projectionMatrix);
  gl.uniform3fv(loc.uCameraPosition, cameraPosition);
  gl.uniform3fv(loc.uLightPositions, lights.positions.flat());
  gl.uniform3fv(loc.uLightColors, lights.colors.flat());
  gl.uniform3fv(loc.uAmbientColor, lights.ambient);

  drawStudio();
  drawShadow(skeleton);
  drawMoveMarker(now);
  drawAvatar(skeleton);

  updateStatus(now, dt);

  requestAnimationFrame(render);
}

requestAnimationFrame(render);
