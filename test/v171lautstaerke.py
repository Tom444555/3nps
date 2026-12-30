# v171: Tonmodus des iPads (audioSession) nach dem Schließen zurück, „Musik lauter“ nur bei offenem Eingang, keine Übersteuerung
import asyncio, os, sys
from playwright.async_api import async_playwright
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); from nav import tab
ok = bad = 0
def check(n, c, x=''):
    global ok, bad
    if c: ok += 1; print('OK  ', n, x)
    else: bad += 1; print('FEHLT', n, x)
SESS = "window.__s=[];(()=>{let t='auto';Object.defineProperty(navigator,'audioSession',{configurable:true,value:{get type(){return t},set type(v){t=v;__s.push(v)}}})})()"
MESS = """async()=>{const a=audioCtx.createAnalyser();a.fftSize=8192;masterOut.connect(a);const b=new Float32Array(8192);let s=0,n=0,p=0;for(let i=0;i<20;i++){await new Promise(r=>setTimeout(r,170));a.getFloatTimeDomainData(b);for(const x of b){s+=x*x;n++;if(Math.abs(x)>p)p=Math.abs(x)}}masterOut.disconnect(a);return [10*Math.log10(s/n+1e-12),20*Math.log10(p+1e-9)]}"""
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
        ctx = await b.new_context(viewport={'width': 1366, 'height': 1024}, service_workers='block'); await ctx.add_init_script(SESS); pg = await ctx.new_page(); er = []; pg.on('pageerror', lambda e: er.append(str(e)))
        await pg.goto('http://localhost:8765/index.html'); await pg.wait_for_timeout(1200); await tab(pg, 'looper'); await pg.select_option('#loopCountIn', '0')
        await pg.set_input_files('#file0', '/home/claude/3nps/test/loops/ballad_72_1T.wav'); await pg.wait_for_timeout(4000)
        if await pg.is_visible('#impDlg'): await pg.click('#impOk')
        await pg.wait_for_timeout(1500)
        if not await pg.evaluate("Looper.busy()"): await pg.click('#loopAll2')
        await pg.wait_for_timeout(1000); m0 = await pg.evaluate(MESS); check('Musik läuft', m0[0] > -60, m0)
        async def mic(): await pg.click('#loopMonitor'); await pg.wait_for_timeout(1500)
        await mic(); check('offen: play-and-record', await pg.evaluate("navigator.audioSession.type") == 'play-and-record')
        m1 = await pg.evaluate(MESS); check('App selbst stellt nichts leiser (Vorgabe aus)', abs(m1[0] - m0[0]) < 1.5, m1)
        r = {}
        for db in (4, 8):
            await pg.click('#inBoost'); await pg.wait_for_timeout(500); check('Knopf zeigt +%d dB' % db, '+%d dB' % db in await pg.inner_text('#inBoost')); r[db] = await pg.evaluate(MESS); print('   +%d dB: lauter um %.1f dB, Spitze %.1f dBFS' % (db, r[db][0] - m1[0], r[db][1]))
        check('jede Stufe lauter', m1[0] < r[4][0] < r[8][0]); check('keine Übersteuerung (Spitze ≤ 0 dBFS)', max(x[1] for x in r.values()) <= 0.0, r)
        await mic(); check('geschlossen: Tonmodus zurück', await pg.evaluate("navigator.audioSession.type") == 'auto', await pg.evaluate('__s'))
        m2 = await pg.evaluate(MESS); check('geschlossen: Pegel wie vorher', abs(m2[0] - m0[0]) < 1.5, m2)
        await pg.reload(); await pg.wait_for_timeout(1200); await tab(pg, 'looper'); check('Wahl bleibt gespeichert', '+8 dB' in await pg.inner_text('#inBoost'))
        await pg.click('#inBoost'); check('danach wieder aus', 'aus' in await pg.inner_text('#inBoost'))
        check('iPad: Eingangsanzeige behält Platz', await pg.evaluate("document.getElementById('loopMeterBox').clientWidth") > 60, await pg.evaluate("document.getElementById('loopMeterBox').clientWidth"))
        for w, h in ((1366, 1024), (820, 1180), (390, 844)):
            await pg.set_viewport_size({'width': w, 'height': h}); await pg.wait_for_timeout(400); check('%d px: passt' % w, await pg.evaluate("document.documentElement.scrollWidth<=innerWidth+1"))
            await pg.locator('#inBoost').scroll_into_view_if_needed(); await pg.screenshot(path='/tmp/v171_%d.png' % w)
        check('keine Skriptfehler', not er, er); await b.close()
    print('%d OK, %d Fehler' % (ok, bad)); sys.exit(bool(bad))
asyncio.run(main())
