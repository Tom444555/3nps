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
  // v173: fünf Übungen auf derselben Seite, gleicher Countdown, je vier Stufen
  const MOD = [['ziel', 'Zielton'], ['lagen', 'Lagen verbinden'], ['licks', 'Licks'], ['ohr', 'Nach Gehör'], ['griffe', 'Griffwechsel']];
  const STM = {
    lagen: [['Kennenlernen', 'Beide Lagen ansehen und in Ruhe durchspielen.'], ['Rüberspielen', 'Den Zahlen folgen – der Zielton liegt in der nächsten Lage.'], ['Frei spielen', 'Eigener Weg in die nächste Lage, nur Ziel und Countdown bleiben.'], ['Auswendig', 'Griffbrett aus: nur Tonleiter, Zielton mit Bund und Countdown.']],
    licks: [['Kennenlernen', 'Lick anhören und langsam nachspielen, der Weg bleibt stehen.'], ['Nachspielen', 'Den Zahlen folgen – der Lick endet genau auf dem Zielton.'], ['Verändern', 'Nur Zielton und Countdown: Spiel den Lick mit eigenen Tönen.'], ['Auswendig', 'Griffbrett aus: Lick aus dem Kopf.']],
    ohr: [['Mit Notennamen', 'Die App spielt den Zielton vor. Such ihn, bis der Akkord wechselt.'], ['Nur Punkte', 'Gleiche Übung, aber ohne Notennamen.'], ['Leeres Griffbrett', 'Nur hören und finden. Die Auflösung kommt nach dem Wechsel.'], ['Kurz vorher', 'Der Zielton kommt erst in der Mitte des Akkords.']],
    griffe: [['Kennenlernen', 'Beide Griffe ansehen, in Ruhe umgreifen.'], ['Griff wechseln', 'Mitspielen – die Zahl zählt die Schläge bis zum Wechsel.'], ['Nur der nächste', 'Du siehst nur noch den Griff, der kommt.'], ['Auswendig', 'Nur Akkordnamen und Countdown.']] };
  const RHY = [['even', 'Gleichmäßig'], ['lang', 'Lange Töne'], ['pause', 'Mit Pausen']], AT = { lang: [1, 4, 5, 7], pause: [1, 3, 6, 7] };
  // Licks als Schritte auf der Tonleiter, gezählt vom Zielton aus (0 = Zielton selbst kommt erst am Schluss)
  const LICK = [['Umspielen', [2, 1, -2, -1]], ['Terzen abwärts', [4, 2, 3, 1]], ['Terzen aufwärts', [-4, -2, -3, -1]], ['Welle', [-3, -1, -2, 1]], ['Rolle', [1, 2, 1, -1]], ['Anlauf', [-1, -3, -2, -1]]];
  const STU = [['Kennenlernen', 'Alle Töne der Lage in Ruhe spielen, noch ohne Ziel.'], ['Zielton treffen', 'Den Zahlen folgen. Der grüne Ton klingt genau beim Akkordwechsel.'],
    ['Frei spielen', 'Eigener Weg – nur Zielton und Countdown stehen noch da.'], ['Auswendig', 'Griffbrett aus: nur Tonleiter, Zielton und Countdown.']];
  const D0 = { v: 'fit', f: 1, st: 2, z: 't', nv: 2, k: 4, lage: null, q: 'jam', m: 'ziel', rh: 'even', lk: 0 };
  const stages = () => STM[S.m] || STU, NV = () => (S.m === 'griffe' ? 1 : S.nv), hasWay = () => S.st === 2 && ['ziel', 'lagen', 'licks'].includes(S.m) || S.m === 'licks' && S.st === 1;
  let D = load(), S = D.s, built = false, raf = 0, only = null, prev = 0, pct = 100, base = null, M = null, sigM = '', shown = {}, lastT = 0;
  function load() {
    let o = null; try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
    o = o && typeof o === 'object' ? o : {}; o.v = 1; o.d = o.d && typeof o.d === 'object' ? o.d : {}; o.s = Object.assign({}, D0, o.s || {});
    if (!VOR.some(x => x[0] === o.s.v)) o.s.v = 'fit'; if (!(o.s.st >= 1 && o.s.st <= 4)) o.s.st = 2; if (![1, 2, 3].includes(o.s.nv)) o.s.nv = 2; if (![4, 8, 99].includes(o.s.k)) o.s.k = 4;
    if (!MOD.some(x => x[0] === o.s.m)) o.s.m = 'ziel'; if (!RHY.some(x => x[0] === o.s.rh)) o.s.rh = 'even'; if (!LICK[o.s.lk]) o.s.lk = 0;
    ['h', 'c', 'w'].forEach(k => { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; });   // v173: h = Wiederholung je Übung, c = Stand im Tagesplan, w = Treffer je Wechsel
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
    OPEN.forEach((o, s) => { for (let f = f0; f < f0 + 5; f++) if (pcs.includes(md(o + f))) m.set(o + f, { p: o + f, s, f, id: s + '-' + f }); });
    return [...m.values()].sort((a, b) => a.p - b.p);
  }
  // Weg: K Töne der Tonleiter Schritt für Schritt zum Zielton t, Start möglichst nah am vorigen Zielton; reicht die Lage nicht, wird am Rand umgekehrt
  function way(pl, t, K, from) {
    const lo = pl.filter(x => x.p < t.p), hi = pl.filter(x => x.p > t.p).reverse();   // beide enden direkt neben dem Ziel
    const run = a => { if (!a.length || K < 1) return null; const back = a.slice(1).reverse(), full = back.concat(a); if (a.length >= K) return { w: a.slice(-K), t: 0 }; return full.length >= K ? { w: full.slice(-K), t: 1 } : { w: full, t: 2 }; };
    const c = [run(lo), run(hi)].filter(Boolean).map(x => ({ w: x.w, c: Math.abs(x.w[0].p - from) + x.t * 4 + Math.max(0, K - x.w.length) * 5 })).sort((a, b) => a.c - b.c);
    return c.length ? c[0].w : [];
  }
  // Rhythmus: Einsätze in Notenwerten vor dem Zielton (Ton i der K Töne); zu kurze Akkorde → gleichmäßig
  function onsets(K, tot) {
    const even = Array.from({ length: K }, (_, i) => K - i), a = AT[S.rh]; if (!a) return even;
    const l = []; for (let o = 0; l.length < K && o < 64; o += 8) a.forEach(x => { if (l.length < K && x + o <= tot) l.push(x + o); });
    return l.length < 2 ? even : l.reverse();
  }
  function lick(pl, t) {
    const L0 = pl.filter(x => x.p !== t.p).concat([t]).sort((a, b) => a.p - b.p), z = L0.findIndex(x => x.p === t.p), get = k => LICK[S.lk][1].map(o => L0[z + o * k]);
    let w = get(1); if (w.some(x => !x)) w = get(-1); return w.filter(Boolean);
  }
  // Lagen verbinden: drei Fenster im Abstand von 4 Bünden, hin und zurück; zwei benachbarte Akkorde liegen höchstens eine Lage auseinander
  function windows(f0, n) { const d = f0 > 7 ? -4 : 4, w = [f0, f0 + d, f0 + 2 * d]; return Array.from({ length: n }, (_, i) => { let k = [0, 1, 2, 1][i % 4]; if (n % 2 && n > 1 && i === n - 1) k = 1; return w[k]; }); }
  // Griffe: Fingerwege klein halten (Lage, gemeinsame Töne)
  function voicings(c) { const V = window.Voicings; if (!V) return []; let l = V.forChord(c.r, c.t); if (!l.length) l = V.forChord(c.r, c.iv.includes(3) ? 'm' : c.iv.includes(4) ? '' : '5'); return l; }
  const same = (a, b) => a.frets.map((f, i) => (f != null && f === b.frets[i] ? i : -1)).filter(i => i >= 0);
  function third(c) { return md(c.r + (c.iv.includes(4) ? 4 : c.iv.includes(3) ? 3 : c.iv.includes(5) && !c.iv.includes(7) ? 5 : c.iv.includes(7) ? 7 : 0)); }

  // Modell: alles, was sich nur bei neuer Folge/Auswahl ändert
  function model(c) {
    const key = c.key || SoloFinder.keyOf(c), G = grid(c), sec = sections(c, G);
    if (!sec.length) return null;
    const f0 = lageOf(key), n = sec.length, mid = OPEN[3] + f0 + 3;
    sec.forEach(s => { s.sc = scaleFor(s.name, key); s.f0 = s.f1 = f0; s.pl = places(s.sc.pcs, f0); });
    const nxt = i => (only != null && only < n ? (i === only ? (only + 1) % n : only) : (i + 1) % n);
    const tgt = (s, near, fw) => {
      const w0 = fw == null ? f0 : fw, mid = OPEN[3] + w0 + 3, all = places(s.sc.ct, w0), want = S.z === 'r' ? [s.sc.r] : S.z === 't' ? [third(s.sc.c)] : s.sc.ct;
      let l = all.filter(x => want.includes(md(x.p)) && (S.z !== 'n' || x.p !== near)); if (!l.length) l = all;
      const co = x => Math.abs(x.p - near) + 0.7 * Math.abs(x.p - mid);   // nah am vorigen Zielton, aber in der Mitte der Lage (Solo-Register)
      return l.slice().sort((a, b) => co(a) - co(b) || a.p - b.p)[0];
    };
    let near = mid, seq = only != null && only < n ? [only, (only + 1) % n] : sec.map((_, i) => i);
    const tot = s => Math.max(1, s.len * NV() - 1);
    if (S.m === 'griffe') {
      let pr = null; seq.forEach(i => { const l = voicings(sec[i].sc.c); sec[i].g = l.slice().sort((x, y) => (pr ? Math.abs(x.pos - pr.pos) - Math.abs(y.pos - pr.pos) - same(x, pr).length + same(y, pr).length : S.lage != null ? Math.abs(x.pos - f0) - Math.abs(y.pos - f0) : 0))[0] || null; pr = sec[i].g || pr; });
      sec.forEach((s, i) => { if (!s.g) s.g = voicings(s.sc.c)[0] || null; s.nx = seq.includes(i) ? nxt(i) : only; });
      sec.forEach(s => { const b = sec[s.nx].g; s.way = []; s.at = []; s.K = 0; s.to = b ? { p: b.frets.reduce((v, f, k) => (v == null && f != null ? OPEN[k] + f : v), null), g: 1 } : null; s.hold = s.g && b ? same(s.g, b) : []; });
    } else {
      if (S.m === 'lagen') { const w = windows(f0, seq.length); seq.forEach((i, k) => { sec[i].f0 = w[k]; sec[i].f1 = w[(k + 1) % seq.length]; }); }
      for (let r = 0; r < 2; r++) seq.forEach(i => { const s = sec[i], j = nxt(i); s.from = near; s.to = tgt(sec[j], near, s.f1); s.nx = j; near = s.to ? s.to.p : near; });
      sec.forEach((s, i) => { if (seq.includes(i)) return; s.from = mid; s.nx = only; s.f1 = sec[only].f0; s.to = tgt(sec[only], mid, s.f1); });   // Akkord außerhalb des geübten Wechsels: von dort geht es in die Schleife
      sec.forEach(s => {
        if (S.m === 'lagen') { const u = new Map(); places(s.sc.pcs, s.f0).concat(places(s.sc.pcs, s.f1)).forEach(q => u.set(q.id, q)); s.pl = [...u.values()].sort((x, y) => x.p - y.p); }
        if (S.m === 'ohr') { s.K = 0; s.way = []; s.at = []; return; }
        const at = onsets(S.m === 'licks' ? 4 : Math.min(S.k, tot(s)), tot(s)), one = [...new Map(s.pl.map(q => [q.p, q])).values()];
        let w = s.to ? (S.m === 'licks' ? lick(one, s.to) : way(one, s.to, at.length, s.from)) : [];
        if (S.m === 'lagen' && s.to) w = w.map((q, i) => { const des = s.f0 + 2 + (s.to.f - s.f0 - 2) * (i + 1) / (w.length + 1); return s.pl.filter(x => x.p === q.p).sort((x, y) => Math.abs(x.f - des) - Math.abs(y.f - des))[0]; });
        const L = Math.min(w.length, at.length); s.way = w.slice(-L); s.at = at.slice(-L); s.K = L;
      });
    }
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
    if (S.m === 'griffe') { el.innerHTML = grips(s, m); return; }
    if (S.st === 4 && S.m !== 'ohr') { el.innerHTML = ''; return; }
    const narrow = (el.clientWidth || 900) < 560, lo = Math.min(s.f0, s.f1), NF = Math.abs(s.f0 - s.f1) + 5, CW = NF > 5 ? (narrow ? 62 : 104) : narrow ? 74 : 132, ear = S.m === 'ohr', RH = 52, PL = 14, PT = 34, W = PL * 2 + CW * NF, H = PT + RH * 5 + 62, x = f => PL + (f - lo + 0.5) * CW, y = i => PT + (5 - i) * RH, path = hasWay();
    let g = '<rect class="jt-wood" x="' + PL + '" y="' + (PT - 16) + '" width="' + CW * NF + '" height="' + (RH * 5 + 32) + '" rx="6"/>';
    for (let k = 0; k < NF; k++) { const f = lo + k; if ([3, 5, 7, 9, 15, 17].includes(f)) g += '<circle class="jt-inl" cx="' + x(f) + '" cy="' + (PT + 2.5 * RH) + '" r="7"/>'; if (f === 12) g += '<circle class="jt-inl" cx="' + x(f) + '" cy="' + (PT + 1.5 * RH) + '" r="7"/><circle class="jt-inl" cx="' + x(f) + '" cy="' + (PT + 3.5 * RH) + '" r="7"/>'; g += '<text class="jt-fn" x="' + x(f) + '" y="' + (H - 8) + '">' + f + '</text>'; }
    for (let k = 0; k <= NF; k++) g += '<line class="jt-fw" x1="' + (PL + k * CW) + '" x2="' + (PL + k * CW) + '" y1="' + (PT - 16) + '" y2="' + (PT + RH * 5 + 16) + '"/>';
    for (let i = 0; i < 6; i++) g += '<line class="jt-str" style="stroke-width:' + (2.8 - i * 0.34).toFixed(2) + '" x1="' + PL + '" x2="' + (PL + CW * NF) + '" y1="' + y(i) + '" y2="' + y(i) + '"/>';
    if (NF > 5 && S.st !== 3) g += '<rect class="jt-win" x="' + (PL + (s.f1 - lo) * CW) + '" y="' + (PT - 16) + '" width="' + CW * 5 + '" height="' + (RH * 5 + 32) + '"/>';
    const ps = s.way.map(q => q.id);
    if (path && s.way.length) g += '<polyline class="jt-line" points="' + s.way.concat([s.to]).map(q => x(q.f) + ',' + y(q.s)).join(' ') + '"/>';
    s.pl.forEach(q => {
      if (ear ? S.st > 2 : s.to && q.id === s.to.id || path && ps.includes(q.id)) return;
      const pc = md(q.p), cl = path ? 'dim' : ear ? 'sc' : pc === s.sc.r ? 'root' : s.sc.ct.includes(pc) ? 'ct' : pc === s.sc.ch ? 'char' : 'sc';
      g += '<g class="jt-n ' + cl + '"><circle cx="' + x(q.f) + '" cy="' + y(q.s) + '" r="' + (path ? 14 : 19) + '"/><text x="' + x(q.f) + '" y="' + (y(q.s) + 5.5) + '">' + (ear && S.st === 2 ? '' : esc(s.sc.nn(pc))) + '</text></g>';
    });
    if (path) [...new Set(ps)].forEach(p => { const q = s.way.find(z => z.id === p); g += '<g class="jt-n way" data-p="' + p + '"><circle cx="' + x(q.f) + '" cy="' + y(q.s) + '" r="20"/><text class="big" x="' + x(q.f) + '" y="' + (y(q.s) + 4) + '"></text><text class="sm" x="' + x(q.f) + '" y="' + (y(q.s) + 16) + '">' + esc(s.sc.nn(md(q.p))) + '</text></g>'; });
    if (ear) g += '<g id="jtRev"></g>';
    else if (s.to && (S.st > 1 || S.m !== 'ziel')) g += '<g class="jt-n goal" id="jtGoal"><circle class="halo" cx="' + x(s.to.f) + '" cy="' + y(s.to.s) + '" r="28"/><circle cx="' + x(s.to.f) + '" cy="' + y(s.to.s) + '" r="23"/><text class="big" id="jtGoalN" x="' + x(s.to.f) + '" y="' + (y(s.to.s) + 5) + '"></text><text class="sm" id="jtGoalS" x="' + x(s.to.f) + '" y="' + (y(s.to.s) + 17) + '">' + esc(m.sec[s.nx].sc.nn(md(s.to.p))) + '</text></g>';
    else if (s.to && s.pl.some(q => q.id === s.to.id)) { const pc = md(s.to.p); g += '<g class="jt-n ' + (pc === s.sc.r ? 'root' : s.sc.ct.includes(pc) ? 'ct' : pc === s.sc.ch ? 'char' : 'sc') + '"><circle cx="' + x(s.to.f) + '" cy="' + y(s.to.s) + '" r="19"/><text x="' + x(s.to.f) + '" y="' + (y(s.to.s) + 5.5) + '">' + esc(s.sc.nn(pc)) + '</text></g>'; }
    el._xy = q => [x(q.f), y(q.s), q.f >= lo && q.f < lo + NF];
    el.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(TT('Griffbrett')) + '">' + g + '</svg>';
  }
  // Griffwechsel: zwei Griffbilder nebeneinander, liegen bleibende Töne grün
  function grips(s, m) {
    const one = (v, sec, cap, hold, big) => {
      if (!v) return '<div class="jt-gr"><span class="jt-l">' + cap + '</span><b>' + esc(sec.sc.chord) + '</b><p class="pattern-desc">' + TT('Kein Griffbild für diesen Akkord.') + '</p></div>';
      const pr = v.frets.filter(f => f > 0), lo = !pr.length || Math.max(...pr) <= 4 ? 1 : Math.min(...pr), NF = Math.max(4, (pr.length ? Math.max(...pr) : 1) - lo + 1), CW = 58, RH = 34, PL = 40, PT = 18, W = PL + CW * NF + 10, H = PT + RH * 5 + 40, x = f => (f === 0 ? PL - 20 : PL + (f - lo + 0.5) * CW), y = i => PT + (5 - i) * RH;
      let g = '<rect class="jt-wood" x="' + PL + '" y="' + (PT - 10) + '" width="' + CW * NF + '" height="' + (RH * 5 + 20) + '" rx="4"/>';
      for (let k = 0; k <= NF; k++) g += '<line class="jt-fw' + (k === 0 && lo === 1 ? ' nut' : '') + '" x1="' + (PL + k * CW) + '" x2="' + (PL + k * CW) + '" y1="' + (PT - 10) + '" y2="' + (PT + RH * 5 + 10) + '"/>';
      for (let i = 0; i < 6; i++) g += '<line class="jt-str" style="stroke-width:' + (2.6 - i * 0.32).toFixed(2) + '" x1="' + PL + '" x2="' + (PL + CW * NF) + '" y1="' + y(i) + '" y2="' + y(i) + '"/>';
      for (let k = 0; k < NF; k++) g += '<text class="jt-fn" x="' + x(lo + k) + '" y="' + (H - 6) + '">' + (lo + k) + '</text>';
      v.frets.forEach((f, i) => { if (f == null) { g += '<text class="jt-mute" x="' + (PL - 20) + '" y="' + (y(i) + 6) + '">×</text>'; return; } const pc = md(OPEN[i] + f), cl = hold.includes(i) ? 'keep' : pc === sec.sc.r ? 'root' : 'sc'; g += '<g class="jt-n ' + cl + (f === 0 ? ' open' : '') + '"><circle cx="' + x(f) + '" cy="' + y(i) + '" r="' + (f === 0 ? 11 : 15) + '"/><text x="' + x(f) + '" y="' + (y(i) + 5) + '">' + esc(sec.sc.nn(pc)) + '</text></g>'; });
      return '<div class="jt-gr' + (big ? ' big' : '') + '"><span class="jt-l">' + cap + '</span><b>' + esc(sec.sc.chord) + '</b><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(sec.sc.chord) + '">' + g + '</svg></div>';
    };
    if (S.st === 4) return '';
    const n = m.sec[s.nx]; return '<div class="jt-grs">' + (S.st === 3 ? '' : one(s.g, s, TT('Jetzt'), s.hold, 0)) + one(n.g, n, TT('Danach'), s.hold, 1) + '</div>';
  }
  // Rhythmus-Leiste: Länge der Töne und Pausen bis zum Zielton (nur wenn nicht gleichmäßig)
  function strip(s) {
    const e = $('jtRh'); if (!e) return; const on = S.rh !== 'even' && hasWay() && s.way.length; e.hidden = !on; if (!on) return;
    const tot = s.len * NV(); let h = '';
    s.at.forEach((a, i) => { const nx = i + 1 < s.at.length ? s.at[i + 1] : 0, d = S.rh === 'lang' ? a - nx : 1; h += '<i data-k="' + (s.way.length - i) + '" style="left:' + ((tot - a) / tot * 100).toFixed(2) + '%;width:calc(' + (d / tot * 100).toFixed(2) + '% - 4px)">' + (s.way.length - i) + '</i>'; });
    e.innerHTML = h + '<b>' + TT('Ziel') + '</b>';
  }
  const txt = (id, t) => { const e = $(id); if (e && e._t !== t) { e._t = t; e.textContent = t; } };
  // n = Töne bis zum Zielton (Zahl im Zielton, im Kopf und auf dem Weg); run = Weg läuft; wait = Notenwerte, bis der Weg beginnt
  function count(s, n, live, run, wait, hit) {
    const K = s.way.length, W = hasWay(), G = S.m === 'griffe', ear = S.m === 'ohr', off = S.st === 1 && S.m !== 'ohr' && S.m !== 'licks';
    txt('jtN', String(n)); txt('jtNl', G ? TT(n === 1 ? 'Schlag bis' : 'Schläge bis') : TT(n === 1 ? 'Ton bis' : 'Töne bis'));
    const big = $('jtBig'), cl = 'jt-big' + (off ? ' off' : '') + (n <= (G ? 2 : 4) ? ' near' : ''); if (big && big.className !== cl) big.className = cl;
    let t;
    if (G) t = s.hold.length ? TT('Liegen lassen') + ': ' + s.hold.map(i => (6 - i) + '. ' + TT('Saite') + ' ' + s.sc.nn(md(OPEN[i] + s.g.frets[i]))).join(' · ') : TT('Alle Finger wechseln.');
    else if (ear) t = live && hit && last.nm ? TT('Es war') + ' ' + last.nm + ' – ' + TT('hör schon auf den nächsten Ton.') : live ? TT('Welcher Ton war das? Lande zum Wechsel darauf.') : TT('Start tippen – die App spielt den Zielton vor.');
    else if (off) t = TT('Rot Grundton · Blau Akkordton · Gelb Charakterton · Hell Tonleiter');
    else if (hit && live) t = TT('Jetzt klingt der Zielton – der nächste Weg steht schon da.');
    else if (!W) t = TT(n <= 4 ? 'Jetzt auf den Zielton zusteuern.' : 'Frei spielen.');
    else t = run || !live ? TT('Den Zahlen folgen.') : TT('Frei spielen – der Weg beginnt in') + ' ' + wait + ' ' + TT(wait === 1 ? 'Ton' : 'Tönen') + '.';
    txt('jtTip', t);
    if (G || ear || S.st === 4 || off) return;
    const gn = s.to ? M.sec[s.nx].sc.nn(md(s.to.p)) : ''; txt('jtGoalN', W && run ? gn : String(n)); txt('jtGoalS', W && run ? TT('Ziel') : gn); const go = $('jtGoal'); if (go) go.classList.toggle('near', n <= 4);
    if (!W) return;
    // Position auf dem Weg: way[i] hat die Zahl K - i; kommt eine Stelle doppelt vor (Umkehr), zählt die nächste
    document.querySelectorAll('#jtBoard .way').forEach(g => {
      const p = g.dataset.p; let lab = null; s.way.forEach((q, i) => { const k = K - i; if (q.id === p && k <= Math.min(n, K) && (lab == null || k > lab)) lab = k; });
      const c2 = 'jt-n way' + (lab == null ? ' past' : live && run && lab === n ? ' on' : live && lab === (run ? n - 1 : K) ? ' next' : ''), t2 = g.querySelector('.big');
      if (g.getAttribute('class') !== c2) g.setAttribute('class', c2);
      const l = lab == null ? '·' : String(lab); if (t2.textContent !== l) t2.textContent = l;
    });
    if (S.rh !== 'even') document.querySelectorAll('#jtRh i').forEach(e => { const k = +e.dataset.k, c3 = live && run && k === n ? 'on' : live && run && k > n ? 'past' : ''; if (e.className !== c3) e.className = c3; });
  }
  function head(s, m) {
    const nx = m.sec[s.nx];
    const G = S.m === 'griffe', tn = s.to && !G ? nx.sc.nn(md(s.to.p)) : '–';
    txt('jtNow', G ? s.sc.chord : s.sc.name); txt('jtNowC', G ? (s.g ? s.g.name : '') : TT('über') + ' ' + s.sc.chord);
    txt('jtGoalT', G ? nx.sc.chord : S.m === 'ohr' ? '?' : tn + (S.m === 'lagen' && s.to ? ' · ' + TT('Bund') + ' ' + s.to.f : ''));
    txt('jtNext', nx.sc.chord); txt('jtNextS', G ? (nx.g ? nx.g.name : '') : nx.sc.name); txt('jtNote', s.sc.note || '');
    document.querySelectorAll('#jtSeq [data-i]').forEach(b => b.classList.toggle('cur', +b.dataset.i === s.i));
  }
  function frame(c) {
    if (!M) return;
    const live = running(c), nv = NV(); let s, n, run = false, wait = 0, rem = 0, hit = false;
    if (live) {
      const lat = c.jam && audioCtx ? (audioCtx.outputLatency || 0) * c.sr : 0, b = M.G.at(((c.pos - lat) % c.L + c.L) % c.L);
      s = secAt(M, b); const past = ((b - s.a) % M.G.n + M.G.n) % M.G.n; rem = (s.len - past) * nv; hit = past * nv < 1;
      n = Math.max(1, Math.ceil(rem - 0.02));
      if (hasWay() && s.way.length) {
        if (rem - 0.02 > s.at[0]) { wait = Math.max(1, Math.ceil(rem - 0.02) - s.at[0]); if (S.rh !== 'even') n = s.way.length; }
        else { run = true; let i = 0; while (i + 1 < s.at.length && s.at[i + 1] >= rem - 0.02) i++; n = s.way.length - i; }
      }
      if (shown.s != null && shown.live && (s.i !== shown.s || rem > (shown.rem || 0) + nv * 0.5)) arrive(M.sec[shown.s], s, past, c);
    } else { s = M.sec[prev] || M.sec[M.seq[0]]; if (!s.to) s = M.sec[M.seq[0]]; n = Math.max(1, S.m === 'griffe' ? s.len : s.way.length || S.k > 8 ? s.way.length || 8 : S.k); run = hasWay(); }
    if (shown.s !== s.i) { shown = { s: s.i, live: shown.live, run: shown.run }; board(s, M); strip(s); head(s, M); reveal(live); }
    if (shown.n !== n || shown.lv !== live || shown.w !== wait || shown.r !== run || shown.h !== hit) { if (shown.h && !hit && S.m === 'ohr') reveal(false); shown.n = n; shown.lv = live; shown.w = wait; shown.r = run; shown.h = hit; count(s, n, live, run, wait, hit); }
    shown.live = live; shown.rem = rem;
    if (live && S.m === 'ohr' && !shown.ear && rem <= (S.st === 4 ? s.len * nv / 2 : s.len * nv - nv * 0.5)) { shown.ear = true; tone(s.to.p); }
    if (live) { hear(); dayTick(); }
    if (shown.run !== live) { shown.run = live; const g = $('jtGo'); g.textContent = live ? '■ ' + TT('Stopp') : '▶ ' + TT('Start'); g.setAttribute('aria-pressed', String(live)); }
  }
  // Ankunft beim neuen Akkord: Auflösung („Nach Gehör“) und Treffer-Prüfung („Mithören“)
  let last = {};
  function arrive(o, s, past, c) {
    if (shown.s === s.i) shown = { live: true, run: shown.run };   // gleicher Abschnitt von vorn (nur ein Akkord)
    last = o && o.to && o.nx === s.i ? { q: o.to, nm: s.sc.nn(md(o.to.p)), ch: o.name + '>' + s.name } : {};
    if (!A.on || !last.q || S.m === 'griffe') return;
    const spb = c.jam ? 60 / bpmNow() : c.L / c.sr / M.G.n / (Looper.practice() || 1); A.due = { t: audioCtx.currentTime - past * spb, pc: md(last.q.p), nm: last.nm, ch: last.ch };
  }
  function reveal(on) {
    const g = $('jtRev'), b = $('jtBoard'); if (!g) return; if (!on || !last.q || !b._xy) { g.innerHTML = ''; return; }
    const [x, y, ok] = b._xy(last.q); g.innerHTML = ok ? '<g class="jt-n goal"><circle cx="' + x + '" cy="' + y + '" r="23"/><text class="big" x="' + x + '" y="' + (y + 8) + '">' + esc(last.nm) + '</text></g>' : '';
  }
  const tone = p => { try { ensureAudio(); if (window.Quinten) Quinten.playNote(p); } catch (e) {} };
  let lkT = [];
  function playWay() {
    lkT.forEach(clearTimeout); lkT = []; if (!M) return; const s = M.sec[shown.s != null ? shown.s : M.seq[0]]; if (!s || !s.to) return;
    if (S.m === 'ohr') { tone(s.to.p); return; }
    const st = 60 / Math.max(40, S.q === 'jam' ? bpmNow() : 90) / NV() * 1000, a0 = s.at[0] || 0;
    s.way.forEach((q, i) => lkT.push(setTimeout(() => tone(q.p), (a0 - s.at[i]) * st))); lkT.push(setTimeout(() => tone(s.to.p), a0 * st));
  }

  /* ---------- Mithören: Zielton getroffen? (Eingang nur auf Wunsch, schließt von selbst) ---------- */
  const A = { on: false, h: [], ok: 0, n: 0, due: null, k: 0 };
  function hear() {
    if (!A.on) return; const an = Looper.inputAnalyser && Looper.inputAnalyser(), now = audioCtx.currentTime; if (!an) { hitMsg(TT('Eingang geschlossen – tippe nochmal auf „Mithören“.')); return; }
    if ((A.k = (A.k + 1) % 2) === 0) {
      if (!A.b || A.b.length !== an.fftSize) A.b = new Float32Array(an.fftSize); an.getFloatTimeDomainData(A.b);
      const r = Pitch.detect(A.b.subarray(A.b.length - 2048), audioCtx.sampleRate, { gate: 0.005 });
      if (r && r.conf > 0.8 && r.midi >= 38 && r.midi <= 90) A.h.push([now, r.midi]); while (A.h.length && A.h[0][0] < now - 6) A.h.shift();
    }
    if (A.due && now > A.due.t + 0.75) { const d = A.due; A.due = null; judge(d); }
  }
  // Zeitfenster −250 … +400 ms um den gehörten Wechsel; Eingangsweg = eingemessene Latenz minus Ausgabe, halbes Messfenster (21 ms) abgezogen
  function judge(d) {
    const rt = (parseInt(localStorage.getItem('3nps-latency') || '0') || 0) / 1000, il = Math.max(0, Math.min(0.2, rt - (audioCtx.outputLatency || 0))) + 0.021, H = A.h.map(x => [x[0] - il - d.t, md(x[1])]);
    if (!H.some(x => x[0] > -1.5 && x[0] < 0.6)) { hitMsg(TT('Nichts gehört – zählt nicht.')); return; }
    const w = H.filter(x => x[0] >= -0.25 && x[0] <= 0.4); let f = null; for (let i = 0; i + 1 < w.length; i++) if (w[i][1] === d.pc && w[i + 1][1] === d.pc) { f = w[i][0]; break; }
    const e = (D.w[d.ch] = D.w[d.ch] || [0, 0]); A.n++; e[1]++; if (f != null) { A.ok++; e[0]++; } if (e[1] > 20) { e[0] = e[0] / 2; e[1] /= 2; }
    save(); A.last = { hit: f != null, dt: f };
    hitMsg((f == null ? '✗ ' + d.nm + ' ' + TT('nicht getroffen') : '✓ ' + d.nm + ' ' + TT(f < -0.1 ? 'getroffen, etwas früh' : f > 0.12 ? 'getroffen, etwas spät' : 'getroffen, genau')) + ' · ' + A.ok + '/' + A.n);
  }
  function hitMsg(t) { const e = $('jtHit'); if (e) { e.hidden = !A.on; if (e._t !== t) { e._t = t; e.textContent = t; e.className = 'jt-hit' + (t[0] === '✓' ? ' ok' : t[0] === '✗' ? ' no' : ''); } } }
  async function mic(v) {
    if (v === A.on || A.busy) return; const b = $('jtMic');
    if (v) { A.busy = true; b.disabled = true; let ok = false; try { ok = await Looper.openInput(); } catch (e) {} A.busy = false; b.disabled = false; if (!ok) { msg(TT('Kein Zugriff auf den Eingang – erlaube das Mikrofon und tippe nochmal.')); return; }
      if (AppNav.current() !== 'jamtraining') { Looper.releaseInput(); return; } A.on = true; A.ok = A.n = 0; A.h = []; A.due = null; hitMsg(TT('Am besten mit Kopfhörer oder Interface – sonst hört die App die Musik mit.')); }
    else { A.on = false; A.due = null; Looper.releaseInput(); hitMsg(''); }
    paintMic();
  }
  function paintMic() { const b = $('jtMic'); if (!b) return; b.hidden = S.m === 'griffe'; b.classList.toggle('active', A.on); b.setAttribute('aria-pressed', String(A.on)); b.textContent = '🎤 ' + TT(A.on ? 'Mithören: an' : 'Mithören'); }

  /* ---------- Dein Training heute: fünf Übungen à 2 Minuten, Schweres kommt früher wieder ---------- */
  const CUR = ['ziel|pent|0', 'ziel|fit|1', 'griffe|fit|1', 'ziel|arp|1', 'lagen|pent|0', 'licks|pent|0', 'ohr|pent|0', 'ziel|blues|0', 'lagen|fit|1', 'licks|fit|1', 'ziel|bold|1', 'ohr|fit|1', 'licks|blues|0', 'lagen|arp|1'];
  const GAP = [1, 1, 2, 3, 5, 8, 13, 21, 30], dayNo = () => { const d = new Date(); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5); };
  const nameOf = id => { const [m, v, f] = id.split('|'); return TT(MOD.find(x => x[0] === m)[1]) + (m === 'griffe' ? '' : ' · ' + TT(VOR.find(x => x[0] === v)[1]) + (f === '0' ? ' (' + TT('bleibt gleich') + ')' : '')); };
  let Y = null; const mmss = v => Math.floor(v / 60) + ':' + String(v % 60).padStart(2, '0');
  function dayPlan(day) {
    const known = CUR.filter(i => D.h[i]), due = known.filter(i => D.h[i].due <= day).sort((a, b) => D.h[a].due - D.h[b].due || D.h[a].lv - D.h[b].lv), nw = CUR.filter(i => !D.h[i]), later = known.filter(i => D.h[i].due > day).sort((a, b) => D.h[a].lv - D.h[b].lv || D.h[a].due - D.h[b].due);
    let l = due.slice(0, nw.length ? 4 : 5); l = l.concat(nw.slice(0, 5 - l.length)); l = l.concat(due.slice(4), later).filter((x, i, a) => a.indexOf(x) === i).slice(0, 5);
    const o = []; while (l.length) { const pm = o.length ? o[o.length - 1].split('|')[0] : '', n = x => l.filter(y => y.split('|')[0] === x.split('|')[0]).length, c = l.filter(x => x.split('|')[0] !== pm).sort((a, b) => n(b) - n(a)), k = c.length ? l.indexOf(c[0]) : 0; o.push(l.splice(k, 1)[0]); } return o;   // gleiche Übungen nicht hintereinander
  }
  function dayStart() { if (!M && !ci()) return; Y = { l: dayPlan(dayNo()), i: 0, ok: 0, re: {}, keep: Object.assign({}, S) }; dayItem(); toTop(); }
  function near(p) { return temps().slice().sort((a, b) => Math.abs(a - p) - Math.abs(b - p))[0]; }
  function dayItem() {
    const id = Y.l[Y.i], [m, v, f] = id.split('|'), c = D.c[id] || { st: m === 'ohr' ? 1 : 2, p: 85 };
    S.m = m; S.v = v; S.f = +f; S.st = c.st; if (m === 'licks') S.lk = (dayNo() + Y.i) % LICK.length; Y.left = 120; Y.t = 0; Y.up = false;
    if (only != null) setOnly(null); refresh(true); const p = near(c.p); if (p !== pct) tempo(p);
    // schwächster Wechsel (nur wenn „Mithören“ schon Daten hat): den zuerst, in Schleife
    let t = ''; if (S.q === 'jam' && M && M.sec.length > 2 && m !== 'griffe') { const w = M.sec.map((s, i) => { const e = D.w[s.name + '>' + M.sec[(i + 1) % M.sec.length].name]; return e && e[1] >= 4 ? [i, e[0] / e[1]] : null; }).filter(x => x && x[1] < 0.6).sort((a, b) => a[1] - b[1])[0]; if (w) { setOnly(w[0]); prev = w[0]; t = TT('Dein schwächster Wechsel läuft in Schleife') + ': ' + M.sec[w[0]].sc.chord + ' → ' + M.sec[(w[0] + 1) % M.sec.length].sc.chord; } }
    refresh(true); msg(t); paintDay();
  }
  function dayTick() { if (!Y || !Y.l) return; const t = performance.now(); if (Y.t && t - Y.t < 1000) Y.left -= (t - Y.t) / 1000; Y.t = t; const sec = Math.max(0, Math.ceil(Y.left)); if (sec !== Y.sh) { Y.sh = sec; txt('jtDayT', mmss(sec)); if (!sec && !Y.up) { Y.up = true; msg(TT('Zeit um: „Geschafft“ oder „Zu schwer“?')); $('jtDay').classList.add('up'); } } }
  function dayMark(good) {
    const id = Y.l[Y.i], h = D.h[id] || { lv: 0, due: 0 }, c = D.c[id] || { st: S.st, p: pct }, T0 = [70, 85, 100];
    if (good) {
      const k = dk(), e = (D.d[k] = D.d[k] || {}); if (!e[S.st] || pct >= e[S.st][0]) e[S.st] = [pct, Math.round(Date.now() / 1000)];
      if (!Y.re[id]) h.lv = Math.min(GAP.length - 1, h.lv + 1); h.due = dayNo() + (Y.re[id] ? 1 : GAP[h.lv]); Y.ok++;
      if (c.p < 100) c.p = T0[T0.indexOf(near2(c.p)) + 1]; else if (c.st < 4) { c.st++; c.p = 85; }
    } else {
      h.lv = Math.max(0, h.lv - 1); h.due = dayNo() + 1; if (c.p > 70) c.p = T0[T0.indexOf(near2(c.p)) - 1]; else if (c.st > 1) { c.st--; c.p = 85; }
      if (!Y.re[id]) { Y.re[id] = 1; Y.l.push(id); }   // heute noch einmal, leichter
    }
    D.h[id] = h; D.c[id] = c; save(); Y.i++; if (Y.i < Y.l.length) dayItem(); else dayEnd(true);
  }
  const near2 = p => (p <= 77 ? 70 : p < 95 ? 85 : 100);
  function dayEnd(fin) {
    const y = Y; Y = null; if (only != null) setOnly(null); tempoBack(); if (S.q === 'loop') { if (Looper.practice() !== 1) tempo(100); } ['m', 'v', 'f', 'st', 'lk'].forEach(k => { S[k] = y.keep[k]; }); save();
    if (fin) { if (S.q === 'jam' && Jam.debug()) Jam.stop(); if (window.Lernen && Lernen.mark) Lernen.mark(); }
    refresh(true); paintDay(); if (!fin) { msg(''); return; }
    const mo = CUR.filter(i => D.h[i] && D.h[i].due <= dayNo() + 1).length;
    msg(TT('Fertig für heute!') + ' ' + y.ok + ' × ' + TT('Geschafft') + ', ' + (y.l.length - y.ok) + ' × ' + TT('Zu schwer') + '. ' + TT('Morgen zur Wiederholung') + ': ' + mo + '.'); tone(84); setTimeout(() => tone(88), 180);
  }
  function paintDay() {
    const e = $('jtDay'); if (!e) return; e.className = 'jt-day' + (Y ? ' run' + (Y.up ? ' up' : '') : '');
    e.innerHTML = Y ? '<span class="jt-dn"><small>' + TT('Dein Training heute') + ' · ' + (Y.i + 1) + '/' + Y.l.length + (Y.re[Y.l[Y.i]] ? ' · ' + TT('nochmal, leichter') : '') + '</small><b>' + nameOf(Y.l[Y.i]) + '</b></span><b class="jt-dt" id="jtDayT">' + mmss(Math.max(0, Math.ceil(Y.left))) + '</b><button type="button" class="toggle-btn" id="jtDayX" aria-label="' + TT('Training heute beenden') + '">✕</button>'
      : '<span class="jt-dn"><b>' + TT('Dein Training heute') + '</b><small>' + TT('5 Übungen à 2 Minuten – Schweres kommt früher wieder') + '</small></span><button type="button" class="toggle-btn active" id="jtDayGo"' + (M ? '' : ' disabled') + '>' + TT('▶ Los') + '</button>';
    $('jtRoot').classList.toggle('day', !!Y); if (Y) Y.sh = -1;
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
  const row = (l, h) => '<div class="jt-f" data-r="' + l + '"><span class="jt-l">' + TT(l) + '</span>' + h + '</div>';
  const dk = () => (S.m === 'ziel' ? '' : S.m + ':') + (S.m === 'griffe' ? 'g' : dv());
  const dv = () => S.v + (S.f || S.v === 'arp' ? '' : '.t');
  const temps = () => (S.q === 'loop' ? [50, 75, 90, 100] : [70, 85, 100]);
  function build() {
    $('jtRoot').innerHTML = '<div class="card jt-mc"><div class="jt-day" id="jtDay"></div><div id="jtMode"></div></div><div class="card jt-main"><div class="jt-top"><div class="jt-sc"><span class="jt-l">' + TT('Spiel jetzt') + '</span><b id="jtNow">–</b><span id="jtNowC"></span></div>'
      + '<div class="jt-big" id="jtBig"><b id="jtN">–</b><span><span id="jtNl"></span><b id="jtGoalT"></b></span></div>'
      + '<div class="jt-nx"><span class="jt-l">' + TT('Danach') + '</span><b id="jtNext">–</b><span id="jtNextS"></span></div></div>'
      + '<div id="jtBoard"></div><div class="jt-rh" id="jtRh" hidden></div><p class="jt-tip" id="jtTip" aria-live="off"></p><p class="jt-note" id="jtNote"></p>'
      + '<div class="jt-act"><button type="button" class="toggle-btn jt-go" id="jtGo" aria-pressed="false">▶ ' + TT('Start') + '</button><div id="jtTempo"></div>'
      + '<button type="button" class="toggle-btn jt-ok" id="jtOk">' + TT('Geschafft') + '</button><button type="button" class="toggle-btn" id="jtSlow">' + TT('Zu schwer') + '</button><button type="button" class="toggle-btn" id="jtHear" hidden></button><button type="button" class="toggle-btn" id="jtMic" aria-pressed="false"></button></div><p class="jt-hit" id="jtHit" hidden></p><p class="jt-msg" id="jtMsg" role="status"></p><div id="jtStu"></div></div>'
      + '<div class="card"><div class="card-head"><h2>' + TT('Feste Vorgabe') + '</h2></div><div id="jtSet"></div></div>'
      + '<div class="card"><div class="card-head"><h2>' + TT('Akkordfolge') + '</h2><span class="jt-src" id="jtSrc"></span></div><p class="pattern-desc" id="jtSeqT"></p><div id="jtSeq"></div></div>'
      + '<div class="card"><div class="card-head"><h2>' + TT('Fortschritt') + '</h2></div><div id="jtProg"></div></div>';
    built = true;
    $('jtRoot').addEventListener('click', click);
  }
  function paintAll() {
    if (!built) return;
    $('jtStu').innerHTML = seg('jtStuS', stages().map((x, i) => [i + 1, '<small>' + (i + 1) + '</small> ' + TT(x[0])]), S.st, 'st') + '<p class="jt-stt">' + TT(stages()[S.st - 1][1]) + '</p>';
    $('jtMode').innerHTML = seg('jtModS', MOD.map(x => [x[0], TT(x[1])]), S.m, 'm'); $('jtRoot').dataset.m = S.m;
    const hb = $('jtHear'); hb.hidden = !['licks', 'ohr'].includes(S.m); hb.textContent = '🔊 ' + TT(S.m === 'ohr' ? 'Ton anhören' : 'Lick anhören'); paintMic(); paintDay();
    $('jtTempo').innerHTML = seg('jtTempoS', temps().map(p => [p, p + ' %']), pct, 'p');
    $('jtSet').innerHTML = seg('jtVor', VOR.map(x => [x[0], TT(x[1])]), S.v, 'v')
      + '<div class="jt-grid">' + row('Tonleiter', seg('jtFol', [[1, TT('Wechselt mit dem Akkord')], [0, TT('Bleibt gleich'), S.v === 'arp']], S.v === 'arp' ? 1 : S.f, 'f'))
      + row('Zielton', seg('jtZ', [['t', TT('Terz')], ['r', TT('Grundton')], ['n', TT('Nächster Akkordton')]], S.z, 'z'))
      + row('Notenwert', seg('jtNv', [[1, TT('Viertel')], [2, TT('Achtel')], [3, TT('Triolen')]], S.nv, 'nv'))
      + row('Rhythmus', seg('jtRhS', RHY.map(x => [x[0], TT(x[1])]), S.rh, 'rh')) + row('Lick', seg('jtLk', LICK.map((x, i) => [i, TT(x[0])]), S.lk, 'lk'))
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
    const pre = S.m === 'ziel' ? '' : S.m + ':', V = S.m === 'griffe' ? [['griffe:g', 'Griffwechsel']] : VOR.flatMap(([v, n]) => (v === 'arp' ? [[v, n]] : [[v, n], [v + '.t', n + ' · ' + TT('bleibt gleich')]])).map(([k, n]) => [pre + k, n]).filter(([k]) => k === dk() || D.d[k] || !k.endsWith('.t'));
    $('jtProg').innerHTML = '<table class="jt-tab"><thead><tr><th></th>' + stages().map((x, i) => '<th>' + (i + 1) + '<span> ' + TT(x[0]) + '</span></th>').join('') + '</tr></thead><tbody>'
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
  function toTop() { const r = document.querySelector('#jtRoot ' + (Y ? '.jt-mc' : '.jt-main')).getBoundingClientRect(), b = $('jtBoard').getBoundingClientRect(), h = document.querySelector('.control-bar'), y = h ? h.getBoundingClientRect().bottom : 0; if (r.top < y - 4 || Math.max(b.bottom, $('jtGo').getBoundingClientRect().bottom) > innerHeight) window.scrollBy(0, r.top - y - 4); }
  function go() {
    msg('');
    if (S.q === 'loop') { if (!loopCi()) return; const r = Looper.running(); Looper.all(); if (!r) toTop(); return; }
    if (Jam.debug()) { Jam.stop(); return; }
    if (Looper.running && Looper.running()) Looper.stopAll();
    if (Looper.busy && Looper.busy()) { msg(TT('Im Looper läuft noch eine Aufnahme – erst dort stoppen.')); return; }
    Jam.start(); toTop();
  }
  function done() {
    if (Y) { dayMark(true); return; }
    const k = dk(), e = (D.d[k] = D.d[k] || {}), old = e[S.st], T0 = temps(), i = T0.indexOf(pct);
    if (!old || pct >= old[0]) e[S.st] = [pct, Math.round(Date.now() / 1000)];
    if (pct < 100 && i >= 0) { tempo(T0[i + 1]); msg(TT('Stark – weiter mit') + ' ' + T0[i + 1] + ' %.'); }
    else if (S.st < 4) { S.st++; msg(TT('Stufe geschafft – weiter mit') + ' ' + S.st + ' · ' + TT(stages()[S.st - 1][0]) + '.'); }
    else msg(TT('Alle Stufen geschafft. Nimm eine neue Vorgabe oder eine andere Lage.'));
    save(); refresh(true);
  }
  function slow() {
    if (Y) { dayMark(false); return; }
    const T0 = temps(), i = T0.indexOf(pct);
    if (i > 0) { tempo(T0[i - 1]); msg(TT('Langsamer') + ': ' + T0[i - 1] + ' %.'); }
    else if (S.nv > 1) { S.nv = 1; msg(TT('Weniger Töne: jetzt Viertel.')); }
    else if (S.st > 1) { S.st--; msg(TT('Eine Stufe zurück') + ': ' + TT(stages()[S.st - 1][0]) + '.'); }
    save(); refresh(true);
  }
  function setQ(q) { if (q === S.q) return; if (S.q === 'jam') { tempoBack(); setOnly(null); if (Jam.debug()) Jam.stop(); } S.q = q; prev = 0; pct = q === 'loop' ? Math.round(Looper.practice() * 100) : 100; }
  function setOnly(i) { only = i; const s = M && M.sec; Jam.only(i == null || !s || !s[i] ? null : s[i].ix.concat(s[(i + 1) % s.length].ix)); }
  function click(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset;
    if (b.id === 'jtGo') { go(); return; } if (b.id === 'jtOk') { done(); return; } if (b.id === 'jtSlow') { slow(); return; } if (b.id === 'jtMic') { mic(!A.on); return; } if (b.id === 'jtHear') { playWay(); return; } if (b.id === 'jtDayGo') { dayStart(); return; } if (b.id === 'jtDayX') { dayEnd(false); return; }
    msg('');
    if (d.m) { S.m = d.m; if (Y) { Y.keep.m = d.m; dayEnd(false); S.m = d.m; } if (S.m === 'griffe') mic(false); } else if (d.rh) S.rh = d.rh; else if (d.lk != null) S.lk = +d.lk; else if (d.st) S.st = +d.st; else if (d.v) S.v = d.v; else if (d.f != null) S.f = +d.f; else if (d.z) S.z = d.z; else if (d.nv) S.nv = +d.nv; else if (d.k) S.k = +d.k;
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
    if (w && w.q === 'loop' && loopCi() && S.q !== 'loop') setQ('loop');
    if (w && w.v) { S.m = w.m || 'ziel'; S.v = w.v; S.f = w.f; save(); }
    refresh(true); kick(); if (w && w.today && !Y) dayStart();
  }
  function close() { if (!built) return; if (raf) cancelAnimationFrame(raf); raf = 0; lkT.forEach(clearTimeout); mic(false); if (Y) dayEnd(false); if (only != null) setOnly(null); tempoBack(); msg(''); sigM = ''; }
  document.addEventListener('tabchange', e => { if (e.detail !== 'jamtraining') close(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && built && AppNav.current() === 'jamtraining') kick(); });
  window.addEventListener('resize', () => { if (built && AppNav.current() === 'jamtraining') shown = {}; });
  return { open, pedal: a => { if (!built) return; if (a === 'go') go(); else if (a === 'done') done(); else if (a === 'slow') slow(); },
    _t: { state: () => S, model: () => M, shown: () => Object.assign({}, shown), way, places, scaleFor, pct: () => pct, only: () => only, data: () => D, hear: A, judge, day: () => Y, dayPlan, dayNo, CUR } };
})();
