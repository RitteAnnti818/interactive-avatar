'use strict';

// 도형 메시 생성. 전부 { positions, normals, texCoords, indices } 형태로 반환

// HW2 구 코드 기반. 단위 구라서 위치 = 법선
// thetaMax를 π/2로 주면 위쪽 반구만 만든다 (눈꺼풀)
function createSphere(latitudeBands, longitudeBands, thetaMax = Math.PI) {
  const positions = [];
  const normals = [];
  const texCoords = [];
  const indices = [];

  for (let latitude = 0; latitude <= latitudeBands; latitude++) {
    const theta = latitude * thetaMax / latitudeBands;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let longitude = 0; longitude <= longitudeBands; longitude++) {
      const phi = longitude * 2 * Math.PI / longitudeBands;
      const x = sinTheta * Math.cos(phi);
      const y = cosTheta;
      const z = sinTheta * Math.sin(phi);

      positions.push(x, y, z);
      normals.push(x, y, z);
      texCoords.push(longitude / longitudeBands, 1 - latitude / latitudeBands);
    }
  }

  for (let latitude = 0; latitude < latitudeBands; latitude++) {
    for (let longitude = 0; longitude < longitudeBands; longitude++) {
      const first = latitude * (longitudeBands + 1) + longitude;
      const second = first + longitudeBands + 1;
      indices.push(first, second, first + 1);
      indices.push(second, second + 1, first + 1);
    }
  }

  return packMesh(positions, normals, texCoords, indices);
}

// HW1 큐브(-1~1)에 면 법선과 UV를 추가
function createCube() {
  const faces = [
    [[0, 0, 1],  [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]],
    [[1, 0, 0],  [[1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]]],
    [[0, 0, -1], [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]]],
    [[-1, 0, 0], [[-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]]],
    [[0, 1, 0],  [[-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]]],
    [[0, -1, 0], [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]]],
  ];
  const faceUV = [0, 0, 1, 0, 1, 1, 0, 1];

  const positions = [];
  const normals = [];
  const texCoords = [];
  const indices = [];

  faces.forEach(([normal, corners], faceIndex) => {
    corners.forEach((corner) => {
      positions.push(...corner);
      normals.push(...normal);
    });
    texCoords.push(...faceUV);
    const base = faceIndex * 4;
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });

  return packMesh(positions, normals, texCoords, indices);
}

// 반지름 1, 높이 0~1 원기둥 (바닥이 원점)
function createCylinder(segments) {
  const positions = [];
  const normals = [];
  const texCoords = [];
  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const angle = (i / segments) * 2 * Math.PI;
    const x = Math.cos(angle);
    const z = Math.sin(angle);
    positions.push(x, 0, z, x, 1, z);
    normals.push(x, 0, z, x, 0, z);
    texCoords.push(i / segments, 0, i / segments, 1);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }

  [[1, 1], [0, -1]].forEach(([y, ny]) => {
    const center = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, ny, 0);
    texCoords.push(0.5, 0.5);
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * 2 * Math.PI;
      positions.push(Math.cos(angle), y, Math.sin(angle));
      normals.push(0, ny, 0);
      texCoords.push(0.5 + 0.5 * Math.cos(angle), 0.5 + 0.5 * Math.sin(angle));
    }
    for (let i = 0; i < segments; i++) {
      indices.push(center, center + 1 + i, center + 2 + i);
    }
  });

  return packMesh(positions, normals, texCoords, indices);
}

// XY 평면 토러스 (안경테, 옷깃, 속눈썹)
function createTorus(majorRadius, minorRadius, majorSegments, minorSegments) {
  const positions = [];
  const normals = [];
  const texCoords = [];
  const indices = [];

  for (let i = 0; i <= majorSegments; i++) {
    const u = (i / majorSegments) * 2 * Math.PI;
    for (let j = 0; j <= minorSegments; j++) {
      const v = (j / minorSegments) * 2 * Math.PI;
      const ring = majorRadius + minorRadius * Math.cos(v);
      positions.push(ring * Math.cos(u), ring * Math.sin(u), minorRadius * Math.sin(v));
      normals.push(Math.cos(v) * Math.cos(u), Math.cos(v) * Math.sin(u), Math.sin(v));
      texCoords.push(i / majorSegments, j / minorSegments);
    }
  }

  for (let i = 0; i < majorSegments; i++) {
    for (let j = 0; j < minorSegments; j++) {
      const first = i * (minorSegments + 1) + j;
      const second = first + minorSegments + 1;
      indices.push(first, second, first + 1, second, second + 1, first + 1);
    }
  }

  return packMesh(positions, normals, texCoords, indices);
}

// 단면을 위에서 아래로 쌓아서 옆면을 잇는 메시 (몸통, 바지, 팔다리)
// 단면은 초타원 |x/w|^n + |z/d|^n = 1 (n=2면 타원, 커질수록 각짐)
// profile: [{ y, w, d, z, n }] 위 -> 아래 순서
// caps: { top, bottom } 뚜껑 중심 높이. 없으면 열린 채로 둔다
function createLoft(profile, segments, caps = {}) {
  const positions = [];
  const texCoords = [];
  const indices = [];
  const ringSize = segments + 1;
  const superPow = (value, n) => Math.sign(value) * Math.pow(Math.abs(value), 2 / n);

  profile.forEach((ring, r) => {
    const n = ring.n ?? 2;
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * 2 * Math.PI;
      positions.push(
        ring.w * superPow(Math.cos(theta), n),
        ring.y,
        (ring.z ?? 0) + ring.d * superPow(Math.sin(theta), n),
      );
      texCoords.push(i / segments, 1 - r / (profile.length - 1));
    }
  });

  for (let r = 0; r < profile.length - 1; r++) {
    for (let i = 0; i < segments; i++) {
      const a = r * ringSize + i;
      const b = a + ringSize;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }

  if (caps.top != null) {
    const center = positions.length / 3;
    positions.push(0, caps.top, profile[0].z ?? 0);
    texCoords.push(0.5, 1);
    for (let i = 0; i < segments; i++) indices.push(center, i + 1, i);
  }
  if (caps.bottom != null) {
    const last = profile.length - 1;
    const base = last * ringSize;
    const center = positions.length / 3;
    positions.push(0, caps.bottom, profile[last].z ?? 0);
    texCoords.push(0.5, 0);
    for (let i = 0; i < segments; i++) indices.push(center, base + i, base + i + 1);
  }

  const normals = computeNormals(positions, indices);
  // θ=0과 2π 정점이 겹치는 이음매는 법선을 평균해서 줄이 안 보이게
  for (let r = 0; r < profile.length; r++) {
    const first = r * ringSize * 3;
    const last = (r * ringSize + segments) * 3;
    for (let k = 0; k < 3; k++) {
      const average = (normals[first + k] + normals[last + k]) / 2;
      normals[first + k] = average;
      normals[last + k] = average;
    }
  }

  return packMesh(positions, normals, texCoords, indices);
}

// 면 법선(외적)을 정점마다 더한 뒤 정규화 -> 면적 가중 평균
function computeNormals(positions, indices) {
  const normals = new Array(positions.length).fill(0);
  for (let t = 0; t < indices.length; t += 3) {
    const [ia, ib, ic] = [indices[t] * 3, indices[t + 1] * 3, indices[t + 2] * 3];
    const e1 = [0, 1, 2].map((k) => positions[ib + k] - positions[ia + k]);
    const e2 = [0, 1, 2].map((k) => positions[ic + k] - positions[ia + k]);
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    [ia, ib, ic].forEach((base) => {
      for (let k = 0; k < 3; k++) normals[base + k] += n[k];
    });
  }
  for (let v = 0; v < normals.length; v += 3) {
    const length = Math.hypot(normals[v], normals[v + 1], normals[v + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[v + k] /= length;
  }
  return normals;
}

function packMesh(positions, normals, texCoords, indices) {
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    texCoords: new Float32Array(texCoords),
    indices: new Uint16Array(indices),
  };
}
