"""Optional UI regression check. Uses isolated servers and a disposable database.

Install playwright and its Chromium, or set CHROMIUM_PATH to an installed browser.
Run from the repository root: python scripts/check_browser.py
"""
import math
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_server(url):
    for _ in range(100):
        try:
            urllib.request.urlopen(url, timeout=1).close()
            return
        except OSError:
            time.sleep(.1)
    raise RuntimeError(f"Test server did not start: {url}")


def run():
    screenshots = ROOT / "tmp" / "browser-check"
    screenshots.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as directory:
        api_port, ui_port = free_port(), free_port()
        api_url, ui_url = f"http://127.0.0.1:{api_port}", f"http://127.0.0.1:{ui_port}"
        env = os.environ | {"DATABASE_PATH": str(Path(directory) / "test.db")}
        backend = subprocess.Popen([sys.executable, "-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", str(api_port)], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        frontend = subprocess.Popen([shutil.which("node"), "frontend/scripts/serve.mjs"], cwd=ROOT, env=os.environ | {"PORT": str(ui_port)}, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            wait_server(api_url + "/health")
            wait_server(ui_url)
            with sync_playwright() as playwright:
                bundled = Path(playwright.chromium.executable_path)
                executable = os.environ.get("CHROMIUM_PATH") or (str(bundled) if bundled.exists() else shutil.which("chromium"))
                browser = playwright.chromium.launch(headless=True, executable_path=executable, args=["--no-sandbox"])
                page = browser.new_page(viewport={"width": 1440, "height": 1100})
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(ui_url)
                page.locator("#connection-button").click()
                page.locator("#server-input").fill(api_url)
                page.get_by_role("button", name="Подключиться", exact=True).click()
                page.get_by_role('button', name='Регистрация', exact=True).click()
                page.locator('#auth-username').fill('browser_test')
                page.locator('#auth-password').fill('Browser-test-password-123')
                page.locator('#auth-confirm').fill('Browser-test-password-123')
                page.locator('#auth-remember').check()
                page.locator('#auth-submit').click()
                page.locator("#profile-name").fill("Александр")
                from io import BytesIO
                from PIL import Image
                sample = BytesIO()
                Image.new("RGB",(360,250),"#7de4ce").save(sample,"PNG")
                page.locator("#avatar-file").set_input_files({
                    "name":"demo.png","mimeType":"image/png","buffer":sample.getvalue()})
                expect(page.locator("#photo-preview img")).to_be_visible()
                page.locator("#profile-goal").click()
                page.wait_for_timeout(300)
                page.screenshot(path=str(screenshots / "picker.png"))
                page.keyboard.press("Escape")
                page.locator("#profile-age").fill("30")
                page.locator("#profile-height").fill("180")
                page.locator("#profile-weight").fill("80")
                page.locator("#profile-target").fill("2200")
                page.get_by_role("button", name="Сохранить профиль", exact=True).click()
                expect(page.locator("#diary")).to_be_visible()
                expect(page.locator("#ring-value")).to_have_text("0")
                expect(page.locator("#profile-shortcut img")).to_be_visible()
                page.locator("#nav-switch").click()
                expect(page.locator("#sidebar")).to_be_hidden()
                page.reload()
                expect(page.locator("#nav-switch")).to_have_attribute("aria-expanded","false")
                expect(page.locator("#profile-shortcut img")).to_be_visible()
                page.locator("#nav-switch").click()
                expect(page.locator("#sidebar")).to_be_visible()
                tap=page.locator("#tap-ring")
                tap.click()
                expect(page.locator("#tap-value")).to_have_text("100")
                tap.evaluate("(button) => {for(let i=0;i<50;i++) button.click()}")
                expect(page.locator("#tap-lap")).to_contain_text("Круг 3")
                expect(page.locator("#consumed-detail")).to_have_text("0")
                page.screenshot(path=str(screenshots / "taps.png"))
                expect(tap).not_to_have_class("playing", timeout=5000)
                expect(page.locator("#ring-value")).to_have_text("0")
                # Whole-portion input exercises the real UI and server.
                page.locator("#add-entry").click()
                page.get_by_role("button", name="Быстрая запись", exact=True).click()
                values = {"name": "Тестовый рацион", "calories": "2600", "protein": "120", "fat": "80", "carbs": "250"}
                for key, value in values.items():
                    page.locator(f'#manual-fields input[name="{key}"]').fill(value)
                page.locator("#food-submit").click()
                expect(page.locator("#food-dialog")).not_to_be_visible()
                expect(page.locator("#ring-stage")).to_have_class("ring-stage over")
                expect(page.locator("#ring-value")).to_have_text("2\xa0600")
                assert 18 < float(page.locator("#calorie-overflow").get_attribute("stroke-dasharray").split()[0]) < 19
                page.screenshot(path=str(screenshots / "overflow.png"), full_page=True)
                # A real pointer click on the protein arc, not a synthetic event.
                page.locator("#mode-nutrients").click()
                expect(page.locator("#nutrient-details")).to_be_visible()
                page.locator('#nutrient-arcs [data-nutrient="protein"]').press("Enter")
                expect(page.locator("#ring-eyebrow")).to_have_text("Белки")
                expect(page.locator("#ring-value")).to_have_text("120")
                expect(page.locator("#tap-ring")).to_be_hidden()
                # Deselect via keyboard, then verify an actual hit on the ring.
                page.locator('#nutrient-arcs [data-nutrient="protein"]').press("Enter")
                svg = page.locator("#nutrition-ring").bounding_box()
                angle = math.radians((480 / 2200 * 360) / 2)
                page.mouse.click(svg["x"] + svg["width"] * (180 + 142 * math.sin(angle)) / 360,
                                 svg["y"] + svg["height"] * (180 - 142 * math.cos(angle)) / 360)
                expect(page.locator('#nutrient-arcs [data-nutrient="protein"]')).to_have_attribute("aria-pressed", "true")
                expect(page.locator("#ring-value")).to_have_text("120")
                page.screenshot(path=str(screenshots / "nutrients.png"), full_page=True)
                page.locator('#nutrient-legend [data-nutrient="fat"]').click()
                expect(page.locator("#ring-eyebrow")).to_have_text("Жиры")
                expect(page.locator("#ring-value")).to_have_text("80")
                page.locator("#mode-calories").click()
                # Exercise is subtracted once: 2600 - 500 = 2100 against target 2200.
                page.locator("#add-activity").click()
                page.locator("#activity-kind").select_option("workout")
                page.locator("#activity-name").fill("Вечерняя тренировка")
                page.locator("#activity-calories").fill("500")
                page.locator("#activity-minutes").fill("60")
                page.get_by_role("button", name="Сохранить активность", exact=True).click()
                expect(page.locator("#activity-dialog")).not_to_be_visible()
                expect(page.locator("#remaining-value")).to_contain_text("100")
                expect(page.locator("#calorie-overflow")).to_have_attribute("stroke-dasharray", "0 100")
                expect(page.locator("#burned-detail")).to_have_text("500")
                expect(page.locator("#ring-value")).to_have_text("2\xa0100")
                expect(page.locator("#ring-denominator")).to_have_text("из 2\xa0200 ккал")
                expect(page.locator("#consumed-detail")).to_have_text("2\xa0600")
                page.locator("#complete-day").click()
                expect(page.locator("#day-status")).to_have_text("День заполнен и учтён в статистике")
                # Editing activity reopens a completed day.
                page.locator("[data-edit-activity]").click()
                page.locator("#activity-calories").fill("300")
                page.get_by_role("button", name="Сохранить активность", exact=True).click()
                expect(page.locator("#day-status")).to_have_text("Дневник ещё заполняется")
                expect(page.locator("#remaining-label")).to_have_text("Выше дневной цели")
                expect(page.locator("#remaining-value")).to_contain_text("100")
                # Activity persists through reload and history navigation.
                page.reload()
                expect(page.locator("#burned-detail")).to_have_text("300")
                expect(page.locator("#ring-value")).to_have_text("2\xa0300")
                page.locator("#complete-day").click()
                page.locator('[data-tab="statistics"]').click()
                expect(page.locator("#statistics-content")).to_contain_text("300")
                page.locator('[data-tab="diary"]').click()
                page.screenshot(path=str(screenshots / "desktop.png"), full_page=True)
                page.set_viewport_size({"width": 390, "height": 844})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "Mobile page overflows horizontally"
                page.locator("#mode-nutrients").click()
                page.locator('#nutrient-legend [data-nutrient="carbs"]').click()
                expect(page.locator("#ring-value")).to_have_text("250")
                page.screenshot(path=str(screenshots / "mobile.png"), full_page=True)
                page.set_viewport_size({"width": 320, "height": 720})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "320px layout overflows"
                # Reduced motion must suppress both CSS transitions and numeric tweening.
                page.emulate_media(reduced_motion="reduce")
                page.locator("#mode-calories").click()
                expect(page.locator("#ring-value")).to_have_text("2\xa0300")
                assert page.locator("#calorie-progress").evaluate("el => getComputedStyle(el).transitionDuration") == "0s"
                page.set_viewport_size({"width": 1280, "height": 900})
                page.locator('#add-entry').click()
                page.locator('[data-query="Борщ"]').click()
                page.locator('.search-result').filter(has_text='Борщ классический').first.click()
                page.locator('#star').click()
                expect(page.locator('#star')).to_contain_text('В избранном')
                page.locator('#part').click()
                page.locator('#dish').fill('Домашний борщ')
                page.locator('#cook').click()
                expect(page.locator('#selected-product')).to_contain_text('Домашний борщ')
                page.locator('#food-dialog [data-close]').click()
                page.locator('#add-activity').click()
                page.locator('#activity-kind').select_option('workout')
                page.locator('#sport').select_option(label='Бег трусцой')
                page.locator('#activity-minutes').fill('30')
                expect(page.locator('#walk-estimate')).to_contain_text('260')
                page.locator('#activity-form button[type=submit]').click()
                expect(page.locator('#ring-value')).to_have_text('2\xa0040')
                page.locator('[data-tab="profile"]').click()
                page.locator('#kg').fill('80')
                page.locator('#weigh').click()
                expect(page.locator('#history svg')).to_be_visible()
                page.locator('[data-tab="statistics"]').click()
                expect(page.locator('#report svg').first).to_be_visible()
                page.screenshot(path=str(screenshots / "statistics.png"), full_page=True)
                with page.expect_download() as downloaded:
                    page.locator('#excel').click()
                assert downloaded.value.suggested_filename.endswith(".xlsx")
                import zipfile
                assert zipfile.is_zipfile(downloaded.value.path())
                # Fill a throwaway account through the API. No real diary data is used.
                from datetime import date, timedelta
                import json
                auth = page.evaluate("JSON.parse(localStorage.getItem('nutrition.auth.'+encodeURIComponent(" + json.dumps(api_url) + ")))")
                headers={"Authorization":"Bearer "+auth["token"]}
                for i in range(1,31):
                    day=(date.today()-timedelta(days=i)).isoformat()
                    response=page.request.post(api_url+'/api/entries', headers=headers, data=dict(
                        date=day,meal="lunch",name="Демо за день",calories=1800+(i*137)%600,
                        protein=90+i%11,fat=55+i%15,carbs=220+i%19))
                    assert response.ok
                    assert page.request.put(api_url+'/api/days/'+day+'/status',headers=headers,data={"complete":True}).ok
                    if i>=7:
                        assert page.request.put(api_url+'/api/notes/'+day, headers=headers,
                            data={"sleep":6+i%3,"stress":1+i%10,"tags":["calm"]}).ok
                    if i%2==0:
                        assert page.request.put(api_url+f'/api/weight/{day}?kg={80+i/10}&goal=78',headers=headers).ok
                page.locator('[data-tab="diary"]').click()
                page.locator('[data-tab="statistics"]').click()
                expect(page.locator('#report svg')).to_have_count(3 if date.today().day>1 else 1)
                expect(page.locator("#monthCaption .calendar")).to_be_visible()
                page.locator("#seven").click()
                expect(page.locator("#report svg")).to_have_count(3)
                page.wait_for_timeout(650)
                page.screenshot(path=str(screenshots / "week.png"), full_page=True)
                expect(page.locator("#report .level").first).to_be_visible()
                point = page.locator("#report .plot").nth(1).locator(".point").first
                point.hover()
                expect(page.locator("#graph-tip")).to_contain_text("Жиры")
                expect(page.locator("#graph-tip")).to_contain_text(" г")
                page.screenshot(path=str(screenshots / "tooltip.png"))
                graph=page.locator("#report .weight-chart")
                actual=graph.locator('polyline[data-curve="kg"]')
                rolling=graph.locator('polyline[data-curve="rolling"]')
                expect(actual).to_be_visible()
                expect(rolling).to_be_hidden()
                graph.locator('[data-weight-view="rolling"]').click()
                expect(actual).to_be_hidden()
                expect(rolling).to_be_visible()
                graph.locator('[data-weight-view="both"]').click()
                expect(actual).to_be_visible()
                expect(rolling).to_be_visible()
                expect(graph.locator('i[data-curve="rolling"]').first).to_be_hidden()
                page.locator("#factor").select_option("weekday")
                expect(page.locator("#relation .mean-row").first).to_be_visible()
                page.locator("#compare-box summary").click()
                page.locator("#compare-now").click()
                expect(page.locator("#difference table")).to_be_visible()
                page.locator("#relation").scroll_into_view_if_needed()
                page.screenshot(path=str(screenshots / "insights.png"))
                page.locator('[data-tab="diary"]').click()
                page.emulate_media(reduced_motion="no-preference")
                page.locator("#note-edit").click()
                page.locator('[data-tag="calm"]').click()
                page.locator('[data-tag="walk"]').click()
                page.locator("#score-sleep").fill("7.5")
                page.locator("#score-stress").select_option("6")
                page.locator("#note-text").fill("Прогулка у реки")
                page.locator("#note-save").click()
                expect(page.locator("#note-saved")).to_contain_text("Прогулка у реки")
                expect(page.locator("#week .chosen")).to_have_attribute("data-noted","true")
                before = page.locator('#day').input_value()
                page.locator("#week button").nth(2).click()
                expect(page.locator('#note-saved')).to_have_text("")
                expect(page.locator("#week .chosen")).not_to_have_attribute("data-date",before)
                page.locator(f'#week button:not(.leaving)[data-date="{before}"]').click()
                expect(page.locator("#note-saved")).to_contain_text("Спокойствие")
                page.reload()
                expect(page.locator("#note-saved")).to_contain_text("Прогулка у реки")
                page.locator("#note-edit").click()
                expect(page.locator("#score-sleep")).to_have_value("7.5")
                expect(page.locator("#score-stress")).to_have_value("6")
                page.locator('#note-text').scroll_into_view_if_needed()
                page.screenshot(path=str(screenshots / "journal.png"))
                page.locator("#note-cancel").click()
                page.locator("#add-entry").click()
                page.locator('[data-query="Котлеты"]').click()
                expect(page.locator(".search-result").first).to_contain_text("Котлет")
                page.wait_for_timeout(500)
                page.screenshot(path=str(screenshots / "catalog.png"))
                page.locator(".search-result").first.click()
                page.locator("#unit").select_option("шт.")
                page.locator("#unit-size").fill("85")
                page.locator("#qty").fill("2")
                expect(page.locator("#portion-grams")).to_have_value("170")
                meal=page.locator("#food-meal").input_value()
                count=page.locator("[data-delete]").count()
                page.locator("#food-submit").click()
                expect(page.locator("[data-delete]")).to_have_count(count+1)
                page.locator("#templates summary").click()
                page.locator("#template-meal").select_option(meal)
                page.locator("#template-name").fill("Перед парами")
                page.locator("#template-save").click()
                expect(page.locator("#template-list [data-apply]")).to_be_visible()
                page.locator("[data-delete]").last.click()
                page.locator("#undo-box button").click()
                expect(page.locator("[data-delete]")).to_have_count(count+1)
                assert not errors, errors
                browser.close()
                print("Browser check passed: calorie overflow, pointer/keyboard macro selection, activity create/edit, persistence, statistics, 390px/320px layouts, reduced motion; no page errors.")
        finally:
            for process in [backend, frontend]:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


if __name__ == "__main__":
    run()
