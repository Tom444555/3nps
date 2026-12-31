/* ---------- Looper: 3 synchrone Spuren mit Taktkreisen ---------- */
const Looper = (() => {
  const $ = id => document.getElementById(id);
  const statusEl = $('loopStatus'), infoEl = $('loopInfo'), meterEl = $('loopMeter'), meterR = $('loopMeterR'), threshMark = $('loopThreshMark'), allBtn = $('loopAll');
  const snapEl = $('loopSnap'), countInEl = $('loopCountIn'), latEl = $('loopLatency'), latVal = $('loopLatencyVal');
  const barsEl = $('loopBars'), trigEl = $('loopTrigger'), threshEl = $('loopThresh');

  let sr = 48000;
  let micReady = false, tapNode = null, sinkNode = null, micSource = null, stream = null;
  let lastRecI = -1;                              // zuletzt aufgenommene Spur (für die „Was passt“-Box)
  let extAnalyser = null;                         // Abgriff für „Mithören“ im Solo Finder (nur solange benutzt)
  let baseL = 0;       // Länge des ersten Loops (Frames) – alle Spuren sind Vielfache davon
  let anchor = 0;      // Frame, an dem Phase 0 aller Spuren liegt
  let rec = null;      // {t, kind: first|new|overdub, start, end, chunks, n, layer, armed, Lt}
  let lastLooping = false;   // v160: letzter gemeldeter Zustand „Looper läuft“ (Ereignis looperrun)
  let hist = [];       // die letzten Mikrofon-Blöcke, für den Vorlauf beim Signal-Start
  let level = 0, levelL = 0, levelR = 0, rafId = null, peakHold = 0;
  let cap = null;      // Mitschnitt rund um die erste Aufnahme (für das Eintakten)

  // Ereignisse der App für das Hänger-Protokoll (Ringpuffer, nur Zeitstempel + Name)
  const evLog = window.__appEv = window.__appEv || [];
  const ev = name => { evLog.push([performance.now(), name]); if (evLog.length > 200) evLog.splice(0, 100); };
  window.__appEvent = ev;
  function loadPref(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function savePref(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  latEl.value = loadPref('3nps-latency', '');
  snapEl.checked = loadPref('3nps-snap', '1') === '1';
  { const v = loadPref('3nps-countin', '1'); countInEl.value = ['0', '1', '2', '4', '8'].includes(v) ? v : '1'; }
  const countPlayEl = $('loopCountInPlay');
  countPlayEl.checked = loadPref('3nps-countin-play', '1') === '1';
  barsEl.value = loadPref('3nps-bars', 'free');
  // v135: Übe-Loops aus Powerchords (v120–v134) haben ihre Akkordzahl (meist 4) als Loop-Länge gespeichert → freie Aufnahmen endeten nach 4 Takten.
  //       Einmalig auf „Frei“ zurück; ab jetzt setzen Übe-Loops die Länge nur vorübergehend (siehe barsTmp).
  if (loadPref('3nps-bars-v135', '') !== '1') { if (barsEl.value !== 'free') { barsEl.value = 'free'; savePref('3nps-bars', 'free'); } savePref('3nps-bars-v135', '1'); }
  trigEl.checked = loadPref('3nps-trigger', '0') === '1';
  threshEl.value = loadPref('3nps-thresh', '55');

  const latencyFrames = () => Math.round(parseInt(latEl.value || '0') / 1000 * sr);
  const autoAlignEl = $('loopAutoAlign');
  autoAlignEl.checked = loadPref('3nps-autoalign', '1') === '1';
  autoAlignEl.addEventListener('change', () => savePref('3nps-autoalign', autoAlignEl.checked ? '1' : '0'));
  // Hörbare Position für die Anzeige: der Abtastwert, der gerade aus dem Lautsprecher kommt (Ausgabelatenz herausgerechnet)
  function playFrame() {
    if (!audioCtx) return 0;
    try {
      if (audioCtx.getOutputTimestamp && audioCtx.state === 'running') {
        const ts = audioCtx.getOutputTimestamp();
        if (ts && ts.contextTime > 0 && ts.performanceTime > 0) {
          const t = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
          if (t <= audioCtx.currentTime + 0.05 && t > audioCtx.currentTime - 0.5) return Math.round(t * sr);
        }
      }
    } catch (e) {}
    return Math.round((audioCtx.currentTime - (audioCtx.outputLatency || 0)) * sr);
  }
  let lastLoaded = null;                                    // v86: zuletzt geladene Datei-Spur
  const MAXSEC = 600;                                       // v85: längste Datei 10 Minuten
  const bpm = () => parseFloat($('bpm').value) || 80;
  const barFrames = () => Math.round(4 * 60 / bpm() * sr);
  const beatFrames = () => 60 / bpm() * sr;
  const nowFrame = () => Math.round(audioCtx.currentTime * sr);
  const mod = (a, n) => ((a % n) + n) % n;
  // v116: Übe-Tempo (50/75/90 %) – alle Spuren gedehnt (Tonhöhe bleibt), Positionen weiter in Original-Bildern
  let pracRate = 1, pracBusy = false, pracGen = 0;
  const pracPB = r => Math.max(1, Math.round(baseL / r));                    // Länge eines Grund-Loops im Übe-Tempo
  const prR = () => (pracRate === 1 || !baseL) ? 1 : baseL / pracPB(pracRate); // tatsächlicher Faktor (ganzzahlige Längen)
  function pracLen(t, r) { if (r === 1) return t.L; const k = t.L / baseL; return Math.abs(k - Math.round(k)) < 1e-9 ? Math.round(k) * pracPB(r) : Math.round(t.L / r); }
  // Stelle im Loop (Original-Bilder) zu einem Zeitpunkt f
  const phase = (f, L) => mod(pracRate === 1 ? f - anchor : Math.round((f - anchor) * prR()), L);
  // Taktlänge passend zur Loop-Länge (vermeidet Rundungsfehler bei krummen Tempi)
  function barOf(L) {
    const bf = barFrames();
    if (!L) return bf;
    const n = Math.round(L / bf);
    return n >= 1 && Math.abs(L / bf - n) < 0.02 ? L / n : bf;
  }
  const selectedBars = () => barsEl.value === 'free' ? 0 : parseInt(barsEl.value);
  const threshold = () => 0.3 * Math.pow(10, -parseInt(threshEl.value) / 33);   // 0 = unempfindlich, 100 = sehr empfindlich
  const toMeter = v => Math.max(0, Math.min(1, (20 * Math.log10(Math.max(v, 1e-6)) + 60) / 60));
  function setStatus(t) { statusEl.textContent = t; }

  const tracks = [0, 1, 2].map(i => ({
    i, layers: [], L: 0, mix: null, src: null, gain: null, state: 'empty', peaks: null, hist: [], key: null, orig: null,
    chB: $('chb' + i), meter: $('tmeter' + i), mL: $('tmeter' + i).querySelector('.tm-ch.l'), mR: $('tmeter' + i).querySelector('.tm-ch.r'), pkL: 0, pkR: 0,
    ring: $('ring' + i), wave: $('wave' + i), foot: $('foot' + i), stopB: $('stop' + i), undoB: $('undo' + i),
    clearB: $('clear' + i), fileIn: $('file' + i), vol: $('vol' + i), editB: $('edit' + i), keyB: $('key' + i),
    ing: $('ing' + i), ingV: $('ingv' + i), volV: $('volv' + i), inGain: 1, chords: null, thC: $('thc' + i), chdB: $('chd' + i), chnB: $('chn' + i), chdName: null
  }));
  // ---- Stereo: jedes Audio-Stück ist { l, r, length } (bei Mono-Quellen zeigen l und r auf dasselbe Feld) ----
  const S = n => ({ l: new Float32Array(n), r: new Float32Array(n), length: n });
  const SP = (l, r) => ({ l, r: r || l, length: l.length });
  const smap = (x, fn) => { const a = fn(x.l, 0); return SP(a, x.r === x.l ? a : fn(x.r, 1)); };
  function monoOf(x) {
    if (!x) return null;
    if (x._m) return x._m;
    if (x.r === x.l) return (x._m = x.l);
    const m = new Float32Array(x.length), a = x.l, b = x.r;
    for (let i = 0; i < m.length; i++) m[i] = (a[i] + b[i]) * 0.5;
    if (x.length <= sr * 30) x._m = m;                 // lange Loops nicht doppelt im Speicher halten
    return m;
  }
  const chans = x => x.r === x.l ? [x.l] : [x.l, x.r];
  // Links und rechts gleich (Mono-Quelle, z. B. der iPad-Eingang) → nur einmal speichern
  const monoIfSame = x => (x && x.r !== x.l && sameData(x)) ? SP(x.l) : x;
  const anyRunning = () => tracks.some(t => t.src);
  const anyContent = () => tracks.some(t => t.L);

  // ---- v116: Ebenen (Overdubs) einzeln stumm schalten / löschen ----
  const MAXLY = 8;                                               // mehr Ebenen werden zusammengefasst (Speicher)
  const keepOff = (src, dst) => { dst.forEach((d, k) => { if (src[k] && src[k].off) d.off = true; }); return dst; };
  function sumLy(a, b) {
    const st = a.r !== a.l || b.r !== b.l, n = a.length, o = st ? S(n) : SP(new Float32Array(n));
    for (let i = 0; i < n; i++) o.l[i] = a.l[i] + b.l[i];
    if (st) for (let i = 0; i < n; i++) o.r[i] = a.r[i] + b.r[i];
    if (a.off && b.off) o.off = true;
    return o;
  }
  function capLayers(ls) {
    while (ls.length > MAXLY) {
      let k = 0; while (k < ls.length - 1 && !!ls[k].off !== !!ls[k + 1].off) k++;
      if (k >= ls.length - 1) break;
      ls = ls.slice(0, k).concat([sumLy(ls[k], ls[k + 1])], ls.slice(k + 2));
    }
    return ls;
  }
  function layerAction(t, k, del) {
    if (rec && rec.t === t) return;
    const ly = t.layers[k]; if (!ly || t.layers.length < 2) return;
    if (del) { snapshot(t); t.layers = t.layers.filter((_, j) => j !== k); setStatus(T('Spur ') + (t.i + 1) + T(': Ebene ') + (k + 1) + T(' gelöscht (↶ holt sie zurück).')); }
    else { ly.off = !ly.off; setStatus(T('Spur ') + (t.i + 1) + T(': Ebene ') + (k + 1) + (ly.off ? T(' stumm.') : T(' wieder an.'))); }
    rebuildMix(t);
    if (t.src) startTrack(t);
    if (ed.t === t) { ed.peaks = null; edInfo(); }
    update();
  }
  function paintLayers(t) {
    if (!t.lyBar) {
      const bar = t.lyBar = document.createElement('div'); bar.className = 'layer-bar'; bar.id = 'layers' + t.i; bar.hidden = true;
      const mini = t.foot.closest('.track').querySelector('.mini'); mini.parentNode.insertBefore(bar, mini.nextSibling);
      let hold = null, held = false;
      const end = () => { clearTimeout(hold); hold = null; bar.querySelectorAll('.hold').forEach(b => b.classList.remove('hold')); };
      bar.addEventListener('pointerdown', e => {
        const b = e.target.closest('button[data-ly]'); if (!b) return;
        held = false; end(); b.classList.add('hold');
        hold = setTimeout(() => { hold = null; held = true; b.classList.remove('hold'); const k = +b.dataset.ly;
          if (window.confirm(T('Ebene ') + (k + 1) + T(' von Spur ') + (t.i + 1) + T(' löschen?'))) layerAction(t, k, true); }, 650);
      });
      ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => bar.addEventListener(n, end));
      bar.addEventListener('contextmenu', e => e.preventDefault());
      bar.addEventListener('click', e => { const b = e.target.closest('button[data-ly]'); if (!b) return; if (held) { held = false; return; } layerAction(t, +b.dataset.ly, false); });
    }
    const n = t.layers.length, show = n >= 2 && !(rec && rec.t === t);
    const sig = show ? t.layers.map(ly => ly.off ? 0 : 1).join('') : '';
    if (t.lySig === sig) return; t.lySig = sig;
    t.lyBar.hidden = !show;
    if (!show) { t.lyBar.innerHTML = ''; return; }
    t.lyBar.innerHTML = '<span>' + T('Ebenen') + '</span>' + t.layers.map((ly, k) => '<button type="button" data-ly="' + k + '" class="' + (ly.off ? 'off' : '') + '" aria-pressed="' + (!ly.off) + '" title="' + T('Antippen = stumm/an · gedrückt halten = löschen') + '">' + (k + 1) + '</button>').join('');
  }

  // ---- v116: Übe-Tempo ----
  const pracSel = $('loopPractice');
  const RATES = [1, 0.9, 0.75, 0.5];
  function pracBufOf(t) { return t.pb && t.pbFor === t.mix && t.pbRate === pracRate && t.pb.length === pracLen(t, pracRate) ? t.pb : null; }
  function toBuf(x) { const mono = x.r === x.l, b = audioCtx.createBuffer(mono ? 1 : 2, x.length, sr); b.copyToChannel(x.l, 0); if (!mono) b.copyToChannel(x.r, 1); return b; }
  async function pracMake(t, r) {
    const mix = t.mix, n = pracLen(t, r);
    const x = await stretchHQ(mix, n, true);
    return { buf: toBuf(x), mix, r };
  }
  // Mix hat sich im Übe-Tempo geändert (Ebene stumm, Rückgängig …): im Hintergrund neu dehnen, dann einsetzen
  function pracNeed(t) {
    if (t.pbJob && t.pbJob.mix === t.mix && t.pbJob.r === pracRate) return;
    const job = t.pbJob = { mix: t.mix, r: pracRate, gen: pracGen };
    pracMake(t, pracRate).then(res => {
      if (t.pbJob === job) t.pbJob = null;
      if (job.gen !== pracGen || res.mix !== t.mix || pracRate !== res.r) return;
      t.pb = res.buf; t.pbFor = res.mix; t.pbRate = res.r;
      if (t.state === 'playing' && !t.src) startTrack(t);
      update();
    });
  }
  function pracDrop() { tracks.forEach(t => { t.pb = null; t.pbFor = null; t.pbJob = null; }); }
  function pracApply(r) {
    // Stelle im Loop beibehalten: verstrichene Original-Bilder seit dem Anker umrechnen
    const now = nowFrame(), running = tracks.filter(t => t.src), e = (now - anchor) * prR();
    pracRate = r; window.__tempoMul = r === 1 ? 1 : prR();
    if (running.length) anchor = now - Math.round(e / prR());
    pausedAt = null;
    running.forEach(t => startTrack(t));
    if (typeof Rhythm.resync === 'function') Rhythm.resync();
    paintPrac(); update();
  }
  function pracOff(quiet) {
    pracGen++; pracBusy = false;
    if (pracRate !== 1) pracApply(1);
    pracDrop(); paintPrac();
  }
  async function setPractice(v) {
    v = RATES.includes(v) ? v : 1;
    if (pracBusy) { paintPrac(); return false; }
    if (v === pracRate) { paintPrac(); return true; }
    if (rec) { setStatus(T('Erst die Aufnahme beenden, dann das Übe-Tempo ändern.')); paintPrac(); return false; }
    if (v === 1) { pracOff(); setStatus(T('Übe-Tempo 100 % – alles wieder im Original.')); return true; }
    if (!anyContent()) { setStatus(T('Erst einen Loop aufnehmen oder laden – dann spielt „Übe-Tempo“ ihn langsamer ab.')); paintPrac(); return false; }
    ensureAudio(); sr = audioCtx.sampleRate;
    if (ed.t) closeEditor();
    try { localStorage.setItem('3nps-prac-last', String(v)); } catch (e) {}
    const gen = ++pracGen; pracBusy = true; paintPrac();
    setStatus(T('Übe-Tempo ') + Math.round(v * 100) + T(' % wird vorbereitet …'));
    const res = [];
    for (const t of tracks) { if (t.L) res.push([t, await pracMake(t, v)]); if (gen !== pracGen) return false; }
    pracBusy = false;
    if (rec || res.some(([t, x]) => x.mix !== t.mix)) { paintPrac(); setStatus(T('Übe-Tempo abgebrochen – die Spuren haben sich geändert.')); return false; }
    pracDrop();
    res.forEach(([t, x]) => { t.pb = x.buf; t.pbFor = x.mix; t.pbRate = v; });
    pracApply(v);
    setStatus(T('Übe-Tempo ') + Math.round(v * 100) + T(' %: alle Spuren langsamer, gleiche Tonhöhe. Drums und Drone folgen. Aufnehmen erst wieder bei 100 %.'));
    return true;
  }
  function paintPrac() {
    pracSel.value = String(Math.round(pracRate * 100));
    pracSel.disabled = pracBusy;
    pracSel.classList.toggle('on', pracRate !== 1);
  }
  pracSel.addEventListener('change', () => { setPractice(parseInt(pracSel.value) / 100); });
  const pracLast = () => { let v = 0.75; try { v = parseFloat(localStorage.getItem('3nps-prac-last')) || 0.75; } catch (e) {} return RATES.includes(v) && v !== 1 ? v : 0.75; };
  function pracToggle() { return setPractice(pracRate === 1 ? pracLast() : 1); }
  function pracNext() { return setPractice(RATES[(RATES.indexOf(pracRate) + 1) % RATES.length]); }

  // ---- v116: Stimmgerät (YIN aus pitch.js, eigener Abgriff am Eingang, läuft nur bei offener Anzeige) ----
  const tunerDlg = $('tunerDlg'), tunerBtn = $('loopTunerBtn');
  const NOTE = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const tn = { on: false, an: null, buf: null, timer: 0, a4: 440, fs: [], midi: -1, quiet: 0 };
  { const v = parseInt(loadPref('3nps-tuner-a4', '440')); tn.a4 = v >= 430 && v <= 450 ? v : 440; }
  function tunerAn() {
    if (!micReady || !micSource) return null;
    if (!tn.an) { tn.an = audioCtx.createAnalyser(); tn.an.fftSize = 4096; tn.an.smoothingTimeConstant = 0; try { micSource.connect(tn.an); tn.an.connect(sinkNode); } catch (e) {} }
    return tn.an;
  }
  function tunerRelease() { if (tn.an) { try { if (micSource) micSource.disconnect(tn.an); tn.an.disconnect(); } catch (e) {} tn.an = null; } }
  // Erkennung (auch für Tests direkt aufrufbar): Puffer → { name, oct, midi, cents, f } oder null
  function tunerDetect(x, rate, a4) {
    if (typeof Pitch === 'undefined') return null;
    const r = Pitch.detect(x, rate, { gate: 0.004, fmin: 50, fmax: 1400, a4: a4 || tn.a4, thr: 0.12 });
    if (!r || r.conf < 0.85) return null;
    const m = 69 + 12 * Math.log2(r.f / (a4 || tn.a4)), midi = Math.round(m);
    return { f: r.f, midi, cents: (m - midi) * 100, name: NOTE[mod(midi, 12)], oct: Math.floor(midi / 12) - 1 };
  }
  function tunerShow(res) {
    const has = !!res, ok = has && Math.abs(res.cents) <= 3;
    tunerDlg.classList.toggle('has-note', has); tunerDlg.classList.toggle('in-tune', ok);
    $('tunerName').textContent = has ? res.name : '–'; $('tunerOct').textContent = has ? String(res.oct) : '';
    const c = has ? Math.max(-50, Math.min(50, res.cents)) : 0;
    $('tunerNeedle').style.left = (50 + c) + '%';
    $('tunerCents').textContent = has ? (res.cents > 0.5 ? '+' : '') + Math.round(res.cents) + ' ct' : '– ct';
    $('tunerFreq').textContent = has ? res.f.toFixed(1).replace('.', ',') + ' Hz' : '– Hz';
    $('tunerMsg').textContent = !has ? T(tn.msg || 'Spiel eine Saite an …') : ok ? T('Gestimmt ✓') : res.cents < 0 ? T('zu tief – etwas höher stimmen') : T('zu hoch – etwas tiefer stimmen');
  }
  function tunerTick() {
    if (!tn.on) return;
    const an = tunerAn();
    if (!an) { tn.msg = 'Eingang geschlossen – tippe auf „Eingang öffnen“.'; tunerShow(null); return; }
    if (!tn.buf || tn.buf.length !== an.fftSize) tn.buf = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(tn.buf);
    const r = tunerDetect(tn.buf, audioCtx.sampleRate);
    if (r) {
      tn.quiet = 0;
      if (r.midi !== tn.midi) { tn.midi = r.midi; tn.fs = []; }
      tn.fs.push(r.f); if (tn.fs.length > 5) tn.fs.shift();
      const f = tn.fs.slice().sort((a, b) => a - b)[tn.fs.length >> 1], m = 69 + 12 * Math.log2(f / tn.a4);
      tn.last = { f, midi: r.midi, cents: (m - r.midi) * 100, name: r.name, oct: r.oct };
      tn.msg = ''; tunerShow(tn.last);
    } else if (++tn.quiet >= 10) { tn.midi = -1; tn.fs = []; tn.last = null; tn.msg = ''; tunerShow(null); }
  }
  function showA4() { $('tunerA4v').textContent = tn.a4 + ' Hz'; }
  function setA4(v) { tn.a4 = Math.max(430, Math.min(450, Math.round(v))); savePref('3nps-tuner-a4', String(tn.a4)); showA4(); tn.fs = []; }
  async function tunerOpen() {
    if (tn.on) return true;
    tn.on = true; tn.msg = 'Eingang wird geöffnet …'; tn.midi = -1; tn.fs = []; tn.last = null;
    tunerDlg.hidden = false; tunerBtn.classList.add('active'); tunerBtn.setAttribute('aria-pressed', 'true'); tunerShow(null);
    let ok = false; try { ok = await ensureMic(); } catch (e) { ok = false; }
    if (!tn.on) return false;
    if (!ok) { tn.msg = 'Kein Zugriff auf den Eingang – erlaube das Mikrofon und versuche es nochmal.'; tunerShow(null); return false; }
    tn.msg = ''; tunerShow(null);
    clearInterval(tn.timer); tn.timer = setInterval(tunerTick, 50);
    return true;
  }
  function tunerClose() {
    tn.on = false; clearInterval(tn.timer); tn.timer = 0; tunerRelease(); tn.buf = null;
    tunerDlg.hidden = true; tunerBtn.classList.remove('active'); tunerBtn.setAttribute('aria-pressed', 'false');
  }
  function tunerToggle() { if (tn.on) { tunerClose(); return Promise.resolve(false); } return tunerOpen(); }
  tunerBtn.addEventListener('click', () => tunerToggle());
  $('tunerClose').addEventListener('click', tunerClose);
  tunerDlg.addEventListener('click', e => { if (e.target === tunerDlg) tunerClose(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && tn.on) tunerClose(); });
  $('tunerA4m').addEventListener('click', () => setA4(tn.a4 - 1));
  $('tunerA4p').addEventListener('click', () => setA4(tn.a4 + 1));
  showA4();

  // ---- v117: Amp-Simulation am Eingang (nur aufgebaut, wenn eingeschaltet – sonst exakt der bisherige Signalweg) ----
  // Kette (mono): Gate (Worklet) → Vorfilter → Drive → WaveShaper (4x) → Ausgleich → Bass/Mitte/Höhen → Box (HP 80, Resonanz 2 kHz, TP 5 kHz) → Pegel
  // → Aufnahme (tapNode) und Mithören (direkt an die Ausgabe, ohne Limiter-Vorausschau → keine zusätzliche Latenz)
  const AMP_TYPES = { clean: { k: 1.4, asym: 0, g0: 0.8, g1: 4, hp: 60, comp: 0.9 }, crunch: { k: 3, asym: 0.18, g0: 2, g1: 30, hp: 90, comp: 0.55 }, lead: { k: 6, asym: 0.08, g0: 8, g1: 140, hp: 150, comp: 0.4 } };
  const AMP_PRESETS = {
    clean: { type: 'clean', gate: -80, drive: 3, bass: 5, mid: 5, treble: 6, level: 0 },
    blues: { type: 'crunch', gate: -65, drive: 4, bass: 5, mid: 6.5, treble: 5, level: 0 },
    rock: { type: 'crunch', gate: -58, drive: 7.5, bass: 6, mid: 5.5, treble: 6, level: -2 },
    lead: { type: 'lead', gate: -52, drive: 6, bass: 5, mid: 7, treble: 5.5, level: -3 },
    metal: { type: 'lead', gate: -45, drive: 9, bass: 7, mid: 3, treble: 7, level: -4 }
  };
  const AMP_DEF = Object.assign({ mon: true }, AMP_PRESETS.blues);
  const amp = { on: false, nodes: null, set: Object.assign({}, AMP_DEF), gateOk: false, curves: {} };
  try { const v = JSON.parse(loadPref('3nps-amp', 'null')); if (v && typeof v === 'object') Object.keys(AMP_DEF).forEach(k => { if (v[k] != null && typeof v[k] === typeof AMP_DEF[k]) amp.set[k] = v[k]; }); } catch (e) {}
  if (!AMP_TYPES[amp.set.type]) amp.set.type = 'crunch';
  amp.on = loadPref('3nps-amp-on', '0') === '1';
  function ampCurve(type) {
    if (amp.curves[type]) return amp.curves[type];
    const p = AMP_TYPES[type], n = 4096, c = new Float32Array(n), k = p.k, a = p.asym, t0 = Math.tanh(k * a);
    let mx = 0;
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.tanh(k * (x + a)) - t0; mx = Math.max(mx, Math.abs(c[i])); }
    for (let i = 0; i < n; i++) c[i] /= mx;
    return (amp.curves[type] = c);
  }
  const knobDb = v => (v - 5) * 2.4;                                   // 0…10 → −12…+12 dB
  function ampParams(s) {
    const p = AMP_TYPES[s.type] || AMP_TYPES.crunch;
    return { p, drive: p.g0 * Math.pow(p.g1 / p.g0, Math.max(0, Math.min(10, s.drive)) / 10), bass: knobDb(s.bass), mid: knobDb(s.mid), treble: knobDb(s.treble), out: p.comp * Math.pow(10, s.level / 20), gate: s.gate <= -79.5 ? -100 : s.gate };
  }
  // Kette in einem beliebigen Kontext bauen (live und OfflineAudioContext für Tests/Messung)
  function ampChain(ctx, s, withGate) {
    const q = ampParams(s), mk = (type, f, Q, g) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; if (Q != null) b.Q.value = Q; if (g != null) b.gain.value = g; return b; };
    const n = {};
    n.in = ctx.createGain(); n.in.channelCount = 1; n.in.channelCountMode = 'explicit'; n.in.channelInterpretation = 'speakers';
    n.gate = withGate ? (() => { try { return new AudioWorkletNode(ctx, 'ampgate', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], parameterData: { thr: q.gate } }); } catch (e) { return null; } })() : null;
    n.pre = mk('highpass', q.p.hp, 0.7);
    n.drive = ctx.createGain(); n.drive.gain.value = q.drive;
    n.shp = ctx.createWaveShaper(); n.shp.curve = ampCurve(s.type); n.shp.oversample = '4x';
    n.comp = ctx.createGain(); n.comp.gain.value = 1;
    n.bass = mk('lowshelf', 120, null, q.bass); n.mid = mk('peaking', 700, 0.8, q.mid); n.tre = mk('highshelf', 3000, null, q.treble);
    n.cabHp = mk('highpass', 80, 0.7); n.cabRes = mk('peaking', 2000, 1.2, 3.5); n.cabLp = mk('lowpass', 5000, 0.8); n.cabLp2 = mk('lowpass', 6500, 0.5);
    n.out = ctx.createGain(); n.out.gain.value = q.out;
    const chain = [n.in, n.gate, n.pre, n.drive, n.shp, n.comp, n.bass, n.mid, n.tre, n.cabHp, n.cabRes, n.cabLp, n.cabLp2, n.out].filter(Boolean);
    for (let i = 0; i + 1 < chain.length; i++) chain[i].connect(chain[i + 1]);
    n.list = chain;
    return n;
  }
  function ampApply() {                                              // Regler live übernehmen (ohne Neuaufbau)
    const n = amp.nodes; if (!n) return;
    const s = amp.set, q = ampParams(s), t = audioCtx.currentTime, st = (prm, v) => prm.setTargetAtTime(v, t, 0.015);
    if (n.shp.curve !== ampCurve(s.type)) n.shp.curve = ampCurve(s.type);
    st(n.pre.frequency, q.p.hp); st(n.drive.gain, q.drive); st(n.bass.gain, q.bass); st(n.mid.gain, q.mid); st(n.tre.gain, q.treble); st(n.out.gain, q.out);
    if (n.gate) { const g = n.gate.parameters.get('thr'); if (g) g.setValueAtTime(q.gate, t); }
    if (n.mon) st(n.mon.gain, s.mon ? 1 : 0);
  }
  function ampTear() {
    const n = amp.nodes; if (!n) return; amp.nodes = null;
    try { if (micSource) micSource.disconnect(n.in); } catch (e) {}
    n.list.concat([n.mon]).forEach(x => { try { x && x.disconnect(); } catch (e) {} });
  }
  // Eingang verdrahten: Amp an → micSource → Kette → tapNode (+ Mithören); aus → micSource → tapNode (wie bisher)
  function ampWire() {
    if (!micSource || !tapNode) { if (!amp.on) ampTear(); return; }
    if (amp.on && !amp.nodes) {
      const n = ampChain(audioCtx, amp.set, amp.gateOk);
      n.mon = audioCtx.createGain(); n.mon.gain.value = amp.set.mon ? 1 : 0;
      n.out.connect(tapNode); n.out.connect(n.mon); n.mon.connect(audioCtx.destination);
      try { micSource.disconnect(tapNode); } catch (e) {}
      micSource.connect(n.in); amp.nodes = n;
    } else if (!amp.on && amp.nodes) {
      ampTear();
      try { micSource.disconnect(tapNode); } catch (e) {}
      micSource.connect(tapNode);
    }
  }
  const ampBtn = $('loopAmpBtn'), ampSet = $('loopAmpSet'), ampPanel = $('ampPanel');
  const AMP_UI = { gate: 'ampGate', drive: 'ampDrive', bass: 'ampBass', mid: 'ampMid', treble: 'ampTreble', level: 'ampLevel' };
  const nf1 = v => (Math.round(v * 10) / 10).toFixed(1).replace('.', window.__lang === 'en' ? '.' : ',');
  function paintAmp() {
    ampBtn.classList.toggle('active', amp.on); ampBtn.setAttribute('aria-pressed', String(amp.on));
    ampBtn.textContent = amp.on ? '● Amp' : 'Amp';
    const s = amp.set;
    $('ampType').value = s.type; $('ampMon').checked = !!s.mon;
    Object.keys(AMP_UI).forEach(k => { $(AMP_UI[k]).value = s[k]; });
    $('ampGateV').textContent = s.gate <= -79.5 ? T('aus') : Math.round(s.gate) + ' dB';
    $('ampDriveV').textContent = nf1(s.drive); $('ampBassV').textContent = nf1(s.bass); $('ampMidV').textContent = nf1(s.mid); $('ampTrebleV').textContent = nf1(s.treble);
    $('ampLevelV').textContent = (s.level > 0 ? '+' : '') + Math.round(s.level) + ' dB';
    const pr = Object.keys(AMP_PRESETS).find(k => Object.keys(AMP_PRESETS[k]).every(x => AMP_PRESETS[k][x] === s[x]));
    $('ampPreset').value = pr || '';
  }
  const ampSave = () => savePref('3nps-amp', JSON.stringify(amp.set));
  async function setAmp(on) {
    on = !!on;
    if (on === amp.on) { paintAmp(); return true; }
    if (rec) { setStatus(T('Erst die Aufnahme beenden, dann den Amp umschalten.')); paintAmp(); return false; }
    amp.on = on; savePref('3nps-amp-on', on ? '1' : '0'); ev(on ? 'Amp an' : 'Amp aus');
    paintAmp();
    if (on && !micReady) { let ok = false; try { ok = await ensureMic(); } catch (e) {} if (!ok) return false; }
    ampWire();
    setStatus(on ? T('Amp an: Mithören und Aufnahme gehen durch die Amp-Simulation. Direct-Monitor am Interface ausschalten, sonst hörst du die Gitarre doppelt.') : T('Amp aus: Eingang wieder unbearbeitet.'));
    return true;
  }
  ampBtn.addEventListener('click', () => setAmp(!amp.on));
  ampSet.addEventListener('click', () => { ampPanel.hidden = !ampPanel.hidden; ampSet.setAttribute('aria-expanded', String(!ampPanel.hidden)); ampSet.textContent = ampPanel.hidden ? '▾' : '▴'; savePref('3nps-amp-panel', ampPanel.hidden ? '0' : '1'); });
  if (loadPref('3nps-amp-panel', '0') === '1') { ampPanel.hidden = false; ampSet.textContent = '▴'; ampSet.setAttribute('aria-expanded', 'true'); }
  Object.keys(AMP_UI).forEach(k => $(AMP_UI[k]).addEventListener('input', e => { amp.set[k] = parseFloat(e.target.value); ampSave(); paintAmp(); ampApply(); }));
  $('ampType').addEventListener('change', e => { amp.set.type = AMP_TYPES[e.target.value] ? e.target.value : 'crunch'; ampSave(); paintAmp(); ampApply(); });
  $('ampMon').addEventListener('change', e => { amp.set.mon = e.target.checked; ampSave(); ampApply(); });
  $('ampPreset').addEventListener('change', e => { const p = AMP_PRESETS[e.target.value]; if (!p) return; Object.assign(amp.set, p); ampSave(); paintAmp(); ampApply(); });
  paintAmp();
  // Messung ohne Eingang (Test): Signal x (mono) mit Einstellung s durch die Kette rechnen
  async function ampRender(x, rate, s) {
    const ctx = new OfflineAudioContext(1, x.length, rate), b = ctx.createBuffer(1, x.length, rate); b.copyToChannel(x, 0);
    const src = ctx.createBufferSource(); src.buffer = b;
    const n = ampChain(ctx, Object.assign({}, AMP_DEF, s || amp.set), false); src.connect(n.in); n.out.connect(ctx.destination); src.start();
    return (await ctx.startRendering()).getChannelData(0);
  }

  // ---- EQ je Spur (v99: 9 Bänder, Art Channel EQ) (aufklappbar unter den Reglern) ----
  tracks.forEach(t => {
    let v = null; try { v = JSON.parse(loadPref('3nps-eq2-' + t.i, 'null')) || JSON.parse(loadPref('3nps-eq' + t.i, 'null')); } catch (e) {}
    t.eqVals = EQ7.norm(v); t.eq = null;
    const btn = $('eqb' + t.i), panel = $('eqp' + t.i);
    const eqHost = $('trackEqHost'); if (eqHost) { eqHost.appendChild(panel); panel.dataset.title = (typeof T === 'function' ? T('EQ · Spur ') : 'EQ · Spur ') + (t.i + 1); panel.classList.add('t' + (t.i + 1)); }   // v99: breit unter den Spuren
    t.eqBtn = btn;
    t.eqUi = EQ7.widget(panel, { vals: t.eqVals, presets: EQ7.PRESETS_TRACK, onChange: vals => setTrackEq(t, vals, true), analyser: () => audioCtx ? ensureTrackEq(t).analyser() : null });
    btn.addEventListener('click', () => { panel.hidden = !panel.hidden; btn.setAttribute('aria-expanded', String(!panel.hidden)); btn.classList.toggle('open', !panel.hidden); if (!panel.hidden) t.eqUi.draw(); });
    showEqBtn(t);
  });
  function showEqBtn(t) { const on = !EQ7.isFlat(t.eqVals); t.eqBtn.classList.toggle('on', on); t.eqBtn.textContent = on ? 'EQ ●' : 'EQ'; }
  function ensureTrackEq(t) {
    if (t.eq) return t.eq;
    t.eq = EQ7.chain(audioCtx); t.eq.output.connect(ensureMasterBus()); t.eq.set(t.eqVals);
    connectTrackFx(t);
    return t.eq;
  }
  function setTrackEq(t, vals, fromUi) {
    t.eqVals = EQ7.norm(vals);
    if (t.eq) t.eq.set(t.eqVals, true);
    if (!fromUi) t.eqUi.set(t.eqVals);
    savePref('3nps-eq' + t.i, JSON.stringify(EQ7.legacy(t.eqVals))); savePref('3nps-eq2-' + t.i, JSON.stringify(t.eqVals)); showEqBtn(t); markDirty();
  }

  // ---- v105: Hall und Echo je Spur (gemeinsame Busse wie im Studio; Anteil je Spur, Art/Länge für alle) ----
  const FX_ROOMS = { room: ['Raum', 0.9, 0.55], hall: ['Halle', 2.2, 0.45], plate: ['Platte (hell)', 1.6, 0.85], cathedral: ['Kathedrale', 4.5, 0.35] };
  const FX_NOTES = [[0.25, '1/16'], [0.5, '1/8'], [0.75, '1/8 punktiert'], [1, '1/4'], [1.5, '1/4 punktiert'], [2, '1/2']];
  let fxBusV = { room: 'hall', note: 0.75, fb: 35 };
  try { fxBusV = Object.assign(fxBusV, JSON.parse(loadPref('3nps-fxbus', 'null')) || {}); } catch (e) {}
  if (!FX_ROOMS[fxBusV.room]) fxBusV.room = 'hall';
  let fxBus = null;
  function fxIR(c, room) {
    const [, sec, bright] = FX_ROOMS[room] || FX_ROOMS.hall, n = Math.round(c.sampleRate * sec), b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); let lp = 0, z = 1234567 + ch * 999;
      for (let i = 0; i < n; i++) { z = (z * 16807) % 2147483647; const w = z / 1073741823.5 - 1, t = i / c.sampleRate; lp += (w - lp) * (bright - 0.3 * t / sec); d[i] = lp * Math.pow(1 - i / n, 2.2) * (t < 0.008 ? t / 0.008 : 1) * 0.5; } }
    return b;
  }
  const fxDelaySec = () => Math.min(3.9, 60 / bpm() * fxBusV.note);
  function buildFxBus(c, out) {
    const rev = c.createConvolver(); rev.buffer = fxIR(c, fxBusV.room); const revG = c.createGain(); revG.gain.value = 1; rev.connect(revG); revG.connect(out);
    const dly = c.createDelay(4), fb = c.createGain(), lp = c.createBiquadFilter(), dG = c.createGain(); lp.type = 'lowpass'; lp.frequency.value = 4200;
    dly.delayTime.value = fxDelaySec(); fb.gain.value = fxBusV.fb / 100; dG.gain.value = 0.8;
    dly.connect(lp); lp.connect(fb); fb.connect(dly); lp.connect(dG); dG.connect(out);
    return { rev, dly, fb, revG, dG };
  }
  function ensureFxBus() { if (!fxBus) fxBus = buildFxBus(audioCtx, ensureMasterBus()); return fxBus; }
  // Leistung: Sends hängen nur dann am Hall/Echo, wenn die Spur ihn nutzt (ein Faltungshall ohne Eingang rechnet nicht)
  function connectTrackFx(t) {
    if (!t.eq) return;
    if (!t.sR) { t.sR = audioCtx.createGain(); t.sD = audioCtx.createGain(); t.eq.output.connect(t.sR); t.eq.output.connect(t.sD); t.sRon = t.sDon = false; }
    const off = window.__dev === 'min', fr = off ? 0 : t.fx.rev, fd = off ? 0 : t.fx.dly;   // v142: „Minimal“ – Sends aus, Werte bleiben gespeichert
    t.sR.gain.setTargetAtTime(fr / 100, audioCtx.currentTime, 0.02); t.sD.gain.setTargetAtTime(fd / 100, audioCtx.currentTime, 0.02);
    const wantR = fr > 0, wantD = fd > 0;
    if (wantR !== t.sRon) { if (wantR) t.sR.connect(ensureFxBus().rev); else { const g = t.sR; setTimeout(() => { if (!t.sRon) try { g.disconnect(); } catch (e) {} }, 80); } t.sRon = wantR; }
    if (wantD !== t.sDon) { if (wantD) t.sD.connect(ensureFxBus().dly); else { const g = t.sD; setTimeout(() => { if (!t.sDon) try { g.disconnect(); } catch (e) {} }, 80); } t.sDon = wantD; }
  }
  let fxLastBpm = 0;
  setInterval(() => { if (fxBus && Math.abs(bpm() - fxLastBpm) > 0.01) { fxLastBpm = bpm(); fxBus.dly.delayTime.setTargetAtTime(fxDelaySec(), audioCtx.currentTime, 0.05); } }, 500);
  function fxSetBus(v) {
    const roomChanged = v.room && v.room !== fxBusV.room; Object.assign(fxBusV, v); savePref('3nps-fxbus', JSON.stringify(fxBusV));
    if (fxBus) { if (roomChanged) fxBus.rev.buffer = fxIR(audioCtx, fxBusV.room); fxBus.fb.gain.setTargetAtTime(fxBusV.fb / 100, audioCtx.currentTime, 0.03); fxBus.dly.delayTime.setTargetAtTime(fxDelaySec(), audioCtx.currentTime, 0.05); }
    tracks.forEach(paintFx); markDirty();
  }
  function setTrackFx(t, v, fromUi) {
    t.fx = { rev: Math.max(0, Math.min(100, Math.round(+v.rev || 0))), dly: Math.max(0, Math.min(100, Math.round(+v.dly || 0))) };
    if (t.eq) connectTrackFx(t);
    savePref('3nps-fx-' + t.i, JSON.stringify(t.fx)); paintFx(t); if (!fromUi || fromUi === 'end') markDirty();
  }
  function paintFx(t) {
    if (!t.fxBtn) return; const on = t.fx.rev > 0 || t.fx.dly > 0;
    t.fxBtn.classList.toggle('on', on); t.fxBtn.textContent = on ? T('Hall/Echo') + ' ●' : T('Hall/Echo');
    const p = t.fxPanel; if (!p) return;
    p.querySelector('.fx-rev').value = t.fx.rev; p.querySelector('.fx-revv').textContent = t.fx.rev + ' %';
    p.querySelector('.fx-dly').value = t.fx.dly; p.querySelector('.fx-dlyv').textContent = t.fx.dly + ' %';
    p.querySelector('.fx-room').value = fxBusV.room; p.querySelector('.fx-note').value = String(fxBusV.note);
    p.querySelector('.fx-fb').value = fxBusV.fb; p.querySelector('.fx-fbv').textContent = fxBusV.fb + ' %';
  }
  tracks.forEach(t => {
    let v = null; try { v = JSON.parse(loadPref('3nps-fx-' + t.i, 'null')); } catch (e) {}
    t.fx = { rev: v && +v.rev || 0, dly: v && +v.dly || 0 };
    const eqb = $('eqb' + t.i); if (!eqb) return;
    const btn = document.createElement('button'); btn.className = 'eq-btn fx-btn'; btn.id = 'fxb' + t.i; btn.setAttribute('aria-expanded', 'false'); btn.title = T('Hall und Echo für Spur ') + (t.i + 1);
    eqb.insertAdjacentElement('afterend', btn); t.fxBtn = btn;
    const p = document.createElement('div'); p.className = 'eq-panel fx-panel t' + (t.i + 1); p.id = 'fxp' + t.i; p.hidden = true; p.dataset.title = T('Hall/Echo · Spur ') + (t.i + 1);
    p.innerHTML = '<div class="fx-grid">' +
      '<label><span>' + T('Hall') + '</span><input type="range" class="fx-rev" min="0" max="100" step="1" aria-label="' + T('Hall-Anteil') + '"><b class="fx-revv"></b></label>' +
      '<label><span>' + T('Echo') + '</span><input type="range" class="fx-dly" min="0" max="100" step="1" aria-label="' + T('Echo-Anteil') + '"><b class="fx-dlyv"></b></label>' +
      '<label><span>' + T('Raum') + '</span><select class="fx-room">' + Object.entries(FX_ROOMS).map(([k, r]) => '<option value="' + k + '">' + T(r[0]) + '</option>').join('') + '</select></label>' +
      '<label><span>' + T('Echo-Abstand') + '</span><select class="fx-note">' + FX_NOTES.map(([v, n]) => '<option value="' + v + '">' + T(n) + '</option>').join('') + '</select></label>' +
      '<label><span>' + T('Wiederholungen') + '</span><input type="range" class="fx-fb" min="0" max="85" step="1" aria-label="' + T('Wiederholungen') + '"><b class="fx-fbv"></b></label>' +
      '</div><p class="fx-note-t">' + T('Raum, Echo-Abstand und Wiederholungen gelten für alle Spuren; das Echo läuft im Tempo.') + '</p>';
    const host = $('trackEqHost'); (host || eqb.parentNode).appendChild(p); t.fxPanel = p;
    p.addEventListener('input', e => { const c = e.target.classList; if (c.contains('fx-rev') || c.contains('fx-dly')) setTrackFx(t, { rev: p.querySelector('.fx-rev').value, dly: p.querySelector('.fx-dly').value }, true); else if (c.contains('fx-fb')) { fxBusV.fb = +e.target.value; if (fxBus) fxBus.fb.gain.setTargetAtTime(fxBusV.fb / 100, audioCtx.currentTime, 0.03); tracks.forEach(paintFx); } });
    p.addEventListener('change', e => { const c = e.target.classList; if (c.contains('fx-room')) fxSetBus({ room: e.target.value }); else if (c.contains('fx-note')) fxSetBus({ note: +e.target.value }); else if (c.contains('fx-fb')) fxSetBus({ fb: +e.target.value }); else setTrackFx(t, t.fx, 'end'); });
    btn.addEventListener('click', () => { p.hidden = !p.hidden; btn.setAttribute('aria-expanded', String(!p.hidden)); btn.classList.toggle('open', !p.hidden); });
    paintFx(t);
  });
  // v107: Name der geladenen Idee an der Spur
  tracks.forEach(t => {
    const nm = t.chB && t.chB.parentNode && t.chB.parentNode.querySelector('.tname');
    if (nm) { t.srcEl = document.createElement('div'); t.srcEl.className = 'tsrc'; nm.closest('.th-name').insertAdjacentElement('afterend', t.srcEl); }   // eigene Zeile unter „Spur n“
  });
  setInterval(() => tracks.forEach(t => { if (!t.L) t.srcName = ''; const v = t.srcName || ''; if (t.srcEl && t.srcEl.textContent !== v) { t.srcEl.textContent = v; t.srcEl.title = v ? T('Geladen aus der Idee ') + '„' + t.srcName + '“' : ''; } }), 700);
  // ---- v124: „Gesang trennen“ je Spur (Spleeter im Worker, erst bei Bedarf geladen) und „Karaoke“ (Begleitung statt Original) ----
  tracks.forEach(t => {
    const sb = t.fxBtn || $('eqb' + t.i); if (!sb) return;   // v148: Anker war der Studio-Knopf
    const b = document.createElement('button'); b.className = 'eq-btn sep-btn'; b.id = 'sepb' + t.i; b.hidden = true; b.textContent = T('Gesang trennen');
    sb.insertAdjacentElement('afterend', b); t.sepB = b;
    b.addEventListener('click', () => { if (karaValid(t)) karaoke(t, !t.kara.on); else sepTrack(t).catch(err => setStatus(T('Gesang trennen ging nicht: ') + (err && err.message || err))); });
  });
  // v143: EQ · Hall/Echo · Gesang trennen in ein Raster zu zweit (44-px-Knöpfe, Spur wird nicht höher)
  tracks.forEach(t => {
    const eqb = $('eqb' + t.i); if (!eqb) return;
    const g = document.createElement('div'); g.className = 'track-btns'; eqb.parentNode.insertBefore(g, eqb);
    ['eqb', 'fxb', 'sepb'].forEach(k => { const b = $(k + t.i); if (b) g.appendChild(b); });
  });
  function karaValid(t) {
    const k = t.kara; if (!k) return false;
    if (t.L !== k.L || !t.layers.length || (t.layers[0] !== k.acc && t.layers[0] !== k.orig)) { t.kara = null; return false; }
    return true;
  }
  function paintSep(t) {
    const b = t.sepB; if (!b) return;
    const hide = !t.L || !!(rec && rec.t === t); if (b.hidden !== hide) b.hidden = hide;
    const k = karaValid(t), on = k && t.kara.on, txt = k ? (on ? T('Karaoke ✓') : T('Karaoke')) : T('Gesang trennen');
    if (b.textContent !== txt) b.textContent = txt;
    b.classList.toggle('active', !!on); if (b.getAttribute('aria-pressed') !== String(!!on)) b.setAttribute('aria-pressed', String(!!on));
    const tt = k ? (on ? T('Spielt die Begleitung ohne Gesang – antippen für das Original') : T('Antippen: Begleitung ohne Gesang spielen')) : T('Gesang und Begleitung trennen (lädt beim ersten Mal einmalig ca. 79 MB)');
    if (b.title !== tt) b.title = tt;
  }
  setInterval(() => tracks.forEach(paintSep), 700);
  // Karaoke an/aus: erste Ebene der Spur durch die Begleitung ersetzen (Überdubs bleiben), läuft ohne Unterbrechung weiter
  function karaoke(t, on) {
    if (!karaValid(t)) return false;
    const k = t.kara; on = !!on; if (k.on === on && t.layers[0] === (on ? k.acc : k.orig)) { paintSep(t); return true; }
    const off0 = !!t.layers[0].off; t.layers[0] = on ? k.acc : k.orig; t.layers[0].off = off0; k.on = on; rebuildMix(t);
    if (t.src) startTrack(t);
    paintSep(t); update();
    setStatus(T('Spur ') + (t.i + 1) + ': ' + (on ? T('Karaoke – Begleitung ohne Gesang.') : T('Original mit Gesang.')));
    document.dispatchEvent(new CustomEvent('karaoke', { detail: { track: t.i, on } }));
    return true;
  }
  // Spur-Ausschnitt wie placeExcerpt (Takt-Anfang start, Länge Ldet, die letzten „pre“ Bilder kommen von vor dem Anfang)
  function segVal(a, start, Ldet, pre, i) {
    if (i >= Ldet) return 0;
    if (i < Ldet - pre) { const p = start + i; return p >= 0 && p < a.length ? a[p] : 0; }
    return a[start - pre + i - (Ldet - pre)];
  }
  function excerptOf(t) {   // passt die erste Ebene unverändert zur Originaldatei? → { start, Ldet, pre }
    const o = t.orig, ly = t.layers[0]; if (!o || !o.data || t.origPos == null || !ly) return null;
    const a = o.data.l || o.data, start = t.origPos, pre = Math.max(0, Math.min(start, Math.round(sr * 0.01))), L = ly.length;
    for (const Ldet of [L, L - 1, L + 1, L - 2, L + 2]) {
      if (Ldet <= pre) continue; let ok = true;
      for (let k = 0; k < 600 && ok; k++) { const i = k < 500 ? Math.floor(k * (L - 1) / 499) : L - 1 - (k - 500); if (i < 0 || i >= L) continue; if (Math.abs(ly.l[i] - segVal(a, start, Ldet, pre, i)) > 1e-6) ok = false; }
      if (ok) return { start, Ldet, pre };
    }
    return null;
  }
  const buildSeg = (x, ex, L) => { const f = a => { const g = new Float32Array(L); for (let i = 0; i < L; i++) g[i] = segVal(a, ex.start, ex.Ldet, ex.pre, i); return g; }; const l = f(x.l); return SP(l, x.r && x.r !== x.l ? f(x.r) : null); };
  async function sepTrack(t, opts) {
    opts = opts || {};
    if (typeof t === 'number') t = tracks[t];
    if (!t || !t.L || !t.layers.length || !window.Sep) return null;
    if (Sep.busy()) { setStatus(T('Es wird schon getrennt …')); return null; }
    if (rec && rec.t === t) return null;
    const ly0 = t.layers[0], L0 = t.L, ex = excerptOf(t);
    // Quelle: die ganze Datei, wenn die Spur sie unverändert abspielt (dann bekommt auch der Gesangstext-Editor die Gesangsspur), sonst die Spur selbst
    const src = ex ? t.orig.data : ly0, name = String((ex && t.orig.name) || t.srcName || (T('Spur ') + (t.i + 1))).replace(/\.[a-z0-9]{2,4}$/i, '');
    setStatus(T('Spur ') + (t.i + 1) + ': ' + T('trenne Gesang und Begleitung …'));
    const res = await Sep.run({ l: src.l || src, r: src.r || null }, sr, { title: T('Gesang trennen') + ' – ' + name });
    if (!res) { setStatus(T('Gesang trennen abgebrochen.')); return null; }
    if (t.layers[0] !== ly0 || t.L !== L0) { setStatus(T('Die Spur hat sich inzwischen geändert – bitte noch einmal trennen.')); return null; }
    const mono = !(src.r && src.r !== src.l);
    const mk = x => mono ? { l: x.l, r: x.l } : x;
    const acc = ex ? buildSeg(mk(res.acc), ex, L0) : SP(res.acc.l, mono ? null : res.acc.r);
    t.kara = { orig: ly0, acc, L: L0, on: false, name, ex };   // v163: ex = Lage in der Datei (für „Mitsingen lernen“: Gesang leiser)
    karaoke(t, true);
    // Gesang auf eine freie Spur (angehalten – mit dem Fußtaster oder ▶ starten)
    let free = null;
    if (opts.vocTrack !== false) {
      free = tracks.find(o => o !== t && !o.L && !(rec && rec.t === o));
      if (free) { const voc = ex ? buildSeg(mk(res.voc), ex, L0) : SP(res.voc.l, mono ? null : res.voc.r); stopSrc(free); free.layers = [voc]; free.L = L0; free.hist = []; rebuildMix(free); free.state = 'stopped'; free.srcName = name + ' · ' + T('Gesang'); }
    }
    // Beide Ergebnisse als Ideen ablegen (für Studio, Teilen, späteres Laden)
    let saved = 0;
    try {
      const now = new Date(), base = { v: 2, ts: now.getTime(), dateStr: now.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }), root: rootSel.value, mode: modeSel.value, bpm: parseFloat($('bpm').value), secs: res.voc.l.length / sr, cat: 'idee' };
      for (const [k, x] of [['voc', res.voc], ['acc', res.acc]]) { await AppDB.put('ideas', Object.assign({ id: newId(), name: name + ' · ' + (k === 'voc' ? T('Gesang') : T('Begleitung')), wav: Sep.wav(mk(x), sr), sep: k }, base)); saved++; }
      document.dispatchEvent(new CustomEvent('ideas-refresh'));
    } catch (e) {}
    // Gesangstext-Editor/Mitsingen: Gesangsspur dieser Datei (statt Moises)
    let vox = false;
    if (ex && window.Sing && Sing.setVoxTrack) { try { vox = await Sing.setVoxTrack(t.i, Sep.wav({ l: res.voc.r && res.voc.r !== res.voc.l ? Float32Array.from(res.voc.l, (v, i) => (v + res.voc.r[i]) * 0.5) : res.voc.l }, sr), name + ' · ' + T('Gesang (in der App getrennt)')); } catch (e) {} }
    setStatus(T('Spur ') + (t.i + 1) + ': ' + T('Gesang getrennt in ') + Math.round(res.ms / 100) / 10 + ' s. ' + T('„Karaoke“ spielt jetzt die Begleitung') + (free ? ', ' + T('der Gesang liegt auf Spur ') + (free.i + 1) : '') + (saved ? '; ' + T('beide als Ideen gespeichert') : '') + '.');
    update();
    return { track: t.i, vocTrack: free ? free.i : null, saved, vox, ms: res.ms, workerMs: res.workerMs, whole: !!ex };
  }
  // Export: Hall/Echo wie gehört dazurechnen – kreisförmig (der Ausklang am Loop-Ende läuft am Anfang weiter, nahtlos)
  async function fxRender(x, fx, srate) {
    if (!fx || (!fx.rev && !fx.dly)) return x;
    const n = x.l.length, tail = Math.round(srate * Math.min(12, (FX_ROOMS[fxBusV.room][1] + 0.3) + (fx.dly ? fxDelaySec() * 8 : 0)));
    const oc = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, n + tail, srate);
    const b = oc.createBuffer(2, n, srate); b.copyToChannel(x.l, 0); b.copyToChannel(x.r || x.l, 1);
    const s = oc.createBufferSource(); s.buffer = b; const bus = buildFxBus(oc, oc.destination), gR = oc.createGain(), gD = oc.createGain(); gR.gain.value = fx.rev / 100; gD.gain.value = fx.dly / 100;
    s.connect(gR); gR.connect(bus.rev); s.connect(gD); gD.connect(bus.dly); s.start(0);
    const w = await oc.startRendering(), wl = w.getChannelData(0), wr = w.getChannelData(1), L = new Float32Array(n), R = new Float32Array(n);
    for (let i = 0; i < n + tail; i++) { const j = i % n; L[j] += wl[i]; R[j] += wr[i]; }
    for (let i = 0; i < n; i++) { L[i] += x.l[i]; R[i] += (x.r || x.l)[i]; }
    return { l: L, r: R, length: n };
  }

  // ---- Drums: gemeinsames Schlagzeug (rhythm.js) läuft im Raster des Loops ----
  const drumsOnF = () => Rhythm.on();
  Rhythm.setGrid(() => (baseL && anyRunning()) ? { anchor: anchor / sr, cycle: (pracRate === 1 ? baseL : pracPB(pracRate)) / sr } : null);
  const barDur = () => 240 / bpm();
  function nextBarFrame() { return Math.round(Rhythm.nextBarTime() * sr); }
  const flashBtn = $('loopFlash');
  // Blitz: aus, bei jedem Takt oder bei jedem Schlag
  const FLASH_LABEL = { off: 'Blitz: aus', bar: 'Blitz: jeder Takt', beat: 'Blitz: jeder Schlag' };
  let flashMode = { '1': 'bar', '0': 'off' }[loadPref('3nps-flash', 'bar')] || loadPref('3nps-flash', 'bar');
  if (!FLASH_LABEL[flashMode]) flashMode = 'bar';
  function showFlash() { flashBtn.classList.toggle('active', flashMode !== 'off'); flashBtn.textContent = FLASH_LABEL[flashMode]; }
  flashBtn.addEventListener('click', () => {
    flashMode = flashMode === 'off' ? 'bar' : flashMode === 'bar' ? 'beat' : 'off';
    savePref('3nps-flash', flashMode); showFlash();
  });
  showFlash();

  // ---- Drone als eigene Spur (nutzt die Drone-Klänge des Programms) ----
  const dBtn = $('laneDrone'), dRoot = $('laneDroneRoot'), dMode = $('laneDroneMode'), dStyleSel = $('laneDroneStyle'),
    dVol = $('laneDroneVol'), dSync = $('laneDroneSync'), dStat = $('laneDroneStatus');
  const mainDroneBtn = $('droneBtn'), mainDroneStyle = $('droneStyle'), mainDroneVol = $('droneVolume');
  dRoot.value = loadPref('3nps-ldrone-root', '');
  dMode.value = loadPref('3nps-ldrone-mode', '');
  dSync.checked = loadPref('3nps-ldrone-sync', '0') === '1';
  dStyleSel.value = mainDroneStyle.value; dVol.value = mainDroneVol.value;
  let droneBusy = 0;
  function syncDrone() {
    dBtn.classList.toggle('active', droneOn);
    dBtn.textContent = droneOn ? 'Drone an' : 'Drone aus';
    dStyleSel.value = mainDroneStyle.value; dVol.value = mainDroneVol.value;
    dStat.textContent = (droneOn ? 'Läuft · ' : 'Aus · ') + droneKeyText() + ' · ' + dStyleSel.selectedOptions[0].text;
    $('panel-looper').classList.toggle('drone-live', droneOn);
  }
  function applyDroneKey() {
    window.droneKeyOverride = (dRoot.value || dMode.value) ? { root: dRoot.value || null, mode: dMode.value || null } : null;
    savePref('3nps-ldrone-root', dRoot.value); savePref('3nps-ldrone-mode', dMode.value);
    if (droneOn) updateDroneFreq();
    syncDrone();
  }
  function setDrone(on) {
    if (on === droneOn) return;
    ensureAudio();
    if (on) startDrone(); else stopDrone();
    syncDrone(); kick();
  }
  dBtn.addEventListener('click', () => {
    const t = performance.now();
    if (t - droneBusy < 350) return;          // versehentlichen Doppeltipp abfangen
    droneBusy = t; setDrone(!droneOn);
  });
  dRoot.addEventListener('change', applyDroneKey);
  dMode.addEventListener('change', applyDroneKey);
  dStyleSel.addEventListener('change', () => { mainDroneStyle.value = dStyleSel.value; mainDroneStyle.dispatchEvent(new Event('change')); syncDrone(); });
  dVol.addEventListener('input', () => { mainDroneVol.value = dVol.value; mainDroneVol.dispatchEvent(new Event('input')); });
  dSync.addEventListener('change', () => savePref('3nps-ldrone-sync', dSync.checked ? '1' : '0'));
  $('laneDroneFromTrack').addEventListener('click', () => {
    const t = tracks.find(x => x.key);
    if (!t) { setStatus('Noch keine Tonart erkannt. Tippe in einer Spur auf ✂ → Tonart bestimmen.'); return; }
    dRoot.value = NOTES[t.key.pc]; dMode.value = t.key.major ? 'Ionisch (Dur)' : 'Äolisch (Moll)';
    applyDroneKey();
    setStatus('Drone folgt jetzt der Tonart von Spur ' + (t.i + 1) + ': ' + Analyzer.label(t.key) + '.');
  });
  new MutationObserver(syncDrone).observe(mainDroneBtn, { attributes: true, childList: true });
  mainDroneVol.addEventListener('input', () => { dVol.value = mainDroneVol.value; });
  mainDroneStyle.addEventListener('change', () => { dStyleSel.value = mainDroneStyle.value; syncDrone(); });
  const ornL = $('laneDroneOrn'), ornM = $('pianoShimmer');
  ornL.checked = ornM.checked;
  ornL.addEventListener('change', () => { ornM.checked = ornL.checked; });
  ornM.addEventListener('change', () => { ornL.checked = ornM.checked; });
  $('root').addEventListener('change', syncDrone); $('mode').addEventListener('change', syncDrone);
  function droneFollow(start) { if (dSync.checked) setDrone(start); }
  applyDroneKey();

  // ---- Live: während des Loopens nichts im Hintergrund (Analyse, Sicherung, mitlaufende Anzeigen) ----
  const liveBtn = $('liveBtn');
  function setLive(v) {
    window.__live = !!v; savePref('3nps-live', v ? '1' : '0'); ev(v ? 'Live an' : 'Live aus');
    if (liveBtn) { liveBtn.setAttribute('aria-pressed', String(!!v)); liveBtn.textContent = v ? '● Live' : 'Live'; }
    document.documentElement.classList.toggle('live', !!v);
    if (!v) {                                           // Nachholen: Analyse der geänderten Spuren, dann Sicherung
      tracks.forEach(t => { if (t.livePend) { t.livePend = false; if (t.L) detectTrackKey(t); } });
      if (livePendSave) { livePendSave = false; markDirty(); }
    }
    kick();
  }
  if (liveBtn) liveBtn.addEventListener('click', () => { setLive(!window.__live); setStatus(window.__live ? 'Live an: keine Analyse, keine Sicherung, ruhige Anzeigen. Beim Ausschalten wird alles nachgeholt.' : 'Live aus: Analyse und Sicherung nachgeholt.'); });
  window.__live = loadPref('3nps-live', '0') === '1'; setTimeout(() => setLive(window.__live), 0);
  // ---- Leistung: „sparsam“ entlastet das iPad (z. B. beim Laden, wenn es warm wird) ----
  const perfEl = $('perfMode');
  perfEl.value = loadPref('3nps-perf', 'auto');
  if (!['auto', 'high', 'lite', 'stable'].includes(perfEl.value)) perfEl.value = 'auto';
  window.__lite = perfEl.value === 'lite';
  let autoLite = false;
  function applyLite(v, why) {
    window.__lite = v;
    if (typeof Rhythm !== 'undefined') Rhythm.setLite(v);
    document.documentElement.classList.toggle('lite', v);
    $('perfInfo').textContent = perfEl.value === 'stable' && !v ? 'Stabil: großer Audio-Puffer (greift nach dem nächsten Start der App) – hilft, wenn die Wiedergabe über ein USB-Gerät ab und zu stockt. Den Gitarrenton hörst du direkt aus dem Verstärker; der Latenz-Ausgleich passt sich beim nächsten „Eingang öffnen“ an.'
      : v ? 'Sparsam aktiv' + (why ? ' – ' + why : '') + '. Ruhigere Anzeige; der größere Audio-Puffer greift nach dem nächsten Start der App. Der Klang bleibt gleich.'
      : 'Sparsam: ruhigere Anzeige und größerer Audio-Puffer (nach einem Neustart der App) – der Klang bleibt gleich, nur die Verzögerung wird etwas größer.';
    kick();
  }
  perfEl.addEventListener('change', () => {
    savePref('3nps-perf', perfEl.value); autoLite = false; applyLite(perfEl.value === 'lite');
    const big = perfEl.value === 'lite' || perfEl.value === 'stable', now = window.__audioHint === 'playback';
    if (audioCtx && big !== now) setStatus('Der Audio-Puffer ändert sich beim nächsten Start der App: App schließen (im App-Umschalter nach oben wischen) und neu öffnen.');
  });
  // Ruckel-Erkennung: viele lange Pausen zwischen den Bildern → automatisch sparsam
  const jank = { last: 0, n: 0, bad: 0, t0: 0 };
  function watchJank(nowMs) {
    if (perfEl.value !== 'auto' || window.__lite) { jank.last = nowMs; jank.t0 = nowMs; jank.n = jank.bad = 0; return; }
    const dt = nowMs - jank.last; jank.last = nowMs;
    if (dt > 400) { jank.t0 = nowMs; jank.n = jank.bad = 0; return; }       // Pause/Tabwechsel nicht zählen
    jank.n++; if (dt > 70) jank.bad++;
    if (nowMs - jank.t0 >= 4000) {
      if (jank.n >= 20 && jank.bad / jank.n >= 0.2) { autoLite = true; applyLite(true, 'automatisch eingeschaltet, weil die Anzeige ruckelte'); setStatus('Das iPad ist gerade ausgelastet – die App läuft jetzt im Sparmodus (Einstellung „Leistung“).'); }
      jank.n = 0; jank.bad = 0; jank.t0 = nowMs;
    }
  }
  setTimeout(() => applyLite(window.__lite), 0);

  // ---- Mikrofon ----
  const monBtn = $('loopMonitor');
  monBtn.addEventListener('click', async () => {
    if (micReady) {
      if (rec) { setStatus('Gerade läuft eine Aufnahme – erst beenden, dann den Eingang schließen.'); return; }
      closeMic(); setStatus('Eingang geschlossen. Die App nimmt nichts mehr auf und hört nicht mehr mit. Zum Öffnen erneut tippen (oder REC).'); return;
    }
    if (await ensureMic()) setStatus('Eingang offen: Die Pegelanzeigen neben den Spuren zeigen jetzt dein Signal. Erneut tippen schließt ihn.');
  });
  // Vom Nutzer geschlossen: kein automatisches Wiederöffnen (Wächter, Rückkehr, Tippen)
  function closeMic() {
    micWanted = false; wasMic = false; autoTries = 0;
    micLost('vom Nutzer');
  }
  // Öffnen läuft höchstens einmal gleichzeitig (Doppeltippen, REC während des Öffnens)
  let micOpening = null, extN = 0, extOwn = false;
  function ensureMic() { extOwn = false; return openMic(); }   // der Looper selbst will den Eingang: bleibt offen, bis der Nutzer ihn schließt
  function openMic() {
    if (micReady) { ensureAudio(); sr = audioCtx.sampleRate; return Promise.resolve(true); }
    if (micOpening) return micOpening;
    micOpening = ensureMicInner().finally(() => { micOpening = null; if (!micReady) { monBtn.textContent = 'Eingang öffnen'; monBtn.disabled = false; } });
    return micOpening;
  }
  // Wartet höchstens ms Millisekunden; danach gilt der Schritt als fehlgeschlagen
  const within = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('Zeitüberschreitung'), { name: 'Timeout' })), ms))]);
  function gum(c, ms) {
    let late = false;
    const p = navigator.mediaDevices.getUserMedia(c).then(s => { if (late) { try { s.getTracks().forEach(tr => tr.stop()); } catch (e) {} } return s; });
    return within(p, ms).catch(e => { if (e && e.name === 'Timeout') late = true; throw e; });
  }
  // v171: Tonmodus des iPads nach dem Schließen zurückstellen – „play-and-record“ blieb sonst stehen und alles spielte weiter leiser (WebKit 236219)
  let sessPrev = null;
  function sessBack() { if (sessPrev == null) return; try { navigator.audioSession.type = sessPrev; } catch (e) {} sessPrev = null; }
  // v171: „Musik lauter“: gleicht die leisere Wiedergabe aus, wirkt nur bei offenem Eingang (Vorgabe aus – mit Kopfhörer wäre ein Zwang zu laut)
  const BOOST = [0, 4, 8]; let boostDb = BOOST.includes(+loadPref('3nps-inboost', '0')) ? +loadPref('3nps-inboost', '0') : 0;
  function applyBoost() {
    const b = $('inBoost'), g = window.masterBoost;
    b.textContent = boostDb ? 'Musik lauter: +' + boostDb + ' dB' : 'Musik lauter: aus'; b.classList.toggle('active', !!boostDb); b.setAttribute('aria-pressed', String(!!boostDb));
    if (!g || !audioCtx) return;
    const on = micReady && boostDb > 0, l = window.masterLimiter, t = audioCtx.currentTime;
    g.gain.setTargetAtTime(on ? Math.pow(10, boostDb / 20) : 1, t, 0.06);
    if (l) { l.ratio.setTargetAtTime(on ? 20 : 12, t, 0.03); l.knee.setTargetAtTime(on ? 0 : 6, t, 0.03); l.attack.setTargetAtTime(on ? 0.001 : 0.003, t, 0.03); l.threshold.setTargetAtTime(on ? -5 : -3, t, 0.03); }   // strenger, damit nichts übersteuert; aus = Werte wie immer
  }
  $('inBoost').addEventListener('click', () => { boostDb = BOOST[(BOOST.indexOf(boostDb) + 1) % BOOST.length]; savePref('3nps-inboost', String(boostDb)); applyBoost(); });
  applyBoost();
  async function ensureMicInner() {
    ensureAudio();
    sr = audioCtx.sampleRate;
    if (micReady) return true;
    monBtn.textContent = 'Öffne …'; monBtn.disabled = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('Dieses Gerät erlaubt hier keine Aufnahme. Öffne die App über das Icon auf dem Home-Bildschirm.');
      return false;
    }
    try {
      if (navigator.audioSession) { try { if (sessPrev == null) sessPrev = navigator.audioSession.type || 'auto'; navigator.audioSession.type = 'play-and-record'; } catch (e) {} }
      try {
        stream = await gum({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: audioCtx.sampleRate } } }, 6000);
      } catch (e1) {
        // Gerät belegt oder Einstellungen passen nicht → einmal mit einfachsten Einstellungen nachfassen
        if (!/^(NotReadableError|AbortError|OverconstrainedError|NotFoundError|ConstraintNotSatisfiedError|TrackStartError|Timeout)$/.test(e1 && e1.name)) throw e1;
        if (audioCtx.state !== 'running') { try { await within(audioCtx.resume(), 1500); } catch (e) {} }
        await new Promise(r => setTimeout(r, 600));
        try { stream = await gum({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }, 6000); }
        catch (e2) { if (e2 && e2.name === 'Timeout') throw e2; stream = await gum({ audio: true }, 6000); }
      }
    } catch (e) {
      const n = (e && e.name) || '';
      lastMicError = n || String(e);
      if (/^(NotAllowedError|SecurityError|PermissionDeniedError)$/.test(n))
        setStatus('Kein Zugriff aufs Mikrofon. Erlaube ihn in den iPad-Einstellungen unter Datenschutz → Mikrofon bzw. für die Website in Safari (aA → Website-Einstellungen → Mikrofon).');
      else if (/^(NotFoundError|OverconstrainedError|ConstraintNotSatisfiedError|DevicesNotFoundError)$/.test(n))
        setStatus('Kein Audio-Eingang gefunden. Ist das Interface (z. B. Spark LIVE) angeschlossen und eingeschaltet? Dann erneut „Eingang öffnen“.');
      else if (n === 'Timeout')
        setStatus('Das iPad hat den Eingang nicht freigegeben (oft direkt nach dem Zurückkehren in die App). Tippe noch einmal auf „Eingang öffnen“.');
      else if (/^(NotReadableError|AbortError|TrackStartError)$/.test(n))
        setStatus('Der Eingang ist gerade belegt – meist von einer anderen Audio-App (z. B. Logic Pro, GarageBand) im Hintergrund. Diese App ganz schließen (im App-Umschalter nach oben wischen) und erneut „Eingang öffnen“.');
      else
        setStatus('Der Eingang ließ sich nicht öffnen (' + (n || 'unbekannt') + '). Tippe erneut auf „Eingang öffnen“; hilft das nicht, die App einmal ganz schließen und neu starten.');
      sessBack(); return false;
    }
    // iPadOS hält Audio nach Anrufen/Siri/anderen Apps manchmal an („interrupted“) → wieder starten
    if (audioCtx.state !== 'running') { try { await within(audioCtx.resume(), 2000); } catch (e) {} }
    stream.getAudioTracks().forEach(tr => tr.addEventListener('ended', () => micLost()));
    micSource = audioCtx.createMediaStreamSource(stream);
    sinkNode = audioCtx.createGain(); sinkNode.gain.value = 0;
    let workletOk = false;
    if (audioCtx.audioWorklet && window.AudioWorkletNode) {
      try {
        const code = `class Tap extends AudioWorkletProcessor{constructor(){super();this.a=new Float32Array(2048);this.b=new Float32Array(2048);this.n=0;this.s=0;}
          flush(){this.port.postMessage({f:this.s,l:this.a.slice(0,this.n),r:this.b.slice(0,this.n)});this.n=0;}
          process(inp){const c=inp[0]&&inp[0][0];if(!c){if(this.n)this.flush();return true;}const d=inp[0][1]||c;
          if(this.n===0)this.s=currentFrame;this.a.set(c,this.n);this.b.set(d,this.n);this.n+=c.length;
          if(this.n+c.length>this.a.length)this.flush();return true;}}
          registerProcessor('tap',Tap);
          class Gate extends AudioWorkletProcessor{static get parameterDescriptors(){return[{name:'thr',defaultValue:-100,minValue:-100,maxValue:0,automationRate:'k-rate'}];}
          constructor(){super();this.e=0;this.g=1;this.h=0;this.o=true;}
          process(inp,out,p){const i=inp[0]&&inp[0][0],o=out[0][0];if(!i){o.fill(0);return true;}const thr=p.thr[0];
          if(thr<=-99){o.set(i);this.g=1;this.o=true;return true;}
          const on=Math.pow(10,thr/20),off=on*0.5,er=Math.exp(-1/(sampleRate*0.02)),ka=1-Math.exp(-1/(sampleRate*0.001)),kr=1-Math.exp(-1/(sampleRate*0.06)),hold=Math.round(sampleRate*0.05);
          let e=this.e,g=this.g,h=this.h,op=this.o;
          for(let n=0;n<i.length;n++){const a=i[n]<0?-i[n]:i[n];e=a>e?a:e*er;if(e>on){op=true;h=hold;}else if(e<off){if(h>0)h--;else op=false;}
          const tg=op?1:0;g+=(tg-g)*(tg>g?ka:kr);o[n]=i[n]*g;}
          this.e=e;this.g=g;this.h=h;this.o=op;return true;}}
          registerProcessor('ampgate',Gate);`;
        const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
        await within(audioCtx.audioWorklet.addModule(url), 4000);   // hängt es, nimmt der Ausweichweg unten
        tapNode = new AudioWorkletNode(audioCtx, 'tap', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit', outputChannelCount: [1] });
        tapNode.port.onmessage = e => handleChunk(e.data.f, SP(e.data.l, e.data.r));
        workletOk = true;
      } catch (e) { workletOk = false; }
      amp.gateOk = workletOk;
    }
    if (!workletOk) {
      // Ausweichweg, falls das Aufnahme-Modul nicht lädt
      tapNode = audioCtx.createScriptProcessor(2048, 2, 1);
      tapNode.onaudioprocess = e => { const ib = e.inputBuffer; handleChunk(Math.round(e.playbackTime * sr) - 2048, SP(new Float32Array(ib.getChannelData(0)), new Float32Array(ib.getChannelData(ib.numberOfChannels > 1 ? 1 : 0)))); };
    }
    amp.nodes = null;                                             // v117: alte Kette gehört zum alten Eingang
    if (!amp.on) micSource.connect(tapNode);
    ampWire();
    tapNode.connect(sinkNode); sinkNode.connect(audioCtx.destination);
    if (extAnalyser) { try { micSource.connect(extAnalyser); extAnalyser.connect(sinkNode); } catch (e) {} }
    if (tn.an) { try { micSource.connect(tn.an); tn.an.connect(sinkNode); } catch (e) {} }   // v116: Stimmgerät ebenso   // Mithören (Solo Finder) nach Neuverbindung weiter versorgen
    {
      const est = ((audioCtx.baseLatency || 0) + (audioCtx.outputLatency || 0)) * 1000 + 15;
      const prev = parseFloat(loadPref('3nps-lat-est', ''));
      // Nur nachziehen, wenn sich die Ursache geändert hat (anderes Eingangsgerät oder anderer Audio-Puffer) –
      // die gemeldete Latenz schwankt sonst von Start zu Start, und die eigene Feineinstellung soll ruhig bleiben.
      let devName = ''; try { devName = (stream.getAudioTracks()[0].label || '').slice(0, 80); } catch (e) {}
      const why = (window.__audioHint || '') + '|' + devName, whyPrev = loadPref('3nps-lat-why', null);
      if (latEl.value === '') {
        latEl.value = Math.min(250, Math.max(10, Math.round(est / 5) * 5));
        savePref('3nps-latency', latEl.value);
      } else if (whyPrev !== null && whyPrev !== why && isFinite(prev) && Math.abs(est - prev) >= 10) {
        // Anderes Gerät oder anderer Audio-Puffer: Ausgleich um die Differenz verschieben (eigene Feineinstellung bleibt)
        const v = Math.min(300, Math.max(0, Math.round((parseInt(latEl.value) + est - prev) / 5) * 5));
        if (v !== parseInt(latEl.value)) {
          latEl.value = v; savePref('3nps-latency', latEl.value);
          setTimeout(() => setStatus('Audio-Gerät oder Puffer hat sich geändert – Latenz-Ausgleich automatisch auf ' + v + ' ms angepasst.'), 1200);
        }
      }
      if (whyPrev === null || whyPrev !== why || !isFinite(prev)) savePref('3nps-lat-est', String(Math.round(est)));
      savePref('3nps-lat-why', why);
    }
    latVal.textContent = latEl.value + ' ms';
    ev('Eingang offen'); micWanted = true; autoTries = 0; micReady = true; perfIn.next = -1; perfIn.n = 0; lastMicError = ''; monBtn.disabled = false;
    try { const st = stream.getAudioTracks()[0].getSettings(); inChans = st.channelCount || 0; } catch (e) { inChans = 0; }
    showInChans();
    $('panel-looper').classList.add('mic-on'); applyBoost();
    monBtn.classList.add('active'); monBtn.textContent = 'Eingang offen';
    kick();
    return true;
  }

  // iPadOS beendet das Mikrofon z. B. beim Sperren oder App-Wechsel – dann beim nächsten Bedarf neu öffnen
  function micLost(reason) {
    if (!micReady) return;
    ev('Eingang zu (' + (reason || 'Gerät beendet') + ')');
    micReady = false;
    ampTear();                                                    // v117
    try { micSource && micSource.disconnect(); tapNode && tapNode.disconnect(); } catch (e) {}
    try { stream && stream.getTracks().forEach(tr => tr.stop()); } catch (e) {}
    micSource = null; tapNode = null; stream = null; stereoSeen = false; showInChans();
    $('panel-looper').classList.remove('mic-on'); sessBack(); applyBoost();
    monBtn.classList.remove('active'); monBtn.textContent = 'Eingang öffnen';
    if (rec) cancelRec();
    if (reason === 'device' || reason === 'vom Nutzer') return;
    setStatus('Der Eingang wurde unterbrochen (z. B. Sperren, Ladekabel, USB-Gerät). Ich öffne ihn neu …');
    // Gleich wieder öffnen (ohne Nachfrage, solange die Erlaubnis gilt); sonst beim nächsten Tippen
    setTimeout(reopenMic, 900);
  }
  const reopenLog = [];
  async function reopenMic(byUser) {
    if (micReady || document.hidden) return;
    const now = Date.now(); while (reopenLog.length && now - reopenLog[0] > 30000) reopenLog.shift();
    // Sperre nur gegen Geräte-Flackern (automatisch, ≥ 3× in 30 s) – nicht beim Zurückkehren oder nach einem Tippen
    if (!byUser && reopenLog.length >= 3) { setStatus('Das Audio-Gerät verbindet sich immer wieder neu. Prüfe Adapter/Kabel, dann „Eingang öffnen“.'); return; }
    if (!byUser) reopenLog.push(now);
    try { if (await openMic()) { setStatus('Eingang wieder offen – das Audio-Gerät wurde neu verbunden.'); return; } } catch (e) {}
    if (lastMicError !== 'Timeout') setStatus('Eingang geschlossen. Tippe auf „Eingang öffnen“ oder REC, um weiterzumachen.');
  }
  // USB-Audio-Gerät oder Ladegerät an-/abgesteckt: Mikrofon neu verbinden, Ton fortsetzen
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => {
      setTimeout(() => {
        if (audioCtx && audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
        if (micReady && stream && stream.getAudioTracks().some(tr => tr.readyState === 'ended' || tr.muted)) { micLost('device'); setTimeout(reopenMic, 600); }
        else showInDev();
      }, 500);
    });
  }
  // Ton vom iPad unterbrochen (Audio-Weg gewechselt): sofort wieder starten, notfalls beim nächsten Tippen
  let ctxHooked = false, needResume = false;
  function hookCtx() {
    if (ctxHooked || !audioCtx) return; ctxHooked = true;
    audioCtx.addEventListener('statechange', () => {
      if (audioCtx.state === 'running') { if (needResume) { needResume = false; setStatus('Ton läuft wieder.'); } return; }
      if (document.hidden) return;
      audioCtx.resume().then(() => {}).catch(() => {});
      setTimeout(() => { if (audioCtx.state !== 'running') { needResume = true; setStatus('Der Ton wurde vom iPad unterbrochen (z. B. Ladekabel/USB-Gerät). Tippe einmal auf den Bildschirm, um weiterzumachen.'); } }, 400);
    });
  }
  setInterval(hookCtx, 1000);
  // Erstes Tippen nach einer Unterbrechung: Ton fortsetzen und – war der Eingang offen – ihn gleich wieder öffnen
  ['pointerdown', 'keydown'].forEach(evn => window.addEventListener(evn, () => {
    if (audioCtx && audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    if ((wasMic || micWanted) && !micReady && !micOpening && !document.hidden) { autoTries = 0; setTimeout(() => reopenMic(true), 50); }
  }, true));
  let wasMic = false;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { wasMic = micReady; return; }
    if (!audioCtx) return;
    if (audioCtx.state !== 'running') audioCtx.resume().catch(() => {});
    ev('App vorne, Ton ' + audioCtx.state);
    if (micReady && stream && stream.getAudioTracks().every(tr => tr.readyState === 'ended')) micLost();
    else if (!micReady && wasMic) setTimeout(() => reopenMic(true), 500);
    // Läuft der Ton nach 1,5 s noch nicht: klar sagen, dass ein Tippen ihn wieder startet
    setTimeout(() => { if (audioCtx.state !== 'running') { needResume = true; setStatus('Willkommen zurück – tippe einmal auf den Bildschirm, dann läuft der Ton weiter.'); } }, 1500);
  });

  // Eingang: Stereo erkennen (unterschiedliche Kanäle) und anzeigen
  let inChans = 0, stereoSeen = false;
  // Welches Gerät liefert den Eingang (z. B. Spark LIVE, USB-Interface, iPad-Mikrofon, Bluetooth)
  function devKind(lab) {
    const l = (lab || '').toLowerCase();
    if (/bluetooth|airpods|beats|hands-?free|headset|\bbt\b/.test(l)) return 'Bluetooth';
    if (/usb|interface|spark|boss|katana|reactor|irig|focusrite|scarlett|audient|motu|steinberg|presonus|zoom|line ?6|helix|tonex|nux|positive grid|fender|yamaha|roland/.test(l)) return 'USB';
    if (/^(default|standard)\b|ipad|iphone|eingebaut|built-?in|internes|internal|microphone$|mikrofon$/.test(l)) return 'eingebaut';
    if (/headphone|kopfhörer|line in|lightning/.test(l)) return 'Kabel';
    return '';
  }
  function showInDev() {
    const box = $('inDev'); if (!box) return;
    let lab = '';
    try { const tr = micReady && stream && stream.getAudioTracks()[0]; lab = tr ? (tr.label || '') : ''; } catch (e) {}
    lab = lab.replace(/^(Default|Standard)\s*[-–:]\s*/i, '').trim();
    const k = micReady ? devKind(lab) : '';
    $('inDevName').textContent = !micReady ? 'Kein Eingang offen' : lab || 'Eingang (Name vom System nicht genannt)';
    $('inDevKind').textContent = !micReady ? '' : (k ? k + ' · ' : '') + (stereoSeen ? 'Stereo' : 'Mono');
    box.classList.toggle('on', !!micReady);
    box.title = micReady ? 'Diesen Eingang hat das iPad gewählt. Anderes Gerät: einstecken bzw. in den iPad-Einstellungen wählen, dann „Eingang öffnen“.' : '';
  }
  function showInChans() {
    showInDev();
    const el = $('inChanInfo'); if (!el) return;
    el.textContent = !micReady ? '' : stereoSeen ? '· Stereo L/R' : inChans >= 2 ? '· mono (beide Kanäle gleich)' : '· mono (Grenze von iPadOS)';
    el.classList.toggle('mono', micReady && !stereoSeen);
    el.title = micReady && !stereoSeen && inChans < 2 ? 'Safari und Web-Apps bekommen auf dem iPad nur einen Eingangskanal. Für echte Stereo-Aufnahmen in einer anderen App aufnehmen und die Datei hier laden.' : '';
    const box = $('loopMeterBox'); if (box) box.classList.toggle('st', micReady && stereoSeen);
  }
  // Leistungsanzeige: Lücken im Eingangsstrom und wie spät die Blöcke ankommen (nur Zählen, keine Arbeit)
  const perfIn = { next: -1, gaps: 0, lagMs: 0, lagMax: 0, n: 0 };
  let lastMicError = '';
  // Eingang soll offen sein (vom Nutzer geöffnet): unerwartet zu → von selbst wieder öffnen.
  // Prüft jede Sekunde; ein stummgeschaltetes Mikrofon (iPadOS) zählt nach 1,5 s als zu.
  let micWanted = false, mutedSince = 0, lastAuto = 0, autoTries = 0;
  setInterval(() => {
    if (!micWanted || document.hidden || rec) return;
    const now = Date.now();
    if (micReady && stream) {
      const tr = stream.getAudioTracks()[0];
      if (tr && (tr.readyState === 'ended' || tr.muted)) { if (!mutedSince) mutedSince = now; else if (now - mutedSince > 1500) { mutedSince = 0; micLost(tr.readyState === 'ended' ? 'beendet' : 'stumm geschaltet'); } }
      else mutedSince = 0;
      return;
    }
    // höchstens 2 automatische Versuche, dann wartet die App auf ein Tippen (iPad gibt den Eingang manchmal nur nach Berührung frei)
    if (!micReady && !micOpening && autoTries < 2 && lastMicError !== 'Timeout' && now - lastAuto > 3000) { lastAuto = now; autoTries++; ev('Eingang wird neu geöffnet'); reopenMic(true); }
  }, 1000);
  function handleChunk(startFrame, data) {
    { const len = data.l.length; if (perfIn.next >= 0 && perfIn.n > 25 && startFrame - perfIn.next > 128) perfIn.gaps++; perfIn.next = startFrame + len;
      if (audioCtx) { const lag = (audioCtx.currentTime * sr - perfIn.next) / sr * 1000; perfIn.lagMs = perfIn.lagMs * 0.9 + lag * 0.1; if (lag > perfIn.lagMax) perfIn.lagMax = lag; perfIn.n++; } }
    let pk = 0, pkR = 0; const L = data.l, R = data.r;
    for (let i = 0; i < L.length; i++) { const a = L[i] < 0 ? -L[i] : L[i]; if (a > pk) pk = a; }
    const pkL = pk;
    if (R !== L) {
      let df = 0;
      for (let i = 0; i < R.length; i++) { const a = R[i] < 0 ? -R[i] : R[i]; if (a > pkR) pkR = a; df += Math.abs(L[i] - R[i]); }
      if (pkR > pk) pk = pkR;
      if (!stereoSeen && df / R.length > 1e-4) { stereoSeen = true; showInChans(); }
    } else pkR = pkL;
    level = Math.max(level * 0.85, pk);
    levelL = Math.max(levelL * 0.85, pkL); levelR = Math.max(levelR * 0.85, pkR);
    const m0 = startFrame - latencyFrames();
    if (cap) {
      cap.list.push({ m0, data });
      if (rec && rec.t === cap.t && rec.armed) while (cap.list.length > 2 && cap.list[0].m0 < m0 - sr) cap.list.shift();
      if (cap.until && m0 + data.length >= cap.until) { const c = cap; cap = null; c.onDone(c); }
    }
    hist.push({ m0, data });
    while (hist.length > 1 && hist[0].m0 < m0 - sr * 0.5) hist.shift();
    if (!rec) { kick(); return; }
    if (rec.armed) {
      const thr = threshold() / rec.t.inGain;
      for (let i = 0; i < data.length; i++) {
        if (Math.abs(L[i]) > thr || Math.abs(R[i]) > thr) { trigger(m0 + i); return; }
      }
      kick(); return;
    }
    consume(m0, data);
  }

  function consume(m0, data) {
    if (!rec || rec.armed) return;
    const from = Math.max(0, rec.start - m0);
    let to = data.length, done = false;
    if (rec.end !== null && m0 + to >= rec.end) { to = Math.max(from, rec.end - m0); done = true; }
    if (to > from) {
      const g = rec.t.inGain;
      {
        const c = S(to - from);
        for (let i = from; i < to; i++) { c.l[i - from] = data.l[i] * g; c.r[i - from] = data.r[i] * g; }
        rec.chunks.push(c); rec.n += to - from;
      }
    }
    if (done) finishRec();
    else kick();
  }

  // Aufnahme startet mit dem ersten Ton über dem Schwellwert (mit 20 ms Vorlauf)
  function trigger(mt) {
    rec.armed = false;
    rec.start = mt - Math.round(0.02 * sr);
    applyAutoEnd();
    setStatus('Signal erkannt – Aufnahme läuft.' + (rec.end === null ? ' Tippe zum Beenden.' : ''));
    const h = hist; hist = [];
    for (const c of h) consume(c.m0, c.data);
    update();
  }

  function joinChunks(chunks, n) {
    const out = S(n); let o = 0;
    for (const c of chunks) { const k = Math.min(c.length, n - o); out.l.set(c.l.subarray(0, k), o); out.r.set(c.r.subarray(0, k), o); o += c.length; if (o >= n) break; }
    return out;
  }

  // ---- Spuren abspielen ----
  // ---- Automatische Sicherung der laufenden Sitzung (nach Absturz oder Neuladen wiederherstellbar) ----
  const AUTO_MAX_MB = 60;   // v100: vorher 150 – zwei lange Lieder (≈140 MB) blockierten beim Sichern das iPad (Kopie + Datenbank) für Sekunden; Lieder liegen ja als Datei vor
  let autoTimer = null, autoBusy = false, autoReady = false;
  let livePendSave = false;
  let changeN = 0;   // v107: zählt Änderungen (auch ohne Autosicherung)
  function markDirty() { changeN++; if (!autoReady) return; if (window.__live) { livePendSave = true; return; } clearTimeout(autoTimer); autoTimer = setTimeout(doAutosave, 2500); }
  async function doAutosave() {
    if (typeof AppDB === 'undefined') return;
    if (rec || autoBusy || ed.drag) { markDirty(); return; }
    if (window.__live) { livePendSave = true; return; }
    try {
      autoBusy = true; ev('Sicherung');
      if (!anyContent()) { await AppDB.del('meta', 'autosave'); return; }
      const est = tracks.reduce((a, t) => a + (t.L && t.mix ? t.L * (t.mix.r === t.mix.l ? 1 : 2) * 3 : 0), 0) / 1048576;
      if (est > AUTO_MAX_MB) { if (!doAutosave.told) { doAutosave.told = true; setStatus('Hinweis: Die Spuren sind sehr lang – die automatische Sicherung pausiert. Speichere wichtige Loops unter „Ideen“.'); } return; }
      const sess = getSession();
      const ds = Rhythm.getState(); ds.on = false;
      await AppDB.put('meta', { key: 'autosave', ts: Date.now(), session: sess, drumState: ds, droneState: Object.assign(getDroneState(), { on: false }),
        bpm: bpm(), root: rootSel.value, mode: modeSel.value });
    } catch (e) {} finally { autoBusy = false; }
  }
  function rebuildMix(t) {
    markDirty();
    const on = t.layers.filter(ly => !ly.off);                   // v116: stumm geschaltete Ebenen zählen nicht
    if (on.length === 1 && on[0].length === t.L) { t.mix = on[0]; t.mix._m = null; }
    else {
      const st = on.some(ly => ly.r !== ly.l), m = st ? S(t.L) : SP(new Float32Array(t.L));
      on.forEach(ly => { const a = ly.l, b = ly.r; if (st) for (let i = 0; i < t.L; i++) { m.l[i] += a[i]; m.r[i] += b[i]; } else for (let i = 0; i < t.L; i++) m.l[i] += a[i]; });
      t.mix = m;
    }
    t.peaks = null;
    if (autoReady || t.hist.length) setTimeout(trimHistory, 0);     // nach der Änderung: Verlauf im Speicherbudget halten
  }
  function startTrack(t, at) {
    if (at == null) stopSrc(t);
    else {                                                        // v117: Wechsel genau bei Bild „at“ (Szenen) – alte Quelle endet dort
      const os = t.src, og = t.gain; t.src = null; t.gain = null;
      if (os) { try { os.stop(at / sr); } catch (e) {} }
      const ms = Math.max(0, (at / sr - audioCtx.currentTime) * 1000) + 120;
      setTimeout(() => { try { os && os.disconnect(); og && og.disconnect(); } catch (e) {} }, ms);
    }
    if (!t.L) return;
    if (pracRate !== 1) {                                         // v116: Übe-Tempo – gedehnter Puffer (nur im Speicher, solange benutzt)
      const pb = pracBufOf(t); if (!pb) { pracNeed(t); return; }
      const s = audioCtx.createBufferSource();
      s.buffer = pb; s.loop = true;
      t.gain = audioCtx.createGain(); t.gain.gain.value = parseInt(t.vol.value) / 100;
      s.connect(t.gain); t.gain.connect(ensureTrackEq(t).input);
      const now = at != null ? at : nowFrame();
      if (anchor > now) s.start(anchor / sr, 0);
      else s.start(at != null ? at / sr : audioCtx.currentTime, mod(now - anchor, pb.length) / sr);
      t.src = s; return;
    }
    if (!t.buf || t.bufFor !== t.mix || t.buf.length !== t.L) {
      const mono = t.mix.r === t.mix.l;
      t.buf = null; t.bufFor = null;
      const buf = audioCtx.createBuffer(mono ? 1 : 2, t.L, sr);
      buf.copyToChannel(t.mix.l, 0); if (!mono) buf.copyToChannel(t.mix.r, 1);
      t.buf = buf; t.bufFor = t.mix;
    }
    const s = audioCtx.createBufferSource();
    s.buffer = t.buf; s.loop = true;
    t.gain = audioCtx.createGain(); t.gain.gain.value = parseInt(t.vol.value) / 100;
    s.connect(t.gain); t.gain.connect(ensureTrackEq(t).input);
    const now = at != null ? at : nowFrame();
    if (anchor > now) s.start(anchor / sr, 0);
    else s.start(at != null ? at / sr : audioCtx.currentTime, mod(now - anchor, t.L) / sr);
    t.src = s;
  }
  function stopSrc(t) {
    if (t.src) { try { t.src.stop(); } catch (e) {} t.src.disconnect(); t.src = null; }
    if (t.gain) { const g = t.gain; t.gain = null; setTimeout(() => { try { g.disconnect(); } catch (e) {} }, 50); }
  }

  // ---- Aufnahme ----
  function beginRec(t, kind, start) {
    lastRecI = t.i;
    rec = { t, kind, start, end: null, chunks: [], n: 0, armed: false, Lt: 0,
      bpm0: bpm(), hadRef: countBars() > 0 || drumsOnF() || (typeof isPlaying !== 'undefined' && isPlaying) };
    cap = kind === 'first' ? { t, list: hist.slice(), until: 0, onDone: null } : null;
    t.state = kind === 'overdub' ? 'overdub' : 'recording';
  }
  // Feste Taktzahl gewählt: Aufnahme endet von selbst
  function applyAutoEnd() {
    const nb = selectedBars();
    if (!nb || !rec || rec.kind === 'overdub') return;
    if (rec.kind === 'first') rec.end = rec.start + nb * barFrames();
    else {
      const k = Math.max(1, Math.round(nb * barFrames() / baseL));
      rec.Lt = k * baseL; rec.end = rec.start + rec.Lt;
    }
  }
  function scheduleClick(tm, accent) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = accent ? 1500 : 1000;
    g.gain.setValueAtTime(0.25, tm); g.gain.exponentialRampToValueAtTime(0.001, tm + 0.05);
    o.connect(g); g.connect(ensureMasterBus()); o.start(tm); o.stop(tm + 0.06);
    vEnd(o, [g]);
  }
  // ---- Vorzähler: 1, 2, 4 oder 8 Takte vor Aufnahme bzw. Loop-Start ----
  let countNodes = [], countEnd = 0, countBeats = 0;
  const countBars = () => parseInt(countInEl.value) || 0;
  function cancelCountIn() {
    countNodes.forEach(o => { try { o.stop(); } catch (e) {} });
    countNodes = []; countEnd = 0; countBeats = 0;
  }
  function scheduleCountIn(startFrame, bars) {
    cancelCountIn();
    const bt = beatFrames() / prR();                                  // v116: Vorzähler im Übe-Tempo
    countBeats = bars * 4; countEnd = startFrame + Math.round(countBeats * bt);
    for (let i = 0; i < countBeats; i++) {
      const tm = (startFrame + i * bt) / sr;
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      const bar1 = i % 4 === 0, last = i >= countBeats - 4;
      o.frequency.value = bar1 ? 1600 : (last ? 1150 : 1000);
      g.gain.setValueAtTime(bar1 ? 0.3 : 0.2, tm); g.gain.exponentialRampToValueAtTime(0.001, tm + 0.05);
      o.connect(g); g.connect(ensureMasterBus()); o.start(tm); o.stop(tm + 0.06);
      vEnd(o, [g]);
      countNodes.push(o);
    }
  }
  // Startpunkt für Loop/Aufnahme: mit Drums auf den nächsten Takt, dazu ggf. der Vorzähler
  function startAnchor(kind) {
    const bars = countBars(), use = bars > 0 && (kind === 'rec' || countPlayEl.checked);
    let a = drumsOnF() ? nextBarFrame() : nowFrame() + Math.round(sr * (use ? 0.12 : 0.03));
    if (use) { scheduleCountIn(a, bars); a = countEnd; }
    else cancelCountIn();
    kick();
    return a;
  }

  function startNewRecording(t) {
    if (!baseL) barsRestore();                                        // v135: kein Loop mehr da → vorübergehende Übe-Länge gilt nicht mehr
    const now = nowFrame(), nb = selectedBars();
    const lenTxt = nb ? ' Sie endet nach ' + nb + ' Takt' + (nb === 1 ? '' : 'en') + ' von selbst.' : ' Tippe zum Beenden.';
    if (baseL && !anyRunning()) {
      anchor = trigEl.checked ? (drumsOnF() ? nextBarFrame() : now) : startAnchor('rec');
      tracks.forEach(o => { if (o.L && o !== t) { startTrack(o); o.state = 'playing'; } });
    }
    const kind = baseL ? 'new' : 'first';
    if (trigEl.checked) {
      beginRec(t, kind, Infinity); rec.armed = true; hist = hist.slice(-2);
      setStatus('Spur ' + (t.i + 1) + ' wartet auf dein erstes Signal.' + (nb ? lenTxt : ''));
      return;
    }
    let start = now;
    if (!baseL) start = startAnchor('rec');
    else start = Math.max(now, anchor);
    beginRec(t, kind, start);
    applyAutoEnd();
    const cb = countBars();
    setStatus((start > now + sr * 0.2 ? (cb ? cb + ' Takt' + (cb === 1 ? '' : 'e') + ' Vorzähler – dann nimmt Spur ' + (t.i + 1) + ' auf.' : 'Gleich geht’s los.') : 'Spur ' + (t.i + 1) + ' nimmt auf.') + lenTxt);
  }
  // Beenden per Taster oder Stopp: sofort (bzw. auf den gerade vergangenen Takt/Loopanfang), nie auf ein spätes Ende warten
  function endRec(stopAfter) {
    const now = nowFrame();
    if (rec.armed || now < rec.start) { cancelRec(); setStatus('Abgebrochen.'); return; }
    rec.userEnded = true;
    rec.stopAfter = !!stopAfter;
    if (rec.kind === 'first') {
      let end = now;
      rec.pressEnd = now;
      if (selectedBars() || (snapEl.checked && rec.hadRef)) {
        const bar = barFrames();
        end = rec.start + Math.max(1, Math.round((now - rec.start) / bar)) * bar;
        if (rec.end !== null) end = Math.min(end, rec.end);
      }
      if (end - rec.start < sr * 0.25) { cancelRec(); setStatus('Zu kurz – nochmal aufnehmen.'); return; }
      rec.end = end;
      setStatus(end > now + sr * 0.05 ? 'Spiel bis zum Taktende weiter …' : 'Schließe Aufnahme ab …');
    } else if (rec.kind === 'new') {
      const c = (now - anchor) / baseL, b = anchor + Math.floor(c) * baseL;
      let end = (now - b < baseL * 0.25 && b > rec.start + sr * 0.25) ? b : now;
      if (rec.end !== null) end = Math.min(end, rec.end);
      rec.end = end;
      rec.Lt = Math.max(1, Math.ceil((end - rec.start) / baseL - 1e-6)) * baseL;
      setStatus('Schließe Aufnahme ab …');
    } else {
      rec.end = now;
      setStatus('Schließe Overdub ab …');
    }
    update();
  }
  function finishRec() {
    const r = rec; rec = null; const t = r.t;
    if (r.kind === 'first') {
      t.L = r.end - r.start;
      t.layers = [monoIfSame(joinChunks(r.chunks, t.L))];
      baseL = t.L; anchor = r.end; t.hist = []; t.orig = null; t.origPos = null;
      if (cap && cap.t === t && snapEl.checked) {
        r.provLayer = t.layers[0];
        cap.until = r.end + Math.round(1.5 * sr);
        cap.onDone = c => refineFirst(t, r, c).catch(e => console.warn(e)).then(() => leadFix(t));
      } else { cap = null; setTimeout(() => leadFix(t), 0); }
    } else if (r.kind === 'new') {
      if (r.Lt) t.L = r.Lt;
      else {
        const c0 = Math.floor((r.start - anchor) / baseL), c1 = Math.floor((r.end - 1 - anchor) / baseL);
        t.L = Math.max(1, c1 - c0 + 1) * baseL;
      }
      const raw = monoIfSame(joinChunks(r.chunks, r.n)), mono = raw.r === raw.l, ly = mono ? SP(new Float32Array(t.L)) : S(t.L);
      for (let j = 0; j < raw.length; j++) { const k = mod(r.start + j - anchor, t.L); ly.l[k] += raw.l[j]; if (!mono) ly.r[k] += raw.r[j]; }
      t.layers = [ly]; t.hist = []; t.orig = null;
    } else {
      // v116: Overdub als eigene Ebene (einzeln stumm schaltbar/löschbar); der Mix wird daraus neu gebaut
      snapshot(t);
      const raw = monoIfSame(joinChunks(r.chunks, r.n)), mono = raw.r === raw.l, out = mono ? SP(new Float32Array(t.L)) : S(t.L);
      for (let j = 0; j < raw.length; j++) { const k = mod(r.start + j - anchor, t.L); out.l[k] += raw.l[j]; if (!mono) out.r[k] += raw.r[j]; }
      t.layers = capLayers(t.layers.concat([out]));
    }
    rebuildMix(t); ev('Aufnahme Ende Spur ' + (t.i + 1));
    const al = r.kind === 'new' ? alignNewTake(t) : '';
    // Live: nach eigenen Aufnahmen nichts analysieren (wird beim Ausschalten nachgeholt); Laden wertet immer sofort aus
    if (window.__live || devMin()) t.livePend = true; else detectTrackKey(t);   // v142: in „Minimal“ ebenfalls nachgeholt
    if (r.stopAfter) {
      stopSrc(t); t.state = 'stopped';
      setStatus('Spur ' + (t.i + 1) + ' aufgenommen und gestoppt. Tippe auf Play zum Abspielen.' + al);
    } else {
      startTrack(t);
      t.state = 'playing';
      setStatus(r.kind === 'overdub' ? 'Spur ' + (t.i + 1) + ': Overdub hinzugefügt.' : 'Spur ' + (t.i + 1) + ' läuft. Nochmal tippen für ein Overdub.' + al);
    }
    update();
  }
  // Erste Aufnahme eintakten: Tempo und Takt-Eins aus dem Gespielten bestimmen, Loop auf ganze Takte legen
  async function refineFirst(t, r, c) {
    const pre = Math.round(0.6 * sr), from = r.start - pre, to = c.until, g = t.inGain;
    const xs0 = S(to - from);
    for (const ch of c.list) {
      const a = Math.max(ch.m0, from), b = Math.min(ch.m0 + ch.data.length, to), dl = ch.data.l, dr = ch.data.r;
      for (let i = a; i < b; i++) { xs0.l[i - from] = dl[i - ch.m0] * g; xs0.r[i - from] = dr[i - ch.m0] * g; }
    }
    const xs = monoIfSame(xs0);
    const x = monoOf(xs);
    const stillSame = () => t.layers.length === 1 && t.layers[0] === r.provLayer && !(rec && rec.t === t);
    const rawLen = (r.pressEnd && !selectedBars() ? r.pressEnd : r.end) - r.start;
    const B = r.bpm0, ref = r.hadRef;
    let T = null, startF = r.start, how = '', precise = false;
    if (rawLen / sr >= 3.2) {
      // Analyse nur über das Gespielte plus kurzen Nachlauf; der längere Nachlauf dient nur dem Feinabgleich der Länge
      const aEnd = Math.min(xs.length, r.end + Math.round(0.7 * sr) - from);
      const beat = await Analyzer.beat(chans(xs).map(a => a.subarray(0, aEnd)), sr, { hintBpm: B, hintStrong: ref });
      window.__rf = { beat: beat && { bpm: beat.bpm, conf: beat.confidence, alt: beat.alternatives }, rawLen: rawLen / sr };
      if (!stillSame()) { window.__rf.why = 'changed'; return; }
      if (beat && beat.confidence > 2.2) {
        let cands = [beat.bpm, beat.bpm * 2, beat.bpm / 2].filter(v => v >= 40 && v <= 240);
        if (ref) {
          const best = cands.reduce((a, b) => Math.abs(Math.log(b / B)) < Math.abs(Math.log(a / B)) ? b : a);
          // Zum Klick/zu den Drums gespielt: deren Tempo ist das Raster (kleine Messabweichungen nicht übernehmen)
          T = Math.abs(best / B - 1) < 0.005 ? B : Math.abs(best / B - 1) < 0.04 ? best : B;
        } else {
          // Oktave mit der saubersten ganzen Taktzahl, bei Gleichstand die erkannte
          // dazu die Alternativen der Analyse und die Triolen-Verwandten (×1,5 / ×⅔) – mit etwas Abschlag
          const pen = new Map(cands.map(v => [v, v === beat.bpm ? 0 : 0.12]));
          const addC = (v, p) => { if (v >= 40 && v <= 240 && ![...pen.keys()].some(u => Math.abs(u / v - 1) < 0.01)) pen.set(v, p); };
          (beat.alternatives || []).forEach(a => { addC(a, 0.15); addC(a * 2, 0.2); addC(a / 2, 0.2); });
          addC(beat.bpm * 1.5, 0.2); addC(beat.bpm * 2 / 3, 0.2);
          cands = [...pen.keys()];
          const err = v => { const nb = rawLen / (240 / v * sr); return Math.abs(nb - Math.max(1, Math.round(nb))) + pen.get(v); };
          T = cands.reduce((a, b) => err(b) < err(a) ? b : a);
          // Takt-Eins: erkannte Eins (oder Schlag) nahe am Tastendruck
          const st = pre / sr, bs = 60 / T, near = (arr) => arr.reduce((m, v) => Math.abs(v - st) < Math.abs(m - st) ? v : m, Infinity);
          let d = near(beat.downbeats || []);
          if (!(Math.abs(d - st) < 0.4 * bs)) d = near(beat.beats || []);
          if (Math.abs(d - st) < 0.4 * bs) startF = from + Math.round(d * sr);
          how = ' (Tempo aus deinem Spiel erkannt)';
        }
        // Raster auf ~1 ms genau vermessen (gleichmäßiges Tempo, Tempo direkt aus der Messung): Länge daraus berechnen
        precise = !!(beat.fine && beat.fine.madMs < 4 && beat.steady && [1, 2, 0.5, 1.5, 2 / 3].some(q => Math.abs(T - beat.bpm * q) < 1e-6));
      }
    } else {
      const lp = await Analyzer.loop(chans(t.mix), sr, { hintBpm: B });
      if (!stillSame()) return;
      if (lp && lp.confidence > 2 && (!ref || Math.abs(lp.bpm / B - 1) < 0.04)) { T = lp.bpm; if (!ref) how = ' (Tempo aus deinem Spiel erkannt)'; }
    }
    if (!T) {
      if (ref) return;                                // dem Klick gefolgt: so lassen
      const nb0 = Math.max(1, Math.round(rawLen / barFrames()));
      T = nb0 * 240 / (rawLen / sr); how = ' (Tempo aus der Loop-Länge)';
    }
    const nbars = Math.max(1, Math.round(rawLen / (240 / T * sr)));
    let L2 = Math.round(nbars * 240 / T * sr);
    // Feinabgleich der Länge: Anschläge am Loopanfang und eine Loop-Länge später sollen deckungsgleich sein
    {
      const D = 16, n = Math.floor(x.length / D), e = new Float32Array(n);
      let acc = 0; const sm = Math.max(1, Math.round(0.003 * sr / D));
      for (let i = 1; i < n; i++) { let v = 0; for (let j = i * D; j < i * D + D && j < x.length; j++) { const d = x[j] - x[j - 1]; v += d < 0 ? -d : d; } acc += (v - acc) / sm; e[i] = acc; }
      const base = Math.round(L2 / D), R = Math.round(Math.max(0.035, 0.007 * L2 / sr) * sr / D);
      const s0e = Math.round((startF - from) / D), beatE = Math.round(60 / T * sr / D), w0 = Math.max(0, s0e - (beatE >> 1)), w1 = Math.min(s0e + beatE * 2, n - base - R - 2);
      const ncc = dl => {
        let ab = 0, aa = 0, bb = 0, ma = 0, mb = 0, c = 0;
        for (let i = w0; i < w1; i++) { const j = i + dl; if (j >= n) return -1; ma += e[i]; mb += e[j]; c++; }
        ma /= c; mb /= c;
        for (let i = w0; i < w1; i++) { const a = e[i] - ma, b = e[i + dl] - mb; ab += a * b; aa += a * a; bb += b * b; }
        return ab / Math.sqrt(aa * bb + 1e-12);
      };
      if (!precise && w1 - w0 >= beatE) {
        const v0 = ncc(base);
        let best = 0, bv = v0;
        for (let d = -R; d <= R; d++) { const v = ncc(base + d); if (v > bv + 1e-4) { bv = v; best = d; } }
        // nur echte Spitzen übernehmen: nicht am Rand des Suchbereichs und deutlich besser als ohne Korrektur
        if (bv > 0.45 && best && Math.abs(best) < R - 1 && bv > v0 + 0.02) L2 += best * D;
        if (window.__rf) Object.assign(window.__rf, { fine: best * D / sr, bv });
      }
    }
    if (window.__rf) Object.assign(window.__rf, { T, precise, L2: L2 / sr, startF: (startF - from) / sr, to: (to - from) / sr });
    if (startF - from < Math.round(0.012 * sr) || startF + L2 > to) { if (startF + L2 > to) { if (window.__rf) window.__rf.why = 'short'; return; } }
    // Loop schneiden: Takt 1 an den Anfang, die 10 ms davor ans Ende (sauberer Übergang)
    const s0 = startF - from, preW = Math.min(s0, Math.round(0.01 * sr));
    const seg = smap(xs, a => { const o = new Float32Array(L2); o.set(a.subarray(s0, s0 + L2 - preW), 0); o.set(a.subarray(s0 - preW, s0), L2 - preW); return o; });
    if (!stillSame()) return;
    const Lold = t.L, wasPlaying = !!t.src, now = nowFrame();
    t.layers = [seg]; t.L = L2; baseL = L2; rebuildMix(t);
    setTempo(nbars * 240 / (L2 / sr));
    const barF = L2 / nbars, downs = []; for (let k = 0; k <= nbars; k++) downs.push(Math.round(s0 + k * barF));
    t.orig = { data: xs, name: 'Aufnahme', downs, bars: nbars, bpm: bpm(), barMed: barF, steady: true, conf: 3, loopFile: true, recorded: true };
    t.origPos = s0; t.origBars = nbars;
    if (wasPlaying) {
      const p = mod(now - anchor, Lold), q = mod(p + (r.start - startF), L2);
      anchor = now - q; startTrack(t);
    }
    if (ed.t === t) { ed.s = 0; ed.e = t.L; fillSrc(); edInfo(); }
    detectTrackKey(t);
    setStatus('Spur ' + (t.i + 1) + ' eingetaktet: ' + nbars + ' Takt' + (nbars === 1 ? '' : 'e') + ' · ' + bpmTxt(bpm()) + ' BPM' + how + '.');
    update();
  }
  function cancelRec() {
    cap = null;
    if (!rec) return;
    if (nowFrame() < rec.start || rec.armed) cancelCountIn();
    const t = rec.t; rec = null;
    t.state = t.L ? (t.src ? 'playing' : 'stopped') : 'empty';
    update();
  }
  function clearTrack(t) {
    if (rec && rec.t === t) rec = null;
    if (cap && cap.t === t) cap = null;
    stopSrc(t);
    t.layers = []; t.L = 0; t.mix = null; t.peaks = null; t.state = 'empty'; t.hist = []; t.key = null; t.orig = null; t.origPos = null; t.buf = null; t.bufFor = null;
    clearTimeout(t.chTimer); t.chords = null; showChords(t); showKey();
    t.pb = null; t.pbFor = null;
    if (!anyContent()) { baseL = 0; pracOff(true); }
    markDirty();
    if (ed.t === t) closeEditor();
    showKey();
    update();
  }
  function applySnap(t, sn) {
    if (sn.bpmv && !others(t).length && Math.abs(sn.bpmv / bpm() - 1) > 1e-5) setTempo(sn.bpmv);   // v100: Tempo mit zurücknehmen
    const os = others(t), sameLen = sn.L === t.L;
    if (sn.offs) sn.layers.forEach((ly, k) => { ly.off = !!sn.offs[k]; });
    t.layers = sn.layers; t.L = sn.L; t.origPos = sn.origPos; t.origBars = sn.origBars; rebuildMix(t);
    if (sn.od && t.orig) Object.assign(t.orig, sn.od);
    if (!os.length || os.every(o => o.L % sn.baseL === 0)) baseL = sn.baseL;
    if (t.src) { if (!os.length && !sameLen) anchor = nowFrame(); startTrack(t); }
  }
  function undoTrack(t) {
    if (rec && rec.t === t) { cancelRec(); setStatus('Aufnahme verworfen.'); return; }
    if (t.hist.length) {
      const sn = t.hist.pop();
      applySnap(t, sn);
      if (ed.t === t) { ed.s = 0; ed.e = t.L; ed.lastOp = null; ed.offMs = 0; edInfo(); fillSrc(); edUR(); }
      detectTrackKey(t);
      setStatus('Spur ' + (t.i + 1) + ': letzter Schritt rückgängig gemacht.');
      update();
    } else if (t.L) { clearTrack(t); setStatus('Spur ' + (t.i + 1) + ' gelöscht.'); }
  }

  // ---- Audiodatei auf eine Spur legen ----
  // Tempo exakt setzen (auch mit Nachkommastelle), Drums und Taktkreis folgen
  function setTempo(v) {
    const el = $('bpm'); el.value = (Math.round(v * 10000) / 10000).toString(); el.dispatchEvent(new Event('input'));
  }
  const bpmTxt = v => (Math.round(v * 10) / 10).toString().replace('.', ',');

  // Gleichmäßige Lautstärke über die ganze Datei (Loop) – Song hat oft Einzählen oder Ausklang
  function evenEnergy(x) {
    const w = Math.max(256, Math.floor(Math.min(1.5 * sr, x.length / 4))), S = Math.floor(x.length / w), r = [];
    if (S < 2) return true;
    for (let k = 0; k < S; k++) { let e = 0; for (let i = k * w; i < (k + 1) * w; i += 4) e += x[i] * x[i]; r.push(Math.sqrt(e / (w / 4))); }
    // letztes Fenster genau am Dateiende
    { let e = 0; for (let i = x.length - w; i < x.length; i += 4) e += x[i] * x[i]; r.push(Math.sqrt(e / (w / 4))); }
    const med = r.slice().sort((a, b) => a - b)[r.length >> 1] || 1e-9;
    return Math.min(...r) / med > 0.25 && r[0] / med > 0.45 && r[r.length - 1] / med > 0.45;
  }
  // Original einer geladenen Datei mit Taktraster (Einsen in Samples, folgt Temposchwankungen)
  function makeOrig(data, name, beatRes, isLoopFile) {
    const toS = t => Math.round(t * sr);
    let downs = (beatRes.downbeats || []).map(toS).filter(v => v >= 0 && v < data.length);
    if (!downs.length) return null;
    const barMed = (() => { if (downs.length < 2) return Math.round(beatRes.beatSec * 4 * sr); const d = []; for (let i = 1; i < downs.length; i++) d.push(downs[i] - downs[i - 1]); d.sort((a, b) => a - b); return d[d.length >> 1]; })();
    // Rasterende: letzte Eins + ein Takt, solange Audio vorhanden
    // v75: Lieder komplett – Takte bis zum Dateiende anhängen (der letzte wird beim Laden mit Stille aufgefüllt),
    // Ausklang und Schlussakkord bleiben erhalten
    // Ende des hörbaren Audios: letzte 50-ms-Stelle über 2,5 % der typischen Taktlautstärke (Rauschen/Stille danach zählt nicht)
    const dm = monoOf(data), win = Math.round(sr * 0.05), rms = (a, e) => { let q = 0, c = 0; for (let j = a; j < e; j += 8) { q += dm[j] * dm[j]; c++; } return Math.sqrt(q / Math.max(1, c)); };
    const br = []; for (let i = 0; i + 1 < downs.length; i++) br.push(rms(downs[i], downs[i + 1]));
    const med = br.length ? br.slice().sort((a, b) => a - b)[br.length >> 1] : rms(0, data.length);
    let audEnd = data.length; while (audEnd > win && rms(audEnd - win, audEnd) < med * 0.025) audEnd -= win;
    let last = downs[downs.length - 1];
    while (last < audEnd - barMed * 0.08) { last += barMed; downs.push(last); }
    // v78: hörbares Intro vor Takt 1 ebenfalls behalten – Takte davor anhängen (der erste wird vorn mit Stille aufgefüllt)
    let audStart = 0; while (audStart + win < downs[0] && rms(audStart, audStart + win) < med * 0.025) audStart += win;
    while (downs[0] > audStart + barMed * 0.08) downs.unshift(downs[0] - barMed);
    const bars = downs.length - 1;
    if (bars < 1) return null;
    const beats = (beatRes.beats || []).map(toS).filter(v => v >= 0 && v < data.length);
    return { data, name, downs, beats, bars, bpm: beatRes.bpm, barMed, steady: beatRes.steady, conf: beatRes.confidence, loopFile: !!isLoopFile };
  }

  // Ausschnitt aus dem Original: ab Takt „from“, „nb“ Takte – exakt von Eins zu Eins geschnitten.
  // Schlag 1 liegt genau auf dem Loopanfang, die 10 ms davor ans Loopende (sauberer Übergang).
  function placeExcerpt(t, from, nb, defer) {   // v100 defer: lange Dehnung dem Aufrufer überlassen (im Hintergrund)
    const o = t.orig, os = others(t);
    from = Math.max(1, Math.min(from, o.bars)); nb = Math.max(1, Math.min(nb, o.bars - from + 1));
    const start = o.downs[from - 1], end = o.downs[from - 1 + nb];
    const Ldet = Math.max(1, end - start), pre = Math.max(0, Math.min(start, Math.round(sr * 0.01)));
    // Anfang darf vor dem Dateianfang liegen (Intro-Takt) – dann vorn Stille
    let seg = smap(o.data, a => { const g = new Float32Array(Ldet), s0 = Math.max(0, start), e0 = Math.min(a.length, start + Ldet - pre); if (e0 > s0) g.set(a.subarray(s0, e0), s0 - start); if (pre) g.set(a.subarray(start - pre, start), Ldet - pre); return g; });
    const exactBpm = 240 * nb / (Ldet / sr);
    const what = nb + ' Takt' + (nb === 1 ? '' : 'e') + (from > 1 ? ' ab Takt ' + from : ' ab Schlag 1') + (from === 1 && nb === o.bars ? (o.loopFile ? ' (Loop-Datei)' : ' (ganze Datei)') : '');
    let L, msg, pend = null;
    if (!os.length) {
      L = Ldet; baseL = L; setTempo(exactBpm);
      msg = what + ' · ' + bpmTxt(exactBpm) + ' BPM.';
    } else {
      // Takte zählen statt Sekunden: nb Takte der Datei = nb Takte im Tempo des Loops (Tempo-Oktave ½/2× mitbedacht)
      const barF = barOf(baseL);
      const opts = [nb, nb * 2, nb % 2 ? 0 : nb / 2].filter(Boolean).map(k => ({ k, Lb: Math.round(k * barF) }));
      const best = opts.reduce((a, b) => Math.abs(Math.log(b.Lb / Ldet)) < Math.abs(Math.log(a.Lb / Ldet)) ? b : a);
      const Lb = best.Lb, ratio = Lb / Ldet;
      const os2 = os.every(o => o.L % Lb === 0) && Lb < baseL && baseL % Lb === 0;
      L = Lb >= baseL ? Math.ceil(Lb / baseL - 1e-6) * baseL : (os2 ? Lb : baseL);
      if (Math.abs(ratio - 1) <= 0.35) {
        if (Math.abs(ratio - 1) > 0.0005) { if (defer && seg.length > sr * 15) pend = { Lb }; else seg = stretch(seg, Lb); }
        if (!pend) seg = padS(seg, L);
        msg = what + (Math.abs(ratio - 1) > 0.002 ? ', ins Tempo des Loops gebracht (' + bpmTxt(exactBpm) + ' → ' + bpmTxt(exactBpm / ratio) + ' BPM, Tonhöhe bleibt)' : ', passt zum Loop') + (L > Lb + 1 ? ' – auf ' + Math.round(L / barF) + ' Takte des Loops aufgefüllt' : '') + '.';
      } else {
        L = Math.max(1, Math.round(Ldet / baseL)) * baseL;
        seg = padS(seg, L);
        msg = what + '. Das Tempo der Datei (' + bpmTxt(exactBpm) + ' BPM) weicht stark vom Loop ab. Nutze „An Loop-Länge anpassen“ oder leere die anderen Spuren.';
      }
    }
    t.origPos = Math.abs(L - Ldet) <= 1 ? start : null;      // Zuordnung Loopanfang → Original (für „Prüfen“)
    t.origBars = nb;
    return { seg, L, msg, pend };
  }

  // Analyse einer geladenen Datei: Loop-Datei (ganze Takte) oder Song mit Taktraster
  async function analyseImport(data, name) {
    const n = data.length, secs = n / sr;
    const beat = await Analyzer.beat(chans(data), sr);
    if (secs <= 40 && (!beat || beat.confidence > 2.5) && evenEnergy(monoOf(data))) {
      const lp = await Analyzer.loop(chans(data), sr);
      // Song-Analyse muss das Tempo bestätigen – bis auf die Oktave
      const sameTempo = lp && (!beat || [1, 2, 0.5].some(q => Math.abs(lp.bpm - beat.bpm * q) / (beat.bpm * q) < 0.012));
      if (lp && lp.isLoop && Math.abs(lp.lenErrMs) < 25 && sameTempo && lp.confidence > 2) {
        const k = Math.round(-lp.downOffsetSec * sr);
        if (Math.abs(k) > sr * 0.003) {           // Takt 1 an den Dateianfang drehen
          const kk = mod(-k, n);
          data = smap(data, a => { const r = new Float32Array(n); r.set(a.subarray(kk), 0); r.set(a.subarray(0, kk), n - kk); return r; });
        }
        const barF = n / lp.bars, downs = [], beats = []; for (let i = 0; i <= lp.bars; i++) downs.push(Math.round(i * barF));
        for (let i = 0; i < lp.bars * 4; i++) beats.push(Math.round(i * barF / 4));
        return { kind: 'loop', lp, orig: { data, name, downs, beats, bars: lp.bars, bpm: lp.bpm, barMed: barF, steady: true, conf: lp.confidence, loopFile: true } };
      }
    }
    if (beat && beat.confidence > 2.5) {
      const o = makeOrig(data, name, beat, false);
      if (o) { if (beat.alternatives && beat.alternatives.length) o.alts = beat.alternatives; return { kind: 'song', beat, orig: o }; }
    }
    return { kind: 'none', data };
  }

  // Vor dem Laden fragen: ganze Datei oder Ausschnitt (Analyse läuft schon im Hintergrund)
  function askImport(t, name, secs, anaP, preBpm, hasLyrics) {
    const dlg = $('impDlg'), from = $('impFrom'), bars = $('impBars'), anaEl = $('impAna');
    $('impTitle').textContent = 'Datei auf Spur ' + (t.i + 1);
    $('impName').textContent = name + ' · ' + Math.floor(secs / 60) + ':' + String(Math.round(secs % 60)).padStart(2, '0') + ' min';
    anaEl.textContent = 'Analysiere Takt und Tempo …'; anaEl.classList.remove('done');
    $('impAllInfo').textContent = 'komplett als Loop';
    // v86: liegen andere Spuren, würde das Lied ins Loop-Tempo gedehnt – Gesangstext geht dann nicht. Mit Text: Leeren vorschlagen
    { const os = others(t).length > 0; $('impClearRow').hidden = !os; $('impClear').checked = os && (!!hasLyrics || others(t).some(o => o.L > sr * 45)); }   // v100: liegt schon ein langes Lied drin → vorher leeren vorgeschlagen
    const bpmIn = $('impBpm'), altEl = $('impBpmAlt'); bpmIn.value = preBpm ? String(preBpm) : ''; altEl.innerHTML = '';
    dlg.querySelector('input[value="all"]').checked = true;
    let total = 0;
    const fillBars = () => {
      const f = parseInt(from.value) || 1, max = total ? total - f + 1 : 64, prev = bars.value;
      bars.innerHTML = '';
      [1, 2, 4, 8, 16, 32].filter(b => b < max).forEach(b => bars.add(new Option(b + ' Takt' + (b === 1 ? '' : 'e'), String(b))));
      if (total) bars.add(new Option('bis zum Ende (' + max + ')', String(max)));
      bars.value = [...bars.options].some(o => o.value === prev) ? prev : (bars.options.length > 3 ? '8' : bars.options[bars.options.length - 1].value);
    };
    from.innerHTML = '<option value="1">Takt 1</option>'; fillBars();
    from.onchange = () => { dlg.querySelector('input[value="part"]').checked = true; fillBars(); };
    bars.onchange = () => { dlg.querySelector('input[value="part"]').checked = true; };
    anaP.then(a => {
      if (dlg.hidden) return;
      if (a.kind === 'none') { anaEl.textContent = 'Kein klarer Takt erkennbar – Ausschnitt wird nach dem aktuellen Tempo bemessen.'; anaEl.classList.add('done'); return; }
      total = a.orig.bars;
      const st0 = Math.round(a.orig.downs[0] / sr), intro = a.kind === 'song' && st0 >= 2 ? ' · Takt 1 bei ' + Math.floor(st0 / 60) + ':' + String(st0 % 60).padStart(2, '0') + ' (davor freies Intro)' : '';
      anaEl.textContent = (a.kind === 'loop' ? 'Loop erkannt: ' : 'Erkannt: ') + bpmTxt(a.kind === 'loop' ? a.lp.bpm : a.beat.bpm) + ' BPM · ' + total + ' Takte' + intro;
      anaEl.classList.add('done');
      // v77: häufige Verwechslungen als Vorschläge (½, 2×, ⅔ und 1,5× – z. B. 90 statt 135)
      const b0 = a.kind === 'loop' ? a.lp.bpm : a.beat.bpm;
      altEl.innerHTML = [2 / 3, 1.5, 0.5, 2].map(q => b0 * q).filter(v => v >= 40 && v <= 240).map(v => '<button type="button" class="toggle-btn" data-b="' + (Math.round(v * 10) / 10) + '">' + bpmTxt(v) + '</button>').join('');
      altEl.onclick = e => { const bb = e.target.closest('button'); if (bb) bpmIn.value = bb.dataset.b; };
      $('impAllInfo').textContent = 'alle ' + total + ' Takte als Loop';
      from.innerHTML = '';
      for (let i = 1; i <= total; i++) from.add(new Option('Takt ' + i, String(i)));
      fillBars();
    });
    dlg.hidden = false;
    setTimeout(() => $('impOk').focus(), 30);
    return new Promise(res => {
      const done = v => { dlg.hidden = true; $('impOk').onclick = $('impCancel').onclick = null; res(v); };
      $('impOk').onclick = () => {
        const mode = dlg.querySelector('input[name="impMode"]:checked').value, fb = parseFloat(String($('impBpm').value).replace(',', '.'));
        const c = mode === 'all' ? { mode: 'all' } : { mode: 'part', from: parseInt(from.value) || 1, bars: parseInt(bars.value) || 8 };
        if (fb >= 40 && fb <= 240) c.bpm = fb; else if (preBpm) c.bpm = null;     // geleert = wieder automatisch
        if (!$('impClearRow').hidden && $('impClear').checked) c.clear = true;
        done(c);
      };
      $('impCancel').onclick = () => done(null);
    });
  }

  async function importFile(t, file, preChoice) {
    ensureAudio(); sr = audioCtx.sampleRate;
    pracOff();
    setStatus('Lade „' + file.name + '“ …');
    let buf;
    try { buf = await audioCtx.decodeAudioData(await file.arrayBuffer()); }
    catch (e) { setStatus('„' + file.name + '“ kann das iPad nicht öffnen. Wandle die Datei in MP3, WAV oder M4A um.'); return; }
    if (rec && rec.t === t) cancelRec();
    // Stereo bleibt Stereo (Mono-Dateien: beide Seiten gleich). Höchstens 10 Minuten (v85; vorher 6), damit der Speicher reicht.
    const n = Math.min(buf.length, Math.round(buf.sampleRate * MAXSEC));
    // v100: ohne Kopie (die Kanaldaten des dekodierten Puffers werden direkt verwendet) – spart beim Laden langer Lieder viel Speicher
    const ch0 = buf.getChannelData(0), l = n === buf.length ? ch0 : ch0.slice(0, n);
    const data = buf.numberOfChannels > 1 ? monoIfSame(SP(l, n === buf.length ? buf.getChannelData(1) : buf.getChannelData(1).slice(0, n))) : SP(l);
    if (buf.length > n) setStatus('Die Datei ist länger als 10 Minuten – die ersten 10 Minuten werden verwendet.');
    buf = null;
    const secs = n / sr;
    // v77: für diese Datei gemerktes Tempo (vorgegeben) – aus dem Gesangstext-Speicher
    const sKey = file.name + '|' + Math.round(n / sr * 10);
    let memBpm = null; try { const sd = JSON.parse(localStorage.getItem('3nps-sing') || '{}'); memBpm = sd.f && sd.f[sKey] && sd.f[sKey].force || null; } catch (e) {}
    if (preChoice && preChoice.bpm === null) memBpm = null;
    setStatus('Analysiere Takt und Tempo von „' + file.name + '“ …');
    const anaP = analyseImport(data, file.name);
    // Längere Dateien: vorher fragen, wie viel davon in die Spur soll
    let choice = { mode: 'all' };
    if (secs > 20) {
      let hasLyr = false; try { const sd = JSON.parse(localStorage.getItem('3nps-sing') || '{}'); hasLyr = !!(sd.f && sd.f[sKey] && sd.f[sKey].tok && sd.f[sKey].tok.length); } catch (e) {}
      choice = preChoice || await askImport(t, file.name, secs, anaP, memBpm, hasLyr);
      if (choice && choice.clear) { tracks.forEach(o => { if (o !== t && o.L) clearTrack(o); }); delete choice.clear; }
      if (!choice) { setStatus('Laden abgebrochen.'); return; }
    }
    // v100: alten Inhalt der Spur schon jetzt freigeben (sonst liegen altes und neues Lied gleichzeitig im Speicher)
    const oldBeats0 = t.orig && t.orig.beats && t.orig.data && (t.orig.name + '|' + Math.round((t.orig.data.l || t.orig.data).length / sr * 10)) === sKey ? t.orig.beats : null;
    if (t.L) { stopSrc(t); t.buf = null; t.bufFor = null; t.layers = []; t.mix = null; t.peaks = null; t.hist = []; t.L = 0; t.orig = null; t.origPos = null; t.state = 'empty'; if (ed.t === t) closeEditor && closeEditor(); update(); }
    let ana = await anaP;
    const forceB = choice && choice.bpm !== undefined ? choice.bpm : memBpm;
    if (forceB && ana.kind !== 'loop') {
      const b0 = ana.beat ? ana.beat.bpm : 0;
      if (!b0 || Math.abs(forceB / b0 - 1) > 0.004) {
        setStatus('Bestimme Takt und Schläge mit ' + bpmTxt(forceB) + ' BPM neu …');
        const bt = await Analyzer.beat(chans(data), sr, { forceBpm: forceB, hintBpm: forceB, hintStrong: true });
        const o2 = bt && makeOrig(data, file.name, bt, false);
        if (o2) ana = { kind: 'song', beat: bt, orig: o2, forced: forceB };
      } else ana.forced = forceB;
    }
    const oldBeats = oldBeats0;
    const os = others(t);
    t.orig = null; t.origPos = null;
    let seg = null, L = 0, msg = '', warn = '';
    if (ana.kind !== 'none') {
      lastLoaded = t.i;
      t.orig = ana.orig; t.orig.file = file; t.orig.choice = Object.assign({}, choice, ana.forced ? { bpm: ana.forced } : {});        // v71: Originaldatei für „Lieder mit Text“
      // v77: Mitsingen rechnet gespeicherte Wortzeiten aufs neue Raster um und merkt sich das vorgegebene Tempo
      document.dispatchEvent(new CustomEvent('origbeats', { detail: { key: sKey, oldBeats, newBeats: t.orig.beats, forced: ana.forced || null, sr } }));
      const o = t.orig, from = choice.mode === 'part' ? Math.min(choice.from, o.bars) : 1;
      const nb = choice.mode === 'part' ? Math.min(choice.bars, o.bars - from + 1) : o.bars;
      const r = placeExcerpt(t, from, nb, true);
      seg = r.seg; L = r.L;
      if (r.pend) { setStatus('Bringe „' + file.name + '“ ins Tempo des Loops …'); seg = padS(await stretchHQ(seg, r.pend.Lb, false), L); }
      if (ana.kind === 'loop') msg = 'Loop erkannt: ' + r.msg + (ana.lp.startKept ? ' Takt 1 = Dateianfang.' : ' Takt 1 wurde an den Anfang gelegt (' + Math.round(ana.lp.downOffsetSec * 1000) + ' ms).');
      else {
        msg = 'Takt erkannt: ' + r.msg + (ana.beat.steady ? '' : ' Das Tempo schwankt leicht, die Takte folgen der Aufnahme.');
        if (ana.beat.confidence < 4) warn = ' Die Erkennung ist unsicher – prüfe Takt 1 im Editor.';
      }
    } else {
      // Kein Takt erkennbar: nach Zeit
      const want = choice.mode === 'part' ? Math.min(n, choice.bars * barFrames()) : n;
      const d0 = choice.mode === 'part' ? Math.min(n - 1, (choice.from - 1) * barFrames()) : 0;
      const part = smap(data, a => a.slice(d0, Math.min(n, d0 + want)));
      if (!os.length) { L = part.length; baseL = L; }
      else L = Math.max(1, Math.round(part.length / baseL)) * baseL;
      seg = padS(part, L);
      msg = 'Kein klarer Takt erkannt, nach Zeit eingesetzt. Schneide den Loop im Editor zu.';
    }
    stopSrc(t);
    t.layers = [seg]; t.L = L; t.hist = []; rebuildMix(t);
    if (os.length && ana.kind !== 'none') { const ms = autoAlign(t, true); if (ms) msg += ' Feinabgleich zu den anderen Spuren: ' + (ms > 0 ? '−' : '+') + Math.abs(Math.round(ms)) + ' ms.'; }
    if (!anyRunning()) anchor = startAnchor();
    startTrack(t); t.state = 'playing';
    setStatus('Spur ' + (t.i + 1) + ': ' + msg + warn);
    update();
    openEditor(t);
    detectTrackKey(t);
  }

  // ---- Fußtaster ----
  async function foot(t) {
    if (rec) {
      if (rec.t === t) {
        if (rec.armed || nowFrame() < rec.start) { cancelRec(); setStatus('Abgebrochen.'); return; }
        if (!rec.userEnded) endRec();
        return;
      }
      if (!rec.userEnded) endRec();
      setStatus('Erst wird Spur ' + (rec.t.i + 1) + ' abgeschlossen, dann tippe erneut.');
      return;
    }
    if (pracRate !== 1 && (t.state === 'empty' || t.state === 'playing')) {
      setStatus(T('Im Übe-Tempo ist Aufnehmen gesperrt. Stelle „Übe-Tempo“ auf 100 %, dann kannst du aufnehmen.'));
      pracSel.classList.add('warn'); setTimeout(() => pracSel.classList.remove('warn'), 900);
      return;
    }
    if (t.state === 'empty') {
      if (!(await ensureMic())) return;
      startNewRecording(t);
    } else if (t.state === 'playing') {
      if (!(await ensureMic())) return;
      beginRec(t, 'overdub', nowFrame());
      setStatus('Spur ' + (t.i + 1) + ': Overdub läuft. Tippe zum Beenden.');
    } else if (t.state === 'stopped') {
      ensureAudio();
      if (!anyRunning()) anchor = startAnchor('play');
      startTrack(t); t.state = 'playing';
      setStatus('Spur ' + (t.i + 1) + ' läuft.');
    }
    update();
  }

  tracks.forEach(t => {
    t.foot.addEventListener('click', () => foot(t));
    t.stopB.addEventListener('click', () => {
      if (rec && rec.t === t) { if (!rec.userEnded) endRec(true); else rec.stopAfter = true; return; }
      if (t.src) { stopSrc(t); t.state = 'stopped'; setStatus('Spur ' + (t.i + 1) + ' gestoppt.'); }
      update();
    });
    t.undoB.addEventListener('click', () => undoTrack(t));
    t.editB.addEventListener('click', () => { if (ed.t === t) closeEditor(); else openEditor(t, true); });
    t.keyB.addEventListener('click', () => { if (t.key) { Analyzer.apply(t.key); setStatus('Tonart ' + Analyzer.label(t.key) + ' übernommen.'); } });
    let armed = null;
    t.clearB.addEventListener('click', () => {
      if (!armed) {
        t.clearB.classList.add('danger');
        armed = setTimeout(() => { armed = null; t.clearB.classList.remove('danger'); }, 2500);
        setStatus('Nochmal auf ✕ tippen, um Spur ' + (t.i + 1) + ' zu löschen.');
        return;
      }
      clearTimeout(armed); armed = null; t.clearB.classList.remove('danger');
      clearTrack(t); setStatus('Spur ' + (t.i + 1) + ' gelöscht.');
    });
    t.fileIn.addEventListener('change', () => { const f = t.fileIn.files && t.fileIn.files[0]; t.fileIn.value = ''; if (f) importFile(t, f); });
    t.vol.value = loadPref('3nps-vol' + t.i, '90'); t.volV.textContent = t.vol.value;
    t.vol.addEventListener('input', () => { if (t.gain) t.gain.gain.setTargetAtTime(parseInt(t.vol.value) / 100, audioCtx.currentTime, 0.02); t.volV.textContent = t.vol.value; savePref('3nps-vol' + t.i, t.vol.value); markDirty(); });
    const showIng = () => { const db = parseInt(t.ing.value); t.inGain = Math.pow(10, db / 20); t.ingV.textContent = (db > 0 ? '+' : '') + db + ' dB'; };
    t.ing.value = loadPref('3nps-ing' + t.i, '0'); showIng();
    t.ing.addEventListener('input', () => { showIng(); savePref('3nps-ing' + t.i, t.ing.value); kick(); });
  });

  function allStartStop() {
    ensureAudio(); sr = audioCtx.sampleRate;
    if (anyRunning() || rec) {
      if (rec) cancelRec();
      cancelCountIn();
      tracks.forEach(t => { if (t.src) { stopSrc(t); t.state = 'stopped'; } });
      droneFollow(false);
      setStatus('Alle Spuren gestoppt.');
    } else if (anyContent()) {
      anchor = startAnchor('play');
      tracks.forEach(t => { if (t.L) { startTrack(t); t.state = 'playing'; } });
      droneFollow(true);
      setStatus('Alle Spuren laufen.');
    } else {
      setStatus('Noch nichts aufgenommen. Tippe auf den Taster einer Spur.');
    }
    update();
  }
  allBtn.addEventListener('click', allStartStop);
  { const b2 = $('loopAll2'); if (b2) b2.addEventListener('click', () => allBtn.click()); }   // v100: zweiter Knopf oben neben „Eingang öffnen“
  // Pause/Weiter (Improvisation): Stelle im Loop merken, Drums mit anhalten; weiter an derselben Stelle
  let pausedAt = null;
  function pauseToggle() {
    ensureAudio(); sr = audioCtx.sampleRate;
    if (anyRunning() && !rec) {
      const maxL = Math.max(...tracks.map(t => t.L || 0)) || 1;
      pausedAt = { pos: phase(nowFrame(), maxL), drums: drumsOnF(), drone: droneOn, list: tracks.filter(t => t.src) };
      cancelCountIn();
      tracks.forEach(t => { if (t.src) { stopSrc(t); t.state = 'stopped'; } });
      if (pausedAt.drums) Rhythm.setOn(false);
      if (droneOn) setDrone(false);
      setStatus('Pausiert – „Weiter“ spielt an derselben Stelle weiter.'); ev('Pause');
    } else if (!rec && anyContent()) {
      const p = pausedAt; pausedAt = null;
      if (p && p.drums && !drumsOnF()) Rhythm.setOn(true);
      anchor = nowFrame() + Math.round(sr * 0.06) - (p ? Math.round(p.pos / prR()) : 0);
      if (!p) anchor = startAnchor('play');
      tracks.forEach(t => { if (t.L && (!p || p.list.includes(t))) { startTrack(t); t.state = 'playing'; } });
      if (typeof Rhythm.resync === 'function') Rhythm.resync();
      if (p && p.drone && !droneOn) setDrone(true);       // Drone nur, wenn er vor der Pause lief
      setStatus(p ? 'Weiter.' : 'Alle Spuren laufen.'); ev('Weiter');
    }
    update();
  }
  // ---- v117: Szenen (Song-Modus) – welche Spuren/Ebenen hörbar sind + Lautstärken; Wechsel am Loop-Anfang ----
  const MAXSC = 8;
  let scenes = [], sceneCur = -1, scenePend = null;               // scenePend = { k, at (Bild), timers }
  const sceneQEl = $('sceneQ'), sceneListEl = $('sceneList');
  sceneQEl.checked = loadPref('3nps-scene-q', '1') === '1';
  sceneQEl.addEventListener('change', () => savePref('3nps-scene-q', sceneQEl.checked ? '1' : '0'));
  sceneListEl.dataset.empty = T('noch keine – „+ Szene“ merkt den aktuellen Zustand');
  function sceneSnap() {
    return tracks.map(t => ({ on: !!(t.L && (t.src || t.state === 'playing' || t.state === 'overdub' || t.state === 'recording')), vol: parseInt(t.vol.value), offs: t.layers.length >= 2 ? t.layers.map(ly => !!ly.off) : null }));
  }
  function setVolUi(t, v) { t.vol.value = v; t.volV.textContent = t.vol.value; savePref('3nps-vol' + t.i, t.vol.value); }
  // Ende des längsten laufenden Loops (= nächster gemeinsamer Loop-Anfang) in Bildern
  function nextLoopStart(lead) {
    const run = tracks.filter(t => t.src && t.L); if (!run.length) return null;
    const tm = run.reduce((a, t) => t.L > a.L ? t : a), Lp = pracRate === 1 ? tm.L : pracLen(tm, pracRate);
    const now = nowFrame() + lead;
    if (now < anchor) return anchor;
    return anchor + Math.ceil((now - anchor) / Lp) * Lp;
  }
  function sceneCancel() { if (scenePend) { scenePend.timers.forEach(clearTimeout); scenePend = null; } }
  function sceneDo(k, at) {                                       // at = Bild des Wechsels (null = sofort)
    const sc = scenes[k]; if (!sc) return;
    const when = at == null ? null : at, wt = when == null ? 0 : when / sr;
    tracks.forEach((t, i) => {
      const st = sc.t[i]; if (!st || !t.L || (rec && rec.t === t)) return;
      const lyCh = st.offs && st.offs.length === t.layers.length && st.offs.some((o, j) => o !== !!t.layers[j].off);
      if (lyCh) { st.offs.forEach((o, j) => { t.layers[j].off = o; }); rebuildMix(t); t.lySig = null; }
      setVolUi(t, st.vol);
      const g = st.vol / 100;
      if (!st.on) {
        if (t.src) {
          if (when == null) { stopSrc(t); t.state = 'stopped'; }
          else { const s0 = t.src; try { s0.stop(wt); } catch (e) {} scenePend.timers.push(setTimeout(() => { if (t.src === s0) { stopSrc(t); t.state = 'stopped'; update(); } }, Math.max(0, (wt - audioCtx.currentTime) * 1000) + 30)); }
        } else t.state = 'stopped';
      } else if (!t.src || lyCh) {
        if (!anyRunning() && when == null) { t.state = 'stopped'; return; }  // nichts läuft: nur Lautstärke/Ebenen
        startTrack(t, when); t.state = 'playing';
        if (t.gain) t.gain.gain.value = g;
      } else if (t.gain) {
        if (when == null) t.gain.gain.setTargetAtTime(g, audioCtx.currentTime, 0.02);
        else t.gain.gain.setValueAtTime(g, wt);
      }
    });
    if (ed.t) { ed.peaks = null; }
    markDirty();
  }
  function sceneGo(k, now) {
    if (!scenes[k]) return false;
    ensureAudio(); sr = audioCtx.sampleRate;
    sceneCancel();
    const q = !now && sceneQEl.checked && anyRunning();
    if (!q) { sceneDo(k, null); sceneCur = k; paintScenes(); update(); setStatus(T('Szene „') + scenes[k].name + T('“ aktiv.')); return true; }
    let at = nextLoopStart(Math.round(sr * 0.12));
    scenePend = { k, at, timers: [] };
    const prepIn = Math.max(0, (at / sr - audioCtx.currentTime) * 1000 - 220);
    scenePend.timers.push(setTimeout(() => {
      if (!scenePend || scenePend.k !== k) return;
      if (at / sr - audioCtx.currentTime < 0.03) at = nextLoopStart(Math.round(sr * 0.12)) || at;   // Zeitgeber zu spät → nächster Loop-Anfang
      scenePend.at = at;
      sceneDo(k, at);
      scenePend.timers.push(setTimeout(() => { if (scenePend && scenePend.k === k) { scenePend = null; sceneCur = k; paintScenes(); update(); } }, Math.max(0, (at / sr - audioCtx.currentTime) * 1000)));
      update();
    }, prepIn));
    paintScenes();
    setStatus(T('Szene „') + scenes[k].name + T('“ kommt am nächsten Loop-Anfang.'));
    return true;
  }
  function sceneStep(d) {
    if (!scenes.length) { setStatus(T('Noch keine Szenen – „+ Szene“ merkt den aktuellen Zustand.')); return false; }
    const base = scenePend ? scenePend.k : sceneCur;
    return sceneGo(base < 0 ? (d > 0 ? 0 : scenes.length - 1) : mod(base + d, scenes.length));
  }
  function sceneAdd(name) {
    if (!anyContent()) { setStatus(T('Erst etwas aufnehmen oder laden – dann Szenen anlegen.')); return -1; }
    if (scenes.length >= MAXSC) { setStatus(T('Höchstens 8 Szenen.')); return -1; }
    let n = scenes.length + 1; const names = new Set(scenes.map(s => s.name)); while (names.has(T('Szene ') + n)) n++;
    scenes.push({ name: name || (T('Szene ') + n), t: sceneSnap() }); sceneCur = scenes.length - 1;
    markDirty(); paintScenes(); setStatus(T('Szene „') + scenes[sceneCur].name + T('“ gemerkt.'));
    return sceneCur;
  }
  function sceneUpd() { if (!scenes[sceneCur]) return false; scenes[sceneCur].t = sceneSnap(); markDirty(); setStatus(T('Szene „') + scenes[sceneCur].name + T('“ aktualisiert.')); return true; }
  function sceneDel() {
    if (!scenes[sceneCur]) return false; sceneCancel();
    const nm = scenes[sceneCur].name; scenes.splice(sceneCur, 1); sceneCur = -1;
    markDirty(); paintScenes(); setStatus(T('Szene „') + nm + T('“ gelöscht.')); return true;
  }
  function paintScenes() {
    const pk = scenePend ? scenePend.k : -1;
    const sig = scenes.map(s => s.name).join('\u0001') + '|' + sceneCur + '|' + pk;
    if (paintScenes.sig !== sig) {
      paintScenes.sig = sig;
      sceneListEl.innerHTML = scenes.map((s, k) => '<button type="button" data-sc="' + k + '" class="' + (k === sceneCur ? 'on' : '') + (k === pk ? ' pend' : '') + '" aria-pressed="' + (k === sceneCur) + '" title="' + T('Antippen = wechseln · gedrückt halten = umbenennen') + '">' + s.name.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]) + '</button>').join('');
    }
    $('sceneAdd').disabled = scenes.length >= MAXSC;
    $('sceneUpd').disabled = $('sceneDel').disabled = !scenes[sceneCur];
  }
  {
    let hold = null, held = false;
    sceneListEl.addEventListener('pointerdown', e => {
      const b = e.target.closest('button[data-sc]'); if (!b) return; held = false; clearTimeout(hold); b.classList.add('hold');
      hold = setTimeout(() => { hold = null; held = true; b.classList.remove('hold'); const k = +b.dataset.sc, s = scenes[k]; if (!s) return;
        const v = window.prompt(T('Name der Szene (z. B. Strophe, Refrain, Bridge):'), s.name);
        if (v && v.trim()) { s.name = v.trim().slice(0, 24); markDirty(); paintScenes(); } }, 650);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => sceneListEl.addEventListener(n, () => { clearTimeout(hold); hold = null; sceneListEl.querySelectorAll('.hold').forEach(b => b.classList.remove('hold')); }));
    sceneListEl.addEventListener('contextmenu', e => e.preventDefault());
    sceneListEl.addEventListener('click', e => { const b = e.target.closest('button[data-sc]'); if (!b) return; if (held) { held = false; return; } sceneGo(+b.dataset.sc); });
  }
  $('sceneAdd').addEventListener('click', () => sceneAdd());
  $('sceneUpd').addEventListener('click', () => sceneUpd());
  $('sceneDel').addEventListener('click', () => { if (scenes[sceneCur] && window.confirm(T('Szene löschen') + ': „' + scenes[sceneCur].name + '“?')) sceneDel(); });
  function scenesOut() { return scenes.length ? { list: scenes.map(s => ({ name: s.name, t: s.t.map(x => x && { on: !!x.on, vol: x.vol, offs: x.offs ? x.offs.slice() : null }) })), cur: sceneCur } : null; }
  function scenesIn(o) {
    sceneCancel();
    scenes = o && Array.isArray(o.list) ? o.list.slice(0, MAXSC).filter(s => s && Array.isArray(s.t)).map(s => ({ name: String(s.name || T('Szene')).slice(0, 24), t: [0, 1, 2].map(i => { const x = s.t[i] || {}; return { on: !!x.on, vol: x.vol != null ? Math.max(0, Math.min(100, +x.vol)) : 90, offs: Array.isArray(x.offs) ? x.offs.map(Boolean) : null }; }) })) : [];
    sceneCur = o && scenes[o.cur] ? o.cur : -1; paintScenes();
  }
  paintScenes();
  const masterEl = $('loopMaster'), limBtn = $('loopLimiter');
  masterEl.value = loadPref('3nps-master', '100');
  const showMaster = () => { $('loopMasterV').textContent = masterEl.value + ' %'; const on = loadPref('3nps-limiter', '1') === '1'; limBtn.classList.toggle('active', on); limBtn.textContent = on ? 'Limiter an' : 'Limiter aus'; };
  masterEl.addEventListener('input', () => { savePref('3nps-master', masterEl.value); showMaster(); if (window.applyMasterPrefs && audioCtx) applyMasterPrefs(); });
  limBtn.addEventListener('click', () => { savePref('3nps-limiter', loadPref('3nps-limiter', '1') === '1' ? '0' : '1'); showMaster(); if (audioCtx) { ensureMasterBus(); applyMasterPrefs(); } });
  showMaster();

  latEl.addEventListener('input', () => { latVal.textContent = latEl.value + ' ms'; savePref('3nps-latency', latEl.value); });
  snapEl.addEventListener('change', () => savePref('3nps-snap', snapEl.checked ? '1' : '0'));
  countInEl.addEventListener('change', () => savePref('3nps-countin', countInEl.value));
  countPlayEl.addEventListener('change', () => savePref('3nps-countin-play', countPlayEl.checked ? '1' : '0'));
  // v135: data-tmp (Übe-Loop aus Powerchords) = Länge nur für diesen Loop, nicht speichern; bei der nächsten Aufnahme ohne Loop gilt wieder die eigene Wahl
  let barsTmp = null;
  barsEl.addEventListener('change', () => {
    if (barsEl.dataset.tmp) { delete barsEl.dataset.tmp; if (barsTmp === null) barsTmp = loadPref('3nps-bars', 'free'); }
    else { barsTmp = null; savePref('3nps-bars', barsEl.value); }
    snapEl.closest('label').hidden = barsEl.value !== 'free'; });
  function barsRestore() { if (barsTmp === null) return; barsEl.value = barsTmp; barsTmp = null; snapEl.closest('label').hidden = barsEl.value !== 'free'; }
  trigEl.addEventListener('change', async () => { savePref('3nps-trigger', trigEl.checked ? '1' : '0'); $('threshRow').hidden = !trigEl.checked; if (trigEl.checked) await ensureMic(); });
  threshEl.addEventListener('input', () => { savePref('3nps-thresh', threshEl.value); kick(); });
  if (latEl.value !== '') latVal.textContent = latEl.value + ' ms';
  snapEl.closest('label').hidden = barsEl.value !== 'free';
  $('threshRow').hidden = !trigEl.checked;

  // ---- Anzeige ----
  const FOOT_LABEL = { empty: 'REC', recording: 'Stopp', overdub: 'Stopp', playing: 'Overdub', stopped: 'Play' };
  function footState(t) {
    if (rec && rec.t === t) { if (rec.armed) return 'armed'; if (nowFrame() < rec.start) return 'pending'; }
    return t.state;
  }
  function update() {
    tracks.forEach(t => {
      const st = footState(t);
      t.foot.dataset.state = st;
      t.foot.closest('.track').dataset.state = st;
      t.foot.querySelector('.lbl').textContent = st === 'armed' ? 'Wartet' : st === 'pending' ? 'Abbruch' : FOOT_LABEL[st];
      t.stopB.disabled = !(t.src || (rec && rec.t === t));
      t.undoB.disabled = !(t.L || (rec && rec.t === t));
      t.clearB.disabled = !(t.L || (rec && rec.t === t));
      t.editB.disabled = !t.L || !!(rec && rec.t === t);
      t.editB.classList.toggle('on', ed.t === t);
      const st2 = !!(t.L && t.mix && t.mix.r !== t.mix.l);
      t.chB.hidden = !t.L; t.chB.textContent = st2 ? 'Stereo' : 'Mono'; t.chB.classList.toggle('st', st2);
      t.chB.title = st2 ? 'Diese Spur ist stereo (links und rechts verschieden)' : 'Diese Spur ist mono (links und rechts gleich)';
      paintLayers(t);
    });
    allBtn.textContent = (anyRunning() || rec) ? 'Alle stoppen' : 'Alle starten';
    { const b2 = $('loopAll2'); if (b2) { b2.textContent = allBtn.textContent; b2.classList.toggle('active', anyRunning() || !!rec); b2.disabled = !anyContent() && !rec; } }
    allBtn.classList.toggle('active', anyRunning());
    $('ideaSave').disabled = !anyContent() || !!rec;
    if (baseL) {
      const secs = baseL / sr, bars = secs / barDur();
      infoEl.textContent = 'Loop ' + (Math.abs(bars - Math.round(bars)) < 0.02 ? Math.round(bars) + ' Takt' + (Math.round(bars) === 1 ? '' : 'e') + ' · ' : '') + secs.toFixed(1).replace('.', ',') + ' s'
      if (pracRate !== 1) infoEl.textContent += ' · ' + T('Übe-Tempo') + ' ' + Math.round(pracRate * 100) + ' %';
    } else infoEl.textContent = 'Kein Loop';
    // v160: Looper läuft (Wiedergabe oder Aufnahme) – nur beim Wechsel ein Ereignis für die Übezeit (nichts im Audio-Pfad)
    { const lr = anyRunning() || !!rec; if (lr !== lastLooping) { lastLooping = lr; document.dispatchEvent(new CustomEvent('looperrun', { detail: lr })); } }
    kick();
  }
  function kick() { if (!rafId) rafId = window.__dev === 'min' ? (setTimeout(tick, 16), 1) : requestAnimationFrame(tick); }

  let css = null;
  function colors() {
    const c = getComputedStyle(document.documentElement);
    const g = n => c.getPropertyValue(n).trim();
    return { ink: g('--ink'), muted: g('--muted'), line: g('--line'), rec: g('--root-color'), dub: g('--dub'), bg: g('--surface-2'), t: [g('--t1'), g('--t2'), g('--t3')] };
  }
  // v142: Geräte-Profil – „Altes iPad“/„Minimal“ zeichnen Leinwände in einfacher Auflösung (1 Punkt je CSS-Pixel)
  const devOld = () => window.__dev === 'old' || window.__dev === 'min', devMin = () => window.__dev === 'min';
  const DPR = () => devOld() ? 1 : Math.min(window.__zs ? 1.5 : 9, window.devicePixelRatio || 1);   // v169: „Zeichnen: Schnell“
  // v141: Maße aus dem ResizeObserver (_w/_h) statt Layout-Lesen in jedem Bild
  function fit(cv) {
    const dpr = DPR(), w = cv._w != null ? cv._w : cv.clientWidth, h = cv._h != null ? cv._h : cv.clientHeight;
    if (!w || !h) return null;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }
  // v141: ruhende Bildteile (Wellenform, Raster, Akkorde) zwischenspeichern – pro Bild nur kopieren + Abspielstrich zeichnen.
  // Schlüssel = alle Eingaben des ruhenden Teils; drawGen steigt bei jeder Bedienung, nach 2 s wird zur Sicherheit neu gezeichnet.
  let drawGen = 0, oidN = 0;
  const oids = new WeakMap(), oid = o => o == null ? 0 : (oids.get(o) || (oids.set(o, ++oidN), oidN));
  ['pointerdown', 'pointerup', 'input', 'change', 'keydown', 'click', 'wheel'].forEach(ev => document.addEventListener(ev, () => { drawGen++; }, { capture: true, passive: true }));
  function blitCache(cv, ctx, key) {
    const c = cv._cache;
    if (!key || !c || c.key !== key || c.cv.width !== cv.width || c.cv.height !== cv.height || performance.now() - c.at > 2000) return false;
    const dpr = DPR();
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(c.cv, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return true;
  }
  function storeCache(cv, key) {
    if (!key) { cv._cache = null; return; }
    const c = cv._cache || (cv._cache = { cv: document.createElement('canvas') });
    if (c.cv.width !== cv.width || c.cv.height !== cv.height) { c.cv.width = cv.width; c.cv.height = cv.height; }
    const x = c.cv.getContext('2d'); x.clearRect(0, 0, c.cv.width, c.cv.height); x.drawImage(cv, 0, 0);
    c.key = key; c.at = performance.now();
  }

  // Neonfarben für die Taktkreise; der erste Takt bekommt immer eine eigene Farbe
  const NEON = { rec: '#ff2d55', dub: '#ffe14a', bar1: '#ff8a1a', t: ['#e4f2ff', '#2de2ff', '#86a8ff'] };
  // Farben folgen der gewählten Optik (CSS-Variablen)
  function readNeon() {
    const c = getComputedStyle(document.documentElement), g = (n, d) => c.getPropertyValue(n).trim() || d;
    NEON.rec = g('--neon-rec', '#ff2d55'); NEON.dub = g('--neon-dub', '#ffe14a'); NEON.bar1 = g('--neon-bar1', '#ff8a1a');
    NEON.t = [g('--t1', '#e4f2ff'), g('--t2', '#2de2ff'), g('--t3', '#86a8ff')];
    css = null; tracks.forEach(t => { t.mh = 0; });
    if (ed.t) edEl.style.setProperty('--tc', NEON.t[ed.t.i]);
    kick();
  }

  function drawRing(t, C) {
    const f = fit(t.ring); if (!f) return;
    const { ctx, w, h } = f;
    const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - Math.min(18, Math.min(w, h) * 0.08), lw = Math.max(7, R * 0.13);
    const now = audioCtx ? playFrame() : 0, tc = NEON.t[t.i];

    // S Segmente, prog = wie viele Segmente gefüllt sind (mit Bruchteil für flüssiges Füllen)
    // perBar = Segmente pro Takt (für die Farbe des ersten Takts), col = Neonfarbe
    function ring(S, prog, perBar, col, dim) {
      const gap = S > 24 ? 0.014 : 0.04;
      ctx.lineCap = 'butt';
      for (let k = 0; k < S; k++) {
        const a0 = -Math.PI / 2 + (k / S) * Math.PI * 2 + gap, a1 = -Math.PI / 2 + ((k + 1) / S) * Math.PI * 2 - gap;
        const first = perBar > 0 && k < perBar;
        const c = first ? NEON.bar1 : col;
        // Grundspur: erster Takt schwach eingefärbt, Rest neutral
        ctx.beginPath(); ctx.arc(cx, cy, R, a0, a1);
        ctx.lineWidth = lw; ctx.strokeStyle = first ? c : C.line; ctx.globalAlpha = first ? 0.22 : 1; ctx.shadowBlur = 0;
        ctx.stroke();
        const frac = Math.max(0, Math.min(1, prog - k));
        if (frac > 0) {
          ctx.beginPath(); ctx.arc(cx, cy, R, a0, a0 + (a1 - a0) * frac);
          if (!dim && !window.__lite && !window.__live && !devOld()) { // Neon-Schein als breite, transparente Striche
            ctx.strokeStyle = c; ctx.globalAlpha = 0.16; ctx.lineWidth = lw * 2.0; ctx.stroke();
            ctx.globalAlpha = 0.32; ctx.lineWidth = lw * 1.5; ctx.stroke();
          }
          ctx.strokeStyle = c; ctx.globalAlpha = dim ? 0.6 : 1;
          ctx.lineWidth = lw; ctx.stroke();
          if (!dim) { // heller Kern für den Neon-Effekt
            ctx.shadowBlur = 0; ctx.globalAlpha = 0.55; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(1.5, lw * 0.22); ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
    }
    function center(big, small, color, glow) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.font = '600 ' + Math.round(R * 0.4) + 'px ui-monospace, "SF Mono", Menlo, monospace';
      ctx.fillText(big, cx, cy - R * 0.08);
      ctx.shadowBlur = 0;
      ctx.fillStyle = C.muted;
      ctx.font = '600 ' + Math.max(9, Math.round(R * 0.15)) + 'px -apple-system, system-ui, sans-serif';
      ctx.fillText((window.__tr ? __tr(small) : small).toUpperCase(), cx, cy + R * 0.34);
    }
    function segsFor(L) {
      const beats = L / beatFrames(), bars = beats / 4;
      if (Math.abs(beats - Math.round(beats)) < 0.05 && beats <= 32) return { S: Math.round(beats), perBar: 4 };
      if (Math.abs(bars - Math.round(bars)) < 0.05 && bars <= 64) return { S: Math.round(bars), perBar: 1 };
      return { S: 16, perBar: 0 };
    }
    const LB = t.L || baseL;
    const pos = (fr) => { const bf = barOf(LB), bt = bf / 4; return (Math.floor(fr / bf) + 1) + '.' + (Math.floor(mod(fr, bf) / bt) + 1); };
    // Aufblitzen am Anfang jedes Takts (erster Takt in Magenta)
    function flash(p, col) {
      if (flashMode === 'off' || p < 0) return;
      const bf = barOf(LB), bt = bf / 4;
      const onBar = mod(p, bf) < bt * 0.5;                       // gerade Taktanfang (Schlag 1)
      const since = (flashMode === 'beat' ? mod(p, bt) : mod(p, bf)) / sr;
      const dur = flashMode === 'beat' ? Math.min(0.26, bt / sr * 0.7) : 0.32;
      const fl = 1 - since / dur;
      if (fl <= 0) return;
      const fc = Math.floor(p / bf) === 0 ? NEON.bar1 : col;
      const e = Math.pow(fl, 1.3) * (flashMode === 'beat' && !onBar ? 0.55 : 1);   // Schläge 2–4 etwas schwächer
      // gefüllte Scheibe, breiter Leuchtring, weißer Kern
      ctx.beginPath(); ctx.arc(cx, cy, R - lw * 0.6, 0, Math.PI * 2);
      ctx.fillStyle = fc; ctx.globalAlpha = 0.32 * e; ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.strokeStyle = fc; ctx.globalAlpha = 0.35 * e; ctx.lineWidth = lw * 2.5; ctx.stroke();
      ctx.globalAlpha = 0.9 * e; ctx.lineWidth = lw * 1.7; ctx.stroke();
      ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = e; ctx.lineWidth = Math.max(2.5, lw * 0.45); ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Vorzähler: Ring füllt sich Schlag für Schlag, Zahl zählt die Takte bzw. im letzten Takt die Schläge herunter
    function countdown(endF, col) {
      const bt = beatFrames(), leftB = (endF - now) / bt;
      const total = countEnd === endF && countBeats ? countBeats : Math.max(4, Math.ceil(leftB));
      const S = Math.min(total, 32), done = (total - leftB) * S / total;
      ring(S, Math.max(0, done), 0, NEON.bar1, false);
      const p = (total - leftB) * bt;                      // Position im Vorzähler (für den Blitz je Schlag)
      if (flashMode !== 'off') {
        const inBeat = mod(p, bt) / sr, fl = 1 - inBeat / 0.2;
        if (fl > 0) { ctx.beginPath(); ctx.arc(cx, cy, R - lw * 0.6, 0, Math.PI * 2); ctx.fillStyle = NEON.bar1; ctx.globalAlpha = 0.22 * fl * fl; ctx.fill(); ctx.globalAlpha = 1; }
      }
      const big = leftB > 4 ? '−' + Math.ceil(leftB / 4) : String(Math.max(1, Math.ceil(leftB)));
      center(big, leftB > 4 ? 'Takte Vorzähler' : 'Vorzähler', NEON.bar1, true);
      void col;
    }
    const isRec = rec && rec.t === t;
    if (isRec && rec.armed) {
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180);
      ctx.globalAlpha = 0.3 + 0.7 * pulse; ring(4, 4, 0, NEON.rec, false); ctx.globalAlpha = 1;
      center('●', 'wartet auf Signal', NEON.rec, true);
    } else if ((isRec && now < rec.start) || (!isRec && t.src && now < anchor)) {
      countdown(isRec ? rec.start : anchor, isRec ? NEON.rec : tc);
    } else if (isRec && rec.kind === 'first') {
      const el = Math.max(0, now - rec.start), beats = el / beatFrames(), nb = selectedBars();
      if (nb && nb <= 8) ring(nb * 4, beats, 4, NEON.rec, false);
      else {
        const inBar1 = beats < 4;
        ring(4, beats % 4, inBar1 ? 4 : 0, NEON.rec, false);
      }
      flash(el, NEON.rec);
      center(pos(el), nb ? 'Aufnahme · ' + nb + ' Takte' : 'Aufnahme', NEON.rec, true);
    } else if (isRec) {
      const col = rec.kind === 'overdub' ? NEON.dub : NEON.rec;
      const Lr = rec.kind === 'overdub' ? t.L : (rec.Lt || baseL);
      const base = rec.kind === 'new' && rec.Lt ? rec.start : anchor;
      const sg = segsFor(Lr);
      ring(sg.S, mod(now - base, Lr) / Lr * sg.S, sg.perBar, col, false);
      flash(rec.kind === 'overdub' ? phase(now, t.L) : mod(now - base, Lr), col);
      center(pos(rec.kind === 'overdub' ? phase(now, t.L) : Math.max(0, now - rec.start)), rec.kind === 'overdub' ? 'Overdub' : 'Aufnahme', col, true);
    } else if (t.L) {
      const sg = segsFor(t.L);
      if (t.src) {
        const p = phase(now, t.L);
        ring(sg.S, p / t.L * sg.S, sg.perBar, tc, false);
        flash(p, tc);
        center(pos(p), 'Spur ' + (t.i + 1), tc, true);
      } else {
        ring(sg.S, sg.S, sg.perBar, tc, true);
        center('■', 'Gestoppt', C.muted, false);
      }
    } else {
      ring(4, 0, 0, C.line, true);
      center('–', 'Leer', C.muted, false);
    }
  }

  function drawWave(t, C) {
    const f = fit(t.wave); if (!f) return;
    const { ctx, w, h } = f, tc = C.t[t.i], dpr = DPR();
    if (!t.L || !t.mix) {
      ctx.strokeStyle = C.line; ctx.setLineDash([4, 4]); ctx.strokeRect(0.5, 0.5, w - 1, h - 1); ctx.setLineDash([]);
      return;
    }
    // eine Spalte je Gerätepixel, Spitzen aus den 64er-Blöcken (jeder Abtastwert zählt, nichts wird übersprungen)
    // v109: zusätzlich Lautheit (RMS) als kräftiger Kern – Spitzen hell, Kern satt, scharf je Gerätepixel
    const n = Math.max(1, Math.round(w * dpr));
    if (!t.peaks || t.peaks.length !== n * 4 || t.peaksFor !== t.mix) {
      const bp = blockPeaks(t);
      t.peaks = new Float32Array(n * 4); t.peaksFor = t.mix;
      const step = t.L / n, rmsR = (a, b, arr) => { let p = 0; for (let k = Math.floor(a / 64), e = Math.max(k + 1, Math.ceil(b / 64)); k < e && k < arr.length; k++) if (arr[k] > p) p = arr[k]; return p; };
      for (let x = 0; x < n; x++) { const a = x * step, b = (x + 1) * step; t.peaks[x] = peakRange(t, a, b, 'l') / t.bpMax; t.peaks[n + x] = peakRange(t, a, b, 'r') / t.bpMax; t.peaks[2 * n + x] = Math.min(1, rmsR(a, b, bp.rl) * 1.41 / t.bpMax); t.peaks[3 * n + x] = Math.min(1, rmsR(a, b, bp.rr) * 1.41 / t.bpMax); }
    }
    const wKey = [w, h, dpr, oid(t.peaks), t.src ? 1 : 0, tc, C.line, t.L, oid(trackBeats(t)), drawGen].join('|');
    if (!blitCache(t.wave, ctx, wKey)) {
    ctx.fillStyle = tc; ctx.globalAlpha = t.src ? 0.16 : 0.08;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(0, 0, w, h, 4) : ctx.rect(0, 0, w, h); ctx.fill();
    const cw = 1 / dpr, mid = Math.round(h / 2 * dpr) / dpr, amp = (h - 4) / 2;
    ctx.globalAlpha = t.src ? 0.5 : 0.25;                                            // Spitzen (oben links, unten rechts)
    for (let x = 0; x < n; x++) { const up = Math.max(cw, Math.round(t.peaks[x] * amp * dpr) / dpr), dn = Math.max(cw, Math.round(t.peaks[n + x] * amp * dpr) / dpr); ctx.fillRect(x * cw, mid - up, cw, up + dn); }
    ctx.globalAlpha = t.src ? 1 : 0.55;                                              // Kern (Lautheit)
    for (let x = 0; x < n; x++) { const up = Math.round(t.peaks[2 * n + x] * amp * dpr) / dpr, dn = Math.round(t.peaks[3 * n + x] * amp * dpr) / dpr; if (up + dn > 0) ctx.fillRect(x * cw, mid - up, cw, up + dn); }
    ctx.globalAlpha = 1;
    // Raster aus der Erkennung: Takte als Linie, Schläge als kurze Striche oben und unten
    const bt = trackBeats(t), barPx = bt.length > 4 ? (bt[4].f - bt[0].f) / t.L * w : w;
    if (barPx >= 6) {
      ctx.fillStyle = 'rgba(0,0,0,.45)';
      bt.forEach(b => { if (b.f <= 1 || b.f >= t.L - 1) return; const x = Math.round(b.f / t.L * w * dpr) / dpr;
        if (b.bar) ctx.fillRect(x, 0, cw * Math.max(1, Math.round(dpr)), h);
        else if (barPx >= 40) { ctx.fillRect(x, 0, cw, 4); ctx.fillRect(x, h - 4, cw, 4); } });
    }
    storeCache(t.wave, wKey);
    }
    if (t.src && !devMin()) { const ph = phase(playFrame(), t.L) / t.L; const x = Math.round(ph * w * dpr) / dpr; ctx.fillStyle = C.ink; ctx.fillRect(x - 1, 0, 2, h); }
  }

  // v142: „Minimal“ – statt Taktkreisen und Pegeln nur Takt.Schlag als Zahl (geschrieben nur bei Änderung, also höchstens je Schlag)
  // und je Spur ein Lämpchen für Aufnahme und Übersteuern; Wellenformen und Editor als stehendes Bild (neu nur bei Bedienung/Größe/Inhalt).
  function minText(t) {
    const now = audioCtx ? playFrame() : 0, LB = t.L || baseL;
    const pos = fr => { const bf = barOf(LB), bt = bf / 4; return (Math.floor(fr / bf) + 1) + '.' + (Math.floor(mod(fr, bf) / bt) + 1); };
    const isRec = rec && rec.t === t;
    if (isRec && rec.armed) return ['●', 'wartet auf Signal'];
    if ((isRec && now < rec.start) || (!isRec && t.src && now < anchor)) {
      const leftB = ((isRec ? rec.start : anchor) - now) / beatFrames();
      return [leftB > 4 ? '−' + Math.ceil(leftB / 4) : String(Math.max(1, Math.ceil(leftB))), leftB > 4 ? 'Takte Vorzähler' : 'Vorzähler'];
    }
    if (isRec && rec.kind === 'first') { const nb = selectedBars(); return [pos(Math.max(0, now - rec.start)), nb ? 'Aufnahme · ' + nb + ' Takte' : 'Aufnahme']; }
    if (isRec) return [pos(rec.kind === 'overdub' ? phase(now, t.L) : Math.max(0, now - rec.start)), rec.kind === 'overdub' ? 'Overdub' : 'Aufnahme'];
    if (t.L) return t.src ? [pos(phase(now, t.L)), 'Spur ' + (t.i + 1)] : ['■', 'Gestoppt'];
    return ['–', 'Leer'];
  }
  let minSig = '';
  function minFrame(C, nowMs) {
    tracks.forEach(t => {
      if (!t.rmEl) return;
      const [a, b] = minText(t);
      if (t.rmA !== a) { t.rmA = a; t.rmEl.children[0].textContent = a; }
      if (t.rmB !== b) { t.rmB = b; t.rmEl.children[1].textContent = b; }
    });
    const sg = [drawGen, ed.t ? ed.t.i : -1, ed.s, ed.e, ed.v0, ed.zoom, ed.drag ? nowMs : 0, edCv._w, edCv._h]
      .concat(tracks.map(t => [oid(t.mix), t.L, t.src ? 1 : 0, t.wave._w, t.wave._h].join(','))).join('|');
    if (sg !== minSig) { minSig = sg; tracks.forEach(t => drawWave(t, C)); drawEditor(C); }
  }

  let lastDraw = 0;
  const panelEl = $('panel-looper');
  function tick() {
    rafId = null; let late = false;
    const nowMs = performance.now();
    const visible = !panelEl.hidden && !document.hidden;
    const min = devMin();
    if (visible && !min) watchJank(nowMs);
    // höchstens 30 Bilder pro Sekunde (sparsam/Live 15, „Altes iPad“ ≈ 16); „Minimal“: keine Zeichnung pro Bild, nur Zahlen/Lämpchen (≈ 16×/s geprüft, geschrieben nur bei Änderung)
    const gap = min ? 45 : window.__lite || window.__live ? 66 : devOld() ? 60 : 33;
    late = visible && nowMs - lastDraw < gap;
    if (visible && !late) {
      lastDraw = nowMs;
      const C = css || (css = colors());
      if (!min) tracks.forEach(t => { if (!t.mh) { const mh = t.meter.clientHeight; if (mh) { t.mh = mh; t.meter.style.setProperty('--mh', (mh - 6) + 'px'); } } });
      if (min) minFrame(C, nowMs); else tracks.forEach(t => { drawRing(t, C); drawWave(t, C); });
      if (!min) tracks.forEach(t => {                       // Spurkopf rechts: klingender und kommender Akkord
        const c = t.chords, has = !!(t.src && c && c.L === t.L && c.segs.some(q => q.name !== '–'));
        const i = has ? chordAt(t, phase(playFrame(), t.L)) : -1;
        const nm = i >= 0 ? c.segs[i].name : null;
        if (nm === t.chdName) return;
        t.chdName = nm; if (!t.thC) return;
        t.thC.hidden = nm == null;
        if (nm == null) return;
        t.chdB.lastChild.textContent = window.spellChord ? spellChord(nm, t.key) : nm; t.chdB.classList.toggle('rest', nm === '–');
        const nx = nextChord(c, i);
        t.chnB.hidden = !nx; if (nx) t.chnB.lastChild.textContent = window.spellChord ? spellChord(nx, t.key) : nx;
      });
      if (!min) drawEditor(C);
      // v141: erst lesen (Maße aus dem ResizeObserver), dann nur geänderte Werte schreiben – kein erzwungenes Layout pro Bild
      const mp = meterEl.parentNode, bgS = ((mp._w != null ? mp._w : mp.clientWidth) || 200) + 'px 100%', hot = !!rec && !rec.armed;
      if (min) {} else if (stereoSeen) {
        setSt(meterEl, 'width', (toMeter(levelL) * 100) + '%');
        setSt(meterR, 'width', (toMeter(levelR) * 100) + '%'); setSt(meterR, 'background-size', bgS); meterR.classList.toggle('hot', hot);
      } else setSt(meterEl, 'width', (toMeter(level) * 100) + '%');
      if (!min) { setSt(meterEl, 'background-size', bgS); setSt(threshMark, 'left', (toMeter(threshold()) * 100) + '%'); }
      meterEl.classList.toggle('hot', hot);
      const th = toMeter(threshold()) * 100, thS = th.toFixed(1) + '%';
      tracks.forEach(t => {
        const live = !!(rec && rec.t === t);
        let lvL, lvR;
        const showPlay = !!(t.src && t.L && t.mix && !live && audioCtx);
        if (showPlay) {
          const g = parseInt(t.vol.value) / 100, now = nowFrame() - Math.round(((audioCtx.outputLatency || 0) + (audioCtx.baseLatency || 0)) * sr);
          const p1 = phase(now, t.L), win = Math.min(t.L, Math.round(sr / 25)), ml = t.mix.l, mr = t.mix.r;
          let a = 0, b = 0;
          for (let k = 0; k < win; k += 2) { const j = (p1 - k + t.L) % t.L, x = ml[j], y = mr[j]; const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y; if (ax > a) a = ax; if (ay > b) b = ay; }
          t.plL = Math.max((t.plL || 0) * 0.8, a * g); t.plR = Math.max((t.plR || 0) * 0.8, b * g);
          lvL = toMeter(t.plL) * 100; lvR = toMeter(t.plR) * 100;
        } else {
          t.plL = t.plR = 0;
          lvL = toMeter(levelL * t.inGain) * 100; lvR = toMeter(levelR * t.inGain) * 100;
        }
        t.meter.classList.toggle('play', showPlay);
        t.pkL = lvL >= t.pkL ? lvL : Math.max(lvL, t.pkL - 1.2);
        t.pkR = lvR >= t.pkR ? lvR : Math.max(lvR, t.pkR - 1.2);
        t.peakHold = Math.max(t.pkL, t.pkR);
        const clip = lvL > 98 || lvR > 98;
        if (min) { if (clip) t.clipUntil = nowMs + 1200; t.rmEl && t.rmEl.classList.toggle('clip', nowMs < (t.clipUntil || 0)); t.rmEl && t.rmEl.classList.toggle('rec', live && !rec.armed); }
        else { setLv(t, t.mL, lvL, t.pkL); setLv(t, t.mR, lvR, t.pkR); setSt(t.meter, '--th', thS); }
        t.meter.classList.toggle('clip', clip);
        (t.trEl || (t.trEl = t.meter.closest('.track'))).classList.toggle('rec-live', live);
        t.meter.classList.toggle('live', live);
        t.meter.classList.toggle('armed', live && rec.armed);
      });
      level *= 0.8; levelL *= 0.8; levelR *= 0.8;
    }
    tracks.forEach(t => { if (t.foot.dataset.state !== footState(t)) update(); });
    const active = anyRunning() || rec || level > 0.001 || tracks.some(t => t.peakHold > 0.5) || ed.drag || ed.loop || countEnd > nowFrame();
    if (active) { if (visible && !min) rafId = requestAnimationFrame(tick); else { rafId = 1; setTimeout(() => { rafId = null; tick(); }, visible ? 55 : 250); } }
    else if (late) kick();   // v169: von der Bildbremse übersprungen – nachholen, sonst bleiben Kreise/Wellen leer oder veraltet
  }
  // v141: Stil nur schreiben, wenn sich der Wert ändert; Pegel auf ganze Bildpunkte der Anzeige gerundet
  function setSt(el, p, v) { const c = el._st || (el._st = {}); if (c[p] !== v) { c[p] = v; el.style.setProperty(p, v); } }
  // Pegel + Spitze eines Kanals in einem Schreibzugriff (Inline-Stil der .tm-ch enthält nur diese beiden Werte)
  // v142: „Altes iPad“ zeigt die Pegel grob in 10-%-Stufen (weniger Schreibzugriffe)
  function setLv(t, el, lv, pk) {
    const H = t.mh || 0, q = devOld() ? v => (Math.round(v / 10) * 10) + '%' : v => (H ? Math.round(v * H / 100) / H * 100 : v).toFixed(1) + '%', v = '--lv: ' + q(lv) + '; --pk: ' + q(pk) + ';';
    if (el._lvs !== v) { el._lvs = v; el.style.cssText = v; }
  }
  // v141: ein ResizeObserver merkt die Maße (Leinwände, Pegel, Eingangspegel) – tick() liest kein Layout mehr
  const sizeRO = new ResizeObserver(es => {
    es.forEach(e => { const el = e.target; el._w = el.clientWidth; el._h = el.clientHeight;
      const t = el._trk; if (t && el._h && el._h !== t.mh) { t.mh = el._h; el.style.setProperty('--mh', (el._h - 6) + 'px'); } });
    kick();
  });
  tracks.forEach(t => { sizeRO.observe(t.ring); sizeRO.observe(t.wave); t.meter._trk = t; sizeRO.observe(t.meter); });
  // v142: Anzeige für „Minimal“ (liegt in derselben Rasterzelle wie der Taktkreis – feste Höhe, nichts springt)
  tracks.forEach(t => {
    const d = document.createElement('div'); d.className = 'ring-min'; d.id = 'ringMin' + t.i; d.setAttribute('aria-live', 'off');
    d.innerHTML = '<b class="rm-pos">–</b><small class="rm-lbl">Leer</small><span class="rm-lamps"><i class="lamp rec" title="Aufnahme"></i><i class="lamp clip" title="Übersteuern"></i></span>';
    t.ring.insertAdjacentElement('afterend', d); t.rmEl = d;
  });
  sizeRO.observe($('edWave')); sizeRO.observe($('edOver')); sizeRO.observe(meterEl.parentNode);

  // ---- Spur-Editor: Schneiden, Synchronisieren, Tonart ----
  const ed = { t: null, s: 0, e: 0, drag: null, lastOp: null, offMs: 0, peaks: null, peaksFor: null, peaksW: 0, zoom: 1, v0: 0, h: 's', loop: null };
  const edEl = $('loopEditor'), edCv = $('edWave');
  const others = t => tracks.filter(o => o !== t && o.L);
  // Speicher im Blick: Alles, was nur noch fürs Rückgängig gebraucht wird, darf höchstens HIST_MB belegen
  const HIST_MB = 160;
  function audioBytes(x, seen) { let b = 0; if (!x) return 0; for (const a of [x.l, x.r]) if (a && !seen.has(a.buffer)) { seen.add(a.buffer); b += a.byteLength; } return b; }
  function memState() {
    const cur = new Set(); let curB = 0;
    tracks.forEach(t => { t.layers.forEach(ly => { curB += audioBytes(ly, cur); }); curB += audioBytes(t.mix, cur); if (t.orig) curB += audioBytes(t.orig.data, cur); });
    const seen = new Set(cur); let histB = 0;
    tracks.forEach(t => t.hist.forEach(sn => { sn.layers.forEach(ly => { histB += audioBytes(ly, seen); }); if (sn.od) histB += audioBytes(sn.od.data, seen); }));
    return { curMB: curB / 1048576, histMB: histB / 1048576 };
  }
  function trimHistory() {
    let m = memState(), dropped = 0;
    while (m.histMB > HIST_MB) {
      let oldest = null;
      tracks.forEach(t => { if (t.hist.length && (!oldest || t.hist[0].ts < oldest.hist[0].ts)) oldest = t; });
      if (!oldest) break;
      oldest.hist.shift(); dropped++; m = memState();
    }
    if (dropped && !trimHistory.told) { trimHistory.told = true; setTimeout(() => setStatus('Speicher schonen: ältere Rückgängig-Schritte wurden verworfen (lange Loops brauchen viel Platz).'), 50); }
    return m;
  }
  function snapshot(t) { t.hist.push({ ts: performance.now(), layers: t.layers.slice(), offs: t.layers.map(ly => !!ly.off), L: t.L, baseL, bpmv: bpm(), origPos: t.origPos, origBars: t.origBars, od: t.orig ? { downs: t.orig.downs, bars: t.orig.bars, data: t.orig.data, bpm: t.orig.bpm, barMed: t.orig.barMed } : null }); if (t.hist.length > 25) t.hist.shift(); trimHistory(); }
  // Ein Rückgängig-Schritt pro Aktion; mehrere Verschiebungen hintereinander zählen als einer
  function edSnap(op) { if (!(op === 'nudge' && ed.lastOp === 'nudge')) snapshot(ed.t); ed.lastOp = op; ed.redo = []; edUR(); }
  function fmtLen(L) {
    const bars = L / barFrames(), rb = Math.round(bars);
    return (L / sr).toFixed(2).replace('.', ',') + ' s · ' + (Math.abs(bars - rb) < 0.03 ? rb + ' Takt' + (rb === 1 ? '' : 'e') : bars.toFixed(2).replace('.', ',') + ' Takte');
  }
  function openEditor(t, byUser) {
    if (!t.L || (rec && rec.t === t)) return;
    if (pracRate !== 1) { pracOff(); setStatus(T('Übe-Tempo auf 100 % gestellt – der Editor arbeitet im Original-Tempo.')); }
    ed.t = t; ed.s = 0; ed.e = t.L; ed.lastOp = null; ed.offMs = 0; ed.peaks = null; ed.zoom = 1; ed.v0 = 0; showZoom();
    edEl.hidden = false; setEdFull(!!byUser && loadPref('3nps-edfull', '1') === '1'); setHandle('s'); ed.redo = []; edUR();   // Vollbild nur beim Antippen von ✂
    edEl.style.setProperty('--tc', NEON.t[t.i]);
    $('edTitle').textContent = 'Spur ' + (t.i + 1) + ' bearbeiten';
    showKey(); showEdChords(); fillSrc(); edInfo(); update(); kick();
    if (!edEl.classList.contains('ed-full')) { try { edEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} }
  }
  function closeEditor() { stopLoopSel(); ed.t = null; ed.drag = null; edEl.hidden = true; edEl.classList.remove('ed-full'); document.documentElement.classList.remove('ed-open'); update(); }
  // ---- Vollbild ----
  function setEdFull(on) {
    edEl.classList.toggle('ed-full', !!on); document.documentElement.classList.toggle('ed-open', !!on && !edEl.hidden);
    $('edFull').setAttribute('aria-pressed', String(!!on)); $('edFull').textContent = on ? 'Fenster' : 'Vollbild'; kick();
  }
  $('edFull').addEventListener('click', () => { const on = !edEl.classList.contains('ed-full'); savePref('3nps-edfull', on ? '1' : '0'); setEdFull(on); });
  // ---- Aktiver Griff + Feinschritte (1 ms / 1 Abtastwert) ----
  // ---- Bearbeiten der Auswahl (Länge bleibt gleich → alle Spuren bleiben synchron) ----
  const EDGE = () => Math.max(16, Math.round(sr * 0.003));          // 3-ms-Übergänge an den Kanten, damit nichts knackt
  let edClip = null;                                                // Zwischenablage (auch spurübergreifend)
  function edUR() { $('edUndo').disabled = !(ed.t && ed.t.hist.length); $('edRedo').disabled = !(ed.redo && ed.redo.length); $('edPaste').disabled = !edClip; $('edClipInfo').textContent = edClip ? 'Zwischenablage: ' + (edClip.l.length / sr).toFixed(3).replace('.', ',') + ' s' : ''; }
  function snapOf(t) { return { ts: performance.now(), layers: t.layers.slice(), offs: t.layers.map(ly => !!ly.off), L: t.L, baseL, bpmv: bpm(), origPos: t.origPos, origBars: t.origBars, od: t.orig ? { downs: t.orig.downs, bars: t.orig.bars, data: t.orig.data, bpm: t.orig.bpm, barMed: t.orig.barMed } : null }; }
  // Gemeinsame Ausführung: fn(kanal, kopie) ändert die Kopie im Bereich [s, e)
  function edApply(label, fn, opts) {
    const t = ed.t; if (!t || !t.L || rec) return;
    const s0 = ed.s, e0 = ed.e; if (e0 - s0 < 2) return;
    edSnap(label);
    t.layers = [smap(t.mix, (a, ch) => { const o = a.slice(); fn(o, a, s0, e0, ch); return o; })];
    rebuildMix(t); if (t.src) startTrack(t);
    if (!(opts && opts.keepKey)) detectTrackKey(t);
    if (ed.loop) restartLoopSel();
    edInfo(); edUR(); update(); kick();
    setStatus('Spur ' + (t.i + 1) + ': ' + label + ' (' + fmtLen(e0 - s0) + '). Mit ↶ zurücknehmen.');
  }
  // Übergang an einer Kante: von alt (Original) zu neu (Kopie) über n Abtastwerte, gleiche Leistung
  function xfadeEdge(o, a, at, n, toNew) {
    for (let i = 0; i < n; i++) { const p = at + i; if (p < 0 || p >= o.length) continue; const g = (i + 0.5) / n, wn = toNew ? Math.sin(g * Math.PI / 2) : Math.cos(g * Math.PI / 2), wo = toNew ? Math.cos(g * Math.PI / 2) : Math.sin(g * Math.PI / 2); o[p] = o[p] * wn + a[p] * wo; }
  }
  const edges = (o, a, s0, e0) => { const n = Math.min(EDGE(), (e0 - s0) >> 2); xfadeEdge(o, a, s0, n, true); xfadeEdge(o, a, e0 - n, n, false); };
  function copySel() { const t = ed.t; if (!t) return null; return { l: t.mix.l.slice(ed.s, ed.e), r: t.mix.r === t.mix.l ? null : t.mix.r.slice(ed.s, ed.e) }; }
  $('edCopy').addEventListener('click', () => { if (!ed.t) return; edClip = copySel(); edUR(); setStatus('Auswahl kopiert (' + fmtLen(ed.e - ed.s) + ').'); });
  $('edCut').addEventListener('click', () => { if (!ed.t) return; edClip = copySel(); edApply('ausgeschnitten', (o, a, s0, e0) => { o.fill(0, s0, e0); edges(o, a, s0, e0); }, { keepKey: false }); });
  $('edSilence').addEventListener('click', () => edApply('Stille', (o, a, s0, e0) => { o.fill(0, s0, e0); edges(o, a, s0, e0); }));
  // Einfügen: überschreibt ab dem Anfang-Griff (bis höchstens zum Loop-Ende)
  $('edPaste').addEventListener('click', () => {
    if (!ed.t || !edClip) return;
    const len = Math.min(edClip.l.length, ed.t.L - ed.s); if (len < 2) return;
    const save = ed.e; ed.e = ed.s + len;
    edApply('eingefügt', (o, a, s0, e0, ch) => { const src = ch === 1 && edClip.r ? edClip.r : edClip.l; o.set(src.subarray(0, e0 - s0), s0); edges(o, a, s0, e0); });
    if (save < ed.e) ed.e = ed.s + len; edInfo();
  });
  // Duplizieren: Auswahl direkt dahinter noch einmal (überschreibt, bis zum Loop-Ende)
  $('edDup').addEventListener('click', () => {
    const t = ed.t; if (!t) return;
    const len = ed.e - ed.s, at = ed.e, n = Math.min(len, t.L - at); if (n < 2) { setStatus('Hinter der Auswahl ist kein Platz mehr im Loop.'); return; }
    const s1 = ed.s, e1 = ed.e; ed.s = at; ed.e = at + n;
    edApply('dupliziert', (o, a, s0, e0) => { o.set(a.subarray(s1, s1 + (e0 - s0)), s0); edges(o, a, s0, e0); });
  });
  $('edReverse').addEventListener('click', () => edApply('umgekehrt', (o, a, s0, e0) => { for (let i = s0, j = e0 - 1; i < e0; i++, j--) o[i] = a[j]; edges(o, a, s0, e0); }));
  $('edFadeIn').addEventListener('click', () => edApply('eingeblendet', (o, a, s0, e0) => { const n = e0 - s0; for (let i = 0; i < n; i++) o[s0 + i] *= Math.sin((i + 0.5) / n * Math.PI / 2); }, { keepKey: true }));
  $('edFadeOut').addEventListener('click', () => edApply('ausgeblendet', (o, a, s0, e0) => { const n = e0 - s0; for (let i = 0; i < n; i++) o[s0 + i] *= Math.cos((i + 0.5) / n * Math.PI / 2); }, { keepKey: true }));
  function gainSel(db, label) {
    const g = Math.pow(10, db / 20);
    edApply(label, (o, a, s0, e0) => { const n = Math.min(EDGE(), (e0 - s0) >> 2); for (let i = s0; i < e0; i++) { const k = i - s0, m = e0 - 1 - i, w = k < n ? (k + 0.5) / n : m < n ? (m + 0.5) / n : 1; o[i] = a[i] * (1 + (g - 1) * w); } }, { keepKey: true });
  }
  $('edGainDn').addEventListener('click', () => gainSel(-3, 'leiser (−3 dB)'));
  $('edGainUp').addEventListener('click', () => gainSel(3, 'lauter (+3 dB)'));
  // Normalisieren: lauteste Stelle der Auswahl auf −1 dBFS (beide Kanäle gleich behandelt)
  $('edNorm').addEventListener('click', () => {
    const t = ed.t; if (!t) return; let p = 0;
    for (const x of [t.mix.l, t.mix.r]) for (let i = ed.s; i < ed.e; i++) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > p) p = v; }
    if (p < 1e-4) { setStatus('Die Auswahl ist still – nichts zu normalisieren.'); return; }
    gainSel(20 * Math.log10(Math.pow(10, -1 / 20) / p), 'normalisiert (−1 dBFS)');
  });
  // Editor-Rückgängig/Wiederholen (löscht die Spur nie)
  function edUndo() {
    const t = ed.t; if (!t) return;
    if (!t.hist.length) { setStatus('Im Editor gibt es nichts mehr zurückzunehmen.'); return; }
    const s0 = ed.s, e0 = ed.e; (ed.redo = ed.redo || []).push(snapOf(t));
    applySnap(t, t.hist.pop()); detectTrackKey(t);
    ed.s = Math.min(s0, t.L - 1); ed.e = Math.min(e0, t.L); if (ed.e <= ed.s) { ed.s = 0; ed.e = t.L; }
    ed.lastOp = null; edInfo(); edUR(); update(); kick(); setStatus('Spur ' + (t.i + 1) + ': Schritt zurückgenommen.');
  }
  function edRedo() {
    const t = ed.t; if (!t || !ed.redo || !ed.redo.length) return;
    const s0 = ed.s, e0 = ed.e; t.hist.push(snapOf(t));
    applySnap(t, ed.redo.pop()); detectTrackKey(t);
    ed.s = Math.min(s0, t.L - 1); ed.e = Math.min(e0, t.L); if (ed.e <= ed.s) { ed.s = 0; ed.e = t.L; }
    ed.lastOp = null; edInfo(); edUR(); update(); kick(); setStatus('Spur ' + (t.i + 1) + ': Schritt wiederholt.');
  }
  $('edUndo').addEventListener('click', edUndo);
  $('edRedo').addEventListener('click', edRedo);
  // ---- Ganzen Loop verschieben (Ziehen), Magnet: gegriffener Anschlag rastet an Takt/Schlag/16tel ein ----
  const moveBtn = $('edMove'), magEl = $('edMag');
  magEl.value = loadPref('3nps-edmag', 'bar'); magEl.addEventListener('change', () => savePref('3nps-edmag', magEl.value));
  function setMove(on) { ed.moving = !!on; moveBtn.setAttribute('aria-pressed', String(!!on)); edEl.classList.toggle('ed-moving', !!on); kick(); }
  moveBtn.addEventListener('click', () => setMove(!ed.moving));
  // v76: Metronom im Editor – klickt auf jeden Schlag des Rasters der bearbeiteten Spur (Eins höher), solange sie läuft
  const clickBtn = $('edClick'); let edClick = loadPref('3nps-edclick', '0') === '1', clkNext = 0, clkKey = '';
  const showClick = () => { if (!clickBtn) return; clickBtn.classList.toggle('active', edClick); clickBtn.setAttribute('aria-pressed', String(edClick)); };
  if (clickBtn) { showClick(); clickBtn.addEventListener('click', () => { edClick = !edClick; savePref('3nps-edclick', edClick ? '1' : '0'); showClick(); clkNext = 0; }); }
  setInterval(() => {
    if (!edClick || !ed.t || !ed.t.L || !ed.t.src || !audioCtx || document.hidden) { clkNext = 0; return; }
    const t = ed.t, L = t.L, key = anchor + '|' + L + '|' + t.mix;
    let beats, bars; try { beats = gridPoints(4).filter(p => p < L - 2); bars = gridPoints(1).filter(p => p < L - 2); } catch (e) { return; }
    if (!beats.length) return;
    if (key !== clkKey) { clkKey = key; clkNext = 0; }
    const now = nowFrame(), from = Math.max(now + Math.round(sr * 0.005), clkNext), until = now + Math.round(sr * 0.15), c0 = Math.floor((from - anchor) / L);
    for (let c = c0; c <= c0 + 1; c++) for (const p of beats) {
      const f = anchor + c * L + p; if (f < from || f >= until) continue;
      scheduleClick(f / sr, bars.some(b => Math.abs(b - p) < 2)); clkNext = f + 1;
    }
  }, 30);
  function magPoints() { const g = magEl.value; return g === 'off' ? null : gridPoints(g === 'bar' ? 1 : g === 'beat' ? 4 : 16); }
  function moveTarget(clientX) {
    const r = edCv.getBoundingClientRect(), fpp = span() / Math.max(1, r.width), L = ed.t.L;
    let target = ed.mv.grab + (clientX - ed.mv.x0) * fpp, snapped = null;
    const pts = magPoints();
    if (pts) {
      const tw = ((target % L) + L) % L; let best = null, bd = Infinity;
      for (const p of pts) { const q = Math.abs(p - tw); if (q < bd) { bd = q; best = p; } }
      if (best != null && bd / fpp <= 28) { target += best - tw; snapped = best; }
    }
    ed.mv.off = Math.round(target - ed.mv.grab); ed.mv.snap = snapped;
  }
  function setHandle(h) { ed.h = h; $('edHS').classList.toggle('active', h === 's'); $('edHE').classList.toggle('active', h === 'e'); edInfo(); }
  $('edHS').addEventListener('click', () => setHandle('s'));
  $('edHE').addEventListener('click', () => setHandle('e'));
  function edNudge(df) {
    if (!ed.t) return;
    const minLen = Math.round(sr * 0.1);
    if (ed.h === 's') ed.s = Math.max(0, Math.min(ed.e - minLen, ed.s + df));
    else ed.e = Math.min(ed.t.L, Math.max(ed.s + minLen, ed.e + df));
    const f = ed[ed.h], sp = span();                       // Griff im Blick behalten
    if (f < ed.v0 || f > ed.v0 + sp) { ed.v0 = f - sp / 2; clampView(); }
    if (ed.loop) restartLoopSel();
    edInfo(); kick();
  }
  $('edNmL').addEventListener('click', () => edNudge(-Math.round(sr / 1000)));
  $('edNmR').addEventListener('click', () => edNudge(Math.round(sr / 1000)));
  $('edNsL').addEventListener('click', () => edNudge(-1));
  $('edNsR').addEventListener('click', () => edNudge(1));
  // Position als Takt · Schlag + ms und Sekunden
  function posText(f) {
    const d = trackDowns(ed.t); let i = 0; while (i + 1 < d.length && d[i + 1] <= f) i++;
    const bl = (d[i + 1] != null ? d[i + 1] - d[i] : barFrames()), bt = bl / 4, k = Math.max(0, Math.floor((f - d[i]) / bt));
    const ms = Math.round((f - d[i] - k * bt) / sr * 1000);
    return 'Takt ' + (i + 1) + ' · Schlag ' + (k + 1) + (ms ? ' + ' + ms + ' ms' : '') + ' · ' + (f / sr).toFixed(3).replace('.', ',') + ' s';
  }
  function edInfo() {
    if (!ed.t) return;
    $('edInfo').textContent = 'Auswahl ' + fmtLen(ed.e - ed.s) + ' von ' + fmtLen(ed.t.L);
    $('edOffset').textContent = 'Versatz ' + (ed.offMs > 0 ? '+' : '') + Math.round(ed.offMs) + ' ms';
    $('edTrim').disabled = ed.s === 0 && ed.e === ed.t.L;
    $('edPos').textContent = (ed.h === 's' ? 'Anfang: ' : 'Ende: ') + posText(ed[ed.h]);
  }
  // Takt-Einsen der Spur in Loop-Koordinaten: aus dem erkannten Raster (folgt dem Gespielten), sonst aus dem Tempo
  function trackDowns(t) {
    if (t.orig && t.origPos != null) {
      const d = t.orig.downs.map(x => x - t.origPos).filter(x => x > -2 && x < t.L + 2);
      if (d.length >= 2) {
        const bm = t.orig.barMed || (d[1] - d[0]);
        while (d[0] > bm * 0.5) d.unshift(d[0] - bm);
        while (d[d.length - 1] < t.L - bm * 0.5) d.push(d[d.length - 1] + bm);
        return d;
      }
    }
    const bf = barOf(t.L), d = []; for (let k = 0; k * bf <= t.L + 1; k++) d.push(k * bf);
    if (d[d.length - 1] < t.L - 1) d.push(d[d.length - 1] + bf);
    return d;
  }
  // Schläge der Spur in Loop-Koordinaten: erkannte Schläge der Datei (folgen dem Gespielten), sonst gleichmäßig je Takt
  function trackBeats(t) {
    const key = t.L + '|' + t.origPos + '|' + bpm() + '|' + (t.orig ? t.orig.downs.length + ':' + t.orig.downs[0] : '-');
    if (t._tb && t._tbKey === key && t._tbOrig === t.orig) return t._tb;
    const d = trackDowns(t), out = [];
    const src = t.orig && t.origPos != null && t.orig.beats && t.orig.beats.length > 4 ? t.orig.beats : null;
    let j = 0;
    for (let i = 0; i + 1 < d.length; i++) for (let k = 0; k < 4; k++) {
      let f = d[i] + (d[i + 1] - d[i]) * k / 4;
      if (src && k) {
        const want = f + t.origPos, tol = (d[i + 1] - d[i]) / 16;
        while (j + 1 < src.length && src[j + 1] <= want) j++;
        let bestF = null; for (const q of [src[j], src[j + 1]]) if (q != null && Math.abs(q - want) < tol && (bestF == null || Math.abs(q - want) < Math.abs(bestF - want))) bestF = q;
        if (bestF != null) f = bestF - t.origPos;
      }
      out.push({ f, bar: k === 0 });
    }
    t._tb = out; t._tbKey = key; t._tbOrig = t.orig;
    return out;
  }
  function gridPoints(sub) {
    const d = trackDowns(ed.t), pts = [];
    if (sub === 4) { trackBeats(ed.t).forEach(b => pts.push(b.f)); pts.push(d[d.length - 1]); return pts; }
    for (let i = 0; i + 1 < d.length; i++) for (let k = 0; k < sub; k++) pts.push(d[i] + (d[i + 1] - d[i]) * k / sub);
    pts.push(d[d.length - 1]);
    return pts;
  }
  // Nächster Nulldurchgang (Summe L+R) innerhalb ±5 ms – Schnitt ohne Knacken
  function zeroNear(t, f) {
    const L = t.mix.l, R = t.mix.r, w = Math.round(sr * 0.005), v = i => L[i] + R[i];
    f = Math.max(1, Math.min(t.L - 1, f));
    for (let k = 0; k <= w; k++) for (const i of [f - k, f + k]) if (i > 0 && i < t.L && ((v(i - 1) <= 0 && v(i) > 0) || (v(i - 1) >= 0 && v(i) < 0))) return i;
    return f;
  }
  // Anschläge (Onsets) der Spur: Anstieg der Hochton-Energie (Differenzsignal) in ~1,5-ms-Blöcken, gegen einen
  // gleitenden lokalen Pegel (±150 ms) – gehaltene, pulsierende Töne lösen so nicht aus. Mindestabstand 50 ms, ~1 ms genau.
  function trackOnsets(t) {
    if (t._on && t._onFor === t.mix) return t._on;
    const L = t.mix.l, R = t.mix.r, B = 64, n = Math.floor(t.L / B), e = new Float32Array(n), ea = new Float32Array(n);
    let pv = 0;
    for (let k = 0; k < n; k++) {
      let q = 0, qa = 0;
      for (let i = k * B, j = i + B; i < j; i++) { const v = L[i] + R[i], dv = v - pv; pv = v; q += dv * dv; qa += v * v; }
      e[k] = Math.log(q / B + 1e-10); ea[k] = Math.log(qa / B + 1e-10);
    }
    const lag = Math.max(1, Math.round(0.01 * sr / B)), d = new Float32Array(n);
    for (let k = 0; k < n; k++) { let mn = Infinity; for (let j = 1; j <= lag; j++) { const x = e[(k - j + n) % n]; if (x < mn) mn = x; } const x = e[k] - mn; d[k] = x > 0 ? x : 0; }
    // gleitender Median-Ersatz: Mittel über ±150 ms als lokaler Grundpegel der Anstiege
    const W = Math.round(0.15 * sr / B), cs = new Float64Array(n + 1);
    for (let k = 0; k < n; k++) cs[k + 1] = cs[k] + d[k];
    const so = Float32Array.from(ea).sort(), quiet = so[Math.floor(n * 0.1)] + 1.5;
    const gap = Math.round(0.05 * sr / B), out = []; let last = -gap;
    for (let k = 1; k < n - 1; k++) {
      if (d[k] < d[k - 1] || d[k] < d[k + 1] || k - last < gap || ea[k] < quiet) continue;
      const a0 = Math.max(0, k - W), a1 = Math.min(n, k + W + 1), loc = (cs[a1] - cs[a0]) / (a1 - a0);
      if (d[k] < Math.max(2.3, loc * 2.2 + 0.8)) continue;                    // ≈ 10 dB über dem Grundrauschen der Anstiege
      let a = k; while (a > 0 && k - a < lag && e[a - 1] > e[k] - 1.2) a--;  // Beginn: wo der Anstieg einsetzt
      out.push(a * B); last = k;
    }
    t._on = out; t._onFor = t.mix;
    return out;
  }
  function snapF(f) {
    const g = $('edGrid').value, L = ed.t.L;
    if (g === 'free') return Math.round(f);
    if (g === 'zero') return zeroNear(ed.t, Math.round(f));
    if (g === 'onset') {
      let best = Math.round(f), bd = Math.round(sr * 0.25);           // nur einrasten, wenn ein Anschlag nah ist
      for (const o of trackOnsets(ed.t)) { const q = Math.abs(o - f); if (q < bd) { bd = q; best = o; } }
      return Math.max(0, Math.min(L, best));
    }
    const pts = gridPoints(g === 'bar' ? 1 : g === 'beat' ? 4 : g === 'sixteenth' ? 16 : 8);
    let best = 0, bd = Infinity;
    for (const p of pts) { const q = Math.abs(p - f); if (q < bd) { bd = q; best = p; } }
    return Math.max(0, Math.min(L, Math.round(best)));
  }
  // Passt eine neue Länge nicht zu den anderen Spuren, wird sie auf ein Vielfaches des Loops gerundet
  function fitLength(t, L) {
    const os = others(t);
    if (!os.length) return { L, base: L };
    if (L < baseL && os.every(o => o.L % L === 0)) return { L, base: L };
    return { L: Math.max(1, Math.round(L / baseL)) * baseL, base: baseL };
  }
  function padTo(a, L) { if (a.length === L) return a; const o = new Float32Array(L); o.set(a.subarray(0, Math.min(L, a.length))); return o; }
  const padS = (x, L) => x.length === L ? x : smap(x, a => padTo(a, L));
  function afterEdit(t, restartFromTop) {
    stopLoopSel();
    rebuildMix(t);
    if (t.src) { if (restartFromTop && !others(t).length) anchor = nowFrame(); startTrack(t); }
    ed.s = 0; ed.e = t.L; ed.zoom = 1; ed.v0 = 0; showZoom(); edInfo(); edUR(); update(); kick();
  }

  // Loop-Naht: Ende des neuen Loops mit dem Klang direkt vor dem Schnitt überblenden (gleiche Leistung),
  // so geht das Ende nahtlos in den Anfang über. Ohne Material davor: kurze Ein-/Ausblende.
  function seamFade(out, src, s0, Lc, n) {
    if (!n || Lc < n * 4) return out;
    if (s0 >= n && Lc === out.length) {
      for (let i = 0; i < n; i++) { const g = (i + 0.5) / n, p = Lc - n + i; out[p] = out[p] * Math.cos(g * Math.PI / 2) + src[s0 - n + i] * Math.sin(g * Math.PI / 2); }
    } else {
      for (let i = 0; i < n; i++) { const g = (i + 0.5) / n; out[i] *= g; out[Lc - 1 - i] *= g; }
    }
    return out;
  }
  // v100: nach Kürzen/Zuschneiden das Tempo so setzen, dass die Spur wieder ganze Takte ergibt (nur wenn sie allein ist)
  function tempoToLength(t, oldL) {
    if (!$('edAutoBpm') || !$('edAutoBpm').checked || others(t).length || !t.L) return '';
    const bf = sr * 240 / bpm(), nb = Math.max(1, Math.round((oldL || t.L) / bf)), b = nb * 240 / (t.L / sr);
    if (b < 40 || b > 220 || Math.abs(b / bpm() - 1) < 1e-5) return '';
    setTempo(b); return ' Tempo angepasst: ' + bpmTxt(b) + ' BPM (' + nb + ' Takt' + (nb === 1 ? '' : 'e') + ').';
  }
  function trimTo(s0, e0, label) {
    const t = ed.t, len = e0 - s0, oldL = t.L;
    if (len < sr * 0.1) { setStatus('Die Auswahl ist zu kurz.'); return; }
    const f = fitLength(t, len);
    edSnap('trim');
    const fadeN = Math.round((parseInt($('edFade').value) || 0) / 1000 * sr), Lc = Math.min(len, f.L);
    t.layers = [smap(t.mix, a => seamFade(padTo(a.slice(s0, s0 + Lc), f.L), a, s0, Lc, fadeN))];
    t.L = f.L; baseL = f.base;
    if (t.origPos != null) t.origPos += s0;
    afterEdit(t, true);
    const tm = tempoToLength(t, oldL);
    setStatus('Spur ' + (t.i + 1) + ' ' + label + ': ' + fmtLen(t.L) + (f.L !== len ? ' (an die anderen Spuren angepasst)' : '') + '.' + tm);
    detectTrackKey(t); if (tm) { edInfo(); update(); }
  }
  // v100: Auswahl herausschneiden – der Loop wird kürzer (z. B. eine halbe Sekunde zu viel zwischen zwei Takten)
  function deleteSel() {
    const t = ed.t; if (!t || !t.L) return;
    const s0 = ed.s, e0 = ed.e, cut = e0 - s0, oldL = t.L;
    if (cut <= 0 || (s0 === 0 && e0 === t.L)) { setStatus('Erst mit den Griffen den Teil markieren, der heraus soll.'); return; }
    if (t.L - cut < sr * 0.1) { setStatus('Danach wäre der Loop zu kurz.'); return; }
    if (others(t).length) { setStatus('Kürzer machen geht nur, wenn die Spur allein ist – sonst passt sie nicht mehr zu den anderen Spuren. Andere Spuren leeren oder „Ausschneiden“ (macht die Stelle still) verwenden.'); return; }
    edSnap('delete');
    const n = Math.min(Math.round((parseInt($('edFade').value) || 5) / 1000 * sr) || Math.round(sr * 0.005), s0, t.L - e0, Math.floor(cut / 2) || 1), L2 = t.L - cut;
    t.layers = [smap(t.mix, a => {
      const o = new Float32Array(L2); o.set(a.subarray(0, s0), 0); o.set(a.subarray(e0), s0);
      // Übergang: Ende vor der Lücke in den Anfang nach der Lücke überblenden (gleiche Leistung) – kein Knacken
      for (let i = 0; i < n; i++) { const g = (i + 0.5) / n, p = s0 - n + i; if (p < 0) continue; o[p] = a[p] * Math.cos(g * Math.PI / 2) + a[e0 - n + i] * Math.sin(g * Math.PI / 2); }
      return o;
    })];
    t.L = L2; baseL = L2; t.origPos = null;
    afterEdit(t, true);
    const tm = tempoToLength(t, oldL);
    setStatus('Spur ' + (t.i + 1) + ': ' + Math.round(cut / sr * 1000) + ' ms herausgeschnitten, Loop jetzt ' + fmtLen(t.L) + '.' + tm);
    detectTrackKey(t); edInfo(); update();
  }
  $('edTrim').addEventListener('click', () => ed.t && trimTo(ed.s, ed.e, 'zugeschnitten'));
  $('edDel').addEventListener('click', deleteSel);
  $('edAutoBpm').checked = loadPref('3nps-edautobpm', '1') === '1';
  $('edAutoBpm').addEventListener('change', () => savePref('3nps-edautobpm', $('edAutoBpm').checked ? '1' : '0'));
  $('edFade').value = loadPref('3nps-edfade', '5');
  $('edFade').addEventListener('change', () => savePref('3nps-edfade', $('edFade').value));
  // ---- Auswahl in Schleife hören (andere Spuren leise, danach wieder wie vorher) ----
  function startLoopSel(bufOver) {
    const t = ed.t; if (!t || !t.L || rec) return;
    ensureAudio(); sr = audioCtx.sampleRate; stopLoopSel(true);
    if (!bufOver && !t.buf || t.bufFor !== t.mix || t.buf.length !== t.L) { const mono = t.mix.r === t.mix.l, b = audioCtx.createBuffer(mono ? 1 : 2, t.L, sr); b.copyToChannel(t.mix.l, 0); if (!mono) b.copyToChannel(t.mix.r, 1); t.buf = b; t.bufFor = t.mix; }
    const s0 = audioCtx.createBufferSource(), g = audioCtx.createGain(), now = audioCtx.currentTime;
    s0.buffer = bufOver || t.buf; s0.loop = true; s0.loopStart = ed.s / sr; s0.loopEnd = ed.e / sr;
    g.gain.value = parseInt(t.vol.value) / 100; s0.connect(g); g.connect(ensureTrackEq(t).input);
    tracks.forEach(o => { if (o.gain) o.gain.gain.setTargetAtTime(0, now, 0.015); });
    s0.start(now + 0.02, ed.s / sr);
    ed.loop = { s: s0, g, t0: now + 0.02, a: ed.s, b: ed.e };
    $('edLoopSel').setAttribute('aria-pressed', 'true'); $('edLoopSel').textContent = '■ Hören stoppen'; kick();
  }
  function stopLoopSel(keepMute) {
    if (!ed.loop) return;
    try { ed.loop.s.stop(); ed.loop.s.disconnect(); ed.loop.g.disconnect(); } catch (e) {}
    ed.loop = null;
    if (!keepMute && audioCtx) { const now = audioCtx.currentTime; tracks.forEach(o => { if (o.gain) o.gain.gain.setTargetAtTime(parseInt(o.vol.value) / 100, now, 0.015); }); }
    $('edLoopSel').setAttribute('aria-pressed', 'false'); $('edLoopSel').textContent = '↻ Auswahl hören';
  }
  function restartLoopSel() { if (ed.loop && ed.loop.q == null) startLoopSel(); else if (ed.loop) stopLoopSel(); }
  $('edLoopSel').addEventListener('click', () => { if (ed.loop) stopLoopSel(); else startLoopSel(); });
  // Fußpedal im Vollbild-Editor: ◀ 1 ms · 1 ms ▶ · Griff wechseln · Auswahl hören
  function edPedal(id) {
    if (!ed.t || edEl.hidden || !edEl.classList.contains('ed-full')) return false;
    if (id === 'foot0') edNudge(-Math.round(sr / 1000));
    else if (id === 'foot1') edNudge(Math.round(sr / 1000));
    else if (id === 'foot2') setHandle(ed.h === 's' ? 'e' : 's');
    else if (id === 'all') { if (ed.loop) stopLoopSel(); else startLoopSel(); }
    return true;
  }
  $('edHalf').addEventListener('click', () => ed.t && trimTo(0, Math.round(ed.t.L / 2), 'halbiert'));
  $('edDouble').addEventListener('click', () => {
    const t = ed.t; if (!t) return;
    const f = fitLength(t, t.L * 2);
    if (f.L > sr * MAXSEC) { setStatus('Verdoppeln geht nicht: Die Spur wäre länger als 10 Minuten (zu viel für den Speicher des iPads).'); return; }
    edSnap('double');
    t.layers = [smap(t.mix, a => { const d = new Float32Array(a.length * 2); d.set(a, 0); d.set(a, a.length); return padTo(d, f.L); })]; t.L = f.L; baseL = f.base;
    afterEdit(t, false);
    setStatus('Spur ' + (t.i + 1) + ' verdoppelt: ' + fmtLen(t.L) + '.');
  });

  // Feinabgleich: Anschläge der Spur auf die der Referenz legen (Kreuzkorrelation, höchstens ±60 ms bzw. 1/8 Schlag).
  // Anschlagkurve: logarithmischer Energieanstieg in 1-ms-Blöcken – Gitarre, Bass und Drums lassen sich so vergleichen,
  // weil nur der Beginn eines Tons zählt, nicht seine Lautstärke oder Länge.
  function alignEnv(x, D) {
    const n = Math.floor(x.length / D), e = new Float32Array(n); let prev = 0;
    for (let i = 0; i < n; i++) { let q = 0; for (let j = i * D, je = j + D; j < je; j++) { const v = x[j], y = v - 0.95 * prev; prev = v; q += y * y; } e[i] = q / D; }
    const so = Float32Array.from(e).sort(), floor = (so[n >> 1] || 0) * 0.05 + 1e-12;
    const lag = Math.max(1, Math.round(0.006 * sr / D)), o = new Float32Array(n);
    for (let i = 0; i < n; i++) { const d = Math.log(e[i] + floor) - Math.log(e[(i - lag + n) % n] + floor); o[i] = d > 0 ? d : 0; }
    const w = Math.max(1, Math.round(0.0015 * sr / D)), sm = new Float32Array(n);
    for (let i = 0; i < n; i++) { let q = 0; for (let k = -w; k <= w; k++) q += o[(i + k + n) % n]; sm[i] = q; }
    return sm;
  }
  function fineAlign(t, refs) {
    const os = (refs || others(t)).filter(o => o !== t && o.L && o.mix); if (!os.length || !t.mix) return null;
    const D = Math.max(8, Math.round(sr / 1000)), et = alignEnv(monoOf(t.mix), D), n = et.length;
    const ref = new Float32Array(n);
    os.forEach(o => { const eo = alignEnv(monoOf(o.mix), D), no = eo.length; for (let i = 0; i < n; i++) ref[i] += eo[i % no]; });
    let mt = 0, mr = 0; for (let i = 0; i < n; i++) { mt += et[i]; mr += ref[i]; } mt /= n; mr /= n;
    let st = 0, sr2 = 0; for (let i = 0; i < n; i++) { st += (et[i] - mt) ** 2; sr2 += (ref[i] - mr) ** 2; }
    const norm = Math.sqrt(st * sr2) || 1;
    const cc = lag => { let c = 0; for (let i = 0; i < n; i++) c += (et[(i + lag + n) % n] - mt) * (ref[i] - mr); return c / norm; };
    const R = Math.max(2, Math.round(Math.min(0.06, 60 / bpm() / 8) * sr / D));
    const v = new Float32Array(2 * R + 1); for (let l = -R; l <= R; l++) v[l + R] = cc(l);
    let best = 0; for (let l = -R; l <= R; l++) if (v[l + R] > v[best + R]) best = l;
    let frac = 0;
    if (best > -R && best < R) { const a = v[best + R - 1], b = v[best + R], c = v[best + R + 1], den = a - 2 * b + c; if (den < 0) frac = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den)); }
    return { lagF: (best + frac) * D, ncc: v[best + R], gain: v[best + R] - v[R], edge: Math.abs(best) >= R - 1 };
  }
  function rotateTrack(t, k) {
    k = Math.round(k); if (!k) return;
    t.layers = keepOff(t.layers, t.layers.map(ly => smap(ly, a => { const L = a.length, kk = mod(k, L), o = new Float32Array(L); o.set(a.subarray(L - kk), 0); o.set(a.subarray(0, L - kk), kk); return o; })));
    if (t.origPos != null) t.origPos -= k;
    rebuildMix(t); if (t.src) startTrack(t);
  }
  // Ergebnis prüfen: nur echte, klare Spitzen im Suchbereich (nicht am Rand, deutlich besser als ohne Verschiebung)
  const alignOk = r => r && !r.edge && r.ncc >= 0.25 && r.gain >= 0.02 && Math.abs(r.lagF / sr * 1000) >= 2;
  function autoAlign(t, quiet, refs) {
    const r = fineAlign(t, refs);
    if (!r) { if (!quiet) setStatus('Feinabgleich braucht mindestens eine weitere Spur.'); return null; }
    const ms = r.lagF / sr * 1000;
    if (!alignOk(r)) { if (!quiet) setStatus('Spur ' + (t.i + 1) + ' sitzt schon genau auf den anderen Spuren' + (r.ncc < 0.25 ? ' (kaum gemeinsame Anschläge zum Vergleichen).' : '.')); return 0; }
    if (!quiet) snapshot(t);
    rotateTrack(t, -r.lagF);
    if (ed.t === t) { ed.offMs -= ms; edInfo(); }
    return ms;
  }
  // Neue Aufnahme auf Spur 2/3: automatisch an Spur 1 angleichen (rückgängig machbar)
  function alignNewTake(t) {
    if (!autoAlignEl.checked) return '';
    const refs = tracks[0] !== t && tracks[0].L ? [tracks[0]] : others(t);
    if (!refs.length) return '';
    const r = fineAlign(t, refs);
    if (!alignOk(r)) return '';
    snapshot(t);
    rotateTrack(t, -r.lagF);
    const ms = r.lagF / sr * 1000, who = refs.length === 1 && refs[0] === tracks[0] ? 'Spur 1' : 'die anderen Spuren';
    return ' Timing an ' + who + ' angeglichen (' + (ms > 0 ? Math.round(ms) + ' ms früher' : Math.round(-ms) + ' ms später') + ', ↶ nimmt es zurück).';
  }

  // Verschieben (rotiert den Loop in sich, alle Overdubs mit)
  // keepGrid: das Taktraster bleibt stehen, nur der Inhalt wandert (Loop verschieben mit Magnet)
  function rotate(k, keepGrid) {
    const t = ed.t; if (!t) return;
    k = Math.round(k); if (!k) return;
    edSnap('nudge');
    t.layers = keepOff(t.layers, t.layers.map(ly => smap(ly, a => {
      const L = a.length, kk = mod(k, L), o = new Float32Array(L);
      o.set(a.subarray(L - kk), 0); o.set(a.subarray(0, L - kk), kk);
      return o;
    })));
    ed.offMs += k / sr * 1000;
    if (t.origPos != null && !keepGrid) t.origPos -= k;
    rebuildMix(t); if (t.src) startTrack(t);
    edInfo(); kick();
  }
  edEl.querySelectorAll('[data-nudge]').forEach(b => b.addEventListener('click', () => {
    const v = b.dataset.nudge;
    rotate(v === 'beat' ? beatFrames() : v === '-beat' ? -beatFrames() : parseFloat(v) / 1000 * sr);
  }));
  $('edAlign').addEventListener('click', () => {
    const t = ed.t; if (!t) return;
    const ms = autoAlign(t, false);
    if (ms) setStatus('Spur ' + (t.i + 1) + ' fein angeglichen: ' + (ms > 0 ? Math.round(ms) + ' ms früher' : Math.round(-ms) + ' ms später') + ' – die Anschläge liegen jetzt auf denen der anderen Spuren.');
    kick();
  });
  // Erster Ton der Spur (Frame vor dem Loopanfang = negativ); null = zu leise
  function firstTone(t) {
    if (!t || !t.L || !t.mix) return null;
    const x = monoOf(t.mix), win = Math.max(1, Math.round(sr * 0.005)), env = [];
    let max = 0;
    for (let i = 0; i < x.length; i += win) {
      let p = 0; const end = Math.min(x.length, i + win);
      for (let j = i; j < end; j++) { const v = x[j] < 0 ? -x[j] : x[j]; if (v > p) p = v; }
      env.push(p); if (p > max) max = p;
    }
    if (max < 1e-3) return null;
    let idx = env.findIndex(v => v > max * 0.3);
    while (idx > 0 && env[idx - 1] > max * 0.06) idx--;
    let first = idx <= 0 ? 0 : idx * win - Math.round(sr * 0.008);
    if (first > t.L / 2) first -= t.L;
    return first;
  }
  // Nach der ersten Aufnahme: Pause am Anfang wegnehmen (Loop drehen, Abspielposition mitnehmen → kein Sprung)
  function leadFix(t) {
    if (!$('loopLeadFix').checked || !t.L || others(t).length || (typeof Rhythm !== 'undefined' && Rhythm.on())) return;
    const first = firstTone(t);
    if (first == null || first < sr * 0.04 || first > t.L / 2) return;
    snapshot(t);
    anchor += first;                                    // gleiche Stelle hörbar wie vorher
    rotateTrack(t, -first);
    detectTrackKey(t); update(); kick();
    setStatus('Pause am Anfang weggenommen (' + Math.round(first / sr * 1000) + ' ms) – der erste Ton liegt jetzt auf Takt 1. ↶ nimmt es zurück.');
  }
  $('loopLeadFix').checked = loadPref('3nps-leadfix', '1') === '1';
  $('loopLeadFix').addEventListener('change', () => savePref('3nps-leadfix', $('loopLeadFix').checked ? '1' : '0'));
  $('edAuto').addEventListener('click', () => {
    const t = ed.t; if (!t) return;
    const first = firstTone(t);
    if (first == null) { setStatus('Die Spur ist zu leise für Auto-Sync.'); return; }
    if (Math.abs(first) < sr * 0.003) { setStatus('Der erste Ton sitzt schon auf dem Loopanfang.'); return; }
    rotate(-first);
    setStatus('Spur ' + (t.i + 1) + ': erster Ton auf den Loopanfang geschoben (' + Math.round(-first / sr * 1000) + ' ms).');
  });

  // An die Loop-Länge anpassen (strecken/stauchen, Tonhöhe ändert sich dabei leicht)
  // Zeitdehnung ohne Tonhöhenänderung (WSOLA), als Schleife gelesen und geschrieben → nahtloser Loop
  // Stereo: die Schnittpositionen werden aus der Mono-Summe bestimmt und auf beide Kanäle gleich angewendet –
  // so bleiben Stereobild und Phase zwischen links und rechts erhalten.
  function stretch(x, n) {
    if (x && x.l) {
      if (n === x.length) return smap(x, a => a.slice());
      const pos = wsolaPos(monoOf(x), n), a = wsolaApply(x.l, n, pos);
      return SP(a, x.r === x.l ? a : wsolaApply(x.r, n, pos));
    }
    if (n === x.length) return x.slice();
    return wsolaApply(x, n, wsolaPos(x, n));
  }
  // v96: bessere Zeitdehnung (Signalsmith Stretch, MIT) offline im Worker; bei Fehler/Zeitüberschreitung das eigene Verfahren.
  // loop=true: Ende und Anfang werden als Nachbarn mitgerechnet → nahtlose Schleife.
  let ssW = null, ssBad = false, ssId = 0; const ssWait = {};
  function ssWorker() {
    if (ssW || ssBad) return ssW;
    try {
      ssW = new Worker('stretch/worker.js');
      ssW.onmessage = e => { const p = ssWait[e.data.id]; if (p) { delete ssWait[e.data.id]; p(e.data); } };
      ssW.onerror = () => { ssBad = true; Object.keys(ssWait).forEach(k => { ssWait[k]({ err: 'worker' }); delete ssWait[k]; }); };
    } catch (e) { ssBad = true; ssW = null; }
    return ssW;
  }
  function stretchHQ(x, n, loop) {
    const old = () => stretch(x, n);
    if (!x || !x.l || n === x.length) return Promise.resolve(old());
    const w = ssWorker(); if (!w) return Promise.resolve(old());
    const m = x.length, rate = m / n, P = loop ? Math.min(Math.round(0.25 * (x.sr || sr)), m >> 1) : 0;
    const ext = c => { if (!P) return c.slice(); const o = new Float32Array(m + 2 * P); o.set(c.subarray(m - P), 0); o.set(c, P); o.set(c.subarray(0, P), P + m); return o; };
    const L = ext(x.l), R = x.r && x.r !== x.l ? ext(x.r) : null, Pn = Math.round(P / rate), N = n + 2 * Pn;
    const id = ++ssId, t0 = performance.now();
    return new Promise(res => {
      const tm = setTimeout(() => { delete ssWait[id]; res(old()); }, 4000 + m / (x.sr || sr) * 1500);
      ssWait[id] = d => {
        clearTimeout(tm);
        if (d.err || !d.l || d.l.length !== N) { res(old()); return; }
        const cut = a => Pn ? a.slice(Pn, Pn + n) : a, l = cut(d.l);
        window.__ssMs = Math.round(performance.now() - t0);
        res(SP(l, d.r ? cut(d.r) : l));
      };
      w.postMessage({ id, l: L, r: R, n: N, sr: x.sr || sr }, R ? [L.buffer, R.buffer] : [L.buffer]);
    });
  }
  const wsolaW = () => sr > 30000 ? 2048 : 1024;
  function wsolaPos(x, n) {
    const m = x.length, W = wsolaW(), Hs = W >> 1, Ha = Hs * m / n, D = W >> 2;
    const X = i => x[((i % m) + m) % m];
    const corr = (a, b, step) => { let s = 0; for (let i = 0; i < Hs; i += step) s += X(a + i) * X(b + i); return s; };
    const frames = Math.ceil(n / Hs), pos = new Int32Array(frames);
    let prev = 0;
    for (let k = 0; k < frames; k++) {
      const nominal = Math.round(k * Ha);
      let p = nominal;
      if (k > 0) {
        const nat = prev + Hs; let best = -Infinity, bd = 0;
        for (let d = -D; d <= D; d += 8) { const c = corr(nat, nominal + d, 4); if (c > best) { best = c; bd = d; } }
        const c0 = bd; best = -Infinity;
        for (let d = c0 - 8; d <= c0 + 8; d++) { const c = corr(nat, nominal + d, 2); if (c > best) { best = c; bd = d; } }
        p = nominal + bd;
      }
      pos[k] = p; prev = p;
    }
    return pos;
  }
  function wsolaApply(x, n, pos) {
    const m = x.length, W = wsolaW(), Hs = W >> 1;
    const win = new Float32Array(W); for (let i = 0; i < W; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / W);
    const out = new Float32Array(n), wsum = new Float32Array(n);
    for (let k = 0; k < pos.length; k++) {
      const o = k * Hs, p = pos[k];
      for (let i = 0; i < W; i++) { const j = (o + i) % n; out[j] += x[(((p + i) % m) + m) % m] * win[i]; wsum[j] += win[i]; }
    }
    for (let i = 0; i < n; i++) if (wsum[i] > 1e-6) out[i] /= wsum[i];
    return out;
  }
  function resample(ly, n) {
    if (ly && ly.l) return smap(ly, a => resample(a, n));
    const o = new Float32Array(n), r = ly.length / n, last = ly.length - 1;
    for (let i = 0; i < n; i++) { const x = i * r, j = Math.floor(x), f = x - j; o[i] = ly[j] * (1 - f) + ly[j < last ? j + 1 : last] * f; }
    return o;
  }
  $('edFit').addEventListener('click', () => {
    const t = ed.t; if (!t) return;
    const os = others(t);
    const unit = os.length ? baseL : barFrames();
    const target = Math.max(1, Math.round(t.L / unit)) * unit, ratio = target / t.L;
    if (Math.abs(ratio - 1) < 0.0005) { setStatus('Die Länge passt bereits genau.'); return; }
    if (Math.abs(ratio - 1) > 0.35) { setStatus('Der Unterschied ist größer als 35 %. Schneide die Spur zuerst ungefähr passend zu.'); return; }
    edSnap('fit');
    t.layers = keepOff(t.layers, t.layers.map(ly => stretch(ly, target)));
    t.L = target; if (!os.length) baseL = target;
    t.origPos = null;
    afterEdit(t, true);
    setStatus('Spur ' + (t.i + 1) + ' auf ' + fmtLen(target) + ' angepasst – Tempo gedehnt, Tonhöhe bleibt.');
  });

  // Tempo so setzen, dass die Spur genau eine ganze Zahl von Takten lang ist
  $('edTempo').addEventListener('click', () => {
    const t = ed.t; if (!t) return;
    const secs = t.L / sr, cur = bpm();
    let best = null;
    [1, 2, 3, 4, 6, 8, 12, 16].forEach(nb => {
      const b = nb * 240 / secs;
      if (b >= 40 && b <= 200 && (!best || Math.abs(b - cur) < Math.abs(best.b - cur))) best = { nb, b };
    });
    if (!best) { setStatus('Für diese Länge passt kein Tempo zwischen 40 und 200 BPM.'); return; }
    setTempo(best.b);
    setStatus('Tempo ' + bpmTxt(best.b) + ' BPM: Spur ' + (t.i + 1) + ' entspricht ' + best.nb + ' Takt' + (best.nb === 1 ? '' : 'en') + '. Drums und Taktkreis laufen jetzt passend.');
    edInfo(); update(); kick();
  });

  // v83: Akkord-Korrekturen je Datei (Schlüssel wie beim Gesangstext: Name|Länge), Zeit in 10-ms-Schritten im Original
  const fixKey = t => (t.orig.name || 'Datei') + '|' + Math.round((t.orig.data.l || t.orig.data).length / sr * 10);
  let fixCache = null, fixAt = 0;
  const loadFixes = () => { try { return JSON.parse(localStorage.getItem('3nps-chordfix') || '{}') || {}; } catch (e) { return {}; } };
  function chordFixOf(t) {
    if (!t.orig || t.origPos == null || !t.orig.data) return null;
    if (!fixCache || performance.now() - fixAt > 500) { fixCache = loadFixes(); fixAt = performance.now(); }
    const k = fixKey(t); if (fixCache[k]) return fixCache[k];
    const old = (t.orig.name || 'Datei') + '|3600'; return fixCache[old] || null;     // v85: Dateien, die früher auf 6 Minuten gekürzt waren
  }
  // Taktraster der geladenen Datei mit umrechnen: 2× = jeder Takt wird zu zwei Takten, ½ = zwei Takte werden einer
  function regridOrig(t, factor) {
    const o = t.orig; if (!o) return;
    let d = o.downs;
    if (factor === 2) { const nd = []; for (let i = 0; i < d.length - 1; i++) nd.push(d[i], Math.round((d[i] + d[i + 1]) / 2)); nd.push(d[d.length - 1]); d = nd; }
    else {
      let keep = 0;
      if (t.origPos != null) { let bi = 0, bd = Infinity; d.forEach((x, i) => { const q = Math.abs(x - t.origPos); if (q < bd) { bd = q; bi = i; } }); keep = bi % 2; }
      d = d.filter((_, i) => i % 2 === keep);
    }
    if (d.length < 2) return;
    o.downs = d; o.bars = d.length - 1; o.bpm *= factor; o.barMed = (d[d.length - 1] - d[0]) / o.bars;
    fillSrc();
  }
  // v77: Tempo vorgeben → Datei mit diesem Tempo neu rastern (lädt die Spur neu, gleicher Ausschnitt)
  setTimeout(() => { const i = $('edReBpm'); if (i) i.value = bpmTxt(bpm()).replace(',', '.'); }, 0);
  $('edReGrid').addEventListener('click', async () => {
    const t = ed.t, v = parseFloat(String($('edReBpm').value).replace(',', '.'));
    if (!t || !t.orig || !t.orig.file) { setStatus('Das geht mit einer in dieser Sitzung geladenen Songdatei – lade die Datei dafür neu.'); return; }
    if (!(v >= 40 && v <= 240)) { setStatus('Bitte ein Tempo zwischen 40 und 240 BPM eintragen.'); return; }
    const c = Object.assign({}, t.orig.choice || { mode: 'all' }, { bpm: v });
    if (c.mode === 'part') c.mode = 'all';                    // Takte zählen sich neu – ganze Datei
    closeEditor(); await importFile(t, t.orig.file, c);
  });
  $('edTempoHalf').addEventListener('click', () => {
    const v = bpm() / 2; if (v < 40) return;
    setTempo(v); if (ed.t) regridOrig(ed.t, 0.5);
    setStatus('Tempo halbiert: ' + bpmTxt(v) + ' BPM' + (ed.t && ed.t.orig ? ', Taktraster der Datei angepasst (' + ed.t.orig.bars + ' Takte).' : '.')); edInfo(); kick();
  });
  $('edTempoDouble').addEventListener('click', () => {
    const v = bpm() * 2; if (v > 240) return;
    setTempo(v); if (ed.t) regridOrig(ed.t, 2);
    setStatus('Tempo verdoppelt: ' + bpmTxt(v) + ' BPM' + (ed.t && ed.t.orig ? ', Taktraster der Datei angepasst (' + ed.t.orig.bars + ' Takte).' : '.')); edInfo(); kick();
  });

  // ---- Loop prüfen und nacharbeiten ----
  async function checkLoop(t) {
    if (!t || !t.L) return null;
    const ref = t.mix;
    const lp = await Analyzer.loop(chans(t.mix), sr, { hintBpm: bpm() });
    if (t.mix !== ref) return null;                            // inzwischen geändert
    return { lp, click: seamClickS(t.mix) };
  }
  function showCheck(res) {
    const box = $('edCheckRes');
    if (!res || !res.lp || res.lp.confidence < 2) {
      box.innerHTML = '<li class="warn">Kein klarer Takt in dieser Spur erkennbar (zu leise oder ohne Rhythmus).</li>';
      return { ok: false };
    }
    const lp = res.lp, items = [];
    const lenOk = Math.abs(lp.lenErrMs) < 8, offMs = lp.downOffsetSec * 1000, startOk = Math.abs(offMs) < 15, seamOk = res.click < 1;
    items.push([lenOk, 'Länge: ' + lp.bars + ' Takt' + (lp.bars === 1 ? '' : 'e') + (lenOk ? ', genau' : ', ' + (lp.lenErrMs > 0 ? '+' : '') + Math.round(lp.lenErrMs) + ' ms daneben')]);
    items.push([startOk, 'Takt 1: ' + (startOk ? 'liegt am Loopanfang' : 'liegt ' + Math.abs(Math.round(offMs)) + ' ms ' + (offMs > 0 ? 'nach' : 'vor') + ' dem Anfang')]);
    items.push([seamOk, 'Übergang Ende → Anfang: ' + (seamOk ? 'sauber' : 'möglicher Knackser')]);
    items.push([true, 'Tempo im Loop: ' + bpmTxt(lp.bpm) + ' BPM' + (lp.startKept ? ' · Takt 1 = Loopanfang angenommen' : '')]);
    box.innerHTML = items.map(([ok, txt]) => '<li class="' + (ok ? 'ok' : 'warn') + '">' + (ok ? '✓ ' : '⚠ ') + txt + '</li>').join('');
    return { ok: lenOk && startOk && seamOk };
  }
  // Knackser am Übergang: Sprung Ende→Anfang deutlich größer als die Bewegung der Wellenform direkt davor/danach
  function seamClick(x) {
    const n = x.length; if (n < 80) return 0;
    let loc = 0;
    for (let i = 0; i < 32; i++) { loc = Math.max(loc, Math.abs(x[i + 1] - x[i]), Math.abs(x[n - 1 - i] - x[n - 2 - i])); }
    const jump = Math.abs(x[0] - x[n - 1]);
    return jump < 0.01 ? 0 : jump / (3 * Math.max(loc, 1e-4));
  }
  const seamClickS = x => x.r === x.l ? seamClick(x.l) : Math.max(seamClick(x.l), seamClick(x.r));
  function microFade(ly) {
    if (ly && ly.l) return smap(ly, microFade);
    const n = Math.min(Math.round(sr * 0.003), ly.length >> 2), o = ly.slice();
    for (let i = 0; i < n; i++) { const g = i / n; o[i] *= g; o[o.length - 1 - i] *= g; }
    return o;
  }
  $('edCheck').addEventListener('click', async () => {
    const t = ed.t; if (!t) return;
    $('edCheckRes').innerHTML = '<li>Prüfe Takt, Länge und Übergang …</li>';
    const res = await checkLoop(t);
    const v = showCheck(res);
    setStatus(v.ok ? 'Spur ' + (t.i + 1) + ': Loop geprüft, alles passt.' : 'Spur ' + (t.i + 1) + ': Loop geprüft. „Nacharbeiten“ korrigiert die markierten Punkte.');
  });
  $('edFix').addEventListener('click', async () => {
    const t = ed.t; if (!t) return;
    $('edCheckRes').innerHTML = '<li>Analysiere und arbeite nach …</li>';
    const res = await checkLoop(t);
    if (!res || !res.lp || res.lp.confidence < 2) { showCheck(res); setStatus('Nacharbeiten nicht möglich: kein klarer Takt in der Spur.'); return; }
    const lp = res.lp, os = others(t);
    edSnap('fix');
    const steps = [];
    if (t.orig && t.origPos != null) {
      // Aus dem Original neu schneiden: nächste echte Takt-Eins, ganze Takte nach dem Raster der Datei
      const o = t.orig, target = t.origPos;
      let bi = 0, bd = Infinity;
      for (let i = 0; i < o.downs.length - 1; i++) { const d = Math.abs(o.downs[i] - target); if (d < bd) { bd = d; bi = i; } }
      // Taktzahl: Ende der Auswahl ebenfalls auf die nächste Eins
      const endPos = t.origPos + t.L;
      let ei = bi + 1, ed2 = Infinity;
      for (let i = bi + 1; i < o.downs.length; i++) { const d = Math.abs(o.downs[i] - endPos); if (d < ed2) { ed2 = d; ei = i; } }
      const nb = Math.max(1, Math.min(ei - bi, o.bars - bi));
      const r = placeExcerpt(t, bi + 1, nb);
      t.layers = [r.seg]; t.L = r.L;
      steps.push('aus der Datei neu geschnitten: ' + r.msg);
    } else {
      let layers = t.layers, L = t.L;
      const k = Math.round(-lp.downOffsetSec * sr);
      if (Math.abs(k) > sr * 0.003 && !lp.startKept) {
        layers = keepOff(layers, layers.map(ly => smap(ly, a => { const n = a.length, kk = mod(k, n), o = new Float32Array(n); o.set(a.subarray(n - kk), 0); o.set(a.subarray(0, n - kk), kk); return o; })));
        steps.push('Takt 1 an den Anfang gelegt');
      }
      if (!lp.isLoop) {
        const barF = L / lp.barsF, nb = Math.max(1, Math.floor(lp.barsF + 0.02)), target = Math.min(L, Math.round(nb * barF));
        layers = keepOff(layers, layers.map(ly => smap(ly, a => a.slice(0, target)))); L = target;
        steps.push('auf ' + nb + ' ganze Takt' + (nb === 1 ? '' : 'e') + ' gekürzt');
      }
      const nbBars = Math.max(1, Math.round(lp.barsF));
      if (!os.length) {
        baseL = L; setTempo(240 * nbBars / (L / sr));
        steps.push('Tempo ' + bpmTxt(240 * nbBars / (L / sr)) + ' BPM übernommen');
      } else {
        const T = Math.max(1, Math.round(L / baseL)) * baseL, ratio = T / L;
        if (Math.abs(ratio - 1) > 0.0005 && Math.abs(ratio - 1) <= 0.35) { layers = keepOff(layers, layers.map(ly => stretch(ly, T))); steps.push('ins Tempo des Loops gedehnt (Tonhöhe bleibt)'); }
        else if (Math.abs(ratio - 1) > 0.35) { layers = keepOff(layers, layers.map(ly => padS(ly, T))); steps.push('auf Loop-Länge gebracht'); }
        L = T;
      }
      t.layers = layers; t.L = L;
    }
    { // Übergang erst nach dem Neuschnitt bewerten
      const m = S(t.L); t.layers.forEach(ly => { for (let i = 0; i < t.L; i++) { m.l[i] += ly.l[i]; m.r[i] += ly.r[i]; } });
      if (seamClickS(m) >= 1) { t.layers = keepOff(t.layers, t.layers.map(microFade)); steps.push('Übergang geglättet'); }
    }
    afterEdit(t, true);
    detectTrackKey(t);
    // Ergebnis noch einmal prüfen und anzeigen
    const after = await checkLoop(t);
    const v = showCheck(after);
    setStatus('Spur ' + (t.i + 1) + ' nachgearbeitet: ' + (steps.length ? steps.join(', ') : 'nichts zu ändern') + '.' + (v.ok ? ' Geprüft: passt.' : ''));
  });

  // Tonart
  async function detectTrackKey(t) {
    if (!t.L) return null;
    ev('Analyse Spur ' + (t.i + 1));
    scheduleChords(t);
    const xl = t.mix.l, xr = t.mix.r; let sum = 0, n = 0;
    for (let i = 0; i < xl.length; i += 16) { const v = (xl[i] + xr[i]) * 0.5; sum += v * v; n++; }
    if (Math.sqrt(sum / Math.max(1, n)) < 0.002) { t.key = null; showKey(); clearTimeout(t.chTimer); t.chords = null; showChords(t); return null; }
    const ref = t.mix;
    const r = await Analyzer.key(chans(ref), sr);
    if (t.mix !== ref) return t.key;            // inzwischen geändert – neues Ergebnis kommt
    t.key = r.error ? null : r;
    t.keyChroma = r.error ? null : { chroma: r.chroma, mix: ref };
    refineKey(t);
    showKey();
    return t.key;
  }
  // Tonart mit der Akkordfolge nachschärfen (Dur/Parallel-Moll, Tonika auf Takt 1, Kadenzen)
  function refineKey(t) {
    const kc = t.keyChroma, cr = t.chordRaw;
    if (!kc || !cr || kc.mix !== t.mix || cr.mix !== t.mix || typeof keyFromChords !== 'function') return false;
    const k = keyFromChords(cr.segs, kc.chroma, { loop: true, down: cr.down });
    if (!k || (t.key && t.key.pc === k.pc && t.key.major === k.major)) return false;
    t.key = Object.assign({}, t.key || {}, { pc: k.pc, major: k.major, score: k.score, byChords: true });
    return true;
  }
  function showKey() {
    tracks.forEach(t => {
      // neue oder geänderte Tonart melden (Quintenzirkel folgt sofort)
      const ks = t.key ? t.key.pc + (t.key.major ? 'M' : 'm') : '';
      if (ks !== (t.keySent || '')) { t.keySent = ks; document.dispatchEvent(new CustomEvent('trackkey', { detail: { track: t.i, key: t.key ? { pc: t.key.pc, major: !!t.key.major } : null } })); }
      t.keyB.hidden = !t.key;
      if (t.key) { t.keyB.innerHTML = '<small>Tonart</small>' + Analyzer.label(t.key); t.keyB.title = 'Tonart ' + Analyzer.label(t.key) + ' für Griffbrett und Drone übernehmen'; }
    });
    if (ed.t) {
      $('edKeyRes').textContent = ed.t.key ? Analyzer.label(ed.t.key) : 'nicht erkannt';
      $('edKeyApply').hidden = !ed.t.key;
    }
  }
  // ---- Akkorde je Spur (im Hintergrund nach jeder Änderung, je Schlag erkannt) ----
  function scheduleChords(t, delay) {
    clearTimeout(t.chTimer);
    t.chTimer = setTimeout(() => { detectTrackChords(t).catch(() => {}); }, delay == null ? 300 : delay);
  }
  async function detectTrackChords(t) {
    if (!t.L || !t.mix) { t.chords = null; showChords(t); return null; }
    const ref = t.mix, bs = trackBeats(t).filter(b => b.f >= 0 && b.f < t.L);
    if (bs.length < 2) { t.chords = null; showChords(t); return null; }
    const down0 = Math.max(0, bs.findIndex(b => b.bar));
    const r = await Analyzer.chords(chans(ref), sr, bs.map(b => b.f / sr), { loop: true, downIndex: down0 });
    if (t.mix !== ref || !t.L) return t.chords;
    t.chords = r && r.segments && r.segments.length ? normChords(r.segments, t.L) : null;
    if (t.chords) t.chords.tune = r.tuneCents;
    t.chordRaw = t.chords ? { segs: r.segments, down: down0, mix: ref } : null;
    if (refineKey(t)) showKey();
    showChords(t); kick();
    return t.chords;
  }
  // Abschnitte auf [0, L) legen: was über das Loopende hinausreicht, beginnt vorn
  function normChords(segs, L) {
    const out = [];
    segs.forEach(q => {
      let a = Math.round(q.start * sr), e = Math.round(q.end * sr);
      if (a >= L) { a -= L; e -= L; }
      if (e > L) { out.push({ name: q.name, a, e: L }); out.push({ name: q.name, a: 0, e: e - L }); } else out.push({ name: q.name, a, e });
    });
    out.sort((p, q) => p.a - q.a);
    const m = [];
    out.forEach(q => { if (q.e - q.a < 1) return; const l = m[m.length - 1]; if (l && l.name === q.name && Math.abs(l.e - q.a) < 4) l.e = q.e; else m.push(Object.assign({}, q)); });
    return { segs: m, L };
  }
  function chordAt(t, f) { const c = t.chords; if (!c) return -1; for (let i = 0; i < c.segs.length; i++) if (f >= c.segs[i].a && f < c.segs[i].e) return i; return -1; }
  // nächster anderer Akkord nach Abschnitt i (über das Loop-Ende hinweg)
  function nextChord(c, i) {
    const n = c.segs.length, cur = c.segs[i].name;
    for (let k = 1; k < n; k++) { const q = c.segs[(i + k) % n].name; if (q !== '–' && q !== cur) return q; }
    return '';
  }
  function showChords(t) {
    t.chdName = undefined;                       // Spurkopf beim nächsten Bild neu setzen
    if (t.thC && !(t.chords && t.chords.L === t.L)) t.thC.hidden = true;
    if (ed.t === t) showEdChords();
  }
  // Im Editor: Akkorde je Takt als Zeile („Am | F | C G | …“)
  function showEdChords() {
    const el = $('edChords'), t = ed.t; if (!el || !t) return;
    const c = t.chords;
    if (!c || c.L !== t.L || !c.segs.some(q => q.name !== '–')) { el.textContent = 'Akkorde: ' + (t.L ? 'werden erkannt …' : '–'); return; }
    const d = trackDowns(t).filter(x => x > -2 && x < t.L - 2), bars = [];
    for (let i = 0; i < d.length; i++) {
      const a = Math.max(0, d[i]), e = i + 1 < d.length ? d[i + 1] : t.L, names = [];
      c.segs.forEach(q => { if (q.e > a + (e - a) * 0.12 && q.a < e - (e - a) * 0.12 && q.name !== '–' && names[names.length - 1] !== q.name) names.push(q.name); });
      bars.push(names.length ? names.join(' ') : '–');
    }
    el.innerHTML = 'Akkorde: <b>' + bars.join('</b> | <b>') + '</b>' + (Math.abs(c.tune || 0) >= 8 ? ' <span class="caption">(Stimmung ' + (c.tune > 0 ? '+' : '') + c.tune + ' Cent)</span>' : '');
  }
  $('edKey').addEventListener('click', async () => {
    if (!ed.t) return;
    $('edKeyRes').textContent = 'analysiere …'; $('edChords').textContent = 'Akkorde: werden erkannt …';
    const k = await detectTrackKey(ed.t);
    clearTimeout(ed.t.chTimer); detectTrackChords(ed.t).catch(() => {});
    if (!k) setStatus('Keine Tonart erkannt. Ist die Spur sehr leise oder nur Rhythmus?');
  });
  $('edKeyApply').addEventListener('click', () => { if (ed.t && ed.t.key) { Analyzer.apply(ed.t.key); setStatus('Tonart ' + Analyzer.label(ed.t.key) + ' übernommen.'); } });
  $('edClose').addEventListener('click', closeEditor);

  // Ausschnitt aus der geladenen Datei wählen
  function fillSrc() {
    const t = ed.t, box = $('edSrc');
    box.hidden = !(t && t.orig);
    if (box.hidden) return;
    const o = t.orig, from = $('edFrom'), prevB = $('edBars').value;
    $('edSrcInfo').textContent = o.name + ' · ' + o.bars + ' Takte · ' + bpmTxt(o.bpm) + ' BPM';
    from.innerHTML = '';
    for (let i = 1; i <= o.bars; i++) from.add(new Option('Takt ' + i, String(i)));
    let cur = 1;
    if (t.origPos != null) { let bd = Infinity; o.downs.forEach((d, i) => { const q = Math.abs(d - t.origPos); if (q < bd && i < o.bars) { bd = q; cur = i + 1; } }); }
    from.value = String(cur);
    refreshBarsOpts(t.origBars ? String(Math.min(t.origBars, o.bars - cur + 1)) : prevB);
  }
  function refreshBarsOpts(prev) {
    const o = ed.t.orig, max = o.bars - parseInt($('edFrom').value) + 1, el = $('edBars');
    el.innerHTML = '';
    [1, 2, 4, 8, 16, 32, 64].filter(b => b < max).forEach(b => el.add(new Option(b + ' Takt' + (b === 1 ? '' : 'e'), String(b))));
    el.add(new Option('Bis zum Ende (' + max + ')', String(max)));
    el.value = prev && [...el.options].some(op => op.value === prev) ? prev : String(max);
  }
  $('edFrom').addEventListener('change', () => refreshBarsOpts($('edBars').value));
  $('edTake').addEventListener('click', () => {
    const t = ed.t; if (!t || !t.orig) return;
    edSnap('excerpt');
    const r = placeExcerpt(t, parseInt($('edFrom').value), parseInt($('edBars').value));
    t.layers = [r.seg]; t.L = r.L;
    afterEdit(t, true);
    setStatus('Spur ' + (t.i + 1) + ': ' + r.msg);
    detectTrackKey(t);
  });
  // Taktraster der Datei um einen Schlag verschieben (falls die Eins falsch erkannt wurde)
  function shiftDowns(dir) {
    const t = ed.t; if (!t || !t.orig) return;
    const o = t.orig, from = parseInt($('edFrom').value) || 1, nb = parseInt($('edBars').value) || 1;
    edSnap('downshift');
    if (o.loopFile && !o.recorded) {
      const n = o.data.length, k = mod(Math.round(dir * o.barMed / 4), n);
      o.data = smap(o.data, a => { const r = new Float32Array(n); r.set(a.subarray(k), 0); r.set(a.subarray(0, k), n - k); return r; });
    } else {
      // auf den nächsten erkannten Schlag davor/danach (so ist der Schritt exakt umkehrbar), sonst ein Viertel des Takts
      const d = o.downs, bt = o.beats && o.beats.length > 8 ? o.beats : null;
      const nearB = x => { let lo = 0, hi = bt.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (bt[m] <= x) lo = m; else hi = m; } return Math.abs(bt[lo] - x) <= Math.abs(bt[hi] - x) ? lo : hi; };
      const nd = d.map((x, i) => {
        if (bt) { const j = nearB(x); if (Math.abs(bt[j] - x) < o.barMed / 16) { const k = j + (dir > 0 ? 1 : -1); if (k >= 0 && k < bt.length) return bt[k]; } }
        const nx = i + 1 < d.length ? d[i + 1] : x + o.barMed, pv = i > 0 ? d[i - 1] : x - o.barMed;
        return Math.round(dir > 0 ? x + (nx - x) / 4 : x - (x - pv) / 4);
      }).filter(x => x >= 0 && x <= o.data.length);
      if (nd.length < 2) return;
      o.downs = nd; o.bars = nd.length - 1;
    }
    const r = placeExcerpt(t, Math.min(from, o.bars), Math.min(nb, o.bars - Math.min(from, o.bars) + 1));
    t.layers = [r.seg]; t.L = r.L;
    afterEdit(t, true); fillSrc();
    setStatus('Spur ' + (t.i + 1) + ': Takt-Eins um einen Schlag ' + (dir > 0 ? 'nach hinten' : 'nach vorn') + ' verschoben – ' + r.msg);
    detectTrackKey(t);
  }
  $('edDownL').addEventListener('click', () => shiftDowns(-1));
  $('edDownR').addEventListener('click', () => shiftDowns(1));
  $('edGrid').addEventListener('change', () => { try { localStorage.setItem('3nps-edgrid', $('edGrid').value); } catch (e) {} });
  try { const g = localStorage.getItem('3nps-edgrid'); if (g) $('edGrid').value = g; } catch (e) {}

  // ---- Zoom, Blättern, Springen ----
  const edOv = $('edOver');
  const span = () => ed.t ? ed.t.L / ed.zoom : 1;
  function clampView() { if (!ed.t) return; ed.zoom = Math.max(1, Math.min(Math.max(256, ed.t.L / 300), ed.zoom)); ed.v0 = Math.max(0, Math.min(ed.t.L - span(), ed.v0)); }
  function showZoom() { $('edZoomInfo').textContent = (ed.zoom || 1) < 10 ? (Math.round((ed.zoom || 1) * 10) / 10).toString().replace('.', ',') + '×' : Math.round(ed.zoom) + '×'; }
  function zoomAt(factor, frame) {
    if (!ed.t) return;
    const old = span(), rel = frame == null ? 0.5 : (frame - ed.v0) / old;
    ed.zoom *= factor; clampView();
    const c = frame == null ? ed.v0 + old / 2 : frame;
    ed.v0 = c - rel * span(); clampView(); showZoom(); kick();
  }
  $('edZoomIn').addEventListener('click', () => zoomAt(2, null));
  $('edZoomOut').addEventListener('click', () => zoomAt(0.5, null));
  $('edZoomAll').addEventListener('click', () => { ed.zoom = 1; ed.v0 = 0; showZoom(); kick(); });
  $('edZoomSel').addEventListener('click', () => {
    if (!ed.t) return;
    const len = Math.max(sr * 0.2, ed.e - ed.s);
    ed.zoom = ed.t.L / (len * 1.15); clampView(); ed.v0 = ed.s - len * 0.075; clampView(); showZoom(); kick();
  });
  // Abspielen ab einer Stelle: alle Spuren springen gemeinsam (bleiben synchron)
  function seekTo(t, f) {
    ensureAudio(); sr = audioCtx.sampleRate;
    if (rec || !t || !t.L) return;
    cancelCountIn();
    anchor = nowFrame() + Math.round(0.02 * sr) - Math.round(mod(f, t.L) / prR());
    tracks.forEach(o => { if (o.L && (o.src || o === t)) { startTrack(o); o.state = 'playing'; } });
    update(); kick();
  }
  $('edPlayFrom').addEventListener('click', () => { if (ed.t) { seekTo(ed.t, ed.s); setStatus('Spur ' + (ed.t.i + 1) + ' spielt ab dem Anfang der Auswahl.'); } });
  tracks.forEach(t => t.wave.addEventListener('pointerdown', e => {
    if (!t.L || rec) return;
    const r = t.wave.getBoundingClientRect();
    seekTo(t, (e.clientX - r.left) / r.width * t.L);
  }));

  // Griffe ziehen, oben in der Zeitleiste springen, zwei Finger = zoomen
  function edFrameAt(clientX) {
    const r = edCv.getBoundingClientRect();
    return Math.max(0, Math.min(ed.t.L, ed.v0 + (clientX - r.left) / r.width * span()));
  }
  const edGrip = edCv.parentNode, ptrs = new Map();
  let pinch = null;
  edGrip.addEventListener('pointerdown', e => {
    if (!ed.t) return;
    // v115: Erster Finger einer neuen Berührung → alte, nie beendete Finger vergessen. Sonst zählte ein einzelner Finger
    // auf dem iPad als „zwei“ (Zoomen statt Auswahl, Tippen in die Zeitleiste ohne Wirkung).
    if (e.isPrimary || e.pointerType !== 'touch') { ptrs.clear(); pinch = null; }
    ptrs.set(e.pointerId, e.clientX);
    try { edGrip.setPointerCapture(e.pointerId); } catch (err) {}
    e.preventDefault();
    if (ptrs.size === 2) {
      ed.drag = null;
      const xs = [...ptrs.values()];
      pinch = { d: Math.max(20, Math.abs(xs[0] - xs[1])), z: ed.zoom, mid: edFrameAt((xs[0] + xs[1]) / 2) };
      return;
    }
    const r = edCv.getBoundingClientRect();
    if (e.clientY - r.top < 30) { ed.drag = 'seek'; seekTo(ed.t, edFrameAt(e.clientX)); kick(); return; }   // Zeitleiste oben (größerer Tippbereich)
    const f = edFrameAt(e.clientX);
    if (ed.moving) {
      // greifen: nächster Anschlag (±80 ms), sonst die Stelle selbst
      let grab = f, bd = sr * 0.08; for (const o of trackOnsets(ed.t)) { const q = Math.abs(o - f); if (q < bd) { bd = q; grab = o; } }
      ed.drag = 'move'; ed.mv = { x0: e.clientX, grab, off: 0, snap: null }; kick(); return;
    }
    ed.drag = Math.abs(f - ed.s) <= Math.abs(f - ed.e) ? 's' : 'e'; setHandle(ed.drag);
    edMove(e);
  });
  function edMove(e) {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, e.clientX);
    if (pinch && ptrs.size === 2) {
      const xs = [...ptrs.values()], d = Math.max(20, Math.abs(xs[0] - xs[1]));
      const r = edCv.getBoundingClientRect(), rel = ((xs[0] + xs[1]) / 2 - r.left) / r.width;
      ed.zoom = pinch.z * d / pinch.d; clampView();
      ed.v0 = pinch.mid - rel * span(); clampView(); showZoom(); kick();
      return;
    }
    if (!ed.drag || !ed.t) return;
    if (ed.drag === 'seek') return;
    if (ed.drag === 'move') { moveTarget(e.clientX); const ms = ed.mv.off / sr * 1000; $('edPos').textContent = 'Verschieben ' + (ms >= 0 ? '+' : '') + Math.round(ms) + ' ms' + (ed.mv.snap != null ? ' · eingerastet' : ''); kick(); return; }
    // am Rand automatisch weiterblättern
    const r = edCv.getBoundingClientRect(), rx = (e.clientX - r.left) / r.width;
    if (ed.zoom > 1 && (rx < 0.04 || rx > 0.96)) { ed.v0 += (rx < 0.04 ? -1 : 1) * span() * 0.03; clampView(); }
    const f = snapF(edFrameAt(e.clientX)), minLen = Math.round(sr * 0.1);
    if (ed.drag === 's') ed.s = Math.max(0, Math.min(f, ed.e - minLen));
    else ed.e = Math.min(ed.t.L, Math.max(f, ed.s + minLen));
    edInfo(); kick();
  }
  const edUp = e => {
    ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null;
    if (!ptrs.size) {
      if (ed.drag === 'move' && ed.mv) {
        const k = ed.mv.off, t = ed.t; ed.drag = null; ed.mv = null;
        if (k && t) { rotate(k, true); detectTrackKey(t); setStatus('Spur ' + (t.i + 1) + ' verschoben: ' + (k > 0 ? '+' : '') + Math.round(k / sr * 1000) + ' ms. ↶ nimmt es zurück.'); }
        edInfo(); kick(); return;
      }
      if (ed.drag && ed.drag !== 'seek' && ed.loop) restartLoopSel(); ed.drag = null;
    }
  };
  edGrip.addEventListener('pointermove', edMove);
  edGrip.addEventListener('pointerup', edUp);
  edGrip.addEventListener('pointercancel', edUp);
  edGrip.addEventListener('lostpointercapture', e => { if (ptrs.has(e.pointerId)) edUp(e); });
  // Übersicht: ziehen = Ausschnitt verschieben
  let ovDrag = false;
  const ovMove = e => { if (!ovDrag || !ed.t) return; const r = edOv.getBoundingClientRect(); ed.v0 = (e.clientX - r.left) / r.width * ed.t.L - span() / 2; clampView(); kick(); };
  edOv.addEventListener('pointerdown', e => { if (!ed.t) return; ovDrag = true; try { edOv.setPointerCapture(e.pointerId); } catch (err) {} ovMove(e); e.preventDefault(); });
  edOv.addEventListener('pointermove', ovMove);
  // Mac: Trackpad/Mausrad – Zusammenziehen (oder ⌘/Strg + Rad) zoomt, seitlich wischen blättert
  edGrip.addEventListener('wheel', e => {
    if (!ed.t) return;
    if (e.ctrlKey || e.metaKey) { zoomAt(Math.exp(-e.deltaY * 0.01), edFrameAt(e.clientX)); e.preventDefault(); return; }
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
    if (dx && ed.zoom > 1) { ed.v0 += dx / Math.max(1, edGrip.clientWidth) * span(); clampView(); kick(); e.preventDefault(); }
  }, { passive: false });
  edOv.addEventListener('pointerup', () => { ovDrag = false; });
  edOv.addEventListener('pointercancel', () => { ovDrag = false; });

  // Spitzenwerte in Blöcken zu 64 Samples (schnelles Zeichnen in jeder Zoomstufe)
  // Spitzenwerte je Kanal in Blöcken zu 64 Samples (links oben, rechts unten gezeichnet)
  function blockPeaks(t) {
    if (t.bp && t.bpFor === t.mix) return t.bp;
    const B = 64, n = Math.ceil(t.L / B), bl = new Float32Array(n), br = new Float32Array(n), rl = new Float32Array(n), rr = new Float32Array(n), cl = new Uint8Array(n); let max = 1e-4;
    const L = t.mix.l, R = t.mix.r;
    for (let k = 0; k < n; k++) {
      let p = 0, q = 0, sl = 0, sq = 0; const a = k * B, e = Math.min(t.L, a + B);
      for (let i = a; i < e; i++) { const x = L[i], y = R[i], v = x < 0 ? -x : x, w = y < 0 ? -y : y; if (v > p) p = v; if (w > q) q = w; sl += x * x; sq += y * y; }
      bl[k] = p; br[k] = q; rl[k] = Math.sqrt(sl / Math.max(1, e - a)); rr[k] = Math.sqrt(sq / Math.max(1, e - a)); cl[k] = (p >= 0.989 || q >= 0.989) ? 1 : 0;
      if (p > max) max = p; if (q > max) max = q;
    }
    t.bp = { l: bl, r: br, rl, rr, clip: cl }; t.bpFor = t.mix; t.bpMax = max;
    return t.bp;
  }
  function peakRange(t, a, b, ch) {
    a = Math.max(0, Math.floor(a)); b = Math.min(t.L, Math.ceil(b));
    if (b <= a) return 0;
    if (b - a >= 256) { const bp = blockPeaks(t)[ch || 'l']; let p = 0; for (let k = Math.floor(a / 64); k < Math.ceil(b / 64); k++) if (bp[k] > p) p = bp[k]; return p; }
    const x = t.mix[ch || 'l']; let p = 0; for (let i = a; i < b; i++) { const v = x[i] < 0 ? -x[i] : x[i]; if (v > p) p = v; } return p;
  }
  // Lautheit (RMS, größter Blockwert) und Übersteuerung in einem Bereich
  // Bereich [a, b) mit Versatz so (beim Verschieben) – über das Loopende hinweg in zwei Teilen
  function wrapMax(fn, t, a, b, so) {
    if (!so) return fn(t, a, b);
    const L = t.L; let a2 = a - so, b2 = b - so; const k = Math.floor(a2 / L); a2 -= k * L; b2 -= k * L;
    if (b2 <= L) return fn(t, a2, b2);
    const x = fn(t, a2, L), y = fn(t, 0, b2 - L); return typeof x === 'boolean' ? (x || y) : Math.max(x, y);
  }
  function rmsRange(t, a, b, ch) {
    const bp = blockPeaks(t)[ch === 'r' ? 'rr' : 'rl']; let p = 0;
    for (let k = Math.max(0, Math.floor(a / 64)), ke = Math.min(bp.length, Math.ceil(b / 64)); k < ke; k++) if (bp[k] > p) p = bp[k];
    return p;
  }
  function clipRange(t, a, b) {
    const c = blockPeaks(t).clip;
    for (let k = Math.max(0, Math.floor(a / 64)), ke = Math.min(c.length, Math.ceil(b / 64)); k < ke; k++) if (c[k]) return true;
    return false;
  }
  function drawOverview(t, tc) {
    const f = fit(edOv); if (!f) return;
    const { ctx, w, h } = f; blockPeaks(t);
    const oKey = ed.drag ? null : [w, h, DPR(), oid(t), oid(t.mix), t.L, t.bpMax, tc, ed.s, ed.e, ed.v0, span(), drawGen].join('|');
    if (!blitCache(edOv, ctx, oKey)) {
    ctx.fillStyle = '#08080a'; ctx.fillRect(0, 0, w, h);
    const n = Math.floor(w), st = t.L / n;
    ctx.fillStyle = tc; ctx.globalAlpha = 0.45;
    for (let x = 0; x < n; x++) {
      const pl = peakRange(t, x * st, (x + 1) * st, 'l') / t.bpMax, pr = peakRange(t, x * st, (x + 1) * st, 'r') / t.bpMax, hh = (h - 6) / 2;
      ctx.fillRect(x, h / 2 - Math.max(0.5, pl * hh), 1, Math.max(0.5, pl * hh) + Math.max(0.5, pr * hh));
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,138,26,.22)'; ctx.fillRect(ed.s / t.L * w, 0, (ed.e - ed.s) / t.L * w, h);
    const vx = ed.v0 / t.L * w, vw = Math.max(4, span() / t.L * w);
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.5; ctx.strokeRect(vx + 0.75, 0.75, vw - 1.5, h - 1.5);
    storeCache(edOv, oKey);
    }
    if (t.src && !devMin()) { const p = phase(playFrame(), t.L) / t.L * w; ctx.fillStyle = '#fff'; ctx.fillRect(p - 0.5, 0, 1.5, h); }
  }

  function drawEditor(C) {
    const t = ed.t; if (!t || !t.L) return;
    if (ed.e > t.L) ed.e = t.L;
    if (ed.s >= ed.e) ed.s = 0;
    if (!ed.zoom) { ed.zoom = 1; ed.v0 = 0; }
    clampView();
    const f = fit(edCv); if (!f) return;
    const { ctx, w, h } = f, tc = NEON.t[t.i], v0 = ed.v0, sp = span(), X = fr => (fr - v0) / sp * w, dpr = DPR();
    const hasCh = !!(t.chords && t.chords.L === t.L && t.chords.segs.some(q => q.name !== '–'));
    const top = hasCh ? 36 : 18;                        // Zeitleiste (18 px), darunter die Akkordzeile
    const curK = hasCh && t.src ? chordAt(t, phase(playFrame(), t.L)) : -1;
    const eKey = ed.drag ? null : [w, h, dpr, oid(t), t.L, oid(t.mix), t.bpMax, oid(t.chords), oid(t.key), oid(t.orig), t.origPos, t.orig && t.orig.barMed, bpm(), oid(trackBeats(t)), oid(trackOnsets(t)),
      ed.s, ed.e, v0, sp, ed.h, tc, C.muted, C.ink, NEON.bar1, hasCh, curK, t.src ? 1 : 0, !!window.spellChord, drawGen].join('|');
    if (!blitCache(edCv, ctx, eKey)) {
    ctx.fillStyle = '#0b0b0d'; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(0, 0, w, 18);
    // Raster: erkannte Takte kräftig, erkannte Schläge fein
    const d = trackDowns(t), bts = trackBeats(t);
    ctx.font = '600 10px ui-monospace, Menlo, monospace';
    const barPx = d.length > 1 ? (d[1] - d[0]) / sp * w : w, every = barPx < 22 ? Math.ceil(22 / barPx) : 1;
    // jeder zweite Takt leicht aufgehellt → Taktabschnitte auf einen Blick
    for (let i = 1; i + 1 < d.length; i += 2) { const xa = X(d[i]), xb = X(d[i + 1]); if (xb < 0 || xa > w) continue; ctx.fillStyle = 'rgba(255,255,255,.075)'; ctx.fillRect(Math.max(0, xa), top, Math.min(w, xb) - Math.max(0, xa), h - top); }
    if (barPx >= 24) bts.forEach(b => { if (b.bar) return; const xb = X(b.f); if (xb >= 0 && xb <= w) { ctx.fillStyle = 'rgba(255,255,255,.13)'; ctx.fillRect(Math.round(xb * dpr) / dpr, top, 1, h - top); } });
    // 16tel-Linien und Schlag-Beschriftung „Takt.Schlag“, sobald genug Platz ist
    if (barPx / 16 >= 9) for (let i = 0; i + 1 < d.length; i++) {
      const x0 = X(d[i]), x1 = X(d[i + 1]); if (x1 < 0) continue; if (x0 > w) break;
      for (let k = 1; k < 16; k++) { if (k % 4 === 0) continue; const xk = x0 + (x1 - x0) * k / 16; if (xk >= 0 && xk <= w) { ctx.fillStyle = 'rgba(255,255,255,.035)'; ctx.fillRect(Math.round(xk * dpr) / dpr, top, 1, h - top); } }
    }
    if (barPx / 4 >= 46) { ctx.font = '500 9px ui-monospace, Menlo, monospace'; ctx.fillStyle = C.muted; for (let i = 0; i + 1 < d.length; i++) { for (let k = 1; k < 4; k++) { const xk = X(d[i] + (d[i + 1] - d[i]) * k / 4); if (xk >= 0 && xk <= w - 20) ctx.fillText((i + 1) + '.' + (k + 1), xk + 3, 12); } } ctx.font = '600 10px ui-monospace, Menlo, monospace'; }
    for (let i = 0; i < d.length; i++) {
      const x = X(d[i]);
      if (x > w + 2) break;
      if (x < -2 || i % every) continue;
      ctx.fillStyle = 'rgba(255,255,255,.5)'; ctx.fillRect(Math.round(x * dpr) / dpr - 1, 0, 2, h);
      if (i < d.length - 1) { ctx.font = '800 12px ui-monospace, Menlo, monospace'; ctx.fillStyle = C.ink || '#fff'; ctx.fillText(String(i + 1), x + 4, 13); ctx.font = '600 10px ui-monospace, Menlo, monospace'; }
    }
    // Akkordzeile: Name am Anfang jedes Akkords, klingender Akkord hervorgehoben
    if (hasCh) {
      ctx.fillStyle = 'rgba(255,255,255,.035)'; ctx.fillRect(0, 18, w, 18);
      const cur = t.src ? chordAt(t, phase(playFrame(), t.L)) : -1;
      ctx.font = '700 11px ui-monospace, Menlo, monospace';
      t.chords.segs.forEach((q, i) => {
        const xa = X(q.a), xe = X(q.e); if (xe < 0 || xa > w) return;
        if (i === cur) { ctx.fillStyle = tc; ctx.globalAlpha = 0.25; ctx.fillRect(Math.max(0, xa), 18, Math.min(w, xe) - Math.max(0, xa), 18); ctx.globalAlpha = 1; }
        ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(Math.round(xa * dpr) / dpr, 18, 1, 18);
        if (q.name === '–') return;
        const lab = window.spellChord ? spellChord(q.name, t.key) : q.name, room = xe - Math.max(0, xa) - 6;
        if (room < 14) return;
        ctx.fillStyle = i === cur ? '#ffffff' : tc; ctx.save(); ctx.beginPath(); ctx.rect(Math.max(0, xa), 18, room + 4, 18); ctx.clip();
        ctx.fillText(lab, Math.max(0, xa) + 4, 31); ctx.restore();
      });
    }
    // Wellenform im sichtbaren Bereich: links oben, rechts unten; stark vergrößert als echte Kurve
    const n = Math.max(1, Math.round(w * dpr)), st = sp / n, cw = 1 / dpr, so = ed.drag === 'move' && ed.mv ? ed.mv.off : 0;
    blockPeaks(t);
    const xs = X(ed.s), xe = X(ed.e), mid = (top + h) / 2, amp = (h - top - 8) / 2;
    ctx.fillStyle = tc; ctx.strokeStyle = tc;
    if (st < 1.5) {
      // Abtastwerte als Linie (je Kanal in seiner Hälfte)
      const a0 = Math.max(0, Math.floor(v0) - 1), a1 = Math.min(t.L - 1, Math.ceil(v0 + sp) + 1), sc = amp / Math.max(1e-6, t.bpMax);
      [['l', -1], ['r', 1]].forEach(([ch, dir]) => {
        const xarr = t.mix[ch], yc = mid + dir * amp / 2; ctx.beginPath();
        for (let i = a0; i <= a1; i++) { const x = X(i), y = yc - xarr[(((i - so) % t.L) + t.L) % t.L] * sc / 2; if (i === a0) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
        ctx.globalAlpha = 0.9; ctx.lineWidth = 1.2; ctx.stroke();
        ctx.globalAlpha = 0.2; ctx.fillRect(0, yc - 0.5, w, 1);
      });
      ctx.globalAlpha = 0.35; ctx.fillRect(0, mid - 0.5, w, 1);
    } else {
      const clips = [];
      for (let x = 0; x < n; x++) {
        const cx = x * cw, a = v0 + x * st, b = v0 + (x + 1) * st, inSel = cx >= xs && cx <= xe;
        const pl = wrapMax((tt, p, q) => peakRange(tt, p, q, 'l'), t, a, b, so) / t.bpMax, pr = wrapMax((tt, p, q) => peakRange(tt, p, q, 'r'), t, a, b, so) / t.bpMax;
        const up = Math.max(cw * 0.5, pl * amp), dn = Math.max(cw * 0.5, pr * amp);
        ctx.globalAlpha = inSel ? 0.42 : 0.14; ctx.fillRect(cx, mid - up, cw, up + dn);           // Spitzen
        const ql = Math.min(pl, wrapMax((tt, p, q) => rmsRange(tt, p, q, 'l'), t, a, b, so) / t.bpMax), qr = Math.min(pr, wrapMax((tt, p, q) => rmsRange(tt, p, q, 'r'), t, a, b, so) / t.bpMax);
        ctx.globalAlpha = inSel ? 0.95 : 0.3; ctx.fillRect(cx, mid - ql * amp, cw, (ql + qr) * amp);  // Lautheit
        if (wrapMax(clipRange, t, a, b, so)) clips.push(cx);
      }
      if (clips.length) { ctx.globalAlpha = 1; ctx.fillStyle = '#ff3b30'; clips.forEach(cx => { ctx.fillRect(cx, top + 1, Math.max(cw, 1.5), 3); ctx.fillRect(cx, h - 4, Math.max(cw, 1.5), 3); }); ctx.fillStyle = tc; }
      // dB-Linien bezogen auf Vollaussteuerung (nur sichtbare)
      ctx.globalAlpha = 1; ctx.font = '500 9px ui-monospace, Menlo, monospace';
      [0, -6, -12, -18, -24].forEach(db => {
        const v = Math.pow(10, db / 20) / t.bpMax; if (v > 1.02 || v * amp < 6) return;
        const y1 = mid - v * amp, y2 = mid + v * amp;
        ctx.fillStyle = 'rgba(255,255,255,' + (db === 0 ? '.28' : '.09') + ')'; ctx.fillRect(0, Math.round(y1), w, 1); ctx.fillRect(0, Math.round(y2), w, 1);
        ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.fillText(db + ' dB', w - 40, Math.round(y1) - 2);
      });
      ctx.fillStyle = tc;
    }
    ctx.globalAlpha = 1;
    // Außerhalb der Auswahl abdunkeln
    ctx.fillStyle = 'rgba(0,0,0,.5)';
    if (xs > 0) ctx.fillRect(0, top, Math.min(w, xs), h - top);
    if (xe < w) ctx.fillRect(Math.max(0, xe), top, w - Math.max(0, xe), h - top);
    // Erkannte Anschläge als kleine Marken oben im Wellenbereich
    ctx.fillStyle = 'rgba(255,255,255,.7)';
    for (const o0 of trackOnsets(t)) { const o = so ? (((o0 + so) % t.L) + t.L) % t.L : o0; const xo = X(o); if (xo < -4 || xo > w + 4) continue; ctx.beginPath(); ctx.moveTo(xo - 4, top + 2); ctx.lineTo(xo + 4, top + 2); ctx.lineTo(xo, top + 8); ctx.fill(); if (st < 40) ctx.fillRect(xo - 0.5, top + 8, 1, h - top - 8); }
    if (ed.drag === 'move' && ed.mv) {
      const gx = X((((ed.mv.grab + so) % t.L) + t.L) % t.L);
      ctx.fillStyle = ed.mv.snap != null ? '#34c759' : NEON.bar1; ctx.globalAlpha = 0.9; ctx.fillRect(gx - 1.5, top, 3, h - top); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(gx, top + 12, 6, 0, Math.PI * 2); ctx.fill();
    }
    // Zeitachse unten: Schrittweite so, dass Beschriftungen ≥ 70 px auseinander liegen
    {
      const msPx = w / (sp / sr * 1000), steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
      const stp = steps.find(q => q * msPx >= 70) || 10000, t0 = Math.ceil(v0 / sr * 1000 / stp) * stp;
      ctx.font = '500 9px ui-monospace, Menlo, monospace'; ctx.fillStyle = 'rgba(255,255,255,.5)';
      for (let ms = t0; ms <= (v0 + sp) / sr * 1000; ms += stp) {
        const xm = X(ms / 1000 * sr); ctx.fillRect(Math.round(xm), h - 7, 1, 7);
        const lab = stp >= 1000 ? (ms / 1000).toFixed(0) + ' s' : stp >= 10 ? (ms / 1000).toFixed(2).replace('.', ',') + ' s' : (ms / 1000).toFixed(stp >= 1 ? 3 : 4).replace('.', ',') + ' s';
        if (xm + 4 < w - 44) ctx.fillText(lab, xm + 3, h - 9);
      }
    }
    // Griffe (aktiver Griff hervorgehoben)
    [[xs, 1], [xe, -1]].forEach(([x, dir]) => {
      if (x < -20 || x > w + 20) return;
      ctx.fillStyle = NEON.bar1; ctx.globalAlpha = (dir === 1) === (ed.h === 's') ? 0.45 : 0.18; ctx.fillRect(x - 4, top, 8, h - top); ctx.globalAlpha = 1;
      ctx.fillRect(x - 1.5, top, 3, h - top);
      ctx.beginPath(); ctx.moveTo(x, h - 26); ctx.lineTo(x + 16 * dir, h - 18); ctx.lineTo(x, h - 10); ctx.closePath(); ctx.fill();
    });
    storeCache(edCv, eKey);
    }
    // Abspielposition (hörbar, Ausgabelatenz herausgerechnet)
    let pf = null;
    if (ed.loop) { const el = Math.max(0, audioCtx.currentTime - (audioCtx.outputLatency || 0) - ed.loop.t0) * sr, ln = ed.loop.b - ed.loop.a; pf = ed.loop.a + (ln > 0 ? el % ln : 0); }
    else if (t.src) pf = phase(playFrame(), t.L);
    if (pf != null && !devMin()) { const p = X(pf); if (p >= -2 && p <= w + 2) { ctx.fillStyle = '#ffffff'; ctx.fillRect(p - 1, 0, 2, h); ctx.beginPath(); ctx.moveTo(p - 6, 0); ctx.lineTo(p + 6, 0); ctx.lineTo(p, 8); ctx.fill(); } }
    drawOverview(t, tc);
  }


  // ---- Export für Logic Pro: WAV-Spuren + Mix + MIDI (Tempo, Takt, Tonart, Drums) als ZIP ----
  const MODE_OFFSET = { 'Ionisch (Dur)': 0, 'Dorisch': 2, 'Phrygisch': 4, 'Lydisch': 5, 'Mixolydisch': 7, 'Äolisch (Moll)': 9, 'Lokrisch': 11 };
  const SHARPS = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1 };   // Dur-Tonart → Vorzeichen

  function crc32(u8) {
    let c, crc = 0xFFFFFFFF;
    if (!crc32.t) { crc32.t = new Uint32Array(256); for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crc32.t[n] = c >>> 0; } }
    for (let i = 0; i < u8.length; i++) crc = crc32.t[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }
  // ZIP ohne Kompression (Audio lässt sich kaum packen; so bleibt es schnell)
  function makeZip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const d = new Date(), dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const f of files) {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cSize = central.reduce((a, b) => a + b.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cSize, true); e.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }

  // 24-Bit-WAV in Stereo (2 Kanäle, verschachtelt), optional mit ACID-Block (Tempo, Schläge, Grundton) für DAWs
  function wav24(x, gain, info) {
    if (!x.l) x = SP(x);
    const n = x.length, ch = 2, dataBytes = n * 3 * ch, acid = info ? 8 + 24 : 0;
    const buf = new ArrayBuffer(12 + 24 + acid + 8 + dataBytes), v = new DataView(buf), u = new Uint8Array(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, buf.byteLength - 8, true); w(8, 'WAVE');
    w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * 3 * ch, true); v.setUint16(32, 3 * ch, true); v.setUint16(34, 24, true);
    let o = 36;
    if (info) {
      w(o, 'acid'); v.setUint32(o + 4, 24, true);
      v.setUint32(o + 8, 0x02 | 0x04, true); v.setUint16(o + 12, 60 + info.rootPc, true); v.setUint16(o + 14, 0x8000, true);
      v.setFloat32(o + 16, 0, true); v.setUint32(o + 20, info.beats, true); v.setUint16(o + 24, 4, true); v.setUint16(o + 26, 4, true);
      v.setFloat32(o + 28, info.bpm, true);
      o += acid;
    }
    w(o, 'data'); v.setUint32(o + 4, dataBytes, true); o += 8;
    const L = x.l, R = x.r;
    for (let i = 0; i < n; i++) {
      let a = L[i] * gain; a = a > 1 ? 1 : a < -1 ? -1 : a;
      let s = Math.round(a * 8388607);
      u[o] = s & 0xFF; u[o + 1] = (s >> 8) & 0xFF; u[o + 2] = (s >> 16) & 0xFF;
      a = R[i] * gain; a = a > 1 ? 1 : a < -1 ? -1 : a;
      s = Math.round(a * 8388607);
      u[o + 3] = s & 0xFF; u[o + 4] = (s >> 8) & 0xFF; u[o + 5] = (s >> 16) & 0xFF; o += 6;
    }
    return u;
  }

  // Standard-MIDI-Datei: Spur 1 = Tempo, 4/4, Tonart, Marker; Spur 2 = Drum-Groove (falls an)
  function midiFile(info) {
    const PPQ = 480, bytes = [];
    const vlq = n => { const a = [n & 0x7F]; while ((n >>= 7)) a.unshift((n & 0x7F) | 0x80); return a; };
    const str = s => Array.from(new TextEncoder().encode(s));
    function track(events, endAt) {    // events: [tick, [bytes], Reihenfolge]
      const out = []; let last = 0;
      events.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
      for (const [t, data] of events) { out.push(...vlq(t - last), ...data); last = t; }
      out.push(...vlq(Math.max(0, (endAt || last) - last)), 0xFF, 0x2F, 0x00);
      return [...str('MTrk'), (out.length >>> 24) & 255, (out.length >>> 16) & 255, (out.length >>> 8) & 255, out.length & 255, ...out];
    }
    const endTick = info.beats * PPQ, mpq = Math.round(60000000 / info.bpm);
    const nameB = str(info.name), keyName = str(info.keyLabel);
    const ch0 = (info.chords || []).find(c => c[0] === 0);
    const firstMark = str(info.keyLabel + (ch0 ? ' · ' + ch0[1] : ''));
    const t0 = [
      [0, [0xFF, 0x03, nameB.length, ...nameB], 0],
      [0, [0xFF, 0x51, 0x03, (mpq >> 16) & 255, (mpq >> 8) & 255, mpq & 255], 1],
      [0, [0xFF, 0x58, 0x04, 4, 2, 24, 8], 2],
      [0, [0xFF, 0x59, 0x02, info.sf & 255, info.minor ? 1 : 0], 3],
      [0, [0xFF, 0x06, firstMark.length, ...firstMark], 4],
      [endTick, [0xFF, 0x01, 0x00], 5]
    ];
    // Akkorde als Marker (Logic zeigt sie in der Marker-Spur)
    (info.chords || []).forEach(([tick, name]) => { if (tick > 0 && tick < endTick) { const b = str(name); t0.push([tick, [0xFF, 0x06, b.length, ...b], 4]); } });
    void keyName;
    const tracksOut = [track(t0)];
    if (info.drums) {
      const ev = [], dn = str('Drums (' + info.drumsName + ')');
      ev.push([0, [0xFF, 0x03, dn.length, ...dn], 0]);
      const bars = Math.round(info.beats / 4);
      for (const [t, note, vel, len] of Rhythm.midiEvents(bars, PPQ)) { ev.push([t, [0x99, note, vel], 2]); ev.push([t + len, [0x89, note, 0], 1]); }
      tracksOut.push(track(ev, endTick));
    }
    const hdr = [...str('MThd'), 0, 0, 0, 6, 0, 1, 0, tracksOut.length, (PPQ >> 8) & 255, PPQ & 255];
    return new Uint8Array([...hdr, ...tracksOut.flat()]);
  }

  async function exportLogic() {
    const used = tracks.filter(t => t.L);
    if (!used.length) { setStatus('Noch nichts zum Exportieren. Nimm zuerst einen Loop auf oder lade eine Datei.'); return; }
    if (rec) { setStatus('Beende zuerst die laufende Aufnahme.'); return; }
    setStatus('Erstelle das Logic-Paket …');
    await new Promise(r => setTimeout(r, 30));
    // Gemeinsame Länge: kleinstes gemeinsames Vielfaches der Spurlängen (höchstens 16 Durchläufe)
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    let mult = 1;
    used.forEach(t => { const k = Math.max(1, Math.round(t.L / baseL)); mult = mult * k / gcd(mult, k); });
    mult = Math.min(mult, 16);
    const total = baseL * mult;
    const tempo = bpm(), bar = barOf(baseL), bars = Math.max(1, Math.round(total / bar)), beats = bars * 4;
    const exactBpm = Math.abs(total / bar - bars) < 0.02 ? 60 * sr * beats / total : tempo;
    // Spuren auf Gesamtlänge bringen (mit Pegel), gemeinsamer Schutz vor Übersteuern
    const stems = [];
    for (const t of used) {
      const src = await EQ7.render(t.mix, t.eqVals, sr);          // EQ wie gehört (nahtlos über den Loop-Übergang)
      const g = parseInt(t.vol.value) / 100, ml = src.l, mr = src.r; let out = S(total);
      for (let i = 0; i < total; i++) { const j = i % t.L; out.l[i] = ml[j] * g; out.r[i] = mr[j] * g; }
      out = await fxRender(out, t.fx, sr);                          // v105: Hall/Echo wie gehört
      stems.push({ t, data: out });
    }
    const mix = S(total);
    stems.forEach(s => { for (let i = 0; i < total; i++) { mix.l[i] += s.data.l[i]; mix.r[i] += s.data.r[i]; } });
    const pk = x => { let p = 0; for (let i = 0; i < x.length; i++) { const a = x.l[i] < 0 ? -x.l[i] : x.l[i], b = x.r[i] < 0 ? -x.r[i] : x.r[i]; if (a > p) p = a; if (b > p) p = b; } return p; };
    let peak = pk(mix);
    stems.forEach(s => { peak = Math.max(peak, pk(s.data)); });
    const gain = peak > 0.97 ? 0.97 / peak : 1;
    // Tonart: erkannte Tonart der ersten Spur, sonst die eingestellte Skala
    const k = (used.find(t => t.key) || {}).key;
    let rootPc, minor, keyLabel, majorPc;
    if (k) {
      rootPc = k.pc; minor = !k.major; keyLabel = Analyzer.label(k);
      majorPc = minor ? (rootPc + 3) % 12 : rootPc;
    } else {
      rootPc = NOTES.indexOf(rootSel.value);
      const off = MODE_OFFSET[modeSel.value] || 0;
      minor = modeSel.value.startsWith('Äolisch');
      keyLabel = rootSel.value + ' ' + modeSel.value.replace(/ \(.*\)/, '');
      majorPc = (rootPc - off + 12) % 12;            // Vorzeichen der Stamm-Durtonart
    }
    const sf = SHARPS[majorPc];
    const tempoTxt = (Math.round(exactBpm * 100) / 100).toString().replace('.', ',');
    const safe = s => s.replace(/[\\/:*?"<>|]/g, '_').trim();
    const now = new Date();
    const base = safe(($('ideaName').value || '').trim() || ('Looper ' + now.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(',', '')));
    const tag = tempoTxt + ' BPM ' + safe(keyLabel.replace(/ \(.*\)/, ''));
    const info = { bpm: exactBpm, beats, rootPc };
    const files = [];
    stems.forEach((s, j) => files.push({ name: base + '/' + String(j + 1).padStart(2, '0') + T(' Spur ') + (s.t.i + 1) + ' - ' + tag + '.wav', data: wav24(s.data, gain, info) }));
    files.push({ name: base + '/00 Mix - ' + tag + '.wav', data: wav24(mix, gain, info) });
    const dStyle = Rhythm.on() ? true : null, dName = Rhythm.name();
    // Akkorde der ersten Spur mit erkannten Akkorden, über die ganze Exportlänge wiederholt
    const ct = used.find(t => t.chords && t.chords.L === t.L && t.chords.segs.some(q => q.name !== '–'));
    const chordMarks = [], ticksPerFrame = exactBpm / 60 / sr * 480;
    if (ct) for (let rp = 0; rp * ct.L < total; rp++) ct.chords.segs.forEach(q => { if (q.name === '–') return; const tk = Math.round((rp * ct.L + q.a) * ticksPerFrame); const nm = window.spellChord ? spellChord(q.name, ct.key).replace(/♭/g, 'b').replace(/♯/g, '#') : q.name; if (!chordMarks.length || chordMarks[chordMarks.length - 1][1] !== nm) chordMarks.push([tk, nm]); });
    files.push({ name: base + T('/Tempo und Takt - ') + tag + '.mid', data: midiFile({ bpm: exactBpm, beats, sf, minor, keyLabel, name: base, drums: dStyle, drumsName: dName, chords: chordMarks }) });
    const lies = [
      base, '',
      'Tempo: ' + tempoTxt + ' BPM · Taktart 4/4 · ' + bars + ' Takte · Tonart ' + keyLabel,
      'Alle WAV-Dateien beginnen auf Takt 1 und sind gleich lang (Stereo, 24 Bit, ' + sr + ' Hz).', '',
      'So geht es in Logic Pro (Mac oder iPad):',
      '1. Neues leeres Projekt anlegen.',
      '2. Die MIDI-Datei „Tempo und Takt …“ ins Projekt ziehen. Logic fragt, ob es das Tempo übernehmen soll: Ja.',
      '   (Alternativ das Tempo oben in Logic von Hand auf ' + tempoTxt + ' setzen.)',
      '3. Alle WAV-Dateien gleichzeitig auf Takt 1 ziehen und „Neue Spuren erstellen“ wählen.',
      '   Falls Logic nach Smart Tempo fragt: „Nicht anpassen“ bzw. Projekttempo beibehalten.',
      '4. Mit Cycle (Taste C) auf Takt 1 bis ' + (bars + 1) + ' läuft alles als Loop.',
      dStyle ? '5. Die MIDI-Datei enthält eine Drum-Spur (' + dName + ') für Drummer/Drum Kit Designer.' : null,
      chordMarks.length ? '' : null,
      chordMarks.length ? 'Akkorde (Spur ' + (ct.i + 1) + '): ' + chordMarks.slice(0, 64).map(c => c[1]).join(' – ') + (chordMarks.length > 64 ? ' …' : '') : null,
      chordMarks.length ? 'Sie stehen auch als Marker in der MIDI-Datei (Logic: Marker-Spur einblenden).' : null,
      '', 'Erstellt mit dem 3nps-Übungsprogramm.'
    ].filter(x => x !== null).map((x, i) => i === 0 ? x : T(x)).join('\n');
    files.push({ name: base + T('/LIES MICH.txt'), data: new TextEncoder().encode(lies) });
    const zip = makeZip(files);
    const file = new File([zip], base + '.zip', { type: 'application/zip' });
    setStatus('Logic-Paket fertig: ' + stems.length + ' Spur' + (stems.length === 1 ? '' : 'en') + ', Mix und MIDI · ' + tempoTxt + ' BPM · ' + bars + ' Takte · ' + (zip.size / 1048576).toFixed(1).replace('.', ',') + ' MB.');
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: base }); } catch (e) {}
    } else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    return { files, zip };
  }
  $('loopExport').addEventListener('click', exportLogic);


  // ---- WAV-Mixdown (Stereo, 24 Bit) ----
  function toWav(x) {
    if (!x.l) x = SP(x);
    let peak = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x.l[i]), b = Math.abs(x.r[i]); if (a > peak) peak = a; if (b > peak) peak = b; }
    const norm = peak > 0.98 ? 0.98 / peak : 1;
    return new Blob([wav24(x, norm, null)], { type: 'audio/wav' });
  }
  function getMix() {
    const used = tracks.filter(t => t.L);
    if (!used.length) return null;
    const gcd = (a, b) => b ? gcd(b, a % b) : a;
    let mult = 1;
    used.forEach(t => { const n = Math.round(t.L / baseL); mult = mult * n / gcd(mult, n); });
    mult = Math.min(mult, 16);
    const total = baseL * mult, out = S(total);
    used.forEach(t => { const g = parseInt(t.vol.value) / 100, ml = t.mix.l, mr = t.mix.r; for (let i = 0; i < total; i++) { const j = i % t.L; out.l[i] += ml[j] * g; out.r[i] += mr[j] * g; } });
    return { wav: toWav(out), secs: total / sr };
  }
  // ---- Komplette Session (alle Spuren) für „Ideen“ ----
  // Gespeichert wird 24 Bit je Kanal (enc 'i24'); ein rechter Kanal nur, wenn er sich vom linken unterscheidet.
  // Ältere Ideen (Mono, 16 Bit in „pcm“) bleiben ladbar.
  function enc24(a) {
    const u = new Uint8Array(a.length * 3);
    for (let i = 0, o = 0; i < a.length; i++, o += 3) { let v = a[i]; v = v > 1 ? 1 : v < -1 ? -1 : v; const s = Math.round(v * 8388607); u[o] = s & 255; u[o + 1] = (s >> 8) & 255; u[o + 2] = (s >> 16) & 255; }
    return u;
  }
  function dec24(u, n) {
    const a = new Float32Array(n);
    for (let i = 0, o = 0; i < n; i++, o += 3) { let s = u[o] | (u[o + 1] << 8) | (u[o + 2] << 16); if (s & 0x800000) s -= 0x1000000; a[i] = s / 8388607; }
    return a;
  }
  function sameData(x) {
    if (x.r === x.l) return true;
    const a = x.l, b = x.r; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true;
  }
  function sessTrackData(st) {
    if (st.enc === 'i24') { const l = dec24(st.dl, st.L); return SP(l, st.dr ? dec24(st.dr, st.L) : null); }
    const l = new Float32Array(st.L); for (let j = 0; j < st.L; j++) l[j] = st.pcm[j] / 32767;
    return SP(l, st.pcmR ? Float32Array.from(st.pcmR, v => v / 32767) : null);
  }
  function getSession() {
    const used = tracks.filter(t => t.L); if (!used.length) return null;
    return {
      sr, baseL, stereo: true,
      tracks: tracks.map(t => {
        if (!t.L) return null;
        const m = t.mix, mono = sameData(m);
        const o = { L: t.L, enc: 'i24', dl: enc24(m.l), vol: parseInt(t.vol.value), eq: EQ7.legacy(t.eqVals), eq2: EQ7.norm(t.eqVals), fx: Object.assign({}, t.fx) };
        if (!mono) o.dr = enc24(m.r);
        // v117: Szenen schalten Ebenen dieser Spur → Ebenen einzeln mitsichern (dl bleibt der hörbare Mix, ältere Fassungen lesen nur dl)
        if (t.layers.length >= 2 && scenes.some(sc => sc.t[t.i] && sc.t[t.i].offs && sc.t[t.i].offs.length === t.layers.length))
          o.lys = t.layers.map(ly => { const q = { dl: enc24(ly.l), off: !!ly.off }; if (!sameData(ly)) q.dr = enc24(ly.r); return q; });
        return o;
      }),
      scenes: scenesOut()
    };
  }
  // Länge des gemeinsamen Durchlaufs in Sekunden – nur rechnen, nichts mischen (spart beim Speichern hunderte MB)
  function sessionSecs(sess) {
    const ts = sess.tracks.filter(Boolean); if (!ts.length) return 0;
    const gcd = (a, b) => b ? gcd(b, a % b) : a; let mult = 1;
    ts.forEach(t => { const n = Math.max(1, Math.round(t.L / sess.baseL)); mult = mult * n / gcd(mult, n); });
    return sess.baseL * Math.min(mult, 16) / sess.sr;
  }
  function sessionMix(sess) {
    const ts = sess.tracks.filter(Boolean); if (!ts.length) return null;
    const gcd = (a, b) => b ? gcd(b, a % b) : a; let mult = 1;
    ts.forEach(t => { const n = Math.max(1, Math.round(t.L / sess.baseL)); mult = mult * n / gcd(mult, n); });
    const total = sess.baseL * Math.min(mult, 16), out = S(total);
    ts.forEach(t => { const g = (t.vol != null ? t.vol : 90) / 100, d = sessTrackData(t); for (let i = 0; i < total; i++) { const j = i % t.L; out.l[i] += d.l[j] * g; out.r[i] += d.r[j] * g; } });
    const keep = sr; sr = sess.sr; const w = toWav(out); sr = keep;
    return { wav: w, secs: total / sess.sr };
  }
  async function sessionMixEq(sess) {
    const ts = sess.tracks.filter(Boolean); if (!ts.length) return null;
    if (ts.every(t => EQ7.isFlat(t.eq2 || t.eq) && !(t.fx && (t.fx.rev || t.fx.dly)))) return sessionMix(sess);
    const gcd = (a, b) => b ? gcd(b, a % b) : a; let mult = 1;
    ts.forEach(t => { const n = Math.max(1, Math.round(t.L / sess.baseL)); mult = mult * n / gcd(mult, n); });
    const total = sess.baseL * Math.min(mult, 16), out = S(total);
    for (const t of ts) {
      const g = (t.vol != null ? t.vol : 90) / 100, d = await fxRender(await EQ7.render(sessTrackData(t), t.eq2 || t.eq, sess.sr), t.fx, sess.sr);
      for (let i = 0; i < total; i++) { const j = i % t.L; out.l[i] += d.l[j] * g; out.r[i] += d.r[j] * g; }
    }
    const keep = sr; sr = sess.sr; const w = toWav(out); sr = keep;
    return { wav: w, secs: total / sess.sr };
  }
  function loadSession(sess, srcName) {
    ensureAudio(); sr = audioCtx.sampleRate;
    pracOff(true);
    if (rec) cancelRec();
    cancelCountIn();
    tracks.forEach(t => { stopSrc(t); t.layers = []; t.L = 0; t.mix = null; t.peaks = null; t.state = 'empty'; t.hist = []; t.key = null; t.orig = null; t.origPos = null; clearTimeout(t.chTimer); t.chords = null; showChords(t); });
    if (ed.t) closeEditor();
    const q = sr / sess.sr;
    baseL = Math.round(sess.baseL * q);
    sess.tracks.forEach((st, i) => {
      if (!st) return;
      const t = tracks[i], f = sessTrackData(st);
      const L = Math.max(1, Math.round(st.L / sess.baseL)) * baseL;
      if (Array.isArray(st.lys) && st.lys.length >= 2) {           // v117: einzeln gesicherte Ebenen (für Szenen)
        t.layers = st.lys.map(y => { const d = sessTrackData({ enc: 'i24', L: st.L, dl: y.dl, dr: y.dr }), x = Math.abs(q - 1) < 1e-6 ? d : resample(d, L); x.off = !!y.off; return x; });
      } else t.layers = [Math.abs(q - 1) < 1e-6 ? f : resample(f, L)];
      t.L = L; rebuildMix(t);
      if (st.vol != null) { t.vol.value = st.vol; t.volV.textContent = st.vol; }
      setTrackEq(t, st.eq2 || st.eq || EQ7.flat(), false);
      setTrackFx(t, st.fx || { rev: 0, dly: 0 }, false);
      t.srcName = srcName || '';
    });
    tracks.forEach(t => { if (!t.L) t.srcName = ''; });
    scenesIn(sess.scenes);                                         // v117
    anchor = startAnchor('play');
    tracks.forEach(t => { if (t.L) { startTrack(t); t.state = 'playing'; detectTrackKey(t); } });
    update();
  }
  // Drone-Spur: Einstellungen merken und wiederherstellen
  function getDroneState() {
    return { on: !!droneOn, style: mainDroneStyle.value, root: dRoot.value, mode: dMode.value, vol: parseInt(mainDroneVol.value), orn: $('pianoShimmer').checked };
  }
  function setDroneState(st) {
    if (!st) return;
    if (droneOn) setDrone(false);
    mainDroneStyle.value = st.style || 'v1'; dStyleSel.value = mainDroneStyle.value;
    dRoot.value = st.root || ''; dMode.value = st.mode || '';
    mainDroneVol.value = st.vol != null ? st.vol : 40; dVol.value = mainDroneVol.value;
    $('pianoShimmer').checked = st.orn !== false; $('laneDroneOrn').checked = $('pianoShimmer').checked;
    applyDroneKey();
    if (st.on) setTimeout(() => setDrone(true), droneOn ? 1300 : 50);
    syncDrone();
  }

  function loadSamples(data) {
    ensureAudio(); sr = audioCtx.sampleRate;
    pracOff(true);
    rec = null;
    tracks.forEach(t => { stopSrc(t); t.layers = []; t.L = 0; t.mix = null; t.peaks = null; t.state = 'empty'; t.hist = []; t.key = null; t.orig = null; clearTimeout(t.chTimer); t.chords = null; showChords(t); });
    if (ed.t) closeEditor();
    scenesIn(null);                                                // v117: neue Datei → Szenen der alten Sitzung passen nicht mehr
    const t = tracks[0];
    if (!data.l) data = SP(data);
    t.L = data.length; t.layers = [data]; rebuildMix(t);
    baseL = t.L;
    anchor = startAnchor('play');
    startTrack(t); t.state = 'playing';
    update();
    detectTrackKey(t);
  }

  // Position für das LCD (Takt.Schlag)
  function position() {
    if (!audioCtx) return null;
    const now = nowFrame(), bf = barFrames(), bt = beatFrames();
    const fmt = fr => (Math.floor(fr / bf) + 1) + '.' + (Math.floor(mod(fr, bf) / bt) + 1);
    const pend = rec && !rec.armed && now < rec.start ? rec.start : (anyRunning() && now < anchor ? anchor : 0);
    if (pend) { const lb = (pend - now) / beatFrames(); return { text: lb > 4 ? '−' + Math.ceil(lb / 4) : '−0.' + Math.max(1, Math.ceil(lb)), rec: !!rec }; }
    if (rec && !rec.armed && now >= rec.start && rec.kind === 'first') return { text: fmt(now - rec.start), rec: true };
    if (anyRunning()) {
      const L = Math.max(...tracks.filter(t => t.src).map(t => t.L)), b = barOf(L);
      const p = phase(playFrame(), L);
      return { text: (Math.floor(p / b) + 1) + '.' + (Math.floor(mod(p, b) / (b / 4)) + 1), rec: !!(rec && !rec.armed) };
    }
    return null;
  }

  // ---- v118: Signalweg-Ansicht (Fluss-Diagramm mit Live-Pegeln) ----
  // Analyser werden NUR erzeugt/angeschlossen, solange die Ansicht offen ist; beim Schließen alles getrennt → geschlossen exakt der bisherige Graph.
  const sigDlg = $('sigDlg'), sigBtn = $('loopSigBtn'), sigWrap = $('sigWrap');
  const sg = { on: false, raf: 0, last: 0, fr: 0, sig: '', taps: new Map(), sink: null, buf: null, lv: {}, els: {}, gr: 0, made: 0, model: null };
  const sgEsc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function sigUntap(key) {
    const tp = sg.taps.get(key); if (!tp) return;
    tp.nodes.forEach(x => { try { x.disconnect(tp.an); } catch (e) {} });
    try { tp.an.disconnect(); } catch (e) {}
    sg.taps.delete(key);
  }
  function sigTap(key, want) {
    want = (want || []).filter(Boolean);
    const cur = sg.taps.get(key);
    if (cur && cur.want.length === want.length && cur.want.every((x, i) => x === want[i])) return;
    if (cur) sigUntap(key);
    if (!want.length || !audioCtx) return;
    sigSink();
    const an = audioCtx.createAnalyser(); an.fftSize = 2048; an.smoothingTimeConstant = 0; sg.made++;
    const nodes = []; want.forEach(x => { try { x.connect(an); nodes.push(x); } catch (e) {} });
    an.connect(sg.sink);
    sg.taps.set(key, { an, want, nodes });
  }
  function sigSink() { if (!sg.sink) { sg.sink = audioCtx.createGain(); sg.sink.gain.value = 0; sg.sink.connect(audioCtx.destination); } return sg.sink; }
  // ---- v119: Leistung (Audio-Rechenlast) oben in der Ansicht, Anteil je Station ----
  // Messung nur, solange die Ansicht offen ist: 1) AudioContext.renderCapacity, wo der Browser es kann („gemessen“);
  // 2) sonst ein winziges Mess-Worklet: Der Audio-Takt rechnet Blöcke in Schüben (z. B. 8 × 128 Abtastwerte, dann Pause).
  //    Die Zeit vom ersten bis zum letzten Block eines Schubs (Date.now im Worklet) × k/(k−1) = Rechenzeit des Schubs;
  //    Summe / Wanduhr = Auslastung („geschätzt“). 3) Ohne Worklet/Schübe: Summe der Grundkosten („geschätzt (Modell)“).
  // Anteile je Station = gemessene Grundkosten je Baustein (ms Rechenzeit je s Audio, Chrome/Mac-Modell, v119) × aktiver Zustand,
  // auf 100 % normiert – daher „Anteile geschätzt“.
  const SIG_COST = { in: 1.4, amp: 13.5, trk: 4, fx: 36.7, dr: 45, dnLoop: 5, dnLive: 90, ms: 1, base: 4 };
  const LM_SRC = `class LoadMeter extends AudioWorkletProcessor{constructor(){super();this.w0=0;this.t0=0;this.last=0;this.k=0;this.busy=0;this.nb=0;this.multi=0;}
end(){if(this.k>=2){this.busy+=(this.last-this.t0)*this.k/(this.k-1);this.multi++;}this.nb++;}
process(){const t=Date.now();if(!this.w0){this.w0=this.t0=this.last=t;this.k=1;return true;}
if(t-this.last>2){this.end();this.t0=t;this.k=1;}else this.k++;this.last=t;
if(t-this.w0>=1000){this.end();this.port.postMessage({load:this.multi>=Math.max(3,this.nb*0.5)?this.busy/(t-this.w0):null,bursts:this.nb});this.w0=this.t0=t;this.k=1;this.busy=0;this.nb=0;this.multi=0;}
return true;}}registerProcessor('loadmeter',LoadMeter);`;
  const pf = { mod: null, node: null, rc: null, load: null, src: '', gen: 0, made: 0 };
  function perfStart() {
    pf.load = null; pf.src = ''; const my = ++pf.gen;
    if (!audioCtx) { pf.src = 'model'; return; }
    try {
      if (audioCtx.renderCapacity && typeof audioCtx.renderCapacity.start === 'function') {
        pf.rc = audioCtx.renderCapacity; pf.rc.onupdate = e => { if (pf.gen === my) { pf.load = e.averageLoad; pf.src = 'rc'; } };
        pf.rc.start({ updateInterval: 0.5 }); pf.src = 'rc'; return;
      }
    } catch (e) { pf.rc = null; }
    if (!audioCtx.audioWorklet || typeof AudioWorkletNode === 'undefined') { pf.src = 'model'; return; }
    if (!pf.mod) { pf.mod = audioCtx.audioWorklet.addModule(URL.createObjectURL(new Blob([LM_SRC], { type: 'application/javascript' }))); pf.mod.catch(() => {}); }
    pf.src = 'model';
    pf.mod.then(() => {
      if (!sg.on || pf.gen !== my) return;
      const n = new AudioWorkletNode(audioCtx, 'loadmeter', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] }); pf.made++;
      n.port.onmessage = e => { if (pf.gen !== my) return; pf.load = e.data.load; pf.src = e.data.load == null ? 'model' : 'wk'; };
      n.connect(sigSink()); pf.node = n;
    }).catch(() => { pf.src = 'model'; });
  }
  function perfStop() {
    pf.gen++;
    try { if (pf.rc) { pf.rc.stop(); pf.rc.onupdate = null; } } catch (e) {}
    pf.rc = null;
    if (pf.node) { try { pf.node.port.onmessage = null; pf.node.disconnect(); } catch (e) {} pf.node = null; }
    pf.load = null; pf.src = '';
  }
  // Grundkosten je Station im aktuellen Zustand (ms/s)
  function sigCosts(m) {
    const c = {};
    m.G.forEach(g => g.forEach(b => {
      const k = b.k;
      if (k === 'in') c[k] = b.off ? 0 : SIG_COST.in;
      else if (k === 'amp') c[k] = amp.nodes ? SIG_COST.amp : 0;
      else if (/^t\d$/.test(k)) { const t = tracks[+k.slice(1)]; c[k] = t && t.src ? SIG_COST.trk + (t.eq && t.eq.active ? t.eq.active() * 1.1 : 0) : 0; }
      else if (k === 'fx') c[k] = SIG_COST.fx;
      else if (k === 'dr') c[k] = SIG_COST.dr;
      else if (k === 'dn') c[k] = typeof DroneLoop !== 'undefined' && DroneLoop.state().loop ? SIG_COST.dnLoop : SIG_COST.dnLive;
      else if (k === 'ms') c[k] = SIG_COST.ms;
      else c[k] = 0;
    }));
    return c;
  }
  function sigPerfPaint() {
    if (!sg.model) return;
    const c = sigCosts(sg.model), sum = Object.values(c).reduce((a, b) => a + b, 0);
    let load = pf.load, src = pf.src;
    if (load == null) { load = (sum + SIG_COST.base) / 1000; src = 'model'; }
    const f = Math.max(0, Math.min(1, load)), bar = $('sigPerfBar'), val = $('sigPerfVal'), sl = $('sigPerfSrc');
    if (bar) { bar.style.width = (f * 100).toFixed(1) + '%'; bar.className = f >= 0.9 ? 'hot' : f >= 0.7 ? 'warn' : ''; }
    const txt = Math.round(load * 100) + ' %'; if (val && val.textContent !== txt) val.textContent = txt;
    const st = T(src === 'rc' ? 'gemessen' : src === 'wk' ? 'geschätzt' : 'geschätzt (Modell)'); if (sl && sl.textContent !== st) sl.textContent = st;
    sg.share = {};
    Object.keys(c).forEach(k => {
      const p = sum > 0 ? Math.round(c[k] / sum * 100) : 0; sg.share[k] = p;
      const e = sg.els['sgl-' + k]; if (e) { const s2 = c[k] > 0 ? p + ' %' : ''; if (e.textContent !== s2) e.textContent = s2; }
    });
    sg.load = load; sg.loadSrc = src;
  }
  function sigReleaseAll() {
    [...sg.taps.keys()].forEach(sigUntap);
    if (sg.sink) { try { sg.sink.disconnect(); } catch (e) {} sg.sink = null; }
    sg.buf = null; sg.lv = {};
  }
  const limOn = () => loadPref('3nps-limiter', '1') === '1';
  // aktuelles Modell: Gruppen (nacheinander) mit Stationen (nebeneinander) + gewünschte Abgriffe
  function sigModel() {
    const G = [], taps = {}, mic = !!(micReady && micSource);
    G.push([{ k: 'in', t: 'Eingang', s: mic ? 'offen' : 'geschlossen', off: !mic }]); if (mic) taps.in = [micSource];
    if (amp.on) {
      const n = amp.nodes, typ = { clean: 'Clean', crunch: 'Crunch', lead: 'Lead' }[amp.set.type] || amp.set.type;
      const rows = [['ag', n && n.gate ? 'Gate' : 'Gate (aus)'], ['ad', 'Drive 4x'], ['ak', 'Klang'], ['ab', 'Box'], ['ap', 'Pegel']];
      G.push([{ k: 'amp', t: 'Amp · ' + typ, s: n ? (amp.set.mon ? 'Mithören an' : 'nur Aufnahme') : 'wartet auf Eingang', rows, main: 'ap' }]);
      if (n) { taps.ag = [n.gate || n.in]; taps.ad = [n.shp]; taps.ak = [n.tre]; taps.ab = [n.cabLp2]; taps.ap = [n.out]; }
    }
    const tr = tracks.filter(t => t.L), tg = [];
    tr.forEach(t => {
      const nl = Math.max(1, t.layers.length), off = t.layers.filter(ly => ly.off).length, vol = parseInt(t.vol.value) || 0;
      const st = !t.src ? 'gestoppt' : vol === 0 ? 'stumm' : 'läuft';
      tg.push({ k: 't' + t.i, t: T('Spur ') + (t.i + 1), s: T(st) + ' · ' + nl + ' ' + T(nl === 1 ? 'Ebene' : 'Ebenen') + (off ? ' (' + off + ' ' + T('stumm') + ')' : ''), off: !t.src || vol === 0 });
      if (t.eq) taps['t' + t.i] = [t.eq.output];
    });
    G.push(tg.length ? tg : [{ k: 'tn', t: 'Spuren', s: 'leer', off: true }]);
    const rv = tr.some(t => t.fx && t.fx.rev > 0), dl = tr.some(t => t.fx && t.fx.dly > 0);
    if (rv || dl) {
      const nm = FX_NOTES.find(x => x[0] === fxBusV.note);
      G.push([{ k: 'fx', t: 'Hall/Echo-Bus', s: [rv ? T('Hall') + ' ' + T(FX_ROOMS[fxBusV.room][0]) : '', dl ? T('Echo') + ' ' + (nm ? nm[1] : '') : ''].filter(Boolean).join(' · ') }]);
      if (fxBus) taps.fx = [rv ? fxBus.revG : null, dl ? fxBus.dG : null];
    }
    const sx = [];
    if (drumsOnF()) { sx.push({ k: 'dr', t: 'Drums', s: 'an' }); const o = Rhythm.outNode && Rhythm.outNode(); if (o) taps.dr = [o]; }
    if (typeof droneOn !== 'undefined' && droneOn) { sx.push({ k: 'dn', t: 'Drone', s: 'an' }); if (typeof droneNodes !== 'undefined' && droneNodes && droneNodes.master) taps.dn = [droneNodes.master]; }
    if (sx.length) G.push(sx);
    G.push([{ k: 'ms', t: limOn() ? 'Master/Limiter' : 'Master', s: (limOn() ? 'Limiter an' : 'Limiter aus') + ' · ' + masterEl.value + ' %', gr: limOn() }]);
    if (window.masterOut) taps.ms = [window.masterOut];
    G.push([{ k: 'out', t: 'Ausgang', s: amp.nodes && amp.set.mon ? 'Master + Amp' : 'Lautsprecher/Kopfhörer' }]);
    if (window.masterOut || (amp.nodes && amp.set.mon)) taps.out = [window.masterOut || null, amp.nodes && amp.set.mon ? amp.nodes.mon : null];
    return { G, taps };
  }
  const BW = 138, BH = 70, RH = 15, GAP = 36, PAD = 6, RG = 12;
  const boxH = b => BH + (b.rows ? b.rows.length * RH + 4 : 0);
  function sigRender(m, horiz) {
    const G = m.G, dims = G.map(g => {
      const hs = g.map(boxH), along = horiz ? Math.max(...hs) : Math.max(...hs), across = horiz ? hs.reduce((a, b) => a + b, 0) + RG * (g.length - 1) : g.length * BW + RG * (g.length - 1);
      return { hs, along: horiz ? BW : along, across };
    });
    const maxAcross = Math.max(...dims.map(d => d.across));
    let pos = PAD, out = [], lines = [];
    const meter = (k, x, y, w) => '<rect class="sg-bg" x="' + x + '" y="' + y + '" width="' + w + '" height="6" rx="2"/><rect class="sg-bar" id="sgb-' + k + '" data-w="' + w + '" x="' + x + '" y="' + y + '" width="0" height="6" rx="2"/>';
    const groupsGeo = [];
    G.forEach((g, gi) => {
      const d = dims[gi]; let off = PAD + (maxAcross - d.across) / 2; const geo = [];
      g.forEach((b, bi) => {
        const h = d.hs[bi], x = horiz ? pos : off, y = horiz ? off : pos + (d.along - h) / 2;
        geo.push({ x, y, w: BW, h });
        let s = '<g data-k="' + b.k + '"><rect class="sg-box' + (b.off ? ' off' : '') + '" x="' + x + '" y="' + y + '" width="' + BW + '" height="' + h + '" rx="8"/>';
        s += '<text class="sg-t" x="' + (x + 9) + '" y="' + (y + 19) + '">' + sgEsc(T(b.t)) + '</text>';
        s += '<text class="sg-ld" translate="no" id="sgl-' + b.k + '" x="' + (x + BW - 8) + '" y="' + (y + 19) + '" text-anchor="end"></text>';
        s += '<text class="sg-s" x="' + (x + 9) + '" y="' + (y + 35) + '">' + sgEsc(T(b.s)) + '</text>';
        s += '<text class="sg-v" translate="no" id="sgv-' + b.k + '" x="' + (x + 9) + '" y="' + (y + 53) + '">–</text>';
        if (b.gr) s += '<text class="sg-gr" translate="no" id="sgg" x="' + (x + BW - 9) + '" y="' + (y + 53) + '" text-anchor="end">GR 0,0 dB</text>';
        s += meter(b.k, x + 9, y + 59, BW - 18);
        (b.rows || []).forEach((r, ri) => {
          const ry = y + BH + 4 + ri * RH;
          s += '<text class="sg-r" x="' + (x + 9) + '" y="' + (ry + 8) + '">' + sgEsc(T(r[1])) + '</text><text class="sg-r" translate="no" id="sgv-' + r[0] + '" x="' + (x + BW - 9) + '" y="' + (ry + 8) + '" text-anchor="end">–</text>';
          s += '<rect class="sg-bg" x="' + (x + 62) + '" y="' + (ry + 3) + '" width="28" height="5" rx="2"/><rect class="sg-bar" id="sgb-' + r[0] + '" data-w="28" x="' + (x + 62) + '" y="' + (ry + 3) + '" width="0" height="5" rx="2"/>';
        });
        out.push(s + '</g>');
        if (horiz) off += h + RG; else off += BW + RG;
      });
      groupsGeo.push(geo);
      pos += d.along + GAP;
    });
    const total = pos - GAP + PAD;
    // Verbindungen: Ausgänge einer Gruppe sammeln → Pfeil → auf die Stationen der nächsten Gruppe verteilen
    for (let gi = 0; gi + 1 < groupsGeo.length; gi++) {
      const A = groupsGeo[gi], B = groupsGeo[gi + 1], c = PAD + maxAcross / 2;
      if (horiz) {
        const xa = A[0].x + BW, xb = B[0].x, j1 = xa + 8, j2 = xb - 10;
        A.forEach(r => lines.push('M' + xa + ' ' + (r.y + r.h / 2) + ' H' + j1 + ' V' + c));
        lines.push('M' + j1 + ' ' + c + ' H' + j2);
        B.forEach(r => lines.push('M' + j2 + ' ' + c + ' V' + (r.y + r.h / 2) + ' H' + (xb - 5)));
        B.forEach(r => out.push('<path class="sg-ar" d="M' + (xb - 6) + ' ' + (r.y + r.h / 2 - 4) + ' L' + xb + ' ' + (r.y + r.h / 2) + ' L' + (xb - 6) + ' ' + (r.y + r.h / 2 + 4) + 'Z"/>'));
      } else {
        const ya = Math.max(...A.map(r => r.y + r.h)), yb = Math.min(...B.map(r => r.y)), j1 = ya + 8, j2 = yb - 10;
        A.forEach(r => lines.push('M' + (r.x + BW / 2) + ' ' + (r.y + r.h) + ' V' + j1 + ' H' + c));
        lines.push('M' + c + ' ' + j1 + ' V' + j2);
        B.forEach(r => lines.push('M' + c + ' ' + j2 + ' H' + (r.x + BW / 2) + ' V' + (r.y - 5)));
        B.forEach(r => out.push('<path class="sg-ar" d="M' + (r.x + BW / 2 - 4) + ' ' + (r.y - 6) + ' L' + (r.x + BW / 2) + ' ' + r.y + ' L' + (r.x + BW / 2 + 4) + ' ' + (r.y - 6) + 'Z"/>'));
      }
    }
    const W = horiz ? total : maxAcross + 2 * PAD, H = horiz ? maxAcross + 2 * PAD : total;
    sigWrap.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" style="max-width:' + Math.round(W * 1.5) + 'px" role="img" aria-label="' + sgEsc(T('Signalweg')) + '"><path class="sg-ln" d="' + lines.join(' ') + '"/>' + out.join('') + '</svg>';
    sg.els = {};
    sigWrap.querySelectorAll('[id^="sgv-"],[id^="sgb-"],[id^="sgl-"]').forEach(e => { sg.els[e.id] = e; });
    sg.els.gr = sigWrap.querySelector('#sgg');
  }
  // Struktur abgleichen (≈4×/s): Abgriffe nachziehen, bei geänderter Kette neu zeichnen
  function sigSync() {
    const m = sigModel(), horiz = sigWrap.clientWidth >= 640 && window.innerWidth > window.innerHeight;
    const keys = new Set(Object.keys(m.taps));
    [...sg.taps.keys()].forEach(k => { if (!keys.has(k)) sigUntap(k); });
    keys.forEach(k => sigTap(k, m.taps[k]));
    const sig = (horiz ? 'h' : 'v') + JSON.stringify(m.G);
    if (sig !== sg.sig) { sg.sig = sig; sigRender(m, horiz); }
    sg.model = m;
  }
  const sgPct = v => Math.round(Math.min(1, v) * 100);
  function sigPaint(k, v, has) {
    const tx = sg.els['sgv-' + k], br = sg.els['sgb-' + k];
    if (tx) { const s = has ? sgPct(v) + ' %' : '–'; if (tx.textContent !== s) tx.textContent = s; }
    if (br) { br.setAttribute('width', (has ? Math.min(1, v) * (+br.dataset.w) : 0).toFixed(1)); br.setAttribute('class', 'sg-bar' + (v >= 0.99 ? ' clip' : v >= 0.7 ? ' hot' : '')); }
  }
  function sigTick(ts) {
    if (!sg.on) return;
    sg.raf = requestAnimationFrame(sigTick);
    if (ts - sg.last < 62) return;                                    // ~15 Bilder/s
    sg.last = ts;
    if ((sg.fr++ & 3) === 0) { sigSync(); sigPerfPaint(); }
    if (!sg.buf) sg.buf = new Float32Array(2048);
    const b = sg.buf, seen = new Set();
    sg.taps.forEach((tp, k) => {
      tp.an.getFloatTimeDomainData(b); let pk = 0;
      for (let i = 0; i < b.length; i++) { const a = b[i] < 0 ? -b[i] : b[i]; if (a > pk) pk = a; }
      const v = Math.max(pk, (sg.lv[k] || 0) * 0.82); sg.lv[k] = v; seen.add(k); sigPaint(k, v, true);
    });
    Object.keys(sg.lv).forEach(k => { if (!seen.has(k)) delete sg.lv[k]; });
    if (sg.model) sg.model.G.forEach(g => g.forEach(bx => { if (!seen.has(bx.main || bx.k)) sigPaint(bx.main || bx.k, 0, false); if (bx.main) sigPaint(bx.k, sg.lv[bx.main] || 0, seen.has(bx.main)); (bx.rows || []).forEach(r => { if (!seen.has(r[0])) sigPaint(r[0], 0, false); }); }));
    const L = window.masterLimiter;
    if (L && sg.els.gr) { const r = typeof L.reduction === 'number' ? L.reduction : (L.reduction && L.reduction.value) || 0; sg.gr = limOn() ? r : 0; sg.els.gr.textContent = 'GR ' + (sg.gr < -0.05 ? '−' : '') + Math.abs(sg.gr).toFixed(1).replace('.', window.__lang === 'en' ? '.' : ',') + ' dB'; }
  }
  function sigOpen() {
    if (sg.on || devMin()) return;
    sg.on = true; sg.sig = ''; sg.last = 0; sg.fr = 0;
    sigDlg.hidden = false; document.documentElement.classList.add('sig-open'); sigBtn.classList.add('active'); sigBtn.setAttribute('aria-pressed', 'true');
    sigSync(); perfStart(); sigPerfPaint(); sg.raf = requestAnimationFrame(sigTick);
  }
  function sigClose() {
    if (!sg.on) return;
    sg.on = false; cancelAnimationFrame(sg.raf); sg.raf = 0; perfStop(); sigReleaseAll(); sg.model = null; sg.sig = '';
    sigDlg.hidden = true; document.documentElement.classList.remove('sig-open'); sigBtn.classList.remove('active'); sigBtn.setAttribute('aria-pressed', 'false'); sigWrap.innerHTML = ''; sg.els = {};
  }
  function sigToggle() { if (sg.on) sigClose(); else sigOpen(); return sg.on; }
  sigBtn.addEventListener('click', sigToggle);
  $('sigClose').addEventListener('click', sigClose);
  sigDlg.addEventListener('click', e => { if (e.target === sigDlg) sigClose(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && sg.on) sigClose(); });
  window.addEventListener('resize', () => { if (sg.on) sg.sig = ''; });

  // ---- v142: Geräte-Profil gewechselt („Leistung ▾“ → Gerät) ----
  // „Minimal“: Signalweg und Hall/Echo-Sends aus (Schalter sichtbar deaktiviert, Werte bleiben gespeichert), Akkord-Mitlauf im
  // Spurkopf aus, Analyse neuer Aufnahmen wird beim Zurückschalten nachgeholt. Klang der trockenen Spuren und Timing unverändert.
  function devApply() {
    const min = devMin(), off = T('in „Minimal“ aus');
    drawGen++; css = null; minSig = ''; lastDraw = 0;
    if (min && sg.on) sigClose();
    if (sigBtn.disabled !== min) sigBtn.disabled = min;
    if (min) sigBtn.dataset.minoff = off; else delete sigBtn.dataset.minoff;
    tracks.forEach(t => {
      t.mh = 0; t.chdName = undefined; t.rmA = t.rmB = null;
      if (min && t.thC) t.thC.hidden = true;
      if (t.fxBtn) {
        if (min && t.fxPanel && !t.fxPanel.hidden) { t.fxPanel.hidden = true; t.fxBtn.setAttribute('aria-expanded', 'false'); t.fxBtn.classList.remove('open'); }
        if (t.fxBtn.disabled !== min) t.fxBtn.disabled = min;
        if (min) t.fxBtn.dataset.minoff = off; else delete t.fxBtn.dataset.minoff;
      }
      if (t.eq && audioCtx) connectTrackFx(t);
      if (!min && t.livePend && !window.__live) { t.livePend = false; if (t.L) detectTrackKey(t); }
      if (!min) { t.meter.classList.remove('clip'); }
    });
    kick();
  }
  document.addEventListener('devchange', devApply);
  document.addEventListener('zeichnen', () => { drawGen++; kick(); });
  if (window.__dev === 'min') setTimeout(devApply, 0);

  return {
    getMix, loadSamples, update, position, getSession, sessionMix, sessionSecs, sessionMixEq, loadSession, setTrackEq: (i, v) => setTrackEq(tracks[i], v, false), getTrackEq: i => EQ7.norm(tracks[i].eqVals), setTrackFx: (i, v) => setTrackFx(tracks[i], v, false), changes: () => changeN, setSrcName: n => tracks.forEach(t => { if (t.L) t.srcName = n || ''; }), srcNames: () => tracks.map(t => t.L ? t.srcName || '' : null), getTrackFx: i => Object.assign({}, tracks[i].fx), fxBus: () => Object.assign({}, fxBusV), getDroneState, setDroneState,
    isEmpty: () => !anyContent(),
    foot: i => foot(tracks[i]),
    exportLogic: () => exportLogic(),
    _micKill: () => { if (stream) stream.getTracks().forEach(tr => tr.stop()); },
    _micDrop: () => { if (stream) stream.getAudioTracks()[0].dispatchEvent(new Event('ended')); },
    themeChanged: () => readNeon(), _zip: files => makeZip(files),
    _mem: () => memState(), setLive: v => setLive(v), edPedal: id => edPedal(id), _edClip: () => edClip, _edMove: (on) => setMove(on), _edClick: () => ({ on: edClick, next: clkNext }), _grid: sub => ed.t ? gridPoints(sub) : [], _firstTone: i => firstTone(tracks[i]), _anchor: () => anchor, sepTrack: (i, o) => sepTrack(i, o), karaoke: (i, on) => karaoke(tracks[i], on), kara: i => { const t = tracks[i]; return t && karaValid(t) ? { on: t.kara.on, name: t.kara.name } : null; }, _mixOfL: i => tracks[i] && tracks[i].mix ? tracks[i].mix : null, _setTrackRaw: (i, l) => { const t = tracks[i]; t.L = l.length; t.layers = [SP(l)]; rebuildMix(t); t.state = 'stopped'; update(); return true; }, _edSel: (a, b) => { if (ed.t) { ed.s = a; ed.e = b; edInfo(); } }, _trim: () => ed.t && trimTo(ed.s, ed.e, 'zugeschnitten'), _mixOf: i => tracks[i].mix, _ed: () => ed.t ? { s: ed.s, e: ed.e, h: ed.h, L: ed.t.L, zoom: ed.zoom, full: edEl.classList.contains('ed-full'), loop: !!ed.loop, onsets: trackOnsets(ed.t).length } : null, _onsets: i => tracks[i] && tracks[i].L ? trackOnsets(tracks[i]) : [],
    perf: () => { let inLat = null, inSr = null; try { const st = stream && stream.getAudioTracks()[0].getSettings(); if (st) { inLat = typeof st.latency === 'number' ? st.latency : null; inSr = st.sampleRate || null; } } catch (e) {}
      const m = memState(); const r = { mic: micReady, sr, inLat, inSr, inChans, comp: parseInt(latEl.value || '0'), curMB: m.curMB, histMB: m.histMB, histMax: HIST_MB, gaps: perfIn.gaps, lagMs: perfIn.lagMs, lagMax: perfIn.lagMax, micErr: lastMicError };
      perfIn.lagMax = 0; return r; }, autosaveNow: () => doAutosave(), autosaveOn: v => { autoReady = v !== false; },
    _stereo: i => { const t = tracks[i]; if (!t || !t.mix) return null; const x = t.mix; let a = 0, b = 0, ab = 0; for (let k = 0; k < x.length; k += 4) { a += x.l[k] * x.l[k]; b += x.r[k] * x.r[k]; ab += x.l[k] * x.r[k]; } const n = Math.ceil(x.length / 4); return { L: t.L, shared: x.r === x.l, rmsL: Math.sqrt(a / n), rmsR: Math.sqrt(b / n), corr: ab / Math.sqrt(a * b + 1e-20), layers: t.layers.map(ly => ly.r === ly.l ? 1 : 2), inInfo: ($('inChanInfo') || {}).textContent, stereoSeen, inChans }; },
    debug: () => ({ mic: micReady, sr, baseL, anchor, now: nowFrame(), countEnd, bpm: bpm(), drums: Object.assign({}, Rhythm.debug(), { on: Rhythm.on() }), level, drone: droneOn, tracks: tracks.map(t => ({ L: t.L, state: t.state, origPos: t.origPos, layers: t.layers.length, orig: t.orig ? { bars: t.orig.bars, downs: t.orig.downs.slice(0, 64), loopFile: t.orig.loopFile, bpm: t.orig.bpm } : null, key: t.key ? Analyzer.label(t.key) : null })) }),
    undo: i => undoTrack(tracks[i]),
    // klingender Akkord der ersten laufenden Spur mit erkannten Akkorden (für den Quintenzirkel)
    // komplette Akkordfolge einer Spur für den Solo Finder (Frames, Taktanfänge, Abspielposition, Tonart)
    // v83: Akkord einer Spur von Hand ändern (nur bei geladenen Dateien); name leer = wieder erkannt
    // v177: Tempo einer Spur halbieren/verdoppeln (wie „½ Tempo“ / „2× Tempo“ im Editor), Akkorde danach neu je Schlag erkennen
    tempoMal: (i, f) => { const t = tracks[i], v = bpm() * f; if (!t || !t.L || rec || v < 40 || v > 240) return false; setTempo(v); regridOrig(t, f); scheduleChords(t, 0); edInfo(); kick(); return true; },
    setChordFix: (i, a, name) => {
      const t = tracks[i]; if (!t) return false;
      if (!t.orig || t.origPos == null) {   // v177: selbst aufgenommene Spur – gilt, bis sie neu erkannt wird
        const q = t.chords && t.chords.segs.find(z => Math.abs(z.a - a) < sr * 0.05); if (!q || !name) return false; q.name = name; showChords(t); return true;
      }
      const key = fixKey(t), all = loadFixes(), k = Math.round((a + t.origPos) / (sr * 0.01)), m = all[key] || {};
      for (let d = -5; d <= 5; d++) delete m[k + d];
      if (name) m[k] = name; all[key] = m; if (!Object.keys(m).length) delete all[key];
      try { localStorage.setItem('3nps-chordfix', JSON.stringify(all)); } catch (e) {} fixCache = null; return true;
    },
    chordInfo: want => {
      const ok = t => !!(t.chords && t.chords.L === t.L && t.L && t.chords.segs.some(q => q.name !== '–'));
      const list = tracks.map(t => ({ i: t.i, has: ok(t), playing: !!t.src }));
      // v86: automatisch – unter den laufenden Spuren die zuletzt geladene Datei bevorzugen (sonst zeigten Improvisation
      // und Mitsingen den Text/die Akkorde einer älteren Spur)
      const lt = lastLoaded != null && tracks[lastLoaded] && ok(tracks[lastLoaded]) && (tracks[lastLoaded].src || !tracks.some(q => q.src && ok(q))) ? tracks[lastLoaded] : null;
      let t = want != null && tracks[want] && ok(tracks[want]) ? tracks[want] : lt || tracks.find(q => q.src && ok(q)) || tracks.find(ok);
      if (!t) return { tracks: list, track: -1 };
      const pos = t.src && audioCtx ? phase(playFrame(), t.L) : null;
      const downs = trackDowns(t).filter(x => x > -2 && x < t.L - 2).map(x => Math.max(0, x));
      // v83: von Hand korrigierte Akkorde (je Datei, nach Zeit im Original) ersetzen die erkannten
      const fx = chordFixOf(t), fixName = q => { if (!fx) return null; const k = Math.round((q.a + t.origPos) / (sr * 0.01)); for (let d = -5; d <= 5; d++) if (fx[k + d] != null) return fx[k + d]; return null; };
      return { tracks: list, track: t.i, segs: t.chords.segs.map(q => { const fn = fixName(q); return { name: fn || q.name, a: q.a, e: q.e, fixed: !!fn }; }), L: t.L, pos, downs, sr, beats: trackBeats(t).filter(b => !b.bar && b.f > 0 && b.f < t.L - 2).map(b => b.f),
        key: t.key ? { pc: t.key.pc, major: !!t.key.major } : null, playing: !!t.src };
    },
    // Mitsingen (v61): Bezug einer Spur zur geladenen Originaldatei – nur lesen
    // v71: Originaldatei einer Spur (für „Lieder mit Text“) und Laden einer gespeicherten Datei ohne Rückfrage
    fileOf: i => { const t = tracks[i]; return t && t.orig && t.orig.file ? { file: t.orig.file, name: t.orig.name || t.orig.file.name, choice: t.orig.choice || { mode: 'all' }, bpm: t.orig.bpm } : null; },
    importBlob: (i, blob, name, choice) => { const t = tracks[i]; if (!t || rec) return Promise.resolve(false); return importFile(t, new File([blob], name, { type: blob.type || '' }), choice || { mode: 'all' }).then(() => true); },
    trackUsed: i => !!(tracks[i] && tracks[i].L),
    clearAll: () => { if (rec) return false; tracks.forEach(t => { if (t.L) clearTrack(t); }); update(); return true; },
    singSrc: i => {
      const t = tracks[i]; if (!t || !t.L || !t.orig || t.origPos == null || !t.orig.beats || t.orig.beats.length < 4) return null;
      const o = t.orig, len = o.data ? (o.data.l || o.data).length : 0;
      return { key: (o.name || 'Datei') + '|' + Math.round(len / sr * 10), name: o.name || 'Datei', origPos: t.origPos, beats: o.beats, downs: o.downs || [], sr, L: t.L, len, bpm: o.bpm,
        pos: t.src && audioCtx ? phase(playFrame(), t.L) : null };
    },
    // Mitsingen-Übungsplayer (v63): Ausschnitt der Originaldatei (Bilder f0…f1) und Zeitdehnung ohne Tonhöhe – nur lesen/rechnen
    singAudio: (i, f0, f1) => {
      const t = tracks[i]; if (!t || !t.orig || !t.orig.data) return null;
      const d = t.orig.data, l = d.l || d, r = d.r || l, n = l.length, a = Math.max(0, Math.floor(f0)), e = Math.min(n, Math.ceil(f1));
      if (e - a < sr * 0.2) return null;
      const L = l.slice(a, e); return { l: L, r: r === l ? L : r.slice(a, e), length: e - a, sr };
    },
    stretchAudio: (x, n) => stretch(x, n),
    // v163 „Mitsingen lernen“: Begleitung (aus „Gesang trennen“) für Bilder f0…f1 der Originaldatei – nur lesen; null, wenn nicht getrennt oder außerhalb
    karaAudio: (i, f0, f1) => {
      const t = tracks[i]; if (!t || !karaValid(t) || !t.kara.ex) return null;
      const ex = t.kara.ex, acc = t.kara.acc, a = Math.floor(f0) - ex.start, e = Math.ceil(f1) - ex.start;
      if (a < 0 || e > ex.Ldet - ex.pre || e > acc.length || e - a < 1) return null;
      const L = acc.l.slice(a, e); return { l: L, r: acc.r && acc.r !== acc.l ? acc.r.slice(a, e) : L, length: e - a, sr };
    },
    stretchAudioHQ: (x, n, loop) => stretchHQ(x, n, loop),
    latencyMs: () => parseFloat(latEl.value) || 0,
    // Eingang für „Mithören“: öffnet ihn bei Bedarf (gleicher Zugriff wie der Looper), liefert einen Analyser
    // v169: extN zählt die Nutzer außerhalb des Loopers; releaseInput() schließt den Eingang nur, wenn ihn keiner mehr braucht und er dafür geöffnet wurde
    openInput: async () => { const own = !micReady && !micOpening, ok = await openMic(); if (ok) { if (own) extOwn = true; extN++; } return ok; },
    releaseInput: () => {
      extN = Math.max(0, extN - 1); if (extN) return;
      Looper.releaseAnalyser();
      if (extOwn && !rec && !amp.on) Looper.closeInput();
      extOwn = false;
    },
    inputAnalyser: () => {
      if (!micReady || !micSource) return null;
      if (!extAnalyser) { extAnalyser = audioCtx.createAnalyser(); extAnalyser.fftSize = 4096; extAnalyser.smoothingTimeConstant = 0; micSource.connect(extAnalyser); extAnalyser.connect(sinkNode); }
      return extAnalyser;
    },
    releaseAnalyser: () => { if (extAnalyser) { try { if (micSource) micSource.disconnect(extAnalyser); extAnalyser.disconnect(); } catch (e) {} extAnalyser = null; } },
    // Solo-Auswertung (Üben): Audio einer Spur (nur lesen), Schläge und Takte im Loop
    soloData: i => {
      const t = tracks[i]; if (!t || !t.L || !t.mix) return null;
      return { l: t.mix.l, r: t.mix.r, L: t.L, sr, beats: trackBeats(t).filter(b => b.f > -2 && b.f < t.L + 2).map(b => b.f), downs: trackDowns(t).filter(x => x > -2 && x < t.L - 2), state: t.state };
    },
    // welche Spur nimmt auf / ist dran (für die „Was passt“-Box): aufnehmende Spur, sonst nächste leere, sonst zuletzt aufgenommene
    focusTrack: () => {
      if (rec && rec.t) return { i: rec.t.i, rec: true };
      const e = tracks.find(t => !t.L && t.state === 'empty');
      if (e && anyContent()) return { i: e.i, rec: false };
      return { i: lastRecI >= 0 ? lastRecI : 0, rec: false };
    },
    // „→ Song“: aktuellen Loop als Teil übernehmen – Mix aller Spuren über eine volle Runde, Akkorde in Schlägen, Tonart, Tempo
    songCapture: () => {
      const used = tracks.filter(t => t.L); if (!used.length || !baseL) return null;
      const gcd = (a, b) => b ? gcd(b, a % b) : a;
      let mult = 1; used.forEach(t => { const n = Math.max(1, Math.round(t.L / baseL)); mult = mult * n / gcd(mult, n); });
      mult = Math.min(mult, 16);
      const total = baseL * mult, out = S(total);
      used.forEach(t => { const g = parseInt(t.vol.value) / 100, ml = t.mix.l, mr = t.mix.r; for (let i = 0; i < total; i++) { const j = i % t.L; out.l[i] += ml[j] * g; out.r[i] += mr[j] * g; } });
      const tempo = bpm(), barF = sr * 240 / tempo, bars = Math.max(1, Math.round(total / barF)), beatF = total / (bars * 4);
      const ct = tracks.find(t => t.chords && t.chords.L === t.L && t.L && t.chords.segs.some(q => q.name !== '–'));
      const chords = [];
      if (ct) {
        const reps = Math.max(1, Math.round(total / ct.L));
        for (let r = 0; r < reps; r++) ct.chords.segs.forEach(q => {
          const nm = q.name === '–' ? (chords.length ? chords[chords.length - 1].name : null) : q.name; if (!nm) return;
          const b = (q.e - q.a) / beatF; const last = chords[chords.length - 1];
          if (last && last.name === nm) last.f += b; else chords.push({ name: nm, f: b });
        });
        // auf ganze Schläge runden, Summe = Takte × 4
        let acc = 0, prev = 0; chords.forEach(c => { acc += c.f; const e = Math.round(acc); c.beats = Math.max(0, e - prev); prev = e; });
        for (let i = chords.length - 1; i >= 0; i--) if (!chords[i].beats) chords.splice(i, 1);
        const sum = chords.reduce((a, c) => a + c.beats, 0); if (chords.length && sum !== bars * 4) chords[chords.length - 1].beats += bars * 4 - sum;
        if (chords.length > 1 && chords[0].name === chords[chords.length - 1].name && reps === 1) { /* Loop beginnt mitten im Akkord: so lassen, damit Audio und Akkorde übereinstimmen */ }
      }
      const kt = ct && ct.key ? ct : tracks.find(t => t.key);
      return { l: out.l, r: out.r, sr, frames: total, bpm: tempo, bars, chords: chords.map(c => ({ name: c.name, beats: c.beats })), key: kt && kt.key ? { pc: kt.key.pc, major: !!kt.key.major } : null };
    },
    busy: () => !!rec || tracks.some(t => !!t.src),     // spielt oder nimmt gerade etwas auf (für den Jam)
    pauseToggle: () => pauseToggle(), running: () => anyRunning(), looping: () => anyRunning() || !!rec, paused: () => !!pausedAt && !anyRunning(), hasLoop: () => anyContent(),
    stopAll: () => { const b = $('loopAll'); if (b && tracks.some(t => !!t.src) && !rec) b.click(); },
    closeInput: () => { extN = 0; extOwn = false; try { micWanted = false; if (micReady) closeMic(); else if (stream) stream.getTracks().forEach(tr => tr.stop()); } catch (e) {} },
    seek: (i, f) => { const t = tracks[i]; if (t && t.L && !rec) seekTo(t, f); },
    nowChord: () => {
      for (const t of tracks) {
        const c = t.chords; if (!t.src || !c || c.L !== t.L || !c.segs.some(q => q.name !== '–')) continue;
        const i = chordAt(t, phase(playFrame(), t.L)); if (i < 0) continue;
        return { name: c.segs[i].name, next: nextChord(c, i), track: t.i };
      }
      return null;
    },
    _chords: i => tracks[i].chords ? { segs: tracks[i].chords.segs.map(q => ({ name: q.name, a: q.a, e: q.e })), L: tracks[i].chords.L, tune: tracks[i].chords.tune } : null,
    _detectChords: i => detectTrackChords(tracks[i]).then(() => tracks[i].chords && tracks[i].chords.segs.map(q => q.name)),
    _shift: (i, ms) => rotateTrack(tracks[i], Math.round(ms / 1000 * sr)),
    _align: i => { const r = fineAlign(tracks[i], tracks[0] !== tracks[i] && tracks[0].L ? [tracks[0]] : null); return r && { ms: r.lagF / sr * 1000, ncc: r.ncc, gain: r.gain, edge: r.edge, ok: alignOk(r) }; },
    _alignNew: i => alignNewTake(tracks[i]),
    _beats: i => trackBeats(tracks[i]).map(b => b.f),
    // Test: Mono-Audio als fertige Aufnahme in Spur i legen (Länge = Loop-Länge, keine Import-Anpassung)
    _setTrack: (i, arr) => { const t = tracks[i]; if (!t || !baseL) return false; const x = new Float32Array(baseL); x.set(arr.length > baseL ? arr.slice(0, baseL) : arr); t.L = baseL; t.layers = [SP(x)]; rebuildMix(t); t.state = 'stopped'; update(); return true; },
    _playFrame: () => ({ play: playFrame(), now: audioCtx ? nowFrame() : 0 }),
    // v116: Stimmgerät, Übe-Tempo, Ebenen, Pedal-Aktionen
    tunerToggle: () => tunerToggle(), tunerOpen: () => tunerOpen(), tunerClose: () => tunerClose(), tunerOn: () => tn.on, _tuner: () => ({ on: tn.on, a4: tn.a4, last: tn.last || null, an: !!tn.an, timer: !!tn.timer }),
    tunerDetect: (x, rate, a4) => tunerDetect(x, rate, a4),
    practice: () => pracRate, setPractice: v => setPractice(v), pracToggle: () => pracToggle(), pracNext: () => pracNext(),
    _prac: () => ({ rate: pracRate, eff: prR(), pos0: tracks[0].L && audioCtx ? phase(nowFrame(), tracks[0].L) : null, busy: pracBusy, mul: window.__tempoMul || 1, tracks: tracks.map(t => ({ L: t.L, src: t.src ? t.src.buffer.length : 0, pb: t.pb ? t.pb.length : 0, orig: !!(t.src && t.src.buffer === t.buf) })) }),
    layers: i => tracks[i].layers.map(ly => !ly.off), setLayer: (i, k, on) => { const t = tracks[i], ly = t && t.layers[k]; if (ly && !!ly.off === !!on) layerAction(t, k, false); }, delLayer: (i, k) => layerAction(tracks[i], k, true),
    stopTrack: i => { const t = tracks[i]; if (t) t.stopB.click(); },
    undoLast: () => undoTrack(tracks[rec ? rec.t.i : (lastRecI >= 0 ? lastRecI : 0)]),
    _addLayer: (i, arr) => { const t = tracks[i]; if (!t || !t.L) return false; snapshot(t); const x = new Float32Array(t.L); x.set(arr.length > t.L ? arr.slice(0, t.L) : arr); t.layers = capLayers(t.layers.concat([SP(x)])); rebuildMix(t); if (t.src) startTrack(t); update(); return true; },
    // v117: Amp und Szenen
    ampOn: () => amp.on, setAmp: v => setAmp(v), ampToggle: () => setAmp(!amp.on), ampSettings: () => Object.assign({}, amp.set), ampRender: (x, rate, s) => ampRender(x, rate, s),
    _amp: () => ({ on: amp.on, built: !!amp.nodes, gate: !!(amp.nodes && amp.nodes.gate), gateOk: amp.gateOk, os: amp.nodes ? amp.nodes.shp.oversample : null, n: amp.nodes ? amp.nodes.list.length : 0 }),
    scenes: () => scenesOut(), sceneGo: (k, now) => sceneGo(k, now), sceneNext: () => sceneStep(1), scenePrev: () => sceneStep(-1), sceneAdd: n => sceneAdd(n), sceneUpd: () => sceneUpd(), sceneDel: () => sceneDel(),
    _scene: () => ({ cur: sceneCur, pend: scenePend ? { k: scenePend.k, at: scenePend.at } : null, n: scenes.length, next: nextLoopStart(0), now: audioCtx ? nowFrame() : 0, anchor }),
    // v118: Signalweg
    sigOpen: () => sigOpen(), sigClose: () => sigClose(), sigToggle: () => sigToggle(),
    _sigLoad: v => { pf.load = v; pf.src = 'wk'; sigPerfPaint(); return [$('sigPerfBar').className, $('sigPerfVal').textContent]; },
    _sig: () => ({ on: sg.on, n: sg.taps.size, keys: [...sg.taps.keys()], conn: [...sg.taps.values()].reduce((a, t) => a + t.nodes.length, 0), sink: !!sg.sink, made: sg.made, lv: Object.assign({}, sg.lv), load: sg.on ? sg.load : null, loadSrc: sg.on ? sg.loadSrc : '', share: sg.on ? Object.assign({}, sg.share) : {}, meter: { node: !!pf.node, rc: !!pf.rc, made: pf.made, gen: pf.gen }, gr: sg.gr, groups: sg.model ? sg.model.G.map(g => g.map(b => b.k)) : [], titles: sg.model ? sg.model.G.map(g => g.map(b => b.t + '|' + b.s)) : [] }),
    all: allStartStop
  };
})();

/* ---------- Fußpedal (M-VAVE Chocolate im Tastatur-Modus, jede Bluetooth-Tastatur) ---------- */
const Pedal = (() => {
  const $ = id => document.getElementById(id);
  // v116: vier Tasten A–D (Schlüssel wie bisher foot0/foot1/foot2/all); was sie tun, ist frei belegbar (Tippen, Halten, Doppelt)
  const ACTIONS = [
    { id: 'foot0', label: 'Taste A' }, { id: 'foot1', label: 'Taste B' }, { id: 'foot2', label: 'Taste C' }, { id: 'all', label: 'Taste D' }
  ];
  const ACTS = [['none', '– nichts –'],
    ['foot:0', 'Spur 1 REC / Overdub / Play'], ['foot:1', 'Spur 2 REC / Overdub / Play'], ['foot:2', 'Spur 3 REC / Overdub / Play'],
    ['stop:0', 'Spur 1 Stopp'], ['stop:1', 'Spur 2 Stopp'], ['stop:2', 'Spur 3 Stopp'],
    ['undo:0', 'Spur 1 Rückgängig'], ['undo:1', 'Spur 2 Rückgängig'], ['undo:2', 'Spur 3 Rückgängig'],
    ['undo', 'Rückgängig (zuletzt benutzte Spur)'], ['all', 'Alle starten / stoppen'], ['pause', 'Pause / Weiter'],
    ['prac', 'Übe-Tempo an / aus'], ['pracNext', 'Übe-Tempo nächste Stufe'], ['tuner', 'Stimmgerät an / aus'],
    ['sceneNext', 'Nächste Szene'], ['scenePrev', 'Vorherige Szene'], ['amp', 'Amp an / aus'],
    // v159: nur wählbar, Standard-Belegung unverändert; Trainer-Aktionen wirken nur bei offener Seite „Tonleiter-Trainer“
    ['tap', 'Tap (Tempo)'], ['tl:go', 'Trainer: Start / Stopp'], ['tl:next', 'Trainer: Weiter (nächste Lage/Übung)'],
    ['tl:done', 'Trainer: geschafft → schneller'], ['tl:slow', 'Trainer: zu schnell → langsamer'],
    // v163: wirken nur bei offener Seite „Mitsingen lernen“
    ['ms:go', 'Mitsingen: Zeile in Schleife an / aus'], ['ms:prev', 'Mitsingen: vorige Zeile'], ['ms:next', 'Mitsingen: nächste Zeile'],
    // v172: wirken nur bei offener Seite „Jam-Training“
    ['jt:go', 'Jam-Training: Start / Stopp'], ['jt:done', 'Jam-Training: Geschafft'], ['jt:slow', 'Jam-Training: Zu schwer']];
  const ACT_NAME = Object.fromEntries(ACTS);
  const DEF_ACTS = { foot0: { tap: 'foot:0', hold: 'undo:0', dbl: 'none' }, foot1: { tap: 'foot:1', hold: 'undo:1', dbl: 'none' },
    foot2: { tap: 'foot:2', hold: 'undo:2', dbl: 'none' }, all: { tap: 'all', hold: 'none', dbl: 'none' } };
  function runAct(id) {
    if (!id || id === 'none') return;
    const [k, n] = id.split(':'), i = n != null ? parseInt(n) : 0;
    if (k === 'foot') Looper.foot(i); else if (k === 'stop') Looper.stopTrack(i); else if (k === 'undo') { if (n != null) Looper.undo(i); else Looper.undoLast(); }
    else if (k === 'all') Looper.all(); else if (k === 'pause') Looper.pauseToggle(); else if (k === 'prac') Looper.pracToggle();
    else if (k === 'pracNext') Looper.pracNext(); else if (k === 'tuner') Looper.tunerToggle();
    else if (k === 'sceneNext') Looper.sceneNext(); else if (k === 'scenePrev') Looper.scenePrev(); else if (k === 'amp') Looper.ampToggle();
    else if (k === 'tap') { const b = document.getElementById('bpmTap'); if (b && !b.disabled && window.tapTempo) window.tapTempo(); }   // v159: wie ein Tipp auf „Tap“
    else if (k === 'tl') { if (window.Tonleiter && Tonleiter.pedal && window.AppNav && AppNav.current() === 'tonleiter') Tonleiter.pedal(n); }   // v159: nur bei offener Seite, lädt nichts
    else if (k === 'jt') { if (window.JamTraining && window.AppNav && AppNav.current() === 'jamtraining') JamTraining.pedal(n); }   // v172: nur bei offener Seite
    else if (k === 'ms') { if (window.MitsingenLernen && window.AppNav && AppNav.current() === 'singlernen') MitsingenLernen.pedal(n); }   // v163: nur bei offener Seite, lädt nichts
  }
  const PRESETS = {
    a: { foot0: 'ArrowUp', foot1: 'ArrowDown', foot2: 'ArrowLeft', all: 'ArrowRight' },
    b: { foot0: 'PageUp', foot1: 'PageDown', foot2: ' ', all: 'Enter' }
  };
  // Automatisch: Keyboard A und B gleichzeitig (egal, welchen Tastatur-Modus das Pedal gerade hat)
  const AUTO = { ArrowUp: 'foot0', PageUp: 'foot0', ArrowDown: 'foot1', PageDown: 'foot1', ArrowLeft: 'foot2', ' ': 'foot2', ArrowRight: 'all', Enter: 'all' };
  // iPadOS meldet Pfeil-/Bildtasten je nach Version mit eigenen Namen – alles auf die Standardnamen bringen
  const ALIAS = { UIKeyInputUpArrow: 'ArrowUp', UIKeyInputDownArrow: 'ArrowDown', UIKeyInputLeftArrow: 'ArrowLeft', UIKeyInputRightArrow: 'ArrowRight',
    UIKeyInputPageUp: 'PageUp', UIKeyInputPageDown: 'PageDown', UIKeyInputEscape: 'Escape', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', Spacebar: ' ' };
  const CODES = { 38: 'ArrowUp', 40: 'ArrowDown', 37: 'ArrowLeft', 39: 'ArrowRight', 33: 'PageUp', 34: 'PageDown', 32: ' ', 13: 'Enter' };
  function normKey(e) {
    let k = e.key;
    if (ALIAS[k]) k = ALIAS[k];
    if (!k || k === 'Unidentified' || k === 'Process') k = CODES[e.keyCode] || (e.code === 'Space' ? ' ' : e.code) || '';
    return k;
  }
  const FALLBACK = { '1': 'foot0', '2': 'foot1', '3': 'foot2' };
  const NAMES = { ArrowUp: 'Pfeil ↑', ArrowDown: 'Pfeil ↓', ArrowLeft: 'Pfeil ←', ArrowRight: 'Pfeil →', PageUp: 'Bild ↑', PageDown: 'Bild ↓', ' ': 'Leertaste', Enter: 'Enter', Escape: 'Esc', Tab: 'Tab' };
  const keyName = k => NAMES[k] || (k.length === 1 ? k.toUpperCase() : k);
  function load(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  const presetEl = $('pedalPreset'), holdEl = $('pedalHold'), lastEl = $('pedalLast'), listEl = $('pedalMap');
  let preset = load('3nps-pedal-preset', 'auto');
  if (!['auto', 'a', 'b', 'custom'].includes(preset)) preset = 'auto';
  let custom = {}; try { custom = JSON.parse(load('3nps-pedal-custom', '{}')) || {}; } catch (e) {}
  holdEl.checked = load('3nps-pedal-hold', '1') === '1';
  let acts = {};
  function loadActs() {
    let a = {}; try { a = JSON.parse(load('3nps-pedal-acts', '{}')) || {}; } catch (e) {}
    acts = {}; ACTIONS.forEach(x => { const d = DEF_ACTS[x.id], o = a[x.id] || {}; acts[x.id] = {}; ['tap', 'hold', 'dbl'].forEach(w => { acts[x.id][w] = ACT_NAME[o[w]] ? o[w] : d[w]; }); });
  }
  loadActs();
  const actsEl = $('pedalActs');
  function renderActs() {
    const opt = cur => ACTS.map(([v, l]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + l + '</option>').join('');
    actsEl.innerHTML = '<div class="pedal-act-row head"><span></span><span>Tippen</span><span>Gedrückt halten</span><span>Doppelt tippen</span></div>' + ACTIONS.map(a =>
      '<div class="pedal-act-row"><b>' + a.label + '</b>' + ['tap', 'hold', 'dbl'].map(w => '<select data-slot="' + a.id + '" data-w="' + w + '" aria-label="' + a.label + ' · ' + ({ tap: 'Tippen', hold: 'Gedrückt halten', dbl: 'Doppelt tippen' })[w] + '">' + opt(acts[a.id][w]) + '</select>').join('') + '</div>').join('');
  }
  actsEl.addEventListener('change', e => {
    const el = e.target.closest('select[data-slot]'); if (!el) return;
    acts[el.dataset.slot][el.dataset.w] = el.value; save('3nps-pedal-acts', JSON.stringify(acts)); render();
  });
  $('pedalActsReset').addEventListener('click', () => { try { localStorage.removeItem('3nps-pedal-acts'); } catch (e) {} loadActs(); renderActs(); render(); });
  renderActs();
  presetEl.value = preset;
  let learning = null;
  const map = () => preset === 'custom' ? Object.assign({}, PRESETS.a, custom) : preset === 'auto' ? PRESETS.a : PRESETS[preset];
  const showKeys = id => preset === 'auto' ? keyName(PRESETS.a[id]) + ' / ' + keyName(PRESETS.b[id]) : keyName(map()[id] || '–');

  function render() {
    const m = map();
    listEl.innerHTML = ACTIONS.map(a => `
      <div class="pedal-row">
        <span class="pedal-act">${a.label} <small>${ACT_NAME[acts[a.id].tap]}</small></span>
        <kbd>${learning === a.id ? 'Pedal drücken …' : String(showKeys(a.id)).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))}</kbd>
        <button class="toggle-btn" data-learn="${a.id}" ${preset !== 'custom' ? 'hidden' : ''}>${learning === a.id ? 'Abbrechen' : 'Anlernen'}</button>
      </div>`).join('');
  }
  listEl.addEventListener('click', e => {
    const b = e.target.closest('[data-learn]'); if (!b) return;
    learning = learning === b.dataset.learn ? null : b.dataset.learn; render();
    arm();
  });
  presetEl.addEventListener('change', () => { preset = presetEl.value; save('3nps-pedal-preset', preset); learning = null; render(); });
  holdEl.addEventListener('change', () => save('3nps-pedal-hold', holdEl.checked ? '1' : '0'));

  const down = {};
  // iPadOS schickt Pfeil-/Bildtasten nur an die Seite, wenn ein Eingabefeld aktiv ist – sonst scrollt es selbst.
  // Deshalb hält ein unsichtbares Feld den Fokus und nimmt die Pedal-Tasten an.
  const recvEl = $('pedalRecv'), recvStat = $('pedalRecvStat');
  recvEl.checked = load('3nps-pedal-recv', '1') === '1';
  const sink = document.createElement('input');
  sink.type = 'text'; sink.id = 'pedalSink'; sink.tabIndex = -1;
  ['autocomplete', 'autocorrect', 'autocapitalize'].forEach(a => sink.setAttribute(a, 'off'));
  sink.setAttribute('inputmode', 'none'); sink.setAttribute('spellcheck', 'false'); sink.setAttribute('aria-hidden', 'true');
  sink.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0;margin:0;font-size:16px;caret-color:transparent;background:transparent;color:transparent;pointer-events:none;z-index:-1';
  document.body.appendChild(sink);
  sink.addEventListener('input', () => { sink.value = ''; });
  const isField = el => el && el !== sink && el.matches && el.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]), select, textarea, [contenteditable="true"]');
  function arm() {
    if (!recvEl.checked) return;
    if (isField(document.activeElement)) return;
    try { sink.focus({ preventScroll: true }); } catch (e) { try { sink.focus(); } catch (e2) {} }
    showRecv();
  }
  function showRecv() {
    const ok = recvEl.checked && document.activeElement === sink;
    recvStat.textContent = !recvEl.checked ? 'aus' : ok ? 'bereit ✓' : 'einmal in die App tippen';
    recvStat.classList.toggle('ok', ok);
  }
  document.addEventListener('click', e => { if (!isField(e.target) && !(e.target.closest && e.target.closest('select, label'))) arm(); }, true);
  document.addEventListener('touchend', e => { if (!isField(e.target) && !(e.target.closest && e.target.closest('select, input, textarea, label'))) arm(); }, true);
  document.addEventListener('change', e => { if (e.target && e.target.matches && e.target.matches('select, input[type="checkbox"], input[type="radio"]')) arm(); }, true);
  sink.addEventListener('focus', showRecv); sink.addEventListener('blur', () => setTimeout(showRecv, 50));
  document.addEventListener('visibilitychange', () => setTimeout(showRecv, 100));
  recvEl.addEventListener('change', () => { save('3nps-pedal-recv', recvEl.checked ? '1' : '0'); if (recvEl.checked) arm(); else sink.blur(); showRecv(); });
  showRecv();

  let flashT = 0;
  window.addEventListener('keydown', e => {
    if (e.target !== sink && e.target.closest && e.target.closest('input[type="text"], textarea')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = normKey(e);
    if (learning) {
      e.preventDefault();
      custom[learning] = key; save('3nps-pedal-custom', JSON.stringify(custom));
      lastEl.textContent = keyName(key);
      learning = null; render(); return;
    }
    const m = map();
    let id = preset === 'auto' ? AUTO[key] : Object.keys(m).find(k => m[k] === key);
    id = id || FALLBACK[key];
    const a = id ? ACTIONS.find(x => x.id === id) : null;
    lastEl.textContent = keyName(key) + (a ? ' → ' + a.label + ' · ' + ACT_NAME[acts[a.id].tap] : ' (nicht belegt)');
    lastEl.classList.add('hit'); clearTimeout(flashT); flashT = setTimeout(() => lastEl.classList.remove('hit'), 250);
    if (!a) return;
    e.preventDefault();
    if (Looper.edPedal && Looper.edPedal(a.id)) return;     // Vollbild-Editor: Feinschritte statt Spuren
    if (window.Sing && Sing.pedal && !e.repeat && Sing.pedal(a.id)) return;   // v84: Text bearbeiten (Takt breit): eigene Belegung
    if (e.repeat) return;
    const cfg = acts[a.id], now = performance.now();
    down[key] = { t: now, a, cfg };
    if (cfg.dbl !== 'none') {                                   // Doppelt belegt: erst nach dem Loslassen entscheiden
      const p = pend[a.id];
      if (p && now - p.t < DBL_MS + 400) { clearTimeout(p.timer); delete pend[a.id]; down[key].dbl = true; runAct(cfg.dbl); }
      return;
    }
    runAct(cfg.tap);                                             // sofort (wie bisher, keine Verzögerung)
  }, true);
  const pend = {}, DBL_MS = 300;
  window.addEventListener('keyup', e => {
    const key = normKey(e);
    const d = down[key]; delete down[key];
    if (!d) return;
    const long = performance.now() - d.t >= 800, hold = holdEl.checked && d.cfg.hold !== 'none';
    if (d.cfg.dbl !== 'none') {
      if (d.dbl) return;
      if (long && hold) { runAct(d.cfg.hold); return; }
      const id = d.a.id;
      pend[id] = { t: performance.now(), timer: setTimeout(() => { delete pend[id]; runAct(d.cfg.tap); }, DBL_MS) };
      return;
    }
    if (long && hold) runAct(d.cfg.hold);
  });
  render();
  return { render, acts: () => JSON.parse(JSON.stringify(acts)), run: runAct };
})();

/* ---------- LCD in der Kontrollleiste ---------- */
(function () {
  const posEl = document.getElementById('lcdPos'), keyEl = document.getElementById('lcdKey');
  const setKey = () => { keyEl.textContent = window.modeName ? window.modeName(rootSel.value, modeSel.value) : rootSel.value + ' ' + modeSel.value.replace(/ \(.*\)/, ''); };   // v143: Vorzeichen wie überall
  rootSel.addEventListener('change', setKey); modeSel.addEventListener('change', setKey); setKey(); setTimeout(setKey, 0);
  setInterval(() => {
    let text = '1.1', recOn = false;
    const p = Looper.position();
    if (p) { text = p.text; recOn = p.rec; }
    else if (isPlaying) {
      const npb = parseInt(document.getElementById('notesPerBeat').value) || 1;
      const beats = Math.max(0, Math.floor((beatCounter - 1) / npb));
      text = (Math.floor(beats / 4) + 1) + '.' + (beats % 4 + 1);
    }
    if (posEl.textContent !== text) posEl.textContent = text;
    posEl.classList.toggle('rec', recOn);
  }, 50);
})();

/* ---------- Ideen-Liste ---------- */
(function () {
  const $ = id => document.getElementById(id);
  const list = $('ideaList'), nameEl = $('ideaName');
  let selMode = false; const pick = new Set();   // v106: Mehrfachauswahl zum Verschieben
  let loaded = null;                              // v107: zuletzt geladene/gespeicherte Idee { id, name, cat }
  function paintLoaded() {
    const h = $('ideaHint'); if (!h) return;
    const same = loaded && nameEl.value.trim() === loaded.name;
    h.textContent = !loaded ? '' : same ? T('„Speichern“ aktualisiert die Idee „') + loaded.name + T('“. Für eine neue Idee den Namen ändern.') : T('Neuer Name → wird als neue Idee gespeichert („') + loaded.name + T('“ bleibt).');
    $('ideaSave').textContent = same ? T('Aktualisieren') : T('Speichern');
  }
  nameEl.addEventListener('input', paintLoaded);
  const CATS = { idee: 'Idee', loop: 'Reiner Loop', backing: 'Backing Track', team: 'Zusammenarbeit' }, FNAME = { all: 'Alle', idee: 'Ideen', loop: 'Loops', backing: 'Backing Tracks', team: 'Zusammenarbeit' };

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  async function render() {
    let ideas = [], err = '';
    // nur die Kurzfassung je Idee lesen (nicht alle Audiodaten gleichzeitig – spart auf dem iPad viel Speicher)
    try { ideas = await AppDB.list('ideas', i => i.kind === 'lied' ? null : { id: i.id, cat: CATS[i.cat] ? i.cat : 'idee', name: i.name, root: i.root, mode: i.mode, bpm: i.bpm, ts: i.ts, secs: i.secs, dateStr: i.dateStr, n: i.session ? i.session.tracks.filter(Boolean).length : 0, session: !!i.session, drumName: i.drumState ? i.drumState.name : null, drums: !!i.drums, drone: !!i.droneState }); }
    catch (e) { err = String(e && e.message || e); }
    if (err) { list.innerHTML = '<p class="pattern-desc">' + esc(T('Die Ideen konnten nicht gelesen werden: ') + err) + '</p>'; return; }                  // Lieder mit Text haben eine eigene Liste (v71)
    { const c = $('ideaCount'); if (c) c.textContent = ideas.length ? String(ideas.length) : ''; }
    ideas.sort((a, b) => b.ts - a.ts);
    // v102: Ablagen (Idee, reiner Loop, Backing Track, Zusammenarbeit) – Filter mit Anzahl
    $('ideaFilter').querySelectorAll('button').forEach(b => { const f = b.dataset.f, n = f === 'all' ? ideas.length : ideas.filter(i => i.cat === f).length; b.textContent = T(FNAME[f]) + (n ? ' ' + n : ''); b.classList.toggle('active', f === filt); });
    const all = ideas.length; ideas = filt === 'all' ? ideas : ideas.filter(i => i.cat === filt);
    if (!ideas.length) { list.innerHTML = '<p class="pattern-desc">' + (all ? T('In dieser Ablage ist noch nichts.') : 'Noch keine Ideen. Nimm einen Loop auf und tippe auf „Speichern“.') + '</p>'; return; }
    list.innerHTML = ideas.map(i => i.broken ? `
      <div class="idea-row" data-id="${esc(i.id)}"><div class="idea-main"><div class="idea-name">${esc(T('Beschädigter Eintrag'))}</div><div class="log-meta" style="text-align:left">${esc(i.err)}</div></div>
        <div class="idea-actions"><button class="toggle-btn" data-act="del">Löschen</button></div></div>` : `
      <div class="idea-row${pick.has(i.id) ? ' picked' : ''}" data-id="${esc(i.id)}">
        ${selMode ? '<input type="checkbox" class="idea-pick" aria-label="' + esc(T('Auswählen')) + '"' + (pick.has(i.id) ? ' checked' : '') + '>' : ''}
        <div class="idea-main">
          <div class="idea-name"><span translate="no">${esc(i.name)}</span> <span class="idea-cat c-${i.cat}">${esc(T(CATS[i.cat]))}</span></div>
          <div class="log-meta" style="text-align:left">${esc(i.root)} ${esc(i.mode)} · ${String(Math.round(i.bpm * 10) / 10).replace('.', ',')} BPM · ${i.session ? i.n + ' Spur' + (i.n === 1 ? '' : 'en') + ' · ' : ''}${i.drumName ? 'Drums: ' + esc(i.drumName) + ' · ' : (i.drums ? 'Drums · ' : '')}${i.drone ? 'Drone · ' : ''}${(+i.secs || 0).toFixed(1).replace('.', ',')} s · ${esc(i.dateStr)}</div>
        </div>
        <div class="idea-actions">
          <select class="idea-move" aria-label="Ablage ändern" title="${esc(T('In anderen Ordner verschieben'))}">${Object.keys(CATS).map(c => '<option value="' + c + '"' + (c === i.cat ? ' selected' : '') + '>📁 ' + esc(T(CATS[c])) + '</option>').join('')}</select>
          <button class="toggle-btn" data-act="load">Laden</button>
          <button class="toggle-btn" data-act="share">Teilen</button>
          <button class="toggle-btn" data-act="del">Löschen</button>
        </div>
      </div>`).join('');
  }

  const withDrums = $('ideaWithDrums'), withDrone = $('ideaWithDrone');
  const pl = (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } };
  const ps = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  withDrums.checked = pl('3nps-idea-drums', '1') === '1'; withDrone.checked = pl('3nps-idea-drone', '1') === '1';
  withDrums.addEventListener('change', () => ps('3nps-idea-drums', withDrums.checked ? '1' : '0'));
  // v102: Ablage beim Speichern; „Reiner Loop“ speichert ohne Drums/Drone, „Backing Track“ mit (Haken bleiben änderbar)
  let curCat = CATS[pl('3nps-idea-cat', 'idee')] ? pl('3nps-idea-cat', 'idee') : 'idee', filt = pl('3nps-idea-filter', 'all');
  function showCat() { $('ideaCat').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.c === curCat)); }
  $('ideaCat').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; curCat = b.dataset.c; ps('3nps-idea-cat', curCat); showCat();
    if (curCat === 'loop') { withDrums.checked = false; withDrone.checked = false; }
    if (curCat === 'backing') { withDrums.checked = true; withDrone.checked = true; }
  });
  $('ideaFilter').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filt = b.dataset.f; ps('3nps-idea-filter', filt); render(); });
  list.addEventListener('change', async e => {
    const sel = e.target.closest('.idea-move'); if (!sel) return;
    const id = sel.closest('.idea-row').dataset.id; let idea = null; try { idea = await AppDB.get('ideas', id); } catch (x) {}
    if (!idea) return; idea.cat = sel.value; await AppDB.put('ideas', idea); idea = null;
    $('loopStatus').textContent = T('Verschoben nach „') + T(CATS[sel.value]) + '“.'; render();
  });
  // v106: mehrere Ideen auf einmal in einen Ordner verschieben
  function bulkPaint() { $('ideaBulkBar').hidden = !selMode; $('ideaSelBtn').hidden = selMode; $('ideaSelN').textContent = pick.size + T(' ausgewählt'); $('ideaBulkTo').querySelectorAll('button').forEach(b => b.disabled = !pick.size); }
  $('ideaSelBtn').addEventListener('click', () => { selMode = true; pick.clear(); bulkPaint(); render(); });
  $('ideaSelDone').addEventListener('click', () => { selMode = false; pick.clear(); bulkPaint(); render(); });
  $('ideaSelAll').addEventListener('click', () => { list.querySelectorAll('.idea-row').forEach(r => pick.add(r.dataset.id)); bulkPaint(); render(); });
  list.addEventListener('click', e => {
    if (!selMode || e.target.closest('button, select')) return; const row = e.target.closest('.idea-row'); if (!row) return;
    const id = row.dataset.id; if (pick.has(id)) pick.delete(id); else pick.add(id);
    row.classList.toggle('picked', pick.has(id)); const cb = row.querySelector('.idea-pick'); if (cb) cb.checked = pick.has(id); bulkPaint();
  });
  $('ideaBulkTo').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b || !pick.size) return; const c = b.dataset.c, ids = [...pick]; let n = 0;
    for (const id of ids) { let idea = null; try { idea = await AppDB.get('ideas', id); } catch (x) {} if (idea && idea.cat !== c) { idea.cat = c; await AppDB.put('ideas', idea); n++; } idea = null; }
    $('loopStatus').textContent = ids.length + T(' verschoben nach „') + T(CATS[c]) + '“.'; pick.clear(); selMode = false; bulkPaint(); render();
  });
  showCat();
  withDrone.addEventListener('change', () => ps('3nps-idea-drone', withDrone.checked ? '1' : '0'));
  $('ideaSave').addEventListener('click', async () => {
    const sess = Looper.getSession(); if (!sess) return;
    const m = { secs: Looper.sessionSecs(sess) };                 // früher: kompletter Mix nur für die Länge → Speicherspitze
    const now = new Date();
    const name = nameEl.value.trim() || (T('Idee ') + now.toLocaleString(window.__lang === 'en' ? 'en-GB' : 'de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }));
    const drumState = withDrums.checked ? Rhythm.getState() : null, droneState = withDrone.checked ? Looper.getDroneState() : null, cat = curCat;
    // v107: gleicher Name wie die geladene Idee → diese Idee aktualisieren; anderer Name → neue Idee
    const same = loaded && name === loaded.name, id = same ? loaded.id : newId();
    try {
      await AppDB.put('ideas', {
        id, v: 2, name, ts: now.getTime(),
        dateStr: now.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit' }),
        root: rootSel.value, mode: modeSel.value, bpm: parseFloat($('bpm').value), secs: m.secs,
        session: sess, drumState, droneState, cat
      });
      loaded = { id, name, cat, saved: Date.now(), at: Looper.changes() }; Looper.setSrcName(name); paintLoaded();
      const n = sess.tracks.filter(Boolean).length;
      $('loopStatus').textContent = (same ? T('Aktualisiert: „') : 'Gespeichert als „') + name + '“ (' + T(CATS[cat]) + '): ' + n + ' Spur' + (n === 1 ? '' : 'en') + (drumState ? ', Drums (' + drumState.name + ')' : '') + (droneState ? ', Drone' : '') + '.';
      render();
    } catch (e) {
      $('loopStatus').textContent = 'Speichern fehlgeschlagen. Ist der Gerätespeicher voll?';
    }
  });

  list.addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    act(btn).catch(err => { $('loopStatus').textContent = T('Die Idee konnte nicht geladen werden: ') + (err && err.message || err); });
  });
  async function act(btn) {
    const row = btn.closest('.idea-row'); const id = row.dataset.id, act = btn.dataset.act;
    if (act === 'del' && btn.dataset.armed === '1') { await AppDB.del('ideas', id); render(); return; }
    let idea = null; try { idea = await AppDB.get('ideas', id); } catch (x) { if (act !== 'del') throw x; }
    if (!idea && act !== 'del') { render(); return; }
    if (act === 'load') {
      ensureAudio();
      rootSel.value = idea.root; modeSel.value = idea.mode; rebuild();
      rootSel.dispatchEvent(new Event('change'));
      $('bpm').value = idea.bpm; $('bpm').dispatchEvent(new Event('input'));
      loaded = { id: idea.id, name: idea.name, cat: CATS[idea.cat] ? idea.cat : 'idee', at: -1 }; nameEl.value = idea.name; setTimeout(() => { if (loaded && loaded.id === idea.id) loaded.at = Looper.changes(); }, 600);
      curCat = loaded.cat; ps('3nps-idea-cat', curCat); showCat(); paintLoaded();
      if (idea.session) {
        Looper.loadSession(idea.session, idea.name);
        if (idea.drumState) Rhythm.setState(idea.drumState);
        if (idea.droneState) Looper.setDroneState(idea.droneState);
        const n = idea.session.tracks.filter(Boolean).length;
        $('loopStatus').textContent = '„' + idea.name + '“ geladen: ' + n + ' Spur' + (n === 1 ? '' : 'en') + (idea.drumState ? ', Drums' : '') + (idea.droneState ? ', Drone' : '') + ', Tonart und Tempo.';
      } else {
        const buf = await audioCtx.decodeAudioData(await idea.wav.arrayBuffer());
        const l0 = new Float32Array(buf.getChannelData(0));
        Looper.loadSamples(buf.numberOfChannels > 1 ? { l: l0, r: new Float32Array(buf.getChannelData(1)), length: l0.length } : l0); Looper.setSrcName(idea.name);
        $('loopStatus').textContent = '„' + idea.name + '“ liegt auf Spur 1. Tonart und Tempo sind übernommen.';
      }
    } else if (act === 'share') {
      const wav = idea.wav || (await Looper.sessionMixEq(idea.session)).wav;
      const file = new File([wav], idea.name.replace(/[\\/:*?"<>|]/g, '_') + '.wav', { type: 'audio/wav' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: idea.name }); } catch (err) {}
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name;
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    } else if (act === 'del') {
      if (btn.dataset.armed !== '1') {
        btn.dataset.armed = '1'; btn.textContent = 'Sicher?'; btn.classList.add('danger');
        setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Löschen'; btn.classList.remove('danger'); }, 2500);
        return;
      }
      await AppDB.del('ideas', id); render();
    }
  }

  // v161: Songbook – Idee wie mit „Laden“ der Liste holen (false = gibt es nicht mehr); dirty = Loop da, aber nicht als Idee gesichert
  window.LooperIdeas = {
    load: async id => { let i = null; try { i = await AppDB.get('ideas', id); } catch (x) {} if (!i || i.kind === 'lied') return false; const r = { name: i.name, bpm: i.bpm, drums: !!i.drumState }; i = null; await act({ closest: () => ({ dataset: { id } }), dataset: { act: 'load' } }); return r; },
    dirty: () => Looper.hasLoop() && !(loaded && loaded.at === Looper.changes())
  };
  document.addEventListener('ideas-refresh', () => render());   // v124: von außen gespeicherte Ideen (Gesang trennen)
  render();
  Looper.update();
})();

/* ---------- Nach Absturz oder Neuladen: letzte Sitzung anbieten ---------- */
(() => {
  const $ = id => document.getElementById(id);
  const bar = $('restoreBar'); if (!bar) return;
  let saved = null;
  async function check() {
    try { saved = await AppDB.get('meta', 'autosave'); } catch (e) { saved = null; }
    const n = saved && saved.session ? saved.session.tracks.filter(Boolean).length : 0;
    if (!n || Looper.debug().tracks.some(t => t.L)) { Looper.autosaveOn(true); return; }
    const d = new Date(saved.ts);
    $('restoreText').textContent = 'Letzte Sitzung von ' + d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' gefunden (' + n + ' Spur' + (n === 1 ? '' : 'en') + ').';
    bar.hidden = false;
  }
  $('restoreYes').addEventListener('click', () => {
    if (!saved) return;
    ensureAudio();
    if (saved.root) { rootSel.value = saved.root; modeSel.value = saved.mode; rebuild(); rootSel.dispatchEvent(new Event('change')); }
    if (saved.bpm) { $('bpm').value = saved.bpm; $('bpm').dispatchEvent(new Event('input')); }
    Looper.loadSession(saved.session);
    if (saved.drumState) Rhythm.setState(saved.drumState);
    if (saved.droneState) Looper.setDroneState(saved.droneState);
    bar.hidden = true; Looper.autosaveOn(true);
    $('loopStatus').textContent = 'Letzte Sitzung wiederhergestellt. Drums und Drone sind aus – bei Bedarf wieder einschalten.';
  });
  $('restoreNo').addEventListener('click', async () => { bar.hidden = true; try { await AppDB.del('meta', 'autosave'); } catch (e) {} Looper.autosaveOn(true); });
  setTimeout(check, 600);
})();

