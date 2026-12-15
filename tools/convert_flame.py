"""
FLAME 2023 Open(.pkl)을 WebGL에서 쓸 JSON으로 바꾸는 전처리 스크립트.
한 번만 돌리면 되고, 결과(assets/models/flame_head.json)만 제출에 포함한다.

python -I tools/convert_flame.py <flame2023_Open.pkl> assets/models/flame_head.json

- shape/expression 계수를 적용해서 얼굴형을 정함
- 눈알은 시선 처리 때문에 따로 그리므로 메시에서 뺌
- 원점을 목 관절(J1)로, 단위는 미터 x4
- UV가 없어서 원통 투영으로 만듦
- 뼈 3개(목 아래 / 머리 / 턱) 가중치, 머리카락/입술/눈썹 마스크
- 머리카락 볼륨용 메시(hair)를 두피를 바깥으로 부풀려서 따로 만듦
"""
import json
import pickle
import sys

import numpy as np

SCALE = 4.0

# 얼굴형: 0번(-)은 얼굴이 작고 갸름해지고, 1번(+)은 목이 가늘어짐. 300번은 살짝 웃는 표정.
SHAPE = {0: -2.0, 1: 2.0}
EXPRESSION = {300: 0.5}


# pkl 안에는 numpy 배열이랑 scipy 희소행렬만 있어야 해서 나머지 클래스는 막아둠
class SparseStub:
    def __setstate__(self, state):
        self.__dict__.update(state)

    def toarray(self):
        rows, cols = self._shape
        out = np.zeros((rows, cols))
        for col in range(cols):
            start, end = self.indptr[col], self.indptr[col + 1]
            out[self.indices[start:end], col] = self.data[start:end]
        return out


class SafeUnpickler(pickle.Unpickler):
    def find_class(self, module, name):
        if (module, name) == ('numpy.core.numeric', '_frombuffer'):
            return lambda buf, dtype, shape, order: np.frombuffer(buf, dtype=dtype).reshape(shape, order=order)
        if (module, name) == ('numpy', 'dtype'):
            return np.dtype
        if module.startswith('scipy.sparse') and name == 'csc_matrix':
            return SparseStub
        raise pickle.UnpicklingError(f'not allowed: {module}.{name}')


def load_flame(path):
    with open(path, 'rb') as f:
        return SafeUnpickler(f, encoding='latin1').load()


def vertex_normals(v, f):
    n = np.zeros_like(v)
    face_n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    for k in range(3):
        np.add.at(n, f[:, k], face_n)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def smoothstep(edge0, edge1, value):
    t = np.clip((value - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def boundary_loops(f):
    # 면 하나에만 속한 모서리 = 구멍 테두리
    edges = {}
    for tri in f:
        for a, b in ((tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])):
            key = (min(a, b), max(a, b))
            edges[key] = edges.get(key, 0) + 1
    adjacency = {}
    for (a, b), count in edges.items():
        if count == 1:
            adjacency.setdefault(a, []).append(b)
            adjacency.setdefault(b, []).append(a)
    loops, seen = [], set()
    for start in adjacency:
        if start in seen:
            continue
        loop, stack = [], [start]
        while stack:
            x = stack.pop()
            if x in seen:
                continue
            seen.add(x)
            loop.append(x)
            stack.extend(adjacency[x])
        loops.append(np.array(loop))
    return loops


def cylinder_uv(p):
    u = 0.5 + np.arctan2(p[:, 0], p[:, 2]) / (2 * np.pi)  # 얼굴 정면이 u=0.5, 이음매는 뒤통수
    v = (p[:, 1] - p[:, 1].min()) / (p[:, 1].max() - p[:, 1].min())
    return np.stack([u, v], axis=1)


def submesh(faces, count):
    # faces에 쓰인 정점만 남기고 번호를 다시 매김
    used = np.unique(faces)
    remap = -np.ones(count, dtype=np.int64)
    remap[used] = np.arange(len(used))
    return used, remap[faces]


def solve_expressions(V, F, dirs, dominant):
    """표정 성분(300~399)을 조합해서 원하는 표정을 만든다.
    성분 하나하나는 여러 움직임이 섞여 있어서, 눈썹/입꼬리/입 벌림이 목표만큼
    움직이도록 최소제곱으로 계수를 구함 (계수가 너무 커지지 않게 정규화)"""
    eyes = [V[dominant == j].mean(0) for j in (4, 3)]
    ey, ez = eyes[0][1], eyes[0][2]
    x, y, z = V.T
    front = z > ez - 0.02

    def region(cx, cy, r):
        return np.where(front & (np.hypot(x - cx, y - cy) < r))[0]

    inner = np.concatenate([region(e[0] * 0.45, ey + 0.024, 0.008) for e in eyes])
    outer = np.concatenate([region(e[0] * 1.35, ey + 0.022, 0.008) for e in eyes])
    loops = boundary_loops(F[np.all(dominant[F] < 3, axis=1)])
    mouth = max(loops, key=lambda L: V[L].mean(0)[2] if len(L) < 200 else -1e9)
    mc = V[mouth].mean(0)
    corners = mouth[np.argsort(np.abs(x[mouth] - mc[0]))[-4:]]
    upper = mouth[(np.abs(x[mouth] - mc[0]) < 0.008) & (y[mouth] > mc[1])]
    lower = mouth[(np.abs(x[mouth] - mc[0]) < 0.008) & (y[mouth] < mc[1])]

    E = dirs[:, :, 300:400] * 1000  # mm 단위
    features = np.stack([
        E[inner, 1].mean(0),                                         # 눈썹 안쪽 위로
        E[outer, 1].mean(0),                                         # 눈썹 바깥쪽 위로
        (E[inner, 0] * -np.sign(x[inner])[:, None]).mean(0),          # 눈썹 안쪽이 가운데로
        E[corners, 1].mean(0),                                       # 입꼬리 위로
        E[upper, 1].mean(0) - E[lower, 1].mean(0),                   # 입 벌림
        (E[corners, 0] * np.sign(x[corners] - mc[0])[:, None]).mean(0),  # 입꼬리 옆으로
    ])
    goals = {
        'smile': [0.5, 0.5, 0, 3.5, 1.5, 3.5],
        'surprise': [4.0, 3.5, -0.5, 0, 9.0, -1.5],
        'sleepy': [-3.0, 0.5, 2.0, -1.5, -0.5, -0.5],  # 눈썹 안쪽, 입꼬리를 내림 (앱에서 눈꺼풀도 내림)
    }
    result = {}
    for name, goal in goals.items():
        coef = np.linalg.solve(features.T @ features + 0.4 * np.eye(100), features.T @ np.array(goal))
        result[name] = dirs[:, :, 300:400] @ coef
    return result


def main(pkl_path, out_path):
    m = load_flame(pkl_path)
    F = np.asarray(m['f'], dtype=np.int64)
    W = np.asarray(m['weights'], dtype=np.float64)
    dirs = np.asarray(m['shapedirs'], dtype=np.float64)

    coeffs = np.zeros(dirs.shape[2])
    for i, value in {**SHAPE, **EXPRESSION}.items():
        coeffs[i] = value
    V = np.asarray(m['v_template'], dtype=np.float64) + dirs @ coeffs
    J = m['J_regressor'].toarray() @ V  # 얼굴형이 바뀌면 관절 위치도 다시 계산

    # 눈알 정점: 가중치가 제일 큰 관절이 3, 4번인 정점
    dominant = W.argmax(1)
    eye_vertices = {3: np.where(dominant == 3)[0], 4: np.where(dominant == 4)[0]}
    keep, Fh = submesh(F[np.all(dominant[F] < 3, axis=1)], len(V))

    origin = J[1]
    to_local = lambda p: (p - origin) * SCALE
    Vh = to_local(V[keep])

    signed_volume = np.einsum('ij,ij->i', Vh[Fh[:, 0]], np.cross(Vh[Fh[:, 1]], Vh[Fh[:, 2]])).sum()
    if signed_volume < 0:
        Fh = Fh[:, [0, 2, 1]]
    print(f'faces {len(Fh)}, verts {len(Vh)}')

    N = vertex_normals(Vh, Fh)
    UV = cylinder_uv(Vh)

    # 표정: 정점 위치 변화량과 법선 변화량을 저장해 두고 셰이더에서 가중치로 더함
    expression_offsets = {name: d[keep] * SCALE for name, d in solve_expressions(V, F, dirs, dominant).items()}
    expression_normals = {name: vertex_normals(Vh + d, Fh) - N for name, d in expression_offsets.items()}

    # 뼈: [목 아래(J0), 머리(J1 + 눈 관절), 턱(J2)]
    Wk = W[keep]
    bone_weights = np.stack([Wk[:, 0], Wk[:, 1] + Wk[:, 3] + Wk[:, 4], Wk[:, 2]], axis=1)
    bone_weights /= bone_weights.sum(1, keepdims=True)

    # 눈 위치/크기, 안경 치수
    eyes = []
    for joint in (4, 3):  # x<0 눈 먼저 (JS에서 side -1, +1 순서)
        pts = to_local(V[eye_vertices[joint]])
        center = pts.mean(0)
        radius = float(np.linalg.norm(pts - center, axis=1).mean())
        eyes.append({'center': center.round(4).tolist(), 'radius': round(radius, 4)})
    eye_y, eye_z = eyes[1]['center'][1], eyes[1]['center'][2]

    x, y, z = Vh[:, 0], Vh[:, 1], Vh[:, 2]
    near_eye_height = np.abs(y - eye_y) < 0.03
    bridge_z = float(z[near_eye_height & (np.abs(x) < 0.02)].max())
    temple_band = near_eye_height & (z > eye_z - 0.25) & (z < eye_z - 0.1)
    temple_half_width = float(np.abs(x[temple_band]).max())
    half_width = float(np.abs(x[near_eye_height & (z > eye_z - 0.6)]).max())
    ear_vertices = (np.abs(x) > temple_half_width + 0.02) & (np.abs(y - eye_y) < 0.12)
    ear_front_z = float(z[ear_vertices].max())

    # 입술: 입 구멍 테두리를 중심으로 한 타원
    loops = boundary_loops(Fh)
    mouth_loop = max(loops, key=lambda L: Vh[L].mean(0)[2] if len(L) < 200 else -1e9)
    mouth_pts = Vh[mouth_loop]
    mouth_center = mouth_pts.mean(0)
    mouth_half_width = np.abs(mouth_pts[:, 0] - mouth_center[0]).max()
    dx = (x - mouth_center[0]) / (mouth_half_width * 1.02)
    dy = (y - mouth_center[1]) / np.where(y > mouth_center[1], 0.032, 0.040)
    lip = (1 - smoothstep(0.55, 1.0, np.sqrt(dx ** 2 + dy ** 2))) * (z > mouth_center[2] - 0.12)

    # 눈썹: 눈 위쪽 가는 띠, 바깥쪽 끝이 살짝 처지게
    brow = np.zeros(len(Vh))
    for eye in eyes:
        ex, ey, ez = eye['center']
        t = (x - ex) * np.sign(ex)
        # 바깥쪽 1/3 지점이 제일 높은 완만한 아치 (안쪽이 올라가면 걱정하는 표정처럼 보임)
        center_y = ey + 0.086 + 0.016 * np.exp(-((t - 0.05) / 0.045) ** 2)
        along = 1 - smoothstep(0.065, 0.095, np.abs(t - 0.012))
        width = 0.005 + 0.004 * smoothstep(0.08, -0.04, t)  # 안쪽이 조금 더 두꺼움
        across = 0.85 * (1 - smoothstep(width, width + 0.01, np.abs(y - center_y)))
        brow = np.maximum(brow, along * across * (z > ez - 0.1))

    # 두피: 앞은 이마 위, 뒤로 갈수록 목덜미까지 내려옴. 귀는 제외
    head_top = float(y.max())
    front_line = eye_y + 0.22 + 0.07 * (x / half_width) ** 2
    back_line = eye_y - 0.24
    hairline = front_line + (back_line - front_line) * smoothstep(0.30, -0.05, z)
    ear = (np.abs(x) > temple_half_width + 0.035) & (y < eye_y + 0.10) & (y > eye_y - 0.30) & (z > -0.25)
    above = y - hairline
    hair = smoothstep(-0.02, 0.02, above) * ~ear

    regions = np.stack([hair, lip, brow], axis=1)

    # 머리카락 볼륨: 두피 정점을 법선 방향으로 밀어낸 껍질.
    # 정수리 쪽을 두껍게, 헤어라인에서는 두께 0으로 줄여서 두피 색과 이어지게 함
    top = smoothstep(eye_y, head_top, y)
    front = smoothstep(0.0, 0.3, z)
    thickness = 0.025 + 0.06 * top + 0.02 * top * front
    thickness *= smoothstep(-0.005, 0.07, above)
    # 귀 주변은 얇게 (안 그러면 귀 위에 머리카락이 뭉쳐 보임)
    ear_x = temple_half_width + 0.04
    ear_dist = np.sqrt((np.abs(x) - ear_x) ** 2 + (y - (eye_y - 0.08)) ** 2 + (z + 0.02) ** 2)
    thickness *= 0.15 + 0.85 * smoothstep(0.10, 0.2, ear_dist)
    angle = np.arctan2(x, z)
    thickness *= 1 + 0.1 * np.sin(angle * 22 + y * 9)
    shell_faces = Fh[np.all(hair[Fh] > 0.05, axis=1)]
    used, Fs = submesh(shell_faces, len(Vh))
    Vs = Vh[used] + N[used] * thickness[used, None]
    Ns = vertex_normals(Vs, Fs)
    hair_mesh = {
        'positions': np.round(Vs, 4).ravel().tolist(),
        'normals': np.round(Ns, 3).ravel().tolist(),
        'texCoords': np.round(cylinder_uv(Vs), 4).ravel().tolist(),
        'weights': np.round(bone_weights[used], 3).ravel().tolist(),
        'indices': Fs.ravel().tolist(),
        # 머리카락은 위치만 같이 움직임 (이마가 머리카락을 뚫고 나오지 않게)
        'expressionOffsets': [np.round(d[used], 4).ravel().tolist() for d in expression_offsets.values()],
    }
    print(f'hair shell: {len(Vs)} verts, {len(Fs)} faces')

    meta = {
        'source': 'FLAME 2023 Open (CC BY 4.0), Li et al. SIGGRAPH Asia 2017',
        'shape': {str(k): v for k, v in SHAPE.items()},
        'expression': {str(k): v for k, v in EXPRESSION.items()},
        'scale': SCALE,
        'eyes': eyes,
        'jawPivot': to_local(J[2]).round(4).tolist(),
        'bridgeZ': round(bridge_z, 4),
        'templeHalfWidth': round(temple_half_width, 4),
        'earFrontZ': round(ear_front_z, 4),
        'neckBottomY': round(float(y.min()), 4),
        'headTopY': round(head_top + float(thickness[y.argmax()]), 4),
    }

    r = lambda a, d: np.round(a, d).ravel().tolist()
    data = {
        'meta': meta,
        'positions': r(Vh, 4),
        'normals': r(N, 3),
        'texCoords': r(UV, 4),
        'weights': r(bone_weights, 3),
        'regions': r(regions, 2),
        'indices': Fh.ravel().tolist(),
        'expressionNames': list(expression_offsets.keys()),
        'expressionOffsets': [r(d, 4) for d in expression_offsets.values()],
        'expressionNormals': [r(d, 3) for d in expression_normals.values()],
        'hair': hair_mesh,
    }
    with open(out_path, 'w') as fp:
        json.dump(data, fp, separators=(',', ':'))
    print('meta', json.dumps(meta))


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
