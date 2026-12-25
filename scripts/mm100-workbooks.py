"""Exercise the 18 planning, reading, and comparison tools against a published or local origin."""
import argparse
import json
from pathlib import Path

import fitz
from playwright.sync_api import sync_playwright

SLUGS = """education-cost living-cost school-visit-checklist application-calendar
career-interest-map budget-planner price-comparison recipe-scale reading-ruler
composition-outline question-box portfolio-notebook interest-lab scale-of-world
map-projection opinion-map learning-path visual-schedule""".split()


def exercise(page, slug):
    result = page.locator("#result")
    rows = page.locator("#entries fieldset")
    settings = page.locator("#settings").locator("input, textarea, select")

    def cell(row, col):
        return rows.nth(row).locator("input, textarea, select").nth(col)

    def submit():
        page.locator("button[type=submit]").press("Enter")

    def has(text):
        assert text in result.inner_text(), (slug, text, result.inner_text())

    if slug == "education-cost":
        has("1,400,000円")
        cell(0, 1).fill("3")
        submit()
        has("1,100,000円")
    elif slug == "living-cost":
        has("-30,000円")
        settings.first.fill("90000")
        submit()
        has("90,000円")
    elif slug == "school-visit-checklist":
        settings.nth(1).select_option("見学後の記録")
        cell(0, 1).fill("少人数で調べる")
        submit()
        has("再確認する質問：授業の進め方は？")
        has("少人数で調べる")
    elif slug == "application-calendar":
        has("の予定：願書の受付")
        settings.first.fill("2027-01-19")
        submit()
        has("の予定：なし")
    elif slug == "career-interest-map":
        cell(0, 5).fill("作品を見比べる")
        submit()
        has("作品を見比べる")
    elif slug == "budget-planner":
        has("未入力 1件")
        cell(2, 3).fill("0")
        submit()
        has("実績残額 2,300円")
        cell(0, 3).fill("")
        submit()
        has("残額未確定")
        cell(0, 3).fill("2800")
        submit()
        has("予定残額 1,200円")
        has("実績残額 2,100円")
    elif slug == "price-comparison":
        has("600 円/kg")
        has("最も安い：大袋")
        cell(0, 1).fill("250")
        submit()
        has("最も安い：小袋、大袋")
        cell(0, 3).select_option("個")
        submit()
        assert page.locator("#print").is_disabled()
        cell(0, 3).select_option("g")
        submit()
    elif slug == "recipe-scale":
        has("1/2 カップ")
        settings.nth(1).fill("4")
        submit()
        has("2/3 カップ")
    elif slug == "reading-ruler":
        settings.first.fill("一行目\n\n三行目")
        submit()
        result.locator("select").select_option("2")
        assert result.locator(".marked").inner_text() == "三行目"
        assert result.locator(".reader p").count() == 3
    elif slug == "composition-outline":
        rows.first.locator("[data-down]").click()
        submit()
        assert "本論" in result.locator("tbody tr").first.inner_text()
    elif slug == "question-box":
        settings.first.select_option("未解決だけ")
        submit()
        assert result.locator("tbody tr").count() == 1
        has("雲の形")
    elif slug == "portfolio-notebook":
        with page.expect_download() as event:
            page.locator("#save").click()
        saved = json.loads(event.value.path().read_text(encoding="utf-8"))
        assert saved["version"] == 1 and saved["rows"][0][1] == "風景のスケッチ"
        cell(0, 4).select_option("下書き")
        submit()
        has("掲載 0作品")
        with page.expect_download() as event:
            page.locator("#save").click()
        assert json.loads(event.value.path().read_text(encoding="utf-8"))["rows"] == []
        cell(0, 4).select_option("掲載する")
        cell(0, 3).fill("色を工夫した")
        submit()
        has("色を工夫した")
    elif slug == "interest-lab":
        has("1,210円")
        settings.nth(2).fill("3")
        submit()
        has("1,331円")
        settings.first.fill("100")
        settings.nth(1).fill("0.50")
        settings.nth(2).fill("1")
        submit()
        assert result.locator("tbody tr").last.locator("td").all_inner_texts()[1:] == ["101円", "101円"]
    elif slug == "scale-of-world":
        assert result.locator("tbody tr").first.locator("td").last.inner_text() == "-3"
        cell(1, 1).fill("100")
        submit()
        assert result.locator("tbody tr").last.locator("td").last.inner_text() == "2"
    elif slug == "map-projection":
        has("局所倍率 2倍")
        settings.first.fill("0")
        submit()
        has("局所倍率 1倍")
        assert result.locator("svg").count() == 2
    elif slug == "opinion-map":
        cell(1, 3).fill("X")
        submit()
        assert page.locator("#print").is_disabled()
        cell(1, 3).fill("A")
        submit()
        assert result.locator("svg line").count() == 2
    elif slug == "learning-path":
        has("次に確認できる単元：観察の記録")
        cell(0, 2).fill("C")
        submit()
        assert page.locator("#print").is_disabled()
        cell(0, 2).fill("")
        cell(1, 3).select_option("完了")
        submit()
        has("次に確認できる単元：記録から発表する")
    elif slug == "visual-schedule":
        cell(0, 2).fill("24:00")
        submit()
        assert page.locator("#print").is_disabled()
        cell(0, 2).fill("08:45")
        submit()
        has("08:45")
        assert result.locator("svg").count() == 3
    else:
        raise AssertionError(slug)
    if slug in {"opinion-map", "learning-path"}:
        long_id = "甲乙丙丁戊己庚辛壬癸子丑"
        cell(0, 0).fill(long_id)
        cell(1, 3 if slug == "opinion-map" else 2).fill(long_id)
        if slug == "opinion-map":
            cell(2, 4).fill(long_id)
        submit()
        has(long_id)
        assert result.locator("svg text").all_text_contents() == ["1", "2", "3"]
        assert result.locator("svg text").evaluate_all(
            "(labels) => labels.every(label => {const r=label.getBBox(); return r.x>=0 && r.x+r.width<=360;})")
    assert page.locator("#print").is_enabled()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    results = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="chrome")
        for width in (320, 390):
            for slug in SLUGS:
                page = browser.new_page(viewport={"width": width, "height": 440})
                requests, errors = [], []
                page.on("request", lambda request: requests.append(request.url))
                page.on("pageerror", lambda error: errors.append(str(error)))
                response = page.goto(f"{args.base_url.rstrip('/')}/{slug}/", wait_until="networkidle")
                assert response and response.ok, slug
                requests.clear()
                exercise(page, slug)
                assert not errors and not requests, (slug, errors, requests)
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), slug
                page.screenshot(path=args.output / f"{slug}-{width}.png", full_page=True)
                if width == 320:
                    path = args.output / f"{slug}.pdf"
                    page.pdf(path=path, prefer_css_page_size=True, display_header_footer=False)
                    with fitz.open(path) as doc:
                        if slug == "map-projection":
                            assert len(doc) == 1 and "メルカトル図法" in doc[0].get_text()
                        for sheet in doc:
                            assert sorted(round(n * 25.4 / 72) for n in sheet.rect[2:]) == [210, 297], slug
                            assert sheet.get_text().strip() and "印刷 / PDF" not in sheet.get_text(), slug
                results.append({"slug": slug, "width": width, "requests_after_input": len(requests)})
                page.close()
        browser.close()
    (args.output / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
    print(f"PASS {len(results)} screen checks and {len(SLUGS)} PDFs")


if __name__ == "__main__":
    main()
