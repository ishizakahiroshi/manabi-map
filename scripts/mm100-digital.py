"""Exercise the digital learning tools against a served directory or file:// URL.

    python scripts/mm100-digital.py --base-url http://127.0.0.1:8000/ --output-dir artifacts/mm100-digital

Requires Python Playwright, a local Chrome browser and PyMuPDF.
"""
import argparse
import json
from pathlib import Path

import fitz
from playwright.sync_api import expect, sync_playwright


def run(page):
    page.locator('button[type=submit]').click()


def result(page):
    return page.locator("#result").inner_text()


def rejected(page, before):
    run(page)
    assert page.locator("#print").is_disabled()
    assert result(page) == before


def binary(page):
    for number in range(256):
        page.locator("#decimal").fill(str(number))
        assert f"{number:08b}" in result(page)
    page.locator("#decimal").fill("128")
    page.locator("#bits button").last.click()
    assert "10000001" in result(page) and page.locator("#decimal").input_value() == "129"


def hex_lab(page):
    assert "FF（16進）= 255" in result(page) and "#FF0080" in result(page)
    old = result(page)
    page.locator("#hex").fill("0G")
    rejected(page, old)
    page.locator("#hex").fill("10")
    run(page)
    assert "16（10進）" in result(page)


def pixel(page):
    assert "4 bit" in result(page) and page.locator(".pixel-grid button").count() == 4
    page.locator("#ink").select_option("1")
    first = page.locator(".pixel-grid button").first
    first.focus()
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Space")
    assert page.locator(".pixel-grid button").nth(1).inner_text() == "1"
    page.locator("#count").fill("4")
    run(page)
    assert "8 bit" in result(page) and page.locator(".pixel-grid button").nth(1).inner_text() == "1"


def compression(page):
    assert "7×2 0×3 1×1" in result(page) and "7 7 0 0 0 1" in result(page)
    page.locator("#values").fill("0 1 2")
    run(page)
    assert "元 3 B → 符号 9 B" in result(page)
    page.locator("#mode").select_option("decode")
    page.locator("#runs").fill("1×4096 2×1")
    rejected(page, result(page))
    page.locator("#runs").fill("7×2 0×3 1×1")
    run(page)
    assert "7 7 0 0 0 1" in result(page)


def network(page):
    assert "A → B → C：10 ms" in result(page)
    page.locator("#links").fill("")
    run(page)
    assert "届く経路はありません" in result(page)
    page.locator("#target").fill("A")
    run(page)
    assert "A：0 ms" in result(page)
    page.locator("#links").fill("A B 5\nB C 5\nA C 20")
    page.locator("#target").fill("C")
    run(page)


def web(page):
    for code in ("200", "302", "404", "503", "dns"):
        page.locator("#scenario").select_option(code)
        run(page)
        assert ("HTTP状態コードなし" if code == "dns" else "HTTP " + code) in result(page)
        page.get_by_role("button", name="最後の手").click()
        assert page.get_by_role("button", name="次の手").is_disabled()
    page.locator("#scenario").select_option("302")
    run(page)
    page.get_by_role("button", name="最後の手").click()


def spreadsheet(page):
    assert "=AVERAGE(A1:A2) → 3" in result(page)
    page.locator("#formula").fill("=A1+A2")
    run(page)
    assert "=A1+A2 → 6" in result(page)
    for formula in ["=SUM(A1:B1)", "=A2/C4", "=2+3"]:
        page.locator("#formula").fill(formula)
        rejected(page, result(page))
    page.locator("#A2").fill("0")
    page.locator("#formula").fill("=A1/A2")
    rejected(page, result(page))
    page.locator("#A2").fill("4")
    page.locator("#formula").fill("=SUM(A1:A2)")
    run(page)
    assert "=SUM(A1:A2) → 6" in result(page)


def database(page):
    assert "結合 2行" in result(page) and "対応なし（null）" in result(page)
    page.locator("#kind").select_option("inner")
    run(page)
    assert "結合 1行" in result(page)
    page.locator("#left").fill("1 一番\n1 二番")
    rejected(page, result(page))
    page.locator("#left").fill("1 たね\n2 葉")
    page.locator("#kind").select_option("left")
    page.locator("#filter").fill("葉")
    run(page)
    assert "表示 1行" in result(page) and "対応なし（null）" in result(page)


def sorting(page):
    for kind in ["bubble", "selection", "insertion"]:
        page.locator("#kind").select_option(kind)
        run(page)
        assert "整列結果：-1、1、1、2、3" in result(page)
        page.get_by_role("button", name="次の手").click()
        assert "比較：" in result(page)
        page.get_by_role("button", name="最後の手").click()
        assert page.get_by_role("button", name="次の手").is_disabled()
    page.locator("#values").fill("")
    run(page)
    assert "比較 0回・交換 0回" in result(page)
    page.locator("#values").fill("3 1 2 1 -1")
    run(page)
    page.get_by_role("button", name="次の手").click()


def search(page):
    for kind in ["linear", "binary"]:
        page.locator("#kind").select_option(kind)
        run(page)
        assert "最初の一致：2番目" in result(page)
    page.locator("#values").fill("3 1")
    rejected(page, result(page))
    page.locator("#values").fill("1 3")
    run(page)
    assert "見つかりません" in result(page)
    page.locator("#values").fill("1 2 2 3")
    run(page)


def logic(page):
    for kind in ["AND", "OR", "XOR", "NOT"]:
        page.locator("#kind").select_option(kind)
        for a in [0, 1]:
            page.locator("#a").select_option(str(a))
            for b in ([0] if kind == "NOT" else [0, 1]):
                if kind != "NOT":
                    page.locator("#b").select_option(str(b))
                value = {"AND": a & b, "OR": a | b, "XOR": a ^ b, "NOT": 1 - a}[kind]
                assert f"{kind} の出力：{value}" in result(page)
    page.locator("#kind").select_option("XOR")


def flow(page):
    assert "終了・最後の値 3" in result(page)
    first = page.locator("#cards fieldset").first
    first.locator(".next").fill("1")
    run(page)
    assert "200手に達したので停止" in result(page)
    first.locator(".next").fill("20")
    rejected(page, result(page))
    first.locator(".next").fill("2")
    run(page)
    page.get_by_role("button", name="最後の手").click()
    assert page.get_by_role("button", name="次の手").is_disabled()
    assert "終了・最後の値 3" in result(page)


def debug(page):
    for case in ["sum", "edge", "count"]:
        page.locator("#case").select_option(case)
        page.locator("#fix").select_option("0")
        run(page)
        assert "要修正" in result(page)
        page.locator("#fix").select_option("1")
        run(page)
        assert "6 / 6件一致" in result(page)


def accessibility(page):
    button = page.locator("#toggle-state")
    button.focus()
    page.keyboard.press("Enter")
    assert "現在の状態：完了・切替 1回" in result(page)
    page.keyboard.press("Space")
    assert "現在の状態：準備中・切替 2回" in result(page)
    page.locator("#cue").select_option("color")
    page.locator("#labelKind").select_option("vague")
    assert "色のみ" in result(page) and button.inner_text() == "こちら"
    expect(button).to_have_accessible_name("連絡表示：準備中と完了を切り替える")
    page.locator("#cue").select_option("both")
    page.locator("#labelKind").select_option("clear")


CHECKS = {
    "binary-lab": binary, "hex-lab": hex_lab, "pixel-art-lab": pixel,
    "compression-lab": compression, "network-lab": network, "web-basics": web,
    "spreadsheet-lab": spreadsheet, "database-lab": database, "sorting-lab": sorting,
    "search-algorithm": search, "logic-gates": logic, "flowchart-lab": flow,
    "debug-learning": debug, "accessibility-lab": accessibility,
}


def verify(browser, base, output, slug, scenario, width):
    page = browser.new_page(viewport={"width": width, "height": 480})
    requests, errors = [], []
    page.on("request", lambda request: requests.append(request.url))
    page.on("pageerror", lambda error: errors.append(str(error)))
    url = base.rstrip("/") + "/" + slug + "/"
    if url.startswith("file:"):
        url += "index.html"
    try:
        response = page.goto(url, wait_until="networkidle")
        if not url.startswith("file:"):
            assert response and response.status == 200, url
        assert page.locator("#print").is_enabled()
        before = len(requests)
        scenario(page)
        assert page.locator("#print").is_enabled() and page.url == url
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth"), "horizontal overflow"
        page.evaluate("window.scrollTo(0,0)")
        page.screenshot(path=str(output / f"{slug}-{width}.png"), full_page=True)
        if width == 320:
            pdf = output / f"{slug}.pdf"
            page.pdf(path=str(pdf), prefer_css_page_size=True, display_header_footer=False, print_background=True)
            with fitz.open(pdf) as document:
                assert document.page_count >= 1
                assert all(abs(p.rect.width - 595) < 2 and abs(p.rect.height - 842) < 2 for p in document)
                text = "".join(p.get_text() for p in document)
                assert page.locator("h1").inner_text() in text and "初期値に戻す" not in text
        page.locator("button[type=reset]").click()
        expect(page.locator("#status")).to_have_text("実験結果を更新しました。")
        assert not errors and requests[before:] == [], (slug, errors, requests[before:])
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--only", choices=CHECKS)
    args = parser.parse_args()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    completed = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome", headless=True)
        for slug, scenario in CHECKS.items():
            if args.only and slug != args.only:
                continue
            for width in (320, 390):
                verify(browser, args.base_url, args.output_dir, slug, scenario, width)
                completed.append({"slug": slug, "width": width, "afterInputRequests": 0})
                print("PASS", slug, width, flush=True)
        browser.close()
    (args.output_dir / "digital-results.json").write_text(json.dumps(completed, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
