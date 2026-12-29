"""Run the built office offline with disposable Chromium storage.

Use npm run build first, then python scripts/verify-office.py. All API results
are sample records. Every non-GET request and non-local URL fails this check.
"""
import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
ORIGIN = "http://127.0.0.1:5187/"
SEATS = ("kimi", "claude", "codex", "grok", "qwen", "cursor", "gemini")
SAMPLE_TASK = "確認開發版本的啟動流程"


def snapshot():
    now = datetime.now(timezone.utc).isoformat()
    states = ("active", "idle", "active", "idle", "idle", "unknown", "rate_limited")
    tools = {k: dict(label=k, role="", last_active="09:48", status=s, rate_limited=s == "rate_limited")
             for k, s in zip(SEATS, states)}
    tasks = []
    for i, (tool, task) in enumerate((("codex", SAMPLE_TASK), ("kimi", "整理本週發行說明"),
                                      ("grok", "確認測試畫面"))):
        running = i < 2
        evidence = dict(process="verified" if running else "unknown", reason="fixture",
                        terminal=None, terminalReason="")
        tasks.append(dict(id=f"sample-{i}", tool=tool, task=task, started=now, log="", mode="headless",
                          state="running" if running else "waiting", runtimePhase="running" if running else "idle",
                          taskOutcome="unknown", providerOutcome="unknown", cancelOrderPending=False,
                          evidence=evidence, origin="registry", source="registry",
                          receiptId=None, outcome="unknown", observedAt=now))
    next_steps = (("新進同事手冊", "核對第一天的設備與帳號清單"), ("產品介面", "檢查手機畫面上的選單"),
                  ("工作室門牌", "補齊桌面與手機照片"))
    projects = [dict(project_id=f"sample{i}", title=title, updated_by="codex", updated_at=now,
                     status="active", needs_handoff=i % 2 == 0, next_step=step)
                for i, (title, step) in enumerate(next_steps)]
    sources = {k: dict(state="ready") for k in ("registry", "projects", "runtimeSessions")}
    return dict(ok=True, schemaVersion=1, checkedAt=now, coverage="sample", validForMs=15000,
                taskDataAvailable=True, sources=sources, tools=tools, projects=projects,
                dispatches=tasks, runtimeSessions=[])


def verify(dist, executable, screenshots):
    assert (dist / "index.html").is_file(), "Run npm run build first"
    errors = []
    offline = False
    scripts, images = set(), set()
    fixtures = {
        "/api/health": {"ok": True},
        "/api/setup": {"ok": True, "connections": [], "local": {"models": [], "available": False},
                       "requirements": [], "tools": []},
        "/api/status": {"tools": {}},
        "/api/dispatches": {"ok": True, "dispatches": []},
        "/api/schedules": {"ok": True, "jobs": []},
        "/api/devspace/status": {"ok": True, "installed": True, "configured": True, "allowedRoots": [],
                                 "service": {"running": True, "managed": False}, "daemon": {"running": False},
                                 "targets": [], "models": []},
        "/data/index.json": {"conversations": [], "tools": {}, "projects": [], "stats": {},
                             "generatedAt": "2026-01-01T00:00:00Z"},
    }

    def respond(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(ORIGIN) or req.method != "GET":
            errors.append("Unexpected request " + req.method + " " + path)
            return route.abort()
        if path == "/api/work-state":
            if offline:
                return route.fulfill(status=503, json={"ok": False})
            return route.fulfill(json=snapshot())
        if path.startswith(("/api/", "/data/")):
            return route.fulfill(json=fixtures.get(path, {"ok": True}))
        asset = (dist / (path.lstrip("/") or "index.html")).resolve()
        if not asset.is_relative_to(dist) or not asset.is_file():
            errors.append("Missing or invalid asset " + path)
            return route.fulfill(status=404)
        if asset.suffix == ".js":
            scripts.add(asset.name)
        if asset.suffix == ".webp":
            images.add(asset.name)
        return route.fulfill(path=str(asset))

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=executable, args=["--disable-gpu", "--disable-background-networking"])
        context = browser.new_context(locale="zh-TW", viewport={"width": 1320, "height": 1050},
                                      reduced_motion="reduce", service_workers="block")
        context.route("**/*", respond)
        page = context.new_page()
        page.set_default_timeout(10000)
        page.on("pageerror", lambda err: errors.append(str(err)))
        studio = page.locator("[data-studio]")
        brief = studio.locator("#studio-draft")

        def pane(name):
            studio.locator(f"[data-pane={name}]").click()

        def button(label):
            return studio.get_by_role("button", name=label, exact=True)

        def ready():
            studio.locator("[data-room-image=ready]").wait_for()
            studio.locator("[data-seat=codex][data-presence=running]").wait_for()

        def shot(name):
            if screenshots:
                screenshots.mkdir(parents=True, exist_ok=True)
                page.mouse.move(0, 0)
                studio.evaluate("el => {el.scrollTop=0}")
                page.wait_for_timeout(250)
                studio.screenshot(path=str(screenshots / (name + ".png")), animations="disabled")

        page.goto(ORIGIN + "?view=workbench")
        ready()
        assert studio.locator("[data-seat]").count() == 7
        assert studio.locator("svg").count() == 0
        assert not any(s.startswith("Adventure-") for s in scripts)
        assert studio.locator("[data-person=grok] small").inner_text().strip() == "等待操作"
        assert studio.locator("[data-person=gemini] small").inner_text().strip() == "額度受限"
        assert {"studio.webp", "team.webp", "profiles.webp"} <= images
        shot("screenshot-office")
        studio.locator(".room-wall").click()
        field = studio.locator(".planner-input textarea")
        remember = studio.locator(".planner-storage input")
        key = "ac.office.todos.v1"
        field.fill("整理手冊插圖")
        field.press("Enter")
        assert studio.locator("[data-todo]").count() == 1
        assert page.evaluate("key=>localStorage.getItem(key)", key) is None
        pane("projects")
        studio.locator(".studio-projects article").first.get_by_text("加入待辦", exact=True).click()
        assert studio.locator("[data-todo]").count() == 2
        studio.locator("[data-todo]").last.get_by_text("排優先", exact=True).click()
        assert "新進同事手冊" in studio.locator("[data-todo]").first.inner_text()
        studio.locator("[data-todo]").last.locator("input").check()
        assert studio.locator("[data-done=true]").count() == 1
        remember.check()
        assert len(json.loads(page.evaluate("key=>localStorage.getItem(key)", key))) == 2
        page.reload()
        ready()
        pane("todos")
        assert studio.locator("[data-done=true]").count() == 1
        remember.uncheck()
        assert page.evaluate("key=>localStorage.getItem(key)", key) is None
        button("交接摘要加入草稿 ↘").click()
        assert brief.input_value().startswith("[優先] 新進同事手冊")
        assert "[完成] 整理手冊插圖" in brief.input_value()
        shot("office-todos")
        button("隱藏內容").click()
        assert "整理手冊插圖" not in studio.inner_text()
        button("顯示內容").click()
        studio.locator("[data-todo]").last.get_by_text("編輯", exact=True).click()
        field.fill("檢查封面")
        button("儲存修改").click()
        assert "檢查封面" in studio.locator("[data-todo]").last.inner_text()
        studio.locator("[data-todo]").last.get_by_text("移除", exact=True).click()
        button("確認移除").click()
        assert studio.locator("[data-todo]").count() == 1
        page.reload()
        ready()
        pane("todos")
        assert studio.locator("[data-todo]").count() == 0
        assert not brief.input_value()
        pane("floor")
        for key in SEATS:
            seat = studio.locator(f"[data-seat={key}]")
            seat.click()
            assert seat.get_attribute("aria-pressed") == "true"
        studio.locator("[data-seat=codex]").click()
        button("加入草稿").click()
        assert brief.input_value() == SAMPLE_TASK
        button("加入草稿").click()
        assert brief.input_value() == SAMPLE_TASK
        studio.locator(".studio-shortcuts button").filter(has_text="需要查看").click()
        assert studio.locator(".studio-record").count() == 1
        assert studio.locator(".studio-record").get_attribute("data-state") == "waiting"
        pane("floor")
        studio.locator(".room-board").click()
        button("待交接").click()
        assert studio.locator(".studio-projects article").count() == 2
        query = studio.locator("input[type=search]")
        query.fill("手冊")
        assert studio.locator(".studio-projects article").count() == 1
        button("釘選").click()
        button("已釘選").click()
        button("加入草稿").click()
        draft = brief.input_value()
        assert draft == SAMPLE_TASK + "\n\n新進同事手冊\n核對第一天的設備與帳號清單"
        pins = page.evaluate("localStorage.getItem('ac.office.favorites.v1')")
        assert json.loads(pins) == ["sample0"]
        assert SAMPLE_TASK not in page.evaluate("JSON.stringify(localStorage)")
        button("隱藏內容").click()
        assert not query.input_value() and query.is_disabled()
        assert not brief.input_value() and brief.is_disabled()
        assert not studio.get_by_text("新進同事手冊", exact=True).count()
        pane("work")
        assert SAMPLE_TASK not in studio.inner_text()
        page.locator("[data-app-view=mindmap]").click()
        page.get_by_role("button", name="← 辦公室工作臺").click()
        ready()
        assert brief.is_disabled() and not brief.input_value()
        button("顯示內容").click()
        assert brief.input_value() == draft
        pane("projects")
        assert studio.locator(".studio-projects article").count() == 3
        assert button("取消釘選").count() == 1
        shot("office-projects")
        button("準備對話 →").click()
        instructions = page.locator("#devspace-instructions")
        instructions.wait_for()
        assert SAMPLE_TASK in instructions.input_value()
        instructions.fill("保留這份原稿")
        page.locator("[data-app-view=office]").click()
        ready()
        brief.press("Control+Enter")
        button("保留原草稿").click()
        button("開啟 DevSpace ↗").click()
        assert instructions.input_value() == "保留這份原稿"
        page.locator("[data-app-view=office]").click()
        ready()
        button("準備對話 →").click()
        button("確認取代草稿 →").click()
        assert SAMPLE_TASK in instructions.input_value()
        page.locator("[data-app-view=office]").click()
        ready()
        offline = True
        studio.locator(".studio-sync").click()
        studio.get_by_text("狀態未確認", exact=False).first.wait_for()
        assert studio.locator("[data-seat][data-presence=unknown]").count() == 7
        assert brief.input_value() == draft
        offline = False
        studio.locator(".studio-sync").click()
        ready()
        page.goto(ORIGIN + "?view=office")
        ready()
        assert brief.input_value() == ""
        pane("projects")
        button("已釘選").click()
        assert studio.locator(".studio-projects article").count() == 1
        pane("floor")
        studio.locator(".room-rest").click()
        page.locator("[data-game=ember-trails]").wait_for()
        page.locator("[data-app-view=office]").click()
        ready()

        sizes = [(1280, 850), (1024, 720), (820, 820), (390, 844)]
        count = 0
        for lang in ("繁體中文", "English"):
            page.get_by_role("button", name=lang, exact=True).first.click()
            for width, height in sizes:
                page.set_viewport_size({"width": width, "height": height})
                for view in ("floor", "todos", "projects", "work", "pixel"):
                    pane(view)
                    if view == "floor":
                        ready()
                        assert studio.locator(".studio-interior").evaluate("e=>e.naturalWidth>=1600")
                        assert studio.locator(".room-rest:visible, .studio-mobile-rest:visible").count() == 1
                    if view == "pixel":
                        studio.locator("canvas").wait_for()
                    assert studio.evaluate("el=>el.scrollWidth<=el.clientWidth+1"), (width, lang, view)
                    count += 1
        context.close()
        browser.close()
        assert not errors, errors
        print(json.dumps(dict(seats=7, viewsChecked=count, favorites=True, review=True, privacy=True, checklist=True,
                              draftHandoff=True, draftProtection=True, offlineRecovery=True, writeRequests=0)))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--dist", type=Path, default=ROOT / "dist")
    cli.add_argument("--browser", help="Chromium executable, otherwise use Playwright's default")
    cli.add_argument("--screenshots", type=Path, help="Optional directory for fixture-only screenshots")
    args = cli.parse_args()
    verify(args.dist.resolve(), args.browser, args.screenshots)
