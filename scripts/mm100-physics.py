"""Usage: python scripts/mm100-physics.py BASE_URL EVIDENCE_DIR [--host-map 'host address'].
Requires Playwright, Chrome, and PyMuPDF. BASE_URL may also be a local asset directory.
"""
import argparse
import json
import math
from pathlib import Path
from urllib.parse import urljoin, urlsplit

import fitz
from playwright.sync_api import sync_playwright

# Independent inputs and expected measurements, including dimensioned and qualitative results.
CASES = [
    ('lever-balance', {'leftForce':'20'}, {'つり合いに必要な右の力':(10,'N'),'回転のようす':'左が下がる'}),
    ('pendulum-period', {'length':'4'}, {'周期':(2*math.pi*math.sqrt(4/9.80665),'s'),'指定時刻の角度':(5,'°')}),
    ('resistor-circuit', {'mode':'parallel','resistors':'6 6'}, {'合成抵抗':(3,'Ω'),'全電流':(2,'A')}),
    ('magnet-poles', {'right':'N'}, {'極の関係':'同極','はたらく力':'反発する'}),
    ('light-refraction', {'n1':'1.5','n2':'1','incident':'60'}, {'反射角':(60,'°'),'屈折角':'全反射'}),
    ('thin-lens', {'object':'0.5'}, {'像の種類':'虚像・正立','像距離 v':(-1,'m'),'倍率':(2,'倍')}),
    ('sound-waveform', {'frequency':'200','time':'0.00125'}, {'周期':(.005,'s'),'指定時刻の変位':(.5,'')}),
    ('traveling-wave', {'period':'4','time':'1','position':'0'}, {'波の速さ':(1,'m/s'),'観測点の変位':(-2,'m')}),
    ('straight-line-motion', {'start':'10','speed':'-2','acceleration':'0'}, {'位置':(4,'m'),'変位':(-6,'m'),'速度':(-2,'m/s')}),
    ('free-fall', {'time':'2'}, {'地面からの高さ':(0,'m'),'下向きの速さ':(9.80665,'m/s'),'最初の接地時刻':(1,'s')}),
    ('spring-force', {'displacement':'-0.1'}, {'復元力':(10,'N'),'弾性エネルギー':(.5,'J')}),
    ('friction-force', {'applied':'0','velocity':'-1'}, {'状態':'滑っている','摩擦力':(2*.3*9.80665,'N'),'水平の合力':(2*.3*9.80665,'N')}),
    ('contact-pressure', {'area':'0.02'}, {'圧力':(5000,'Pa'),'キロパスカル換算':(5,'kPa')}),
    ('buoyancy-lab', {'objectDensity':'2000'}, {'完全に沈めて放すと':'沈む','浮いてつり合う体積割合':'浮いてつり合う状態なし'}),
    ('water-pressure', {'depth':'2'}, {'液面との圧力差':(19613.3,'Pa'),'1 m深くなるごとの増加':(9806.65,'Pa')}),
    ('pulley-work', {'segments':'4'}, {'必要な力':(30,'N'),'ロープを引く距離':(8,'m'),'必要な仕事':(240,'J')}),
    ('gear-ratio', {'driven':'10'}, {'出力側の回転数':(-200,'rpm'),'出力側の向き':'反時計回り'}),
    ('heat-change', {'heat':'-4000'}, {'温度変化':(-2,'°C'),'模型での最終温度':(18,'°C')}),
    ('mechanical-energy', {'height':'5'}, {'位置エネルギー':(98.0665,'J'),'運動エネルギー':(98.0665,'J'),'合計':(196.133,'J'),'速さ':(math.sqrt(98.0665),'m/s')}),
    ('electrical-energy', {'hours':'20'}, {'電力量':(2000,'Wh'),'kWh換算':(2,'kWh')}),
]

def read_metrics(page):
    return page.locator('.physics-sheet dl > div').evaluate_all(
        '(entries) => Object.fromEntries(entries.map(e => [e.querySelector("dt").textContent, e.querySelector("dd").textContent]))')

def assert_metrics(actual, expected):
    for key, value in expected.items():
        if isinstance(value, str):
            assert actual.get(key) == value, (key, actual, value)
        else:
            raw, _, unit = actual[key].partition(' ')
            assert unit == value[1] and math.isclose(float(raw), value[0], abs_tol=1e-8, rel_tol=2e-6), (key, actual, value)

def verify(page, base, directory, slug, edits, expected, width):
    errors, requests = [], []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('request', lambda req: requests.append(req.url))
    url = urljoin(base, slug + ('/index.html' if base.startswith('file:') else '/'))
    response = page.goto(url, wait_until='networkidle')
    if response is not None and not base.startswith('file:'):
        assert response.status == 200 and urlsplit(page.url).path == urlsplit(url).path
    before = page.locator('#preview').inner_text()
    initial_requests = len(requests)
    for name, text in edits.items():
        node = page.locator('#'+name)
        if node.evaluate("e => e.tagName === 'SELECT'"):
            node.select_option(text)
        else:
            node.fill(text)
    assert page.locator('#print').is_disabled()
    page.locator('[type=submit]').press('Enter')
    assert page.locator('#print').is_enabled()
    assert_metrics(read_metrics(page), expected)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.screenshot(path=str(directory/f'{slug}-{width}.png'), full_page=True)
    if width == 320:
        pdf_path = directory/f'{slug}.pdf'
        page.pdf(path=str(pdf_path), prefer_css_page_size=True, display_header_footer=False)
        with fitz.open(pdf_path) as doc:
            assert len(doc)==1, (slug,len(doc))
            assert abs(doc[0].rect.width*25.4/72-210)<.7 and abs(doc[0].rect.height*25.4/72-297)<.7
            text=doc[0].get_text()
            assert '初期値に戻す' not in text and len(text)>80, (slug,text)
            doc[0].get_pixmap(dpi=72).save(directory/f'{slug}-print.png')
    edited=page.locator('#preview').inner_text()
    # Every numeric page retains the last good preview when a required input goes missing.
    number=page.locator('input[type=number]').first
    if number.count():
        number.fill('')
        page.locator('[type=submit]').press('Enter')
        assert page.locator('#print').is_disabled() and page.locator('#preview').inner_text()==edited
    if slug == 'friction-force':
        for name, value in {'mass': '1', 'static': '0.7', 'kinetic': '0.3', 'velocity': '0'}.items():
            page.locator('#' + name).fill(value)
        for force, state in [('6.864655', '静止したまま'), ('-6.864655', '静止したまま'), ('6.864656', '滑り始め')]:
            page.locator('#applied').fill(force)
            page.locator('[type=submit]').click()
            assert_metrics(read_metrics(page), {'状態': state})
            if state == '静止したまま':
                assert_metrics(read_metrics(page), {'水平の合力': (0, 'N')})
    if slug == 'sound-waveform':
        for name, value in {'frequency': '2000', 'amplitude': '1', 'time': '10'}.items():
            page.locator('#' + name).fill(value)
        page.locator('[type=submit]').click()
        assert read_metrics(page)['指定時刻の変位'] == '0'
    if slug == 'lever-balance':
        for name, value in {'leftForce': '0.00000000000001', 'leftArm': '1', 'rightArm': '1', 'rightForce': '0'}.items():
            page.locator('#' + name).fill(value)
        page.locator('[type=submit]').click()
        metrics = read_metrics(page)
        assert metrics['回転のようす'] == '左が下がる'
        assert metrics['つり合いに必要な右の力'] == '1e-14 N'
    page.locator('[type=reset]').press('Enter')
    page.wait_for_function(
        "initial => !document.querySelector('#print').disabled && document.querySelector('#preview').innerText === initial",
        arg=before)
    new_requests=requests[initial_requests:]
    assert not new_requests and not errors, (slug,new_requests,errors)
    return {'width':width,'tool':slug,'url':page.url,'asserted':list(expected),'input_requests':len(new_requests)}

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base')
    parser.add_argument('evidence',type=Path)
    parser.add_argument('--host-map',help='Override Chrome DNS for a public hostname; TLS checks stay enabled.')
    options=parser.parse_args()
    base=options.base if '://' in options.base else Path(options.base).resolve().as_uri()
    base=base.rstrip('/')+'/'
    options.evidence.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        args=['--host-resolver-rules=MAP '+options.host_map] if options.host_map else []
        browser=pw.chromium.launch(channel='chrome',args=args)
        results=[]
        for slug, edits, expected in CASES:
            for width in (320,390):
                page=browser.new_page(viewport={'width':width,'height':480})
                results.append(verify(page,base,options.evidence,slug,edits,expected,width))
                page.close()
            print('PASS',slug,flush=True)
        browser.close()
    (options.evidence/'verification.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')

if __name__=='__main__':
    main()
