// Draws the picture shown when a link is shared (WhatsApp, Slack, iMessage, social posts) for a product, in that product's own colours,
// so a Office or Residence link no longer previews as Tap In's plum.
//   node scripts/make-og-images.cjs            -> public/office/og.png, public/residence/og.png and public/admin/og.png
//   node scripts/make-og-images.cjs office     -> just one
// Needs Playwright (any version) and a Chromium; run from worker/.
const { chromium } = require('playwright');
const path = require('path'), { pathToFileURL } = require('url');

const BRANDS = {
  office: {
    out: 'public/office/og.png', word: 'OFFICE_WORDMARK',
    ink: '#071E47', glowA: '#123572', glowB: '#2F5195', fg: '#FFFFFF', signal: '#C3D1F0', muted: '#B9C7E4',
    lead: 'Tap in.', head: 'Know who is in the building.', sub: 'Staff and visitor check-in for offices, with a pass on everyone’s phone.'
  },
  residence: {
    out: 'public/residence/og.png', word: 'RESIDENCE_WORDMARK',
    ink: '#2A1208', glowA: '#4B2210', glowB: '#7A3F1D', fg: '#FFF3EA', signal: '#F08A4B', muted: '#E3C4AE',
    lead: 'Tap in.', head: 'Know who is at the gate.', sub: 'Visitor access for gated estates and apartment blocks.'
  },
  support: {
    out: 'public/admin/og.png', word: 'SUPPORT_WORDMARK',
    ink: '#0F2E1D', glowA: '#1D5233', glowB: '#3C7A52', fg: '#F2FBF4', signal: '#7BC93A', muted: '#B5D6BF', logoA: '#6DB82A', logoB: '#D2F5A4',
    lead: 'Tap In Support.', head: 'For the team.', sub: 'The Tap In team’s support console. Team members only.'
  }
};

(async () => {
  const brands = process.argv[2] ? [process.argv[2]] : Object.keys(BRANDS);
  const mod = await import(pathToFileURL(path.join(__dirname, '../public/js/brand.js')).href);
  const browser = await chromium.launch();
  for (const key of brands) {
    const b = BRANDS[key]; if (!b) { console.error('unknown brand ' + key); process.exit(1); }
    const html = `<html><body style="margin:0"><div style="width:1200px;height:630px;position:relative;overflow:hidden;font-family:'Liberation Sans',Arial,Helvetica,sans-serif;
      background:radial-gradient(60% 70% at 0% 0%,${b.glowA},transparent 65%),radial-gradient(70% 80% at 100% 100%,${b.glowB},transparent 62%),${b.ink}">
      <style>svg.wm{fill:${b.logoA || b.fg};height:164px;width:auto;display:block}svg.wm .wm-n{fill:${b.logoA || b.signal}}svg.wm .wm-biz-text,svg.wm .wm-res-text{fill:${b.logoB || b.signal}}svg.wm .wm-cut{fill:${b.ink}}</style>
      <div style="position:absolute;left:90px;top:96px">${mod[b.word]}</div>
      <div style="position:absolute;left:90px;top:318px;font-weight:700;font-size:58px;letter-spacing:-1px;color:${b.fg};white-space:nowrap"><span style="color:${b.signal}">${b.lead}</span> ${b.head}</div>
      <div style="position:absolute;left:90px;top:424px;font-size:29px;color:${b.muted}">${b.sub}</div></div></body></html>`;
    const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.screenshot({ path: path.join(__dirname, '..', b.out), clip: { x: 0, y: 0, width: 1200, height: 630 } });
    await page.close(); console.log('wrote ' + b.out);
  }
  await browser.close();
})();
