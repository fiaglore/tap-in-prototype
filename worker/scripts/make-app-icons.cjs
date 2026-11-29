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
// The logo file is drawn to fill its plate. Home-screen icons need breathing room: a phone crops them to a circle or rounded square
// (Android's "maskable" safe zone is the middle 80%), so the artwork is shrunk about the middle of the plate.
const shrink = (source, k) => k === 1 ? source : source.replace(/(<rect[^>]*\/>)([\s\S]*)<\/svg>/, (m, rect, art) => `${rect}<g transform="translate(186.5 201.5) scale(${k}) translate(-186.5 -201.5)">${art}</g></svg>`);
const roundedPlate = svg;                                                 // the tab icon and "any" icons keep the logo file's rounded corners
const squarePlate = svg.replace(/(<rect[^>]*) rx="[0-9.]+"/, '$1');       // the phone rounds its own icons, and maskable icons must reach the edge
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
  await draw('favicon-32.png', 32, roundedPlate);
  await draw('apple-touch-icon.png', 180, shrink(squarePlate, 0.8));        // iPhone rounds the corners itself
  await draw('icon-192.png', 192, shrink(roundedPlate, 0.9));               // purpose "any"
  await draw('icon-512.png', 512, shrink(roundedPlate, 0.9));
  await draw('icon-maskable-192.png', 192, shrink(squarePlate, 0.72));      // purpose "maskable": inside the safe zone
  await draw('icon-maskable-512.png', 512, shrink(squarePlate, 0.72));
  await b.close();
  const name = brand === 'residence' ? 'Tap In Residence' : 'Tap In Business';
  const icons = [
    { src: `/${brand}/icons/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: `/${brand}/icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: `/${brand}/icons/icon-maskable-192.png`, sizes: '192x192', type: 'image/png', purpose: 'maskable' }, { src: `/${brand}/icons/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ];
  // Residence installs as an app from the web (opens full screen on the three-sides chooser). Business stays a plain website for now.
  const app = brand === 'residence'
    ? { id: '/residence/', short_name: 'Residence', start_url: '/residence/start/?source=pwa', scope: '/', display: 'standalone', orientation: 'portrait' }
    : { short_name: name, start_url: '/', display: 'browser' };
  fs.writeFileSync(path.join(__dirname, '..', 'public', brand, 'site.webmanifest'), JSON.stringify({
    name, description: brand === 'residence' ? 'Visitor access for gated estates and apartment blocks.' : 'Staff and visitor check-in for offices.',
    ...app, background_color: brand === 'residence' ? '#2A1208' : '#2B1B2D', theme_color: brand === 'residence' ? '#2A1208' : '#2B1B2D', icons
  }, null, 2) + '\n');
  console.log('wrote', out);
})();
