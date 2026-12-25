// 所有手感數值集中在這裡；改了記 NOTES.md
export const C = {
  H: 1 / 120, SUB: 2,
  g: 14, mass: 75, radius: 0.45, drag: 0.0011, vmax: 38,
  // 繩
  range: 50, hookSpeed: 150, EA: 210000, ropeDamp: 420, snapIn: 0.88, snapTime: 0.22, minLen: 2.2, maxLen: 55,
  reel: 4.6, reelSwing: 4.4, lift: 11, edge: 212, payout: 9, reelForce: 3200, slipAir: 34000, slipHold: 5200, snapRate: 13, catch: 0.75, reelBrake: 0.6, glance: 0.45,
  spring: 4.2, springMax: 7, // 彎枝放手的彈射：每公尺彎曲給多少 m/s、上限
  // 空中與擺盪
  pump: 5.2, pumpMax: 21, steer: 7.5, airAcc: 9, airMax: 11, releaseUp: 4.2, releaseFwd: 2.6, avoid: 11,
  // 地面
  run: 6.4, runAcc: 42, stop: 50, slide: 10, // slide：高速落地順著方向滑步的減速度
  jump: 7.6, coyote: 0.12, buffer: 0.14,
  // 樹幹
  wallTime: 1.25, wallUp: 7.4, climb: 2.4, kickOut: 8.5, kickUp: 6.2,
  // 瞄準：吸附錐（弧度）
  aimCone: 0.27, aimWide: 0.62,
  // 墜落救援
  fallDrop: 34, fallSpeed: 27, maxDrop: 62,
};
// 五層：名稱、起訖高度、風（m/s² 等效推力）、霧
export const LAYERS = [
  { name: '林下', y0: -10, y1: 45, wind: 0.0 },
  { name: '樹冠', y0: 45, y1: 115, wind: 0.8 },
  { name: '雲海', y0: 115, y1: 215, wind: 0.5 },
  { name: '雲上', y0: 215, y1: 430, wind: 2.6 },
  { name: '停泊環', y0: 430, y1: 9999, wind: 1.6 },
];
export const layerAt = y => { for (let i = LAYERS.length - 1; i > 0; i--) if (y >= LAYERS[i].y0) return i; return 0; };
export const TOP_Y = 596;
