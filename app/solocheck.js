/* ---------- v174: Solo-Check (Jammen › Solo-Check) ----------
   Wird erst beim ersten Öffnen geladen (lernen.js). Musik auf einer Spur, Solo auf einer anderen → jeden Ton einzeln bewerten (passt / Zeit / reibt),
   Vorschlag zeigen und hörbar machen. Ersetzt die alte „Solo-Auswertung“ im Training.
   Liest die Spuren nur (Looper.soloData/chordInfo), eigene Wiedergabe über masterOut. Schreibt keine Übezeit.
   Speicher localStorage „3nps-solocheck“ { v: 1, s: Auswahl, d: [[ts_s, Töne, passt %, Zeit %, Zieltöne %]] } (höchstens 60). */
window.SoloCheck = (() => {
  const KEY = '3nps-solocheck', $ = id => document.getElementById(id), md = x => ((x % 12) + 12) % 12, TT = s => (typeof T === 'function' ? T(s) : s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const OPEN = [40, 45, 50, 55, 59, 64], TOL = { lock: 65, norm: 45, hart: 28 };
  let D = load(), S = D.s, built = false, R = null, sel = -1, busy = false, P = null;
  function load() { let o = null; try { o = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {} o = o && typeof o === 'object' ? o : {}; o.v = 1; o.d = Array.isArray(o.d) ? o.d : []; o.s = Object.assign({ key: 'auto', sub: 0, tol: 'norm', syn: 0 }, o.s || {}); if (!TOL[o.s.tol]) o.s.tol = 'norm'; return o; }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch (e) {} };
  const med = a => { if (!a.length) return 0; const s = a.slice().sort((p, q) => p - q), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };

  /* ---------- Töne erkennen ----------
     v175: Tonhöhe alle 10 ms mit mehreren Kandidaten (YIN) und dem wahrscheinlichsten durchgehenden Verlauf (Viterbi) – hält auch bei verzerrtem, singendem Ton.
     Stetiges Gleiten = Bending (gleicher Ton), harter Sprung = neuer Ton (auch ohne Anschlag mit messbarer Zeit), Anschläge aus dem Energieanstieg (1 ms). */
  const KN = 6;
  function cands(x, at, win, sr, w, d, P, C, f, gate) {
    const half = sr > 30000, r2 = half ? sr / 2 : sr, n = half ? win >> 1 : win; let mean = 0, e = 0;
    for (let i = 0; i < n; i++) { w[i] = half ? (x[at + 2 * i] + x[at + 2 * i + 1]) * 0.5 : x[at + i]; mean += w[i]; } mean /= n; for (let i = 0; i < n; i++) { w[i] -= mean; e += w[i] * w[i]; }
    const rms = Math.sqrt(e / n); if (rms < gate) return rms;
    const lo = Math.max(2, Math.floor(r2 / 1500)), hi = Math.min(n >> 1, Math.ceil(r2 / 75)), W = n - hi; let run = 0; d[0] = 1;
    for (let t = 1; t <= hi; t++) { let q = 0; for (let j = 0; j < W; j++) { const z = w[j] - w[j + t]; q += z * z; } run += q; d[t] = run > 0 ? q * t / run : 1; }
    let k = 0; for (let t = lo; t < hi; t++) { const v = d[t]; if (v > 0.55 || v > d[t - 1] || v >= d[t + 1]) continue; const den = d[t - 1] + d[t + 1] - 2 * v, tt = den > 1e-12 ? t + 0.5 * (d[t - 1] - d[t + 1]) / den : t, c = v + 0.05 * Math.log2(t / lo), o = f * KN;
      if (k < KN) { P[o + k] = 69 + 12 * Math.log2(r2 / tt / 440); C[o + k] = c; k++; } else { let m = 0; for (let i = 1; i < KN; i++) if (C[o + i] > C[o + m]) m = i; if (c < C[o + m]) { P[o + m] = 69 + 12 * Math.log2(r2 / tt / 440); C[o + m] = c; } } }
    return rms;
  }
  function verlauf(P, C, F, K) {
    const S1 = KN + 1, bk = new Uint8Array(F * S1), pf = new Float32Array(F).fill(-1); let a = new Float64Array(S1), b = new Float64Array(S1); const UN = 0.52;
    for (let f = 0; f < F; f++) { for (let j = 0; j < S1; j++) {
      const c = j < KN ? C[f * KN + j] : UN; if (c > 8) { b[j] = 1e9; continue; } let m = 1e18, mi = KN;
      for (let i = 0; i < S1; i++) { if (a[i] >= 1e9) continue; let t; if (i === KN && j === KN) t = 0; else if (i === KN || j === KN) t = 0.14; else { const z = Math.abs(P[f * KN + j] - P[(f - 1) * KN + i]); t = z < 1 ? 0.12 * z : 0.22 + 0.012 * z + ([12, 19, 24].some(o => Math.abs(z - o) < 0.4) ? 0.25 : 0); } if (a[i] + t < m) { m = a[i] + t; mi = i; } }
      b[j] = m + c; bk[f * S1 + j] = mi; }
      let mn = 1e18; for (const v of b) if (v < mn) mn = v; for (let j = 0; j < S1; j++) if (b[j] < 1e9) b[j] -= mn; const t = a; a = b; b = t; if (!f) for (let j = 0; j < S1; j++) bk[j] = KN; }
    let j = 0; for (let i = 1; i < S1; i++) if (a[i] < a[j]) j = i;
    for (let f = F - 1; f >= 0; f--) { if (j < KN) { pf[f] = P[f * KN + j]; K[f] = C[f * KN + j]; } j = bk[f * S1 + j]; } return pf;
  }
  async function detect(x, sr, tick) {
    const hop = Math.round(sr * 0.01), win = sr > 30000 ? 2048 : 1024, F = Math.max(0, Math.floor((x.length - win) / hop) + 1), rm = new Float32Array(F), P = new Float32Array(F * KN), C = new Float32Array(F * KN).fill(9), w = new Float32Array(1024), dd = new Float32Array(1024);
    let peak = 0; for (let i = 0; i < x.length; i += 7) { const v = Math.abs(x[i]); if (v > peak) peak = v; }
    const gate = Math.max(0.0025, peak * 0.018);
    for (let f0 = 0; f0 < F; f0 += 80) {
      for (let f = f0; f < Math.min(F, f0 + 80); f++) rm[f] = cands(x, f * hop, win, sr, w, dd, P, C, f, gate);
      if (tick) tick(Math.min(1, (f0 + 80) / F)); await new Promise(r => setTimeout(r, 0));
    }
    const K = new Float32Array(F).fill(1), pf = verlauf(P, C, F, K); for (let f = 0; f < F; f++) if (pf[f] >= 0 && (pf[f] < 38.4 || pf[f] > 92)) pf[f] = -1;
    // Energie je ms, Anschläge = Anstieg über 12 ms, örtliches Maximum, mindestens 60 ms Abstand
    const spm = sr / 1000, ne = Math.max(0, Math.floor(x.length / spm) - 1), le = new Float32Array(ne), sm = new Float32Array(ne);
    for (let i = 0; i < ne; i++) { const a = Math.round(i * spm), b = Math.round((i + 1) * spm); let s = 0; for (let j = a; j < b; j++) s += x[j] * x[j]; le[i] = s / (b - a); }
    let ac = 0; for (let i = 0; i < ne; i++) { ac += le[i]; if (i >= 12) ac -= le[i - 12]; sm[i] = 10 * Math.log10(Math.max(ac, 0) / 12 + gate * gate * 0.05); }   // 12 ms geglättet: die Schwingung tiefer Töne zählt nicht als Anschlag
    const on = [], cand = []; for (let i = 14; i < ne - 1; i++) { const d = sm[i] - sm[i - 12]; if (d > 4.5 && d >= sm[i - 1] - sm[i - 13] && d > sm[i + 1] - sm[i - 11] && Math.sqrt(le[i] + 1e-12) > gate * 0.3) cand.push([i, d]); }
    cand.forEach(c => { const l = on[on.length - 1]; if (l && c[0] - l[0] < 60) { if (c[1] > l[1]) on[on.length - 1] = c; } else on.push(c); });
    // genauer Anfang: erster ms-Schritt, der 12 dB über dem Stand davor liegt bzw. steilste Stelle
    const ons = on.map(([i, d]) => { let b = i - 12, q = -1; for (let k = Math.max(3, i - 22); k <= i; k++) { const v = 10 * Math.log10((le[k] + 1e-12) / (le[k - 3] + 1e-12)); if (v > q && le[k] > le[i] * 0.02) { q = v; b = k; } } return { t: Math.max(0, b - 1) / 1000, d }; });
    const tf = f => (f * hop + win * 0.5) / sr, N = [];
    // Bereiche mit Ton (Lücken bis 40 ms), dann an Anschlägen teilen
    let f = 0;
    while (f < F) {
      if (pf[f] < 0) { f++; continue; }
      let e = f, g = 0; for (let k = f + 1; k < F; k++) { if (pf[k] >= 0) { e = k; g = 0; } else if (++g > 4) break; }
      const t0 = tf(f) - 0.06, cuts = ons.filter(o => o.t > t0 && o.t < tf(e) - 0.02); let st = f, cur = null;
      cuts.forEach(o => { const c = Math.round((o.t * sr) / hop); if (c - st >= 4) { split(st, c - 1, cur); st = c; } cur = o; });
      split(st, e, cur); f = e + 1;
    }
    function split(a, b, o) {
      if (o && Math.abs(tf(a) - o.t) >= 0.12) o = null;
      const idx = []; for (let k = a; k <= b; k++) if (pf[k] >= 0) idx.push(k); if (idx.length < 4) return;
      const v = idx.map((k, i) => med(idx.slice(Math.max(0, i - 2), i + 3).map(q => pf[q]))), n = v.length;
      let s = o && n > 8 ? 2 : 0, ref = med(v.slice(s, s + 5)), i = s, plate = [[ref, 0]], jump = null;   // jump: Zeit eines harten Sprungs = Anfang ohne eigenen Anschlag
      const flush = to => { if (to - s < 3) return; const seg = v.slice(s, to + 1), pl = plate.slice().sort((p, q) => q[1] - p[1])[0][0], last = plate[plate.length - 1], bend = plate.length > 1;
        const p = bend ? (last[1] >= 5 && last[0] > plate[plate.length - 2][0] ? last[0] : pl) : med(seg), k0 = idx[s], k1 = idx[to]; let e = 0; for (let k = k0; k <= k1; k++) e = Math.max(e, rm[k]);
        N.push({ on: o ? o.t : jump != null ? jump : k0 * hop / sr + win * 0.25 / sr, end: tf(k1), p, m: Math.round(p), cents: Math.round((p - Math.round(p)) * 100), attack: !!o, timed: !!o || jump != null, bend: bend ? [plate[0][0], p] : null, v: e, cur: idx.slice(s, to + 1).map((k, z) => [tf(k), v[s + z]]) }); };
      while (++i < n) {
        const d = v[i] - ref;
        if (Math.abs(d) <= 0.65) { const l = plate[plate.length - 1]; l[1]++; l[0] += (v[i] - l[0]) * 0.12; ref = l[0]; continue; }
        if (i + 3 >= n) break;
        // neuer Stand: erste Stelle, ab der die Tonhöhe 50 ms steht (kein langsames Weitergleiten)
        const flat = k => { const w = v.slice(k, k + 5); return Math.max(...w) - Math.min(...w) <= 0.22; };
        let j = i; while (j + 4 < n && !flat(j)) j++;
        let q = i; while (q > s && Math.abs(v[q] - ref) > 0.25) q--;
        const nr = med(v.slice(j, j + 5)), step = Math.abs(nr - ref); let mx = 0, mk = i; for (let k = q + 1; k <= j; k++) { const z = Math.abs(v[k] - v[k - 1]) / Math.max(1, idx[k] - idx[k - 1]); if (z > mx) { mx = z; mk = k; } }
        if (step < 0.5) { i = j; ref = nr; plate[plate.length - 1][1]++; continue; }
        const glide = j - q >= 4 && mx < Math.max(0.45, step * 0.4) && step <= 4.4, l = plate[plate.length - 1];
        let z = j; while (z < n && Math.abs(v[z] - nr) <= 0.65) z++;
        if (glide && !(l[1] >= (nr > ref ? 20 : 12) && z - j >= (nr > ref ? 14 : 10))) { plate.push([nr, 1]); ref = nr; i = j; continue; }   // Bending; steht der Ton davor und danach lange, sind es zwei Töne
        if (glide) { flush(q); s = Math.min(j, q + 1 + ((j - q) >> 1)); jump = null; } else { flush(Math.max(s, mk - 1)); s = mk; const tj = tf(idx[mk]) - hop / sr * 0.5, h = ons.find(c => Math.abs(c.t - tj) < 0.035); jump = h ? h.t : tj; }
        if (z - j < 3 && j + 4 >= n) j = Math.max(s, j); i = Math.max(s, j); ref = nr; plate = [[nr, 0]]; o = null;
      }
      flush(n - 1);
    }
    N.sort((a, b) => a.on - b.on);
    // Ausreißer: sehr kurze Oktav-/Obertonsprünge ohne Anschlag gehören zum Nachbarton
    const out = []; N.forEach(n => { const l = out[out.length - 1], len = n.end - n.on; if (l && !n.attack && n.on - l.end < 0.08 && (len < 0.09 && [12, 19, 24].includes(Math.abs(n.m - l.m)) || n.m === l.m && !n.bend)) { l.end = Math.max(l.end, n.end); return; } if (len >= 0.035) out.push(n); });
    out.forEach((n, i) => { const nx = out[i + 1]; if (nx && n.end > nx.on) n.end = nx.on; n.dur = n.end - n.on; });
    out.forEach((n, i) => { const l = out[i - 1]; if (!n.attack && n.timed && (n.dur < 0.1 || l && n.on - l.on < 0.1)) n.timed = false; });   // Vorschläge, Triller: Zeit nicht bewerten
    // unsichere Stellen: laut genug, aber keine klare Tonhöhe (Doppelgriffe, Akkorde, starke Verzerrung)
    const bad = []; let b0 = -1; for (let k = 0; k <= F; k++) { const u = k < F && pf[k] < 0 && rm[k] > peak * 0.12; if (u && b0 < 0) b0 = k; if (!u && b0 >= 0) { if (k - b0 >= 12) bad.push([tf(b0), tf(k)]); b0 = -1; } }
    let loud = 0, pure = 0; for (let k = 0; k < F; k++) if (rm[k] > peak * 0.12) { loud++; if (K[k] < 0.3) pure++; }
    return { notes: out.filter(n => n.dur >= 0.03), bad, pure: loud ? pure / loud : 1 };   // pure: Anteil der Zeit mit einem klaren Einzelton (Musik oder Mix auf der Spur: wenig)
  }

  /* ---------- Bewerten ---------- */
  const NAME = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  // v176: fest auf Toms Wunsch – bewertet wird nur Spur 2 (Solo), gemessen an Spur 1 (Musik: Akkorde, Tonart, Schläge)
  function tracksFor() {
    const c = Looper.chordInfo(0), md = Looper.soloData(0); return { mus: 0, solo: 1, ci: md && c && c.track === 0 && c.segs ? c : null, sd: Looper.soloData(1), md };
  }
  // Notenwert von selbst: kleinster mittlerer Fehler, feinere Raster nur bei deutlichem Gewinn
  function gridOf(B, L, n, sr, sub) { const g = [], b = B.slice().sort((p, q) => p - q); for (let r = -1; r <= Math.ceil(n / L); r++) for (let i = 0; i < b.length; i++) { const nx = i + 1 < b.length ? b[i + 1] : b[0] + L; for (let k = 0; k < sub; k++) g.push((r * L + b[i] + (nx - b[i]) * k / sub) / sr); } return g.sort((p, q) => p - q); }
  const nearest = (g, t) => { let a = 0, b = g.length - 1; while (b - a > 1) { const c = (a + b) >> 1; if (g[c] <= t) a = c; else b = c; } return Math.abs(g[a] - t) <= Math.abs(g[b] - t) ? g[a] : g[b]; };
  function judge(det, X) {
    const sr = X.sd.sr, n = X.sd.L, dur = n / sr, CI = X.ci, key = S.key === 'auto' ? (CI.key || SoloFinder.keyOf(CI)) : { pc: +S.key.split('|')[0], major: S.key.split('|')[1] === '1' };
    const kp = SoloFinder.keyPcs(key), blue = md(key.pc + (key.major ? 3 : 6)), segs = [];
    for (let r = 0; r < Math.ceil(n / CI.L - 1e-6); r++) CI.segs.forEach(s => { const c = SoloFinder.parseChord(s.name); const a = (r * CI.L + s.a) / sr, e = Math.min(dur, (r * CI.L + s.e) / sr); if (a >= dur - 0.02) return; const l = segs[segs.length - 1], q = c ? SoloFinder.quick(s.name, key) : null; if (l && l.name === s.name) { l.e = e; return; } segs.push({ name: s.name, a, e, c, pcs: c ? c.iv.map(v => md(c.r + v)) : [], ch: q ? q.chord : s.name, nn: q ? q.nn : (p => NAME[md(p)]) }); });
    const segAt = t => segs.find(s => t >= s.a && t < s.e) || segs[segs.length - 1], nn = SoloFinder.quick(NAME[key.pc] + (key.major ? '' : 'm'), key).nn;
    const beats = X.md.beats.map(b => Math.round(b)).filter(b => b < X.md.L - sr * 0.05), bt = beats.length > 1 ? med(beats.slice(1).map((b, i) => (b - beats[i]) / sr)) : 0.5;
    const N = det.notes.map((q, i) => Object.assign({ i }, q)), at = N.filter(q => q.timed);
    let sub = S.sub, G;
    if (!sub) { const cost = [2, 3, 4].map(k => { const g = gridOf(beats, X.md.L, n, sr, k), d = at.map(q => q.on - nearest(g, q.on)), m = med(d); return [k, (med(d.map(v => Math.abs(v - m))) + 0.006) * [1, 1.35, 1.7][k - 2]]; }).sort((a, b) => a[1] - b[1]); sub = at.length >= 4 ? cost[0][0] : 2; }
    G = gridOf(beats, X.md.L, n, sr, sub);
    let fs = sub; if (!S.sub) { if (sub < 4) fs = sub * 2; while (bt / (fs * 2) >= 0.11) fs *= 2; }   // einzelne schnellere Töne sind kein Fehler; bei halb erkanntem Tempo (60 statt 120) noch feiner
    const F = fs > sub ? gridOf(beats, X.md.L, n, sr, fs) : null;
    const dv = at.map(q => q.on - nearest(G, q.on)), off0 = med(dv), off = at.length >= 5 ? Math.max(-0.05, Math.min(0.05, off0)) : 0, tol = Math.min(TOL[S.tol] / 1000, bt / sub * 0.42);
    N.forEach((q, i) => {
      const nx = N[i + 1], pv = N[i - 1], mid = q.on + Math.min(q.dur * 0.5, 0.35); q.nx = nx;
      let s = segAt(q.on + 0.03); const s2 = segAt(mid); if (s2 !== s && s2 && s2.a - q.on < 0.2) { s = s2; q.antic = true; }   // knapp vor dem Wechsel gespielt, klingt aber im neuen Akkord
      q.s = s; const p = md(q.m), c = s && s.c; q.pc = p; q.cat = !c ? (kp.includes(p) ? 'sc' : 'out') : p === c.r ? 'root' : s.pcs.includes(p) ? 'ct' : kp.includes(p) ? 'sc' : 'out';
      q.end2 = !nx || nx.on - q.end > Math.max(0.25, bt * 0.6);
      const res = nx && nx.on - q.end < 0.12 && Math.abs(nx.m - q.m) <= 2 && nx.m !== q.m, short = q.dur < Math.max(0.16, bt * 0.36);
      q.clash = null; if (q.cat === 'out') { if (short && res && !q.end2) q.pass = true; else q.clash = p === blue ? 'blue' : 'out'; }
      else if (q.cat === 'sc' && c && q.dur >= bt * 0.9 && s.pcs.some(v => md(p - v) === 1) && !(res && q.dur < bt * 1.2)) q.clash = 'tense';
      // Zeit: Abweichung vom Raster minus gemeinsamer Versatz; knapp vor dem Akkordwechsel zählt der Wechsel
      if (q.timed) { let g = nearest(G, q.on - off), d = q.on - off - g; if (F && Math.abs(d) > tol) { const f = nearest(F, q.on - off), z = q.on - off - f; if (Math.abs(z) < Math.min(tol, bt / fs * 0.27)) { g = f; d = z; } } if (q.antic && s.a - q.on > 0.03 && s.a - q.on < 0.2 && Math.abs(d) > tol * 0.8 && s.pcs.includes(p)) { g = s.a; d = q.on - off - s.a; } q.g = g; q.d = d; q.time = Math.abs(d) > tol ? (d < 0 ? 'early' : 'late') : null; }
      q.bct = q.bend && Math.abs(q.cents) > 30 ? q.cents : 0;
    });
    // Zieltöne: der Ton auf jedem Akkordwechsel
    let tN = 0, tH = 0; const chg = {};
    segs.forEach((s, i) => { if (!i || !s.c) return; const q = N.find(z => z.on >= s.a - 0.13 && z.on <= s.a + 0.25); if (!q || md(q.m) !== q.pc || q.s !== s) return; tN++; const ok = s.pcs.includes(q.pc); q.tgt = ok ? 1 : -1; if (ok) tH++; const k = segs[i - 1].name + '>' + s.name; chg[k] = chg[k] || [0, 0, s.ch]; chg[k][1]++; if (ok) chg[k][0]++; if (!ok && !q.clash && q.dur >= bt * 0.45) q.weak = true; });
    const r = { sr, L: n, dur, key, kp, segs, notes: N, bad: det.bad, bt, sub, off: Math.round(off0 * 1000), offUsed: off, tN, tH, chg, nn, X: { mus: X.mus, solo: X.solo }, mL: CI.L, beats, tolMs: Math.round(tol * 1000) };
    N.forEach(q => { q.opts = options(q, r); q.pick = 0; q.want = false; }); return r;
  }
  // Vorschläge: sicher (nächster Akkordton), zweiter Akkordton in der anderen Richtung, „gewollt“ = kurz lassen und auflösen
  function options(q, r) {
    if (!q.clash && !q.weak) return []; const c = q.s && q.s.c, near = (set, up) => { for (let d = 1; d < 8; d++) { const m = q.m + (up ? d : -d); if (set.includes(md(m))) return m; } return null; }, set = c ? q.s.pcs : r.kp, o = [], pv = r.notes[q.i - 1], nx = r.notes[q.i + 1];
    const cost = m => Math.abs(m - q.m) + (nx && nx.m === m ? 0.7 : 0) + (pv && pv.m === m ? 0.7 : 0) + (pv ? Math.abs(m - pv.m) * 0.08 : 0);
    const l = [near(set, true), near(set, false)].filter(m => m != null && m >= 40 && m <= 88).sort((a, b) => cost(a) - cost(b)); l.forEach((m, i) => o.push({ m, t: i ? 'alt' : 'safe' }));
    if (q.clash && q.clash !== 'tense' && q.dur > 0.18) { const h = [1, -1].map(d => q.m + d).filter(m => set.includes(md(m)) || r.kp.includes(md(m))).sort((a, b) => set.includes(md(b)) - set.includes(md(a)))[0]; if (h != null) o.push({ m: q.m, to: h, t: 'res' }); }
    return o;
  }
  const isBad = q => !!(q.clash && !q.want), isTime = q => !!(q.time && !q.wantT);
  // Fassung „besser“: Tonhöhe nach Vorschlag, Anschlag auf dem Raster (mit dem gemeinsamen Versatz)
  function better(r) {
    const o = []; r.notes.forEach((q, i) => {
      const on = isTime(q) ? Math.max(0, q.g + r.offUsed) : q.on, end = Math.max(on + 0.06, q.end + (isTime(q) ? on - q.on : 0)), c = !q.want && q.opts.length ? q.opts[q.pick] : null, b = { i, on, end, v: q.v };
      if (!c) o.push(Object.assign(b, { m: q.bct ? Math.round(q.p) : q.p, cur: q.bend && !q.bct ? q.cur.map(z => [z[0] - q.on, z[1]]) : null })); else if (c.to != null) { const h = on + Math.min(0.14, (end - on) * 0.4); o.push(Object.assign({}, b, { m: q.m, end: h })); o.push(Object.assign({}, b, { m: c.to, on: h, end, soft: 1 })); } else o.push(Object.assign(b, { m: c.m }));
    });
    o.sort((a, b) => a.on - b.on); o.forEach((n, i) => { const x = o[i + 1]; if (x && n.end > x.on) n.end = Math.max(n.on + 0.03, x.on); }); return o;
  }

  /* ---------- Klang: gezupfte Saite der App (Obertöne mit eigenem Abklingen, Bendings folgen der Kurve) ---------- */
  function synth(list, len, sr, rate) {
    const y = new Float32Array(len), H = 9, mx = Math.max(...list.map(n => n.v || 0), 1e-4);
    list.forEach(n => {
      const a = Math.round(n.on / rate * sr), L = Math.min(len - a, Math.round(((n.end - n.on) / rate + 0.05) * sr)); if (L < 20 || a < 0) return; const amp = (0.35 + 0.65 * Math.sqrt((n.v || mx) / mx)) * (n.soft ? 0.7 : 1) * 0.3, rel = Math.min(L * 0.5, 0.045 * sr), c = n.cur && n.cur.length > 2 ? n.cur : null;
      for (let h = 1; h <= H; h++) {
        const f0 = 440 * Math.pow(2, (n.m - 69) / 12); if (f0 * h > sr * 0.42) break; const g = amp * Math.pow(h, -1.05) * Math.abs(Math.sin(Math.PI * h * 0.17)) * 1.6, k = Math.exp(-(0.9 + h * 0.75 + f0 / 500) / sr); let e = g, ph = 0, z = 0, w = 2 * Math.PI * f0 * h / sr;
        for (let i = 0; i < L; i++) { if (c && (i & 63) === 0) { const t = i / sr * rate; while (z + 1 < c.length && c[z + 1][0] <= t) z++; const u = c[z], v = c[Math.min(z + 1, c.length - 1)], q = v[0] > u[0] ? Math.max(0, Math.min(1, (t - u[0]) / (v[0] - u[0]))) : 0; w = 2 * Math.PI * 440 * Math.pow(2, (u[1] + (v[1] - u[1]) * q - 69) / 12) * h / sr; }
          const at = i < 70 ? i / 70 : 1, r = i > L - rel ? (L - i) / rel : 1; y[a + i] += Math.sin(ph) * e * at * r; ph += w; e *= k; }
      }
    });
    for (let i = 0; i < len; i++) y[i] = Math.tanh(y[i] * 1.5) * 0.75; return y;
  }

  /* ---------- Wiedergabe: Musik, dein Solo und die bessere Fassung laufen gleichzeitig, umgeschaltet wird nur die Lautstärke ---------- */
  let pct = 100, mode = 'mine', loopSel = false, tok = 0;
  const cut = (x, a, n) => { const y = new Float32Array(n), m = x.length; for (let i = 0; i < n; i++) y[i] = x[(((a + i) % m) + m) % m]; return y; };
  function region() {
    if (!R) return [0, 1]; if (!loopSel || sel < 0 || !R.notes[sel]) return [0, R.dur]; const q = R.notes[sel], bt = R.bt, a = Math.max(0, q.on - 2 * bt), e = Math.min(R.dur, Math.max(q.end, q.on) + 2 * bt), g = gridOf(R.beats, R.mL, R.L, R.sr, 1).filter(v => v >= 0 && v <= R.dur + 0.01);
    const ga = g.length ? Math.max(0, nearest(g, a)) : a; let ge = g.length ? nearest(g, e) : e; if (ge - ga < 2 * bt) ge = Math.min(R.dur, ga + 3 * bt); return [ga, ge];
  }
  async function play(m) {
    if (m) mode = m; if (!R) return; const my = ++tok; halt(); if (Looper.running && Looper.running()) Looper.stopAll(); if (Looper.busy()) { hint(TT('Im Looper läuft noch eine Aufnahme – erst dort stoppen.')); return; }
    ensureAudio(); if (audioCtx.state !== 'running') audioCtx.resume();
    const sr = R.sr, [a, e] = region(), n = Math.round((e - a) * sr), rate = pct / 100, out = Math.round(n / rate), M0 = Looper.soloData(R.X.mus), S0 = Looper.soloData(R.X.solo);
    if (!M0 || !S0 || M0.L !== R.mL || S0.L !== R.L) { hint(TT('Die Spuren haben sich geändert – bitte neu auswerten.')); return; }
    const pair = async (d, a0) => { let l = cut(d.l, a0, n), r = d.r === d.l ? l : cut(d.r, a0, n); if (rate !== 1) { const q = await Looper.stretchAudioHQ({ l, r }, out, false); l = q.l; r = q.r; } return [l, r]; };
    if (rate !== 1) hint(TT('Bereite das langsamere Tempo vor …')); $('scPlay').classList.add('load');
    let mu, so; try { mu = await pair(M0, Math.round(a * sr)); so = await pair(S0, Math.round(a * sr)); } catch (x) { $('scPlay').classList.remove('load'); hint(TT('Das langsamere Tempo konnte nicht berechnet werden.')); return; }
    $('scPlay').classList.remove('load'); if (my !== tok || AppNav.current() !== 'solocheck') return; hint('');
    const inR = l => l.filter(q => q.on >= a - 0.01 && q.on < e).map(q => Object.assign({}, q, { on: q.on - a, end: Math.min(q.end, e) - a })), be = synth(inR(better(R)), out, sr, rate), ms = synth(inR(R.notes.map(q => ({ on: q.on, end: q.end, m: q.p, v: q.v, cur: q.bend ? q.cur.map(z => [z[0] - q.on, z[1]]) : null }))), out, sr, rate);
    const buf = ch => { const b = audioCtx.createBuffer(ch.length, out, sr); ch.forEach((c, i) => { const y = b.getChannelData(i); y.set(c.subarray ? c.subarray(0, out) : c); const f = Math.min(400, out >> 2); for (let k = 0; k < f; k++) { y[k] *= k / f; y[out - 1 - k] *= k / f; } }); return b; };
    // Solo auf gleiche Lautheit wie die App-Fassung bringen
    const rms = y => { let s = 0; for (let i = 0; i < y.length; i += 3) s += y[i] * y[i]; return Math.sqrt(s / (y.length / 3)) + 1e-6; }, gs = Math.min(3, Math.max(0.5, rms(be) / rms(so[0])));
    const mk = (ch, g) => { const s = audioCtx.createBufferSource(), v = audioCtx.createGain(); s.buffer = buf(ch); s.loop = true; v.gain.value = g; s.connect(v); v.connect(masterOut); return { s, v }; };
    P = { a, e, out: out / sr, rate, mu: mk(mu, 0.75), so: mk(so, 0), ms: mk([ms], 0), be: mk([be], 0), gs }; P.t = audioCtx.currentTime + 0.06; [P.mu, P.so, P.ms, P.be].forEach(q => q.s.start(P.t)); mix(true); paintPlay(); raf();
  }
  function mix(now) { if (!P) return; const t = audioCtx.currentTime, k = now ? 0.001 : 0.02; P.so.v.gain.setTargetAtTime(mode === 'mine' && !S.syn ? P.gs : 0, t, k); P.ms.v.gain.setTargetAtTime(mode === 'mine' && S.syn ? 1 : 0, t, k); P.be.v.gain.setTargetAtTime(mode === 'better' ? 1 : 0, t, k); }
  function halt() { if (!P) return; const p = P; P = null; const t = audioCtx.currentTime; [p.mu, p.so, p.ms, p.be].forEach(q => { try { q.v.gain.cancelScheduledValues(t); q.v.gain.setTargetAtTime(0, t, 0.008); q.s.stop(t + 0.06); } catch (e) {} }); paintPlay(); const h = $('scHead'); if (h) h.setAttribute('visibility', 'hidden'); }
  const stop = () => { tok++; halt(); };
  let rid = 0, lt = 0;
  function raf() { if (!rid) rid = requestAnimationFrame(frame); }
  function frame(t) {
    rid = 0; if (!P || document.hidden && false) return; const gap = window.__dev === 'min' ? 250 : window.__dev === 'old' ? 64 : 30;
    if (t - lt >= gap) { lt = t; const el = audioCtx.currentTime - P.t - (audioCtx.outputLatency || 0), p = P.a + Math.max(0, el % P.out) * P.rate, h = $('scHead'), sc = $('scScroll'); if (h && geo) { const x = geo.X(p); h.setAttribute('visibility', 'visible'); h.setAttribute('transform', 'translate(' + x.toFixed(1) + ' 0)'); const w = sc.clientWidth, px = x * geo.k; if (geo.W * geo.k > w + 4 && (px < sc.scrollLeft + 40 || px > sc.scrollLeft + w * 0.8)) sc.scrollLeft = Math.max(0, px - w * 0.2); }
      const c = R.notes.findIndex(q => p >= q.on && p < q.end); if (c !== P.c) { P.c = c; document.querySelectorAll('#scTl .sc-n.now').forEach(e => e.classList.remove('now')); if (c >= 0) { const e = document.querySelector('#scTl .sc-n[data-i="' + c + '"]'); if (e) e.classList.add('now'); } } }
    raf();
  }

  /* ---------- Seite ---------- */
  const seg = (id, items, cur, a) => '<div class="seg sc-seg" id="' + id + '" role="group">' + items.map(([v, n]) => '<button type="button" class="toggle-btn' + (String(v) === String(cur) ? ' active' : '') + '" data-' + a + '="' + v + '" aria-pressed="' + (String(v) === String(cur)) + '">' + n + '</button>').join('') + '</div>';
  const optn = (l, cur) => l.map(([v, n]) => '<option value="' + v + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + n + '</option>').join('');
  const hint = t => { const e = $('scHint'); if (e) e.textContent = t || ''; };
  function build() {
    $('scRoot').innerHTML = '<div class="card"><div class="card-head"><h2>' + TT('Solo-Check') + '</h2></div><div class="sc-top" id="scTop"></div><p class="sc-hint" id="scHint" role="status"></p><div class="sc-tiles" id="scTiles"></div></div>'
      + '<div id="scRes" hidden><div class="card"><div class="sc-scroll" id="scScroll"><svg id="scTl" role="img" aria-label="' + TT('Verlauf des Solos') + '"></svg></div><div class="sc-leg"><span><i class="ok"></i>' + TT('passt') + '</span><span><i class="time"></i>' + TT('zu früh / zu spät') + '</span><span><i class="bad"></i>' + TT('reibt') + '</span><span><i class="sug"></i>' + TT('Vorschlag') + '</span><span><i class="unk"></i>' + TT('nicht sicher erkannt') + '</span></div><div class="sc-play" id="scPlay"></div></div>'
      + '<div class="card" id="scDet"></div><div class="card" id="scTop3"></div></div><div class="card" id="scHist" hidden></div>';
    built = true; $('scRoot').addEventListener('click', click); $('scRoot').addEventListener('change', e => { const k = e.target.dataset.s; if (!k) return; if (k === 'key') S.kl = (Looper.soloData(0) || {}).L; S[k] = k === 'sub' ? +e.target.value : e.target.value; save(); stop(); if (R && (k === 'sub' || k === 'tol' || k === 'key')) rejudge(); else { R = null; paint(); } });
  }
  /* ---------- Spur 1 prüfen (v177) ---------- */
  let auf = true, pk = null, sg = '';   // auf: Karte offen, pk: Akkord in Bearbeitung (Nummer), sg: Stand der Anzeige
  const TY = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', '5', '6', 'dim'];
  const bpmOf = md => { const b = md.beats; if (b.length < 2) return 0; const d = []; for (let i = 1; i < b.length; i++) if (b[i] - b[i - 1] > 1) d.push(b[i] - b[i - 1]); return d.length ? Math.round(60 * md.sr / med(d)) : 0; };
  const sigOf = X => (X.ci ? X.ci.segs.map(s => s.name + '@' + Math.round(s.a / 500)).join() + (X.ci.key ? X.ci.key.pc + '' + X.ci.key.major : '') : '-') + '|' + (X.md ? X.md.L + ':' + X.md.beats.length : 0) + '|' + (X.sd ? X.sd.L : 0);
  const keyNow = X => S.key === 'auto' ? X.ci.key || SoloFinder.keyOf(X.ci) : { pc: +S.key.split('|')[0], major: S.key.split('|')[1] === '1' };
  function spur1(X, K) {
    const k = keyNow(X), cn = n => { const c = n !== '–' && SoloFinder.parseChord(n); return c ? SoloFinder.quick(n, k).chord : '–'; }, sr = X.md.sr, T = bpmOf(X.md), L = X.ci.segs, zt = f => { const s = f / sr + 0.1; return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
    if (!auf) { const u = []; L.forEach(s => { const c = cn(s.name); if (c !== '–' && u[u.length - 1] !== c) u.push(c); }); return '<div class="sc-s1 zu"><span><b>' + TT('Spur 1') + ':</b> ' + esc(SoloFinder.keyLabel(k)) + ' · ' + T + ' BPM · ' + esc(u.slice(0, 8).join(' – ')) + (u.length > 8 ? ' …' : '') + '</span><button type="button" class="toggle-btn" id="scS1">' + TT('Ändern') + '</button></div>'; }
    let h = '<div class="sc-s1"><h3>' + TT('Das habe ich auf Spur 1 erkannt') + '</h3><div class="sc-s1r"><div class="sc-tp"><span>' + TT('Tempo') + '</span><button type="button" class="toggle-btn" data-t="0.5"' + (T / 2 < 40 ? ' disabled' : '') + ' aria-label="' + TT('Tempo halbieren') + '">½</button><b>' + T + ' BPM</b><button type="button" class="toggle-btn" data-t="2"' + (T * 2 > 240 ? ' disabled' : '') + ' aria-label="' + TT('Tempo verdoppeln') + '">2×</button></div>'
      + '<label class="field"><span>' + TT('Tonart') + '</span><select data-s="key">' + optn([['auto', TT('automatisch') + ' (' + SoloFinder.keyLabel(X.ci.key || SoloFinder.keyOf(X.ci)) + ')']].concat(K), S.key) + '</select></label></div><div class="sc-chs" id="scChs">'
      + L.map((s, i) => '<button type="button" class="toggle-btn' + (i === pk ? ' active' : '') + (s.fixed ? ' fix' : '') + '" data-c="' + i + '"><b>' + esc(cn(s.name)) + '</b><small>' + zt(s.a) + '</small></button>').join('') + '</div>';
    const s = pk != null && L[pk]; if (s) { const c = SoloFinder.parseChord(s.name), m = /^([A-G]#?)(.*)$/.exec(s.name) || ['', 'C', ''], n = L.filter(q => q.name === s.name).length;
      h += '<div class="sc-pk"><span>' + esc(cn(s.name)) + ' ' + TT('bei') + ' ' + zt(s.a) + ' ' + TT('ändern in') + '</span><select id="scPr" aria-label="' + TT('Grundton') + '">' + optn(NAME.map(x => [x, SoloFinder.quick(x, k).chord]), m[1]) + '</select><select id="scPt" aria-label="' + TT('Akkordart') + '">' + optn((TY.includes(m[2]) ? TY : TY.concat(m[2])).map(x => [x, x === '' ? TT('Dur') : x === 'm' ? TT('Moll') : x]), m[2]) + '</select><button type="button" class="toggle-btn active" id="scP1">' + TT('Nur hier') + '</button>' + (n > 1 ? '<button type="button" class="toggle-btn" id="scPa">' + TT('Überall') + ' (' + n + '×)</button>' : '') + (s.fixed ? '<button type="button" class="toggle-btn" id="scP0">' + TT('Wieder erkannt') + '</button>' : '') + '</div>'; }
    return h + '</div>';
  }
  function fixCh(all, name) { const X = tracksFor(), L = X.ci.segs, s = L[pk]; if (!s) return; const nm = name != null ? name : $('scPr').value + $('scPt').value; (all ? L.filter(q => q.name === s.name) : [s]).forEach(q => Looper.setChordFix(0, q.a, nm)); pk = null; stop(); if (R) { R = null; paint(); } else paintTop(); }
  function paintTop() {
    const X = tracksFor(); if (X.md && S.key !== 'auto' && S.kl !== X.md.L) { S.key = 'auto'; save(); }   // von Hand gewählte Tonart gilt nur für diese Musik
    const tr = i => TT('Spur') + ' ' + (i + 1), K = NAME.flatMap((_, p) => [[p + '|0', p, false], [p + '|1', p, true]]).map(([v, p, M]) => [v, SoloFinder.keyLabel ? SoloFinder.keyLabel({ pc: p, major: M }) : NAME[p]]);
    $('scTop').innerHTML = '<p class="sc-fix"><b>' + TT('Bewertet wird nur Spur 2 (dein Solo)') + '</b> ' + TT('im Verhältnis zu Spur 1 (Musik)') + '</p>'
      + (X.ci ? spur1(X, K) : '')
      + '<label class="field"><span>' + TT('Raster') + '</span><select data-s="sub">' + optn([[0, TT('automatisch')], [2, TT('Achtel')], [3, TT('Triolen')], [4, TT('Sechzehntel')]], S.sub) + '</select></label>'
      + '<label class="field"><span>' + TT('Zeit bewerten') + '</span><select data-s="tol">' + optn([['lock', TT('locker')], ['norm', TT('normal')], ['hart', TT('streng')]], S.tol) + '</select></label>'
      + '<button type="button" class="toggle-btn active sc-go" id="scGo"' + (X.ci && X.sd && !busy ? '' : ' disabled') + '>' + TT(R ? 'Neu auswerten' : X.ci ? 'Stimmt – auswerten' : 'Auswerten') + '</button>'; sg = sigOf(X);
    if (!R && !busy) hint(X.md && !X.ci ? TT('Auf Spur 1 sind noch keine Akkorde erkannt. Lass sie im Looper erkennen oder trag sie dort ein.') : !X.ci ? TT('Lade zuerst im Looper eine Musikdatei auf Spur 1 (die Akkorde werden erkannt).') : !X.sd ? TT('Jetzt fehlt dein Solo: Im Looper auf Spur 2 „REC“ tippen und zur Musik spielen. Mit Kopfhörer oder Interface, damit nur die Gitarre auf der Spur ist.') : TT('Prüf kurz, ob Tempo, Tonart und Akkorde stimmen. Falsches antippen und berichtigen.') + ' ' + tr(X.solo) + ': ' + (X.sd.L / X.sd.sr).toFixed(0) + ' s.');
  }
  async function run() {
    if (busy) return; const X = tracksFor(); if (!X.ci || !X.sd) { paintTop(); return; } busy = true; auf = false; pk = null; stop(); R = null; sel = -1; paint();
    try {
      const n = X.sd.L, x = new Float32Array(n), l = X.sd.l, r = X.sd.r; for (let i = 0; i < n; i++) x[i] = l === r ? l[i] : (l[i] + r[i]) * 0.5;
      const det = await detect(x, X.sd.sr, p => hint(TT('Höre dein Solo ab …') + ' ' + Math.round(p * 100) + ' %')); busy = false;
      if (det.notes.length < 3) { paint(); hint(TT('Keine klaren Töne gefunden. War die Spur sehr leise, stark verzerrt oder nur Akkorde?')); return; }
      // keine Verweise auf den Ton behalten (Speicher)
      if (det.pure < 0.3) { paint(); hint(TT('Auf Spur 2 ist nicht nur die Gitarre, sondern auch Musik (oder nur Akkorde). So wäre das Ergebnis falsch. Beim Aufnehmen Kopfhörer oder Interface benutzen, damit Spur 2 nur dein Solo enthält.')); return; }
      run.det = det; run.X = { mus: X.mus, solo: X.solo, ci: X.ci, sd: { sr: X.sd.sr, L: X.sd.L }, md: { L: X.md.L, beats: X.md.beats } }; R = judge(det, run.X);
      const st = stats(R); D.d.push([Math.round(Date.now() / 1000), st.N, st.ok, st.tp, st.zp]); if (D.d.length > 60) D.d.shift(); save(); sel = firstBad(); paint(); hint(TT('Fertig. Tippe auf einen Ton für die Einzelheiten.'));
    } catch (e) { busy = false; R = null; paint(); hint(TT('Auswertung fehlgeschlagen: ') + e.message); }
  }
  function rejudge() { if (!run.det) return; R = judge(run.det, Object.assign({}, run.X)); sel = firstBad(); paint(); hint(''); }
  const firstBad = () => { const i = R.notes.findIndex(q => isBad(q) || isTime(q)); return i < 0 ? 0 : i; };
  function stats(r) {
    const N = r.notes.length, bad = r.notes.filter(isBad), tm = r.notes.filter(isTime), at = r.notes.filter(q => q.timed).length, by = {}; r.notes.forEach(q => { const k = q.s ? q.s.ch : '–'; by[k] = by[k] || [0, 0]; by[k][1]++; if (isBad(q) || q.weak) by[k][0]++; });
    const w = Object.entries(by).filter(x => x[1][0]).sort((a, b) => b[1][0] - a[1][0] || b[1][0] / b[1][1] - a[1][0] / a[1][1])[0];
    return { N, bad: bad.length, ok: Math.round((N - bad.length) / N * 100), early: tm.filter(q => q.time === 'early').length, late: tm.filter(q => q.time === 'late').length, tp: at ? Math.round((at - tm.length) / at * 100) : 100, zp: r.tN ? Math.round(r.tH / r.tN * 100) : null, worst: w ? w[0] : null };
  }
  function paint() {
    if (!built) return; paintTop(); $('scRes').hidden = !R; $('scTiles').innerHTML = ''; paintHist(); if (!R) return;
    const s = stats(R), tile = (v, l, c) => '<div class="sc-tile ' + c + '"><b>' + v + '</b><span>' + l + '</span></div>', tc = s.early + s.late;
    $('scTiles').innerHTML = tile((s.N - s.bad) + ' ' + TT('von') + ' ' + s.N, TT('Töne passen'), 'ok') + tile(tc ? tc + ' ' + TT('ungenau') : TT('sauber'), tc ? s.early + ' × ' + TT('früh') + ', ' + s.late + ' × ' + TT('spät') : TT('Timing'), 'time') + tile(R.tN ? R.tH + ' ' + TT('von') + ' ' + R.tN : '–', TT('Zieltöne beim Wechsel'), 'sug') + tile(s.worst ? esc(s.worst) : '✓', TT(s.worst ? 'schwierigster Akkord' : 'kein Problem-Akkord'), 'bad');
    paintTl(); paintPlay(); paintDet(); paintTop3();
  }
  let geo = null;
  function paintTl() {
    const N = R.notes, ms = N.map(q => q.m).concat(N.flatMap(q => q.opts.map(o => o.to != null ? o.to : o.m))), hi = Math.max(...ms) + 1, lo = Math.min(...ms) - 1, RH = Math.max(12, Math.min(20, 300 / (hi - lo + 1))), top = 44, w0 = $('scScroll').clientWidth || 900, narrow = w0 < 560, PX = Math.max(narrow ? 95 : 70, (w0 - 60) / R.dur), W = 52 + R.dur * PX + 8, H = top + (hi - lo + 1) * RH + 26, X = t => 52 + t * PX, Y = m => top + (hi - m + 0.5) * RH, end = Math.min;
    geo = { X, W, k: 1 }; let h = '';
    R.segs.forEach(s => { const wd = X(s.e) - X(s.a); h += '<rect class="sc-ch" x="' + (X(s.a) + 1.5) + '" y="4" width="' + Math.max(1, wd - 3) + '" height="32" rx="6"/><text class="sc-cn" x="' + (X(s.a) + 9) + '" y="26">' + esc(s.ch) + '</text>' + (wd > 150 && s.c ? '<text class="sc-ct" x="' + (X(s.e) - 9) + '" y="25">' + s.pcs.map(s.nn).map(esc).join(' ') + '</text>' : ''); });
    const g = gridOf(R.beats, R.mL, R.L, R.sr, 1), dn = new Set(R.segs.map(s => Math.round(s.a * 50))); g.forEach(t => { if (t < -0.01 || t > R.dur) return; h += '<line class="sc-gl' + (dn.has(Math.round(t * 50)) ? ' b' : '') + '" x1="' + X(t) + '" x2="' + X(t) + '" y1="' + top + '" y2="' + (H - 22) + '"/>'; });
    for (let m = lo; m <= hi; m++) if (R.kp.includes(md(m))) h += '<text class="sc-pn" x="44" y="' + (Y(m) + 4) + '">' + esc(R.nn(md(m))) + '</text>';
    R.bad.forEach(b => { h += '<rect class="sc-unk" x="' + X(b[0]) + '" y="' + top + '" width="' + (X(b[1]) - X(b[0])) + '" height="' + (H - 22 - top) + '"/>'; });
    const bh = RH - 3; let bars = '';
    N.forEach((q, i) => {
      const x = X(q.on), wd = Math.max(7, X(q.end) - x - 2), bad = isBad(q), tm = isTime(q), c = !q.want && q.opts.length ? q.opts[q.pick] : null, gx = tm ? X(Math.max(0, q.g + R.offUsed)) : x;
      if (c || tm) { const ym = Y(c ? (c.to != null ? c.to : c.m) : q.m); h += '<rect class="sc-sug" x="' + gx + '" y="' + (ym - bh / 2) + '" width="' + wd + '" height="' + bh + '" rx="5"/>'; if (c) h += '<line class="sc-ln" x1="' + (x + wd / 2) + '" x2="' + (gx + wd / 2) + '" y1="' + Y(q.m) + '" y2="' + ym + '"/>'; }
      const cv = q.bend ? '<polyline class="sc-bd" points="' + q.cur.filter((_, k) => k % 2 === 0).map(z => X(z[0]).toFixed(1) + ',' + Y(z[1]).toFixed(1)).join(' ') + '"/>' : '';
      bars += '<g class="sc-n ' + (bad ? 'bad' : tm ? 'time' : 'ok') + (i === sel ? ' sel' : '') + '" data-i="' + i + '" tabindex="0" role="button" aria-label="' + esc(R.nn(q.pc)) + '"><rect class="hit" x="' + (x - 6) + '" y="' + (Y(q.m) - 20) + '" width="' + (wd + 12) + '" height="40"/><rect class="bar" x="' + x + '" y="' + (Y(q.m) - bh / 2) + '" width="' + wd + '" height="' + bh + '" rx="5"/>' + cv + (tm ? '<text class="sc-tm" x="' + (x + wd / 2) + '" y="' + (Y(q.m) + bh / 2 + 13) + '">' + TT(q.time === 'early' ? 'früh' : 'spät') + '</text>' : '') + '</g>';
    });
    const v = $('scTl'); v.setAttribute('viewBox', '0 0 ' + W + ' ' + H); v.style.width = W + 'px'; v.style.height = H + 'px'; v.innerHTML = h + bars + '<line id="scHead" class="sc-hd" x1="0" x2="0" y1="38" y2="' + (H - 20) + '" visibility="hidden"/>';
  }
  function paintPlay() {
    const e = $('scPlay'); if (!e || !R) return; const on = !!P, b = (id, m, t) => '<button type="button" class="toggle-btn sc-' + m + (on && mode === m ? ' on' : '') + '" id="' + id + '" aria-pressed="' + (on && mode === m) + '">' + (on && mode === m ? '■ ' : '▶ ') + TT(t) + '</button>';
    e.innerHTML = b('scMine', 'mine', 'So hast du gespielt') + b('scBetter', 'better', 'So klingt es besser') + '<button type="button" class="toggle-btn' + (loopSel ? ' active' : '') + '" id="scLoop" aria-pressed="' + loopSel + '">⟲ ' + TT('Nur diese Stelle') + '</button>' + seg('scPct', [[70, '70 %'], [85, '85 %'], [100, '100 %']], pct, 'p') + '<button type="button" class="toggle-btn' + (S.syn ? ' active' : '') + '" id="scSyn" aria-pressed="' + !!S.syn + '">' + TT('Beides im App-Klang') + '</button>';
  }
  const oct = m => Math.floor(m / 12) - 1;
  function why(q) {
    const n = esc(R.nn(q.pc)), c = q.s ? esc(q.s.ch) : '–', kl = SoloFinder.keyLabel(R.key), l = [];
    const deg = q.s && q.s.c ? { 0: 'Grundton', 3: 'kleine Terz', 4: 'große Terz', 7: 'Quinte', 10: 'kleine Septime', 11: 'große Septime' }[md(q.pc - q.s.c.r)] : null;
    if (q.want) l.push(TT('Als gewollt markiert – zählt nicht als Fehler.')); else if (q.clash === 'out') l.push(n + ' ' + TT('gehört weder zu') + ' ' + kl + ' ' + TT('noch zum Akkord') + ' ' + c + '.'); else if (q.clash === 'blue') l.push(n + ' ' + TT('ist die Blue Note. Kurz gespielt oder aufgelöst klingt sie gut, hier steht sie zu lange.')); else if (q.clash === 'tense') l.push(n + ' ' + TT('passt zur Tonart, reibt aber lange gehalten über') + ' ' + c + '.');
    else if (q.pass) l.push(TT('Durchgangston: gehört nicht zur Tonart, löst sich aber sofort auf. Klingt gut.')); else if (q.weak) l.push(TT('Passt zur Tonart. Beim Akkordwechsel klingt ein Akkordton aber stärker.')); else l.push(q.cat === 'sc' ? TT('Passt: Ton der Tonleiter.') : TT('Passt') + ': ' + (deg ? TT(deg) + ' ' + TT('von') + ' ' : TT('Akkordton von') + ' ') + c + '.');
    const o = l[0], ms = q.d != null ? Math.round(q.d * 1000) : 0; let z = !q.timed ? TT('Weich hineingezogen (Slide oder Bending) – Zeit nicht bewertet.') : q.time ? Math.abs(ms) + ' ms ' + TT(ms < 0 ? 'zu früh' : 'zu spät') + (q.wantT ? ' – ' + TT('als gewollt markiert') : '') + '.' + (q.antic && ms < 0 ? ' ' + TT('Der Akkord wechselt erst danach.') : '') : TT('Sitzt') + ' (' + (ms > 0 ? '+' : '') + ms + ' ms).';
    return '<p><b>' + TT('Ton') + ':</b> ' + o + '</p><p><b>' + TT('Zeit') + ':</b> ' + z + '</p>' + (q.bend ? '<p><b>' + TT('Bending') + ':</b> ' + esc(R.nn(md(Math.round(q.bend[0])))) + ' → ' + n + (q.bct ? ', ' + Math.abs(q.bct) + ' ' + TT(q.bct < 0 ? 'Cent zu tief' : 'Cent zu hoch') : ', ' + TT('sauber getroffen')) + '.</p>' : '');
  }
  function posOf(m, near) { const l = OPEN.map((o, s) => ({ s, f: m - o })).filter(q => q.f >= 0 && q.f <= 20); return l.sort((a, b) => (near ? Math.abs(a.f - near.f) + Math.abs(a.s - near.s) * 1.5 : Math.abs(a.f - 7)) - (near ? Math.abs(b.f - near.f) + Math.abs(b.s - near.s) * 1.5 : Math.abs(b.f - 7)))[0]; }
  function neck(q, c) {
    const a = posOf(q.m, sel > 0 ? posOf(R.notes[sel - 1].m) : null) || posOf(q.m), t = c ? (c.to != null ? c.to : c.m) : null, b = t != null ? posOf(t, a) : null; if (!a) return '';
    const lo = Math.max(1, Math.min(a.f || 1, b ? b.f || 1 : 99) - 1), hi = Math.max(lo + 4, Math.max(a.f, b ? b.f : 0) + 1), CW = 78, RH = 32, W = 60 + (hi - lo + 1) * CW, H = 226, x = f => f === 0 ? 24 : 48 + (f - lo + 0.5) * CW, y = s => 26 + (5 - s) * RH; let g = '<rect class="sc-wd" x="48" y="14" width="' + (hi - lo + 1) * CW + '" height="184" rx="5"/>';
    for (let f = lo; f <= hi + 1; f++) g += '<line class="sc-fw" x1="' + (48 + (f - lo) * CW) + '" x2="' + (48 + (f - lo) * CW) + '" y1="14" y2="198"/>'; for (let s = 0; s < 6; s++) g += '<line class="sc-st" style="stroke-width:' + (2.8 - s * 0.35).toFixed(2) + '" x1="48" x2="' + (W - 12) + '" y1="' + y(s) + '" y2="' + y(s) + '"/>'; for (let f = lo; f <= hi; f++) g += '<text class="sc-fn" x="' + x(f) + '" y="219">' + f + '</text>';
    if (b) g += '<line class="sc-ar" x1="' + x(a.f) + '" y1="' + y(a.s) + '" x2="' + x(b.f) + '" y2="' + y(b.s) + '"/>'; const dot = (p, m, cl) => '<circle class="' + cl + '" cx="' + x(p.f) + '" cy="' + y(p.s) + '" r="17"/><text class="sc-dt" x="' + x(p.f) + '" y="' + (y(p.s) + 5.5) + '">' + esc(R.nn(md(m))) + '</text>';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="sc-neck" role="img" aria-label="' + TT('Griffbrett') + '">' + g + dot(a, q.m, isBad(q) ? 'bad' : 'ok') + (b ? dot(b, t, 'sug') : '') + '</svg>';
  }
  function paintDet() {
    const q = R.notes[sel]; if (!q) { $('scDet').innerHTML = ''; return; } const c = !q.want && q.opts.length ? q.opts[q.pick] : null, lab = { safe: 'sicher', alt: 'andere Richtung', res: 'gewollt, dann auflösen' }, n = m => esc(R.nn(md(m)));
    $('scDet').innerHTML = '<div class="sc-det"><div class="sc-dl"><div class="sc-nav"><button type="button" class="toggle-btn" id="scPrev" aria-label="' + TT('Vorige Stelle') + '">◀</button><span>' + TT('Ton') + ' ' + (sel + 1) + ' ' + TT('von') + ' ' + R.notes.length + '</span><button type="button" class="toggle-btn" id="scNext" aria-label="' + TT('Nächste Stelle') + '">▶</button></div>'
      + '<b class="sc-big"><span class="' + (isBad(q) ? 'bad' : 'ok') + '">' + n(q.m) + oct(q.m) + '</span> ' + TT('über') + ' ' + (q.s ? esc(q.s.ch) : '–') + (c ? ' <span class="sug">→ ' + n(c.to != null ? c.to : c.m) + '</span>' : '') + '</b>' + why(q)
      + (q.opts.length ? '<div class="sc-opt">' + q.opts.map((o, i) => '<button type="button" class="toggle-btn' + (!q.want && i === q.pick ? ' active' : '') + '" data-o="' + i + '">' + (o.to != null ? n(o.m) + ' → ' + n(o.to) : n(o.m)) + ' · ' + TT(lab[o.t]) + '</button>').join('') + '</div>' : '')
      + (q.clash || q.time ? '<button type="button" class="toggle-btn' + (q.want || q.wantT ? ' active' : '') + '" id="scWant" aria-pressed="' + !!(q.want || q.wantT) + '">' + TT('Das war gewollt') + '</button>' : '') + '</div><div class="sc-dr">' + neck(q, c) + '</div></div>';
  }
  function advice() {
    const s = stats(R), l = [], tm = R.notes.filter(isTime), w = Object.entries(R.chg).filter(x => x[1][0] < x[1][1]).sort((a, b) => (b[1][1] - b[1][0]) - (a[1][1] - a[1][0]))[0];
    if (w) l.push({ w: (w[1][1] - w[1][0]) * 2, h: TT('Wechsel nach') + ' ' + w[1][2], t: TT('Zielton verfehlt') + ': ' + (w[1][1] - w[1][0]) + ' ' + TT('von') + ' ' + w[1][1] + '. ' + TT('Übe, genau beim Wechsel auf einem Akkordton zu landen.'), j: { m: 'ziel', v: 'fit', f: 1 } });
    const o = R.notes.filter(q => isBad(q) && q.clash !== 'tense').length, tn = R.notes.filter(q => isBad(q) && q.clash === 'tense').length;
    if (o) l.push({ w: o * 1.6, h: TT('Töne außerhalb der Tonart'), t: o + ' × – ' + TT('die Pentatonik der Tonart ist der sichere Rahmen.'), j: { m: 'ziel', v: 'pent', f: 0 } });
    if (tn) l.push({ w: tn * 1.2, h: TT('Lange Töne'), t: tn + ' × – ' + TT('halte lange Töne lieber auf Grundton, Terz oder Quinte.'), j: { m: 'ziel', v: 'arp', f: 1 } });
    if (tm.length >= 2) { const e = tm.filter(q => q.time === 'early').length, z = tm.length - e, k = e >= z + 2 ? 0 : z >= e + 2 ? 1 : 2; l.push({ w: tm.length * 1.1, h: TT(['Du bist oft zu früh', 'Du bist oft zu spät', 'Timing schwankt'][k]), t: [e, z, tm.length][k] + ' ' + TT('von') + ' ' + R.notes.filter(q => q.timed).length + ' ' + TT('Tönen') + '. ' + TT(['Lass den Ton kommen, übe die Stelle mit 70 %.', 'Greif früher um, übe die Stelle mit 70 %.', 'Mal zu früh, mal zu spät: übe die Stelle mit 70 %.'][k]), j: { m: 'licks', v: 'fit', f: 1 } }); }
    const pe = R.notes.filter(q => q.end2), pk = pe.filter(q => q.cat === 'root' || q.cat === 'ct').length; if (pe.length >= 3 && pk / pe.length < 0.6) l.push({ w: pe.length - pk, h: TT('Phrasen-Enden'), t: TT('Nur') + ' ' + pk + ' ' + TT('von') + ' ' + pe.length + ' ' + TT('enden auf einem Akkordton.'), j: { m: 'ziel', v: 'arp', f: 1 } });
    return l.sort((a, b) => b.w - a.w).slice(0, 2);
  }
  function paintTop3() {
    const a = advice(), g = Math.abs(R.off) > 20 ? '<p class="sc-off">' + TT('Insgesamt liegst du') + ' ' + Math.abs(R.off) + ' ms ' + TT(R.off < 0 ? 'vor' : 'hinter') + ' ' + TT('dem Schlag. Das kann auch an der Verzögerung der Aufnahme liegen und ist bei den einzelnen Tönen schon herausgerechnet.') + '</p>' : '', ub = R.bad.reduce((s, b) => s + b[1] - b[0], 0);
    $('scTop3').innerHTML = '<div class="card-head"><h2>' + TT('Das bringt dir am meisten') + '</h2></div>' + (a.length ? '<div class="sc-adv">' + a.map((x, i) => '<div><b>' + (i + 1) + '. ' + esc(x.h) + '</b><p>' + esc(x.t) + '</p><button type="button" class="toggle-btn" data-j="' + i + '">▶ ' + TT('Im Jam-Training üben') + '</button></div>').join('') + '</div>' : '<p>' + TT('Stark – hier gibt es nichts Wichtiges zu verbessern. Probier ein schnelleres Tempo oder „streng“.') + '</p>') + g + (ub > 0.5 ? '<p class="sc-off">' + ub.toFixed(1).replace('.', ',') + ' s ' + TT('konnte ich nicht sicher erkennen (Doppelgriffe, Akkorde oder starke Verzerrung). Diese Stellen zählen nicht.') + '</p>' : '');
  }
  // Verlauf im Börsenkurs-Stil: passende Töne über die letzten Auswertungen
  function paintHist() {
    const e = $('scHist'), d = D.d.slice(-30); e.hidden = d.length < 2; if (d.length < 2) return; const v = d.map(x => x[2]), c = v[v.length - 1], p = v[v.length - 2], df = c - p, hi = Math.max(...v), lo = Math.min(...v), W = 600, H = 110, X = i => 8 + i / (v.length - 1) * (W - 16), Y = q => 12 + (hi - q) / Math.max(4, hi - lo) * (H - 28), pt = v.map((q, i) => X(i).toFixed(1) + ',' + Y(q).toFixed(1));
    e.innerHTML = '<div class="card-head"><h2>' + TT('Verlauf: passende Töne') + '</h2></div><div class="sc-hi"><div><b>' + c + ' %</b><span class="' + (df >= 0 ? 'up' : 'dn') + '">' + (df > 0 ? '▲ +' : df < 0 ? '▼ ' : '● ') + df + '</span><small>' + TT('Hoch') + ' ' + hi + ' % · ' + TT('Tief') + ' ' + lo + ' %</small></div><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" class="' + (df >= 0 ? 'up' : 'dn') + '"><polygon points="8,' + (H - 4) + ' ' + pt.join(' ') + ' ' + (W - 8) + ',' + (H - 4) + '"/><polyline points="' + pt.join(' ') + '"/></svg></div>';
  }
  function pickNote(i) { sel = i; document.querySelectorAll('#scTl .sc-n').forEach(g => g.classList.toggle('sel', +g.dataset.i === i)); paintDet(); if (P && loopSel) play(); }
  function edited() { const l = $('scScroll').scrollLeft; paint(); $('scScroll').scrollLeft = l; if (P) play(); }
  function click(e) {
    const g = e.target.closest('.sc-n'); if (g) { pickNote(+g.dataset.i); return; } const b = e.target.closest('button'); if (!b || b.disabled) return; const d = b.dataset, q = R && R.notes[sel];
    if (b.id === 'scGo') run(); else if (b.id === 'scS1') { auf = true; paintTop(); } else if (d.c != null) { pk = pk === +d.c ? null : +d.c; const l = $('scChs').scrollTop; paintTop(); $('scChs').scrollTop = l; } else if (b.id === 'scP1') fixCh(false); else if (b.id === 'scPa') fixCh(true); else if (b.id === 'scP0') fixCh(false, '');
    else if (d.t) { stop(); if (Looper.tempoMal(0, +d.t)) { R = null; pk = null; paint(); hint(TT('Tempo geändert, Akkorde werden neu erkannt …')); } }
    else if (b.id === 'scMine' || b.id === 'scBetter') { const m = b.id === 'scMine' ? 'mine' : 'better'; if (P && mode === m) stop(); else if (P) { mode = m; mix(); paintPlay(); } else play(m); }
    else if (b.id === 'scLoop') { loopSel = !loopSel; paintPlay(); if (P) play(); } else if (b.id === 'scSyn') { S.syn = S.syn ? 0 : 1; save(); mix(); paintPlay(); } else if (d.p) { pct = +d.p; paintPlay(); if (P) play(); }
    else if (b.id === 'scPrev' || b.id === 'scNext') { const s = b.id === 'scNext' ? 1 : -1, n = R.notes.length; let i = sel; for (let k = 0; k < n; k++) { i = (i + s + n) % n; const z = R.notes[i]; if (z.clash || z.time || z.weak) break; } if (!(R.notes[i].clash || R.notes[i].time || R.notes[i].weak)) i = (sel + s + n) % n; pickNote(i); show(i); }
    else if (d.o != null && q) { q.pick = +d.o; q.want = false; edited(); } else if (b.id === 'scWant' && q) { const v = !(q.want || q.wantT); if (q.clash) q.want = v; if (q.time) q.wantT = v; edited(); }
    else if (d.j != null) { const a = advice()[+d.j]; if (a) { stop(); window.__jtWant = Object.assign({ q: 'loop', track: R.X.mus }, a.j); AppNav.show('jamtraining'); } }
  }
  function show(i) { const sc = $('scScroll'), x = geo.X(R.notes[i].on); if (x < sc.scrollLeft + 60 || x > sc.scrollLeft + sc.clientWidth - 80) sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.35); }
  function open() { if (!built) build(); const X = tracksFor(); if (R && (!X.sd || Looper.soloData(R.X.solo) == null || Looper.soloData(R.X.solo).L !== R.L)) { R = null; auf = true; } paint(); }
  document.addEventListener('tabchange', e => { if (e.detail !== 'solocheck' && built) stop(); });
  // Akkorde und Tempo treffen erst nach dem Laden ein → Anzeige nachziehen (nur wenn sich etwas geändert hat)
  setInterval(() => { if (!built || busy || P || document.hidden || AppNav.current() !== 'solocheck' || $('scTop').contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return; const X = tracksFor(); if (sigOf(X) !== sg) { pk = null; if (R) { R = null; auf = true; paint(); hint(TT('Die Spuren haben sich geändert – bitte neu auswerten.')); } else paintTop(); } }, 1000);
  let rw = 0; window.addEventListener('resize', () => { if (built && R && AppNav.current() === 'solocheck') { clearTimeout(rw); rw = setTimeout(paintTl, 200); } });
  return { open, run, _t: { detect, judge, better, synth, res: () => R, play: () => P, stats, advice, region, mode: () => mode, set: o => Object.assign(S, o), data: () => D } };
})();
