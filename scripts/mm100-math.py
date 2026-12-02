"""Acceptance for the twelve interactive math tools. Requires Playwright, Chrome and PyMuPDF."""
import argparse
import json
from math import comb
from pathlib import Path

import fitz
from playwright.sync_api import sync_playwright


SLUGS = [
    "cube-net", "function-graph", "equation-balance", "signed-number-line",
    "fraction-strips", "proportion-graph", "histogram-lab", "counting-tree",
    "pythagoras-squares", "vector-operations", "unit-circle-trig", "secant-tangent",
]


def hexominoes():
    """One representative per translation, rotation and reflection."""
    def canonical(points):
        images = []
        for swap in (False, True):
            for sx in (-1, 1):
                for sy in (-1, 1):
                    image = [(sx*(y if swap else x), sy*(x if swap else y)) for x, y in points]
                    left, top = map(min, zip(*image))
                    images.append(tuple(sorted((x-left, y-top) for x, y in image)))
        return min(images)
    shapes = {((0, 0),)}
    for _ in range(5):
        shapes = {canonical(set(shape) | {(x+dx, y+dy)})
                  for shape in shapes for x, y in shape
                  for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1))
                  if (x+dx, y+dy) not in shape}
    return sorted(shapes)


def exercise(page, slug):
    def number(key, value):
        page.locator("#"+key).fill(str(value))
    def choose(key, value):
        page.locator("#"+key).select_option(value)
    def contains(*items):
        text = page.locator("#output").inner_text()
        for item in items:
            assert str(item) in text, (slug, item, text[:180])
    def invalid():
        assert page.locator("#print").is_disabled()
        assert page.locator("#output").inner_text() == ""
        assert page.locator("#status").inner_text()

    if slug == "cube-net":
        contains("立方体の展開図です")
        tile = page.locator("#tiles button").first
        tile.press("Enter")
        contains("7マス")
        tile.press("Enter")
        contains("6枚がそれぞれ")
        shapes = hexominoes()
        assert len(shapes) == 35
        count = page.evaluate("""shapes => shapes.filter(shape =>
            foldCube(new Set(shape.map(point => point.join(',')))).frames).length""", shapes)
        assert count == 11
    elif slug == "function-graph":
        number("samples", 3)
        assert page.locator("tbody tr").all_text_contents() == ["-24", "00", "24"]
        number("a", 0)
        number("b", 2)
        number("c", 1)
        contains("一次関数")
        assert page.locator("tbody tr").last.inner_text().split()==["2","5"]
        number("lo", 3)
        invalid()
    elif slug == "equation-balance":
        contains("x = 2")
        page.locator("#apply").press("Enter")
        contains("2x + 0 = 0x + 4", "両辺に -3 を加えた")
        number("a", -3)
        number("b", 0)
        number("d", 2)
        contains("x = -2/3")
        number("a", 0)
        contains("解はありません")
        number("d", 0)
        contains("どの数も解")
    elif slug == "signed-number-line":
        contains("右へ5", "= 2")
        choose("op", "subtract")
        contains("左へ5", "= -8")
        number("amount", -5)
        contains("右へ5", "= 2")
        number("amount", 0)
        contains("移動は0")
    elif slug == "fraction-strips":
        contains("同じ大きさ")
        assert [s.locator(".filled").count() for s in page.locator(".parts").all()] == [2,1]
        number("n1", 0)
        contains("下の帯の方が大きい")
        number("d1", 0)
        invalid()
    elif slug == "proportion-graph":
        number("x", 4)
        contains("y = 48")
        choose("mode", "inverse")
        number("x", -3)
        contains("y = -4")
        assert page.locator("#output polyline").count()==2
        number("x", 0)
        contains("y は未定義")
        number("x", "1e-20")
        invalid()
    elif slug == "histogram-lab":
        contains("範囲内 5個 ／ 範囲外 2個")
        assert page.locator("tbody td:last-child").all_text_contents()==["2","3"]
        number("width", 1)
        assert page.locator("tbody td:last-child").all_text_contents()==["1","2"]
        number("values","")
        contains("範囲内 0個")
        number("values","NaN")
        invalid()
    elif slug == "counting-tree":
        contains("組合せ 10通り ／ 順列 20通り")
        assert page.locator("li:not(:has(ul))").count()==10
        choose("mode", "perm")
        assert page.locator("li:not(:has(ul))").count()==20
        number("n", 100)
        number("k", 50)
        contains(comb(100,50))
        number("k", 0)
        number("n", 0)
        contains("何も選ばない方法が1通り")
    elif slug == "pythagoras-squares":
        contains("9 + 16 = 25")
        assert page.locator("tbody tr").last.inner_text().split()==["斜辺", "c", "5", "25"]
        assert page.locator("#output polygon").count()==4
        number("a", 0)
        invalid()
    elif slug == "vector-operations":
        contains("(4, 6)", "11")
        choose("op", "difference")
        contains("a − b = (-2, -2)")
        choose("op", "multiple")
        contains("k a = (2, 4)")
        number("ay",0)
        number("bx",0)
        contains("直交")
        number("ax",0)
        contains("零ベクトル")
    elif slug == "unit-circle-trig":
        assert page.locator("tbody tr").first.inner_text().split()[-1]=="0.5"
        number("angle",90)
        contains("未定義")
        number("angle",-45)
        assert page.locator("tbody tr").last.inner_text().split()[-1]=="-1"
    elif slug == "secant-tangent":
        contains("割線の傾き 4.01 ／ 接線の傾き 4")
        page.locator("#halve").press("Enter")
        contains("割線の傾き 4.005")
        number("x",1000)
        number("h","1e-20")
        invalid()
        number("h",0)
        invalid()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--base-url",required=True,help="HTTP(S) directory containing the tool slug folders")
    parser.add_argument("--output",required=True,type=Path)
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    base=args.base_url.rstrip("/")+"/"
    report=[]
    with sync_playwright() as engine:
        browser=engine.chromium.launch(channel="chrome")
        for slug in SLUGS:
            for width in (320,390):
                page=browser.new_page(viewport={"width":width,"height":480})
                errors=[]
                page.on("pageerror",lambda error:errors.append(str(error)))
                url=base+slug+"/"
                response=page.goto(url,wait_until="networkidle")
                assert response and response.status==200,(slug,response)
                requests=[]
                page.on("request",lambda req:requests.append(req.url))
                exercise(page,slug)
                page.locator("button[type=reset]").press("Enter")
                page.locator("#print:enabled").wait_for()
                page.wait_for_timeout(50)
                assert page.locator("#output").inner_text()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"),(slug,width)
                assert page.url==url and not errors,(slug,page.url,errors)
                assert not requests,(slug,requests)
                page.screenshot(path=args.output/f"{slug}-{width}.png",full_page=True)
                entry={"slug":slug,"width":width,"input_requests":len(requests)}
                if width==320:
                    pdf=args.output/f"{slug}.pdf"
                    page.pdf(path=str(pdf),prefer_css_page_size=True,display_header_footer=False)
                    with fitz.open(pdf) as doc:
                        assert len(doc)>=1
                        text="".join(p.get_text() for p in doc)
                        assert page.locator("h1").inner_text() in text and "初期値に戻す" not in text,(slug,text[:100])
                        assert all(abs(p.rect.width-595)<2 and abs(p.rect.height-842)<2 for p in doc),slug
                        assert all(p.get_text().strip() for p in doc),slug
                        entry["pdf_pages"]=len(doc)
                report.append(entry)
                print(slug,width,"PASS",flush=True)
                page.close()
        browser.close()
    (args.output/"report.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")


if __name__ == "__main__":
    main()
