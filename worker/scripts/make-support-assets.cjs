// Draws the source images the Tap In Support phone app's icon and splash are generated from (mobile-support/assets/*.png), from
// ../logo/tap-in-support-app-icon.svg. Then, in mobile-support/, `npm run assets` makes every Android size from them.
//   NODE_PATH=$(npm root -g) node scripts/make-support-assets.cjs
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const svg = fs.readFileSync(path.join(__dirname, '..', '..', 'logo', 'tap-in-support-app-icon.svg'), 'utf8');
const PLUM = '#0F2E1D';   // the meadow-green plate
const out = path.join(__dirname, '..', '..', 'mobile-support', 'assets');
fs.mkdirSync(out, { recursive: true });
const art = svg.replace(/^[\s\S]*?<rect[^>]*\/>/, '').replace(/<\/svg>\s*$/, '');          // the artwork without the plate
const wrap = (size, inner, bg) => `<body style="margin:0;background:${bg || 'transparent'}"><div style="width:${size}px;height:${size}px;display:grid;place-items:center">${inner}</div></body>`;
const logo = (px, withPlate) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-78.5 -63.5 530 530" width="${px}" height="${px}">${withPlate ? `<rect x="-78.5" y="-63.5" width="530" height="530" fill="${PLUM}"/>` : ''}${art}</svg>`;
(async () => {
  const b = await chromium.launch();
  const draw = async (name, size, html, opaque) => { const p = await b.newPage({ viewport: { width: size, height: size } }); await p.setContent(html); await p.screenshot({ path: path.join(out, name), omitBackground: !opaque }); await p.close(); };
  await draw('icon-only.png', 1024, wrap(1024, logo(1024, true), PLUM), true);                          // the whole icon, square (the phone rounds it)
  await draw('icon-foreground.png', 1024, wrap(1024, logo(740, false)));                                   // artwork only, inside the adaptive-icon safe zone
  await draw('icon-background.png', 1024, wrap(1024, '', PLUM), true);
  await draw('splash.png', 2732, wrap(2732, logo(760, true), PLUM), true);
  await draw('splash-dark.png', 2732, wrap(2732, logo(760, true), PLUM), true);
  await b.close();
  console.log('wrote', out);
})();
