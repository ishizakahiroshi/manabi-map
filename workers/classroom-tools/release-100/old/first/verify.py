import os
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
import fitz
from PIL import Image,ImageOps,ImageDraw
from playwright.sync_api import sync_playwright
root=Path('examples/classroom-tools').resolve()
out=Path(__file__).parent
base=os.environ['CLASSROOM_ORIGIN']
thumbs=[]
def render_pdf(page,slug,expected,landscape=False):
    path=out/(slug+'.pdf')
    page.pdf(path=str(path),prefer_css_page_size=True,display_header_footer=False)
    doc=fitz.open(path)
    assert len(doc)==expected,(slug,len(doc))
    for i,p in enumerate(doc):
        mm=[round(n*25.4/72,1) for n in (p.rect.width,p.rect.height)]
        wanted=[297,210] if landscape else [210,297]
        assert all(abs(a-b)<.6 for a,b in zip(mm,wanted)),mm
        text=p.get_text()
        assert '初期値' not in text and 'PDF' not in text
        print(slug,i+1,mm,ascii(text[:90]))
        if slug=='label-sheet':
            assert [int(x) for x in text.splitlines() if x.isdecimal()]==(list(range(1,11)) if i==0 else [11]),text
        if slug.startswith('learning-paper'):
            lines=next(d for d in p.get_drawings() if d['type']=='s')['items']
            assert len(lines)==47,len(lines)
            span=next(d for d in p.get_drawings() if d['type']=='s')['rect']
            assert abs(span.width*25.4/72-(270 if landscape else 180))<.25,span
            assert abs(span.height*25.4/72-(180 if landscape else 270))<.25,span
        pix=p.get_pixmap(matrix=fitz.Matrix(.75,.75))
        img=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
        thumbs.append((slug+str(i+1),img))
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',headless=True,args=['--host-resolver-rules=MAP tools.manabi-map.app 104.21.72.28'])
    for width in (320,390):
      for slug in ('group-maker','duty-rotation','learning-paper','label-sheet'):
        pg=b.new_page(viewport={'width':width,'height':480})
        requests=[]; errors=[]
        pg.on('request',lambda req:requests.append((req.url,req.post_data or '')))
        pg.on('pageerror',lambda error:errors.append(str(error)))
        url=base+slug+'/'
        pg.goto(url,wait_until='networkidle')
        initial=len(requests)
        def keyclick(selector):
            button=pg.locator(selector)
            button.focus()
            button.press('Enter')
        if slug=='group-maker':
            pg.locator('#names').fill('\n'.join(['合成A','合成A']+[str(i) for i in range(3,24)]))
            keyclick('[type=submit]')
            ids=pg.locator('ul').evaluate_all('(lists)=>lists.map(l=>Array.from(l.children,e=>e.dataset.id))')
            assert list(map(len,ids))==[5,5,5,4,4] and len(set(sum(ids,[])))==23
            keyclick('[type=submit]')
            assert ids==pg.locator('ul').evaluate_all('(lists)=>lists.map(l=>Array.from(l.children,e=>e.dataset.id))')
            pg.locator('#groups').fill('24')
            keyclick('[type=submit]')
            assert pg.locator('#print').is_disabled() and pg.locator('#groups').input_value()=='24'
            pg.locator('#groups').fill('5')
        if slug=='duty-rotation':
            assert pg.locator('ul').all_text_contents()==['12','34','56','71']
            pg.locator('#start').fill('2')
            keyclick('[type=submit]')
            assert pg.locator('ul').first.text_content()=='23'
            pg.locator('#start').fill('1')
        if slug=='label-sheet':
            pg.locator('#prefix').fill('教室で使う長い接頭辞の折り返し確認'*2)
        keyclick('[type=submit]')
        assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert pg.locator('#print').is_enabled()
        pg.locator('#print').focus()
        pg.evaluate('window.print=()=>window.printClicked=true')
        pg.keyboard.press('Enter')
        assert pg.evaluate('window.printClicked')
        pg.evaluate('window.scrollTo(0,0)')
        shot=out/f'{slug}-{width}.png'
        pg.screenshot(path=str(shot),full_page=True)
        if width==320:
            render_pdf(pg,slug,2 if slug=='label-sheet' else 1)
            if slug=='learning-paper':
                pg.locator('#orientation').select_option('landscape')
                keyclick('[type=submit]')
                render_pdf(pg,slug+'-landscape',1,True)
        keyclick('[type=reset]')
        assert pg.locator('#print').is_enabled() and pg.url==url
        print('INPUT-REQUESTS',slug,width,len(requests)-initial)
        assert len(requests)==initial and not errors,(requests[initial:],errors)
        pg.close()
    b.close()

def montage(images,name,cell):
    dest=Image.new('RGB',(cell[0]*4,cell[1]*((len(images)+3)//4)),'#c9cbc9')
    draw=ImageDraw.Draw(dest)
    for i,(label,img) in enumerate(images):
        img.thumbnail((cell[0]-8,cell[1]-25))
        x=(i%4)*cell[0];y=(i//4)*cell[1]
        dest.paste(img,(x,y+19));draw.text((x+3,y+2),label,fill='black')
    dest.save(out/name)
montage(thumbs,'pdf-review.png',(275,355))
montage([(p.stem,Image.open(p)) for p in sorted(out.glob('*-3[29]0.png'))],'screen-review.png',(240,700))



