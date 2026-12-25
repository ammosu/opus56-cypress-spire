// 世界：地形、神木林、塔、懸空苗圃、抓點線段與空間雜湊。固定種子，Node 與瀏覽器相同。
import { RNG, v, clamp, smooth, lerp, fbm2, noise2 } from '../core/math.js';
import { templates, vineTemplate, KIND } from './species.js';
import { TOP_Y } from './config.js';
export { KIND };
export const TR = 30; // 塔半徑
const CELL = 10, TAU = Math.PI * 2, RY = [38, 78, 118, 166, 214, 262, 318, 372, 428, 486, 556]; // RY：檢修環高度

export const streamX = z => 58 + Math.sin(z * 0.021) * 16 + Math.sin(z * 0.053 + 1) * 5;
export function heightAt(x, z) {
  const r = Math.hypot(x, z), ds = Math.abs(x - streamX(z));
  let h = fbm2(x * 0.018 + 5, z * 0.018 + 3, 4) * 7 + fbm2(x * 0.11, z * 0.11, 2) * 0.7;
  h -= 3.4 * Math.exp(-ds * ds / 40); h *= smooth(28, 60, r) * 0.7 + 0.3;
  const wall = Math.max(0, Math.abs(x) - 190) , cap = Math.max(0, r - 210);
  h += 235 * (0.95 + 0.42 * noise2(x * 0.0019 + 4, z * 0.0024)) * (1 - Math.exp(-wall / 330)) + cap * 0.035; if (wall > 0) h += (0.55 - Math.abs(fbm2(x * 0.0021 + 3, z * 0.0021, 3)) * 1.9) * Math.min(wall * 0.55, 210);
  if (r > 420) { const n = noise2(x * 0.00062 + 7.3, z * 0.00062 + 1.7) * 0.62 + noise2(x * 0.0016 + 2, z * 0.0016 + 9) * 0.27 + noise2(x * 0.0043, z * 0.0043) * 0.11, k = 1 - Math.min(1, Math.abs(n) * 2.6), top = lerp(300, 640, smooth(1100, 6500, r)); h = lerp(h, 40 + top * k * (0.55 + 0.45 * k), smooth(420, 1250, r)); } // 遠處是一道道稜線，谷底低於雲頂，山才會像島一樣浮在雲海上
  return h;
}

export class World {
  constructor(seed = 7) {
    this.seed = seed; this.tpl = templates().slice(); this.trees = []; this.segs = []; this.branches = []; this.plats = []; this.annuli = []; this.pods = []; this.hollows = [];
    this.rails = []; this.rings = []; this.arms = []; this.cables = []; this.mothers = []; this.grid = new Map(); this.stamp = 0;
    this.build();
  }
  build() {
    const rng = RNG(this.seed), th0 = 0.35; this.th0 = th0;
    // —— 地面林：神木先放，其餘 Poisson 式排開，留出開場視線走廊
    const place = (tpl, x, z, s, o = {}) => this.addTree(tpl, x, heightAt(x, z) - 0.6, z, rng() * TAU, s, o);
    const g = place(0, Math.cos(th0) * 78, Math.sin(th0) * 78, 1, { mother: 0 });
    this.start = v(Math.cos(th0 + 0.5) * 128, 0, Math.sin(th0 + 0.5) * 128); this.start.y = heightAt(this.start.x, this.start.z) + 1;
    const pts = [[g.x, g.z, 24]], sd = Math.atan2(this.start.z, this.start.x);
    for (let i = 0; i < 5200; i++) {
      const r = Math.sqrt(rng()) * 205, a = rng() * TAU, x = Math.cos(a) * r, z = Math.sin(a) * r; if (r < 37) continue;
      const min = r < 50 ? 15 : 19.5; if (Math.abs(x - streamX(z)) < 6) continue;
      // 走廊：起點往塔的直線兩側 7 m 內不種
      const da = Math.atan2(Math.sin(a - sd), Math.cos(a - sd)), lat = Math.abs(Math.sin(da) * r); if (Math.cos(da) > 0 && lat < (r < 62 ? 9 : r < 118 ? 15.5 : 12) && r < 160) continue;
      if (pts.some(p => Math.hypot(p[0] - x, p[1] - z) < Math.max(min, p[2]))) continue;
      pts.push([x, z, 0]); place(1 + (rng() * 4 | 0), x, z, rng.range(0.84, 1.12) * (r < 50 ? 0.85 : 1));
    }
    this.nGround = this.trees.length;
    // —— 塔：導軌（分段，中間是檢修斷點）、檢修環
    for (let k = 0; k < 8; k++) {
      const a = k / 8 * TAU + 0.2; let y = 5 + k * 3.1 % 9;
      while (y < TOP_Y - 14) { const y1 = Math.min(TOP_Y - 4, y + 44 + rng() * 26); y = y1 + 7 + rng() * 6; } // 舊版導軌的亂數照抽，後面的苗圃位置才不會跟著變
      // 每段導軌從一道環的上方到下一道環的下方：滑到頂被台車拋上環；每個間距少兩條（檢修中），得換邊
      for (let i = 0; i <= RY.length; i++) { if (i && (k === (i * 3 + 1) % 8 || k === (i * 3 + 5) % 8) || (i === 9 && k === 7) || (!i && (k === 2 || k === 4))) continue; /* 後三段：拋射路徑被停泊臂或大樹枝擋住 */ const y0 = i ? RY[i - 1] + 2.4 : 3 + k * 3.1 % 4, y1 = i < RY.length ? RY[i] - 7 : TOP_Y - 9, p = v(Math.cos(a) * 31.05, y0, Math.sin(a) * 31.05), q = v(p.x, y1, p.z);
        const id = this.rails.length; this.rails.push({ a, k, y0, y1, id, to: i }); this.addSeg(p, q, 0.32, 0.32, KIND.RAIL, { rail: id }); }
    }
    for (const y of RY) this.addRing(y, TR, 34.4, 'ring');
    this.addRing(TOP_Y, TR, 47, 'dock'); this.addRing(TOP_Y + 2, 60, 76, 'dock');
    for (let k = 0; k < 12; k++) { const a = k / 12 * TAU, c = Math.cos(a), s = Math.sin(a); this.addArm(v(c * 46, TOP_Y - 1.2, s * 46), v(c * 61, TOP_Y + 0.8, s * 61), 0.8, 0.8, 'spoke'); }
    // —— 懸空苗圃：兩條相反方向的螺旋，每約四階交會一次
    const mum = [{ a: th0 + Math.PI, y: 140 }, { a: th0, y: 226 }, { a: th0 + 0.2, y: 392 }];
    mum.forEach((m, i) => { const p = this.addPlat(Math.cos(m.a) * 80, m.y, Math.sin(m.a) * 80, 17, 'mother', rng); this.addTree(8, p.x, p.y - 0.4, p.z, rng() * TAU, 1, { mother: i + 1, plat: p.id });
      for (let k = 0; k < 2; k++) { const b = m.a + 1.2 + k * 2.4; this.addTree(6, p.x + Math.cos(b) * 12.5, p.y - 0.4, p.z + Math.sin(b) * 12.5, rng() * TAU, rng.range(0.7, 0.9), { plat: p.id }); } });
    for (let s = 0; s < 2; s++) for (let i = 0; i < 27; i++) {
      const a = th0 + (s ? -1 : 1) * (0.55 + i * 0.77), y = 66 + s * 9 + i * 19.6; if (y > TOP_Y - 14) continue;
      const rr = (s ? 92 : 68) + rng.range(-5, 5), x = Math.cos(a) * rr, z = Math.sin(a) * rr, R = rng.range(9.5, 13);
      if (this.plats.some(p => Math.hypot(p.x - x, p.z - z) < p.r + R + 4 && Math.abs(p.y - y) < 17)) continue;
      const p = this.addPlat(x, y, z, R, 'nursery', rng); p.spiral = s; const n = 2 + (rng() * 2.4 | 0), a0 = rng() * TAU;
      for (let k = 0; k < n; k++) { const b = a0 + k / n * TAU, q = R * (k ? 0.62 : 0.45); this.addTree(rng.pick([5, 6, 7]), x + Math.cos(b) * q, y - 0.4, z + Math.sin(b) * q, rng() * TAU, rng.range(0.72, 1.05), { plat: p.id }); }
      // 中繼小苗圃
      const am = a + (s ? -1 : 1) * 0.385, xm = Math.cos(am) * (rr + 6), zm = Math.sin(am) * (rr + 6), ym = y + 12;
      if (ym < TOP_Y - 14 && !this.plats.some(p => Math.hypot(p.x - xm, p.z - zm) < p.r + 9 && Math.abs(p.y - ym) < 14)) { const pm = this.addPlat(xm, ym, zm, 5.2, 'pod', rng); pm.spiral = s; this.addTree(rng.pick([5, 6]), xm, ym - 0.4, zm, rng() * TAU, rng.range(0.55, 0.75), { plat: pm.id }); }
    }
    // —— 停泊臂：頂層的長臂
    for (let k = 0; k < 9; k++) { const a = k * 2.4 + 0.9, y = 444 + k * 16.5, c = Math.cos(a), s = Math.sin(a); this.addArm(v(c * 30, y, s * 30), v(c * 84, y + 5, s * 84), 1.5, 0.8, 'dockarm'); }
    // —— 板根：塔腳八道扶壁，方位微調避開最近的樹；抓得住、撞得到
    this.root = [[30.2, 112], [33.6, 94], [36.6, 78], [39, 58], [41.6, 38], [46, 18], [52, 4], [59, -9]]; this.rootA = [];
    for (let k = 0; k < 8; k++) { const a0 = (k + 0.5) / 8 * TAU + 0.2; let best = a0, bd = -1; for (let j = -4; j <= 4; j++) { const a = a0 + j * 0.045, c = Math.cos(a), s = Math.sin(a); let d = 1e9; for (let i = 0; i < this.nGround; i++) { const t = this.trees[i], r = Math.max(41, Math.min(57, t.x * c + t.z * s)); d = Math.min(d, Math.hypot(t.x - c * r, t.z - s * r)); } d -= Math.abs(j) * 0.2; if (d > bd) { bd = d; best = a; } }
      this.rootA.push(best); const c = Math.cos(best), s = Math.sin(best); for (let i = 0; i < 7; i++) { const p = this.root[i], q = this.root[i + 1]; this.addSeg(v(c * p[0], p[1], s * p[0]), v(c * q[0], q[1], s * q[0]), 1.05 + i * 0.07, 1.12 + i * 0.07, KIND.ARM); } }
    // —— 長托肋：每三道環一組，抓得住、撞得到
    this.rings.forEach((R, i) => { if (R.type === 'ring' && i % 3 === 1) for (let k = 0; k < 16; k++) { const a = (k + 0.5) / 16 * TAU + 0.2, c = Math.cos(a), s = Math.sin(a), P = [[30.35, -12], [31.4, -5.6], [33.6, -1.3]]; for (let j = 0; j < 2; j++) this.addSeg(v(c * P[j][0], R.y + P[j][1], s * P[j][0]), v(c * P[j + 1][0], R.y + P[j + 1][1], s * P[j + 1][0]), 0.24, 0.24, KIND.ARM); } });
    // —— 桅冠：停泊環外八片向內收的桅，低處抓得住
    this.mast = [[78.6, 586], [80.2, 604], [83, 632], [82, 664], [74.5, 700], [59, 738], [39, 782], [22.5, 836], [14.2, 896]];
    for (let k = 0; k < 8; k++) { const a = k / 8 * TAU + 0.2, c = Math.cos(a), s = Math.sin(a); for (let i = 0; i < 4; i++) { const p = this.mast[i], q = this.mast[i + 1]; this.addSeg(v(c * p[0], p[1], s * p[0]), v(c * q[0], q[1], s * q[0]), 1.3, 1.3, KIND.ARM); } }
    // —— 貨艙：沿專用軌升降
    [[0.62, 20, 128], [2.4, 96, 240], [4.0, 200, 345], [5.5, 300, 452], [1.5, 410, 588], [3.4, 430, 588]].forEach(([a, y0, y1], i) => this.pods.push({ a, y0, y1, r: 2.3, h: 7, sp: 4.6 + i % 3 * 0.7, ph: i * 37, id: i, pos: v(), vy: 0, top: 0 }));
    // —— 喚醒後長出的活根與新枝
    [[th0 + 0.1, 22, 122], [th0 + Math.PI, 112, 214], [th0, 206, 330], [th0 + 0.2, 372, 588], [th0 + 0.9, TOP_Y, TOP_Y + 330]].forEach(([a, y0, y1], i) => {
      const t = vineTemplate(this.tpl.length, 300 + i, a, y0, y1, TR, i === 4 ? 1.6 : 0.42); this.tpl.push(t); const tr = this.addTree(t.id, 0, 0, 0, 0, 1, { vine: i }); tr.grow = 0; });
    this.mothers = this.trees.filter(t => t.mother !== undefined).sort((a, b) => a.mother - b.mother).map(t => {
      const m = { i: t.mother, tree: t, woke: false, t: 0, pos: t.mother === 0 ? null : v(t.x, t.y, t.z), vine: this.trees.find(q => q.vine === t.mother) };
      if (!m.pos) { const lim = this.mainLimb(t, 36); m.pos = lim; } return m; });
    const pa = th0 + 0.5; this.plant = v(Math.cos(pa) * 40, TOP_Y, Math.sin(pa) * 40);
    // 停泊環上巡山員的小棚：找離種子最近的門旁邊
    { let a = 0, bd = 9; for (let k = 0; k < 8; k++) { const q = (k + 0.5) / 8 * TAU + 0.2, d = Math.abs(Math.atan2(Math.sin(q - pa - 0.35), Math.cos(q - pa - 0.35))); if (d < bd) { bd = d; a = q; } } a += 0.15; this.camp = { a, y: TOP_Y }; this.potted = [[-3.2, 0.8, 1.5], [-3.9, 0.75, 1.1], [-4.6, 0.8, 1.9], [-3.4, 1.7, 0.8], [-4.2, 1.75, 1.25], [-5.2, 1.5, 0.9], [-5.4, 0.7, 1.4]].map(([x, z, h]) => { const r = 30 + z, b = a - x / r; return [Math.cos(b) * r, TOP_Y + 0.4, Math.sin(b) * r, h]; }); }
    // 結局才長出來的樹（只有畫面，沒有碰撞）：種下的那棵、停泊環一圈、往下幾道塔環；at 是種下後第幾秒開始長
    { const R = RNG(4242), F = this.finale = [], put = (tpl, a, r, y, s, at, dur, n = 2, w = 1.25) => { const yaw = R() * TAU; for (let i = 0; i < n; i++) F.push({ tpl, x: Math.cos(a) * r, y, z: Math.sin(a) * r, yaw: yaw + i * 2.2, s: s * (1 - i * 0.07), w: w * (1 + i * 0.05), at, dur, H: this.tpl[tpl].H * s }); }; /* 同一處疊兩三份、轉開，獨立的一棵才夠茂密 */ put(4, pa, 42, TOP_Y - 3, 2.95, 2.2, 13, 4, 1.3);
      for (let k = 0; k < 13; k++) { const d = (k + 0.5) / 13 * TAU + R.range(-0.1, 0.1), n = Math.min(d, TAU - d) / Math.PI; put(1 + k % 4, pa + d, R.range(65, 71), TOP_Y + 1.4, R.range(0.62, 1.0) * (1.15 - 0.5 * n), 5 + n * 5, 6); } for (const [y, w, n] of [[556, 1.9, 5], [486, 1.5, 4], [428, 1.2, 3]]) for (let k = 0; k < n; k++) put(3, pa + ((k + 0.5) / n - 0.5) * 2 * w + R.range(-0.1, 0.1), 32.6, y, R.range(0.38, 0.6), 6.5 + R() * 3 + (596 - y) * 0.012, 6);
      this.sapling = { tpl: 6, x: this.plant.x, y: TOP_Y - 0.1, z: this.plant.z, yaw: 1, w: 1.2, s: 0.085, at: 1.6, dur: 9, H: 2.2 }; }
    // 種子船：掛在兩支停泊臂的末端（撞得到、鉤得住）
    this.ships = [[10.5, 1, 515, 539], [12.9, 0.8, 531.5, 554]].map(([a, k, arm, y]) => { const t = (arm - y) / (92 * k) + 0.5, rr = (8.6 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.82)), 0.72) + 1) * k, r = 84 + rr, x = Math.cos(a) * r, z = Math.sin(a) * r; for (const [p, q, u, w] of [[-44, -22, 3, 7.8], [-22, 20, 8.6, 8.9], [20, 43, 8.2, 3.4]]) this.addSeg(v(x, y + p * k, z), v(x, y + q * k, z), u * k, w * k, KIND.ARM); return { a, k, arm, y, x, z, rr }; });
    // 樹洞：部分巨木基部
    for (let i = 0; i < this.nGround; i++) if (i % 5 === 0) { const t = this.trees[i], R = this.tpl[t.tpl].dbh / 2 * t.s, a = Math.atan2(-t.z, -t.x) + 1.7, x = t.x + Math.cos(a) * R * 1.15, z = t.z + Math.sin(a) * R * 1.15; this.hollows.push({ x, y: heightAt(x, z), z, tree: i, a }); }
  }
  mainLimb(t, h) { let best = null; for (const b of this.branches) if (b.tree === t.id && b.kind === KIND.LIMB && !b.leader) { const p = this.branchPoint(b, 0.35), d = Math.abs(p.y - h); if (!best || d < best.d) best = { d, p, b }; } this.motherLimb = best.b; return best.p; }
  addTree(tpl, x, y, z, yaw, s, o) {
    const T = this.tpl[tpl], t = { id: this.trees.length, tpl, x, y, z, yaw, s, H: T.H * s, grow: 1, ph: (x * 0.13 + z * 0.17) % 6.28, br0: this.branches.length, ...o }; this.trees.push(t);
    const c = Math.cos(yaw), sn = Math.sin(yaw), W = p => v(x + (p.x * c - p.z * sn) * s, y + p.y * s, z + (p.x * sn + p.z * c) * s);
    for (let i = 0; i < T.trunk.length - 1; i++) { const a = T.trunk[i], b = T.trunk[i + 1]; this.addSeg(W(a), W(b), a.r * s, b.r * s, T.vine ? KIND.GROWN : KIND.TRUNK, { tree: t.id, u: i / T.trunk.length }); }
    T.branches.forEach((B, bi) => {
      const E = 8.5e9, re = B.r0 * s * 0.72, L = B.len * s, dead = B.kind === KIND.DEAD, thin = B.kind === KIND.THIN, K0 = 3 * E * Math.PI * re ** 4 / 4 / L ** 3, K = thin ? clamp(K0 * 0.05, 320, 1700) : dead ? clamp(K0 * 0.3, 900, 3500) : clamp(K0 * 0.09, 1050, 90000);
      const br = { id: this.branches.length, tree: t.id, idx: bi, kind: B.grown ? KIND.GROWN : B.kind, leader: B.leader, len: L, r0: B.r0 * s, r1: B.r1 * s, pts: B.pts.map(W), K, M: clamp(420 * Math.PI * re * re * L * 0.25, 14, 900), breakF: dead ? 720 + B.r0 * 3000 : 5200 + B.r0 * s * 26000, q: v(), qd: v(), dmg: 0, alive: true, grow: B.grown ? 0 : 1, active: false, load: 0 };
      this.branches.push(br); for (let i = 0; i < br.pts.length - 1; i++) { const n = br.pts.length - 1; this.addSeg(br.pts[i], br.pts[i + 1], lerp(br.r0, br.r1, i / n), lerp(br.r0, br.r1, (i + 1) / n), br.kind, { branch: br.id, tree: t.id, t0: i / n, t1: (i + 1) / n }); }
    }); return t;
  }
  addSeg(a, b, ra, rb, kind, o = {}) {
    const s = { id: this.segs.length, a, b, ra, rb, kind, branch: -1, tree: -1, rail: -1, t0: 0, t1: 1, mark: 0, ...o }; this.segs.push(s);
    const R = Math.max(ra, rb) + 0.5, L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), n = Math.max(1, Math.ceil(L / (CELL * 0.45))), seen = new Set();
    for (let i = 0; i <= n; i++) { const t = i / n, x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t), z = lerp(a.z, b.z, t);
      for (let X = Math.floor((x - R) / CELL); X <= Math.floor((x + R) / CELL); X++) for (let Y = Math.floor((y - R) / CELL); Y <= Math.floor((y + R) / CELL); Y++) for (let Z = Math.floor((z - R) / CELL); Z <= Math.floor((z + R) / CELL); Z++) {
        const k = this.key(X, Y, Z); if (seen.has(k)) continue; seen.add(k); let c = this.grid.get(k); if (!c) this.grid.set(k, c = []); c.push(s); } }
    return s;
  }
  key(X, Y, Z) { return (X + 64) * 65536 + (Y + 16) * 256 + (Z + 64); }
  addRing(y, r0, r1, type) { const id = this.rings.length; this.rings.push({ y, r0, r1, type, id }); this.annuli.push({ y, r0, r1, th: type === 'dock' ? 2 : 0.9 }); const n = Math.round(r1 * 1.1);
    const edge = R => { for (let i = 0; i < n; i++) { const a = i / n * TAU, b = (i + 1) / n * TAU; this.addSeg(v(Math.cos(a) * R, y - 0.3, Math.sin(a) * R), v(Math.cos(b) * R, y - 0.3, Math.sin(b) * R), 0.36, 0.36, KIND.RING, { ring: id }); } }; edge(r1); if (r0 > TR + 1) edge(r0); }
  addArm(a, b, ra, rb, type, plat) { this.arms.push({ a, b, ra, rb, type, plat }); this.addSeg(a, b, ra, rb, KIND.ARM); }
  addPlat(x, y, z, r, type, rng) {
    const p = { id: this.plats.length, x, y, z, r, type, th: type === 'pod' ? 2.2 : 3.6, roots: [] }; this.plats.push(p); const R = Math.hypot(x, z), c = x / R, s = z / R, rr = R - r * 0.75;
    if (type !== 'pod') this.addArm(v(c * 29.5, y - 4.4, s * 29.5), v(c * (R + r * 0.4), y - 3.4, s * (R + r * 0.4)), 1.25, 0.8, 'nursery', p.id);
    const rn = type === 'pod' ? 10 : 20; for (let i = 0; i < rn; i++) { const q = i / rn * TAU, w = (i + 1) / rn * TAU; this.addSeg(v(x + Math.cos(q) * r, y - 0.2, z + Math.sin(q) * r), v(x + Math.cos(w) * r, y - 0.2, z + Math.sin(w) * r), 0.3, 0.3, KIND.RING, { plat: p.id }); }
    // 斜拉索：從塔壁上方拉住平台外緣
    const up = type === 'pod' ? 34 : 46; for (const o of type === 'pod' ? [0] : [-0.55, 0.55]) { const e = v(x + (c * Math.cos(o) - s * Math.sin(o)) * r * 0.9, y, z + (s * Math.cos(o) + c * Math.sin(o)) * r * 0.9), t = v(c * 30, Math.min(y + up, TOP_Y - 5), s * 30); this.cables.push({ a: t, b: e, plat: p.id }); this.addSeg(t, e, 0.09, 0.09, KIND.CABLE); }
    const n = type === 'pod' ? 3 : 6; for (let i = 0; i < n; i++) { const a = rng() * TAU, q = r * rng.range(0.45, 0.95), L = rng.range(5, type === 'pod' ? 10 : 17), a0 = v(x + Math.cos(a) * q, y - p.th * 0.6, z + Math.sin(a) * q), b0 = v(a0.x + rng.range(-1.5, 1.5), a0.y - L, a0.z + rng.range(-1.5, 1.5)); p.roots.push([a0, b0]); this.addSeg(a0, b0, 0.24, 0.07, KIND.ROOT); }
    return p;
  }
  // 以球收集附近線段（去重）
  near(p, R, out) {
    out.length = 0; const m = ++this.stamp, x0 = Math.floor((p.x - R) / CELL), x1 = Math.floor((p.x + R) / CELL), y0 = Math.floor((p.y - R) / CELL), y1 = Math.floor((p.y + R) / CELL), z0 = Math.floor((p.z - R) / CELL), z1 = Math.floor((p.z + R) / CELL);
    for (let X = x0; X <= x1; X++) for (let Y = y0; Y <= y1; Y++) for (let Z = z0; Z <= z1; Z++) { const c = this.grid.get(this.key(X, Y, Z)); if (c) for (let i = 0; i < c.length; i++) { const s = c[i]; if (s.mark !== m) { s.mark = m; if (this.live(s)) out.push(s); } } }
    return out;
  }
  // 沿線段 ab 收集
  along(a, b, R, out) {
    out.length = 0; const m = ++this.stamp, L = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z), n = Math.max(1, Math.ceil(L / CELL * 1.6));
    for (let i = 0; i <= n; i++) { const t = i / n, px = lerp(a.x, b.x, t), py = lerp(a.y, b.y, t), pz = lerp(a.z, b.z, t);
      for (let X = Math.floor((px - R) / CELL); X <= Math.floor((px + R) / CELL); X++) for (let Y = Math.floor((py - R) / CELL); Y <= Math.floor((py + R) / CELL); Y++) for (let Z = Math.floor((pz - R) / CELL); Z <= Math.floor((pz + R) / CELL); Z++) {
        const c = this.grid.get(this.key(X, Y, Z)); if (c) for (let k = 0; k < c.length; k++) { const s = c[k]; if (s.mark !== m) { s.mark = m; if (this.live(s)) out.push(s); } } } }
    return out;
  }
  live(s) { if (s.branch >= 0) { const b = this.branches[s.branch]; return b.alive && b.grow > 0.6; } if (s.kind === KIND.GROWN) return this.trees[s.tree].grow > s.u; return true; }
  static bend(t) { return t * t * (3 - t) * 0.5; }
  // 考慮彎曲後線段上的點
  segPoint(s, t, o = v()) {
    o.x = s.a.x + (s.b.x - s.a.x) * t; o.y = s.a.y + (s.b.y - s.a.y) * t; o.z = s.a.z + (s.b.z - s.a.z) * t;
    if (s.branch >= 0) { const b = this.branches[s.branch]; if (b.active) { const w = World.bend(s.t0 + (s.t1 - s.t0) * t); o.x += b.q.x * w; o.y += b.q.y * w; o.z += b.q.z * w; } } return o;
  }
  branchPoint(b, t) { const n = b.pts.length - 1, f = clamp(t) * n, i = Math.min(n - 1, f | 0), k = f - i, w = World.bend(t); return v(lerp(b.pts[i].x, b.pts[i + 1].x, k) + b.q.x * w, lerp(b.pts[i].y, b.pts[i + 1].y, k) + b.q.y * w, lerp(b.pts[i].z, b.pts[i + 1].z, k) + b.q.z * w); }
  podUpdate(time) { for (const p of this.pods) { const L = p.y1 - p.y0, T = L / p.sp, W = 5, cyc = 2 * (T + W); let t = (time + p.ph) % cyc, y, vy = 0; if (t < T) { y = p.y0 + t * p.sp; vy = p.sp; } else if (t < T + W) y = p.y1; else if (t < 2 * T + W) { y = p.y1 - (t - T - W) * p.sp; vy = -p.sp; } else y = p.y0; p.vy = vy; p.pos.x = Math.cos(p.a) * 33.6; p.pos.z = Math.sin(p.a) * 33.6; p.pos.y = y; } }
  // 站立面：回傳腳下 p 附近最高的支撐高度
  floorAt(x, y, z, up = 0.6) {
    let h = heightAt(x, z), type = 'soil', ref = null; if (h > y + 3) h = y - 999;
    for (const p of this.plats) { const dx = x - p.x, dz = z - p.z; if (p.y <= y + up && p.y > h && dx * dx + dz * dz < p.r * p.r) { h = p.y; type = 'soil'; ref = p; } }
    const r = Math.hypot(x, z); for (const a of this.annuli) if (a.y <= y + up && a.y > h && r > a.r0 - 0.4 && r < a.r1 + 0.3) { h = a.y; type = 'metal'; ref = a; }
    for (const p of this.pods) { const t = p.pos.y + p.h / 2, dx = x - p.pos.x, dz = z - p.pos.z; if (t <= y + up && t > h && dx * dx + dz * dz < p.r * p.r) { h = t; type = 'pod'; ref = p; } }
    return { h, type, ref };
  }
}
