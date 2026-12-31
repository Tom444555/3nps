// v174: Tonerkennung des Solo-Check gegen nachgebaute Gitarrensoli (Karplus-Strong) mit bekannter Wahrheit. Aufruf: node test/mess/solo_erkennung.js
const fs = require('fs'), vm = require('vm'), A = __dirname + '/../../app/';
const ctx = { window: {}, document: { getElementById: () => null, addEventListener() {} }, localStorage: { getItem: () => null, setItem() {} }, setTimeout, clearTimeout, Math, Float32Array, Promise, console, Set, Object, Array, JSON, Date };
ctx.window.addEventListener = () => {}; vm.createContext(ctx); vm.runInContext(fs.readFileSync(A + 'pitch.js', 'utf8') + ';window.Pitch=Pitch;', ctx); vm.runInContext(fs.readFileSync(A + 'solocheck.js', 'utf8'), ctx);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const md = f => 440 * Math.pow(2, (f - 69) / 12);
// eine Saite: Liste von Abschnitten { t, m, pluck, to (Bending), vib }
function render(ev, len, sr, o) {
  const y = new Float32Array(Math.round(len * sr)); let i = 0;
  while (i < ev.length) {
    let j = i + 1; while (j < ev.length && !ev[j].pluck) j++; const a = Math.round(ev[i].t * sr), z = Math.min(y.length, Math.round((j < ev.length ? Math.min(ev[j].t, ev[j - 1].t + ev[j - 1].d) : ev[j - 1].t + ev[j - 1].d) * sr));
    const N = 4096, buf = new Float32Array(N), p0 = sr / md(ev[i].m); let w = 0, lp = 0, g = 0; for (let k = 0; k < Math.ceil(p0); k++) { g += 0.55 * ((rnd() * 2 - 1) - g); buf[k] = g; } w = Math.ceil(p0); let mean = 0; for (let k = 0; k < w; k++) mean += buf[k] / w; for (let k = 0; k < w; k++) buf[k] -= mean;
    let c = i; for (let n = 0; n < z - a; n++) { const t = (a + n) / sr; while (c + 1 < j && t >= ev[c + 1].t) c++; const e = ev[c]; let m = e.m; const u = t - e.t; if (e.to) m += (e.to - e.m) * Math.max(0, Math.min(1, (u - 0.08) / 0.16)); if (e.vib && u > 0.12) m += e.vib * Math.sin(2 * Math.PI * 5.5 * (u - 0.12));
      const P = sr / md(m) - 0.5, r = w - P, k0 = Math.floor(r), fr = r - k0, s = buf[((k0 % N) + N) % N] * (1 - fr) + buf[(((k0 + 1) % N) + N) % N] * fr, v = 0.5 * (s + lp) * 0.9985; lp = s; buf[w % N] = v; w++; y[a + n] += v * Math.min(1, (z - a - n) / (0.004 * sr)); }
    i = j;
  }
  let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v)); for (let k = 0; k < y.length; k++) { let v = y[k] / pk; if (o.dist) v = Math.tanh(v * o.dist) * 0.8; y[k] = v * (o.vol || 0.6) + (rnd() * 2 - 1) * (o.noise || 0.0008); } return y;
}
const seq = (ms, d, f) => ms.map((m, i) => Object.assign({ t: 0.3 + i * d, m, d: d * 0.96, pluck: true }, f ? f(i, m) : {}));
const CASES = {
  'Achtel, 100 BPM': seq([69, 72, 74, 76, 74, 72, 69, 67, 64, 67, 69, 72, 69, 67, 64, 57], 0.3),
  'Sechzehntel, 110 BPM': seq([57, 60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 79, 76, 74, 72, 69, 67, 64, 62, 60], 0.136),
  'gleicher Ton wiederholt': seq([69, 69, 69, 69, 72, 72, 72, 76, 76, 57, 57, 57], 0.25),
  'Hammer-on / Pull-off': seq([69, 72, 69, 74, 72, 74, 76, 74, 69, 72, 69, 67], 0.2, i => ({ pluck: i % 2 === 0 })),
  'Bendings (Halb- und Ganzton)': seq([72, 74, 76, 79, 74, 71], 0.7, (i, m) => (i % 2 ? {} : { to: m + (i === 2 ? 1 : 2) })),
  'Vibrato': seq([69, 72, 76, 81, 64], 0.9, () => ({ vib: 0.35 })),
  'tiefe Saiten': seq([40, 43, 45, 47, 50, 52, 45, 43, 40], 0.3)
};
(async () => {
  const det = ctx.window.SoloCheck._t.detect; let T = 0, H = 0, X = 0; const dt = [];
  for (const sr of [48000, 44100]) for (const [snd, o] of [['clean', {}], ['Crunch', { dist: 4 }], ['High Gain', { dist: 18, noise: 0.004 }]]) for (const [n, ev] of Object.entries(CASES)) {
    const len = ev[ev.length - 1].t + ev[ev.length - 1].d + 0.4, y = render(ev, len, sr, o), r = await det(y, sr), used = new Set(); let hit = 0; const miss = [];
    ev.forEach(e => { const want = e.to || e.m; let b = -1; r.notes.forEach((q, i) => { if (!used.has(i) && q.m === want && Math.abs(q.on - e.t) < 0.07 && (b < 0 || Math.abs(q.on - e.t) < Math.abs(r.notes[b].on - e.t))) b = i; }); if (b >= 0) { used.add(b); hit++; if (e.pluck) dt.push((r.notes[b].on - e.t) * 1000); } else miss.push(want + '@' + e.t.toFixed(2)); });
    const extra = r.notes.filter((_, i) => !used.has(i)).map(q => q.m + '@' + q.on.toFixed(2) + '/' + (q.dur * 1000 | 0) + (q.attack ? '' : 'o')); T += ev.length; H += hit; X += extra.length;
    if (miss.length || extra.length) console.log(sr, snd, '|', n, hit + '/' + ev.length, 'fehlt', miss.join(' '), '| zu viel', extra.join(' '));
  }
  dt.sort((a, b) => a - b); const q = p => dt[Math.floor(p * (dt.length - 1))].toFixed(1); console.log('Töne gefunden', H + '/' + T, (H / T * 100).toFixed(1) + ' %', '· zu viel', X, '· Anschlag ms: Mitte', q(0.5), '5–95 %', q(0.05), q(0.95)); process.exit(H / T >= 0.95 && X / T <= 0.05 ? 0 : 1);
})();
