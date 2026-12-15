'use strict';

// 텍스처 필터 모드 (F 키로 바닥에 적용해서 비교)
// 바닥은 비스듬히 보이기 때문에 멀리 갈수록 축소가 심해서 차이가 잘 보인다
function getFilterModes(gl) {
  const anisotropyExt = gl.getExtension('EXT_texture_filter_anisotropic');
  const modes = [
    { name: 'Trilinear (LINEAR_MIPMAP_LINEAR)', min: gl.LINEAR_MIPMAP_LINEAR, mag: gl.LINEAR, anisotropy: 1 },
    { name: 'Bilinear (LINEAR, 밉맵 없음)', min: gl.LINEAR, mag: gl.LINEAR, anisotropy: 1 },
    { name: 'Nearest (NEAREST)', min: gl.NEAREST, mag: gl.NEAREST, anisotropy: 1 },
  ];
  if (anisotropyExt) {
    const maxAnisotropy = Math.min(16, gl.getParameter(anisotropyExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT));
    modes.splice(1, 0, {
      name: `Anisotropic x${maxAnisotropy} + Trilinear`,
      min: gl.LINEAR_MIPMAP_LINEAR, mag: gl.LINEAR, anisotropy: maxAnisotropy,
    });
  }
  modes.forEach((mode) => { mode.ext = anisotropyExt; });
  return modes;
}

function setTextureFilter(gl, texture, mode) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mode.min);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mode.mag);
  // 이전 모드의 anisotropy 값이 남아있지 않게 매번 설정
  if (mode.ext) {
    gl.texParameterf(gl.TEXTURE_2D, mode.ext.TEXTURE_MAX_ANISOTROPY_EXT, mode.anisotropy);
  }
}

// HW2는 CLAMP_TO_EDGE + LINEAR만 썼는데 여기선 REPEAT + 밉맵까지
function uploadTexture(gl, texture, source, { wrap = gl.REPEAT, mipmap = true } = {}) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  if (mipmap) {
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  } else {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}

// 이미지 로딩은 비동기라 처음엔 캔버스 텍스처를 쓰다가 로드되면 내용만 교체
// (file://로 열어서 실패해도 임시 텍스처는 남음)
function loadImageInto(gl, texture, path, options, onStatus) {
  const image = new Image();
  image.onload = () => {
    uploadTexture(gl, texture, image, options);
    if (onStatus) onStatus('loaded');
  };
  image.onerror = () => {
    console.warn(`텍스처 로딩 실패: ${path}`);
    if (onStatus) onStatus('failed');
  };
  image.src = path;
  return texture;
}

function createCanvasTexture(gl, size, draw, options) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  draw(canvas.getContext('2d'), size);
  const texture = gl.createTexture();
  uploadTexture(gl, texture, canvas, options);
  return texture;
}

// 간단한 해시 노이즈 (실행할 때마다 같은 결과)
function hashNoise(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function smoothNoise(x, y) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hashNoise(x0, y0);
  const b = hashNoise(x0 + 1, y0);
  const c = hashNoise(x0, y0 + 1);
  const d = hashNoise(x0 + 1, y0 + 1);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
}

function fillPixels(ctx, size, shade) {
  const image = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = shade(x / size, y / size, x, y);
      const i = (y * size + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

function createSkinTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    fillPixels(ctx, size, (u, v, x, y) => {
      const k = 0.95 + smoothNoise(u * 6, v * 6) * 0.04 - hashNoise(x, y) * 0.02;
      return [244 * k, 198 * k, 170 * k];
    });
  });
}

// 눈알: 구의 +Y 극(v=1)이 정면을 보도록 돌려서 쓰기 때문에
// 캔버스 위쪽부터 동공 -> 홍채 -> 흰자 순서로 그림
function createEyeTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    fillPixels(ctx, size, (u, t) => {
      if (t < 0.065) return [14, 10, 8];
      if (t < 0.165) {
        const fiber = 0.75 + 0.25 * smoothNoise(u * 90, t * 30);
        const inner = t < 0.1 ? 1.25 : 1.0;          // 동공 주변이 조금 밝음
        const ring = t > 0.145 ? 0.5 : 1.0;          // 홍채 테두리
        const k = fiber * inner * ring;
        return [110 * k, 70 * k, 42 * k];
      }
      const shade = t < 0.3 ? 0.96 : 1.0;
      return [244 * shade, 240 * shade, 236 * shade];
    });
  });
}

// 바닥 이미지 로드 전/실패 시 쓰는 체커
function createFloorTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    const cells = 8;
    const cell = size / cells;
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#d9d4cc' : '#8f877c';
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  });
}

function createBackdropTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    fillPixels(ctx, size, (u, v) => {
      const vertical = 0.55 + 0.45 * (1 - v);
      const dx = u - 0.5;
      const dy = v - 0.45;
      const vignette = 1 - 0.6 * Math.min(1, (dx * dx + dy * dy) * 2.2);
      const k = vertical * vignette;
      return [95 * k, 112 * k, 130 * k];
    });
  }, { wrap: gl.CLAMP_TO_EDGE });
}

// 니트: 세로 골 + 가로 코 무늬 (크림색)
function createKnitTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    fillPixels(ctx, size, (u, v, x, y) => {
      const rib = 0.9 + 0.1 * Math.abs(Math.sin(u * Math.PI * 32));
      const stitch = 0.96 + 0.04 * Math.sin(v * Math.PI * 128 + Math.sin(u * Math.PI * 64) * 1.5);
      const k = rib * stitch * (0.97 + 0.03 * hashNoise(x, y));
      return [226 * k, 212 * k, 188 * k];
    });
  });
}

// 데님: 대각선 능직 무늬
function createDenimTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    fillPixels(ctx, size, (u, v, x, y) => {
      const twill = 0.88 + 0.12 * Math.sin((x + y) * Math.PI / 2);
      const fade = 0.92 + 0.1 * smoothNoise(u * 5, v * 20);
      const k = twill * fade * (0.95 + 0.05 * hashNoise(x, y));
      return [62 * k, 88 * k, 128 * k];
    });
  });
}

// 머리카락 결: u 방향으로 가는 줄 (색은 재질 색을 곱해서 정함)
function createHairTexture(gl) {
  return createCanvasTexture(gl, 256, (ctx, size) => {
    fillPixels(ctx, size, (u, v, x) => {
      const strands = 0.7 + 0.2 * smoothNoise(u * 96, v * 2) + 0.1 * hashNoise(x, 0);
      return [255 * strands, 255 * strands, 255 * strands];
    });
  });
}
