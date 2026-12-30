/* ---------- v172: Jam-Training (Jammen › Jam-Training) ----------
   Wird erst beim ersten Öffnen der Seite geladen (lernen.js). Feste Vorgabe (Passt genau · Pentatonik · Blues · Zieltöne · Mutig) über den laufenden
   Backing Track oder Looper-Loop. Kern: „wie viele Töne bis zum Zielton“ – Weg und Countdown stehen direkt auf dem Griffbrett (ein Blickpunkt).
   Zählweise: beim Ton mit der Zahl n sind es noch n Notenwerte bis zum Akkordwechsel, der Zielton klingt genau auf dem Wechsel.
   Wiederverwendet: SoloFinder (Tonleiter-Vorschläge, Schreibweise), Jam/Looper.chordInfo (Zeit), Jam.only (einen Wechsel in Schleife), setPractice (Looper-Tempo).
   Zählt KEINE Übezeit (Toms Wunsch: nichts doppelt). Speicher localStorage „3nps-jamtraining“ { v: 1, s: Auswahl, d: { vorgabe: { stufe: [Tempo %, ts_s] } } } */
window.JamTraining = (() => {
  const KEY = '3nps-jamtraining', $ = id => document.getElementById(id), md = x => ((x % 12) + 12) % 12;
  const TT = s => (typeof T === 'function' ? T(s) : s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const OPEN = [40, 45, 50, 55, 59, 64];
  const VOR = [['fit', 'Passt genau'], ['pent', 'Pentatonik'], ['blues', 'Blues'], ['arp', 'Zieltöne'], ['bold', 'Mutig']];
  const STU = [['Kennenlernen', 'Alle Töne der Lage in Ruhe spielen, noch ohne Ziel.'], ['Zielton treffen', 'Den Zahlen folgen. Der grüne Ton klingt genau beim Akkordwechsel.'],
    ['Frei spielen', 'Eigener Weg – nur Zielton und Countdown stehen noch da.'], ['Auswendig', 'Griffbrett aus: nur Tonleiter, Zielton und Countdown.']];
  const D0 = { v: 'fit', f: 1, st: 2, z: 't', nv: 2, k: 4, lage: null, q: 'jam' };
  let D = load(), S = D.s, built = false, raf = 0, only = null, prev = 0, pct = 100, base = null, M = null, sigM = '', shown = {}, lastT = 0;
  function load() {
    let o = null; try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    o = o && typeof o === 'object' ? o : {}; o.v = 1; o.d = o.d && typeof o.d === 'object' ? o.d : {}; o.s = Object.assign({}, D0, o.s || {});
    if (!VOR.some(x => x[0] === o.s.v)) o.s.v = 'fit'; if (!(o.s.st >= 1 && o.s.st <= 4)) o.s.st = 2; if (![1, 2, 3].includes(o.s.nv)) o.s.nv = 2; if (![4, 8, 99].includes(o.s.k)) o.s.k = 4;
    return o;
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) {} };

  /* ---------- Musik: Akkorde, Zeit ---------- */
  const loopCi = () => { try { const c = Looper.chordInfo(SoloFinder.state().track); return c && c.segs && c.track >= 0 ? c : null; } catch (e) { return null; } };
  function jamCi() {
    const live = Jam.chordInfo(); if (live) return live;
    const st = Jam.state(); if (!st.seq.length) return null;
    const N = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']; let a = 0;
    const segs = st.seq.map(c => { const s = { name: N[c.r] + c.t, a: a * 1000, e: (a + c.beats) * 1000 }; a += c.beats; return s; });
    return { segs, L: a * 1000, pos: null, downs: [], beats: [], sr: 1000, key: st.key, playing: false, jam: true };
  }
  const ci = () => (S.q === 'loop' ? loopCi() : jamCi());
  const running = c => !!(c && c.playing && c.pos != null);
  // Schlagraster: Position → Schläge seit dem ersten Raster-Schlag (Backing Track: 1 Schlag = 1000 Einheiten)
  function grid(c) {
    if (c.jam) { const n = Math.round(c.L / 1000); return { n, at: u => u / 1000 }; }
    let g = [...(c.downs || []), ...(c.beats || [])].filter(x => x >= 0 && x < c.L).sort((a, b) => a - b), o = [];
    g.forEach(x => { if (!o.length || x - o[o.length - 1] > c.sr * 0.12) o.push(x); }); g = o;
    if (g.length < 2) { const bpm = parseFloat(($('bpm') || {}).value) || 100, n = Math.max(1, Math.round(c.L / (c.sr * 60 / bpm))); return { n, at: u => u / c.L * n }; }
    const n = g.length, p = g.concat([g[0] + c.L]);
    return { n, at: u => { if (u < g[0]) u += c.L; let i = 0; while (i < n - 1 && p[i + 1] <= u) i++; return i + (u - p[i]) / (p[i + 1] - p[i]); } };
  }
  // Abschnitte = gleicher Akkord am Stück; bei nur einem Akkord zählt der Weg bis zum nächsten vollen Durchlauf (höchstens 2 Takte)
  function sections(c, G) {
    const o = [];
    c.segs.forEach((s, si) => { const l = o[o.length - 1]; if (s.name === '–' || !SoloFinder.parseChord(s.name)) { if (l) l.e = s.e; return; } if (l && l.name === s.name) { l.e = s.e; l.ix.push(si); } else o.push({ name: s.name, a: s.a, e: s.e, ix: [si] }); });
    if (!o.length) return o;
    if (o.length > 2 && o[0].name === o[o.length - 1].name && !c.jam) o[0].wrap = 1;
    let r = o.map(s => ({ name: s.name, ix: s.ix, a: Math.round(G.at(s.a)) % G.n, b: Math.round(G.at(s.e >= c.L - 1 ? 0 : s.e)) % G.n }));
    if (r.length > 1 && o[0].wrap) { r[0].a = r[r.length - 1].a; r.pop(); }
    if (r.length === 1) { const n = G.n, len = n > 8 ? 8 : n; r = []; for (let b = 0; b < n; b += len) r.push({ name: o[0].name, a: b, b: (b + len) % n }); if (r.length > 1 && n % len) { r.pop(); r[r.length - 1].b = 0; } }
    r.forEach((s, i) => { s.len = ((s.b - s.a) % G.n + G.n) % G.n || G.n; s.i = i; });
    return r.filter(s => s.len > 0);
  }

  /* ---------- Vorgabe → Tonleiter ---------- */
  function scaleFor(name, key) {
    const SC = SoloFinder.scales, c = SoloFinder.parseChord(name), q = SoloFinder.quick(name, key), min = /^(m|m7|m6|m9|m11|dim|m7b5)$/.test(c.t);
    let id, root, note = '';
    if (S.v === 'arp') { id = 'arp'; root = c.r; }
    else if (!S.f) { root = key.pc; id = { fit: key.major ? 'ion' : 'aeo', pent: key.major ? 'pmaj' : 'pmin', blues: key.major ? 'dblues' : 'blues', bold: key.major ? 'lyd' : 'dor' }[S.v]; }
    else if (S.v === 'pent') { const p = q.sugg.find(x => (x.id === 'pmin' || x.id === 'pmaj') && x.root === c.r) || q.pent; id = p.id; root = p.root; }
    else if (S.v === 'blues') { id = min || !c.iv.includes(4) && !SoloFinder.keyPcs(key).includes(md(c.r + 4)) ? 'blues' : 'dblues'; root = c.r; }
    else { let b = q.best; if (S.v === 'bold') { const m = q.sugg.find(x => x.tag === 'Mutig'); if (m) b = m; else note = TT('Für diesen Akkord gibt es keine mutige Tonleiter – hier gilt „Passt genau“.'); } id = b.id; root = b.root; }
    const iv = SC[id].iv || c.iv, pcs = iv.map(x => md(root + x)), ch = SC[id].ch != null ? md(root + SC[id].ch) : null;
    return { id, root, pcs, ch, note, ct: c.iv.map(x => md(c.r + x)), r: c.r, c, chord: q.chord, nn: q.nn, name: q.nn(root) + ' ' + TT(SC[id].n) };
  }
  // Lage: 5 Bünde lückenlos über alle Saiten; doppelte Tonhöhen nur einmal (auf der höheren Saite)
  function lageOf(key) { if (S.lage != null) return S.lage; let f = md(key.pc - 4) - (key.major ? 1 : 0); return f < 1 ? f + 12 : f; }
  function places(pcs, f0) {
    const m = new Map();
    OPEN.forEach((o, s) => { for (let f = f0; f < f0 + 5; f++) if (pcs.includes(md(o + f))) m.set(o + f, { p: o + f, s, f }); });
    return [...m.values()].sort((a, b) => a.p - b.p);
  }
  // Weg: K Töne der Tonleiter Schritt für Schritt zum Zielton t, Start möglichst nah am vorigen Zielton; reicht die Lage nicht, wird am Rand umgekehrt
  function way(pl, t, K, from) {
    const lo = pl.filter(x => x.p < t.p), hi = pl.filter(x => x.p > t.p).reverse();   // beide enden direkt neben dem Ziel
    const run = a => { if (!a.length || K < 1) return null; const back = a.slice(1).reverse(), full = back.concat(a); if (a.length >= K) return { w: a.slice(-K), t: 0 }; return full.length >= K ? { w: full.slice(-K), t: 1 } : { w: full, t: 2 }; };
    const c = [run(lo), run(hi)].filter(Boolean).map(x => ({ w: x.w, c: Math.abs(x.w[0].p - from) + x.t * 4 + Math.max(0, K - x.w.length) * 5 })).sort((a, b) => a.c - b.c);
    return c.length ? c[0].w : [];
  }
  function third(c) { return md(c.r + (c.iv.includes(4) ? 4 : c.iv.includes(3) ? 3 : c.iv.includes(5) && !c.iv.includes(7) ? 5 : c.iv.includes(7) ? 7 : 0)); }

  // Modell: alles, was sich nur bei neuer Folge/Auswahl ändert
  function model(c) {
    const key = c.key || SoloFinder.keyOf(c), G = grid(c), sec = sections(c, G);
    if (!sec.length) return null;
    const f0 = lageOf(key), n = sec.length, mid = OPEN[3] + f0 + 3;
    sec.forEach(s => { s.sc = scaleFor(s.name, key); s.pl = places(s.sc.pcs, f0); });
    const nxt = i => (only != null && only < n ? (i === only ? (only + 1) % n : only) : (i + 1) % n);
    const tgt = (s, near) => {
      const all = places(s.sc.ct, f0), want = S.z === 'r' ? [s.sc.r] : S.z === 't' ? [third(s.sc.c)] : s.sc.ct;
      let l = all.filter(x => want.includes(md(x.p)) && (S.z !== 'n' || x.p !== near)); if (!l.length) l = all;
      const co = x => Math.abs(x.p - near) + 0.7 * Math.abs(x.p - mid);   // nah am vorigen Zielton, aber in der Mitte der Lage (Solo-Register)
      return l.slice().sort((a, b) => co(a) - co(b) || a.p - b.p)[0];
    };
    let near = mid, seq = only != null && only < n ? [only, (only + 1) % n] : sec.map((_, i) => i);
    for (let r = 0; r < 2; r++) seq.forEach(i => { const s = sec[i], j = nxt(i); s.from = near; s.to = tgt(sec[j], near); s.nx = j; near = s.to ? s.to.p : near; });
    sec.forEach((s, i) => { if (seq.includes(i)) return; s.from = mid; s.nx = only; s.to = tgt(sec[only], mid); });   // Akkord außerhalb des geübten Wechsels: von dort geht es in die Schleife
    sec.forEach(s => { const K = Math.min(S.k, s.len * S.nv - 1); s.K = K; s.way = s.to ? way(s.pl, s.to, K, s.from) : []; });
    return { key, G, sec, f0, seq, jam: !!c.jam };
  }
  const secAt = (m, b) => m.sec.find(s => ((b - s.a) % m.G.n + m.G.n) % m.G.n < s.len) || m.sec[0];
  function refresh(force) {
    const c = ci(), s = c ? JSON.stringify([c.segs.map(x => [x.name, Math.round(x.a), Math.round(x.e)]), c.L, c.key, (c.downs || []).length, (c.beats || []).length, S, only, window.__lang]) : '';
    if (force || s !== sigM) { sigM = s; M = c ? model(c) : null; shown = {}; paintAll(); }
    return c;
  }

  /* ---------- Griffbrett ---------- */
  function board(s, m) {
    const el = $('jtBoard'); if (!el) return;
    if (S.st === 4) { el.innerHTML = ''; return; }
    const narrow = (el.clientWidth || 900) < 560, CW = narrow ? 74 : 132, RH = 52, PL = 14, PT = 34, W = PL * 2 + CW * 5, H = PT + RH * 5 + 62, x = f => PL + (f - m.f0 + 0.5) * CW, y = i => PT + (5 - i) * RH, path = S.st === 2;
    let g = '<rect class="jt-wood" x="' + PL + '" y="' + (PT - 16) + '" width="' + CW * 5 + '" height="' + (RH * 5 + 32) + '" rx="6"/>';
    for (let k = 0; k < 5; k++) { const f = m.f0 + k; if ([3, 5, 7, 9, 15, 17].includes(f)) g += '<circle class="jt-inl" cx="' + x(f) + '" cy="' + (PT + 2.5 * RH) + '" r="7"/>'; if (f === 12) g += '<circle class="jt-inl" cx="' + x(f) + '" cy="' + (PT + 1.5 * RH) + '" r="7"/><circle class="jt-inl" cx="' + x(f) + '" cy="' + (PT + 3.5 * RH) + '" r="7"/>'; g += '<text class="jt-fn" x="' + x(f) + '" y="' + (H - 8) + '">' + f + '</text>'; }
    for (let k = 0; k <= 5; k++) g += '<line class="jt-fw" x1="' + (PL + k * CW) + '" x2="' + (PL + k * CW) + '" y1="' + (PT - 16) + '" y2="' + (PT + RH * 5 + 16) + '"/>';
    for (let i = 0; i < 6; i++) g += '<line class="jt-str" style="stroke-width:' + (2.8 - i * 0.34).toFixed(2) + '" x1="' + PL + '" x2="' + (PL + CW * 5) + '" y1="' + y(i) + '" y2="' + y(i) + '"/>';
    const ps = s.way.map(q => q.p);
    if (path && s.way.length) g += '<polyline class="jt-line" points="' + s.way.concat([s.to]).map(q => x(q.f) + ',' + y(q.s)).join(' ') + '"/>';
    s.pl.forEach(q => {
      if (s.to && q.p === s.to.p || path && ps.includes(q.p)) return;
      const pc = md(q.p), cl = path ? 'dim' : pc === s.sc.r ? 'root' : s.sc.ct.includes(pc) ? 'ct' : pc === s.sc.ch ? 'char' : 'sc';
      g += '<g class="jt-n ' + cl + '"><circle cx="' + x(q.f) + '" cy="' + y(q.s) + '" r="' + (path ? 14 : 19) + '"/><text x="' + x(q.f) + '" y="' + (y(q.s) + 5.5) + '">' + esc(s.sc.nn(pc)) + '</text></g>';
    });
    if (path) [...new Set(ps)].forEach(p => { const q = s.way.find(z => z.p === p); g += '<g class="jt-n way" data-p="' + p + '"><circle cx="' + x(q.f) + '" cy="' + y(q.s) + '" r="20"/><text class="big" x="' + x(q.f) + '" y="' + (y(q.s) + 4) + '"></text><text class="sm" x="' + x(q.f) + '" y="' + (y(q.s) + 16) + '">' + esc(s.sc.nn(md(p))) + '</text></g>'; });
    if (s.to && S.st > 1) g += '<g class="jt-n goal" id="jtGoal"><circle class="halo" cx="' + x(s.to.f) + '" cy="' + y(s.to.s) + '" r="28"/><circle cx="' + x(s.to.f) + '" cy="' + y(s.to.s) + '" r="23"/><text class="big" id="jtGoalN" x="' + x(s.to.f) + '" y="' + (y(s.to.s) + 5) + '"></text><text class="sm" id="jtGoalS" x="' + x(s.to.f) + '" y="' + (y(s.to.s) + 17) + '">' + esc(m.sec[s.nx].sc.nn(md(s.to.p))) + '</text></g>';
    else if (s.to && s.pl.some(q => q.p === s.to.p)) { const pc = md(s.to.p); g += '<g class="jt-n ' + (pc === s.sc.r ? 'root' : s.sc.ct.includes(pc) ? 'ct' : pc === s.sc.ch ? 'char' : 'sc') + '"><circle cx="' + x(s.to.f) + '" cy="' + y(s.to.s) + '" r="19"/><text x="' + x(s.to.f) + '" y="' + (y(s.to.s) + 5.5) + '">' + esc(s.sc.nn(pc)) + '</text></g>'; }
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(TT('Griffbrett')) + '">' + g + '</svg>';
  }
  const txt = (id, t) => { const e = $(id); if (e && e._t !== t) { e._t = t; e.textContent = t; } };
  // n = Notenwerte bis zum Zielton (Zahl im Zielton, im Kopf und auf dem Weg)
  function count(s, n, live) {
    const K = s.way.length, run = S.st === 2 && n <= K, hit = live && n > s.len * S.nv - 1;
    txt('jtN', String(n)); txt('jtNl', TT(n === 1 ? 'Ton bis' : 'Töne bis'));
    const big = $('jtBig'), cl = 'jt-big' + (S.st === 1 ? ' off' : '') + (n <= 4 ? ' near' : ''); if (big && big.className !== cl) big.className = cl;
    txt('jtTip', S.st === 1 ? TT('Rot Grundton · Blau Akkordton · Gelb Charakterton · Hell Tonleiter') : hit ? TT('Jetzt klingt der Zielton – der nächste Weg steht schon da.') : S.st !== 2 ? TT(n <= 4 ? 'Jetzt auf den Zielton zusteuern.' : 'Frei spielen.') : run ? TT('Den Zahlen folgen.') : TT('Frei spielen – der Weg beginnt in') + ' ' + (n - K) + ' ' + TT(n - K === 1 ? 'Ton' : 'Tönen') + '.');
    if (S.st === 4 || S.st === 1) return;
    const gn = s.to ? M.sec[s.nx].sc.nn(md(s.to.p)) : ''; txt('jtGoalN', run ? gn : String(n)); txt('jtGoalS', run ? TT('Ziel') : gn); const go = $('jtGoal'); if (go) go.classList.toggle('near', n <= 4);
    if (S.st !== 2) return;
    // Position auf dem Weg: way[i] hat die Zahl K - i; kommt eine Stelle doppelt vor (Umkehr), zählt die nächste
    document.querySelectorAll('#jtBoard .way').forEach(g => {
      const p = +g.dataset.p; let lab = null; s.way.forEach((q, i) => { const k = K - i; if (q.p === p && k <= Math.min(n, K) && (lab == null || k > lab)) lab = k; });
      const c2 = 'jt-n way' + (lab == null ? ' past' : live && run && lab === n ? ' on' : live && lab === Math.min(n - 1, K) ? ' next' : ''), t = g.querySelector('.big');
      if (g.getAttribute('class') !== c2) g.setAttribute('class', c2);
      const l = lab == null ? '·' : String(lab); if (t.textContent !== l) t.textContent = l;
    });
  }
  function head(s, m) {
    const nx = m.sec[s.nx];
    txt('jtNow', s.sc.name); txt('jtNowC', TT('über') + ' ' + s.sc.chord); txt('jtGoalT', s.to ? nx.sc.nn(md(s.to.p)) : '–');
    txt('jtNext', nx.sc.chord); txt('jtNextS', nx.sc.name); txt('jtNote', s.sc.note || '');
    document.querySelectorAll('#jtSeq [data-i]').forEach(b => b.classList.toggle('cur', +b.dataset.i === s.i));
  }
  function frame(c) {
    if (!M) return;
    const live = running(c); let s, n;
    if (live) {
      const lat = c.jam && audioCtx ? (audioCtx.outputLatency || 0) * c.sr : 0, b = M.G.at(((c.pos - lat) % c.L + c.L) % c.L);
      s = secAt(M, b);
      const rem = (s.len - ((b - s.a) % M.G.n + M.G.n) % M.G.n) * S.nv; n = Math.max(1, Math.ceil(rem - 0.02));
    } else { s = M.sec[prev]; if (!s || !s.to) s = M.sec[M.seq[0]]; n = Math.max(1, s.way.length); }
    if (shown.s !== s.i) { shown = { s: s.i }; board(s, M); head(s, M); }
    if (shown.n !== n || shown.live !== live) { shown.n = n; shown.live = live; count(s, n, live); }
    if (shown.run !== live) { shown.run = live; const g = $('jtGo'); g.textContent = live ? '■ ' + TT('Stopp') : '▶ ' + TT('Start'); g.setAttribute('aria-pressed', String(live)); }
  }
  // Zeichnet höchstens 30×/s, „Altes iPad“ 15×/s, „Minimal“ 5×/s – geschrieben wird nur, was sich geändert hat
  function loop(t) {
    raf = 0; if (!built || !AppNav || AppNav.current() !== 'jamtraining' || document.hidden) return;
    const gap = window.__dev === 'min' ? 200 : window.__dev === 'old' ? 64 : 30;
    if (t - lastT >= gap) { lastT = t; const c = ci(); if (!M || !c || (loop.k = (loop.k || 0) + 1) % 12 === 0) refresh(); frame(c); }
    raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };

  /* ---------- Seite ---------- */
  const seg = (id, items, cur, a) => '<div class="seg jt-seg" id="' + id + '" role="group">' + items.map(([v, n, x]) => '<button type="button" class="toggle-btn' + (String(v) === String(cur) ? ' active' : '') + '" data-' + a + '="' + v + '" aria-pressed="' + (String(v) === String(cur)) + '"' + (x ? ' disabled' : '') + '>' + n + '</button>').join('') + '</div>';
  const row = (l, h) => '<div class="jt-f"><span class="jt-l">' + TT(l) + '</span>' + h + '</div>';
  const dk = () => S.v + (S.f || S.v === 'arp' ? '' : '.t');
  const temps = () => (S.q === 'loop' ? [50, 75, 90, 100] : [70, 85, 100]);
  function build() {
    $('jtRoot').innerHTML = '<div class="card jt-main"><div class="jt-top"><div class="jt-sc"><span class="jt-l">' + TT('Spiel jetzt') + '</span><b id="jtNow">–</b><span id="jtNowC"></span></div>'
      + '<div class="jt-big" id="jtBig"><b id="jtN">–</b><span><span id="jtNl"></span><b id="jtGoalT"></b></span></div>'
      + '<div class="jt-nx"><span class="jt-l">' + TT('Danach') + '</span><b id="jtNext">–</b><span id="jtNextS"></span></div></div>'
      + '<div id="jtBoard"></div><p class="jt-tip" id="jtTip" aria-live="off"></p><p class="jt-note" id="jtNote"></p>'
      + '<div class="jt-act"><button type="button" class="toggle-btn jt-go" id="jtGo" aria-pressed="false">▶ ' + TT('Start') + '</button><div id="jtTempo"></div>'
      + '<button type="button" class="toggle-btn jt-ok" id="jtOk">' + TT('Geschafft') + '</button><button type="button" class="toggle-btn" id="jtSlow">' + TT('Zu schwer') + '</button></div><p class="jt-msg" id="jtMsg" role="status"></p><div id="jtStu"></div></div>'
      + '<div class="card"><div class="card-head"><h2>' + TT('Feste Vorgabe') + '</h2></div><div id="jtSet"></div></div>'
      + '<div class="card"><div class="card-head"><h2>' + TT('Akkordfolge') + '</h2><span class="jt-src" id="jtSrc"></span></div><p class="pattern-desc" id="jtSeqT"></p><div id="jtSeq"></div></div>'
      + '<div class="card"><div class="card-head"><h2>' + TT('Fortschritt') + '</h2></div><div id="jtProg"></div></div>';
    built = true;
    $('jtRoot').addEventListener('click', click);
  }
  function paintAll() {
    if (!built) return;
    $('jtStu').innerHTML = seg('jtStuS', STU.map((x, i) => [i + 1, '<small>' + (i + 1) + '</small> ' + TT(x[0])]), S.st, 'st') + '<p class="jt-stt">' + TT(STU[S.st - 1][1]) + '</p>';
    $('jtTempo').innerHTML = seg('jtTempoS', temps().map(p => [p, p + ' %']), pct, 'p');
    $('jtSet').innerHTML = seg('jtVor', VOR.map(x => [x[0], TT(x[1])]), S.v, 'v')
      + '<div class="jt-grid">' + row('Tonleiter', seg('jtFol', [[1, TT('Wechselt mit dem Akkord')], [0, TT('Bleibt gleich'), S.v === 'arp']], S.v === 'arp' ? 1 : S.f, 'f'))
      + row('Zielton', seg('jtZ', [['t', TT('Terz')], ['r', TT('Grundton')], ['n', TT('Nächster Akkordton')]], S.z, 'z'))
      + row('Notenwert', seg('jtNv', [[1, TT('Viertel')], [2, TT('Achtel')], [3, TT('Triolen')]], S.nv, 'nv'))
      + row('Weg zum Zielton', seg('jtK', [[4, TT('4 Töne')], [8, TT('8 Töne')], [99, TT('Ganzer Akkord')]], S.k, 'k'))
      + row('Lage', '<div class="jt-lage"><button type="button" class="toggle-btn" data-l="-1" aria-label="' + TT('Lage tiefer') + '">−</button><b id="jtLage">' + (M ? TT('Bund') + ' ' + M.f0 + '–' + (M.f0 + 4) : '–') + '</b><button type="button" class="toggle-btn" data-l="1" aria-label="' + TT('Lage höher') + '">+</button></div>')
      + row('Musik', seg('jtQ', [['jam', TT('Backing Track')], ['loop', TT('Looper'), !loopCi()]], S.q, 'q')) + '</div>';
    paintSeq(); paintProg();
    const none = !M; $('jtRoot').classList.toggle('none', none); $('jtGo').disabled = none;
    if (none) { $('jtBoard').innerHTML = '<p class="pattern-desc">' + TT('Noch keine Akkordfolge. Lege sie unter „Backing Track“ an oder lade einen Loop mit Akkorden.') + '</p>'; ['jtNow', 'jtN', 'jtNext', 'jtGoalT'].forEach(i => txt(i, '–')); ['jtNowC', 'jtNextS', 'jtNl', 'jtTip', 'jtNote'].forEach(i => txt(i, '')); }
  }
  function paintSeq() {
    if (!M) { $('jtSeq').innerHTML = ''; txt('jtSrc', ''); txt('jtSeqT', ''); return; }
    const pair = only != null ? [only, (only + 1) % M.sec.length] : [];
    txt('jtSrc', TT(S.q === 'loop' ? 'Looper' : 'Backing Track') + (SoloFinder.keyLabel ? ' · ' + SoloFinder.keyLabel(M.key) : ''));
    txt('jtSeqT', S.q === 'loop' ? TT('Antippen zeigt den Weg zum nächsten Akkord.') : only != null ? TT('Dieser Wechsel läuft in Schleife. Nochmal antippen = ganze Folge.') : TT('Einen Akkord antippen: Nur dieser Wechsel läuft in Schleife.'));
    $('jtSeq').innerHTML = M.sec.map((s, i) => '<button type="button" class="jt-c' + (pair.includes(i) ? ' pair' : '') + (only != null && !pair.includes(i) ? ' off' : '') + '" data-i="' + i + '"><b>' + esc(s.sc.chord) + '</b><span>' + esc(s.sc.name) + '</span></button>').join('');
  }
  function paintProg() {
    const V = VOR.flatMap(([v, n]) => (v === 'arp' ? [[v, n]] : [[v, n], [v + '.t', n + ' · ' + TT('bleibt gleich')]])).map(([k, n]) => [k, n]).filter(([k]) => k === dk() || D.d[k] || !k.endsWith('.t'));
    $('jtProg').innerHTML = '<table class="jt-tab"><thead><tr><th></th>' + STU.map((x, i) => '<th>' + (i + 1) + '<span> ' + TT(x[0]) + '</span></th>').join('') + '</tr></thead><tbody>'
      + V.map(([k, n]) => '<tr' + (k === dk() ? ' class="cur"' : '') + '><th>' + n.split(' · ').map(TT).join(' · ') + '</th>' + [1, 2, 3, 4].map(i => { const e = D.d[k] && D.d[k][i]; return '<td class="' + (e ? (e[0] >= 100 ? 'ok' : 'part') : '') + '">' + (e ? (e[0] >= 100 ? '✓' : e[0] + ' %') : '–') + '</td>'; }).join('') + '</tr>').join('') + '</tbody></table>';
  }
  const msg = t => { const e = $('jtMsg'); if (e) e.textContent = t || ''; };

  /* ---------- Tempo, Start, Fortschritt ---------- */
  const bpmEl = () => $('bpm'), bpmNow = () => Math.round(parseFloat(bpmEl().value));
  function setBpm(v) { const b = bpmEl(); b.value = Math.max(40, Math.min(200, Math.round(v))); b.dispatchEvent(new Event('input')); }
  function tempo(p) {
    if (S.q === 'loop') {
      if (!Looper.hasLoop()) return;
      Promise.resolve(Looper.setPractice(p / 100)).then(ok => { pct = Math.round(Looper.practice() * 100); if (ok === false) msg(TT('Der Looper kann das Tempo gerade nicht ändern (läuft eine Aufnahme?).')); paintAll(); shown = {}; });
      pct = p; return;
    }
    // gilt nur auf dieser Seite: beim Verlassen kommt das alte Tempo zurück (außer es wurde inzwischen von Hand geändert)
    if (base == null || Math.abs(bpmNow() - Math.max(40, Math.round(base * pct / 100))) > 1) base = pct === 100 || base == null ? bpmNow() : bpmNow() / pct * 100;
    pct = p; setBpm(base * p / 100);
  }
  function tempoBack() { if (base != null && pct !== 100 && Math.abs(bpmNow() - Math.max(40, Math.round(base * pct / 100))) <= 1) setBpm(base); base = null; if (S.q !== 'loop') pct = 100; }
  // Beim Start muss das ganze Griffbrett sichtbar sein (Telefon: Kopfleiste klebt oben)
  function toTop() { const r = $('jtRoot').getBoundingClientRect(), b = $('jtBoard').getBoundingClientRect(), h = document.querySelector('.control-bar'), y = h ? h.getBoundingClientRect().bottom : 0; if (r.top < y - 4 || b.bottom > innerHeight) window.scrollBy(0, r.top - y - 4); }
  function go() {
    msg('');
    if (S.q === 'loop') { if (!loopCi()) return; const r = Looper.running(); Looper.all(); if (!r) toTop(); return; }
    if (Jam.debug()) { Jam.stop(); return; }
    if (Looper.running && Looper.running()) Looper.stopAll();
    if (Looper.busy && Looper.busy()) { msg(TT('Im Looper läuft noch eine Aufnahme – erst dort stoppen.')); return; }
    Jam.start(); toTop();
  }
  function done() {
    const k = dk(), e = (D.d[k] = D.d[k] || {}), old = e[S.st], T0 = temps(), i = T0.indexOf(pct);
    if (!old || pct >= old[0]) e[S.st] = [pct, Math.round(Date.now() / 1000)];
    if (pct < 100 && i >= 0) { tempo(T0[i + 1]); msg(TT('Stark – weiter mit') + ' ' + T0[i + 1] + ' %.'); }
    else if (S.st < 4) { S.st++; msg(TT('Stufe geschafft – weiter mit') + ' ' + S.st + ' · ' + TT(STU[S.st - 1][0]) + '.'); }
    else msg(TT('Alle Stufen geschafft. Nimm eine neue Vorgabe oder eine andere Lage.'));
    save(); refresh(true);
  }
  function slow() {
    const T0 = temps(), i = T0.indexOf(pct);
    if (i > 0) { tempo(T0[i - 1]); msg(TT('Langsamer') + ': ' + T0[i - 1] + ' %.'); }
    else if (S.nv > 1) { S.nv = 1; msg(TT('Weniger Töne: jetzt Viertel.')); }
    else if (S.st > 1) { S.st--; msg(TT('Eine Stufe zurück') + ': ' + TT(STU[S.st - 1][0]) + '.'); }
    save(); refresh(true);
  }
  function setQ(q) { if (q === S.q) return; if (S.q === 'jam') { tempoBack(); setOnly(null); if (Jam.debug()) Jam.stop(); } S.q = q; prev = 0; pct = q === 'loop' ? Math.round(Looper.practice() * 100) : 100; }
  function setOnly(i) { only = i; const s = M && M.sec; Jam.only(i == null || !s || !s[i] ? null : s[i].ix.concat(s[(i + 1) % s.length].ix)); }
  function click(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset;
    if (b.id === 'jtGo') { go(); return; } if (b.id === 'jtOk') { done(); return; } if (b.id === 'jtSlow') { slow(); return; }
    msg('');
    if (d.st) S.st = +d.st; else if (d.v) S.v = d.v; else if (d.f != null) S.f = +d.f; else if (d.z) S.z = d.z; else if (d.nv) S.nv = +d.nv; else if (d.k) S.k = +d.k;
    else if (d.q) setQ(d.q); else if (d.p) tempo(+d.p); else if (d.l) { if (M) S.lage = Math.max(1, Math.min(14, M.f0 + +d.l)); }
    else if (d.i != null) { const i = +d.i; prev = i; if (S.q === 'jam' && M.sec.length > 2 && M.sec[i].ix) setOnly(only === i ? null : i); }
    save(); refresh(true);
  }
  function open() {
    if (!built) build();
    const w = window.__jtWant; window.__jtWant = null;
    let lp = null; try { lp = Looper.chordInfo(SoloFinder.state().track); } catch (e) {}
    if (lp && lp.playing && lp.segs) { if (S.q !== 'loop') setQ('loop'); } else if (Jam.active()) setQ('jam'); else if (S.q === 'loop' && !loopCi()) { S.q = 'jam'; pct = 100; } else if (S.q === 'jam' && !jamCi() && loopCi()) setQ('loop');
    if (S.q === 'loop') pct = Math.round(Looper.practice() * 100);
    if (w) { S.v = w.v; S.f = w.f; save(); }
    refresh(true); kick();
  }
  function close() { if (!built) return; if (raf) cancelAnimationFrame(raf); raf = 0; if (only != null) setOnly(null); tempoBack(); msg(''); sigM = ''; }
  document.addEventListener('tabchange', e => { if (e.detail !== 'jamtraining') close(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && built && AppNav.current() === 'jamtraining') kick(); });
  window.addEventListener('resize', () => { if (built && AppNav.current() === 'jamtraining') shown = {}; });
  return { open, pedal: a => { if (!built) return; if (a === 'go') go(); else if (a === 'done') done(); else if (a === 'slow') slow(); },
    _t: { state: () => S, model: () => M, shown: () => Object.assign({}, shown), way, places, scaleFor, pct: () => pct, only: () => only, data: () => D } };
})();
