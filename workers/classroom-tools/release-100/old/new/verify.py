import os
from pathlib import Path
import json,sys,fitz
from playwright.sync_api import sync_playwright
from PIL import Image,ImageDraw
root=Path(__file__).parent
base=os.environ['CLASSROOM_ORIGIN']
slugs='seat-plan lesson-timer classroom-board rubric-maker answer-sheet study-plan flashcard-maker reading-log reading-response presentation-outline speech-rehearsal research-notebook source-notes research-data-table triangle-lab coordinate-lab compass-construction symmetry-lab sector-lab prime-sieve probability-trials distribution-lab'.split()
width=int(sys.argv[1])
def verify(p,s):
    q=p.locator
    def fill(id,v):q('#'+id).fill(str(v))
    def submit():q('button[type=submit]').first.press('Enter')
    def txt(id='preview'):return q('#'+id).inner_text()
    if s=='study-plan':
        assert '割当 80分 ／ 未割当 0分' in txt()
        fill('start','2028-02-28');fill('end','2028-03-01');fill('holidays','2028-02-29');fill('subjects','調査 100');fill('limit',30);submit()
        assert '割当 60分 ／ 未割当 40分' in txt() and '休み' in txt()
    elif s=='presentation-outline':
        assert '10秒超過' in txt()
        fill('target',150);submit();assert '20秒の余裕' in txt()
    elif s=='research-data-table':
        assert '測定 2件 ／ 欠測 1件 ／ 平均 5 mm' in txt()
        fill('values','0\n\n20');submit();assert '平均 10 mm' in txt()
        with p.expect_download() as d:q('#csv').click()
        assert '窓辺' in d.value.path().read_text(encoding='utf-8-sig')
        fill('values','1.7976931348623157e308');submit();assert 'Infinity' not in txt() and '1.797693135e+308' in txt()
        fill('values','10000000000000000\n1\n-10000000000000000');submit();assert '平均 0.3333333333' in txt()
        fill('values','Infinity');submit();assert q('#print').is_disabled()
        fill('values','0\n\n10');submit()
    elif s=='prime-sieve':
        q('#next').click(); assert '次は3' in txt('view')
        q('#last').click(); assert '8個' in txt('view')
        fill('bound',1000);q('#last').click();assert '168個' in txt('view')
        fill('bound',20);q('#last').click()
    elif s=='probability-trials':
        q('#faces').select_option('6');q('#roll').click()
        counts=q('#view tbody tr').evaluate_all('rs=>rs.map(r=>Number(r.cells[1].textContent))');assert sum(counts)==100
        q('[type=reset]').click();q('#faces').select_option('6');q('#roll').click()
        assert counts==q('#view tbody tr').evaluate_all('rs=>rs.map(r=>Number(r.cells[1].textContent))')
    elif s=='sector-lab':
        assert txt('view').count('6.283')==2
        q('#angle').focus();p.keyboard.press('End');assert '360°' in txt('view') and '12.566' in txt('view')
    elif s=='distribution-lab':
        assert '平均 4 ／ 中央値 2 ／ 範囲 8' in txt('view')
        fill('values','0.0001 0.0002');assert '平均 0.00015 ／ 中央値 0.00015 ／ 範囲 0.0001' in txt('view')
        fill('values','');assert '平均 0.00015' not in txt('view') and q('#view svg').count()==0
        fill('values','-3 3');assert '平均 0 ／ 中央値 0 ／ 範囲 6' in txt('view')
    elif s=='lesson-timer':
        q('#run').click();q('#skip').click();assert q('#current').inner_text().strip()
    elif s=='classroom-board':
        q('#show').click();assert q('#board-steps li').count()==3
    elif s=='seat-plan':
        seats=q('#seats button'); before=seats.all_inner_texts()
        seats.nth(0).press('Enter');seats.nth(1).press('Enter')
        assert seats.all_inner_texts()[:2]==before[:2][::-1] and len(before)==12
    elif s=='rubric-maker':
        q('#levels textarea').first.fill('根拠を2つ書いた');submit();assert '根拠を2つ書いた' in txt()
    elif s=='answer-sheet':
        fill('count',5);q('#kind').select_option('long');submit();assert q('#preview .sheet').count()==2
    elif s=='speech-rehearsal':
        fill('script','今日の研究を報告します。');q('#start').click();q('#stop').click();q('#save').click()
        assert q('#records tbody tr').count()==1
    elif s=='reading-log':
        fill('from','2025-05-01');q('#range button[type=submit]').click();assert '50' in txt()
    elif s=='research-notebook':
        fill('result','記録した値を比べた。');submit();assert '記録した値を比べた。' in txt()
    elif s=='flashcard-maker':
        before=txt('current');q('#flip').click();assert before!=txt('current')
        with p.expect_download() as d:q('#export').click()
        data=d.value.path().read_bytes()
        q('#import').set_input_files({'name':'cards.json','mimeType':'application/json','buffer':data})
        assert txt('preview').strip()
    elif s=='triangle-lab':
        assert '90' in txt('results') and '12' in txt('results');fill('cy',0);assert '90' not in txt('results')
        fill('cy',4)
    elif s=='coordinate-lab':
        fill('bx',-3);fill('by',-4);assert '5' in txt('results') and '-1.5' in txt('results')
    elif s=='compass-construction':
        q('#prev').click();q('#next').click();assert '4' in txt()
    elif s=='symmetry-lab':
        q('#kind').select_option('center');q('#rounds').select_option('2');submit();assert q('#preview svg').count()==1
    elif s=='reading-response':
        fill('reason','二つの場面がつながったから。');submit();assert '二つの場面' in txt()
    elif s=='source-notes':
        u=q('[name=url]').first;u.fill('https://example.org/reference');submit();assert 'https://example.org/reference' in txt()
        u.fill(p.evaluate("() => { const u = new URL('https://example.org/'); u.username = 'student'; return u.href; }"));submit();assert q('#print').is_disabled()
        u.fill('https://example.org/reference');submit()
    else:raise RuntimeError(s)
def montage(items,name):
    for offset in range(0,len(items),8):
        chunk=items[offset:offset+8]
        board=Image.new('RGB',(1100,760),'#dce1de');draw=ImageDraw.Draw(board)
        for j,(label,img) in enumerate(chunk):
            img.thumbnail((270,350));x=j%4*275;y=j//4*380
            draw.text((x+3,y+2),label,fill='black');board.paste(img,(x,y+17))
        board.save(root/f'{name}-{offset//8+1}.png')
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome')
    screen=[];papers=[]
    home=b.new_page();home.goto(base);links=home.locator('nav a').evaluate_all('a=>a.map(x=>x.href)')
    assert len(set(links))==len(links)==100
    for link in links:assert home.request.get(link).ok,link
    home.close()
    for s in slugs:
        p=b.new_page(viewport={'width':width,'height':440});errors=[];reqs=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.on('request',lambda r:reqs.append(r.url))
        response=p.goto(base+s+'/',wait_until='networkidle')
        assert response.ok and 'form-action' in response.headers['content-security-policy']
        reqs.clear();verify(p,s)
        assert not errors and not reqs,(s,errors,reqs)
        assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'),s
        p.evaluate('scrollTo(0,0)')
        shot=root/f'{s}-{width}.png';p.screenshot(path=shot,full_page=True)
        screen.append((s,Image.open(shot)))
        if width==320:
            filename=root/f'{s}.pdf';p.pdf(path=filename,prefer_css_page_size=True,display_header_footer=False)
            with fitz.open(filename) as doc:
                assert len(doc)<=4,(s,len(doc))
                for i,page in enumerate(doc):
                    assert sorted(round(n*25.4/72) for n in [page.rect.width,page.rect.height])==[210,297]
                    text=page.get_text();assert text.strip() and '印刷 / PDF' not in text,(s,text[:90])
                    pix=page.get_pixmap(matrix=fitz.Matrix(.7,.7))
                    papers.append((s+' '+str(i+1),Image.frombytes('RGB',(pix.width,pix.height),pix.samples)))
        print(width,s,'OK',flush=True);p.close()
    b.close()
montage(screen,'screens-'+str(width))
if papers:montage(papers,'pdf')

