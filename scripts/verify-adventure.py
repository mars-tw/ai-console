"""Exercise the built game offline with Playwright and a disposable browser profile.

Run "npm run build" first. Python Playwright and Chromium are optional test
dependencies. No installed profile, model, server, API key or network is used.
"""
import argparse
import json
import re
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
ORIGIN = "http://127.0.0.1:5177/"
HERO = "ac_rpg_hero_v1"
BATTLE = "ac_rpg_battle_v1"


def verify(dist, executable, screenshots, legacy_dist=None):
    assert legacy_dist != dist
    assert (dist / "index.html").is_file(), "Run npm run build first"
    errors = []
    scripts = set()
    fixtures = {
        "/api/health": {"ok": True},
        "/api/setup": {"ok": True, "connections": [], "local": {"models": [], "available": False},
                       "requirements": [], "tools": []},
        "/api/status": {"tools": {}},
        "/data/index.json": {"conversations": [], "tools": {}, "projects": [], "stats": {},
                             "generatedAt": "2026-01-01T00:00:00Z"},
    }

    def respond(route):
        req = route.request
        if not req.url.startswith(ORIGIN) or req.method != "GET":
            errors.append("Unexpected request " + req.method + " " + urlsplit(req.url).path)
            return route.abort()
        path = urlsplit(req.url).path
        if path.startswith(("/api/", "/data/")):
            return route.fulfill(json=fixtures.get(path, {"ok": True}))
        asset = (dist / (path.lstrip("/") or "index.html")).resolve()
        if not asset.is_relative_to(dist) or not asset.is_file():
            errors.append("Missing or invalid asset " + path)
            return route.fulfill(status=404)
        if asset.suffix == ".js":
            scripts.add(asset.name)
        return route.fulfill(path=str(asset))

    with sync_playwright() as pw, tempfile.TemporaryDirectory() as tmp:
        browser = pw.chromium.launch(executable_path=executable, args=["--disable-gpu", "--disable-background-networking"])
        context = browser.new_context(locale="zh-TW", viewport={"width": 1320, "height": 920},
                                      reduced_motion="reduce", service_workers="block")
        context.route("**/*", respond)
        page = context.new_page()
        page.set_default_timeout(12000)
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.add_init_script("""let seed = 6724
          Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
        """)
        page.goto(ORIGIN)
        page.get_by_role("button", name="⚔️ 冒險", exact=True).first.wait_for()
        assert not any(s.startswith("Adventure-") for s in scripts), "Game loaded on the home page"
        assert page.evaluate("key => localStorage.getItem(key)", HERO) is None

        game = page.locator('[data-game="ember-trails"]')
        main = game.locator(".ember-main")
        camp = game.locator(".ember-camp")
        start = main.locator(".ember-cta")

        def tab(key):
            game.locator('[data-tab="' + key + '"]').click()

        def button(label):
            return game.get_by_role("button", name=label, exact=True)

        def switch(label):
            page.get_by_role("button", name=label, exact=True).first.click()

        def state(key=HERO):
            return page.evaluate("k => JSON.parse(localStorage.getItem(k))", key)

        def shot(name):
            if screenshots:
                screenshots.mkdir(parents=True, exist_ok=True)
                page.mouse.move(0, 0)
                page.wait_for_timeout(250)
                game.screenshot(path=str(screenshots / (name + ".png")), animations="disabled")

        page.goto(ORIGIN + "?view=rpg")
        game.wait_for()
        assert any(s.startswith("Adventure-") for s in scripts)
        assert game.locator("[data-tab]").count() == 10
        assert game.locator(".ember-routes button").count() == 8
        for mode, count in [("地城", 5), ("野外", 8), ("遠征", 8)]:
            button(mode).click()
            routes = game.locator(".ember-routes button")
            assert routes.count() == count
            for i in reversed(range(count)):
                route = routes.nth(i)
                route.click()
                assert start.is_disabled() == (route.get_attribute("class") == "is-locked")
        assert game.locator(".ember-tier button").last.is_disabled()
        assert game.locator("svg").count() == 0
        game.locator(".ember-world").click()
        assert game.locator("[data-landmark]").count() == 8
        shot("world-map")
        game.locator("[data-landmark=forest]").click()
        button("追蹤這一章").click()
        assert state()["guild"]["tracked"] == "forest"
        game.locator("[data-travel=forest]").click()
        assert start.is_disabled()
        game.locator("[data-zone=meadow]").click()
        tab("hero")
        for path in ("faith", "ranged", "magic", "melee"):
            game.locator("[data-job=" + path + "]").click()
            assert state()["guild"]["path"] == path
        game.locator("[data-tactic=manual]").click()
        shot("hero-class")
        tab("skills")
        assert game.locator("[data-ability] [data-sheet=spells]").count() == 16
        assert game.locator("[data-train=cleave]").is_disabled()
        shot("adventure-skills")
        before = state()
        for lang in ("English", "繁體中文"):
            switch(lang)
            for ability in game.locator(".skill-select").all():
                if ability.get_attribute("aria-expanded") == "false":
                    ability.click()
                description = game.locator(".skill-info").inner_text()
                assert "MP" in description
                if lang == "English":
                    assert not re.search(r"[\u3400-\u9fff]", description), description
        assert state() == before, "Inspection spent points"
        for _ in range(3):
            game.locator("[data-train=slash]").click()
        assert state()["loadouts"][0]["skills"]["slash"] == 3
        assert game.locator("[data-ability=cleave]").get_attribute("data-locked") == "false"
        assert game.locator("[data-train]:enabled").count() == 0
        tab("hero")
        button("套用配點").click()
        assert sum(state()["loadouts"][0]["attrs"].values()) == 5
        tab("party")
        button("自動組隊").click()
        assert len(state()["party"]) == 3
        tab("gear")
        assert game.locator("[data-choose-slot]").count() == 8
        shot("adventure-gear")
        game.locator("[data-choose-slot=main]").click()
        before = state()
        game.locator(".gear-compare").first.click()
        assert game.locator(".gear-comparison [data-delta]").count() == 7
        assert state() == before
        button("鎖定").first.click()
        assert state()["bag"][0]["locked"]
        tab("trail")
        shot("adventure-map")
        button("自動喝藥").click()
        start.click()
        camp.wait_for()
        first_camp = state(BATTLE)["expedition"]
        assert first_camp["stage"] == 1 and first_camp["camp"]
        shot("adventure-camp")
        page.reload()
        camp.wait_for()
        assert state(BATTLE)["expedition"] == first_camp

        # A second window waits. It can safely take ownership once the first
        # window is no longer playing, and receives exactly the same camp.
        other = context.new_page()
        other.on("pageerror", lambda err: errors.append(str(err)))
        other.goto(ORIGIN + "?view=rpg")
        other.locator('[data-ownership="waiting"]').wait_for()
        assert not other.locator(".ember-camp").count()
        switch("📋 對話")
        other.locator(".ember-camp").wait_for()
        assert state(BATTLE)["expedition"] == first_camp
        other.close()
        switch("⚔️ 冒險")
        camp.wait_for()
        tab("hero")
        with page.expect_download() as download:
            button("匯出備份").click()
        backup = Path(tmp) / "hero.json"
        download.value.save_as(backup)
        contents = json.loads(backup.read_text(encoding="utf-8"))
        assert set(contents) == {"game", "version", "hero", "battle"}
        assert contents["hero"] == state()
        button("重置").click()
        button("清除存檔").click()
        start.wait_for()
        assert state()["kills"] == 0
        tab("hero")
        fresh = state()
        picker = game.locator("input[type=file]")
        picker.set_input_files({"name": "broken.json", "mimeType": "application/json", "buffer": b'{"bad":true}'})
        game.locator(".ember-save [role=alert]").wait_for()
        assert state() == fresh
        picker.set_input_files(backup)
        button("取消").click()
        assert state() == fresh
        picker.set_input_files(backup)
        button("確認還原").click()
        camp.wait_for()
        assert state(BATTLE)["expedition"] == first_camp
        game.locator("[data-choice=edge]").click()
        camp.wait_for()
        game.locator("[data-choice=oath]").click()
        game.locator(".ember-signal.threat").wait_for()
        assert state(BATTLE)["foes"][0]["chargeTarget"] == "hero"
        shot("screenshot-battle")
        page.keyboard.press("g")
        assert state(BATTLE)["guarding"]
        assert state(BATTLE)["artState"]["charge"] == 100
        page.keyboard.press("r")
        page.wait_for_function("() => !localStorage.ac_rpg_battle_v1 || JSON.parse(localStorage.ac_rpg_battle_v1).artState.charge < 100")
        game.locator(".ember-complete").wait_for(timeout=30000)
        report = state()["trails"]["last"]
        assert report["won"] and report["stars"] == 7 and report["tickets"] == 3
        button("返回地圖").click()
        assert game.locator(".ember-tier button").last.is_enabled()
        button("英雄").click()
        assert game.locator(".is-heroic").is_visible()
        button("普通").click()
        tab("journal")
        game.locator("[data-landmark=meadow]").click()
        before = state()
        game.locator("[data-claim=meadow]").click()
        assert state()["gold"] == before["gold"] + 55
        assert state()["guild"]["redeemed"] == ["meadow"]
        assert state()["guild"]["mastery"]["melee"] == 4
        page.reload()
        game.wait_for()
        tab("journal")
        game.locator("[data-landmark=meadow]").click()
        assert game.locator("[data-claim=meadow]").count() == 0
        assert state()["gold"] == before["gold"] + 55

        # Check that switching workbench pages hands off one battle exactly once.
        tab("hero")
        button("重置").click()
        button("清除存檔").click()
        button("自動戰鬥").click()
        start.click()
        game.locator(".ember-orders").wait_for()
        page.keyboard.press("f")
        assert state(BATTLE)["focus"] == state(BATTLE)["foes"][0]["uid"]
        scene = game.locator(".ember-scene canvas")
        # Pointer hit testing must reflect both the cropped desktop stage and
        # the full-height compact stage. The first meadow fight has a single slime.
        for width in (1320, 390):
            page.set_viewport_size(dict(width=width, height=920))
            scene.scroll_into_view_if_needed()
            page.wait_for_timeout(150)
            box = scene.bounding_box()
            zoom = box["width"] / 480
            point = dict(x=310 * zoom, y=190 * zoom - max(0, 270 * zoom - box["height"]) * .81)
            scene.click(position=point)
            assert not state(BATTLE).get("focus")
            scene.click(position=point)
            assert state(BATTLE)["focus"] == state(BATTLE)["foes"][0]["uid"]
        page.set_viewport_size(dict(width=1320, height=920))
        page.keyboard.press("g")
        assert state(BATTLE)["guarding"]
        page.keyboard.press("0")
        page.wait_for_function("""() => {
            const b = JSON.parse(localStorage.ac_rpg_battle_v1)
            return b.phase === 'input' && b.tick === 1
        }""")
        switch("📋 對話")
        page.wait_for_timeout(1500)
        assert state(BATTLE)["tick"] == 1
        switch("⚔️ 冒險")
        button("暫停").click()
        button("手動下令").click()
        switch("📋 對話")
        page.wait_for_timeout(1500)
        assert state(BATTLE)["tick"] == 1
        switch("⚔️ 冒險")
        button("繼續").click()
        switch("📋 對話")
        page.wait_for_function("() => JSON.parse(localStorage.ac_rpg_battle_v1).expedition.camp")
        paused = state(BATTLE)
        page.wait_for_timeout(1500)
        assert state(BATTLE) == paused
        switch("⚔️ 冒險")
        camp.wait_for()
        page.once("dialog", lambda dialog: dialog.accept())
        button("撤退").click()
        button("野外").click()
        start.click()
        switch("📋 對話")
        page.wait_for_function("() => JSON.parse(localStorage.ac_rpg_battle_v1).tick >= 2")
        switch("⚔️ 冒險")
        page.once("dialog", lambda dialog: dialog.accept())
        button("撤退").click()
        assert state(BATTLE) is None

        # A broken local save must survive a reload and remain recoverable.
        page.evaluate("key => localStorage.setItem(key, '{')", HERO)
        page.reload()
        game.locator(".ember-warning").wait_for()
        assert page.evaluate("key => localStorage.getItem(key)", HERO) == "{"
        picker.set_input_files(backup)
        button("確認還原").click()
        camp.wait_for()
        assert state(BATTLE)["expedition"] == first_camp
        page.once("dialog", lambda dialog: dialog.accept())
        button("撤退").click()

        keys = ["trail", "journal", "hero", "skills", "gear", "bag", "shop", "party", "gacha", "secret"]
        sizes = [(1280, 850), (1024, 720), (820, 820), (390, 844)]
        for language in ("繁體中文", "English"):
            switch(language)
            for width, height in sizes:
                page.set_viewport_size({"width": width, "height": height})
                for key in keys:
                    tab(key)
                    assert game.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), (language, key, width)
                    if language == "English":
                        assert not re.search(r"[\u3400-\u9fff]", game.inner_text()), (key, width)
        # Decode the complete shipped set, including artwork for locked routes.
        sheets = sorted((dist / "office/illustrated").glob("*.webp"))
        assert len(sheets) >= 23
        results = page.evaluate("""async paths => {
          const dimensions = {}
          for (const path of paths) {
            const image = new Image()
            image.src = path
            await image.decode()
            dimensions[path] = [image.naturalWidth, image.naturalHeight]
          }
          return dimensions
        }""", ["/office/illustrated/" + f.name for f in sheets])
        for path, (w, h) in results.items():
            assert w >= 1200 and h >= 700, (path, w, h)
        context.close()
        if legacy_dist:
            # Exercise the actual previous app's exporter, then select the file
            # in a brand new user profile. Never read the installed user's save.
            current_dist = dist
            for dist in (legacy_dist, current_dist):
                assert (dist / "index.html").is_file()
                previous = dist == legacy_dist
                context = browser.new_context(locale="zh-TW", reduced_motion="reduce", service_workers="block")
                context.route("**/*", respond)
                page = context.new_page()
                page.on("pageerror", lambda err: errors.append(str(err)))
                page.set_default_timeout(12000)
                page.add_init_script("let seed = 6724; Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296")
                page.goto(ORIGIN + "?view=rpg")
                game = page.locator("[data-game=ember-trails]")
                camp = game.locator(".ember-camp")
                tab("hero")
                if previous:
                    button("套用配點").click()
                    tab("party")
                    button("自動組隊").click()
                    tab("bag")
                    button("鎖定").first.click()
                    tab("trail")
                    game.locator(".ember-main .ember-cta").click()
                    camp.wait_for()
                    tab("hero")
                    with page.expect_download() as download:
                        button("匯出備份").click()
                    old = Path(tmp) / "previous.json"
                    download.value.save_as(old)
                    payload = json.loads(old.read_bytes())
                    assert "artState" not in payload["battle"]
                    assert payload["hero"]["bag"][0]["locked"] and len(payload["hero"]["party"]) == 3
                else:
                    game.locator("input[type=file]").set_input_files(old)
                    button("確認還原").click()
                    camp.wait_for()
                    page.reload()
                    camp.wait_for()
                    for key in ("loadouts", "active", "bag", "level", "xp", "party", "gold", "potions", "kills"):
                        assert payload["hero"][key] == state()[key], key
                    assert state(BATTLE)["expedition"] == payload["battle"]["expedition"]
                    assert state(BATTLE)["tick"] == payload["battle"]["tick"]
                    game.locator("[data-choice=edge]").click()
                    camp.wait_for()
                    assert state(BATTLE)["expedition"]["stage"] == 2
                context.close()
        browser.close()
        assert not errors, errors
        print(json.dumps({"careers": 4, "skills": 16, "mapLandmarks": 8, "pointerFocus": True, "artSheets": len(results), "questClaim": True, "signature": True, "gearPreview": True, "tiers": 2, "zones": 8, "dungeons": 5, "firstClear": report["won"],
                          "backup": True, "legacyMigration": bool(legacy_dist), "background": True, "windowHandoff": True, "viewsChecked": len(keys) * len(sizes) * 2}))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--dist", type=Path, default=ROOT / "dist")
    cli.add_argument("--browser", help="Chromium executable, otherwise use Playwright's default")
    cli.add_argument("--screenshots", type=Path, help="Optional directory for fixture-only screenshots")
    cli.add_argument("--legacy-dist", type=Path, help="Optional v1.10.1 dist for a cross-version save test")
    args = cli.parse_args()
    verify(args.dist.resolve(), args.browser, args.screenshots, args.legacy_dist.resolve() if args.legacy_dist else None)
