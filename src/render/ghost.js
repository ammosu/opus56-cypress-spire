// 計時的幽靈：重播最快那一次。錄的是位置、鉤點與姿態（每 0.1 秒 7 個數），用同一副角色骨架重擺出來
import * as THREE from 'three';
import * as B from './body.js';
import { Ranger } from './actors.js';
import { clamp, lerp } from '../core/math.js';
export const GS = 7; const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), MODE = ['air', 'ground', 'perch'];
const ghostMat = () => new THREE.ShaderMaterial({ transparent: true, uniforms: { uK: { value: 1 } }, vertexShader: `#include <common>
#include <skinning_pars_vertex>
varying vec3 vN, vP; void main(){
#include <beginnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <skinning_vertex>
 vec4 mv=modelViewMatrix*vec4(transformed,1.); vN=normalMatrix*objectNormal; vP=-mv.xyz; gl_Position=projectionMatrix*mv; }`, fragmentShader: `uniform float uK; varying vec3 vN, vP; void main(){ float f=pow(1.-abs(dot(normalize(vN),normalize(vP))),1.5); gl_FragColor=vec4(mix(vec3(.16,.5,.46),vec3(.75,1.7,1.5),f),(.2+.65*f)*uK); }` });
export class Ghost {
  constructor(src, scene) { // 複製主角的節點（共用幾何），骨架與下襬各自一份
    const m = this.mat = ghostMat(), g = this.r = Object.create(Ranger.prototype), map = new Map(); g.root = src.root.clone(true); const A = [], C = []; src.root.traverse(o => A.push(o)); g.root.traverse(o => C.push(o)); A.forEach((o, i) => map.set(o, C[i])); const M = o => map.get(o);
    g.torso = M(src.torso); g.pel = M(src.pel); g.head = M(src.head); g.arm = src.arm.map(a => ({ g: M(a.g), h: M(a.h), fist: M(a.fist), open: M(a.open) })); g.leg = src.leg.map(a => ({ b: M(a.b), c: M(a.c) })); g.jr = B.rig(B.JB); g.lr = B.rig(B.LB); for (const o of A) if (o.isSkinnedMesh) (o.skeleton === src.jr.sk ? g.jr : g.lr).bind(M(o));
    const old = M(src.skirt.mesh); old.parent.remove(old); g.skirt = new B.Skirt(m); g.root.add(g.skirt.mesh); g.root.traverse(o => { if (o.isMesh) { if (o.material.transparent && o !== g.skirt.mesh) o.visible = false; o.material = m; o.castShadow = o.receiveShadow = false; } });
    g.light = new THREE.SpotLight(); g.f = V(0, 0, -1); g.u = V(0, 1, 0); g.H = [V(), V()]; g.K = [V(), V()]; g.phase = 0; g.first = true; g.hand = [V(), V()]; g.noz = [V(), V()]; g.lastV = V(); g.po = { roll: 0, yaw: 0, bend: 0, lean: 0 }; g.ext = [0, 0];
    this.rope = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).translate(0, 0.5, 0), m); this.rope.frustumCulled = false; this.root = new THREE.Group(); this.root.add(g.root, this.rope); this.root.visible = false; scene.add(this.root);
    this.s = { mode: 'air', p: V(), v: V(), time: 0, landT: 0, wind: V(), cand: null, wall: null, mt: { k: 0, dir: V() }, input: { reel: 0 }, ropes: [0, 1].map(side => ({ side, state: 'idle', hook: V(), wraps: [], age: 0 })) }; this.v = V();
  }
  reset() { this.r.first = true; this.k = -1; }
  update(d, t, dt, me) {
    const n = d.length / GS | 0, x = t * 10, i = Math.min(n - 2, x | 0); if (i < 1 || n < 4) { this.root.visible = false; return; } this.root.visible = true; const f = clamp(x - i), at = (k, o) => d[clamp(k, 0, n - 1) * GS + o], s = this.s, P = (k, o) => V(at(k, o), at(k, o + 1), at(k, o + 2)), a = P(i - 1, 0), b = P(i, 0), c = P(i + 1, 0), e = P(i + 2, 0);
    s.p.set(...['x', 'y', 'z'].map(q => { const v = b[q], w = c[q], m0 = (c[q] - a[q]) / 2, m1 = (e[q] - b[q]) / 2, f2 = f * f, f3 = f2 * f; return (2 * f3 - 3 * f2 + 1) * v + (f3 - 2 * f2 + f) * m0 + (3 * f2 - 2 * f3) * w + (f3 - f2) * m1; })); if (b.distanceTo(c) > 6) { s.p.copy(c); this.r.first = true; }
    this.v.subVectors(c, b).multiplyScalar(10); if (this.r.first) s.v.copy(this.v); else s.v.lerp(this.v, 1 - Math.exp(-dt * 12)); const code = at(i, 6), md = code & 3, side = code >> 2 & 1, on = !!(at(i, 3) || at(i, 5)); s.mode = MODE[md] || 'air'; s.time = t; s.ropes.forEach((r, j) => { if (on && j === side) { const h = P(i, 3); if (r.state !== 'attached' || h.distanceTo(r.hook) > 3) r.age = 0; r.state = 'attached'; r.hook.copy(h); r.age += dt; } else { r.state = 'idle'; r.age = 0; } });
    const aim = s.v.lengthSq() > 1 ? V().copy(s.v).normalize() : V(-s.p.x, 0, -s.p.z).normalize(); aim.y = clamp(aim.y, -0.4, 0.4); this.r.update(s, dt, aim); const near = me ? s.p.distanceTo(me) : 9; this.mat.uniforms.uK.value = lerp(0.12, 1, clamp((near - 1.2) / 4)); // 疊在自己身上時讓開
    this.rope.visible = on; if (on) { const h = this.r.hand[side], k = s.ropes[side].hook, D = V().subVectors(k, h), L = D.length() || 1; this.rope.position.copy(h); this.rope.scale.set(0.02, L, 0.02); this.rope.quaternion.setFromUnitVectors(V(0, 1, 0), D.divideScalar(L)); }
  }
}
// 每 50 m 一道關：第一次到這個高度的時刻，和幽靈比快慢
export const gates = d => { const o = []; for (let i = 0; i < d.length / GS; i++) while (d[i * GS + 1] >= (o.length + 1) * 50) o.push(i / 10); return o; };
