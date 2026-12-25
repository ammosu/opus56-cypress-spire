// 檜木樣板：樹幹折線＋主枝折線。模擬與畫面共用同一份，所以看到的枝就是抓得到的枝。
import { RNG, v, lerp, clamp } from '../core/math.js';
export const KIND = { TRUNK: 0, LIMB: 1, THIN: 2, DEAD: 3, ROOT: 4, RAIL: 5, RING: 6, ARM: 7, CABLE: 8, POD: 9, GROWN: 10 };

// 枝條折線四點；先略揚、再平展、末端微垂（檜木的分層平枝）
function branchPts(rng, x, y, z, az, len, rise, droop) {
  const c = Math.cos(az), s = Math.sin(az), k = rng.range(-0.16, 0.16), pts = [];
  for (let i = 0; i < 5; i++) {
    const t = i / 4, r = t * len, side = Math.sin(t * 2.2) * k * len * 0.5;
    pts.push(v(x + c * r - s * side, y + len * (rise * Math.sin(t * 1.9) - droop * t * t * t), z + s * r + c * side));
  }
  return pts;
}
function giant(id, seed, H, dbh, o = {}) {
  const rng = RNG(seed), R = dbh / 2, trunk = [], ys = [0, 0.028, 0.075, 0.17, 0.29, 0.42, 0.55, 0.68, 0.8, 0.9, 1], n = ys.length - 1, bx = rng.range(-1, 1), bz = rng.range(-1, 1);
  for (let i = 0; i <= n; i++) {
    const t = ys[i], y = t * H; let r = R * (0.985 * Math.pow(1 - t, 0.8) + 0.012); r *= 1 + 0.26 * Math.exp(-y / (dbh * 0.42));
    trunk.push({ x: Math.sin(t * 3.1) * bx * H * 0.012, y, z: Math.sin(t * 2.3 + 1) * bz * H * 0.012 - Math.sin(1) * bz * H * 0.012, r });
  }
  const at = h => { const q = clamp(h / H); let i = 0; while (i < n - 1 && q > ys[i + 1]) i++; const k = clamp((q - ys[i]) / (ys[i + 1] - ys[i])), a = trunk[i], b = trunk[i + 1]; return { x: lerp(a.x, b.x, k), z: lerp(a.z, b.z, k), r: lerp(a.r, b.r, k) }; };
  const br = [], N = o.limbs || 34, first = o.first || 0.17; let az = rng() * 6.283;
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1), h = H * lerp(first, 0.965, Math.pow(u, 0.88)) + rng.range(-0.5, 0.5); az += 2.39996 + rng.range(-0.35, 0.35);
    // 樹冠輪廓：中段最寬，頂部收成平頂；老樹不規則
    const prof = u < 0.3 ? lerp(0.78, 1, u / 0.3) : lerp(1, 0.3, Math.pow((u - 0.3) / 0.7, 1.6));
    const p = at(h), len = (o.spread || H * 0.24) * prof * rng.range(0.68, 1.15);
    const q = rng(); let kind = KIND.LIMB, r0 = clamp(len * 0.03 * rng.range(0.8, 1.35), 0.07, 0.62);
    if (q < 0.15 && u < 0.7) kind = KIND.DEAD; else if (r0 < 0.27) kind = KIND.THIN;
    if (kind === KIND.DEAD) r0 = clamp(r0 * 0.75, 0.1, 0.26);
    br.push({ h, az, len, r0, r1: r0 * 0.28, kind, seed: seed * 131 + i, u, pts: branchPts(rng, p.x, h, p.z, az, len + p.r * 0.6, kind === KIND.DEAD ? 0.12 : 0.16, kind === KIND.DEAD ? 0.05 : 0.17) });
  }
  for (let i = 0; i < 6; i++) { // 平頂的樹冠：頂端幾根短枝往上收
    const h = H * (0.93 + i * 0.011), p = at(h), a = az + i * 2.4, len = H * rng.range(0.05, 0.085); br.push({ h, az: a, len, r0: 0.11, r1: 0.04, kind: KIND.THIN, seed: seed * 59 + i, u: 0.97, pts: branchPts(rng, p.x, h, p.z, a, len, 0.55, 0.05) }); }
  if (o.leaders) for (let i = 0; i < o.leaders; i++) { // 分叉的副主幹
    const h = H * rng.range(0.42, 0.6), p = at(h), a = rng() * 6.283, L = H * rng.range(0.26, 0.34), pts = [];
    for (let j = 0; j < 5; j++) { const t = j / 4, out = Math.sin(t * 1.5) * L * 0.3; pts.push(v(p.x + Math.cos(a) * out, h + t * L * 0.95, p.z + Math.sin(a) * out)); }
    br.push({ h, az: a, len: L, r0: p.r * 0.5, r1: 0.12, kind: KIND.LIMB, leader: true, seed: seed * 77 + i, u: 0.6, pts });
  }
  return { id, H, dbh, trunk, branches: br, planter: !!o.planter, at };
}
let cache;
export function templates() {
  if (cache) return cache;
  cache = [
    giant(0, 11, 92, 8.4, { limbs: 46, first: 0.14, spread: 20, leaders: 2 }), // 神木
    giant(1, 23, 58, 5.2, { leaders: 1 }), giant(2, 37, 62, 6.2, { leaders: 2 }), giant(3, 41, 52, 4.2, {}), giant(4, 59, 64, 5.0, { leaders: 1 }),
    giant(5, 67, 31, 2.1, { limbs: 24, first: 0.16, spread: 9, planter: true }), giant(6, 71, 26, 1.7, { limbs: 21, first: 0.14, spread: 8.4, planter: true }),
    giant(7, 83, 36, 2.6, { limbs: 26, first: 0.15, spread: 10, leaders: 1, planter: true }),
    giant(8, 97, 40, 4.6, { limbs: 30, first: 0.16, spread: 14, leaders: 2, planter: true }), // 苗圃上的母樹
  ];
  return cache;
}
// 攀附在塔壁上的活根與新枝（母樹喚醒後才長出來）。座標直接是世界座標。
export function vineTemplate(id, seed, ang, y0, y1, R = 30, turns = 0.5) {
  const rng = RNG(seed), trunk = [], n = 26, H = y1 - y0;
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = ang + (t - 0.12) * turns * 6.283 + Math.sin(t * 9) * 0.08, r = lerp(1.5, 0.5, t);
    trunk.push({ x: Math.cos(a) * (R + r * 0.8), y: y0 + t * H, z: Math.sin(a) * (R + r * 0.8), r, a });
  }
  const br = [], N = Math.min(118, Math.round(H / 1.75));
  for (let i = 0; i < N; i++) {
    const t = (i + 0.5) / N, f = t * n, j = Math.min(n - 1, f | 0), k = f - j, a = lerp(trunk[j].a, trunk[j + 1].a, k) + rng.range(-0.05, 0.05), y = y0 + t * H;
    const len = rng.range(6.5, 13.5), az = a + rng.range(0.15, 0.75) * (i % 2 ? 1 : -1), r0 = rng.range(0.27, 0.42);
    br.push({ h: y, az, len, r0, r1: 0.09, kind: KIND.LIMB, grown: true, seed: seed * 91 + i, u: 0.3, pts: branchPts(rng, Math.cos(a) * R, y, Math.sin(a) * R, az, len, 0.2, 0.1) });
  }
  return { id, H, dbh: 1.6, trunk, branches: br, vine: true };
}
