// 塔的維護機械：把人當異物。沿導軌靠近 → 提醒 → 噴氣推開／剪繩／夾住送下一層。
import { v, cp, copy, add, sub, mul, mad, dot, len, dist, norm, clamp, lerp, hlen, approach, smooth } from '../core/math.js';
import { KIND, TR } from './world.js';
import { C } from './config.js';
const onTowerKind = k => k === KIND.RAIL || k === KIND.RING || k === KIND.ARM || k === KIND.POD;
export class Drones {
  constructor(sim) { this.sim = sim; this.list = []; }
  reset() { const w = this.sim.world; this.alert = 0; this.alarm = false; this.quiet = 0; this.list = []; const ys = [58, 98, 150, 205, 250, 300, 350, 405, 455, 505, 555]; ys.forEach((y, i) => { const a = (i * 3 % 8) / 8 * Math.PI * 2 + 0.2; this.list.push({ id: i, a, y, homeY: y, homeA: a, p: v(Math.cos(a) * 32.4, y, Math.sin(a) * 32.4), v: v(), state: 'patrol', t: i * 1.7, act: 0, arm: 0, light: 0, face: v(Math.cos(a), 0, Math.sin(a)) }); }); }
  step(h) {
    const S = this.sim, p = S.p, r = Math.hypot(p.x, p.z), y = p.y; let rate = 0; const att = S.ropes.some(q => q.state === 'attached' && onTowerKind(q.kind) && !q.pod && (q.seg.plat === undefined)), near = r < TR + 15, rail = S.ropes.some(q => q.state === 'attached' && q.kind === KIND.RAIL);
    const onDeck = S.mode === 'ground' && S.floor && S.floor.type === 'metal'; if (S.ride) rate = -0.35; else if (S.ropes.some(q => q.state === 'attached' && q.pod)) rate = -0.05; else if (rail) rate = 0.24; else if (att || onDeck) rate = 0.16; else if (near) rate = 0.12 * (1 - S.cover); else rate = -0.22;
    if (S.cover > 0.55) rate = Math.min(rate, 0) - 0.4 * S.cover; else rate *= 1 - S.fog * 0.5; if (y < 24) rate = -0.3; if (S.time < this.quiet) rate = -0.3; if (S.finished || S.wakeT > 0) rate = -0.8;
    const was = S.exposure; S.exposure = clamp(was + rate * h); if (was < 0.35 && S.exposure >= 0.35) S.ev('notice'); if (!this.alarm && S.exposure >= 1) { this.alarm = true; S.ev('alarm'); } if (this.alarm && S.exposure < 0.25) { this.alarm = false; S.ev('calm'); }
    this.alert = approach(this.alert, this.alarm ? 1 : S.exposure * 0.6, h * 1.5);
    let best = null; if (this.alarm) for (const d of this.list) { const e = Math.abs(d.y - y) + Math.abs(ang(d.a, Math.atan2(p.z, p.x))) * 14; if (d.state !== 'cool' && (!best || e < best.e)) best = { e, d }; }
    for (const d of this.list) this.one(d, h, best && best.d === d);
  }
  one(d, h, chosen) {
    const S = this.sim, p = S.p; d.t += h; const pa = Math.atan2(p.z, p.x); d.light = approach(d.light, chosen ? 1 : 0.15, h * 2);
    if (d.state === 'cool') { d.act -= h; if (d.act <= 0) d.state = 'patrol'; }
    if (chosen && d.state === 'patrol') { d.state = 'chase'; S.ev('chase', { pos: cp(d.p) }); } if (!chosen && (d.state === 'chase' || d.state === 'warn')) { d.state = 'patrol'; }
    if (d.state === 'patrol' || d.state === 'cool') { const ty = d.homeY + Math.sin(d.t * 0.21 + d.id) * 13; d.y = approach(d.y, ty, 3.2 * h); d.a += clamp(ang(d.a, d.homeA), -1, 1) * 0.5 * h; const T = v(Math.cos(d.a) * 32.4, d.y, Math.sin(d.a) * 32.4); this.fly(d, T, h, 5); d.face = norm(v(d.p.x, 0, d.p.z)); d.arm = approach(d.arm, 0, h); return; }
    const to = sub(p, d.p), D = len(to); d.face = d.state === 'carry' ? (hlen(d.v) > 1 ? norm(v(d.v.x, 0, d.v.z)) : d.face) : norm(to); if (d.state === 'carry' && Math.abs(d.face.y) > 0.3) d.face = norm(v(d.p.x, 0, d.p.z)); d.y = d.p.y; d.a = Math.atan2(d.p.z, d.p.x);
    if (d.state === 'chase') { const off = norm(v(d.p.x - p.x, 0.25 * D, d.p.z - p.z)); this.fly(d, add(p, mul(off, 4.6)), h, 11.5); d.arm = approach(d.arm, D < 14 ? 1 : 0.2, h * 1.2); if (D < 6.8) { d.state = 'warn'; d.act = 1.5; S.ev('warn', { pos: cp(d.p) }); } }
    else if (d.state === 'warn') { const off = norm(v(d.p.x - p.x, 1.5, d.p.z - p.z)); this.fly(d, add(p, mul(off, 4.2)), h, 14); d.act -= h; if (D > 11) d.state = 'chase'; else if (d.act <= 0) this.expel(d, D); }
    else if (d.state === 'carry') { d.act -= h; const T = d.drop; this.fly(d, T, h, 17); d.tc = (d.tc || 0) + h; const g = add(d.p, v(0, -1.7, 0)); if (d.tc < 0.5) { const k = Math.min(1, h * (5 + d.tc * 60)); p.x += (g.x - p.x) * k; p.y += (g.y - p.y) * k; p.z += (g.z - p.z) * k; } else copy(p, g); copy(S.v, d.v); S.fallFrom = p.y; if (dist(d.p, T) < 1.4 || d.act <= 0) { S.mode = 'air'; S.v = v(d.v.x * 0.5, -1, d.v.z * 0.5); d.state = 'cool'; d.act = 9; this.end(); S.ev('dropped', { pos: cp(p) }); } }
  }
  expel(d, D) {
    const S = this.sim, p = S.p, roped = S.ropes.filter(r => r.state === 'attached'); S.stats.caught++; const out = norm(v(p.x, 0, p.z)), n = S.stats.caught % 2 ? S.stats.caught % 4 === 1 ? 1 : 2 : 0; // 第一次剪繩或吹開，第二次就夾走
    if (roped.length && n && (n === 1 || roped.some(r => r.kind === KIND.RAIL))) { for (const r of roped) S.detach(r); S.v.x += out.x * 5; S.v.z += out.z * 5; S.v.y += 2; S.ev('cut', { pos: cp(p) }); }
    else if (n === 0 && p.y > 60) { for (const r of S.ropes) S.detach(r); S.mode = 'carried'; S.perch = S.wall = null; const a = Math.atan2(p.z, p.x) + 0.3, R = 62; let b = null; for (const P of S.world.plats) if (P.type !== 'pod' && P.y < p.y - 24 && P.y > p.y - 75) { const e = Math.hypot(P.x - p.x, P.z - p.z) + Math.abs(p.y - P.y - 42) * 0.8; if (!b || e < b.e) b = { e, P }; } // 送回下面一座苗圃，放在樹旁
      d.drop = b ? v(b.P.x + (p.x - b.P.x) * 0.1, b.P.y + 5.5, b.P.z + (p.z - b.P.z) * 0.1) : v(Math.cos(a) * R, p.y - 24, Math.sin(a) * R); d.state = 'carry'; d.act = 7; d.tc = 0; S.ev('grab', { pos: cp(p) }); return; }
    else { if (S.mode !== 'air') { S.mode = 'air'; S.perch = S.wall = null; } S.noPerch = S.time + 0.5; S.v.x = S.v.x * 0.3 + out.x * 15; S.v.z = S.v.z * 0.3 + out.z * 15; S.v.y = Math.max(S.v.y, 0) + 4; S.ev('blow', { pos: cp(d.p), dir: out }); }
    d.state = 'cool'; d.act = 8; this.end();
  }
  end() { this.alarm = false; this.sim.exposure = 0.1; this.quiet = this.sim.time + 8; }
  fly(d, T, h, sp) { const to = sub(T, d.p), D = len(to), want = mul(to, Math.min(sp, D * 3) / (D || 1)); d.v.x += (want.x - d.v.x) * Math.min(1, 4 * h); d.v.y += (want.y - d.v.y) * Math.min(1, 4 * h); d.v.z += (want.z - d.v.z) * Math.min(1, 4 * h); mad(d.p, d.v, h); const r = Math.hypot(d.p.x, d.p.z); if (r < 32 && r > 0.01) { d.p.x *= 32 / r; d.p.z *= 32 / r; } }
}
const ang = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
