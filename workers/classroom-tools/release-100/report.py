from pathlib import Path
from html import escape
import csv,json,fitz
root=Path(__file__).resolve().parent
prod=root/'production'
rows=[]
with (root/'inventory.csv').open(encoding='utf-8-sig') as f:
    items=list(csv.reader(f))[1:]
for ident,title,url in items:
    slug=url.rstrip('/').split('/')[-1]
    def find(name):
        files=list(prod.rglob(name))
        assert len(files)==1,(slug,name,files)
        return files[0]
    pdf=find(slug+'.pdf')
    mobile=[find(f'{slug}-{w}.png') for w in [320,390]]
    with fitz.open(pdf) as doc:
        count=len(doc)
        for sheet in doc:
            assert sorted(round(x*25.4/72) for x in (sheet.rect.width,sheet.rect.height))==[210,297]
        assert count
    def link(p,label):
        return '<a href="'+p.relative_to(root).as_posix()+'">'+label+'</a>'
    cells=[ident,'<a href="'+url+'">'+escape(title)+'</a>',*[link(p,str(w)+'px') for p,w in zip(mobile,[320,390])],link(pdf,str(count)+'ページ')]
    rows.append('<tr>'+''.join('<td>'+c+'</td>' for c in cells)+'</tr>')
assert len(rows)==100
assets=json.loads((prod/'verified-assets.json').read_text())
assert len(assets)==243
(root/'acceptance.html').write_text('<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>まなびマップ100 検収記録</title><style>body{max-width:60rem;margin:auto;padding:1rem;font:100% system-ui}table{border-collapse:collapse;width:100%}td,th{padding:.4em;border-bottom:1px solid #ccc;text-align:left}a{color:#105e59}</style><h1>まなびマップ100 検収記録</h1><p>2026年12月2日　100本の公開URL・画面200件・実際に生成したA4 PDF。PDF欄は各道具の検収時のページ数です。</p><table><thead><tr><th>候補番号</th><th>道具</th><th colspan="2">画面</th><th>A4 PDF</th></tr></thead><tbody>'+''.join(rows)+'</tbody></table></html>',encoding='utf-8')
print('100 PDFs verified, 200 screenshots indexed')

