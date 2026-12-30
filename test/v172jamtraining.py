# v172: Jam-Training – Vorgaben, Weg zum Zielton, Countdown gegen die Audio-Uhr, Wechsel-Schleife, Tempo, Looper, kein Übezeit-Eintrag
import asyncio, os, sys, json
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from nav import tab
ok = bad = 0
def check(n, c, x=''):
    global ok, bad
    if c: ok += 1; print('OK  ', n)
    else: bad += 1; print('FEHLT', n, str(x)[:400])
J = 'JamTraining._t'
MOD = J + ".model().sec.map(s=>({n:s.sc.name,o:s.sc.pcs,len:s.len,K:s.K,way:s.way.map(q=>q.p),to:s.to&&s.to.p,nx:s.nx,pl:s.pl.map(q=>q.p),fr:s.pl.map(q=>q.f)}))"
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 1366, 'height': 1024}, service_workers='block'); pg = await ctx.new_page(); er = []; pg.on('pageerror', lambda e: er.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(1200)
        check('erst beim Öffnen geladen', await pg.evaluate("!window.JamTraining")); log0 = await pg.evaluate("localStorage.getItem('3nps-uebezeit')")
        await tab(pg, 'jam'); await pg.evaluate("Jam.load({pc:9,major:false},0);Jam.setSeq('Am F C G')"); bpm0 = await pg.evaluate("Math.round(document.getElementById('bpm').value)")
        await tab(pg, 'jamtraining'); await pg.wait_for_timeout(900)
        async def m(): return await pg.evaluate(MOD)
        async def cl(s): await pg.click(s); await pg.wait_for_timeout(120)
        x = await m(); check('Passt genau: je Akkord die Kirchentonleiter', [a['n'] for a in x] == ['A Äolisch', 'F Lydisch', 'C Ionisch', 'G Mixolydisch'], [a['n'] for a in x])
        check('Zielton = Terz des nächsten Akkords', [a['to'] % 12 for a in x] == [9, 4, 11, 0], [a['to'] % 12 for a in x])
        check('Lage: 5 Bünde ab 5, lückenlos', all(min(a['fr']) == 5 and max(a['fr']) <= 9 for a in x))
        def weg(a, K): 
            w = a['way']; step = all(w[i] != w[i + 1] for i in range(len(w) - 1)); full = sorted(set(a['pl'] + [a['to']])); ix = [full.index(q) for q in w + [a['to']]]
            return len(w) == K and all(q in a['pl'] for q in w) and step and all(abs(ix[i] - ix[i + 1]) <= 2 for i in range(len(ix) - 1)) and abs(ix[-1] - ix[-2]) == 1
        for v, n in (('fit', 'Passt genau'), ('pent', 'Pentatonik'), ('blues', 'Blues'), ('arp', 'Zieltöne'), ('bold', 'Mutig')):
            await cl('#jtVor [data-v=%s]' % v)
            for k in (4, 8, 99):
                await cl('#jtK [data-k="%d"]' % k); x = await m(); check('%s, Weg %s: Schritt für Schritt bis neben den Zielton' % (n, k if k < 99 else 'ganz'), all(weg(a, min(k, 7)) or v == 'arp' and 1 <= len(a['way']) <= 7 for a in x), x)
        x = await m(); print('   Mutig:', [a['n'] for a in x]); check('Mutig: genau ein Ton außerhalb der Tonart', all(len([q for q in a['o'] if q not in (0, 2, 4, 5, 7, 9, 11)]) == 1 or 'Passt' in '' for a in x), x)
        await cl('#jtFol [data-f="0"]'); x = await m(); check('„Bleibt gleich“: eine Tonleiter über alle Akkorde', len({a['n'] for a in x}) == 1, [a['n'] for a in x])
        await cl('#jtVor [data-v=pent]'); x = await m(); check('… Pentatonik der Tonart', {a['n'] for a in x} == {'A Moll-Pentatonik'}, [a['n'] for a in x])
        await cl('#jtFol [data-f="1"]'); await cl('#jtVor [data-v=fit]'); await cl('#jtK [data-k="4"]'); await cl('#jtZ [data-z=r]'); x = await m(); check('Zielton Grundton', [a['to'] % 12 for a in x] == [5, 0, 7, 9]); await cl('#jtZ [data-z=t]')
        await cl('.jt-lage [data-l="1"]'); check('Lage + verschiebt um einen Bund', '6–10' in await pg.inner_text('#jtLage')); await cl('.jt-lage [data-l="-1"]')
        # Countdown gegen die Audio-Uhr: Anzeige und unabhängig gerechneter Rest (Jam.chordInfo) im selben Bild
        await cl('#jtGo'); await pg.wait_for_timeout(1500)
        for _ in range(80):
            if await pg.evaluate("!!Jam.chordInfo()"): break
            await pg.wait_for_timeout(100)
        PROBE = """(nv)=>new Promise(r=>{const o=[];const t0=performance.now();(function f(){const c=Jam.chordInfo();if(c&&c.pos!=null){const lat=(audioCtx.outputLatency||0)*c.sr,p=((c.pos-lat)%c.L+c.L)%c.L,s=c.segs.find(x=>p>=x.a&&p<x.e),rem=(s.e-p)/1000*nv;o.push([rem,+document.getElementById('jtN').textContent,document.getElementById('jtNow').textContent,s.name,(document.querySelector('#jtBoard .way.on .big')||{}).textContent||'',(document.getElementById('jtGoalN')||{}).textContent||''])}performance.now()-t0<9000?requestAnimationFrame(f):r(o)})()})"""
        for nv, nn in ((2, 'Achtel'), (1, 'Viertel'), (3, 'Triolen')):
            await cl('#jtNv [data-nv="%d"]' % nv); await pg.wait_for_timeout(300); o = await pg.evaluate(PROBE, nv)
            import math
            err = [q for q in o if not (abs(q[1] - q[0]) < 1.35 and (q[1] == math.ceil(q[0] - .02) or abs(q[0] - round(q[0])) < .45 or q[0] > 4 * nv - .5))]
            check('%s: Zahl stimmt mit der Audio-Uhr (%d Bilder)' % (nn, len(o)), len(o) > 50 and len(err) <= len(o) * .02, err[:5])
            check('%s: alle Zahlen kommen vor, auf dem Weg leuchtet dieselbe' % nn, set(range(1, 4 * nv + 1)) <= {q[1] for q in o} and all(q[4] == str(q[1]) for q in o if q[1] <= min(4, 4 * nv - 1) and q[4]) and any(q[4] for q in o), sorted({q[1] for q in o}))
        await cl('#jtNv [data-nv="2"]')
        # nur ein Wechsel
        await cl('#jtSeq [data-i="1"]'); await pg.wait_for_timeout(3500); names = set()
        for _ in range(110): names.add((await pg.evaluate("(Jam.nowChord()||{}).name"))); await pg.wait_for_timeout(100)
        check('ein Wechsel in Schleife: nur F und C', names == {'F', 'C'}, names); x = await m(); check('Ziel des zweiten ist wieder der erste', x[2]['nx'] == 1 and x[2]['to'] % 12 == 9, x[2])
        await cl('#jtSeq [data-i="1"]'); check('nochmal antippen: ganze Folge', await pg.evaluate(J + '.only()') is None)
        # Tempo und Stufen
        await cl('#jtTempo [data-p="70"]'); check('70 %% Tempo', await pg.evaluate("Math.round(document.getElementById('bpm').value)") == max(40, round(bpm0 * .7)))
        await cl('#jtOk'); check('„Geschafft“ → 85 %', await pg.evaluate(J + '.pct()') == 85); await cl('#jtOk'); await cl('#jtOk')
        d = json.loads(await pg.evaluate("localStorage.getItem('3nps-jamtraining')")); check('bei 100 % geschafft: gespeichert, nächste Stufe', d['d']['fit']['2'][0] == 100 and d['s']['st'] == 3, d)
        check('Stufe 3: kein Weg, aber Ziel mit Zahl', await pg.locator('#jtBoard .way').count() == 0 and await pg.locator('#jtGoal').count() == 1)
        await cl('#jtStuS [data-st="4"]'); check('Stufe 4: Griffbrett weg, Countdown da', await pg.locator('#jtBoard svg').count() == 0 and (await pg.inner_text('#jtN')).isdigit())
        await cl('#jtStuS [data-st="1"]'); check('Stufe 1: alle Töne farbig, kein Ziel', await pg.locator('#jtGoal').count() == 0 and await pg.locator('#jtBoard .jt-n').count() == len(x[0]['pl'])); await cl('#jtStuS [data-st="2"]')
        await cl('#jtTempo [data-p="85"]'); await tab(pg, 'solo'); await pg.wait_for_timeout(600)
        check('Verlassen: altes Tempo zurück, Musik läuft weiter', await pg.evaluate("Math.round(document.getElementById('bpm').value)") == bpm0 and await pg.evaluate("Jam.active()"))
        n = await pg.locator('.sf-train').count(); await pg.locator('.sf-train[data-t="Mutig"], .sf-train[data-t="Pentatonik"]').first.click(); await pg.wait_for_timeout(400)
        check('Improvisation „Das trainieren“ übernimmt die Vorgabe', n >= 4 and await pg.evaluate("AppNav.current()") == 'jamtraining' and await pg.evaluate(J + '.state().v') in ('bold', 'pent'), n)
        await pg.evaluate("JamTraining.pedal('go')"); await pg.wait_for_timeout(300); check('Fußpedal stoppt', not await pg.evaluate("Jam.active()"))
        check('keine Übezeit geschrieben', await pg.evaluate("localStorage.getItem('3nps-uebezeit')") == log0)
        await tab(pg, 'jam'); await pg.evaluate("Jam.setSeq('A7')"); await tab(pg, 'jamtraining'); await pg.wait_for_timeout(300); x = await m(); check('nur ein Akkord geht auch', len(x) >= 1 and x[0]['to'] is not None, x)
        await tab(pg, 'jam'); await pg.evaluate("Jam.setSeq('E5 G5 Bdim Asus4 C#m7b5')"); await tab(pg, 'jamtraining'); await pg.wait_for_timeout(300)
        for v in ('fit', 'pent', 'blues', 'arp', 'bold'): await cl('#jtVor [data-v=%s]' % v); x = await m(); check('Sonderakkorde %s' % v, len(x) == 5 and all(a['to'] and a['way'] for a in x), x)
        await tab(pg, 'jam'); await pg.evaluate("Jam.setSeq('')"); await tab(pg, 'jamtraining'); await pg.wait_for_timeout(300); check('ohne Akkorde: Hinweis statt Fehler', 'Noch keine Akkordfolge' in await pg.inner_text('#jtBoard') and await pg.is_disabled('#jtGo'))
        # Looper
        await tab(pg, 'looper'); await pg.select_option('#loopCountIn', '0'); await pg.set_input_files('#file0', '/home/claude/3nps/test/chords/c_pop_strum.wav'); await pg.wait_for_timeout(5000)
        if await pg.is_visible('#impDlg'): await pg.click('#impOk')
        await pg.wait_for_timeout(2500); await tab(pg, 'jamtraining'); await pg.wait_for_timeout(700); await cl('#jtVor [data-v=fit]'); x = await m()
        check('Looper-Loop: Akkorde übernommen', await pg.evaluate(J + '.state().q') == 'loop' and len(x) >= 2 and all(a['to'] and a['len'] >= 1 for a in x), x); print('   Loop:', [(a['n'], a['len']) for a in x])
        if not await pg.evaluate("Looper.running()"): await cl('#jtGo')
        await pg.wait_for_timeout(1500); s = set()
        for _ in range(60): s.add(await pg.inner_text('#jtN')); await pg.wait_for_timeout(60)
        check('Looper: Countdown läuft', len(s) >= 5, s); await cl('#jtTempo [data-p="75"]'); await pg.wait_for_timeout(3000); check('Looper: Übe-Tempo 75 %', await pg.evaluate("Looper.practice()") == .75)
        await cl('#jtGo'); await pg.wait_for_timeout(500); check('Looper: Stopp', not await pg.evaluate("Looper.running()")); check('keine Skriptfehler', not er, er); await ctx.close()
        for w, h in ((1366, 1024), (820, 1180), (390, 844)):
            for dev in ('new', 'old', 'min'):
                ctx = await b.new_context(viewport={'width': w, 'height': h}, service_workers='block'); await ctx.add_init_script("localStorage.setItem('3nps-device','%s');localStorage.setItem('3nps-lang','%s')" % (dev, 'de')); pg = await ctx.new_page(); er = []; pg.on('pageerror', lambda e: er.append(str(e)))
                await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(1000); await tab(pg, 'jam'); await pg.evaluate("Jam.setSeq('Am F C G')"); await tab(pg, 'jamtraining'); await pg.wait_for_timeout(900); await pg.click('#jtGo'); await pg.wait_for_timeout(4500)
                r = await pg.evaluate("[document.documentElement.scrollWidth-innerWidth,document.getElementById('jtBoard').getBoundingClientRect().bottom-innerHeight,document.getElementById('jtGo').getBoundingClientRect().bottom-innerHeight,document.querySelector('.control-bar').getBoundingClientRect().bottom-document.getElementById('jtBig').getBoundingClientRect().top,[...document.querySelectorAll('#jtRoot button')].filter(e=>{const h=e.getBoundingClientRect().height;return h>0&&h<43}).length]")
                check('%d %s: Countdown, Griffbrett und Start zusammen im Bild, Knöpfe ≥ 44' % (w, dev), r[0] <= 1 and r[1] <= 0 and r[2] <= 0 and r[3] <= 2 and r[4] == 0 and not er, (r, er))
                if dev == 'new': await pg.screenshot(path='/tmp/v172_%d.png' % w)
                await ctx.close()
        await b.close()
    print('%d OK, %d Fehler' % (ok, bad)); sys.exit(bool(bad))
asyncio.run(main())
