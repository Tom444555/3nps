# v173: Lagen verbinden, Licks, Nach Gehör, Griffwechsel, Rhythmus, Dein Training heute (Wiederholung über Tage), Mithören
import asyncio, os, sys, json
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from nav import tab
ok = bad = 0
def check(n, c, x=''):
    global ok, bad
    if c: ok += 1; print('OK  ', n)
    else: bad += 1; print('FEHLT', n, str(x)[:500])
J = 'JamTraining._t'; OPEN = [40, 45, 50, 55, 59, 64]
MOD = J + ".model().sec.map(s=>({n:s.sc.name,ch:s.sc.chord,pcs:s.sc.pcs,len:s.len,f0:s.f0,f1:s.f1,way:s.way.map(q=>[q.p,q.f,q.s]),at:s.at,to:s.to&&[s.to.p,s.to.f,s.to.s],nx:s.nx,ct:s.sc.ct,g:s.g&&s.g.frets,hold:s.hold}))"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        async def page(w=1366, h=1024, seq='Am F C G', dev='new', init=''):
            ctx = await b.new_context(viewport={'width': w, 'height': h}, service_workers='block'); await ctx.add_init_script("localStorage.setItem('3nps-device','%s');%s" % (dev, init)); pg = await ctx.new_page(); pg.er = []; pg.on('pageerror', lambda e: pg.er.append(str(e)))
            await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(1000); await tab(pg, 'jam'); await pg.evaluate("s=>Jam.setSeq(s)", seq); await tab(pg, 'jamtraining'); await pg.wait_for_timeout(700); return pg
        pg = await page()
        async def cl(s): await pg.click(s); await pg.wait_for_timeout(110)
        async def m(): return await pg.evaluate(MOD)
        # Lagen
        await cl('#jtModS [data-m=lagen]')
        for seq in ('Am F C G', 'E7 A7 B7', 'Dm Bb', 'F#m D A E C#m'):
            await pg.evaluate("s=>Jam.setSeq(s)", seq); await pg.wait_for_timeout(700)
            for l in range(3):
                x = await m(); g = True
                for i, s in enumerate(x):
                    f = [q[1] for q in s['way']] + [s['to'][1]]; pos = all(OPEN[q[2]] + q[1] == q[0] for q in s['way'] + [s['to']]); lo, hi = min(s['f0'], s['f1']), max(s['f0'], s['f1']) + 4
                    g &= pos and abs(s['f0'] - s['f1']) in (0, 4) and s['f1'] == x[s['nx']]['f0'] and s['f1'] <= s['to'][1] <= s['f1'] + 4 and all(lo <= v <= hi for v in f) and lo >= 1 and hi <= 19 and s['to'][0] % 12 in x[s['nx']]['ct'] and len(s['way']) >= 3
                check('Lagen „%s“ Lage %d: Ziel in der nächsten Lage, Weg spielbar' % (seq, l), g, x); await cl('.jt-lage [data-l="1"]')
        check('mindestens zwei Lagen', len({s['f0'] for s in await m()}) >= 2); await pg.evaluate("Jam.setSeq('Am F C G')"); await pg.wait_for_timeout(700); check('Kopf nennt den Bund', 'Bund' in await pg.inner_text('#jtGoalT'))
        # Licks
        await cl('#jtModS [data-m=licks]')
        for k in range(6):
            await cl('#jtLk [data-lk="%d"]' % k)
            for v in ('fit', 'pent', 'blues', 'bold'):
                await cl('#jtVor [data-v=%s]' % v); x = await m(); check('Lick %d %s: Töne der Tonleiter, endet auf dem Zielton' % (k, v), all(len(s['way']) >= 3 and all(q[0] % 12 in s['pcs'] for q in s['way']) and s['way'][-1][0] != s['to'][0] and abs(s['way'][-1][0] - s['to'][0]) <= 4 for s in x), x)
        await cl('#jtVor [data-v=fit]')
        await pg.evaluate("window.__n=[];{const o=Quinten.playNote;Quinten.playNote=m=>{__n.push(m);return o(m)}};0"); await cl('#jtHear'); await pg.wait_for_timeout(3500); s0 = (await m())[0]; check('Lick anhören: Lick + Zielton', await pg.evaluate('__n') == [q[0] for q in s0['way']] + [s0['to'][0]], await pg.evaluate('__n'))
        # Rhythmus
        await cl('#jtModS [data-m=ziel]'); await cl('#jtStuS [data-st="2"]')
        for rh, at in (('lang', [7, 5, 4, 1]), ('pause', [7, 6, 3, 1])):
            await cl('#jtRhS [data-rh=%s]' % rh); x = await m(); check('Rhythmus %s: Einsätze' % rh, all(s['at'] == at and len(s['way']) == 4 for s in x), [s['at'] for s in x]); check('… Leiste sichtbar', await pg.locator('#jtRh i').count() == 4)
        await cl('#jtGo'); await pg.wait_for_timeout(2500)
        o = await pg.evaluate("""()=>new Promise(r=>{const o=[],t0=performance.now();(function f(){const c=Jam.chordInfo();if(c&&c.pos!=null){const lat=(audioCtx.outputLatency||0)*c.sr,p=((c.pos-lat)%c.L+c.L)%c.L,s=c.segs.find(x=>p>=x.a&&p<x.e);o.push([(s.e-p)/500,+document.getElementById('jtN').textContent])}performance.now()-t0<7000?requestAnimationFrame(f):r(o)})()})""")
        at = [7, 6, 3, 1]
        def soll(rem): i = [k for k, a in enumerate(at) if a >= rem]; return 4 - i[-1] if i else 4
        err = [q for q in o if q[1] != soll(q[0]) and min(abs(q[0] - a) for a in at + [8, 0]) > .35]; check('Rhythmus: Zahl = Töne, die noch kommen (%d Bilder)' % len(o), len(o) > 50 and len(err) <= len(o) * .02, err[:6]); await cl('#jtRhS [data-rh=even]')
        # Gehör
        await cl('#jtModS [data-m=ohr]'); await cl('#jtStuS [data-st="1"]'); await pg.evaluate('__n.length=0;0'); await pg.wait_for_timeout(7500); n = await pg.evaluate('__n'); t = [s['to'][0] for s in await m()]
        check('Gehör: spielt je Akkord genau den Zielton', 2 <= len(n) <= 4 and all(a in t for a in n) and all((t.index(n[i]) + 1) % 4 == t.index(n[i + 1]) for i in range(len(n) - 1)), (n, t))
        check('Gehör: Ziel wird nicht verraten', await pg.inner_text('#jtGoalT') == '?' and await pg.locator('#jtGoal').count() == 0)
        rv = False
        for _ in range(100): rv = rv or await pg.evaluate("!!document.querySelector('#jtRev .goal')"); await pg.wait_for_timeout(50)
        check('Gehör: Auflösung nach dem Wechsel', rv); await cl('#jtStuS [data-st="3"]'); check('Gehör 3: leeres Griffbrett', await pg.locator('#jtBoard .jt-n:not(.goal)').count() == 0 and await pg.locator('#jtBoard svg').count() == 1)
        # Griffe
        await cl('#jtModS [data-m=griffe]'); await cl('#jtStuS [data-st="2"]')
        for seq in ('Am F C G', 'E5 G5 A5', 'Am7 D7 Gmaj7 Cmaj7', 'Bdim Esus4 C#m7b5'):
            await pg.evaluate("s=>Jam.setSeq(s)", seq); await pg.wait_for_timeout(800); x = await m()
            check('Griffe „%s“: Töne stimmen, Liegenbleiber stimmen' % seq, all(s['g'] and all(f is None or (OPEN[i] + f) % 12 in s['ct'] for i, f in enumerate(s['g'])) and s['hold'] == [i for i in range(6) if s['g'][i] is not None and s['g'][i] == x[s['nx']]['g'][i]] for s in x), x)
        await pg.evaluate("Jam.setSeq('Am F C G')"); await pg.wait_for_timeout(1200); check('zwei Griffbilder, zählt Schläge', await pg.locator('.jt-gr svg').count() == 2 and 'Schl' in await pg.inner_text('#jtNl') and int(await pg.inner_text('#jtN')) <= 4)
        await cl('#jtStuS [data-st="3"]'); check('Griffe 3: nur der nächste', await pg.locator('.jt-gr svg').count() == 1); await cl('#jtGo'); check('keine Skriptfehler (Übungen)', not pg.er, pg.er); await pg.context.close()
        # Tagesplan über 12 Tage (Uhr verstellt): Schweres kommt früher wieder als Gekonntes
        pg = await page()
        r = await pg.evaluate("""()=>{const T=JamTraining._t,D=T.data(),R=Date.now,hard='ziel|bold|1',seen={},plans=[];
          for(let d=0;d<21;d++){Date.now=()=>R()+d*864e5;const RD=Date;const dn=T.dayNo()+0;const day=Math.round(R()/864e5)+d;const l=T.dayPlan(day);plans.push(l.slice());
            l.forEach(i=>{(seen[i]=seen[i]||[]).push(d);const h=D.h[i]||{lv:0,due:0},G=[1,1,2,3,5,8,13,21,30];if(i===hard){h.lv=Math.max(0,h.lv-1);h.due=day+1}else{h.lv=Math.min(8,h.lv+1);h.due=day+G[h.lv]}D.h[i]=h})}
          Date.now=R;D.h={};return {plans,seen}}""")
        pl = r['plans']; check('jeden Tag 5 verschiedene Übungen', all(len(l) == 5 and len(set(l)) == 5 for l in pl), pl); check('nie zweimal dieselbe Art hintereinander (Tag 2–21)', sum(l[i].split('|')[0] == l[i + 1].split('|')[0] for l in pl for i in range(4)) <= 3, pl)
        check('alle 14 Übungen kommen dran', len(r['seen']) == 14, len(r['seen'])); hv = len(r['seen']['ziel|bold|1']); mx = max(len(v) for k, v in r['seen'].items() if k != 'ziel|bold|1'); check('Schweres deutlich öfter als Gekonntes (%d gegen höchstens %d)' % (hv, mx), hv > mx, r['seen'])
        # Durchlauf
        bpm0 = await pg.evaluate("Math.round(document.getElementById('bpm').value)"); s0 = await pg.evaluate("JSON.stringify(JamTraining._t.state())")
        await tab(pg, 'lernen'); await pg.wait_for_timeout(300); await pg.click('#lnJam'); await pg.wait_for_timeout(500); check('Start aus „Heute üben“', 'Dein Training heute · 1/5' in (await pg.inner_text('#jtDay')).replace('DEIN TRAINING HEUTE', 'Dein Training heute'), await pg.inner_text('#jtDay'))
        await pg.click('#jtGo'); await pg.wait_for_timeout(4500); t1 = await pg.inner_text('#jtDayT'); check('Zeit läuft mit der Musik', t1.startswith('1:5'), t1); await pg.click('#jtGo'); await pg.wait_for_timeout(300); t1 = await pg.inner_text('#jtDayT'); await pg.wait_for_timeout(1800); check('… und steht ohne Musik', await pg.inner_text('#jtDayT') == t1); await pg.click('#jtGo')
        first = await pg.evaluate(J + ".day().l[0]"); await pg.click('#jtSlow'); await pg.wait_for_timeout(200); check('„Zu schwer“ kommt heute nochmal, leichter', (await pg.evaluate(J + ".day().l"))[-1] == first and (await pg.evaluate(J + ".data().c"))[first]['p'] == 70)
        for _ in range(5): await pg.click('#jtOk'); await pg.wait_for_timeout(200)
        D = await pg.evaluate(J + ".data()"); check('fertig: 5 Übungen gespeichert, Serie zählt, Tempo und Auswahl zurück', await pg.evaluate(J + ".day()") is None and len(D['h']) == 5 and await pg.evaluate("Lernen.serie()") == 1 and await pg.evaluate("Math.round(document.getElementById('bpm').value)") == bpm0 and await pg.evaluate("JSON.stringify(JamTraining._t.state())") == s0, (await pg.evaluate(J + ".day()"), len(D['h']), await pg.evaluate("JSON.stringify(JamTraining._t.state())"), s0)); print('   ', await pg.inner_text('#jtMsg'))
        check('keine Übezeit geschrieben', await pg.evaluate("localStorage.getItem('3nps-uebezeit')") is None); check('keine Skriptfehler (Tagesplan)', not pg.er, pg.er); await pg.context.close()
        # Mithören: künstliche Gitarre spielt beim Wechsel den Zielton (oder daneben)
        pg = await page(); await pg.evaluate("""()=>{ensureAudio();const o=audioCtx.createOscillator(),g=audioCtx.createGain(),a=audioCtx.createAnalyser();o.type='sawtooth';g.gain.value=.2;a.fftSize=4096;a.smoothingTimeConstant=0;o.connect(g);g.connect(a);const z=audioCtx.createGain();z.gain.value=0;a.connect(z);z.connect(audioCtx.destination);o.start();window.__off=0;window.__op=0;
          Looper.openInput=async()=>{__op++;return true};Looper.releaseInput=()=>{__op--};Looper.inputAnalyser=()=>a;localStorage.setItem('3nps-latency','0');let ls=null;setInterval(()=>{const m=JamTraining._t.model(),s=JamTraining._t.shown();if(!m||s.s==null)return;const lat=(audioCtx.outputLatency||0);if(ls!==s.s){const pr=ls==null?null:m.sec[ls];ls=s.s;if(pr&&pr.to)o.frequency.value=440*Math.pow(2,(pr.to.p+__off-69)/12)}},8);return 0}""")
        await pg.click('#jtMic'); await pg.wait_for_timeout(200); await pg.click('#jtGo'); await pg.wait_for_timeout(1500)
        for _ in range(60):
            if await pg.evaluate(J + ".hear.n") >= 4: break
            await pg.wait_for_timeout(400)
        h = await pg.evaluate("[%s.hear.ok,%s.hear.n,%s.hear.last]" % (J, J, J)); check('Mithören: Zielton gespielt → getroffen', h[1] >= 4 and h[0] >= h[1] - 1 and abs(h[2]['dt'] or 9) < .2, h); print('   ', await pg.inner_text('#jtHit'))
        await pg.evaluate("__off=1;0"); await pg.wait_for_timeout(3500); a = await pg.evaluate(J + ".hear.ok"); n0 = await pg.evaluate(J + ".hear.n"); await pg.wait_for_timeout(10500); h2 = await pg.evaluate("[%s.hear.ok,%s.hear.n]" % (J, J)); check('Mithören: einen Halbton daneben → nicht getroffen', h2[1] > n0 and h2[0] == a, (a, n0, h2))
        w = await pg.evaluate(J + ".data().w"); check('Treffer je Wechsel gespeichert', len(w) >= 3 and all('>' in k for k in w), w)
        for dt, soll in ((-0.18, 'früh'), (0.0, 'genau'), (0.25, 'spät')):
            t = await pg.evaluate("dt=>{const T=JamTraining._t,A=T.hear;const s=audioCtx.currentTime;A.h=[];const il=Math.max(0,Math.min(.2,0-(audioCtx.outputLatency||0)))+.021;for(let k=0;k<6;k++)A.h.push([s+dt+il+.001+k*.05,64]);T.judge({t:s,pc:4,nm:'E',ch:'x>y'});return document.getElementById('jtHit').textContent}", dt); check('Zeitangabe „%s“' % soll, soll in t, t)
        await tab(pg, 'solo'); await pg.wait_for_timeout(200); check('Verlassen schließt den Eingang', await pg.evaluate('__op') == 0); check('keine Skriptfehler (Mithören)', not pg.er, pg.er); await pg.context.close()
        for w, h in ((1366, 1024), (820, 1180), (390, 844)):
            pg = await page(w, h)
            for md_ in ('ziel', 'lagen', 'licks', 'ohr', 'griffe'):
                await pg.click('#jtModS [data-m=%s]' % md_); await pg.click('#jtStuS [data-st="2"]'); await pg.click('#jtGo'); await pg.wait_for_timeout(3300)
                r = await pg.evaluate("[document.documentElement.scrollWidth-innerWidth,Math.round(document.getElementById('jtBoard').getBoundingClientRect().bottom-innerHeight),Math.round(document.getElementById('jtGo').getBoundingClientRect().bottom-innerHeight),Math.round(document.querySelector('.control-bar').getBoundingClientRect().bottom-document.getElementById('jtBig').getBoundingClientRect().top),[...document.querySelectorAll('#jtRoot button')].filter(e=>{const h=e.getBoundingClientRect().height;return h>0&&h<43}).length]")
                check('%d %s: alles im Bild, Knöpfe groß genug' % (w, md_), r[0] <= 1 and r[1] <= 0 and r[2] <= 0 and r[3] <= 2 and r[4] == 0, r)
                await pg.screenshot(path='/tmp/v173_%d_%s.png' % (w, md_)); await pg.click('#jtGo')
            await pg.context.close()
        await b.close()
    print('%d OK, %d Fehler' % (ok, bad)); sys.exit(bool(bad))
asyncio.run(main())
