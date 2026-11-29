// Draws the browser-tab icon, the iPhone home-screen icon and the web-app manifest icons for a product from its logo SVG, so each
// product's tab and home-screen icon carries its own colour instead of Tap In's purple.
//   node scripts/make-app-icons.cjs residence      -> public/residence/icons/*.png
//   node scripts/make-app-icons.cjs business       -> public/business/icons/*.png
// Needs Playwright (any version) and a Chromium; run from worker/.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const brand = process.argv[2];
const SRC = { residence: '../logo/tap-in-residence-app-icon.svg', business: '../logo/tap-in-business-app-icon.svg' }[brand];
if (!SRC) { console.error('usage: node scripts/make-app-icons.cjs residence|business'); process.exit(1); }
const svg = fs.readFileSync(path.join(__dirname, '..', SRC), 'utf8');
const rounded = svg;                                           // the tab icon keeps the rounded corners of the logo file
const square = svg.replace(/(<rect[^>]*) rx="[0-9.]+"/, '$1');  // the phone rounds its own icons, and maskable icons must reach the edge
const out = path.join(__dirname, '..', 'public', brand, 'icons');
fs.mkdirSync(out, { recursive: true });
(async () => {
  const b = await chromium.launch();
  const draw = async (name, size, source) => {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    await p.setContent(`<body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px">${source.replace(/width="530" height="530"/, `width="${size}" height="${size}"`)}</div></body>`);
    await p.screenshot({ path: path.join(out, name), omitBackground: true });
    await p.close();
  };
  await draw('favicon-32.png', 32, rounded);
  await draw('apple-touch-icon.png', 180, square);
  await draw('icon-192.png', 192, square);
  await draw('icon-512.png', 512, square);
  await b.close();
  const name = brand === 'residence' ? 'Tap In Residence' : 'Tap In Business';
  fs.writeFileSync(path.join(__dirname, '..', 'public', brand, 'site.webmanifest'), JSON.stringify({
    name, short_name: name, description: brand === 'residence' ? 'Visitor access for gated estates and apartment blocks.' : 'Staff and visitor check-in for offices.',
    start_url: '/', display: 'browser', background_color: '#2B1B2D', theme_color: '#2B1B2D',
    icons: [{ src: `/${brand}/icons/icon-192.png`, sizes: '192x192', type: 'image/png' }, { src: `/${brand}/icons/icon-512.png`, sizes: '512x512', type: 'image/png' }, { src: `/${brand}/icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }]
  }, null, 2) + '\n');
  console.log('wrote', out);
})();
