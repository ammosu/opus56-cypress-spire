// 樹與塔的差別有沒有成立：同一隻自動玩家只走樹／只走塔／混走，量每層時間、偵測、斷枝、掩蔽、擺盪比例。
// node tools/duel.mjs [route=tree|tower|any] [seed] [skill]；不帶參數時三種路線 × 2 種子平行跑
import { spawn } from 'node:child_process'; import { fileURLToPath } from 'node:url';
const [route, seed = 1, skill = 'expert'] = process.argv.slice(2);
if (!route) { const jobs = []; for (const r of ['tree', 'tower', 'any']) for (const s of [1, 2]) jobs.push(new Promise(ok => { const c = spawn('node', [fileURLToPath(import.meta.url), r, s, process.env.SKILL || 'expert']); let o = ''; c.stdout.on('data', d => o += d); c.stderr.on('data', d => o += d); c.on('close', () => ok(o)); })); for (const j of jobs) process.stdout.write(await j); }
else {
  const { Sim } = await import('../src/sim/sim.js'), { Bot } = await import('../src/sim/bot.js'), { C, LAYERS } = await import('../src/sim/config.js'), { KIND } = await import('../src/sim/world.js');
  const S = new Sim({ mode: 'story' }), B = new Bot(S, { skill, seed: +seed, route, ending: route === 'tower' ? 'sprout' : 'forest', ...(route === 'tower' ? { goals: [{ p: S.world.plant, end: true }] } : {}) }); let t = 0; const n = { notice: 0, alarm: 0, cut: 0, blow: 0, grab: 0, crack: 0, break: 0, spring: 0 }, at = {}; let ex = 0, cov = 0, reel = 0, swing = 0, rail = 0, vmaxRail = 0, bend = 0; const sum = [0, 0, 0, 0, 0], mm = [];
  while (!S.finished && t < 700) { B.step(C.H); S.step(C.H); t += C.H; for (const e of S.events.splice(0)) { if (e.type in n) n[e.type]++; if (e.type === 'attach') at[e.kind] = (at[e.kind] || 0) + 1; if (e.type === 'wake') mm.push(Math.round(t)); }
    ex += S.exposure * C.H; cov += (S.cover > 0.55) * C.H; const r = S.ropes.find(r => r.state === 'attached'); if (r && S.input.reel > 0) reel += C.H; else if (r) swing += C.H; if (r && r.kind === KIND.RAIL) { rail += C.H; vmaxRail = Math.max(vmaxRail, S.v.y); } if (r && r.seg && r.seg.branch >= 0) { const q = S.world.branches[r.seg.branch].q; bend = Math.max(bend, Math.hypot(q.x, q.y, q.z)); } }
  const pc = x => (x / t * 100).toFixed(0) + '%', name = Object.fromEntries(Object.entries(KIND).map(([a, b]) => [b, a]));
  console.log(`${route} s${seed} ${S.finished || '沒到'} ${t.toFixed(0)}s 高 ${S.p.y.toFixed(0)} 母樹@${mm} 層 ${S.stats.layerT.map(x => x.toFixed(0)).join('/')} 擺 ${S.stats.swings} | 暴露均 ${(ex / t).toFixed(2)} 掩蔽 ${pc(cov)} 收繩 ${pc(reel)} 純擺 ${pc(swing)} 軌 ${pc(rail)} 軌升 ${vmaxRail.toFixed(1)} m/s 枝彎 ${bend.toFixed(1)} m | ${Object.entries(n).filter(e => e[1]).map(e => e.join(' ')).join('、')} 救援 ${S.stats.rescues} | ${Object.entries(at).map(([k, c]) => name[k] + ' ' + c).join(' ')}`);
}
