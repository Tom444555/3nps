import asyncio,sys,statistics as S
from playwright.async_api import async_playwright
sys.path.insert(0,'/home/claude/3nps-src/test')
from nav import tab as open_tab
T='/home/claude/3nps/test/';H=open('/home/claude/3nps-src/app/www/index.html',encoding='utf8').read()
D="const DPR = () => devOld() ? 1 : (window.devicePixelRatio || 1);"
assert H.count(D)==1 and H.count("performance.now() - c.at > 2000")==1
V={'heute':H,'Aufloesung 1.5':H.replace(D,D.replace('(window.devicePixelRatio || 1)','Math.min(1.5,window.devicePixelRatio || 1)')),'Zwischenspeicher bleibt':H.replace("performance.now() - c.at > 2000","performance.now() - c.at > 1e9")}
met=lambda m:{x['name']:x['value'] for x in m['metrics']}
async def one(b,h):
    ctx=await b.new_context(viewport={'width':1366,'height':1024},device_scale_factor=2,service_workers='block');await ctx.add_init_script("localStorage.setItem('3nps-device','new')")
    pg=await ctx.new_page();await pg.route('**/index.html',lambda r:r.fulfill(body=h,content_type='text/html; charset=utf-8'))
    cdp=await ctx.new_cdp_session(pg);await cdp.send('Performance.enable');await pg.goto('http://localhost:8765/index.html');await pg.wait_for_timeout(2000)
    await open_tab(pg,'looper');await pg.select_option('#loopCountIn','0')
    for i,f in enumerate(['chords/c_pop_strum','loops/funk_104_3T','loops/guitar_only_95_4T']):
        await pg.set_input_files(f'#file{i}',T+f+'.wav');await pg.wait_for_timeout(3500)
        if await pg.is_visible('#impDlg'):await pg.click('#impOk');await pg.wait_for_timeout(500)
    await pg.wait_for_timeout(5000);await pg.evaluate("scrollTo(0,0)");await cdp.send('Emulation.setCPUThrottlingRate',{'rate':4})
    await pg.evaluate("window.__f=[];(function f(t){__f.push(t);requestAnimationFrame(f)})(performance.now())")
    a=met(await cdp.send('Performance.getMetrics'));await pg.wait_for_timeout(10000);z=met(await cdp.send('Performance.getMetrics'))
    r=await pg.evaluate("(()=>{const d=__f.slice(1).map((x,i)=>x-__f[i]);return [d.length/((__f.at(-1)-__f[0])/1000),d.filter(x=>x>50).length/d.length*100,Math.max(...d)]})()")
    await ctx.close();return ((z['TaskDuration']-a['TaskDuration'])*100,*r)
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required']);R={k:[] for k in V}
        for _ in range(3):
            for k,h in V.items():R[k].append(await one(b,h))
        for k,v in R.items():print(k,[round(S.median(x[i] for x in v),1) for i in range(4)],[[round(y) for y in x] for x in v])
        await b.close()
asyncio.run(main())
