# Interactive Avatar

WebGL2로 구현한 인터랙티브 전신 아바타 (Computer Graphics 2026 Term Project)

**[브라우저에서 바로 실행하기](https://ritteannti818.github.io/interactive-avatar/)**  
WebGL2를 지원하는 PC 브라우저(Chrome, Edge 등)에서 키보드와 마우스로 조작합니다.

## 실행 방법
모델(JSON)과 텍스처 이미지 로딩 때문에 로컬 서버에서 실행해야 합니다.
- VS Code: `index.html` 우클릭 → **Open with Live Server**
- 또는 이 폴더에서 `python -m http.server 8000` 실행 후 http://localhost:8000 접속

로컬 서버 없이 `index.html`을 직접 열면 파일 로딩이 막혀 **기본 도형 머리**와 **체커 무늬 바닥**(대체용)이 보입니다.

## 조작 키
| 키 | 기능 |
|---|---|
| W / S | 앞으로 / 뒤로 걷기 (걷기 애니메이션) |
| A / D | 왼쪽 / 오른쪽으로 돌기 |
| 바닥 클릭 | 클릭한 위치로 돌아서 걸어감 |
| H | 손 흔들기 on/off |
| ← → | 고개 좌우 회전 |
| ↑ ↓ | 고개 끄덕이기 |
| Q / E | 고개 갸웃하기 |
| M (누르고 있기) | 입 벌리기 (턱 관절 회전) |
| X | 표정 전환: 기본 → 미소 → 놀람 → 졸림 |
| B | 눈 깜빡이기 (2~6초마다 자동으로도 깜빡임) |
| 1 / 2 / 3 / 4 | 전신 / 얼굴 클로즈업 / 측면 / 뒤에서 따라가기 카메라 |
| 마우스 드래그, 휠 | 카메라 회전, 줌 |
| 마우스 이동 | 눈이 커서를 따라봄, 각도가 크면 고개도 같이 돌아감 (시선 추적) |
| T | 시선 모드 전환: 마우스 추적 → 카메라 응시 → 정면 |
| L | 주광 회전 on/off (그림자도 같이 움직임) |
| K | 조명 색 프리셋: 낮 → 노을 → 무대 |
| G | 안경 on/off |
| F | 바닥 텍스처 필터링 모드 전환 (Trilinear → Anisotropic → Bilinear → Nearest) |
| R | 초기화 |

## 파일 구조
```
index.html
lib/gl-matrix-min.js         수업 제공 라이브러리 (HW1)
js/shapes.js                 구, 큐브, 원기둥, 토러스, 로프트(몸통/바지/팔다리) 메시 생성
js/shaders.js                Phong 셰이더 + 스키닝(LBS) + 표정 모프 + 영역 마스크 + 평면 투영 그림자
js/textures.js               텍스처 로딩, 필터링, 임시 텍스처
js/main.js                   전신 계층 구조, 걷기/손 흔들기, 카메라, 입력, 시선 추적, 렌더 루프
assets/textures/             이미지 텍스처
assets/models/flame_head.json  FLAME 머리 (변환 결과)
tools/convert_flame.py       FLAME .pkl → JSON 변환 스크립트 (1회 실행 전처리)
```

### FLAME 모델 다시 변환하기 (선택)
`flame2023_Open.pkl`은 용량이 커서 포함하지 않았습니다. FLAME 사이트에서 받은 뒤:
```
python -I tools/convert_flame.py <flame2023_Open.pkl 경로> assets/models/flame_head.json
```
(numpy 필요. pkl은 numpy 배열/희소행렬 외의 클래스를 거부하는 안전 로더로 읽습니다.)

## 외부 자료
| 자료 | 출처 | 라이선스 | 사용 |
|---|---|---|---|
| `assets/models/flame_head.json` | [FLAME 2023 Open](https://flame.is.tue.mpg.de), Max Planck Institute for Intelligent Systems | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 머리 메시 (외부 모델 1개), 아래 변경 사항 참고 |
| `assets/textures/herringbone_parquet_diff_1k.jpg` | [Poly Haven, "Herringbone Parquet"](https://polyhaven.com/a/herringbone_parquet) | CC0 | 바닥 텍스처, 원본 그대로 사용 |
| `lib/gl-matrix-min.js` | 수업 제공 (HW1) | MIT | 행렬·벡터 연산 |

FLAME 논문: T. Li, T. Bolkart, M. J. Black, H. Li, J. Romero, "Learning a model of facial shape and expression from 4D scans", ACM TOG (SIGGRAPH Asia), 2017

FLAME 변경 사항 (`tools/convert_flame.py`):
- shape 계수(0번 -2, 1번 +2)와 expression 계수(300번 0.5)를 적용해 얼굴형·표정 조정
- 눈알 정점 제거, 크기·원점 변환, 법선 재계산, 원통 투영 UV 생성
- 스키닝 가중치를 뼈 3개로 정리
- 머리카락·입술·눈썹 영역 마스크 추가
- 두피를 법선 방향으로 부풀린 머리카락 볼륨 메시 생성
- 표정 성분(300~399)을 최소제곱으로 조합한 표정 3종(미소·놀람·졸림)의 정점·법선 변화량 저장
