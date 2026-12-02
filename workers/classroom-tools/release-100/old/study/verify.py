import os
from contextlib import contextmanager
from functools import partial
from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from threading import Thread
import json
import pymupdf
from playwright.sync_api import sync_playwright

root=Path('examples/classroom-tools').resolve()
out=Path(__file__).parent
class Quiet(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

@contextmanager
def serve():
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Quiet,directory=root)) as http:
        t=Thread(target=http.serve_forever,daemon=True)
        t.start()
        try: yield f'http://127.0.0.1:{http.server_port}/'
        finally: http.shutdown()

cases={'mistake-notebook':'間違いノート','home-learning-log':'家庭学習ログ','homework-board':'宿題ボード'}
report=[]
base=os.environ['CLASSROOM_ORIGIN']
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome')
    for width in [320,390]:
        for slug,name in cases.items():
            page=browser.new_page(viewport={'width':width,'height':320},timezone_id='Asia/Tokyo')
            errors=[]; requests=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.on('request',lambda r:requests.append(r.url))
            page.goto(base)
            page.get_by_role('link',name=name,exact=True).click()
            page.wait_for_load_state('networkidle')
            assert page.locator('h1').inner_text()==name
            original_url=page.url
            requests.clear()
            if slug=='mistake-notebook':
                for key in ['subject','question','incorrect','correct','reason']: page.locator('#'+key).fill('検算'+key)
                page.locator('#save').press('Enter')
                page.locator('[data-action=review]').click()
                page.locator('#filter').select_option('done')
                assert '検算question' in page.locator('#entries').inner_text()
            elif slug=='home-learning-log':
                for day,mins in [('2026-11-30',11),('2026-12-01',20),('2026-12-02',30)]:
                    for key,val in [('day',day),('minutes',str(mins)),('subject','検算')]: page.locator('#'+key).fill(val)
                    page.locator('#entry-form button[type=submit]').press('Enter')
                page.locator('#start').fill('2026-12-01')
                page.locator('#range-form button[type=submit]').press('Enter')
                assert '50' in page.locator('#summary').inner_text() and '50' in page.locator('#subjects').inner_text()
            else:
                page.locator('#title').fill('検算の宿題')
                page.locator('form button[type=submit]').press('Enter')
                page.get_by_role('button',name='検算の宿題を完了にする').press('Enter')
                assert page.get_by_role('button',name='検算の宿題を未完了に戻す').count()==1
            assert page.url==original_url
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            page.screenshot(path=str(out/f'{slug}-{width}.png'),full_page=True)
            if width==320:
                pdf=page.pdf(path=str(out/f'{slug}.pdf'),prefer_css_page_size=True)
                with pymupdf.open(stream=pdf,filetype='pdf') as doc:
                    assert len(doc)==1 and '検算' in doc[0].get_text() and abs(doc[0].rect.width*25.4/72-210)<1
            assert not requests and not errors,(requests,errors)
            report.append(dict(tool=slug,width=width,requests_after_input=len(requests),script_errors=len(errors)))
            page.close()
    browser.close()
(out/'results.json').write_text(json.dumps(report,indent=2),encoding='utf8')
print('PASS',len(report),'screen checks and 3 A4 PDFs')

