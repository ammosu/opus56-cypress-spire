// 用法：node tools/shot.mjs <輸出.jpg> [寬 高] [網址參數]　需先開 dev 伺服器；PORT 可換埠
import { chromium } from 'playwright-core';
const [out = 'shots/x.jpg', w = 1920, h = 1080, q = ''] = process.argv.slice(2);
const b = await chromium.launch({ headless: true, executablePath: process.env.HOME + '/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome',
  args: ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu', '--mute-audio'] });
try {
  const p = await b.newPage({ viewport: { width: +w, height: +h } });
  p.on('console', m => ['error', 'warning'].includes(m.type()) && console.log('console', m.type(), m.text()));
  p.on('pageerror', e => console.log('pageerror', e.message));
  await p.goto(`http://127.0.0.1:${process.env.PORT || 5218}/${q}`);
  await p.waitForFunction(() => window.__game?.ready, null, { timeout: 90000 });
  console.log(await p.evaluate(() => { const g = document.createElement('canvas').getContext('webgl2'), e = g.getExtension('WEBGL_debug_renderer_info');
    return 'three r' + __game.three + ' / ' + g.getParameter(e.UNMASKED_RENDERER_WEBGL); }));
  await p.screenshot({ path: out, type: 'jpeg', quality: 90 });
} finally { await b.close(); }
