// 時段、天空、共用 uniform、級聯陰影
import * as THREE from 'three';
import { lerp, clamp, smooth } from '../core/math.js';
const c3 = (r, g, b) => new THREE.Vector3(r, g, b);
export const G = { resH: 1080, tanH: 0.6, /* 算圖高度（像素）、半視角正切 */ uTime: { value: 0 }, uWindV: { value: new THREE.Vector4(1, 0, 0.6, 0) }, uSunDir: { value: c3(0, 1, 0) }, uSunCol: { value: c3(1, 1, 1) }, uZen: { value: c3(0, 0, 0) }, uHor: { value: c3(0, 0, 0) }, uAmb: { value: c3(0, 0, 0) }, uFog: { value: c3(0, 0, 0) }, uStar: { value: 0 }, uBelow: { value: 0 }, uPlayer: { value: c3(0, 0, 0) }, uMoss: { value: [0, 1, 2, 3, 4].map(() => new THREE.Vector4(0, -999, 0, 0)) }, uMossK: { value: [0, 0, 0, 0, 0] }, /* 苔跟著活根繞塔的斜率 */ uAlert: { value: new THREE.Vector4(0, 0, 0, 0) } };
// 隨高度推進的時段：清晨 → 上午 → 雲中 → 黃昏 → 星夜
const KEYS = [
  { y: 0, az: -0.85, el: 0.5, sun: [5.4, 4.1, 2.65], zen: [0.2, 0.42, 0.68], hor: [0.62, 0.76, 0.8], amb: [0.37, 0.46, 0.42], fog: [0.25, 0.345, 0.335], star: 0, exp: 1.25 },
  { y: 75, az: -0.8, el: 0.72, sun: [5.6, 4.8, 3.7], zen: [0.16, 0.4, 0.78], hor: [0.68, 0.84, 0.92], amb: [0.4, 0.52, 0.6], fog: [0.44, 0.58, 0.66], star: 0, exp: 0.95 },
  { y: 160, az: -0.75, el: 0.62, sun: [4.6, 4.2, 3.6], zen: [0.4, 0.55, 0.72], hor: [0.8, 0.88, 0.94], amb: [0.68, 0.78, 0.86], fog: [0.78, 0.86, 0.9], star: 0, exp: 0.72 },
  { y: 235, az: -0.7, el: 0.3, sun: [5.4, 3.7, 2.0], zen: [0.16, 0.3, 0.6], hor: [1.0, 0.72, 0.5], amb: [0.44, 0.46, 0.56], fog: [0.7, 0.56, 0.5], star: 0, exp: 0.78 },
  { y: 370, az: -0.65, el: 0.105, sun: [5.0, 2.2, 0.85], zen: [0.09, 0.13, 0.34], hor: [1.05, 0.46, 0.25], amb: [0.3, 0.27, 0.4], fog: [0.62, 0.36, 0.34], star: 0.12, exp: 0.86 },
  { y: 470, az: -0.6, el: 0.35, sun: [0.52, 0.66, 1.0], zen: [0.011, 0.02, 0.06], hor: [0.13, 0.09, 0.135], amb: [0.095, 0.118, 0.19], fog: [0.055, 0.062, 0.11], star: 0.85, exp: 1.5 },
  { y: 600, az: -0.6, el: 0.6, sun: [0.52, 0.7, 1.12], zen: [0.004, 0.0085, 0.028], hor: [0.026, 0.04, 0.078], amb: [0.07, 0.096, 0.165], fog: [0.022, 0.032, 0.062], star: 1, exp: 1.6 },
  // 600 以上只有結局用：月落、天光、日出（平常玩的高度會先夾在 600）
  { y: 645, az: -0.56, el: 0.3, sun: [0, 0, 0], zen: [0.02, 0.04, 0.12], hor: [0.2, 0.14, 0.2], amb: [0.1, 0.12, 0.2], fog: [0.1, 0.085, 0.14], star: 0.5, exp: 1.45 },
  { y: 646, az: -0.516, el: -0.02, sun: [0, 0, 0], zen: [0.02, 0.04, 0.12], hor: [0.2, 0.14, 0.2], amb: [0.1, 0.12, 0.2], fog: [0.1, 0.085, 0.14], star: 0.5, exp: 1.45 },
  { y: 700, az: -0.516, el: 0.03, sun: [2.6, 0.95, 0.3], zen: [0.07, 0.13, 0.34], hor: [0.95, 0.44, 0.28], amb: [0.24, 0.24, 0.36], fog: [0.46, 0.29, 0.32], star: 0.08, exp: 1.05 },
  { y: 800, az: -0.516, el: 0.17, sun: [6.0, 3.9, 2.0], zen: [0.13, 0.29, 0.62], hor: [1.05, 0.72, 0.5], amb: [0.42, 0.44, 0.52], fog: [0.62, 0.52, 0.5], star: 0, exp: 0.86 },
];
export const BASE_AZ = 0.85; // 開場方向：逆光看塔
export function todAt(y) {
  let i = 0; while (i < KEYS.length - 2 && y > KEYS[i + 1].y) i++; const a = KEYS[i], b = KEYS[i + 1], t = smooth(a.y, b.y, y), m = (p, q) => p.map((x, k) => lerp(x, q[k], t));
  // 夕陽落下後由月光接手：仰角先沉再升
  let el = lerp(a.el, b.el, t), az = lerp(a.az, b.az, t), sun = m(a.sun, b.sun); if (a.y === 370) { if (t < 0.5) { el = lerp(0.105, 0.0, t * 2); const k = 1 - t * 2; sun = a.sun.map(x => x * k * k); } else { el = 0.6; az = -0.6; const k = t * 2 - 1; sun = b.sun.map(x => x * k); } } if (a.y === 470) { el = 0.6; }
  return { el, az, sun, zen: m(a.zen, b.zen), hor: m(a.hor, b.hor), amb: m(a.amb, b.amb), fog: m(a.fog, b.fog), star: lerp(a.star, b.star, t), below: smooth(150, 250, y), exp: lerp(a.exp, b.exp, t) };
}
export const SKY_GLSL = /* glsl */`
uniform vec3 uSunDir, uSunCol, uZen, uHor, uAmb, uFog; uniform float uStar, uTime;
float h31(vec3 p){ p = fract(p*.1031); p += dot(p, p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vn3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec3 skyBase(vec3 d){ float h = max(d.y, 0.); vec3 c = mix(uHor, uZen, 1.-exp(-h*3.6)); c = mix(c, uHor*.8, smoothstep(0.,-.25,d.y)); float s = max(dot(d,uSunDir),0.); float low = 1.-smoothstep(.0,.5,uSunDir.y); c += uSunCol*(pow(s,6.)*.035 + pow(s,48.)*.09 + pow(s,3.)*.03*low); return c; }
vec3 stars(vec3 d){ if(uStar<.01) return vec3(0.); vec3 c=vec3(0.);
  for(int k=0;k<2;k++){ float sc = k==0?210.:420.; vec3 p=d*sc, i=floor(p); float r=h31(i+float(k)*17.); if(r>.985-.008*float(k)){ vec3 o=vec3(h31(i+3.1),h31(i+7.7),h31(i+11.3))*.6+.2; float q=length(fract(p)-o); float m=pow(h31(i+19.),7.)*5.+.25; c+=mix(vec3(1.,.82,.62),vec3(.68,.82,1.),h31(i+23.))*m*smoothstep(.17,.0,q); } }
  vec3 ax=normalize(vec3(.35,.42,-.84)); float b=dot(d,ax); vec3 q=d*3.; float n=vn3(q*1.6)*.55+vn3(q*4.)*.3+vn3(q*11.)*.15; float band=exp(-b*b*16.)*(.35+n*1.1); float dust=smoothstep(.35,.7,vn3(q*2.3+4.)*.6+vn3(q*6.+2.)*.4)*exp(-b*b*70.); c+=mix(vec3(.12,.15,.25),vec3(.36,.27,.23),exp(-b*b*50.))*band*band*.34*(1.-dust*.86); c+=vec3(.5,.6,.8)*step(.93,h31(floor(d*640.)))*band*.12;
  return c*1.35*uStar*smoothstep(-.05,.22,d.y); }
// 高空卷雲：拉長的絲狀，日夜共用；向光處透亮
float cirrus(vec3 d){ if(d.y<.02) return 0.; vec2 q=d.xz/(d.y+.14); q=mat2(.86,.51,-.51,.86)*q; float w=vn3(vec3(q*.9,7.)); vec2 s=vec2(q.x*.8+w*1.1+uTime*.0015,q.y*2.6+w*1.6); float a=vn3(vec3(s*1.1,1.))*.5+vn3(vec3(s*2.7,4.))*.27+vn3(vec3(s*vec2(5.,9.),9.))*.15+vn3(vec3(s*vec2(11.,21.),13.))*.08; return smoothstep(.47,.82,a)*smoothstep(.02,.24,d.y); }
vec3 sky(vec3 d){ vec3 c=skyBase(d); float s=dot(d,uSunDir); float moon=step(.25,uStar); c+=uSunCol*smoothstep(.99985-.0*moon,.99992,s)*mix(22.,3.5,moon); float ci=cirrus(d), mc=max(s,0.); c+=stars(d)*(1.-ci*.6); return mix(c,uHor*mix(.95,1.1,moon)+uSunCol*(.07+.1*pow(mc,4.)+.4*pow(mc,20.)),ci*mix(.62,.42,moon)); }
`;
// 三級陰影共用一盞太陽：改寫 three 的平行光迴圈，只算一次光照
export function patchCSM() {
  const S = THREE.ShaderChunk, src = S.lights_fragment_begin, a = src.indexOf('#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )'), b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (a < 0 || b < 0) throw new Error('CSM patch：three 的 chunk 變了');
  S.lights_fragment_begin = src.slice(0, a) + /* glsl */`
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )
  DirectionalLight directionalLight = directionalLights[ 0 ]; getDirectionalLightInfo( directionalLight, directLight );
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    gShadow = receiveShadow ? csmShadow() : 1.0;
  { vec3 wp = cameraPosition - vViewPosition * mat3( viewMatrix ); float wy = wp.y, vd = length( vViewPosition );
    if ( vd > 150.0 && wy < 215.0 ) gShadow *= mix( 1.0, .16 + .95 * smoothstep( .36, .6, cloudShade( wp.xz * .0058 ) ), smoothstep( 150.0, 280.0, vd ) * ( 1.0 - smoothstep( 175.0, 215.0, wy ) ) ); /* 遠坡上一塊塊的雲影 */ float pk = directionalLightShadows[ 0 ].shadowIntensity; gNight = floor( pk ) / 64.0; gCloud = ( 1.0 - fract( pk ) * 2.0 ) * ( 1.0 - smoothstep( 128.0, 200.0, wy ) ); gShadow *= 1.0 - gCloud * .5; } // 人到雲上以後，雲底下的森林是在雲影裡（借 shadowIntensity 傳值，csm 沒用到它）
  #endif
  directLight.color *= gShadow; directLight.color = mix( directLight.color, dot( directLight.color, vec3( .3, .6, .1 ) ) * vec3( .42, .74, .8 ), gCloud );
  RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( gNight > 0.02 ) { /* 夜裡白塔自己發光，照亮附近的樹與人 */ vec3 wp = cameraPosition - vViewPosition * mat3( viewMatrix ); float rr = length( wp.xz ); if ( rr > 30.6 ) { directLight.direction = normalize( ( viewMatrix * vec4( -wp.x / rr, .22, -wp.z / rr, 0. ) ).xyz ); directLight.color = vec3( .5, .72, .95 ) * gNight * 1.05 / ( 1. + ( rr - 30. ) * .035 ); vec3 ds = reflectedLight.directSpecular;
#ifdef USE_CLEARCOAT
 vec3 cs = clearcoatSpecularDirect;
#endif
 RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight ); reflectedLight.directSpecular = mix( ds, reflectedLight.directSpecular, .12 );
#ifdef USE_CLEARCOAT
 clearcoatSpecularDirect = mix( cs, clearcoatSpecularDirect, .08 );
#endif
 } }
#endif
` + src.slice(b);
  S.lights_fragment_end += `
 { vec3 cc = mix( vec3( 1. ), vec3( .4, .74, .9 ), gCloud ); reflectedLight.indirectDiffuse *= cc; reflectedLight.indirectSpecular *= cc; }`; // 雲底下的天光偏冷
  // 角色是光滑面，五點取樣的抖動會變成網點：定義 SOFT16 的材質改用 16 點
  { const a = S.shadowmap_pars_fragment, m = a.match(/shadow = \(\s*texture\( shadowMap, vec3\( shadowCoord\.xy \+ vogelDiskSample\( 0[\s\S]*?\) \* 0\.2;/); if (!m) throw new Error('找不到 PCF 取樣'); S.shadowmap_pars_fragment = a.replace(m[0], `\n#ifdef SOFT16\n shadow=0.; for(int i=0;i<16;i++) shadow+=texture(shadowMap,vec3(shadowCoord.xy+vogelDiskSample(i,16,phi)*radius*1.25,shadowCoord.z)); shadow*=.0625;\n#else\n${m[0]}\n#endif\n`); }
  S.shadowmap_pars_fragment = S.shadowmap_pars_fragment + /* glsl */`
float gShadow = 1.0, gCloud = 0.0, gNight = 0.0;
float csH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float csN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3. - 2. * f ); return mix( mix( csH( i ), csH( i + vec2( 1., 0. ) ), f.x ), mix( csH( i + vec2( 0., 1. ) ), csH( i + vec2( 1., 1. ) ), f.x ), f.y ); }
float cloudShade( vec2 p ) { p = mat2( .8, .6, -.6, .8 ) * p; return csN( p ) * .62 + csN( p * 2.7 + 5.3 ) * .38; }
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
float csmOne(int i, vec4 c){ return 1.0; }
#define CSMS(i) getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, 1.0, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] )
float csmEdge(vec4 c){ vec2 e = abs(c.xy-.5); return max(e.x,e.y); }
float csmShadow(){
  float n = interleavedGradientNoise(gl_FragCoord.xy)*.05;
  if (csmEdge(vDirectionalShadowCoord[0]) < .49-n) return CSMS(0);
  #if NUM_DIR_LIGHT_SHADOWS > 1
  if (csmEdge(vDirectionalShadowCoord[1]) < .49-n) return CSMS(1);
  #endif
  #if NUM_DIR_LIGHT_SHADOWS > 2
  if (csmEdge(vDirectionalShadowCoord[2]) < .49-n) return CSMS(2);
  #endif
  return 1.0; }
#endif
`;
}
// 天空球：在場景內畫，MSAA 邊緣才乾淨
export function skyMesh() { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { uSunDir: G.uSunDir, uSunCol: G.uSunCol, uZen: G.uZen, uHor: G.uHor, uAmb: G.uAmb, uFog: G.uFog, uStar: G.uStar, uTime: G.uTime }, vertexShader: 'varying vec3 vD; void main(){ vD=position; vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); gl_Position=vec4(p.xy,p.w*.9999999,p.w); }', fragmentShader: 'precision highp float; varying vec3 vD; ' + SKY_GLSL + ' void main(){ gl_FragColor=vec4(sky(normalize(vD)),1.); }' })); m.frustumCulled = false; m.renderOrder = 50; return m; }
export class Sun {
  constructor(scene, q) {
    this.ext = q.cascades; this.lights = this.ext.map((e, i) => { const l = new THREE.DirectionalLight(0xffffff, 1), c = l.shadow.camera; l.castShadow = true; l.shadow.mapSize.set(q.shadow, q.shadow); c.left = c.bottom = -e; c.right = c.top = e; c.near = 1; c.far = 1100; l.shadow.bias = -0.0004 - i * 0.0003; l.shadow.normalBias = [0.05, 0.16, 0.6][i]; l.shadow.radius = [1.6, 1.4, 1.2][i]; l.shadow.autoUpdate = false; scene.add(l, l.target); return l; });
    this.dir = new THREE.Vector3(0, 1, 0); this.n = 0; this.size = q.shadow;
  }
  update(focus, force) {
    this.n++; this.lights.forEach((l, i) => { l.color.setRGB(G.uSunCol.value.x, G.uSunCol.value.y, G.uSunCol.value.z, THREE.LinearSRGBColorSpace); l.intensity = 1; l.shadow.intensity = (1 - G.uBelow.value) * 0.5 + Math.floor(G.uStar.value * 64); /* 小數：雲影；整數：夜色 */ const z0 = this.lazy | 0; /* 自動降級時陰影更新慢一點 */ if (!(force || (i === 0 && (z0 < 2 || this.n % 2 === 1)) || (i === 1 && this.n % (z0 ? 4 : 2) === 0) || (i === 2 && this.n % (z0 ? 20 : 10) === 1))) return;
      const e = this.ext[i], z = this.dir.copy(G.uSunDir.value), x = new THREE.Vector3(0, 1, 0).cross(z).normalize(), y = z.clone().cross(x), px = 2 * e / this.size, u = Math.round(focus.dot(x) / px) * px, w = Math.round(focus.dot(y) / px) * px, d = focus.dot(z);
      const c = x.multiplyScalar(u).add(y.multiplyScalar(w)).addScaledVector(z, d); l.target.position.copy(c); l.position.copy(c).addScaledVector(z, 550); l.target.updateMatrixWorld(); l.updateMatrixWorld(); l.shadow.needsUpdate = true; });
  }
}
export function applyTod(t) { G.uSunDir.value.set(Math.cos(t.el) * Math.cos(BASE_AZ + t.az + Math.PI + 1.95), Math.sin(t.el), Math.cos(t.el) * Math.sin(BASE_AZ + t.az + Math.PI + 1.95)).normalize(); G.uSunCol.value.set(...t.sun); G.uZen.value.set(...t.zen); G.uHor.value.set(...t.hor); G.uAmb.value.set(...t.amb); G.uFog.value.set(...t.fog); G.uStar.value = t.star; G.uBelow.value = t.below; }
