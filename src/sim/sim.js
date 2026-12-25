// 遊戲模擬核心：固定時間步 1/120 s，物理再細分 2 次。不碰畫面，只丟事件。
import { v, cp, set, copy, add, sub, mul, mad, dot, cross, len, dist, hlen, norm, lerp, clamp, smooth, approach, raySeg, RNG } from '../core/math.js';
import { World, KIND, TR, heightAt } from './world.js';
import { C, layerAt, LAYERS, TOP_Y } from './config.js';
import { Drones } from './drones.js';
const _rs = { s: 0, t: 0, d2: 0 }, UP = v(0, 1, 0);
export const FOOT = 0.92;
const isTree = k => k <= KIND.ROOT || k === KIND.GROWN;

export const WAKE = 5.4; // 喚醒鏡頭的秒數
export const vineGrow = t => { const u = clamp((t - 0.5) / 4.3); return u * (0.5 + 0.5 * u * (3 - 2 * u)); }; // 活根長出的比例；鏡頭也用同一條曲線跟尖端
export class Sim {
  constructor(opts = {}) {
    this.world = opts.world || new World(opts.seed || 7); this.opts = { wind: 1, detect: 1, snap: 1, assist: 1, mode: 'story', ...opts };
    this.rng = RNG(99); this.events = []; this.acc = 0; this.near = []; this.ropeSegs = []; this.pickSegs = []; this.activeBr = new Set();
    this.input = { mx: 0, my: 0, aim: v(0, 0, -1), hook: [false, false], jump: false, reel: 0, act: false };
    this.drones = new Drones(this); this.reset();
  }
  ev(type, o = {}) { this.events.push({ type, t: this.time, ...o }); if (this.events.length > 400) this.events.shift(); }
  reset() {
    if (this.born) { for (const k of Object.keys(this)) if (!this.born.has(k)) delete this[k]; } /* 遊玩中才冒出來的欄位（noPerch、noRescue、homeT… 都是時間戳記）不清掉，重來後會有好幾分鐘站不上枝頭、墜落沒有自動繩 */
    const w = this.world; this.time = 0; this.clock = 0; this.p = cp(w.start); this.p.y += FOOT; this.v = v(); this.mode = 'ground'; this.stats = { swings: 0, trees: 0, maxV: 0, falls: 0, caught: 0, broke: 0, dist: 0, peak: this.p.y, layerT: [0, 0, 0, 0, 0], sumV: 0, nV: 0, wraps: 0, rescues: 0 };
    this.ropes = [0, 1].map(side => ({ side, state: 'idle', seg: null, pod: null, t: 0, off: v(), L: 0, wraps: [], hook: cp(this.p), age: 0, cool: 0, T: 0, taut: false, rescue: false }));
    this.prev = { hook: [false, false], jump: false }; this.buf = { jump: 0, hook: [0, 0] }; this.coyote = 0; this.wall = null; this.perch = null; this.fallFrom = this.p.y; this.safe = cp(this.p); this.safeT = 0; this.check = cp(this.p);
    this.exposure = 0; this.cover = 0; this.fog = 0; this.launch = null; this.woke = 0; this.finished = null; this.finishT = 0; this.wakeT = 0; this.wakeI = -1; this.lastTree = -1; this.wind = v(); this.cand = null; this.recTimer = 0; this.ghost = []; this.airT = 0; this.steps = 0; this.contact = 0; this.ride = null; this.landT = 0; this.hang = 0; this.freeT = 0; this.dropTop = undefined; this.prefer = null;
    for (const b of w.branches) { b.alive = true; b.active = false; set(b.q, 0, 0, 0); set(b.qd, 0, 0, 0); b.dmg = 0; if (b.kind === KIND.GROWN) b.grow = 0; } this.activeBr.clear(); this.brokenList = [];
    for (const m of w.mothers) { m.woke = false; m.t = 0; if (m.vine) m.vine.grow = 0; } const last = w.trees.find(t => t.vine === 4); last.grow = 0; w.podUpdate(0); this.drones.reset();
    this.dirty = true; this.born ||= new Set([...Object.keys(this), 'born']);
  }
  // —— 傳送（截圖與測試用）
  teleport(p, vel) { this.launch = null; copy(this.p, p); this.v = vel ? cp(vel) : v(); for (const r of this.ropes) this.detach(r, true); this.mode = 'air'; this.perch = null; this.wall = null; this.fallFrom = p.y; this.safe = cp(p); this.freeT = 0; this.dropTop = p.y; }
  wake(i, instant) { const m = this.world.mothers[i]; if (!m || m.woke) return; m.woke = true; m.t = instant ? 99 : 0; this.woke++; if (instant) this.growVine(m.vine, 1); this.check = cp(this.p); this.ev('wake', { i, pos: cp(m.pos) }); }
  growVine(tr, g) { tr.grow = g; const n = this.world.tpl[tr.tpl].branches.length; for (let k = 0; k < n; k++) { const b = this.world.branches[tr.br0 + k]; b.grow = clamp((g - Math.min(k / n, 0.88)) / 0.12); /* 幹到了枝才長，不然會有枝飄在空中 */ } this.dirty = true; }

  // 外部呼叫：任意 dt，內部走固定步
  advance(dt) { this.acc += Math.min(dt, 0.25); let n = 0; while (this.acc >= C.H - 1e-9) { this.step(C.H); this.acc -= C.H; if (++n > 40) { this.acc = 0; break; } } return n; }

  step(h) {
    const w = this.world, I = this.input, p = this.p, V = this.v; this.time += h; this.steps++; w.podUpdate(this.time);
    if (!this.finished) { this.clock += h; }
    if (this.wakeT > 0) this.wakeT -= h;
    for (const m of w.mothers) if (m.woke && m.t < 9) { m.t += h; if (m.vine && this.steps % 4 === 0) { this.growVine(m.vine, vineGrow(m.t)); } }
    if (this.finished) { this.finishT += h; const last = w.trees.find(t => t.vine === 4), full = this.finished === 'forest' ? 1 : 0.12; if (this.steps % 4 === 0) this.growVine(last, Math.min(full, this.finishT / 11)); }
    // 風：雲上層有明顯陣風週期
    const L = layerAt(p.y), W = LAYERS[L].wind * this.opts.wind, gust = Math.pow(0.5 + 0.5 * Math.sin(this.time * 0.55 + p.x * 0.01), 3), wa = 0.7 + Math.sin(this.time * 0.031) * 0.8;
    set(this.wind, Math.cos(wa) * W * (0.25 + gust), 0, Math.sin(wa) * W * (0.25 + gust)); this.gust = gust * W; this.stats.layerT[L] += h;
    // 輸入邊緣與緩衝
    if (I.jump && !this.prev.jump) this.buf.jump = C.buffer; else if (this.mode !== 'mantle') this.buf.jump -= h; this.prev.jump = I.jump;
    const locked = this.finished || this.mode === 'carried' || this.wakeT > 0;
    const Rr = Math.hypot(p.x, p.z); if (Rr > C.edge) { const nx = p.x / Rr, nz = p.z / Rr, vo = V.x * nx + V.z * nz, e = clamp((Rr - C.edge) / 25); if (vo > 0) { const q = Math.min(1, e * h * 30); V.x -= nx * vo * q; V.z -= nz * vo * q; } if (this.mode === 'air') { V.x -= nx * 9 * e * h; V.z -= nz * 9 * e * h; } if (e > 0.25 && !(this.edgeT > this.time)) { this.edgeT = this.time + 12; this.ev('edge'); } } // 森林邊緣：霧濃坡陡，走不出去
    if (this.steps % 2 === 0) { const h0 = this.mode === 'air' && this.ropes.find(r => r.state === 'attached' && !r.rescue && r.age > 0.2); this.exc = h0 ? this.anchor(h0) : null; this.cand = locked ? null : this.pick(I.aim, C.aimCone); if (this.exc && !this.cand && !locked) { this.exc = null; this.cand = this.pick(I.aim, C.aimCone); } this.exc = null; } // 掛著時準星找「下一個」，不吸在自己這根上
    for (let k = 0; k < 2; k++) { const R = this.ropes; if (R[k].rescue && R[k].state === 'attached' && R[k].age > 0.3 && I.hook[k] && !this.prev.hook[k] && !locked && this.cand && R[1 - k].state === 'idle') { const a = R[k], b = R[1 - k]; R[k] = b; R[1 - k] = a; a.side = 1 - k; b.side = k; b.cool = 0; } } // 被自動繩接住時按鉤：自動繩換到另一隻手，這隻手照常射向準星
    for (const r of this.ropes) { r.age += h; r.cool -= h; const k = r.side, down = I.hook[k] && !locked;
      if (down && !this.prev.hook[k]) this.buf.hook[k] = 0.3; else this.buf.hook[k] -= h; if (!down) this.buf.hook[k] = 0;
      if (this.buf.hook[k] > 0 && r.state === 'idle' && r.cool <= 0) this.fire(r);
      if (!down && !r.rescue && (r.state === 'attached' || r.state === 'fly')) this.release(r); if (r.rescue && r.state === 'attached' && r.age > 0.7 && this.v.y > -9) { if (down) r.rescue = false; else if ((r.age > 2.6 && this.p.y < 14) || this.buf.jump > 0 || /* 高處不會自己鬆開，不然會連環墜落 */ this.ropes[1 - k].state === 'attached') { r.rescue = false; this.release(r); this.noRescue = this.time + 0.5; } }
      this.prev.hook[k] = down; }
    for (const r of this.ropes) if (r.state === 'fly') this.flyHook(r, h);
    const steps = C.SUB, hh = h / steps;
    if (this.steps % 4 === 0 || this.near.length === 0) w.near(p, 7, this.near);
    if (this.steps % 3 === 0) this.updateCover();
    this.contact = 0;
    for (let i = 0; i < steps; i++) this.sub(hh, locked);
    this.after(h, locked); if (this.opts.detect) this.drones.step(h);
  }

  attached() { return this.ropes[0].state === 'attached' || this.ropes[1].state === 'attached'; }
  anchor(r, o = v()) { if (r.pod) { return add(r.pod.pos, r.off); } this.world.segPoint(r.seg, r.t, o); o.x += r.off.x; o.y += r.off.y; o.z += r.off.z; return o; }

  // 找抓點：錐內最合適的線段。寬容吸附，但看得見才算
  pick(dir, cone, filter) {
    const w = this.world, o = v(this.p.x, this.p.y + 0.7, this.p.z), R = C.range, segs = w.near(this.p, R, this.pickSegs), best = [];
    const d0 = norm(dir), tmp = v();
    const consider = (seg, pod, a, b, ra, rb, kind) => {
      raySeg(o, d0, R, a, b, _rs); let t = _rs.t; if (seg && seg.branch >= 0) t = clamp(t, seg.t0 === 0 ? 0.55 : 0.02, 0.97); const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t, r = ra + (rb - ra) * t;
      const dx = x - o.x, dy = y - o.y, dz = z - o.z, D = Math.hypot(dx, dy, dz); if (D > R || D < 2.5) return; const c = (dx * d0.x + dy * d0.y + dz * d0.z) / D; if (c <= 0) return;
      const ang = Math.max(0, Math.acos(Math.min(1, c)) - Math.asin(Math.min(0.99, r / D))); if (ang > cone) return;
      let sc = ang / cone + 0.22 * Math.abs(D - 20) / 20 + (y < this.p.y + 3 ? 0.55 : 0); if (kind === KIND.DEAD) sc += 0.22; if (kind === KIND.THIN) sc += 0.05; if (kind === KIND.TRUNK) sc += 0.12; if (kind === KIND.CABLE) sc += 0.05; if (ang < 0.012) sc -= 0.35; if (this.exc && !filter && Math.hypot(x - this.exc.x, y - this.exc.y, z - this.exc.z) < 7) return; if (this.prefer && !filter && Math.hypot(x - this.prefer.x, y - this.prefer.y, z - this.prefer.z) < 3.4) sc -= 1.2; if (filter) { const f = filter(kind, x, y, z, seg); if (f === false) return; sc += f || 0; }
      if (best.length < 7 || sc < best[best.length - 1].sc) { best.push({ sc, seg, pod, t, x, y, z, r, kind, D }); best.sort((m, n) => m.sc - n.sc); if (best.length > 7) best.pop(); } };
    for (const s of segs) { if (s.kind === KIND.TRUNK && s.rb < 0.05) continue; consider(s, null, s.a, s.b, s.ra, s.rb, s.kind); }
    for (const P of w.pods) if (dist(P.pos, this.p) < R + 5) consider(null, P, v(P.pos.x, P.pos.y - P.h / 2, P.pos.z), v(P.pos.x, P.pos.y + P.h / 2, P.pos.z), P.r, P.r, KIND.POD);
    for (const b of best) { // 表面點朝向玩家
      const n = v(o.x - b.x, (o.y - b.y) * 0.3, o.z - b.z); if (b.kind === KIND.TRUNK || b.kind === KIND.POD || b.kind === KIND.GROWN) n.y = 0; const nn = norm(n); b.off = mul(nn, b.r * 0.97); b.pos = add(v(b.x, b.y, b.z), b.off);
      if (this.los(o, b.pos, b.seg)) return b; }
    return null;
  }
  los(a, b, skip) {
    const d = sub(b, a), D = len(d); if (D < 1) return true; const n = mul(d, 1 / D), segs = this.world.along(a, b, 1, this._los || (this._los = []));
    if (this.hitTower(a, n, D - 0.6)) return false;
    for (const s of segs) { if (s === skip || (s.kind !== KIND.TRUNK && s.kind !== KIND.ARM && s.kind !== KIND.LIMB)) continue; if (s.kind === KIND.LIMB && s.ra < 0.35) continue; if (skip && skip.tree >= 0 && s.tree === skip.tree && s.kind !== KIND.TRUNK) continue;
      raySeg(a, n, D, s.a, s.b, _rs); const r = s.ra + (s.rb - s.ra) * _rs.t; if (_rs.d2 < r * r * 0.8 && _rs.s > 1 && _rs.s < D - Math.max(1.2, r * 1.6)) return false; }
    for (const P of this.world.plats) { if ((a.y - P.y) * (b.y - P.y) < 0) { const t = (P.y - a.y) / (b.y - a.y), x = a.x + (b.x - a.x) * t - P.x, z = a.z + (b.z - a.z) * t - P.z; if (x * x + z * z < (P.r - 0.7) ** 2) return false; } }
    for (const P of this.world.annuli) { if ((a.y - P.y) * (b.y - P.y) < 0) { const t = (P.y - a.y) / (b.y - a.y), x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, r = Math.hypot(x, z); if (r > P.r0 + 0.5 && r < P.r1 - 0.6) return false; } }
    return true;
  }
  hitTower(a, n, D) { const A = n.x * n.x + n.z * n.z; if (A < 1e-6) return false; const B = a.x * n.x + a.z * n.z, Q = a.x * a.x + a.z * a.z - (TR - 0.3) ** 2, d = B * B - A * Q; if (d < 0) return false; const t = (-B - Math.sqrt(d)) / A; return t > 0.2 && t < D; }

  fire(r) {
    let c = this.cand; if (this.opts.assist && !c) c = this.pick(this.input.aim, C.aimWide); const other = this.ropes[1 - r.side];
    if (!c) { if (r.age > 0.35) { r.age = 0; const o = v(this.p.x, this.p.y + 0.7, this.p.z); this.ev(this.hitTower(o, norm(this.input.aim), C.range) ? 'slip' : 'miss', { side: r.side, dir: norm(this.input.aim) }); } return; }
    if (other.state !== 'idle' && other.seg && c.seg === other.seg && Math.abs(c.t - other.t) < 0.2) { const c2 = this.pick(this.input.aim, C.aimWide, (k, x, y, z) => Math.hypot(x - c.x, y - c.y, z - c.z) < 5 ? false : 0); if (c2) c = c2; }
    r.state = 'fly'; r.age = 0; r.seg = c.seg; r.pod = c.pod; r.t = c.t; r.off = cp(c.off); if (c.pod) r.off = sub(c.pos, c.pod.pos); r.kind = c.kind; r.hook = cp(this.p); r.wraps = []; r.rescue = false; r.slide = 0; r.L = c.D; this.buf.hook[r.side] = 0;
    this.ev('fire', { side: r.side, pos: cp(this.p) });
  }
  flyHook(r, h) {
    const a = this.anchor(r), d = sub(a, r.hook), D = len(d), s = C.hookSpeed * h; if (r.seg && !this.world.live(r.seg)) { this.detach(r); return; }
    if (D <= s) { r.state = 'attached'; copy(r.hook, a); r.age = 0; r.reeled = 0; r.brT = 0; const dd = dist(a, this.p); r.L = Math.max(C.minLen, dd); r.snapTo = this.opts.snap && a.y > this.p.y + 2 ? r.L * C.snapIn : r.L;
      // 掃過最低點不要擦地：必要時多收一點
      if (this.opts.snap && a.y > this.p.y) { const fl = this.world.floorAt(this.p.x, this.p.y, this.p.z).h, lim = a.y - fl - FOOT - 1.6; if (lim > 4 && r.snapTo > lim) r.snapTo = Math.max(lim, r.L * 0.72); }
      const tr = r.seg ? r.seg.tree : -1; this.stats.swings++; if (tr >= 0 && tr !== this.lastTree && isTree(r.kind)) { this.stats.trees++; this.lastTree = tr; } this.fallFrom = this.p.y;
      this.ev('attach', { side: r.side, pos: cp(a), kind: r.kind, branch: r.seg ? r.seg.branch : -1, speed: len(this.v) }); if (r.seg && r.seg.branch >= 0) this.wakeBranch(this.world.branches[r.seg.branch]); }
    else mad(r.hook, d, s / D);
  }
  wakeBranch(b) { b.active = true; this.activeBr.add(b); }
  detach(r, quiet) { if (r.state === 'idle') return; r.state = 'idle'; r.wraps = []; r.cool = 0.06; r.T = 0; r.taut = false; r.rescue = false; if (!quiet) this.ev('detach', { side: r.side }); }
  release(r) {
    const was = r.state === 'attached', taut = r.T > 100 || r.age > 0.4, a = was ? this.anchor(r) : null; const kind = r.kind, br = was && r.seg && r.seg.branch >= 0 ? this.world.branches[r.seg.branch] : null; this.detach(r, true); if (!was) return;
    if (kind === KIND.RAIL && r.slide > 9) { this.railLaunch(r); return; }
    let q = 0, spring = 0; if (taut && !this.attached() && this.mode === 'air') { // 放手：上升段放手給獎勵，最高點前後最好
      const sp = len(this.v), rd = norm(sub(a, this.p)), up = this.v.y > -1 && sp > 5; q = up ? this.relQ(rd.y) : 0; const boost = (this.buf.jump > 0 || this.input.jump ? 1.25 : 0.8) * (isTree(kind) ? 1 : 0.6); // 塔是硬的，放手沒有回彈
      if (br && up && this.opts.assist) { const Q = len(br.q) * World.bend(r.seg.t0 + (r.seg.t1 - r.seg.t0) * r.t); spring = clamp(Q * C.spring, 0, C.springMax) * q; if (spring > 0.3) { const e = norm(br.q), hv = hlen(this.v) || 1; this.v.y += spring * clamp(0.55 - e.y * 0.3, 0.3, 0.85); this.v.x += this.v.x / hv * spring * 0.6; this.v.z += this.v.z / hv * spring * 0.6; } } // 彎枝彈回，最後一扯把人甩出去
      if (up && this.opts.assist) { this.v.y += C.releaseUp * q * boost; const hd = hlen(this.v); if (hd > 1) { this.v.x += this.v.x / hd * C.releaseFwd * q * boost; this.v.z += this.v.z / hd * C.releaseFwd * q * boost; } this.buf.jump = 0; } }
    this.fallFrom = this.p.y; this.airT = 0; if (spring > (this.stats.spring || 0)) { this.stats.spring = spring; this.stats.springT = this.time; } this.ev('release', { side: r.side, q, kind, spring, pos: a, branch: br ? br.id : -1, speed: len(this.v), nice: q > 0.9 && len(this.v) > 9 });
  }
  relQ(c) { const k = 1 - c; return clamp(0.4 + 0.6 * smooth(0.12, 0.3, k) * (1 - 0.6 * smooth(0.55, 0.95, k))); } // 繩與鉛直夾 46～63 度放手最好（又高又遠）

  // 一次物理細分
  sub(h, locked) {
    const w = this.world, p = this.p, V = this.v, I = this.input, m = C.mass; let ax = 0, ay = -C.g, az = 0;
    if (this.mode === 'carried' || (this.finished && this.mode === 'ground')) { return; } if (this.mode === 'mantle') { this.mantleStep(h); this.stepBranches(h); return; }
    const fw = norm(v(I.aim.x, 0, I.aim.z)), rt = v(-fw.z, 0, fw.x), mx = locked ? 0 : I.mx, my = locked ? 0 : I.my, wish = v(fw.x * my + rt.x * mx, 0, fw.z * my + rt.z * mx), wl = Math.min(1, hlen(wish)); if (wl > 0.01) { const k = 1 / hlen(wish); wish.x *= k; wish.z *= k; }
    const sp = len(V); let roped = false;
    // 風與空氣阻力
    const cov = 1 - this.cover * 0.8; ax += this.wind.x * cov; az += this.wind.z * cov;
    const dr = C.drag * sp + (sp > 32 ? (sp - 32) * 0.09 : 0); ax -= V.x * dr; ay -= V.y * dr; az -= V.z * dr;
    // 繩
    const F = v();
    for (const r of this.ropes) if (r.state === 'attached') {
      const a = this.anchor(r); if ((r.seg && !w.live(r.seg))) { this.detach(r); continue; }
      copy(r.hook, a); let last = r.wraps.length ? r.wraps[r.wraps.length - 1].p : a, fixed = 0; let q = a; for (const k of r.wraps) { fixed += dist(q, k.p); q = k.p; }
      if (r.age < C.snapTime * 2 && r.L > r.snapTo && r.T < C.reelForce) r.L = Math.max(r.snapTo, r.L - Math.min(C.snapRate, (dist(a, p) * (1 - C.snapIn) + 1) / C.snapTime) * h);
      let reel = locked ? 0 : I.reel; if (r.rescue && r.age < 0.9) reel = 0;
      if (this.opts.snap && !r.rescue && r.age > 0.08 && !r.wraps.length && (this.mode === 'ground' || this.mode === 'air') && a.y > p.y + 5) { // 貼地時自動收到「弧底不碰地」的長度，掛上就被提起來
        if (this.steps % 4 === 0) this.floorY = w.floorAt(p.x, p.y, p.z).h; const cl = p.y - FOOT - this.floorY, lim = Math.max(5, a.y - this.floorY - FOOT - 1.8); if (cl < 5 && cl > -1 && r.L > lim && I.reel >= 0 && r.T < C.reelForce * 1.3) r.L = Math.max(lim, r.L - C.lift * h * (1 - 0.6 * smooth(1.5, 5, cl))); }
      if (reel > 0) { if (r.kind === KIND.RAIL) this.slideRail(r, h, reel); const lim = r.kind === KIND.RAIL ? 4.5 : C.minLen; if (r.L > lim && r.T < C.reelForce * 2.1) { const dl = (C.reel + (r.kind === KIND.RAIL ? 2 : C.reelSwing * smooth(6, 17, sp))) * reel * h * clamp(1.4 - r.T / (C.reelForce * 2.1)); r.L = Math.max(lim, r.L - dl); r.reeled += dl; } }
      else { if (r.slide) r.slide = Math.max(0, r.slide - 30 * h); if (reel < 0) r.L = Math.min(C.maxLen, r.L - C.payout * reel * h); }
      const d = sub(last, p), D = len(d) || 1e-6, tot = D + fixed, n = mul(d, 1 / D), x = tot - r.L, k = C.EA / Math.max(4, r.L); let T = 0;
      let rate = -(V.x * n.x + V.y * n.y + V.z * n.z); if (x > 0 && !r.taut && rate > 2 && this.mode === 'air' && this.opts.assist) { // 繩子剛繃緊：往外衝的速度大多轉成沿弧的速度，不要頓一下（速率只減不增）
        const tx = V.x + n.x * rate, ty = V.y + n.y * rate, tz = V.z + n.z * rate, tl = Math.hypot(tx, ty, tz), q = C.catch * smooth(0.2, 0.6, tl / sp); if (q > 0.01) { const s = Math.sqrt(tl * tl + q * rate * rate) / tl, k2 = Math.sqrt(1 - q); V.x = tx * s - n.x * rate * k2; V.y = ty * s - n.y * rate * k2; V.z = tz * s - n.z * rate * k2; rate *= k2; } }
      if (x > 0) { T = Math.max(0, k * x + C.ropeDamp * rate); const Tm = r.rescue ? m * C.g * 4.2 : this.mode === 'air' ? C.slipAir : C.slipHold; if (T > Tm) { r.L = Math.min(tot, r.L + (T - Tm) / k); T = Tm; } } r.T = T; // 絞盤打滑：貼樹、站著時繩不會被拉成彈弓
      if (T > 0 !== r.taut) { r.taut = T > 0; if (r.taut && rate > 3) this.ev('taut', { side: r.side, f: rate, kind: r.kind }); }
      F.x += n.x * T; F.y += n.y * T; F.z += n.z * T; if (T > 0) roped = true; r.dir = n; r.D = D;
      if (r.seg && r.seg.branch >= 0) { const b = w.branches[r.seg.branch]; b.active = true; this.activeBr.add(b); const s = World.bend(r.seg.t0 + (r.seg.t1 - r.seg.t0) * r.t), q0 = r.wraps.length ? r.wraps[0].p : p, e = norm(sub(q0, a)); b.fx = (b.fx || 0) + e.x * T * s; b.fy = (b.fy || 0) + e.y * T * s; b.fz = (b.fz || 0) + e.z * T * s; b.load = Math.max(b.load, T); }
    }
    if (roped && I.reel > 0 && wl < 0.01 && sp > 7 && !locked && this.mode === 'air') { const k = C.reelBrake * smooth(7, 16, sp); ax -= V.x * k; ay -= V.y * k; az -= V.z * k; } // 只收繩、不推方向：身體收攏，擺盪慢下來
    ax += F.x / m; ay += F.y / m; az += F.z / m;
    if (this.mode === 'air') {
      if (roped) { // 擺腿蓄能：沿繩的切平面推；側向輸入主要轉向
        const n = norm(F); if (wl > 0.01) { let t = sub(wish, mul(n, dot(wish, n))); const tl = len(t); if (tl > 0.05) { t = mul(t, 1 / tl); const along = dot(V, t); if (along < C.pumpMax) { const g = C.pump * wl * clamp((C.pumpMax - along) / 6); ax += t.x * g; ay += t.y * g; az += t.z * g; } } }
        if (wl > 0.01 && sp > 3) this.turn(wish, C.steer * wl, h);
      } else if (wl > 0.01) { const along = V.x * wish.x + V.z * wish.z; if (along < C.airMax) { ax += wish.x * C.airAcc * wl; az += wish.z * C.airAcc * wl; } if (sp > 4) this.turn(wish, C.steer * 0.7 * wl, h); }
      if (this.launch) this.launchStep(h); else if (this.avoidDir && sp > 7) this.turn(this.avoidDir, C.avoid * this.avoidK, h);
      V.x += ax * h; V.y += ay * h; V.z += az * h; p.x += V.x * h; p.y += V.y * h; p.z += V.z * h; const c0 = this.contact; this.collide(h, roped, wish, wl); for (let q = 0; q < 2 && this.contact > c0 && this.mode === 'air'; q++) this.collide(h, roped, wish, wl);
      for (const r of this.ropes) if (r.state === 'attached') this.wrap(r);
    } else if (this.mode === 'ground') this.ground(h, wish, wl, F);
    else if (this.mode === 'trunk') this.trunk(h, wish, wl, F, I, locked);
    else if (this.mode === 'perch') this.onBranch(h, wish, wl, F);
    this.stepBranches(h);
  }
  // 只改變方向、不改變速率（垂直於速度的力不作功）
  turn(d, k, h) { const V = this.v, sp = len(V); if (sp < 0.1) return; const n = mul(V, 1 / sp), q = dot(d, n); if (q < -0.6) return; let s = sub(d, mul(n, q)); s.y *= 0.4; V.x += s.x * k * h; V.y += s.y * k * h; V.z += s.z * k * h; const s2 = sp / len(V); V.x *= s2; V.y *= s2; V.z *= s2; }
  slideRail(r, h, reel) { // 掛在導軌上：台車沿軌高速滑升
    r.slide = Math.min(4 + 15 * smooth(0.35, 0.85, r.dir ? r.dir.y : 1), (r.slide || 4) + 26 * h); const L = r.seg.b.y - r.seg.a.y, nt = r.t + r.slide * reel * h / L; if (nt < 0.985) r.t = nt; else if (r.L > 8.5) { const dl = Math.min(15, r.slide) * reel * h * clamp(1.6 - r.T / (C.reelForce * 3)); r.L = Math.max(8, r.L - dl); r.reeled += dl; } /* 台車先到軌頂、人還在長繩下面：頂住，把人快捲上來再拋（以前直接拋，一半以上會掉回去） */ else if (r.slide > 12) { this.detach(r, true); this.railLaunch(r); } else r.slide = 0; r.railing = this.steps; const over = this.v.y - r.slide - 2; if (over > 0) this.v.y -= over * Math.min(1, 14 * h); } // 台車猛拉時繩子的彈性會把人彈過頭，壓回台車速度
  // 台車撞上緩衝座：人帶著滑升的速度被拋出去，先往外閃過環緣，再收回環面上
  railLaunch(r) { const p = this.p, V = this.v, R = Math.hypot(p.x, p.z) || 1, u = Math.min(1, r.slide / 19), ring = this.world.rings.find(q => q.y > p.y + 2); const ry = ring && ring.type === 'ring' && ring.y - p.y < 17 ? ring.y : null; V.y = ry === null ? 21.5 * u : Math.sqrt(2 * C.g * (ry + FOOT + 2.6 - p.y)) + 0.8; this.launch = { t: 0, a: Math.atan2(p.z, p.x), y: ry, u }; r.slide = 0; this.fallFrom = p.y; this.airT = 0; V.x = V.x * 0.3 + p.x / R * 3; V.z = V.z * 0.3 + p.z / R * 3; this.ev('launch', { pos: cp(p), u }); }
  launchStep(h) { const L = this.launch, p = this.p, V = this.v; L.t += h; if (this.mode !== 'air' || L.t > 3 || this.attached()) { this.launch = null; return; } const R = Math.hypot(p.x, p.z) || 1, nx = p.x / R, nz = p.z / R, vr = V.x * nx + V.z * nz; if (L.y === null) { if (L.t > 0.5) this.launch = null; return; }
    const over = p.y - FOOT > L.y + 0.4, want = !over ? clamp((36.6 - R) * 6, -4, 8.5) : clamp((32.9 - R) * 2.4, -7, 5), d = clamp(want - vr, -60 * h, 60 * h); V.x += nx * d; V.z += nz * d; const vt = -V.x * nz + V.z * nx - (L.vt || 0), k = Math.min(1, 4 * h); V.x += nz * vt * k; V.z -= nx * vt * k; }

  stepBranches(h) {
    for (const b of this.activeBr) {
      const fx = b.fx || 0, fy = b.fy || 0, fz = b.fz || 0; b.fx = b.fy = b.fz = 0; const c = 2 * 0.055 * Math.sqrt(b.K * b.M), q = b.q, d = b.qd;
      d.x += (fx - b.K * q.x - c * d.x) / b.M * h; d.y += (fy - b.K * q.y - c * d.y) / b.M * h; d.z += (fz - b.K * q.z - c * d.z) / b.M * h; q.x += d.x * h; q.y += d.y * h; q.z += d.z * h;
      const Q = len(q), mx = b.len * 0.55; if (Q > mx) { const s = mx / Q; q.x *= s; q.y *= s; q.z *= s; const o = dot(q, d) / (mx * mx); if (o > 0) mad(d, q, -o); }
      const f = Math.hypot(fx, fy, fz); if (f > b.breakF * 0.45 && b.kind !== KIND.GROWN && !b.leader) { const o = b.dmg; b.dmg += (f / b.breakF) ** 2 * h * (b.kind === KIND.DEAD ? 1.1 : 0.5); if (o < 0.3 && b.dmg >= 0.3) this.ev('crack', { branch: b.id, pos: this.world.branchPoint(b, 0.1), k: 0.5 }); if (o < 0.65 && b.dmg >= 0.65) this.ev('crack', { branch: b.id, pos: this.world.branchPoint(b, 0.1), k: 0.9 }); if (b.dmg >= 1 || (b.kind === KIND.DEAD && f > b.breakF * 2.6)) this.breakBranch(b); }
      if (f < 1 && Q < 0.004 && len(d) < 0.02) { b.active = false; set(q, 0, 0, 0); set(d, 0, 0, 0); this.activeBr.delete(b); b.dirty = true; } b.load *= 0.98;
    } }
  breakBranch(b) { if (!b.alive) return; b.alive = false; this.stats.broke++; this.activeBr.delete(b); this.dirty = true; this.brokenList.push(b.id); for (const r of this.ropes) if (r.seg && r.seg.branch === b.id && r.state !== 'idle') this.detach(r); if (this.perch && this.perch.b === b) { this.mode = 'air'; this.perch = null; } this.ev('break', { branch: b.id, pos: this.world.branchPoint(b, 0), q: cp(b.q), vel: cp(b.qd) }); }

  collide(h, roped, wish, wl) {
    const p = this.p, V = this.v, R = C.radius, w = this.world, c = v();
    for (const s of this.near) {
      if (s.kind === KIND.CABLE || s.kind === KIND.ROOT || s.kind === KIND.THIN || s.kind === KIND.DEAD) continue; if (s.branch >= 0 && !w.live(s)) continue;
      const ux = s.b.x - s.a.x, uy = s.b.y - s.a.y, uz = s.b.z - s.a.z, uu = ux * ux + uy * uy + uz * uz, t = clamp(((p.x - s.a.x) * ux + (p.y - s.a.y) * uy + (p.z - s.a.z) * uz) / uu); w.segPoint(s, t, c); const r = s.ra + (s.rb - s.ra) * t; if (r < 0.16) continue;
      if (s.kind === KIND.RAIL) { const q = Math.hypot(p.x, p.z), rc = Math.hypot(c.x, c.z), off = Math.hypot((p.x * c.z - p.z * c.x) / (rc || 1), p.y - c.y), want = lerp(TR + R, rc + r + R, smooth(2.1, 0.5, off)); if (off < 2.1 && q < want) { p.x *= want / q; p.z *= want / q; const vr = (V.x * p.x + V.z * p.z) / want; if (vr < 0) { V.x -= p.x / want * vr; V.z -= p.z / want * vr; } this.contact++; } continue; } // 導軌是塔面上的凸條：沿緩坡滑過去，不擋橫移，也不會一格被彈開 1 m
      let dx = p.x - c.x, dy = p.y - c.y, dz = p.z - c.z, d = Math.hypot(dx, dy, dz); if (d >= r + R) continue; if (d < 1e-5) { dx = 1; dy = dz = 0; d = 1; } const nx = dx / d, ny = dy / d, nz = dz / d, vn = V.x * nx + V.y * ny + V.z * nz;
      const pen = r + R - d; p.x += nx * pen; p.y += ny * pen; p.z += nz * pen; if (vn < 0) { V.x -= nx * vn; V.y -= ny * vn; V.z -= nz * vn; if (vn < -3 && this.opts.assist && this.mode === 'air') this.glance(nx, ny, nz, -vn); if (vn < -3) this.ev('bump', { f: -vn, kind: s.kind, pos: cp(p) }); } this.contact++;
      if ((s.kind === KIND.TRUNK || (s.kind === KIND.GROWN && s.branch < 0)) && r > 0.3 && Math.abs(ny) < 0.55) { const into = -(wish.x * nx + wish.z * nz) * wl, reelIn = this.attached() && this.input.reel > 0; if ((into > 0.35 && !roped) || (reelIn && this.ropes.some(q => q.state === 'attached' && q.seg && q.seg.tree === s.tree && q.D < 4.5)) || (this.opts.assist && this.ropes.some(q => q.state === 'attached' && q.wraps.length >= 3 && q.wraps[q.wraps.length - 1].s?.tree === s.tree))) { this.enterTrunk(s, v(nx, 0, nz)); return; } }
    }
    // 塔壁：光滑
    const rr = Math.hypot(p.x, p.z), lim = TR + R; if (rr < lim && p.y < 640) { const nx = p.x / rr, nz = p.z / rr, vn = V.x * nx + V.z * nz; p.x = nx * lim; p.z = nz * lim; if (vn < 0) { V.x -= nx * vn; V.z -= nz * vn; if (vn < -6 && this.opts.assist && this.mode === 'air') this.glance(nx, 0, nz, -vn * 0.8); if (vn < -3) this.ev('bump', { f: -vn, kind: 'tower', pos: cp(p) }); } this.onTower = this.time; this.contact++; }
    for (const P of w.pods) { const dy = p.y - P.pos.y; if (Math.abs(dy) < P.h / 2 + 0.4) { const dx = p.x - P.pos.x, dz = p.z - P.pos.z, d = Math.hypot(dx, dz); if (d < P.r + R && dy < P.h / 2 - 0.2) { const nx = dx / (d || 1), nz = dz / (d || 1), vn = V.x * nx + V.z * nz; p.x = P.pos.x + nx * (P.r + R); p.z = P.pos.z + nz * (P.r + R); if (vn < 0) { V.x -= nx * vn; V.z -= nz * vn; } } } }
    // 平台側緣與底面
    for (const P of w.plats) { const dy = p.y - P.y; if (dy > 0.3 || dy < -P.th - R) continue; const dx = p.x - P.x, dz = p.z - P.z, d = Math.hypot(dx, dz); const rad = P.r * (1 - 0.35 * clamp((-dy - 1.4) / Math.max(0.6, P.th - 1.4))); /* 盤緣是一圈直立的唇，人有身高，要再往下一點才往內縮 */ if (d < rad + R * 0.6) { if (dy < -P.th * 0.72 && d < rad * 0.9) { p.y = P.y - P.th - R; this.bonk('metal'); } else { const nx = dx / (d || 1), nz = dz / (d || 1), vn = V.x * nx + V.z * nz; const need = rad + R * 0.6 - d, st = need > 0.3 ? 0.035 : need; p.x += nx * st; p.z += nz * st; if (vn < 0) { V.x -= nx * vn; V.z -= nz * vn; } if (st < need) { if (dy < -P.th * 0.5 && V.y > 0) V.y = 0; } } this.contact++; } }
    for (const A of w.annuli) { const dy = p.y - A.y; if (dy > -A.th - R && dy < -0.1) { const d = Math.hypot(p.x, p.z); if (d > A.r0 && d < A.r1) { if (dy < -A.th * 0.5) { p.y = A.y - A.th - R; this.bonk('metal'); if (this.input.reel > 0 && this.opts.assist && roped) { const o = d - A.r0 < A.r1 - d && A.r0 > 32 ? -1 : 1, q = 16 / 240 * o; V.x += p.x / d * q; V.z += p.z / d * q; } /* 收著繩頂在環底：往最近的邊緣滑，才出得來 */ } } } }
    // 往上盪時擦到上坡：沿坡面滑過去，不鑽進土裡
    if (V.y > 0.5) { const g = heightAt(p.x, p.z) + FOOT; if (p.y < g && p.y > g - 3) { const e = 0.6, nx = heightAt(p.x - e, p.z) - heightAt(p.x + e, p.z), nz = heightAt(p.x, p.z - e) - heightAt(p.x, p.z + e), l = Math.hypot(nx, 2 * e, nz), vn = (V.x * nx + V.y * 2 * e + V.z * nz) / l; p.y = g; if (vn < 0) { V.x -= nx / l * vn; V.y -= 2 * e / l * vn; V.z -= nz / l * vn; } this.contact++; } }
    // 落地
    if (V.y <= 0.5) { const f = w.floorAt(p.x, p.y - FOOT, p.z, 0.75); if (p.y - FOOT <= f.h + 0.02) { const imp = -V.y; p.y = f.h + FOOT; if (!roped || imp > 2 || hlen(V) < 4) { this.mode = 'ground'; this.landT = clamp(imp / 22, 0.05, 0.6); this.ev('land', { f: imp, surf: f.type, pos: cp(p) }); if (imp > 13) { V.x *= 0.88; V.z *= 0.88; } /* 高速擦地是滑步，不砍掉一半速度 */ } V.y = Math.max(0, V.y); this.fallFrom = p.y; return; } }
    // 落在枝上／順勢翻上枝頭
    if (!roped && V.y < 3) this.tryPerch(false);
  }
  bonk(kind) { const V = this.v, f = V.y; if (f <= 0) return; V.y = 0; if (f > 4) { if (this.opts.assist && this.mode === 'air' && !this.launch) this.glance(0, -1, 0, f); this.ev('bump', { f, kind, pos: cp(this.p) }); } } // 往上頂到環底、苗圃底：順著底面滑出去，不是整個人停死
  trunkGap(b, c) { let g = 9; for (const s of this.near) { if (s.tree !== b.tree || s.branch >= 0 || (s.kind !== KIND.TRUNK && s.kind !== KIND.GROWN)) continue; const ux = s.b.x - s.a.x, uy = s.b.y - s.a.y, uz = s.b.z - s.a.z, t = clamp(((c.x - s.a.x) * ux + (c.y - s.a.y) * uy + (c.z - s.a.z) * uz) / (ux * ux + uy * uy + uz * uz)), q = this.world.segPoint(s, t, v()); const d = Math.hypot(c.x - q.x, c.z - q.z) - s.ra - (s.rb - s.ra) * t; if (d < g) { g = d; this.gapS = s; this.gapQ = q; } } return g; }
  clearTrunk(b, u) { for (let i = 0; i < 14 && this.trunkGap(b, this.world.branchPoint(b, u)) < C.radius; i++) u = Math.min(0.9, u + 0.3 / b.len); return u; } // 站上枝條的位置不能在樹幹裡面
  // 撞上樹身：正面的速度有一部分轉成順著樹身滑開（總速率只減不增），不會整個人停死
  glance(nx, ny, nz, f) { const V = this.v, a = this.input.aim; let tx = V.x, ty = V.y, tz = V.z, l = Math.hypot(tx, ty, tz); if (l < 2) { const d = a.x * nx + a.y * ny + a.z * nz; tx = a.x - nx * d; ty = a.y - ny * d; tz = a.z - nz * d; const m = Math.hypot(tx, ty, tz); if (m < 0.15) { tx = -nz; ty = 0.3; tz = nx; } const q = 2 / (Math.hypot(tx, ty, tz) || 1); tx *= q; ty *= q; tz *= q; }
    const m = Math.hypot(tx, ty, tz), s = Math.sqrt(l * l + C.glance * f * f) / m; V.x = tx * s; V.y = ty * s; V.z = tz * s; }
  tryPerch(force) { // 高速掠過枝頭不會被吸住
    const w = this.world, p = this.p; if (this.time < (this.noPerch || 0) || (!force && hlen(this.v) > 12.5 && !(this.input.my < -0.3))) return false; let best = null; const c = v();
    for (const s of this.near) { if (s.branch < 0 || !w.live(s)) continue; const t = clamp(((p.x - s.a.x) * (s.b.x - s.a.x) + (p.z - s.a.z) * (s.b.z - s.a.z)) / ((s.b.x - s.a.x) ** 2 + (s.b.z - s.a.z) ** 2 + 1e-6)); w.segPoint(s, t, c); const r = s.ra + (s.rb - s.ra) * t; if (r < 0.1) continue;
      const dh = Math.hypot(p.x - c.x, p.z - c.z), dy = p.y - FOOT - (c.y + r); const ok = force ? dh < 2.6 && Math.abs(dy + 0.6) < 3 : dh < r + 0.32 && dy < 0.1 && dy > -0.75 - Math.max(0, this.input.jump ? 0.6 : 0); if (ok && Math.abs(s.b.y - s.a.y) < 0.72 * Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y, s.b.z - s.a.z) && (!best || dh < best.dh)) best = { dh, s, t }; }
    if (!best) return false; const b = w.branches[best.s.branch], u = best.s.t0 + (best.s.t1 - best.s.t0) * best.t; if (!force && (u < 0.05 || this.trunkGap(b, w.branchPoint(b, u)) < C.radius * 0.5)) return false;
    this.perch = { b, u: force ? this.clearTrunk(b, clamp(u, 0.08, 0.95)) : clamp(u, 0.08, 0.95), vu: 0 }; this.perch.off = sub(p, this.standOn(b, this.perch.u)); const imp = -this.v.y; this.mode = 'perch'; this.wakeBranch(b); b.qd.y -= clamp(imp, 0, 14) * C.mass / (C.mass + b.M) * World.bend(u) * 0.8; const dir = this.branchDir(b, u); this.perch.vu = dot(this.v, dir); set(this.v, 0, 0, 0); this.landT = clamp(imp / 24, 0.05, 0.5); this.fallFrom = p.y; this.ev('perch', { f: Math.max(0, imp), pos: cp(p), kind: b.kind, branch: b.id }); return true;
  }
  // 翻上去：先往上撐、再往內站，約 0.2～0.45 秒；途中按跳會記住
  startMantle(from, o) { copy(this.p, from); const to = o.b ? this.standOn(o.b, o.u) : o.to; this.mt = { from: cp(from), ...o, t: 0, k: 0, dur: clamp(dist(from, to) / 8.5, 0.18, 0.45), dir: norm(v(to.x - from.x, 0, to.z - from.z)) }; this.mode = 'mantle'; this.perch = null; this.wall = null; set(this.v, 0, 0, 0); this.fallFrom = from.y; }
  standOn(b, u) { const c = this.world.branchPoint(b, u); return v(c.x, c.y + lerp(b.r0, b.r1, u) + FOOT, c.z); }
  mantleStep(h) { const M = this.mt, p = this.p, q = cp(p); if (M.b && !M.b.alive) { this.mode = 'air'; this.airT = 0; return; } M.t += h; const k = M.k = clamp(M.t / M.dur), to = M.b ? this.standOn(M.b, M.u) : M.pod ? v(M.pod.pos.x, M.pod.pos.y + M.pod.h / 2 + FOOT, M.pod.pos.z) : M.to, ky = smooth(0, 0.8, k), kx = smooth(0.25, 1, k); set(p, lerp(M.from.x, to.x, kx), lerp(M.from.y, to.y, ky), lerp(M.from.z, to.z, kx)); set(this.v, (p.x - q.x) / h, (p.y - q.y) / h, (p.z - q.z) / h);
    if (k >= 1) { set(this.v, 0, 0, 0); this.fallFrom = p.y; this.landT = 0.12; if (M.b) { this.mode = 'perch'; this.perch = { b: M.b, u: M.u, vu: 0 }; this.wakeBranch(M.b); } else { this.mode = 'ground'; this.coyote = C.coyote; } } }
  branchDir(b, u) { return norm(sub(this.world.branchPoint(b, Math.min(1, u + 0.04)), this.world.branchPoint(b, Math.max(0, u - 0.04)))); }
  onBranch(h, wish, wl, F) {
    const P = this.perch, b = P.b, w = this.world; if (!b.alive) { this.mode = 'air'; this.perch = null; return; }
    const d = this.branchDir(b, P.u), hd = norm(v(d.x, 0, d.z)), want = (wish.x * hd.x + wish.z * hd.z) * wl; let tv = Math.abs(want) > 0.3 ? Math.sign(want) * 4.6 : 0; P.vu = approach(P.vu, tv, 26 * h); P.u += P.vu * h / b.len;
    { const g = P.u < 0.6 ? this.trunkGap(b, w.branchPoint(b, clamp(P.u))) : 9; if (g < C.radius) { if (P.vu < 0) { P.vu = 0; this.pushT = (this.pushT || 0) + h; if (this.pushT > 0.2 && wl > 0.6) { this.pushT = 0; const s = this.gapS, q = this.gapQ, n = norm(v(this.p.x - q.x, 0, this.p.z - q.z)); this.perch = null; this.enterTrunk(s, n); return; } } P.u += Math.min((C.radius - g) / b.len, 5 * h / b.len); } } /* 往樹幹走就貼上去爬，不會走進樹幹裡 */ const c = w.branchPoint(b, clamp(P.u)), r = lerp(b.r0, b.r1, clamp(P.u)), s = World.bend(clamp(P.u)); b.active = true; this.activeBr.add(b); b.fy = (b.fy || 0) - C.mass * C.g * s; b.fx = (b.fx || 0) + F.x * s; b.fz = (b.fz || 0) + F.z * s;
    const np = v(c.x, c.y + r + FOOT, c.z); if (P.off) { const q = Math.exp(-14 * h); P.off.x *= q; P.off.y *= q; P.off.z *= q; np.x += P.off.x; np.y += P.off.y; np.z += P.off.z; if (len(P.off) < 0.01) P.off = null; } /* 腳很快滑到枝上，不是一格吸過去 */ this.v.x = d.x * P.vu; this.v.z = d.z * P.vu; this.v.y = b.qd.y * s; copy(this.p, np); this.fallFrom = np.y;
    const yank = this.input.reel > 0 && len(F) > C.mass * C.g * 0.7, pull = F.y > C.mass * C.g * 1.25 || yank; if (P.u > 1 || P.u < 0.02 || pull || (wl > 0.6 && Math.abs(want) < 0.25 && this.walkOff > 0.35)) { this.leavePerch(wish, wl, pull ? 0 : 1); if (yank) { const f = norm(F); this.v.x += f.x * 4; this.v.z += f.z * 4; this.v.y = Math.max(this.v.y, 3.6); this.ev('jump', { pos: cp(this.p), spring: 0 }); } return; } this.walkOff = wl > 0.6 && Math.abs(want) < 0.25 ? (this.walkOff || 0) + h : 0;
  }
  leavePerch(wish, wl, k) { const b = this.perch.b; this.mode = 'air'; this.perch = null; this.walkOff = 0; this.noPerch = this.time + 0.35; this.v.x += wish.x * 3 * k; this.v.z += wish.z * 3 * k; this.v.y = Math.max(this.v.y, 0); this.airT = 0; this.coyote = C.coyote; }

  ground(h, wish, wl, F) {
    const p = this.p, V = this.v, w = this.world, tx = wish.x * C.run * wl, tz = wish.z * C.run * wl, k = (wl > 0.01 ? C.runAcc : C.stop) * h, dx = tx - V.x, dz = tz - V.z, d = Math.hypot(dx, dz), hv = hlen(V), fast = hv > C.run + 1 ? (wl > 0.01 && V.x * wish.x + V.z * wish.z > 0.3 * hv ? C.slide / C.runAcc : 0.35) : 1; if (hv > 9 && this.floor?.type !== 'pod' && (this.slideT = (this.slideT || 0) + h) > 0.1) { this.slideT = 0; this.ev('slide', { f: hv, pos: v(p.x, p.y - FOOT, p.z), surf: this.floor?.type }); } if (d > 0) { const s = Math.min(1, k * fast / d); V.x += dx * s; V.z += dz * s; } { const R = Math.hypot(p.x, p.z), e = clamp((R - C.edge) / 25), vo = (V.x * p.x + V.z * p.z) / (R || 1); if (e > 0 && vo > 0) { V.x -= p.x / R * vo * e; V.z -= p.z / R * vo * e; } }
    V.x += F.x / C.mass * h; V.z += F.z / C.mass * h; p.x += V.x * h; p.z += V.z * h; const f = w.floorAt(p.x, p.y - FOOT, p.z, 0.8), gy = f.h + FOOT;
    if (F.y > C.mass * C.g * 1.02 || (this.input.reel > 0 && len(F) > C.mass * C.g * 0.9)) { this.mode = 'air'; V.y = Math.max(V.y, this.input.reel > 0 ? 3.4 : 0.5); this.airT = 0; return; }
    if (p.y - gy > 0.5) { this.mode = 'air'; V.y = 0; this.coyote = C.coyote; this.airT = 0; this.fallFrom = p.y; return; } p.y = p.y + (gy - p.y) * (f.type === 'pod' ? 1 : Math.min(1, 22 * h * 1)); if (p.y < gy - 0.3) p.y = gy - 0.3; V.y = f.type === 'pod' ? f.ref.vy : 0; if (f.type === 'pod') p.y = gy; this.ride = f.type === 'pod' ? f.ref : null; this.floor = f; this.fallFrom = p.y;
    const c = v(); for (const s of this.near) { if (s.kind !== KIND.TRUNK && s.kind !== KIND.GROWN && s.kind !== KIND.ARM) continue; const uy = s.b.y - s.a.y, ux = s.b.x - s.a.x, uz = s.b.z - s.a.z, t = clamp(((p.x - s.a.x) * ux + (p.y - s.a.y) * uy + (p.z - s.a.z) * uz) / (ux * ux + uy * uy + uz * uz)); w.segPoint(s, t, c); const r = s.ra + (s.rb - s.ra) * t; if (r < 0.2 || Math.abs(c.y - p.y) > r + 1) continue; const ex = p.x - c.x, ez = p.z - c.z, e = Math.hypot(ex, ez); if (e < r + C.radius && e > 1e-4) { const nx = ex / e, nz = ez / e; p.x = c.x + nx * (r + C.radius); p.z = c.z + nz * (r + C.radius); const vn = V.x * nx + V.z * nz; if (vn < 0) { V.x -= nx * vn; V.z -= nz * vn; } if (s.kind !== KIND.ARM && (wish.x * nx + wish.z * nz) * wl < -0.6) { this.pushT = (this.pushT || 0) + h; if (this.pushT > 0.12) { this.pushT = 0; V.y = 0; this.enterTrunk(s, v(nx, 0, nz)); return; } } } }
    const rr = Math.hypot(p.x, p.z), lim = TR + C.radius; if (rr < lim) { p.x *= lim / rr; p.z *= lim / rr; } this.coyote = C.coyote;
  }
  enterTrunk(s, n) { this.mode = 'trunk'; const sp = len(this.v); this.wall = { s, n: norm(n), t: C.wallTime, up: clamp(Math.max(C.wallUp, this.v.y * 0.75 + 3), 0, 13), side: 0 }; const tg = cross(UP, this.wall.n); this.wall.side = dot(this.v, tg) * 0.8; this.fallFrom = this.p.y; this.airT = 0; this.ev('wall', { pos: cp(this.p), f: sp }); if (this.opts.assist) for (const r of this.ropes) if (r.state === 'attached' && r.wraps.length >= 3) { r.wraps = []; r.L = Math.min(C.maxLen, dist(this.anchor(r), this.p) + 1.5); r.T = 0; r.taut = false; } /* 繞成一圈一圈時順勢抓住樹身，繩圈鬆開，不會被自己的繩子綁死 */ }
  trunk(h, wish, wl, F, I, locked) { // 貼樹幹：先跑幾步，之後慢慢爬
    const W = this.wall, p = this.p, V = this.v, tg = cross(UP, W.n), into = -(wish.x * W.n.x + wish.z * W.n.z) * wl, side = (wish.x * tg.x + wish.z * tg.z) * wl; W.t -= h; const run = W.t > 0; if (into < -0.35 && I.my > 0.5 && !locked) { W.off = (W.off || 0) + h; if (W.off > 0.14) { if (this.attached()) { V.x = W.n.x * 5 + tg.x * W.side; V.z = W.n.z * 5 + tg.z * W.side; V.y = 3.5; this.mode = 'air'; this.wall = null; this.airT = 0; this.ev('kick', { pos: cp(p) }); return; } this.buf.jump = C.buffer; } } else W.off = 0; // 轉身往外推：直接蹬出去
    let vy; if (run && into > 0.1) { W.up = Math.max(C.climb, W.up - 7.5 * h); vy = W.up; } else vy = into > 0.3 ? C.climb : into < -0.4 ? -4 : (I.reel > 0 && this.attached() ? C.climb * 1.4 : 0); W.side = approach(W.side, side * (run ? 6 : 2.2), 14 * h);
    V.x = tg.x * W.side; V.z = tg.z * W.side; V.y = vy; p.x += V.x * h; p.y += V.y * h; p.z += V.z * h;
    // 重新貼回樹幹
    let best = null; const c = v(); for (const s of this.near) { if (s.kind !== KIND.TRUNK && !(s.kind === KIND.GROWN && s.branch < 0)) continue; if (s.tree !== W.s.tree) continue; const ux = s.b.x - s.a.x, uy = s.b.y - s.a.y, uz = s.b.z - s.a.z, t = clamp(((p.x - s.a.x) * ux + (p.y - s.a.y) * uy + (p.z - s.a.z) * uz) / (ux * ux + uy * uy + uz * uz)); this.world.segPoint(s, t, c); const r = s.ra + (s.rb - s.ra) * t, d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z) - r; if (!best || d < best.d) best = { d, s, r, x: c.x, y: c.y, z: c.z }; }
    if (!best || best.d > 1.6 || best.r < 0.22) { this.mode = 'air'; this.wall = null; V.y = Math.max(V.y, 4); this.noWall = this.time + 0.3; return; }
    let nx = p.x - best.x, nz = p.z - best.z; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l; W.n = v(nx, 0, nz); W.s = best.s; const hold = best.r + C.radius * 0.8; { const tx = best.x + nx * hold - p.x, tz = best.z + nz * hold - p.z, tl = Math.hypot(tx, tz), q = Math.min(1, 14 * h / (tl || 1)); p.x += tx * q; p.z += tz * q; } this.fallFrom = p.y;
    if (p.y - FOOT < this.world.floorAt(p.x, p.y, p.z, 0.5).h - 0.05 && V.y <= 0) { this.mode = 'ground'; this.wall = null; return; }
    if (F.y > C.mass * C.g * 1.6 && !(I.reel > 0) && into < 0.2) { this.mode = 'air'; this.wall = null; }
    // 爬到枝幹旁：跳鍵或頂到枝就翻上去
    if (wl > 0.3 && into > 0.3 && !run) { this.tryLedge = (this.tryLedge || 0) + h; if (this.tryLedge > 0.2) { this.tryLedge = 0; const q0 = cp(p); if (this.tryPerch(true)) { this.wall = null; const P = this.perch; this.startMantle(q0, { b: P.b, u: P.u }); } } }
    // 塔壁上的活根：碰到塔面也算貼著
    const rr = Math.hypot(p.x, p.z), lim = TR + C.radius * 0.6; if (rr < lim && p.y < 640) { p.x *= lim / rr; p.z *= lim / rr; }
  }
  // 纏繞：繩段切進枝幹就加轉折點，角度翻回來就解開
  wrap(r) {
    if (this.steps % 2 === 0 && !r.checked) { const a = r.wraps.length ? r.wraps[r.wraps.length - 1].p : this.anchor(r); this.world.along(a, this.p, 0.6, this.ropeSegs); r.near = this.ropeSegs.filter(s => (s.kind === KIND.TRUNK || s.kind === KIND.ARM || (s.branch >= 0 && s.ra > 0.24))); r.checked = true; } else r.checked = false;
    const p = this.p, W = r.wraps, a = W.length ? W[W.length - 1].p : this.anchor(r);
    if (W.length) { const k = W[W.length - 1], q = W.length > 1 ? W[W.length - 2].p : this.anchor(r), d1 = norm(sub(p, k.p)), d2 = norm(sub(q, k.p)); if (dot(add(d1, d2), k.n) > 0.002 && this.time - k.at > 0.04) { const before = dist(q, k.p) + dist(k.p, p); W.pop(); r.L += dist(q, p) - before; return; } }
    if (W.length > 6) return; const rim = this.rimCross(a, p); if (rim) { W.push({ p: rim.p, n: rim.n, s: rim.d, at: this.time }); r.L += dist(a, rim.p) + dist(rim.p, p) - dist(a, p); this.stats.wraps++; this.stats.rims = (this.stats.rims || 0) + 1; this.ev('wrap', { pos: rim.p }); return; }
    if (!r.near) return; const d = sub(p, a), D = len(d); if (D < 1.5) return; const n = mul(d, 1 / D), c = v();
    for (const s of r.near) { if (s === r.seg && !W.length) continue; if (W.length && W[W.length - 1].s === s && this.time - W[W.length - 1].at < 0.15) continue; if (r.seg && s.tree === r.seg.tree && s.branch === r.seg.branch && !W.length) continue; raySeg(a, n, D, s.a, s.b, _rs); if (_rs.s < 0.8 || _rs.s > D - 0.9) continue; this.world.segPoint(s, _rs.t, c); const rad = s.ra + (s.rb - s.ra) * _rs.t, x = a.x + n.x * _rs.s, y = a.y + n.y * _rs.s, z = a.z + n.z * _rs.s, dx = x - c.x, dy = y - c.y, dz = z - c.z, dd = Math.hypot(dx, dy, dz); if (dd >= rad || dd < rad * 0.35) continue;
      const nn = v(dx / dd, dy / dd, dz / dd), wp = v(c.x + nn.x * (rad + 0.02), c.y + nn.y * (rad + 0.02), c.z + nn.z * (rad + 0.02)); W.push({ p: wp, n: nn, s, at: this.time }); r.L += dist(a, wp) + dist(wp, p) - D; this.stats.wraps++; this.ev('wrap', { pos: wp }); return; }
  }
  rimCross(a, b) { // 繩段穿過維護環或苗圃的盤面：回傳最近的邊緣點（法線朝外）
    const f = (P, cx, cz, r0, r1) => { const u = a.y - P.y, w = b.y - P.y; if (u * w >= 0 || Math.abs(u) < 0.25 || Math.abs(w) < 0.25) return null; const t = u / (u - w), x = a.x + (b.x - a.x) * t - cx, z = a.z + (b.z - a.z) * t - cz, r = Math.hypot(x, z); if (r <= r0 || r >= r1 || r < 0.1) return null; const n = v(x / r, 0, z / r); return { d: P, n, p: v(cx + n.x * (r1 + 0.03), P.y, cz + n.z * (r1 + 0.03)), in: r1 - r }; };
    for (const P of this.world.annuli) { const h = f(P, 0, 0, P.r0, P.r1); if (h) return h; } for (const P of this.world.plats) { const h = f(P, P.x, P.z, 0, P.r); if (h) return h; } return null;
  }
  updateCover() { // 庇護：枝葉團、樹洞、霧
    const p = this.p, w = this.world; let c = 0; for (const s of this.near) if (s.branch >= 0 && s.t1 > 0.45 && s.kind !== KIND.DEAD) { const b = w.branches[s.branch], R = clamp(b.len * 0.3, 1.6, 3.6), q = w.segPoint(s, 0.6), d = Math.hypot(p.x - q.x, (p.y - q.y) * 1.4, p.z - q.z); if (d < R) c = Math.max(c, clamp(1.35 - d / R)); }
    for (const s of this.near) if (s.kind === KIND.TRUNK && s.tree >= w.nGround) { const t = w.trees[s.tree], R = 2 + 1.9 * t.s, d = Math.hypot(t.x - p.x, t.z - p.z); if (p.y > t.y && p.y < t.y + t.H && d < R * 1.6) c = Math.max(c, clamp(1.75 - d / R)); } // 苗圃的樹下
    for (const H of w.hollows) if (Math.hypot(H.x - p.x, H.z - p.z) < 1.8 && p.y - H.y < 3) c = 1; const fog = smooth(118, 140, p.y) * (1 - smooth(192, 212, p.y)); this.fog = fog; this.cover = Math.max(clamp(c), fog * 0.45); }

  // 現在放手有多好（畫面用：繩子發亮）
  sweetNow() { if (this.mode !== 'air' || this.v.y < 1) return 0; const r = this.ropes.find(r => r.state === 'attached' && !r.rescue && r.T > 100 && r.dir); return r && this.ropes.every(q => q === r || q.state !== 'attached') ? smooth(0.86, 0.97, this.relQ(r.dir.y)) * smooth(7, 10, len(this.v)) : 0; }
  after(h, locked) {
    const w = this.world, p = this.p, V = this.v, I = this.input; let sp = len(V); if (!(sp < 1e4) || !(p.y > -1e4)) { this.ev('nan'); this.nan = (this.nan || 0) + 1; copy(p, this.safe); set(V, 0, 0, 0); sp = 0; }
    if (this.launch && this.mode !== 'air') this.launch = null;
    if (this.mode === 'air') { this.airT += h; if (!this.attached()) this.coyote -= h; else this.coyote = 0; }
    this.stats.maxV = Math.max(this.stats.maxV, sp); if (this.attached() && this.mode === 'air') { this.stats.sumV += sp; this.stats.nV++; } if (p.y > this.stats.peak) this.stats.peak = p.y; this.stats.dist += sp * h;
    // 跳
    if (this.buf.jump > 0 && !locked) {
      if (this.mode === 'ground' || (this.mode === 'air' && this.coyote > 0 && !this.attached())) { V.y = C.jump + (this.ride ? this.ride.vy : 0); this.mode = 'air'; this.buf.jump = 0; this.coyote = 0; this.airT = 0; this.ev('jump', { pos: cp(p) }); }
      else if (this.mode === 'air' && this.ropes.some(r => r.state === 'attached' && !r.rescue && r.age > 0.25 && r.T > 0)) { for (const r of this.ropes) if (r.state === 'attached' && !r.rescue) this.release(r); this.buf.jump = 0; this.ev('hop', { pos: cp(p) }); } // 掛著按跳：順勢從繩上躍出
      else if (this.mode === 'perch') { const b = this.perch.b, s = World.bend(this.perch.u), spring = clamp(-b.q.y * s * 5, 0, 9), f = this.aimFlat(); this.leavePerch(f, 0, 0); V.y = C.jump * 1.05 + spring; const wl = hlen(v(I.mx, 0, I.my)); V.x += f.x * 4.5 * Math.min(1, wl + 0.3); V.z += f.z * 4.5 * Math.min(1, wl + 0.3); b.qd.y -= 5; this.buf.jump = 0; this.coyote = 0; this.ev('jump', { pos: cp(p), spring }); }
      else if (this.mode === 'trunk') { const n = this.wall.n, f = this.aimFlat(), k = Math.max(0, dot(f, n)); V.x = n.x * C.kickOut + f.x * 4 * k; V.z = n.z * C.kickOut + f.z * 4 * k; V.y = C.kickUp; this.mode = 'air'; this.wall = null; this.buf.jump = 0; this.airT = 0; for (const r of this.ropes) if (!I.hook[r.side]) this.detach(r); this.ev('kick', { pos: cp(p) }); }
    }
    if (!locked && this.mode === 'ground' && I.reel > 0) for (const r of this.ropes) if (r.state === 'attached' && r.D < 3.4 && r.L < 4.2) { this.detach(r); this.ev('arrive', { side: r.side }); } // 已經被拉到站穩的地方：自動脫鉤，不然會被栓住
    // 貨艙：收繩時鉤爪沿艙壁爬到頂緣，收到底就翻上艙頂搭便車
    if (!locked && this.mode === 'air' && I.reel > 0) for (const r of this.ropes) if (r.state === 'attached' && r.pod) { r.off.y = Math.min(r.pod.h / 2 - 0.1, r.off.y + 7 * h); if (r.D < 3.4 && !r.wraps.length && r.off.y > r.pod.h / 2 - 1.2) { const P = r.pod, p0 = cp(p); for (const q of this.ropes) this.detach(q, q !== r); this.startMantle(p0, { pod: P, to: v(P.pos.x, P.pos.y + P.h / 2 + FOOT, P.pos.z) }); this.ev('mantle', { pos: cp(p), metal: true }); break; } }
    // 搭著貨艙往上，前面有檢修環擋著：到環下就被拋上環
    if (this.ride && this.ride.vy > 0 && this.mode === 'ground' && !locked) { const q = w.rings.find(q => q.type === 'ring' && q.y > p.y + 4); if (q && q.y - p.y < 9) { this.mode = 'air'; this.ride = null; this.railLaunch({ slide: 19 }); this.launch.vt = 3.6; } }
    // 鉤著盤面上方的東西、繩子繞過盤緣：收到緣邊就翻上去，不要吊在盤底
    this.rimT = this.rimT || 0; let rimmed = false; if (!locked && this.mode === 'air' && I.reel > 0 && sp < 7) for (const r of this.ropes) if (r.state === 'attached' && r.wraps.length) { const k = r.wraps[r.wraps.length - 1], P = k.s; if (!P || P.th === undefined || dist(k.p, p) > 4.8 || this.anchor(r).y < P.y + 1) continue; rimmed = true; this.rimT += h; if (this.rimT > 0.2) { this.rimT = 0; const p0 = cp(p), to = v(k.p.x - k.n.x * 1.4, P.y + FOOT, k.p.z - k.n.z * 1.4); for (const q of this.ropes) this.detach(q, q !== r); this.startMantle(p0, { to }); this.ev('mantle', { pos: to, metal: true }); break; } } if (!rimmed) this.rimT = 0;
    // 收繩到底：翻上枝頭／平台／檢修環
    if (!locked && this.mode === 'air' && I.reel > 0) for (const r of this.ropes) if (r.state === 'attached' && r.D < 3.1 && !r.wraps.length && r.seg && dist(this.anchor(r), p) < 3.6) { // 距離要用真的錨點：剛解開纏繞時 r.D 還是到轉折點的長度
      const p0 = cp(p);
      const k = r.kind, a = this.anchor(r); if (r.seg.plat !== undefined || r.seg.ring !== undefined) { const P = r.seg.plat !== undefined ? w.plats[r.seg.plat] : null; if (P) { const q = norm(v(P.x - a.x, 0, P.z - a.z)); set(p, a.x + q.x * 1.3, P.y + FOOT, a.z + q.z * 1.3); } else { const A = w.rings[r.seg.ring], R = Math.hypot(a.x, a.z), t = R > A.r1 - 1 ? A.r1 - 1.2 : A.r0 + 1.2; set(p, a.x / R * t, A.y + FOOT, a.z / R * t); } const to = cp(p); copy(p, p0); this.detach(r); this.startMantle(p0, { to }); this.ev('mantle', { pos: to, metal: true }); break; }
      if (r.seg.branch >= 0) { w.near(p, 7, this.near); this.noPerch = 0; const b = w.branches[r.seg.branch]; if (b.alive && Math.abs(r.seg.b.y - r.seg.a.y) < 0.72 * dist(r.seg.a, r.seg.b)) { const u = clamp(r.seg.t0 + (r.seg.t1 - r.seg.t0) * r.t, 0.08, 0.93); for (const q of this.ropes) this.detach(q, q !== r); this.startMantle(p0, { b, u }); this.ev('mantle', { pos: cp(p), branch: b.id }); } break; } }
    // 避樹：預測前方，提供不作功的側向轉向
    if (this.steps % 6 === 0) { this.avoidDir = null; if (this.mode === 'air' && sp > 7 && this.opts.assist) { const d = mul(V, 1 / sp), far = Math.min(16, sp * 0.75); w.along(p, add(p, mul(d, far)), 1.5, this._av || (this._av = [])); let best = null; for (const s of this._av) { if (s.kind === KIND.CABLE || s.kind === KIND.ROOT || s.kind === KIND.THIN || s.kind === KIND.DEAD || s.kind === KIND.RAIL || s.kind === KIND.RING) continue; const isT = s.kind === KIND.TRUNK; if (!isT && s.ra < 0.22) continue; raySeg(p, d, far, s.a, s.b, _rs); const r = s.ra + (s.rb - s.ra) * _rs.t + 0.9; if (_rs.d2 < r * r && _rs.s > 0.5 && (!best || _rs.s < best.s)) { const q = w.segPoint(s, _rs.t); best = { s: _rs.s, x: p.x + d.x * _rs.s - q.x, y: p.y + d.y * _rs.s - q.y, z: p.z + d.z * _rs.s - q.z, isT }; } }
      if (best) { const n = v(best.x, best.isT ? 0 : best.y, best.z), l = len(n); this.avoidDir = l > 0.05 ? mul(n, 1 / l) : v(-d.z, 0, d.x); this.avoidK = clamp(1.25 - best.s / far, 0.2, 1); } } }
    // 墜落：不是死亡，最後一刻自動射繩
    if (this.mode === 'air' && !this.attached() && this.opts.assist && !locked) { const drop = this.fallFrom - p.y; if (V.y < -8 && this.time > (this.noRescue || 0) && (drop > C.fallDrop || V.y < -C.fallSpeed || (this.freeT > 2.4 && drop > 18))) this.rescue(); if (this.mode === 'air' && !this.attached() && this.opts.mode !== 'free') { this.dropTop = Math.max(this.dropTop ?? -1e9, p.y); const lost = this.dropTop - p.y; this.lost = clamp((lost - 42) / (C.maxDrop - 42)); /* 附近沒有東西可鉤、自動繩救不到：種子帶你回去 */ if (lost > C.maxDrop) { this.dropTop = undefined; this.lost = 0; if (this.safe.y > p.y + 25 && this.time > (this.homeT || 0)) { this.homeT = this.time + 14; const s = this.safe; this.teleport(v(s.x, s.y + 0.3, s.z)); this.ev('respawn'); this.ev('home'); return; } if (this.check.y > p.y + 10) { this.toCheck(); this.ev('back'); return; } } } this.freeT += h; } else this.freeT = 0;
    if (this.mode === 'carried') { this.dropTop = p.y; copy(this.safe, p); this.safeT = 0; } /* 被夾下去不算墜落，不會又被帶回原處 */ else if (this.mode !== 'air' && !this.ride) { this.lost = 0; this.safeT += h; if (this.safeT > 0.5) { copy(this.safe, p); this.safeT = 0; this.dropTop = p.y; } } else if (this.ropes.some(r => r.state === 'attached' && !r.rescue && r.age > 1.2)) this.dropTop = p.y;
    // 母樹、種下種子
    if (!this.finished && this.opts.mode !== 'free') { const still = this.mode === 'ground' || this.mode === 'perch' || this.mode === 'trunk'; for (const m of w.mothers) if (!m.woke && ((m.i && this.mode === 'perch' && this.perch && this.perch.b.tree === m.tree.id) || (dist(p, m.pos) < (m.i ? 7.5 : 6.5) && (still || I.act || dist(p, m.pos) < 4)))) { this.wake(m.i); this.wakeI = m.i; this.wakeT = this.opts.quick ? 0 : WAKE; }
      if (this.mode === 'ground' && dist(p, add(w.plant, v(0, FOOT, 0))) < 3.6) { this.finished = this.woke >= 3 ? 'forest' : 'sprout'; this.finishT = 0; set(V, 0, 0, 0); this.ev('finish', { kind: this.finished, clock: this.clock }); } }
    this.recTimer += h; if (this.recTimer >= 0.1 && !this.finished) { this.recTimer -= 0.1; const r = this.ropes.find(r => r.state === 'attached'), a = r ? this.anchor(r) : null, o = x => +x.toFixed(2); this.ghost.push(o(p.x), o(p.y), o(p.z), a ? o(a.x) : 0, a ? o(a.y) : 0, a ? o(a.z) : 0, (this.mode === 'ground' ? 1 : this.mode === 'perch' ? 2 : 0) + (r ? r.side * 4 : 0)); } /* 幽靈：位置、鉤點、姿態，每 0.1 秒 7 個數 */
  }
  aimFlat() { const a = this.input.aim, l = Math.hypot(a.x, a.z) || 1; const f = v(a.x / l, 0, a.z / l), I = this.input; if (Math.hypot(I.mx, I.my) < 0.2) return f; return norm(v(f.x * I.my - f.z * I.mx, 0, f.z * I.my + f.x * I.mx)); }
  rescue() {
    const V = this.v, f = hlen(V) > 2 ? norm(v(V.x, 0, V.z)) : this.aimFlat(); let c = null; for (const [y, cone] of [[0.7, 0.7], [0.1, 0.9], [1.2, 1.3]]) { c = this.pick(norm(v(f.x, y, f.z)), cone, (k, x, yy) => yy < this.p.y + 1 ? false : k === KIND.DEAD ? false : 0); if (c) break; }
    if (!c) { for (let i = 0; i < 4 && !c; i++) { const a = i * 1.57 + 0.6; c = this.pick(norm(v(Math.cos(a), 0.5, Math.sin(a))), 0.8, (k, x, yy) => yy < this.p.y + 1 ? false : 0); }
      for (let i = 0; i < 6 && !c; i++) { const a = i * 1.047; c = this.pick(norm(v(Math.cos(a), -0.35, Math.sin(a))), 0.75, (k, x, yy) => yy < this.p.y - 30 || k === KIND.DEAD ? false : 0); } } if (!c) return; // 外圍沒有更高的抓點：斜下方也抓
    const r = this.ropes[0].state === 'idle' ? this.ropes[0] : this.ropes[1]; r.state = 'attached'; r.age = 0; r.seg = c.seg; r.pod = c.pod; r.t = c.t; r.off = c.pod ? sub(c.pos, c.pod.pos) : cp(c.off); r.kind = c.kind; r.hook = cp(c.pos); r.wraps = []; r.rescue = true; r.L = dist(c.pos, this.p) * 1.02; r.snapTo = r.L; r.reeled = 0; r.slide = 0; this.fallFrom = this.p.y; this.freeT = 0; this.stats.rescues++; this.stats.falls++; this.ev('rescue', { pos: cp(c.pos), side: r.side }); if (r.seg && r.seg.branch >= 0) this.wakeBranch(this.world.branches[r.seg.branch]);
  }
  toCheck() { const c = this.check; this.teleport(v(c.x, c.y + 0.3, c.z)); this.ev('respawn'); }
  energy() { const V = this.v; let e = 0.5 * C.mass * dot(V, V) + C.mass * C.g * this.p.y; for (const r of this.ropes) if (r.state === 'attached') { let q = this.anchor(r), tot = 0; for (const k of r.wraps) { tot += dist(q, k.p); q = k.p; } tot += dist(q, this.p); const x = Math.max(0, tot - r.L); e += 0.5 * C.EA / Math.max(4, r.L) * x * x; } for (const b of this.activeBr) e += 0.5 * b.K * dot(b.q, b.q) + 0.5 * b.M * dot(b.qd, b.qd); return e; }
}
