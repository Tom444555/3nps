# v169: Mikrofon schließt nach Aufnahmen selbst (außer der Nutzer hat es geöffnet), „Zeichnen: Fein · Schnell“, Pegel per transform, Tippflächen, Telefon
import asyncio, os, re, sys
from playwright.async_api import async_playwright
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H); from nav import tab
def helfer(f):
    s = open(os.path.join(H, f), encoding='utf8').read().split('async def main')[0]; g = {'__file__': os.path.join(H, f), '__name__': 'x'}; exec(compile(s, f, 'exec'), g); return g
ok = bad = 0
def check(n, c, x=''):
    global ok, bad
    if c: ok += 1; print('OK  ', n)
    else: bad += 1; print('FEHLT', n, x)
TR = "window.__mt=[];{const g=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);navigator.mediaDevices.getUserMedia=async c=>{const s=await g(c);__mt.push(...s.getTracks());return s}};0"
LIVE = "__mt.filter(t=>t.readyState==='live').length"
SUM = '#ldTexts .ld-tx[data-id=pv] '
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
        g = helfer('v167songwriting.py'); pg, errs = await g['newpage'](b); await pg.evaluate(TR)
        check('ab v169', int(re.search(r'v(\d+)', await pg.inner_text('.brand')).group(1)) >= 169)
        await g['lied'](pg); await pg.select_option('#ldSong', 'sN'); await pg.wait_for_timeout(300)
        await pg.evaluate("window.confirm=()=>true;0")
        async def summen():
            if await pg.is_visible(SUM + '[data-h=del]'): await pg.click(SUM + '[data-h=del]'); await pg.wait_for_timeout(500)
            await pg.click(SUM + '[data-h=rec]'); await pg.wait_for_timeout(1800); n = await pg.evaluate(LIVE); await pg.click(SUM + '[data-h=stop]'); await pg.wait_for_timeout(800); return n, await pg.evaluate(LIVE)
        r = await summen(); check('„Idee summen“: Mikrofon an, nach Stopp aus', r == (1, 0), r)
        r = await summen(); check('zweites Mal genauso', r == (1, 0), r)
        await pg.click('#ldMeasLo'); await pg.wait_for_timeout(1200); a = await pg.evaluate(LIVE); await pg.wait_for_timeout(3200)
        check('Stimmlage messen: danach aus', a == 1 and await pg.evaluate(LIVE) == 0, a)
        await tab(pg, 'solo'); await pg.wait_for_timeout(400)
        if await pg.is_visible('#sfListen'):
            await pg.click('#sfListen'); await pg.wait_for_timeout(1500); a = await pg.evaluate(LIVE); await pg.click('#sfListen'); await pg.wait_for_timeout(500)
            check('Improvisation „Mithören“: danach aus', a == 1 and await pg.evaluate(LIVE) == 0, a)
            await pg.click('#sfListen'); await pg.wait_for_timeout(1500); await tab(pg, 'lied'); await pg.wait_for_timeout(400); r = await summen()
            check('zwei Nutzer: bleibt offen, solange „Mithören“ an ist', r == (1, 1), r)
            await tab(pg, 'solo'); await pg.click('#sfListen'); await pg.wait_for_timeout(500); check('… und schließt mit dem letzten', await pg.evaluate(LIVE) == 0)
        await tab(pg, 'looper'); await pg.click('#loopMonitor'); await pg.wait_for_timeout(1500); await tab(pg, 'lied'); await pg.wait_for_timeout(400); r = await summen()
        check('selbst geöffneter Eingang bleibt offen', r == (1, 1), r)
        await tab(pg, 'looper'); await pg.click('#loopMonitor'); await pg.wait_for_timeout(500); check('„Eingang“ schließt von Hand', await pg.evaluate(LIVE) == 0)
        check('keine Skriptfehler', not errs, errs); await pg.context.close()
        g = helfer('v163mitsingen.py'); pg, errs = await g['newpage'](b); await pg.evaluate(TR)
        await g['load'](pg, '/home/claude/3nps/test/loops/guitar_only_95_4T.wav'); await tab(pg, 'singlernen'); await pg.wait_for_timeout(1200)
        await pg.click('#mslRec'); await pg.wait_for_timeout(1800); a = await pg.evaluate(LIVE); await pg.click('#mslRec'); await pg.wait_for_timeout(800)
        check('Mitsingen lernen „Aufnehmen“: danach aus', a == 1 and await pg.evaluate(LIVE) == 0, a)
        await pg.click('#mslRec'); await pg.wait_for_timeout(1200); await tab(pg, 'songbook'); await pg.wait_for_timeout(700)
        check('Seite verlassen während der Aufnahme: aus', await pg.evaluate(LIVE) == 0)
        check('keine Skriptfehler (Mitsingen)', not errs, errs); await pg.context.close()
        # Zeichnen + Pegel
        ctx = await b.new_context(viewport={'width': 1366, 'height': 1024}, device_scale_factor=2); pg = await ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.add_init_script("localStorage.getItem('3nps-device')||localStorage.setItem('3nps-device','new')"); await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(900)
        await g['load'](pg, '/home/claude/3nps/test/loops/guitar_only_95_4T.wav')
        q = "(()=>{const c=document.getElementById('ring0');return Math.round(c.width/c.clientWidth*10)/10})()"
        check('Vorgabe „Fein“: volle Auflösung', await pg.evaluate(q) == 2)
        await pg.click('#perfBtn'); await pg.click('#zsSeg [data-z=schnell]'); await pg.wait_for_timeout(400)
        check('„Schnell“ wirkt sofort (auch im Stillstand)', await pg.evaluate(q) == 1.5, await pg.evaluate(q)); await pg.reload(); await pg.wait_for_timeout(1500); await tab(pg, 'looper'); await pg.wait_for_timeout(500)
        check('Wahl bleibt gespeichert', await pg.evaluate(q) == 1.5 and await pg.evaluate("document.querySelector('#zsSeg [data-z=schnell]').getAttribute('aria-pressed')") == 'true')
        m = await pg.evaluate("""(()=>{const c=document.querySelector('#tmeter0 .tm-ch.l'),h=c.clientHeight,t=c.getBoundingClientRect().bottom;return [0,50,100].map(v=>{c.style.cssText='--lv:'+v+'%;--pk:'+v+'%;';return [Math.round((t-c.querySelector('.tm-cov').getBoundingClientRect().bottom)/h*100),Math.round((t-c.querySelector('.tm-pk').getBoundingClientRect().bottom)/h*100)]})})()""")
        check('Pegel: Blende und Spitze genau bei 0/50/100 %', all(abs(x[0] - v) <= 1 and abs(x[1] - v) <= 3 for x, v in zip(m, (0, 50, 100))), m)
        check('keine Skriptfehler (Looper)', not errs, errs); await ctx.close()
        for w, h in ((1366, 1024), (820, 1180), (390, 844)):
            ctx = await b.new_context(viewport={'width': w, 'height': h}); pg = await ctx.new_page(); await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(900); f = []
            for t in ['looper', 'griffbrett', 'quinten', 'solo', 'caged', 'jam', 'lied', 'singen', 'lernen', 'hoer', 'spick', 'ueben']:
                await pg.evaluate("t=>AppNav.show(t)", t); await pg.wait_for_timeout(350)
                f += await pg.evaluate("t=>{const o=[];if(document.documentElement.scrollWidth>innerWidth+1)o.push(t+' zu breit');document.querySelectorAll('#panel-'+t+' :is(button,select)').forEach(e=>{const r=e.getBoundingClientRect();if(r.width&&r.height<43)o.push(t+':'+(e.id||e.textContent.trim().slice(0,12))+' '+Math.round(r.height))});return o}", t)
            check('%d px: Knöpfe ≥ 44 px hoch, nichts zu breit' % w, not f, f[:8])
            if w == 390:
                await tab(pg, 'looper'); await pg.wait_for_timeout(300); s = await pg.evaluate("[document.getElementById('ring0').clientWidth,document.getElementById('vol0').clientWidth]")
                check('Telefon: Kreis ≥ 70 px, Pegelregler ≥ 80 px', s[0] >= 70 and s[1] >= 80, s)
            await ctx.close()
        leer = 0
        for i in range(12):
            ctx = await b.new_context(viewport={'width': 390 if i % 2 else 1366, 'height': 844 if i % 2 else 1024}, device_scale_factor=2); pg = await ctx.new_page(); await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(1200)
            await pg.evaluate("AppNav.show('looper')"); await pg.wait_for_timeout(700)
            leer += await pg.evaluate("[0,1,2].filter(i=>{const c=document.getElementById('ring'+i);return !c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(x=>x)}).length"); await ctx.close()
        check('12 Starts: Taktkreise nie leer', leer == 0, leer)
        await b.close()
    print('%d OK, %d Fehler' % (ok, bad)); sys.exit(bool(bad))
asyncio.run(main())
