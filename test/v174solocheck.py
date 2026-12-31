# v174: Solo-Check – bekannte Fehler in einem nachgebauten Solo müssen genau so gemeldet, vorgeschlagen und hörbar verbessert werden
import asyncio, os, sys, json
import numpy as np
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from nav import tab
ok = bad = 0
def check(n, c, x=''):
    global ok, bad
    if c: ok += 1; print('OK  ', n)
    else: bad += 1; print('FEHLT', n, str(x)[:600])
E8 = 0.3125; J = 'SoloCheck._t'
# Akkorde C G Am F je 2,5 s. (Tonhöhe, Zeit, Dauer in Achteln, Versatz s, Halbton-Ziel des Bendings, Erwartung)
SOLO = [(64, 0, 1, 0, 0, 'ok'), (67, E8, 1, 0, 0, 'ok'), (69, 2*E8, 1, 0, 0, 'ok'), (72, 3*E8, 1, 0, 0, 'ok'), (76, 4*E8, 2, .09, 0, 'late'), (74, 6*E8, 1, 0, 0, 'ok'), (72, 7*E8, .9, 0, 0, 'ok'),
        (71, 2.5, 1, 0, 0, 'ok'), (74, 2.5+E8, 1, 0, 0, 'ok'), (75, 2.5+2*E8, 2.2, 0, 0, 'bad'), (74, 2.5+5*E8, 1, -.085, 0, 'early'), (67, 2.5+6*E8, 1.8, 0, 0, 'ok'),
        (72, 5.0, 1, 0, 0, 'ok'), (74, 5+E8, 3, 0, 2, 'bend'), (69, 5+5*E8, 1, 0, 0, 'ok'), (68, 5+6*E8, .45, 0, 0, 'ok'), (69, 5+6.5*E8, 1.3, 0, 0, 'ok'),
        (71, 7.5, 2, 0, 0, 'weak'), (72, 7.5+2*E8, 1, 0, 0, 'ok'), (72, 7.5+3*E8, 1, 0, 0, 'ok'), (73, 7.5+4*E8, 2, 0, 0, 'bad'), (69, 7.5+6*E8, 1.7, 0, 0, 'ok')]
def ton(sr, lag=.02):
    y = np.zeros(int(10 * sr))
    for m, t0, d, dv, bd, _ in SOLO:
        n = int(d * E8 * sr * .95); t = np.arange(n) / sr; mm = m + bd * np.clip((t - .09) / .16, 0, 1); ph = 2 * np.pi * np.cumsum(440 * 2 ** ((mm - 69) / 12)) / sr
        x = sum(np.sin(k * ph + k) / k ** 1.2 for k in range(1, 9)) * np.exp(-t * 2.) * .22 * np.minimum(1, t / .002); x[-200:] *= np.linspace(1, 0, 200); i = int((t0 + lag + dv) * sr); x = x[:len(y) - i]; y[i:i + len(x)] += x
    return y / np.abs(y).max() * .7
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        async def page(w=1366, h=1024, dev='new', solo=True):
            ctx = await b.new_context(viewport={'width': w, 'height': h}, service_workers='block'); await ctx.add_init_script("localStorage.setItem('3nps-autoalign','0');localStorage.setItem('3nps-device','%s')" % dev); pg = await ctx.new_page(); pg.er = []; pg.on('pageerror', lambda e: pg.er.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(1000); await tab(pg, 'looper'); await pg.select_option('#loopCountIn', '0'); await pg.set_input_files('#file0', '/home/claude/3nps/test/chords/c_pop_strum.wav')
            for _ in range(80):
                await pg.wait_for_timeout(250)
                if await pg.is_visible('#impDlg'): await pg.click('#impOk')
                if await pg.evaluate("!!Looper._chords(0)"): break
            await pg.wait_for_timeout(600)
            if await pg.evaluate("Looper.running()"): await pg.evaluate("Looper.stopAll()")
            if solo: sr = await pg.evaluate("audioCtx.sampleRate"); await pg.evaluate("a=>Looper._setTrack(1,Float32Array.from(a))", [round(float(v), 5) for v in ton(sr)])
            return pg
        async def ausw(pg):
            await tab(pg, 'solocheck'); await pg.wait_for_timeout(700); await pg.click('#scGo')
            for _ in range(120):
                await pg.wait_for_timeout(150)
                if await pg.evaluate("!!%s.res()" % J): break
            await pg.wait_for_timeout(200)
        pg = await page(solo=False); check('erst beim Öffnen geladen', await pg.evaluate("!window.SoloCheck")); await tab(pg, 'solocheck'); await pg.wait_for_timeout(600); check('ohne Solo: sagt, was fehlt', 'Spur 2' in await pg.inner_text('#scHint') and await pg.is_disabled('#scGo')); await pg.context.close()
        pg = await page(); uz = await pg.evaluate("localStorage.getItem('3nps-uebezeit')"); await ausw(pg)
        R = await pg.evaluate("(()=>{const r=%s.res();return {key:r.key,sub:r.sub,off:r.off,tN:r.tN,tH:r.tH,segs:r.segs.map(s=>[s.name,+s.a.toFixed(2)]),n:r.notes.map(q=>({m:q.m,on:q.on,clash:q.clash,time:q.time||null,weak:!!q.weak,bend:q.bend,ch:q.s&&q.s.ch,d:q.d,opts:q.opts,pass:!!q.pass}))}})()" % J); n = R['n']; print('   ', R['key'], 'Raster', R['sub'], 'Versatz', R['off'], R['segs'])
        check('alle %d Töne erkannt' % len(SOLO), [q['m'] for q in n] == [s[0] + s[4] for s in SOLO], ([q['m'] for q in n], [s[0] + s[4] for s in SOLO]))
        check('Akkorde stimmen', [s[0] for s in R['segs']] == ['C', 'G', 'Am', 'F'], R['segs']); check('gemeinsamer Versatz ≈ 20 ms erkannt', 10 <= R['off'] <= 32, R['off'])
        def ist(q): return 'bad' if q['clash'] else q['time'] if q['time'] else 'bend' if q['bend'] else 'weak' if q['weak'] else 'ok'
        check('jeder Ton richtig bewertet', [ist(q) for q in n] == [s[5] for s in SOLO], [(q['m'], ist(q), s[5], q['ch'], q['d']) for q, s in zip(n, SOLO) if ist(q) != s[5]])
        check('kurzer Durchgangston G♯ zählt nicht als Fehler', n[15]['pass']); check('Zieltöne 2 von 3', (R['tH'], R['tN']) == (2, 3), (R['tH'], R['tN']))
        ct = {'C': (0, 4, 7), 'G': (7, 11, 2), 'Am': (9, 0, 4), 'F': (5, 9, 0)}; v = [q for q in n if q['clash'] or q['weak']]; check('Vorschläge: Akkordtöne, höchstens 4 Halbtöne weg', all(q['opts'] and q['opts'][0]['m'] % 12 in ct[q['ch']] and abs(q['opts'][0]['m'] - q['m']) <= 4 for q in v), [(q['m'], q['ch'], q['opts']) for q in v]); check('„gewollt, dann auflösen“ bei Tönen außerhalb', all(any('to' in o for o in q['opts']) for q in n if q['clash'] == 'out'))
        t = await pg.inner_text('#scTiles'); check('Kacheln', '20 von 22' in t and '2 ungenau' in t and '2 von 3' in t, t); print('   ', t.replace('\n', ' · ')); print('   ', (await pg.inner_text('#scTop3')).replace('\n', ' | '))
        B = await pg.evaluate("%s.better(%s.res())" % (J, J)); e = [q for i, q in enumerate(B) if abs((q['on'] - .02) / E8 * 2 - round((q['on'] - .02) / E8 * 2)) * E8 / 2 > .02]; check('bessere Fassung: alles im Raster, kein Ton außerhalb', not e and all(round(q['m']) % 12 in (0, 2, 4, 5, 7, 9, 11) or q['end'] - q['on'] < .2 for q in B), e)
        # Einzelheiten
        i = 9; await pg.evaluate("i=>document.querySelector('#scTl .sc-n[data-i=\"'+i+'\"] .hit').dispatchEvent(new MouseEvent('click',{bubbles:true}))", i); d = await pg.inner_text('#scDet'); check('Antippen erklärt den Ton', 'Ton 10 von 22' in d and 'Blue Note' in d and 'G' in d, d); print('   ', d.replace('\n', ' | ')); check('Griffbrett mit Pfeil', await pg.locator('#scDet .sc-ar').count() == 1)
        await pg.screenshot(path='/tmp/v174_1366.png', full_page=True)
        await pg.click('#scDet [data-o="1"]'); await pg.wait_for_timeout(100); check('andere Alternative wählbar', await pg.evaluate("%s.res().notes[9].pick" % J) == 1); await pg.click('#scWant'); await pg.wait_for_timeout(100); check('„Das war gewollt“ zählt nicht als Fehler', '21 von 22' in await pg.inner_text('#scTiles')); await pg.click('#scWant')
        await pg.click('#scNext'); check('nächste Stelle springt zum nächsten Hinweis', 'Ton 11' in await pg.inner_text('#scDet'), await pg.inner_text('#scDet'))
        # Klang: was kommt am Ausgang an?
        await pg.evaluate("(()=>{const a=audioCtx.createAnalyser();a.fftSize=8192;masterOut.connect(a);window.__a=a;})()")
        SP = "async()=>{const f=new Float32Array(4096);let o=[];for(let i=0;i<8;i++){await new Promise(r=>setTimeout(r,120));const b=new Float32Array(8192);__a.getFloatTimeDomainData(b);o.push(Math.sqrt(b.reduce((s,x)=>s+x*x,0)/8192))}return o}"
        await pg.click('#scMine'); await pg.wait_for_timeout(900); a = await pg.evaluate(SP); g1 = await pg.evaluate("(()=>{const p=%s.play();return [p.so.v.gain.value,p.be.v.gain.value,p.mu.v.gain.value]})()" % J); check('„So hast du gespielt“: Musik und dein Solo', g1[0] > .3 and g1[1] < .01 and g1[2] > .5 and max(a) > .01, (g1, a))
        t0 = await pg.evaluate("%s.play().t" % J); await pg.click('#scBetter'); await pg.wait_for_timeout(300); g2 = await pg.evaluate("(()=>{const p=%s.play();return [p.so.v.gain.value,p.be.v.gain.value,p.t]})()" % J); check('Umschalten ohne Unterbrechung', g2[0] < .02 and g2[1] > .9 and g2[2] == t0, g2); check('Abspiel-Linie läuft', await pg.evaluate("document.getElementById('scHead').getAttribute('visibility')") == 'visible')
        # Tonhöhen der besseren Fassung nachmessen
        q = await pg.evaluate("""()=>{const T=SoloCheck._t,r=T.res(),l=T.better(r),y=T.synth(l,Math.round(r.dur*r.sr),r.sr,1);let ok=0,n=0,pk=0;for(const v of y)pk=Math.max(pk,Math.abs(v));l.forEach(k=>{if(k.end-k.on<.12||k.cur)return;n++;const a=Math.round((k.on+(k.end-k.on)/2)*r.sr),d=Pitch.detect(y.subarray(a,a+2048),r.sr,{gate:.002,fmin:75});if(d&&d.midi===Math.round(k.m))ok++});return [ok,n,pk]}"""); check('App-Klang spielt die richtigen Töne, übersteuert nicht', q[0] == q[1] and .1 < q[2] <= .76, q)
        await pg.click('#scLoop'); await pg.wait_for_timeout(500); r = await pg.evaluate("%s.region()" % J); sel = 10; on = n[10]['on']; check('„Nur diese Stelle“: Bereich um den Ton, auf Schlägen', r[0] < on < r[1] and 1.8 <= r[1] - r[0] <= 4, (r, on)); await pg.click('#scPct [data-p="70"]')
        for _ in range(60):
            await pg.wait_for_timeout(150)
            if await pg.evaluate("!!%s.play()&&%s.play().rate===0.7" % (J, J)): break
        o = await pg.evaluate("(()=>{const p=%s.play();return p&&[p.out,p.e-p.a]})()" % J); check('70 % Tempo', o and abs(o[0] - o[1] / .7) < .02, o)
        await pg.click('#scBetter'); await pg.wait_for_timeout(200); check('Stopp', await pg.evaluate("%s.play()" % J) is None)
        # Einstellungen
        await pg.select_option('#scTop [data-s=tol]', 'hart'); await pg.wait_for_timeout(200); await pg.select_option('#scTop [data-s=tol]', 'lock'); await pg.wait_for_timeout(200); check('nach der Auswertung: kurze Zeile zu Spur 1', 'C-Dur' in await pg.inner_text('.sc-s1.zu') and '96 BPM' in await pg.inner_text('.sc-s1.zu'), await pg.inner_text('#scTop')); await pg.click('#scS1'); await pg.select_option('#scTop [data-s=key]', '9|0'); await pg.wait_for_timeout(200); check('Tonart von Hand', 'A-Moll' in await pg.evaluate("document.getElementById('scDet').innerText+SoloFinder.keyLabel(%s.res().key)" % J)); await pg.select_option('#scTop [data-s=key]', 'auto'); await pg.select_option('#scTop [data-s=tol]', 'norm')
        await pg.click('#scGo'); await pg.wait_for_timeout(2500); check('Verlauf nach zwei Auswertungen', await pg.is_visible('#scHist') and '%' in await pg.inner_text('#scHist'))
        await pg.click('#scTop3 [data-j="0"]'); await pg.wait_for_timeout(1300); check('„Im Jam-Training üben“ mit derselben Musik', await pg.evaluate("AppNav.current()") == 'jamtraining' and await pg.evaluate("JamTraining._t.state().q") == 'loop' and await pg.evaluate("!!JamTraining._t.model()"))
        check('keine Übezeit geschrieben', await pg.evaluate("localStorage.getItem('3nps-uebezeit')") == uz); check('Spuren unverändert', await pg.evaluate("!!Looper.soloData(0)&&!!Looper.soloData(1)")); check('keine Skriptfehler', not pg.er, pg.er); await pg.context.close()
        # v177: Spur 1 prüfen – Akkord und Tempo berichtigen
        pg = await page(); await tab(pg, 'solocheck'); await pg.wait_for_timeout(700); t = await pg.inner_text('.sc-s1'); check('Karte: Tempo, Tonart, Akkorde', '96 BPM' in t and 'C-Dur' in t and all(x in t for x in ('G', 'Am', 'F')) and 'Stimmt' in await pg.inner_text('#scGo'), t)
        await pg.click('#scChs [data-c="1"]'); await pg.select_option('#scPr', 'E'); await pg.select_option('#scPt', 'm'); await pg.click('#scP1'); await pg.wait_for_timeout(200); check('Akkord berichtigt', 'Em' in await pg.inner_text('#scChs') and await pg.evaluate("Looper.chordInfo(0).segs[1].name") == 'Em', await pg.inner_text('#scChs')); await pg.screenshot(path='/tmp/v177_karte.png')
        await pg.click('#scGo'); await pg.wait_for_timeout(2500); check('Auswertung nimmt den berichtigten Akkord', await pg.evaluate("%s.res().segs[1].name" % J) == 'Em'); await pg.click('#scS1'); await pg.click('#scChs [data-c="1"]'); await pg.click('#scP0'); await pg.wait_for_timeout(300); check('wieder erkannter Akkord', await pg.evaluate("Looper.chordInfo(0).segs[1].name") == 'G' and await pg.evaluate("!%s.res()" % J))
        await pg.click('.sc-tp [data-t="2"]'); await pg.wait_for_timeout(2500); t = await pg.inner_text('.sc-s1'); check('Tempo verdoppelt', '192 BPM' in t, t); await pg.click('.sc-tp [data-t="0.5"]'); await pg.wait_for_timeout(2500); t = await pg.inner_text('.sc-s1'); check('Tempo zurück, Akkorde wieder da', '96 BPM' in t and 'Am' in t, t); check('keine Skriptfehler (Karte)', not pg.er, pg.er); await pg.context.close()
        # v176: fest Spur 2 gegen Spur 1, auch wenn die Musik nur auf Spur 2 liegt (früher vertauscht)
        pg = await page(); await tab(pg, 'solocheck'); await pg.wait_for_timeout(700); check('keine Spurwahl mehr, Text nennt Spur 2 und Spur 1', await pg.locator('#scTop [data-s=mus],#scTop [data-s=solo]').count() == 0 and 'nur Spur 2' in await pg.inner_text('#scTop') and 'Spur 1' in await pg.inner_text('#scTop'))
        r = await pg.evaluate("(()=>{const o=Looper.chordInfo;let c=o(0);Looper.chordInfo=i=>i===0?{tracks:[],track:-1}:Object.assign({},c,{track:1});document.dispatchEvent(new CustomEvent('tabchange',{detail:'solocheck'}));const x=[document.getElementById('scGo').disabled,document.getElementById('scHint').innerText];Looper.chordInfo=o;return x})()"); check('Akkorde nur auf Spur 2: nicht vertauschen, sondern sagen', r[0] and 'Spur 1' in r[1], r); await pg.context.close()
        # v175: Musik auf der Solo-Spur → Hinweis statt Prozentzahl
        pg = await page(); sr = await pg.evaluate("audioCtx.sampleRate"); t = np.arange(int(sr * 10)) / sr; y = ton(sr) * .5
        for k, ch in enumerate(((36, 55, 60, 64), (43, 55, 59, 62), (45, 57, 60, 64), (41, 57, 60, 65))): i = (t >= 2.5 * k) & (t < 2.5 * k + 2.5); y[i] += sum(.12 * np.sin(2 * np.pi * h * 440 * 2 ** ((m - 69) / 12) * t[i]) / h for m in ch for h in (1, 2, 3))
        await pg.evaluate("a=>Looper._setTrack(1,Float32Array.from(a))", [round(float(v), 4) for v in y]); await tab(pg, 'solocheck'); await pg.wait_for_timeout(700); await pg.click('#scGo'); await pg.wait_for_timeout(2500); check('Mix auf der Solo-Spur: Hinweis, keine Zahl, kein Verlauf', 'nicht nur die Gitarre' in await pg.inner_text('#scHint') and await pg.evaluate("!%s.res()&&!(JSON.parse(localStorage.getItem('3nps-solocheck')||'{}').d||[]).length" % J), await pg.inner_text('#scHint')); await pg.context.close()
        for w, h, dv in ((820, 1180, 'old'), (390, 844, 'min')):
            pg = await page(w, h, dv); await ausw(pg); r = await pg.evaluate("[document.documentElement.scrollWidth-innerWidth,[...document.querySelectorAll('#scRoot button,#scRoot select')].filter(e=>{const h=e.getBoundingClientRect().height;return h>0&&h<43}).length]"); check('%d %s: nichts zu breit, Knöpfe groß genug' % (w, dv), r[0] <= 1 and r[1] == 0 and not pg.er, (r, pg.er)); await pg.screenshot(path='/tmp/v174_%d.png' % w, full_page=True); await pg.context.close()
        await b.close()
    print('%d OK, %d Fehler' % (ok, bad)); sys.exit(bool(bad))
asyncio.run(main())
