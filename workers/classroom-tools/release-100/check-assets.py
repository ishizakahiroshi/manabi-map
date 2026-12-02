import asyncio, hashlib, json, sys
from pathlib import Path
from playwright.async_api import async_playwright
out=Path(__file__).resolve().parent
base=sys.argv[1].rstrip('/')+'/'
async def main():
    hashes=json.loads((out/'sha256.json').read_text())
    prefix='examples/classroom-tools/'
    assets={p[len(prefix):]:v for p,v in hashes.items() if p.startswith(prefix) and not p.endswith('/_headers')}
    sem=asyncio.Semaphore(5)
    matches=[]
    async with async_playwright() as pw:
        req=await pw.request.new_context()
        async def check(file,digest):
            path=file.removesuffix('index.html') if file.endswith('index.html') else file
            async with sem:
                r=await req.get(base+path,timeout=35000)
                assert r.ok,(r.status,path)
                assert hashlib.sha256(await r.body()).hexdigest()==digest,path
                matches.append(file)
                await r.dispose()
        await asyncio.gather(*(check(p,v) for p,v in assets.items()))
        await req.dispose()
    (out/'production'/'verified-assets.json').write_text(json.dumps(sorted(matches),indent=2))
    print(f'{len(matches)} public asset hashes match')
asyncio.run(main())

