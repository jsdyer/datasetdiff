"""Exercise the built starter at a project subpath in Chromium."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import shutil
import tempfile
import threading
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def main():
    screenshots = ROOT / "browser-checks"
    screenshots.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as temporary:
        shutil.copytree(ROOT / "dist", Path(temporary) / "example-tool")
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(QuietHandler, directory=temporary))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
                page = browser.new_page(viewport={"width": 1280, "height": 1000})
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(f"http://127.0.0.1:{server.server_port}/example-tool/")
                page.locator("#bridge-editions").click()
                page.locator("#compare").click()
                page.locator("#results").wait_for()
                page.get_by_text("1–4 of 4", exact=True).wait_for()
                assert page.locator("#swap").is_hidden()
                page.locator("#stats .added").click()
                expect(page.locator("#no-edits")).to_contain_text("No changes match")
                page.locator("#clear-filters").click()
                expect(page.locator("#range")).to_have_text("1–4 of 4")
                page.locator("#toggle-rows").click()
                expect(page.locator("#entries details[open]")).to_have_count(0)
                page.locator("#toggle-rows").click()
                expect(page.locator("#entries details[open]")).to_have_count(4)
                page.locator("#kind").select_option("changed")
                assert '"2"' in page.locator("#entries details[open]").first.inner_text()
                assert page.locator("#entries .proof-links").count() == 4
                for bridge in ("ann002","ann003","ann006","ann009"):
                    url = "https://coolcode.ca/evidencelab/?example="+bridge+"&page=2#proof"
                    assert page.locator("#entries a[href='"+url+"']").count() == 1
                assert page.locator("#entries a[href$='#page=3']").count() == 4
                assert "three rows" in page.locator("#entries").inner_text()
                assert "Chute Bridge" in page.locator("#entries").inner_text()
                page.locator("#review summary").click()
                assert "ANN001" in page.locator("#review details").inner_text()
                with page.expect_download() as download:
                    page.locator("#json").click()
                assert download.value.suggested_filename == "dataset-diff.json"
                page.locator("#old-file").set_input_files({"name":"earlier.csv","mimeType":"text/csv","buffer":b"id,status\n1,open\n1,duplicate"})
                page.locator("#new-file").set_input_files({"name":"later.csv","mimeType":"text/csv","buffer":b"id,status\n1,closed"})
                page.locator("#review.problem").wait_for()
                assert "repeats ID" in page.locator("#review").inner_text()
                assert page.locator("#compare").is_disabled()
                assert page.locator("#review pre").count() == 2
                assert not page.locator("#results").is_visible()
                page.locator("#clear").click()
                assert page.locator("#compare").is_disabled()
                page.set_viewport_size({"width": 320, "height": 844})
                requests = []
                page.on("request",lambda req: requests.append(req.url))
                page.locator("#old-file").set_input_files({"name":"mine.tsv","mimeType":"text/tab-separated-values","buffer":b"id\tlevel\tv\nANN002\t1\t3\nANN002\t2\t5"})
                page.locator("#new-file").set_input_files({"name":"private.csv","mimeType":"text/csv","buffer":b"code,level,v\nANN002,1,2\nANN002,2,5"})
                page.locator("#swap").click()
                expect(page.locator("#new-name")).to_have_text("mine.tsv")
                page.locator("#swap").click()
                expect(page.locator("#old-name")).to_have_text("mine.tsv")
                page.locator("#pair").click()
                page.locator("#mapped button").wait_for()
                page.locator("#key").select_option("property:id")
                page.locator("#review.problem").wait_for()
                assert "TSV" in page.locator("#old-meta").inner_text()
                assert "id" in page.locator("#mapped").inner_text()
                page.locator("#second").select_option("property:level")
                page.locator("#compare").click()
                page.get_by_text("1–1 of 1", exact=True).wait_for()
                assert page.locator("#entries a").count()==0
                assert not any("ANN002" in url or "private" in url for url in requests)
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                with page.expect_download() as mapped:
                    page.locator("#json").click()
                report = json.loads(Path(mapped.value.path()).read_text())
                assert report["headerPairs"] == [["id","code"]]
                assert report["changes"][0]["id"] == ["ANN002","1"]
                page.locator("#clear").click()
                for side, year in (("old",2020),("new",2023)):
                    page.locator("#"+side+"-file").set_input_files(
                        ROOT / "web/inspections" / f"Annapolis-Level-1-{year}.csv")
                page.locator("#compare").click()
                page.get_by_text("1–4 of 4",exact=True).wait_for()
                assert page.locator("#entries a").count()==0
                page.locator("#clear").click()
                page.set_viewport_size({"width":1280, "height":1000})
                for side, x in (("old", -63), ("new", -64)):
                    feature = {"type": "Feature", "id": "a", "properties": {"name": "Harbour"},
                               "geometry": {"type": "Point", "coordinates": [x, 44]}}
                    dataset = json.dumps({"type": "FeatureCollection", "features": [feature]}).encode()
                    page.locator("#" + side + "-file").set_input_files(
                        {"name": side + ".geojson", "mimeType": "application/geo+json", "buffer": dataset})
                page.locator("#compare").click()
                page.get_by_text('"a"', exact=True).click()
                assert "Feature · geometry" in page.locator("details[open]").inner_text()
                with page.expect_download() as geo_download:
                    page.locator("#csv").click()
                assert '"geometry"' in Path(geo_download.value.path()).read_text()
                page.locator("#clear").click()
                page.locator("#bridge-editions").click()
                page.locator("#compare").click()
                page.locator("#entries details").first.wait_for()
                page.screenshot(path=str(screenshots / "desktop.png"), full_page=True)
                page.set_viewport_size({"width": 390, "height": 844})
                overflow = page.evaluate("""
                    [...document.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > innerWidth + 1)
                      .map(el => [el.tagName, el.id, el.className, Math.round(el.getBoundingClientRect().right)])
                """)
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), overflow
                page.screenshot(path=str(screenshots / "mobile.png"), full_page=True)
                page.set_viewport_size({"width":320, "height":844})
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                assert page.locator("#entries .proof-links").count() == 4
                page.goto(f"http://127.0.0.1:{server.server_port}/example-tool/?example=bike-racks")
                page.locator("#review").wait_for()
                assert page.locator("#key").input_value()=="property:ID"
                assert "4 of 4" in page.inner_text("#review")
                page.select_option("#key","property:_id")
                page.locator("#accept-key").wait_for()
                assert page.is_disabled("#compare")
                assert "4 of 4" in page.inner_text("#review")
                page.locator("#accept-key").check()
                assert page.is_enabled("#compare")
                page.click("#try-alternative")
                page.click("#compare")
                page.wait_for_selector("#toggle-export")
                assert "3 matched records differ" in page.inner_text("#result-review")
                assert page.locator("#entries details").count()==4
                page.locator("#field-filter").select_option(label="status (1)")
                expect(page.locator("#range")).to_have_text("1–1 of 1")
                expect(page.locator("#entries details[open] .highlight")).to_contain_text("status")
                assert page.locator("#kind").input_value()=="changed"
                with page.expect_download() as all_records:
                    page.click("#json")
                assert len(json.loads(Path(all_records.value.path()).read_text())["changes"]) == 4
                page.click("#toggle-export")
                page.get_by_text("1–1 of 1",exact=True).wait_for()
                assert "BP-B" in page.inner_text("#entries")
                assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
                with page.expect_download() as demo_download:
                    page.click("#json")
                demo=json.loads(Path(demo_download.value.path()).read_text())
                assert demo["ignoredExportFields"]==["_id"]
                assert [x["field"] for x in demo["changes"][0]["fields"]]==["status"]
                page.click("#toggle-export")
                page.get_by_text("1–4 of 4",exact=True).wait_for()
                page.click("#clear")
                page.locator("#old-file").set_input_files({"name":"old.csv","mimeType":"text/csv","buffer":b"id,status"})
                rows = "id,status" + "".join(f"\n{i},new" for i in range(30))
                page.locator("#new-file").set_input_files({"name":"new.csv","mimeType":"text/csv","buffer":rows.encode()})
                page.locator("#key").select_option("property:id")
                page.click("#compare")
                expect(page.locator("#range")).to_have_text("1–25 of 30")
                page.click("#next")
                expect(page.locator("#range")).to_have_text("26–30 of 30")
                expect(page.locator("#entries summary").first).to_be_focused()
                assert not errors, errors
                browser.close()
            print("Browser checks passed: CSV, GeoJSON geometry, validation, exports and mobile layout")
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
