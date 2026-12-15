'use strict';

// Phong 셰이더. HW2 task2 조명 코드를 광원 2개 + 재질별 계수로 확장함

const PHONG_VERTEX_SHADER = `#version 300 es

layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aTexCoord;
layout(location = 3) in vec3 aBoneWeights; // FLAME 머리/머리카락만: 목 아래, 머리, 턱
layout(location = 4) in vec3 aRegion;      // FLAME 머리만: 머리카락, 입술, 눈썹 (0~1)
// 표정 3개(미소, 놀람, 졸림)의 정점 이동량과 법선 변화량
layout(location = 5) in vec3 aExpOffset0;
layout(location = 6) in vec3 aExpOffset1;
layout(location = 7) in vec3 aExpOffset2;
layout(location = 8) in vec3 aExpNormal0;
layout(location = 9) in vec3 aExpNormal1;
layout(location = 10) in vec3 aExpNormal2;

uniform mat4 uModelMatrix;
uniform mat4 uViewMatrix;
uniform mat4 uProjectionMatrix;
// 타원체처럼 비균등 scale이 들어가면 mat3(model)로는 법선이 틀어져서 역전치 행렬 사용
uniform mat3 uNormalMatrix;

// 스키닝: 뼈 3개의 행렬을 가중치로 섞음 (회전+이동+균등 scale이라 법선은 mat3로 충분)
uniform bool uSkinning;
uniform mat4 uBones[3];
uniform vec3 uExpression; // 표정별 가중치

// 그림자 패스: 월드 좌표를 광원 기준으로 바닥 평면에 투영
uniform bool uShadowPass;
uniform mat4 uShadowMatrix;

out vec3 vWorldPosition;
out vec3 vNormal;
out vec2 vTexCoord;
out vec3 vRegion;

void main() {
  vRegion = aRegion;
  mat4 model = uModelMatrix;
  vec3 position = aPosition;
  vec3 normal;
  if (uSkinning) {
    // 표정을 먼저 적용하고(모프 타깃) 그 다음 뼈 변환
    position += uExpression.x * aExpOffset0 + uExpression.y * aExpOffset1 + uExpression.z * aExpOffset2;
    vec3 n = aNormal + uExpression.x * aExpNormal0 + uExpression.y * aExpNormal1 + uExpression.z * aExpNormal2;
    model = aBoneWeights.x * uBones[0] + aBoneWeights.y * uBones[1] + aBoneWeights.z * uBones[2];
    normal = mat3(model) * n;
  } else {
    normal = uNormalMatrix * aNormal;
  }

  vec4 worldPosition = model * vec4(position, 1.0);
  if (uShadowPass) {
    worldPosition = uShadowMatrix * worldPosition;
  }
  vWorldPosition = worldPosition.xyz;
  vNormal = normal;
  vTexCoord = aTexCoord;
  gl_Position = uProjectionMatrix * uViewMatrix * worldPosition;
}
`;

const PHONG_FRAGMENT_SHADER = `#version 300 es
precision highp float;

const int LIGHT_COUNT = 2;

in vec3 vWorldPosition;
in vec3 vNormal;
in vec2 vTexCoord;
in vec3 vRegion;

uniform vec3 uCameraPosition;
uniform vec3 uLightPositions[LIGHT_COUNT];
uniform vec3 uLightColors[LIGHT_COUNT];
uniform vec3 uAmbientColor;

uniform vec3 uBaseColor;
uniform float uKa;
uniform float uKd;
uniform float uKs;
uniform float uShininess;

uniform bool uUseTexture;
uniform sampler2D uTexture;
uniform vec2 uUVScale;
uniform bool uEmissive;
uniform bool uDarkBackFace; // 입을 벌렸을 때 보이는 머리 안쪽 면은 입속 색으로

uniform bool uUseRegions;
uniform vec3 uLipTint;
uniform vec3 uHairColor;

uniform bool uShadowPass;

out vec4 outColor;

void main() {
  if (uShadowPass) {
    outColor = vec4(0.0, 0.0, 0.0, 0.38);
    return;
  }

  vec3 baseColor = uBaseColor;
  if (uUseTexture) {
    baseColor *= texture(uTexture, vTexCoord * uUVScale).rgb;
  }

  float ks = uKs;
  float shininess = uShininess;
  if (uUseRegions) {
    baseColor = mix(baseColor, baseColor * uLipTint, vRegion.y);
    baseColor = mix(baseColor, uHairColor, max(vRegion.x, vRegion.z));
    ks = mix(ks, 0.3, vRegion.y);
    shininess = mix(shininess, 28.0, vRegion.y);
  }

  if (uEmissive) {
    outColor = vec4(baseColor, 1.0);
    return;
  }

  if (uDarkBackFace && !gl_FrontFacing) {
    outColor = vec4(0.12, 0.03, 0.03, 1.0);
    return;
  }

  vec3 normal = normalize(vNormal);
  vec3 viewDirection = normalize(uCameraPosition - vWorldPosition);

  vec3 color = uKa * uAmbientColor * baseColor;

  for (int i = 0; i < LIGHT_COUNT; i++) {
    vec3 lightDirection = normalize(uLightPositions[i] - vWorldPosition);
    float diffuse = max(dot(normal, lightDirection), 0.0);

    vec3 reflectDirection = reflect(-lightDirection, normal);
    float specular = 0.0;
    if (diffuse > 0.0) {
      specular = pow(max(dot(reflectDirection, viewDirection), 0.0), shininess);
    }

    color += uLightColors[i] * (uKd * diffuse * baseColor + ks * specular);
  }

  outColor = vec4(color, 1.0);
}
`;
