from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from playwright.sync_api import sync_playwright

server = ThreadingHTTPServer(("127.0.0.1",0), partial(SimpleHTTPRequestHandler,directory=Path(__file__).resolve().parents[1] / "examples" / "classroom-tools"))
Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as driver:
    browser = driver.chromium.launch(channel="chrome")
    for slug, field, invalid in [("group-maker","groups","24"),("duty-rotation","size","8"),("learning-paper","spacing","0"),("label-sheet","first","12")]:
        page = browser.new_page(viewport={"width":320,"height":320})
        page.goto(f"http://127.0.0.1:{server.server_port}/{slug}/",wait_until="networkidle")
        seen = []
        for i in range(24):
            page.keyboard.press("Tab")
            name = page.evaluate("document.activeElement.id || document.activeElement.type || document.activeElement.tagName")
            seen.append(name)
            if name=="print": break
        assert all(x in seen for x in (field,"submit","reset","print")), seen
        before = page.locator("#preview").inner_html()
        page.locator("#"+field).fill(invalid)
        page.locator("[type=submit]").press("Enter")
        assert page.locator("#"+field).input_value()==invalid
        assert page.locator("#preview").inner_html()==before and page.locator("#print").is_disabled()
        page.locator("[type=reset]").press("Enter")
        page.locator("#print:enabled").wait_for(timeout=2000)
        assert page.locator("#preview").inner_html() == before
        print("PASS",slug," > ".join(seen))
        page.close()
server.shutdown()

