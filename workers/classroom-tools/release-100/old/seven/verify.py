import os
from pathlib import Path
import json,fitz
from PIL import Image,ImageDraw
from playwright.sync_api import sync_playwright
root=Path(__file__).parent
base=os.environ['CLASSROOM_ORIGIN']
slugs='random-order timetable checklist-print chart-maker timeline-maker certificate-maker tally-counter'.split()
def run_case(p,slug):
    loc=p.locator
    def submit():loc('button[type=submit]').press('Enter')
    if slug=='timetable':
        assert loc('tbody td').count()==30
        loc('#days').select_option('7');loc('#periods').select_option('12')
        loc('#day').select_option('6')
        loc('#lessons input').last.fill('合同学習の活動計画と発表準備')
        assert loc('tbody td').count()==84 and loc('tbody td').last.inner_text().endswith('発表準備')
        loc('#days').select_option('5');loc('#days').select_option('7')
        assert loc('tbody td').last.inner_text().endswith('発表準備')
        with p.expect_download() as d:loc('#export').click()
        data=json.loads(d.value.path().read_text(encoding='utf-8'))
        assert len(data)==7 and len(data['日'])==12 and data['日'][-1].endswith('発表準備')
    elif slug=='random-order':
        loc('#names').fill('あお\nあお\n白\n黄\n赤');submit()
        loc('#draw').press('Enter');first=loc('#history li').first.inner_text()
        loc('#reveal').press('Enter')
        assert loc('#history li').count()==5 and loc('#history li').first.inner_text()==first
        assert len(set(loc('#history li').evaluate_all('(a)=>a.map(x=>x.dataset.id)')))==5
    elif slug=='checklist-print':
        for i in [0,1]:loc('#items input').nth(i).check()
        text=loc('#items li').first.locator('label').inner_text()
        loc('#items [data-action=down]').first.click()
        assert loc('#items li').nth(1).locator('label').inner_text()==text and loc('#items input').nth(1).is_checked()
        assert '2 / 3' in loc('#counts').inner_text()
    elif slug=='timeline-maker':
        loc('#events').fill('2025-01-01 年始\n2024-02-29 観察\n2024-02-29 発表\n2024-12-31 年末');submit()
        before=loc('#preview').inner_text()
        assert before.index('観察')<before.index('発表')<before.index('年末')<before.index('年始')
        loc('#events').fill('2023-02-29 無効');submit()
        assert loc('#print').is_disabled() and loc('#preview').inner_text()==before
        loc('#events').fill('2024-02-29 観察\n2025-01-01 年始');submit()
    elif slug=='certificate-maker':
        loc('#recipient').fill('観察チームのみなさんへ')
        loc('#message').fill('みんなで観察を続けたことをたたえます。\nこれからも発見を楽しんでください。')
        submit();assert 'これからも' in loc('#preview').inner_text()
    elif slug=='chart-maker':
        loc('#kind').select_option('pie');submit()
        assert all(x in loc('#preview').inner_text() for x in ('20%','30%','50%'))
        loc('#rows tr input').nth(1).fill('-2');submit();assert loc('#print').is_disabled()
        loc('#kind').select_option('line');submit();assert loc('#print').is_enabled()
        loc('#kind').select_option('bar');submit();assert '-2' in loc('#preview').inner_text()
    elif slug=='tally-counter':
        rows=loc('#results tr')
        assert rows.first.locator('button').last.is_disabled()
        for i in [0,0,0,1,1,2]:rows.nth(i).locator('button').first.click()
        loc('#undo').press('Enter')
        assert loc('#total').inner_text()=='5' and [rows.nth(i).locator('td').nth(1).inner_text() for i in range(3)]==['60%','40%','0%']
        with p.expect_download() as d:loc('#export').click()
        assert '60' in d.value.path().read_text(encoding='utf-8')
def contact(images,path,w,h):
    board=Image.new('RGB',(w*4,(h+22)*((len(images)+3)//4)),'#d9ddd9'); draw=ImageDraw.Draw(board)
    for i,(label,img) in enumerate(images):
        img.thumbnail((w-5,h)); x=i%4*w; y=i//4*(h+22)
        draw.text((x+2,y+1),label,fill='black');board.paste(img,(x,y+18))
    board.save(root/path)
with sync_playwright() as driver:
    b=driver.chromium.launch(channel='chrome')
    images=[]; pdfs=[]
    for w in (320,390):
        home=b.new_page(viewport={'width':w,'height':440});home.goto(base)
        assert home.locator('nav a').count()==100
        for a in home.locator('nav a').all():assert home.request.get(a.get_attribute('href') if '://' in a.get_attribute('href') else base+a.get_attribute('href')).ok
        home.close()
        for slug in slugs:
            p=b.new_page(viewport={'width':w,'height':440});requests=[];errors=[]
            p.on('request',lambda req:requests.append(req.url));p.on('pageerror',lambda err:errors.append(str(err)))
            res=p.goto(base+slug+'/',wait_until='networkidle')
            assert res.ok and 'form-action' in res.headers['content-security-policy']
            requests.clear()
            run_case(p,slug)
            assert not p.evaluate('document.documentElement.scrollWidth > innerWidth'),slug
            p.evaluate('window.print=()=>window.didPrint=true')
            p.locator('#print').press('Enter')
            assert p.evaluate('window.didPrint') and not errors and not requests,(slug,errors,requests)
            p.evaluate('window.scrollTo(0,0)')
            img=root/f'{slug}-{w}.png';p.screenshot(path=img,full_page=True)
            images.append((slug+' '+str(w),Image.open(img)))
            if w==320:
                path=root/(slug+'.pdf');p.pdf(path=path,prefer_css_page_size=True,display_header_footer=False)
                doc=fitz.open(path);assert len(doc)==1,(slug,len(doc))
                pg=doc[0];text=pg.get_text()
                assert text.strip() and '初期値に戻す' not in text and '印刷 / PDF' not in text
                if slug=='timetable':assert '発表準備' in ''.join(text.split())
                assert sorted(round(n*25.4/72) for n in (pg.rect.width,pg.rect.height))==[210,297]
                pix=pg.get_pixmap(matrix=fitz.Matrix(.7,.7))
                pdfs.append((slug,Image.frombytes('RGB',(pix.width,pix.height),pix.samples)));doc.close()
            print(w,slug,'OK',flush=True);p.close()
    b.close()
contact(images,'screens.png',210,600);contact(pdfs,'pdfs.png',285,380)
