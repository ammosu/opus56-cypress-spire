// 新手引導與目標指示（純邏輯，不碰 DOM／three）：同一份給畫面與「只照提示做」的模擬玩家用
// 輸出：prompt（一次一句＋一個動作）、light（種子的光，停在下一個該鉤的地方）、goal（目的地）、why（沒反應的原因）
import { v, cp, add, sub, mul, dot, len, dist, hlen, norm, clamp } from './core/math.js';
import { KIND, TR } from './sim/world.js';
import { C, TOP_Y } from './sim/config.js';
import { buildNodes, findPath } from './sim/bot.js';
// act 對應按鍵；key 由介面依裝置換
export const P = {
  look: { t: '把畫面中央對準亮光', act: 'look' }, face: { t: '把畫面轉向葉子標記', act: 'look' }, move: { t: '往亮光走近一點', act: 'move' }, hook: { t: '圈套住亮光了，按住不放', act: 'hook' },
  swing: { t: '別放開，往前盪', act: 'move' }, release: { t: '往上盪了，放開！', act: 'release' }, again: { t: '在空中鉤住下一個亮光', act: 'hook' },
  reel: { t: '按著繩子，再按住收繩往上', act: 'reel' }, kick: { t: '蹬開樹幹', act: 'jump' }, let: { t: '到了，放開繩子', act: 'release' }, up: { t: '按住收繩，爬回上面', act: 'reel' }, drop: { t: '跳開，換個地方鉤', act: 'jump' },
  free: { t: '繩子卡住了，放開重來', act: 'release' },
  mother: { t: '走到母樹旁，喚醒它', act: 'move' }, plant: { t: '走進光環，種下種子', act: 'move' },
  rail: { t: '按住收繩，沿導軌滑上去', act: 'reel' }, tree: { t: '躲到樹下，白條會退', act: 'move' }, stay: { t: '躲好了，等白條退掉', act: null },
  pod: { t: '貨艙可以搭：鉤住它，收繩站上去', act: null },
  hide: { t: '白條滿了會被趕下去；樹下、枝葉裡看不見你', act: null }, dead: { t: '灰白的枯枝會斷，快換一根', act: null }, wake: { t: '母樹醒了，森林長上塔；繼續跟著亮光', act: null },
};
const WHY = { slip: '塔的陶瓷太滑，要鉤導軌、圓環或支臂', far: '太遠了，繩子只有 50 公尺', blocked: '中間被擋住了，換個角度', none: '那裡沒有可以鉤的東西', reel: '要先鉤住，才能收繩', heavy: '盪得太快，收不動；別推方向，會慢下來', jam: '繩子繞住枝幹了，放開再鉤', end: '繩子收到底了，放開再鉤高一點', jump: '人在空中沒有地方可以蹬，先鉤住', edge: '霧太濃走不出去，回頭往塔走', cut: '巡檢機剪斷了繩子', grab: '被巡檢機送下去了', blow: '被巡檢機吹開了', break: '枝條斷了', rescue: '繩子自動接住你了，對準下一個再鉤', back: '種子把你帶回上一棵母樹', home: '種子把你帶回剛才的落腳處' };
export class Guide {
  constructor(sim) { this.sim = sim; this.on = true; this.nodes = null; this.reset(); }
  reset() { this.t = 0; this.prompt = null; this.light = null; this.goal = null; this.why = null; this.path = null; this.nextPlan = 0; this.done = {}; this.count = {}; this.swings = 0; this.lesson = 0; this.bad = new Map(); this.bestD = 1e9; this.stuck = 0; this.note = null; this.noted = {}; this.told = {}; this.hotT = 0; this.shot = null; this.hid = null; this.nextHide = 0; this.pt = 0; this.wasAt = false; this.reelT = 0; this.shown = []; this.progress = { y: 0, woke: 0 }; }
  // 熟手常按著收繩盪、在空中按跳：同一句說過三次後，隔 25 秒才再說
  say(id, sec = 2.6) { if (this.why && this.why.id === id && this.t - this.why.at < 1.2) { this.why.until = this.t + sec; return; } if (id === 'heavy' || id === 'jump') { const q = this.told[id] = this.told[id] || { n: 0, at: -1e9 }; if (q.n >= 3 && this.t - q.at < 25) return; q.n++; q.at = this.t; } this.why = { id, text: WHY[id], at: this.t, until: this.t + sec }; }
  tell(id, sec = 4.5) { if (this.noted[id]) return; this.noted[id] = 1; this.note = { id, until: this.t + sec }; }
  // 為什麼沒鉤到
  missWhy(dir) { const S = this.sim, r0 = C.range, o = v(S.p.x, S.p.y + 0.7, S.p.z); const los = S.los; S.los = () => true; const c = S.pick(dir, C.aimCone); S.los = los; if (c) return 'blocked'; if (S.hitTower(o, dir, r0)) return 'slip'; C.range = 95; const f = S.pick(dir, 0.16); C.range = r0; return f ? 'far' : S.hitTower(o, dir, 120) ? 'far' : 'none'; }
  goalNow() { const S = this.sim, w = S.world, hd = this.hideAt(); if (hd) return hd; const m = w.mothers.find(m => !m.woke && m.pos.y > S.p.y - 45); return m ? { p: m.pos, m, label: '母樹' } : { p: v(w.plant.x, w.plant.y + 1, w.plant.z), end: true, label: '塔頂' }; }
  // 警報時：腳下這座苗圃的樹下就是最近的藏身處
  hideAt() { const S = this.sim, p = S.p, w = S.world; if (this.hid) { if (S.exposure > 0.3 && this.t - this.hid.at < 9 && S.mode === 'ground' && dist(p, this.hid.p) < 26) return this.hid; this.hid = null; this.path = null; this.nextHide = this.t + 6; } if (!(S.drones.alarm || S.exposure > 0.8) || S.mode !== 'ground' || this.t < (this.nextHide || 0) || S.cover > 0.55) return null; const f = S.floor && S.floor.ref; if (!f || w.plats[f.id] !== f) return null; let b = null; for (const t of w.trees) if (t.plat === f.id) { const d = Math.hypot(t.x - p.x, t.z - p.z); if (!b || d < b.d) b = { d, t }; } if (!b) return null; this.path = null; return this.hid = { p: v(b.t.x, b.t.y + 1.3, b.t.z), hide: true, label: '樹下', at: this.t }; }
  events(evs) { const S = this.sim; for (const e of evs) { const k = e.type; if (k === 'miss' || k === 'slip') this.say(this.missWhy(e.dir)); else if (k === 'break' && this.wasAt) this.say('break'); else if (WHY[k]) this.say(k, 3); if (k === 'attach' && e.kind === KIND.DEAD) this.tell('dead', 3); if (k === 'notice') this.tell('hide', 5); if (k === 'wake') { this.path = null; this.light = null; this.tell('wake', 7); }
      if (k === 'release' && this.prompt && this.prompt.id === 'free') { this.path = null; this.nextPlan = this.t + 0.4; this.stuck = 0; } if (k === 'back' || k === 'home' || k === 'respawn') { this.path = null; this.light = null; } if (k === 'release' || k === 'mantle') this.did(k === 'mantle' ? 'reel' : 'release'); if (k === 'attach') { this.stuck = 0; this.bestD = 1e9; this.did('hook'); if (this.lesson === 0) { this.swings++; if (this.swings > 1) this.did('again'); } } if (k === 'kick') this.did('kick'); if (k === 'arrive') { this.did('reel'); this.lastMantle = this.t; } if (k === 'mantle' || k === 'perch' || k === 'land') this.nextPlan = Math.min(this.nextPlan, this.t + 0.2); } }
  did(id) { this.count[id] = (this.count[id] || 0) + 1; }
  step(h, evs = []) {
    const S = this.sim, I = S.input, p = S.p; this.t += h; this.events(evs); if (this.why && this.t > this.why.until) this.why = null; if (this.note && this.t > this.note.until) this.note = null;
    if (S.launch && this.path && this.path.length && this.path[0].type === 'run') this.shot = this.path[0]; this.progress = { y: p.y, woke: S.woke }; const g = this.goal = S.finished ? null : this.goalNow(), at = S.ropes.find(r => r.state === 'attached' && !r.rescue), fly = S.ropes.some(r => r.state === 'fly'), busy = S.finished || S.wakeT > 0 || S.mode === 'carried' || !!S.launch;
    // 沒反應的原因：每一種按了沒用的情況都要說得出來
    if (!busy) { if (I.reel > 0 && !S.attached() && !fly && !(this.lastMantle > this.t - 0.9)) { this.reelT += h; if (this.reelT > 0.3) this.say('reel', 1.6); } else if (I.reel > 0 && at && at.T > C.reelForce * 1.9 && S.mode === 'air') { this.reelT += h; if (this.reelT > 0.6) this.say(at.wraps.length || len(S.v) < 9 ? 'jam' : 'heavy', 1.6); } else if (I.reel > 0 && at && at.L <= C.minLen + 0.05 && S.mode === 'air') { this.reelT += h; if (this.reelT > 0.7) this.say('end', 2); } else this.reelT = 0; if (I.jump && !this.pj && S.mode === 'air' && !S.attached() && S.coyote <= 0 && S.airT > 0.25) this.say('jump', 1.8); } this.pj = I.jump; for (const e of evs) if (e.type === 'mantle' || e.type === 'arrive') this.lastMantle = this.t;
    this.wasAt = !!at; S.prefer = this.on && this.light && !busy ? this.light : null; if (!this.on || busy || !g) { this.prompt = null; this.light = null; if (busy && !S.launch) this.path = null; return; }
    if (S.opts.mode !== 'story') { this.prompt = null; this.light = null; return; }
    // 一、選亮光
    const D = dist(p, g.p), still = S.mode !== 'air', close = still && S.mode === 'ground' && (D < 9 || (D < 30 && Math.abs(g.p.y - p.y) < 3)); let id = null;
    if (g.hide) { this.light = null; id = at ? 'let' : S.cover > 0.6 && hlen(sub(g.p, p)) < 3.4 ? 'stay' : 'tree'; }
    else if (close) { this.light = null; id = at ? 'let' : g.end ? 'plant' : 'mother'; }
    else { if (this.lesson === 0) this.lessonLight(at, g); else this.routeLight(at, still, g);
      const L = this.light, eye = v(p.x, p.y + 0.7, p.z); if (L) { const d = sub(L, eye), DL = len(d), ang = Math.acos(clamp(dot(norm(I.aim), norm(d)), -1, 1)); this.onLight = !!(S.cand && dist(S.cand.pos, L) < 5.5); this.lightD = DL;
        if (at) { const A = S.anchor(at), f = norm(v(I.aim.x, 0, I.aim.z)); if (this.lesson === 0) { const past = dot(sub(p, A), hlen(S.v) > 2 ? norm(v(S.v.x, 0, S.v.z)) : f) > 0; if (S.v.y > 1.2 && past && at.age > 0.5) { id = 'release'; this.rel = this.t; } else id = this.rel > this.t - 0.5 ? 'release' : 'swing'; } else if (at.kind === KIND.RAIL) id = 'rail'; else if (S.mode !== 'air' && at.T < 50 && at.age > 1.6 && !(I.reel > 0)) id = 'reel'; else id = dist(A, this.lightA || L) > 7 && at.age > 1.2 && this.t - (this.nodeT || 0) > 3.5 ? 'let' : 'reel'; }
        else if (fly) id = this.prompt ? this.prompt.id : 'hook'; else if (S.mode === 'trunk') id = 'kick'; else if (this.onLight) id = this.swings && this.lesson === 0 && !still ? 'again' : 'hook'; else if (ang > 0.14) id = 'look'; else id = DL > 46 || still ? 'move' : 'look'; } else if (S.mode === 'trunk') id = 'kick'; else if (still && D < 40) id = at ? 'let' : g.end ? 'plant' : 'mother'; }
    if (id === 'mother' || id === 'plant' || id === 'move' || id === 'tree') { const T = this.light || g.p, d = norm(v(T.x - p.x, 0, T.z - p.z)), f = norm(v(I.aim.x, 0, I.aim.z)), c = dot(d, f); if ((c < (this.facing ? 0.97 : 0.88) || (id === 'tree' && Math.abs(I.aim.y) > (this.facing ? 0.45 : 0.7))) && hlen(sub(T, p)) > 2.5) { id = 'face'; this.facing = true; } else this.facing = false; } else this.facing = false; // 走之前先面向那裡，不然會筆直走出平台
    if (still && !at && !this.note && !this.noted.pod && S.exposure > 0.3 && this.noted.hide && S.world.pods.some(q => q.vy > 0 && q.pos.y > p.y - 3 && dist(q.pos, p) < 40 && dot(norm(I.aim), norm(sub(q.pos, p))) > 0.8 && S.los(v(p.x, p.y + 0.7, p.z), v(q.pos.x * 1.07, q.pos.y, q.pos.z * 1.07), null))) this.tell('pod', 4.5);
    { const rs = S.ropes.find(r => r.state === 'attached' && r.rescue); if (rs && rs.age > 1.4 && !g.hide && !this.onLight) { if (rs.L > C.minLen + 1.2) { id = 'up'; this.endT = 0; } else if ((this.endT = (this.endT || 0) + h) > 2.5) id = 'drop'; } else this.endT = 0; } // 掛在自動繩上、亮光搆不到：先收繩爬上去
    // 二、會了就收起提示，卡住再出現
    if (at && this.lesson > 0 && this.stuck > 5.5) { id = 'free'; if (this.stuck > 7 && this.path && this.path.length) { this.bad.set(this.path[0].id, this.t + 40); } } const near = this.light ? dist(p, this.light) : D; if (near < this.bestD - 1.5) { this.bestD = near; this.stuck = 0; } else this.stuck += h; const learned = { rail: 4, hook: 5, look: 1e9, reel: 4, release: 3, again: 3, kick: 2 }[id], quiet = this.lesson > 0 && (id === 'look' ? (this.count.hook || 0) > 6 : learned && (this.count[id] || 0) >= learned) && this.stuck < 5 && id !== 'free'; if (quiet) id = null;
    if (!id && !this.light && !quiet) { if ((this.mute = (this.mute || 0) + h) > 3) { this.mute = 0; this.path = null; this.nextPlan = this.t; } } else this.mute = 0; // 保險：不能什麼都不說
    if (this.note && id === 'rail') this.note.until += h; else if (this.note && id !== 'release') id = this.note.id; if (this.t < 2.8) id = null; // 先看完目標
    const cur = this.prompt ? this.prompt.id : null; if (id !== cur && (this.t - this.pt > (cur === 'look' || cur === 'move' || cur === null ? 0.12 : 0.3) || id === 'release')) { this.prompt = id ? { id, ...P[id] } : null; this.pt = this.t; if (id && !this.shown.includes(id)) this.shown.push(id); }
    if (this.lesson === 0 && (this.swings >= 4 || (this.t > 75 && this.swings >= 2)) && !at) { this.lesson = 1; this.path = null; this.light = null; }
  }
  setLight(q, a) { if (!this.light || dist(q, this.light) > 0.5) { this.bestD = 1e9; this.stuck = 0; this.nodeT = this.t; } this.light = cp(q); this.lightA = a || this.light; }
  // 第一課：前方的粗枝，適合盪過去
  lessonLight(at, g) {
    const S = this.sim, p = S.p; if (this.light && !at && dist(p, this.light) < 47 && this.light.y > p.y + 4 && this.t - (this.nodeT || 0) < 14 && (this.steps_ = (this.steps_ || 0) + 1) % 15) return; const A = at ? S.anchor(at) : null; if (at && this.light && dist(A, this.light) > 7 && dist(p, this.light) < 48 && S.los(v(p.x, p.y + 0.7, p.z), this.light, null)) return; if (this.t < (this.nextL || 0)) return; this.nextL = this.t + 0.25;
    const R = Math.hypot(p.x, p.z), sp = hlen(S.v), to = norm(v(g.p.x - p.x, 0, g.p.z - p.z)), tan = v(-p.z / R, 0, p.x / R), s = dot(tan, sp > 3 ? S.v : to) >= 0 ? 1 : -1, inn = v(-p.x / R, 0, -p.z / R); let f = sp > 4 ? norm(v(S.v.x, 0, S.v.z)) : to; f = norm(add(add(mul(f, 0.6), mul(tan, s * 0.8)), mul(inn, R > 125 ? 0.8 : R < 60 ? -0.9 : 0)));
    let best = null; for (const [pt, cone] of [[0.45, 0.45], [0.7, 0.7], [0.4, 1.2]]) { best = S.pick(norm(v(f.x, pt, f.z)), cone, (k, x, y, z, seg) => k !== KIND.LIMB || y < p.y + 8 || y > p.y + 30 || (A && Math.hypot(x - A.x, z - A.z) < 11) || Math.hypot(x - p.x, z - p.z) < 9 ? false : 0); if (best) break; }
    if (best) this.setLight(best.pos); else if (this.light && dist(p, this.light) > 48) this.light = null; if (!this.light) { this.lesson = 1; this.path = null; }
  }
  // 之後：沿著算好的路線一站一站往上
  routeLight(at, still, g) {
    const S = this.sim, p = S.p, eye = v(p.x, p.y + 0.7, p.z); if (!this.nodes) this.nodes = buildNodes(S);
    if (this.path && this.path.length && !this.light) this.setLight(this.path[0].a); // 走近目標時熄掉的光，離開後要再亮
    if (this.shot && (still || at)) { const q = this.shot; this.shot = null; if (!(still && dist(p, q.p) < 8)) { for (const n of this.nodes) if (n.ref === q.ref) this.bad.set(n.id, this.t + 60); this.path = null; this.light = null; this.nextPlan = this.t; } }
    if (still && !at && this.path && this.path.length && S.exposure > 0.5 && this.t > (this.hotT || 0) && (this.path[0].type === 'run' || this.path[0].type === 'ring')) { this.hotT = this.t + 5; this.path = null; this.nextPlan = this.t; } // 白條過半：把亮光帶往樹那邊
    if (this.light && this.path && this.path.length && this.t - this.nodeT > 14) { this.bad.set(this.path[0].id, this.t + 60); this.path = null; }
    if ((!this.path || !this.path.length) && this.t >= this.nextPlan) { this.nextPlan = this.t + 1; for (const [k, u] of this.bad) if (u < this.t) this.bad.delete(k); const N = this.bad.size ? this.nodes.filter(n => !this.bad.has(n.id)).map((n, i) => ({ ...n, oid: n.id, id: i })) : this.nodes; this.path = findPath(S, N, p, g.p, 46, g.m && g.m.i ? 19 : 12); if ((!this.path || !this.path.length) && g.p.y > p.y + 50) { let b = null; for (const n of N) { if (n.p.y < p.y + 30 || n.p.y > p.y + 75) continue; const e = Math.hypot(n.p.x - p.x, n.p.z - p.z); if (!b || e < b.e) b = { e, n }; } if (b) this.path = findPath(S, N, p, b.n.p, 46, 8); } if (this.path) for (const n of this.path) if (n.oid !== undefined) n.id = n.oid; if (this.path && this.path.length) this.setLight(this.path[0].a); }
    if (!this.path || !this.path.length) { if (this.light && (dist(p, this.light) > 49 || this.t - (this.nodeT || 0) > 12)) this.light = null; if (!this.light) { const c = S.pick(norm(v(g.p.x - p.x, Math.max(8, g.p.y - p.y), g.p.z - p.z)), 0.8, (k, x, y) => y > p.y + 5 && k !== KIND.DEAD ? 0 : false); if (c) this.setLight(c.pos); } return; }
    if (still && dist(p, this.path[0].p) < (this.path[0].type === 'run' ? 6 : 4.6)) { this.path.shift(); if (!this.path.length) { this.nextPlan = this.t; this.light = null; return; } this.setLight(this.path[0].a); }
    if (still && this.path.length > 1 && dist(p, this.path[1].p) < 30 && S.los(eye, this.path[1].a, null)) { this.path.shift(); this.setLight(this.path[0].a); }
    if (!at && dist(p, this.path[0].type === 'run' ? this.path[0].a : this.path[0].p) > 56) { this.path = null; this.light = null; this.nextPlan = Math.min(this.nextPlan, this.t + 0.3); return; } if (!at && this.t - (this.losT || 0) > 0.6) { this.losT = this.t; if (!S.los(eye, this.path[0].a, null)) { this.block = (this.block || 0) + 1; if (this.block > 3 && still) { this.block = 0; this.bad.set(this.path[0].id, this.t + 40); this.path = null; this.nextPlan = this.t; } } else this.block = 0; }
  }
}
// 什麼都不懂的玩家：只看得到提示、亮光、白圈與目的地箭頭。沒被提示過的動作就不會做；反應慢、瞄不準。
export class Literal {
  constructor(sim, guide, seed = 1) { this.sim = sim; this.g = guide; this.know = {}; this.aim = cp(sim.input.aim); this.seen = 0; this.last = null; this.down = 0; this.hold = false; this.s = seed; this.w = 0; }
  rnd() { this.s = (this.s * 16807) % 2147483647; return this.s / 2147483647; }
  step(h) {
    const S = this.sim, I = S.input, G = this.g, pr = G.prompt, id = pr && pr.id; I.jump = false; if (id !== this.last) { this.last = id; this.seen = 0; } this.seen += h; if (id && this.seen > 0.5) this.know[pr.id] = 1; const K = this.know, rd = this.seen > 0.45;
    I.mx = 0; I.my = 0; I.reel = 0; if (S.finished) { I.hook[0] = I.hook[1] = false; return; }
    const T = G.light || (G.goal && G.goal.p); if (T && (K.look || K.face) !== undefined || (T && (id === 'look' || id === 'face'))) { this.w -= h; if (this.w <= 0) { this.w = 0.5; this.j = v((this.rnd() - 0.5) * 0.09, (this.rnd() - 0.5) * 0.07, (this.rnd() - 0.5) * 0.09); } const d = norm(add(norm(sub(T, v(S.p.x, S.p.y + 0.7, S.p.z))), this.j)); this.aim = norm(add(this.aim, mul(sub(d, this.aim), 1 - Math.exp(-h * 5)))); } I.aim = this.aim;
    const at = S.attached(), any = S.ropes.some(r => r.state !== 'idle' && !r.rescue); const kh = K.hook || K.again;
    if (!any) { if (this.hold && this.down > 0.7) { this.hold = false; this.down = 0; } else if (!this.hold && kh && G.onLight && G.light) { this.down += h; if (this.down > 0.4) { this.hold = true; this.down = 0; } } else if (this.hold) this.down += h; else this.down = 0; if ((id === 'move' || id === 'mother' || id === 'plant' || id === 'tree') && rd) I.my = 1; if (id === 'up' && rd) I.reel = 1; if (id === 'drop' && rd) I.jump = true; if (S.mode === 'trunk' && K.kick) { this.kt = (this.kt || 0) + h; if (this.kt > 0.8) { this.kt = 0; I.jump = true; } } }
    else { this.down = 0; if ((id === 'release' && this.seen > 0.18) || ((id === 'let' || id === 'free') && rd)) this.hold = false; else if (G.lesson === 0) I.my = K.swing ? 1 : 0; else if (K.reel || id === 'rail') { I.reel = 1; } }
    I.hook[0] = this.hold; I.hook[1] = false;
  }
}
