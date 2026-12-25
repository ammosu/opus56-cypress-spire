// 自動玩家：只透過 sim.input 操作（和真人同一組按鍵），熟手與新手差在反應時間、瞄準誤差、會不會收繩。
import { v, cp, add, sub, mul, dot, len, dist, hlen, norm, clamp, lerp, RNG } from '../core/math.js';
import { KIND, TR, heightAt } from './world.js';
import { C, TOP_Y } from './config.js';

// 路線圖節點：可站／可掛的地方
export function buildNodes(sim, route = 'any') {
  const w = sim.world, N = [], push = (p, type, ref, anchor) => N.push({ id: N.length, p, type, ref, a: anchor || p });
  if (route !== 'tower') {
    for (const P of w.plats) { const n = P.type === 'pod' ? 5 : 10; for (let k = 0; k < n; k++) { const a = k / n * 6.283; push(v(P.x + Math.cos(a) * P.r, P.y + 1, P.z + Math.sin(a) * P.r), 'rim', P, v(P.x + Math.cos(a) * P.r, P.y - 0.2, P.z + Math.sin(a) * P.r)); } }
    for (const b of w.branches) if (b.kind === KIND.GROWN && b.r0 > 0.16) { const q = w.branchPoint(b, 0.5), s = b.pts; if (Math.abs(s[s.length - 1].y - s[0].y) < 0.6 * b.len) push(v(q.x, q.y + 1, q.z), 'grown', b, q); } // 母樹醒了才長出來的枝
    for (const b of w.branches) if (b.kind === KIND.LIMB && !b.leader && b.r0 > 0.17 && b.len > 3 && w.trees[b.tree].plat !== undefined) { const q = w.branchPoint(b, 0.55), s = b.pts, P = w.plats[w.trees[b.tree].plat]; if (q.y > P.y + 2.5 && Math.abs(s[s.length - 1].y - s[0].y) < 0.6 * b.len) push(v(q.x, q.y + 1, q.z), 'crown', b, q); } // 苗圃的樹枝：會彎，也藏得住
    for (const b of w.branches) if (b.kind === KIND.LIMB && !b.leader && b.r0 > 0.3 && w.trees[b.tree].id < w.nGround) { const q = w.branchPoint(b, 0.5); if (q.y > 9) push(v(q.x, q.y + 1, q.z), 'limb', b, q); }
  }
  for (const R of w.rings) { if (route === 'tree' && (R.type !== 'dock' || R.r0 > 40)) continue; const rr = R.r1; for (let k = 0; k < 24; k++) { const a = k / 24 * 6.283; push(v(Math.cos(a) * rr, R.y + 1, Math.sin(a) * rr), 'ring', R, v(Math.cos(a) * rr, R.y - 0.3, Math.sin(a) * rr)); } }
  // 導軌一段＝一個節點：鉤在下段（a），滑升後被拋到上面那道環（p）
  if (route !== 'tree') for (const r of w.rails) { const R = w.rings[r.to]; if (R.type !== 'ring') continue; for (const f of [0.12, 0.4]) push(v(Math.cos(r.a) * 33, R.y + 1, Math.sin(r.a) * 33), 'run', r, v(Math.cos(r.a) * 31.05, r.y0 + (r.y1 - r.y0) * f, Math.sin(r.a) * 31.05)); }
  return N;
}
export function findPath(sim, N, from, to, reach = 40, goalR = 14, maxIt = 5000) { // A*：視線檢查延到取出時才做
  const n = N.length, par = new Int32Array(n).fill(-1), done = new Uint8Array(n), heap = [], h = i => dist(N[i].p, to) * 0.95, cell = 20;
  if (!N.grid) { N.grid = new Map(); for (let i = 0; i < n; i++) { const q = N[i], k = key(q.type === 'run' ? q.a : q.p); let c = N.grid.get(k); if (!c) N.grid.set(k, c = []); c.push(i); } }
  function key(p, X = 0, Y = 0, Z = 0) { return (Math.floor(p.x / cell) + X + 50) * 1e6 + (Math.floor(p.y / cell) + Y + 50) * 1e3 + Math.floor(p.z / cell) + Z + 50; }
  const push = (f, i, g, pa) => { let k = heap.length; heap.push([f, i, g, pa]); while (k) { const q = (k - 1) >> 1; if (heap[q][0] <= heap[k][0]) break; [heap[q], heap[k]] = [heap[k], heap[q]]; k = q; } };
  const pop = () => { const t = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let k = 0; for (;;) { let m = k, a = 2 * k + 1, b = a + 1; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return t; };
  const eye = p => v(p.x, p.y + 0.8, p.z), expand = (p, g, pa) => { const hot = pa >= 0 ? (N[pa].type === 'run' || N[pa].type === 'ring' ? 38 : 0) : sim.exposure > 0.5 ? 95 : sim.exposure > 0.3 ? 38 : 0; for (let X = -2; X <= 2; X++) for (let Y = -1; Y <= 2; Y++) for (let Z = -2; Z <= 2; Z++) { const c = N.grid.get(key(p, X, Y, Z)); if (c) for (const i of c) { if (done[i]) continue; const q = N[i], run = q.type === 'run', d = dist(run ? q.a : q.p, p); if (q.type === 'grown' && q.ref.grow < 0.9) continue; if (d < reach && (d > 3 || run) && (run ? q.a.y > p.y + 1.5 : q.p.y > p.y - 12)) { const G = g + (run ? d * 0.5 + 24 : d + (q.type === 'crown' ? 4 : 9) + (q.type === 'ring' ? 12 : 0)) + (run || q.type === 'ring' ? hot : 0); // 連續待在塔上會被抓：衝一段就回樹這邊
        push(G + h(i), i, G, pa); } } } };
  expand(from, 0, -2); let it = 0; while (heap.length && it++ < maxIt * 20) { const [, i, g, pa] = pop(); if (done[i]) continue; if (!sim.los(eye(pa < 0 ? from : N[pa].p), N[i].a, null)) continue; done[i] = 1; par[i] = pa;
    if (dist(N[i].p, to) < goalR && N[i].type !== 'crown') { const path = []; let k = i; while (k >= 0) { path.unshift(N[k]); k = par[k]; } return path; } if (--maxIt < 0) return null; expand(N[i].p, g, i); }
  return null;
}

export class Bot {
  constructor(sim, o = {}) { this.sim = sim; this.o = { skill: 'expert', ending: 'forest', route: 'any', seed: 5, ...o }; const e = this.o.skill === 'expert'; this.react = e ? 0.12 : 0.42; this.err = e ? 0.015 : 0.09; this.rng = RNG(this.o.seed); this.nodes = buildNodes(sim, this.o.route); this.gi = 0; this.path = null; this.hand = 0; this.wait = 0.4; this.stuck = 0; this.log = []; this.yaw = 0; this.hold = 0; this.bad = new Set(); this.aim = v(0, 0.4, -1);
    const w = sim.world; this.goals = this.o.goals || (this.o.ending === 'forest' ? [...w.mothers.map(m => ({ p: m.pos, m })), { p: w.plant, end: true }] : [{ p: w.mothers[0].pos, m: w.mothers[0] }, { p: w.plant, end: true }]); this.best = 1e9; this.bestT = 0; this.replans = 0; }
  setAim(dir, h) { const k = 1 - Math.exp(-h * (this.o.skill === 'expert' ? 16 : 7)); this.aim = norm(add(this.aim, mul(sub(norm(dir), this.aim), k))); this.sim.input.aim = this.aim; }
  step(h) {
    const S = this.sim, I = S.input, p = S.p; I.act = false; if (S.finished) { I.hook[0] = I.hook[1] = false; I.mx = I.my = I.reel = 0; I.jump = false; return; }
    if (S.wakeT > 0 || S.mode === 'carried') { I.hook[0] = I.hook[1] = false; I.reel = I.mx = I.my = 0; this.path = null; return; }
    let G = this.goals[this.gi]; while (G && G.m && G.m.woke) { this.gi++; this.path = null; G = this.goals[this.gi]; this.bestT = S.time; this.best = 1e9; this.bad.clear(); } if (!G) return;
    this.wait -= h; I.jump = false; const D = dist(p, G.p); if (D < this.best - 2) { this.best = D; this.bestT = S.time; }
    if (this.hide(h, I)) return; const still = S.mode !== 'air'; const direct = D < 9 || (D < 26 && Math.abs(G.p.y + 0.9 - p.y) < 2.5);
    if (direct && still && S.mode === 'ground') { const d = sub(G.p, p); this.setAim(v(d.x, 0.1, d.z), h); I.mx = 0; I.my = hlen(d) > 1.5 ? 1 : 0; I.hook[0] = I.hook[1] = false; I.reel = 0; return; }
    if (!this.path || !this.path.length) { if (still || !this.path) { this.plan(G); if (!this.path || !this.path.length) return this.wander(G, h); } }
    if ((!this.path || !this.path.length) && this.o.route === 'tower' && p.y < 25 && S.mode === 'ground' && Math.hypot(p.x, p.z) > 42) { const d = v(-p.x, 0.1, -p.z); this.setAim(d, h); this.release(I); I.mx = 0; I.my = 1; this.wait = 0.3; if (S.v && len(S.v) < 1) I.jump = true; return; }
    if (!this.path || !this.path.length) return this.wander(G, h);
    // 往下一個節點
    let N = this.path[0]; if (dist(p, N.p) < 4.2 && still) { this.path.shift(); this.tNode = S.time; this.release(I); this.wait = this.react * (0.6 + this.rng()); return; }
    if (this.path.length > 1 && still && dist(p, this.path[1].p) < 30 && S.los(v(p.x, p.y + 0.7, p.z), this.path[1].a, null)) { this.path.shift(); N = this.path[0]; this.tNode = S.time; }
    if (this.tNode === undefined) this.tNode = S.time; if (S.time - this.tNode > 12) { this.bad.add(N.id); this.path = null; this.replans++; this.tNode = S.time; this.release(I); this.wait = 0.3; I.jump = true; return; }
    if (still && this.tooHot(S)) { this.path = null; this.release(I); return; }
    if (S.launch) this.shot = N; else if (this.shot && (still || S.attached())) { const q = this.shot; this.shot = null; if (!(still && dist(p, q.p) < 8)) { for (const n of this.nodes) if (n.ref === q.ref) this.bad.add(n.id); this.path = null; return; } } // 拋不上去：換一條軌
    if (S.launch) { this.release(I); I.mx = I.my = 0; this.tNode = S.time; this.setAim(v(-p.x, 6, -p.z), h); return; } // 被導軌拋起：等落到環上
    if (N.type === 'run' && still && dist(p, N.p) < 6) { this.path.shift(); return; }
    const A = N.a, o = v(p.x, p.y + 0.7, p.z), d = sub(A, o), dd = len(d), e = this.err; const r = S.ropes[this.hand];
    if (r.state === 'idle') { I.hook[this.hand] = false; I.reel = 0; const aimed = norm(add(norm(d), v((this.rng() - 0.5) * e, (this.rng() - 0.5) * e, (this.rng() - 0.5) * e))); this.setAim(aimed, h); I.my = dd > 6 && S.mode === 'air' ? 1 : 0; I.mx = 0;
      const ready = dot(this.aim, norm(d)) > (this.o.skill === 'expert' ? 0.9993 : 0.997); if (this.wait <= 0 && ready && S.cand && dist(S.cand.pos, A) < 5.5) { I.hook[this.hand] = true; this.hold = S.time; } else if (this.wait < -1.6) { this.tNode -= h * 4; I.my = 1; if (this.wait < -2.4) { I.jump = true; this.wait = 0.2; } if (dd < 12) { I.my = 1; } } }
    else if (r.state === 'attached') { this.setAim(d, h); I.hook[this.hand] = true; I.reel = 1; I.my = 1;       if (S.time - this.hold > 8.5) { this.swap(I); this.path = null; } }
    else { I.hook[this.hand] = true; }
    if (S.mode === 'trunk') { I.my = 1; this.trunkT = (this.trunkT || 0) + h; if (this.trunkT > 1.4) { I.jump = true; this.trunkT = 0; } }
  }
  // 警報響了：到最近的苗圃樹下，等白條退掉
  hide(h, I) { const S = this.sim, p = S.p, w = S.world; if (!this.hid) { if (!(S.drones.alarm || S.exposure > 0.8) || S.mode !== 'ground' || this.o.route === 'tower') return false; const f = S.floor && S.floor.ref; if (!f || f.id === undefined || !w.plats[f.id] || w.plats[f.id] !== f) return false; let b = null; for (const t of w.trees) if (t.plat === f.id) { const d = Math.hypot(t.x - p.x, t.z - p.z); if (!b || d < b.d) b = { d, t }; } if (!b) return false; this.hid = { t: b.t, at: S.time }; }
    const t = this.hid.t, d = v(t.x - p.x, 0.1, t.z - p.z); if (S.exposure < 0.25 || S.time - this.hid.at > 7 || S.mode !== 'ground') { this.hid = null; this.path = null; this.bestT = S.time; return false; } this.release(I); this.setAim(d, h); I.mx = 0; I.my = hlen(d) > 2.6 ? 1 : 0; return true; }
  tooHot(S) { const N = this.path && this.path[0]; if (this.o.route === 'tower' || !N || (N.type !== 'run' && N.type !== 'ring') || S.exposure < 0.5 || S.time < (this.hotT || 0)) return false; this.hotT = S.time + 5; this.nextPlan = 0; return true; } // 白條過半還要往塔上走：改走樹那邊
  swap(I) { this.release(I); this.hand = 1 - this.hand; this.wait = this.react; }
  release(I) { I.hook[0] = I.hook[1] = false; I.reel = 0; }
  plan(G) { const S = this.sim, p = S.p; if (S.time < (this.nextPlan || 0)) return; this.nextPlan = S.time + 1.5; const nodes = this.bad.size ? this.nodes.filter(n => !this.bad.has(n.id)).map((n, i) => ({ ...n, oid: n.id, id: i })) : this.nodes; this.path = findPath(S, nodes, p, G.p, 46, G.m && G.m.i ? 19 : 12); if ((!this.path || !this.path.length) && G.p.y > p.y + 50) { let b = null; for (const n of nodes) { if (n.p.y < p.y + 30 || n.p.y > p.y + 75) continue; const e = Math.hypot(n.p.x - p.x, n.p.z - p.z); if (!b || e < b.e) b = { e, n }; } if (b) this.path = findPath(S, nodes, p, b.n.p, 46, 8); } if (this.path) for (const n of this.path) if (n.oid !== undefined) n.id = n.oid; this.tNode = S.time; this.planned = (this.planned || 0) + 1; }
  // 找不到路線時：朝目標擺盪
  wander(G, h) { this.swing(G.p, h); this.wander_ = (this.wander_ || 0) + h; if (this.wander_ > 3) { this.wander_ = 0; if (this.bad.size > 40) this.bad.clear(); this.path = undefined; } }
  // 繞著塔在林間一直盪
  roam(h, R = 92) { const p = this.sim.p, a = Math.atan2(p.z, p.x) + 0.45; this.swing(v(Math.cos(a) * R, 0, Math.sin(a) * R), h); }
  // 純擺盪：新手與熟手共用。看前方上空有吸附標記就按住，盪過最低點往上時放手，換手
  swing(target, h, pitch = 0.55) {
    const S = this.sim, I = S.input, p = S.p, d = sub(target, p), f = norm(v(d.x, 0, d.z)), r = S.ropes[this.hand]; I.mx = 0; I.my = 1; this.wait -= h; I.jump = false; I.reel = 0;
    if (this.jit === undefined || this.rng() < h * 2) this.jit = [(this.rng() - 0.5) * this.err * 3, (this.rng() - 0.5) * this.err * 3]; const a = v(f.x - f.z * this.jit[0], pitch + this.jit[1] + (p.y - (S.world.floorAt(p.x, p.y, p.z).h) < 9 ? 0.15 : 0), f.z + f.x * this.jit[0]); this.setAim(a, h);
    if (r.state === 'idle') { I.hook[this.hand] = false; if (this.wait <= 0) { if (S.cand) { I.hook[this.hand] = true; this.hold = S.time; } else { this.scan = (this.scan || 0) + h; if (this.scan > 0.5) { pitch = 0.2 + this.rng() * 1.4; this.setAim(v(f.x + (this.rng() - 0.5), pitch, f.z + (this.rng() - 0.5)), 0.2); if (this.scan > 1.2) { I.hook[this.hand] = true; this.scan = 0; } } } } if (S.mode === 'trunk' || S.mode === 'perch') { this.per = (this.per || 0) + h; if (this.per > 0.7) { I.jump = true; this.per = 0; } } }
    else if (r.state === 'attached') { I.hook[this.hand] = true; const age = S.time - this.hold, A = S.anchor(r), past = dot(sub(p, A), f), up = S.v.y > 0.5; if (S.mode !== 'air' && age > 0.3) { I.reel = 1; } if ((up && past > r.L * 0.38 && age > 0.5) || age > 4.2 || (up && age > 0.7 && S.v.y < 1.5 && p.y > A.y - 3)) { this.swap(I); } }
    else I.hook[this.hand] = true;
  }
}
