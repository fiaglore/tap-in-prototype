// A short, coarse label for where someone signed in from, so support can tell "your phone" from "an old laptop". Worked out from the
// browser's own description (User-Agent) and then dropped: only the label ("Android · Chrome") is stored, never the description.
export function deviceLabel(ua) {
  const s = String(ua || '');
  if (!s) return null;
  const os = /Android/i.test(s) ? 'Android' : /iPhone|iPod/i.test(s) ? 'iPhone' : /iPad/i.test(s) ? 'iPad' : /Windows/i.test(s) ? 'Windows' : /Mac OS X|Macintosh/i.test(s) ? 'Mac' : /CrOS/i.test(s) ? 'Chromebook' : /Linux/i.test(s) ? 'Linux' : 'Unknown device';
  const app = /; wv\)|TapIn(Residence|Office|Business)?App/i.test(s) ? 'App' : /Edg\//i.test(s) ? 'Edge' : /OPR\/|Opera/i.test(s) ? 'Opera' : /SamsungBrowser/i.test(s) ? 'Samsung Internet' : /Firefox|FxiOS/i.test(s) ? 'Firefox' : /Chrome|CriOS/i.test(s) ? 'Chrome' : /Safari/i.test(s) ? 'Safari' : 'Browser';
  return os + ' · ' + app;
}
