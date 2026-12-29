"""Capture the public project gallery from the built UI and offline sample data.

Uses only a new browser context. No real server, model, phone pairing, native
application, user profile or account is consulted. Calls never leave Playwright.
"""
import argparse
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import re
import runpy
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = "http://127.0.0.1:5187/"
PHONE = "http://127.0.0.1:5188/"
TOOL_NAMES = {"codex": "Codex", "claude": "Claude", "qwen": "Qwen", "kimi": "Kimi",
              "grok": "Grok", "cursor": "Cursor", "gemini": "Antigravity"}
SAMPLE_TOKEN = "demo-gallery-only-" + "x" * 36
SNAPSHOT = runpy.run_path(str(ROOT / "scripts/verify-office.py"))["snapshot"]


def samples():
    now = datetime.now(timezone.utc).replace(microsecond=0)
    stamp = now.isoformat()
    tools = [dict(id=key, label=label, installed=i not in (4, 6), authStatus="unknown",
                  capabilities={"chat": False, "dispatch": False, "index": i < 4},
                  installUrl="", setupHint=hint)
             for i, ((key, label), hint) in enumerate(zip(TOOL_NAMES.items(), [
                 "在專案中檢查程式碼、執行測試，並整理本機工作紀錄。", "接續既有專案，整理規格與文件。",
                 "讀取本機對話紀錄，整理多語言內容。", "搜尋既有訪談及企劃的對話紀錄。",
                 "安裝後可重新檢查工具狀態。", "在編輯器中開啟專案資料夾。", "安裝後請先在原工具確認登入狀態。"]))]
    evidence = SNAPSHOT()
    projects = evidence["projects"]
    for row in projects:
        row["updated_at"] = stamp
    labels = ["新進同事手冊", "產品介面", "工作室門牌"]
    titles = ["試用第一天的設備與帳號清單", "檢查窄螢幕導覽選單", "整理門牌與招牌的照片",
              "補上第一週的活動安排", "搜尋欄與快捷鍵測試", "設計入口樓層指引",
              "整理常見問題與聯絡窗口", "核對行動版對話紀錄", "工作室識別色與字體",
              "規劃到職流程回饋表", "新版頁面可讀性檢查", "更新辦公室平面圖"]
    conversations = []
    keys = list(TOOL_NAMES)[:4]
    for i, title in enumerate(titles):
        key = keys[i % 4]
        instant = now - timedelta(minutes=17 * i)
        conversations.append(dict(id=f"demo-{i}", tool=key, toolLabel=TOOL_NAMES[key], sessionId=f"session-{i}",
                                  title=title, project=f"sample{i%3}", projectDir="projects/guide",
                                  path=f"example/{key}-{i}.jsonl", size=1920, mtime=int(instant.timestamp()),
                                  lastTs=instant.isoformat(), msgCount=6, subagent=False, resume="example",
                                  hasMessages=True, inApp=True, dup=False))
    sources = [dict(id=k, label=TOOL_NAMES[k], status="ok", count=3, needsAttention=False) for k in keys]
    index = dict(conversations=conversations, tools=evidence["tools"], projects=projects, generated_at=stamp,
                 projectTitles={f"sample{i}": title for i, title in enumerate(labels)},
                 stats=dict(total=12, unique=12, subagent=0, duplicates=0, elapsed_sec=.8, inApp=12))
    targets = [dict(id=k, label=TOOL_NAMES[k], available=True, toolInstalled=True, installedCount=1) for k in keys]
    starters = [dict(id=name, name=name, title=title, description=desc, testPrompt="請整理這一段示範內容。",
                     package={"kind": "zip", "data": "UEsDBA=="})
                for name, title, desc in [
                    ("meeting-notes", "整理會議紀錄", "將討論整理成決議、待辦事項與負責人。"),
                    ("writing-review", "文章校對", "檢查錯字、語氣與段落，列出建議修改的地方。")]]
    skills = [dict(name=starters[i%2]["name"], description=starters[i%2]["description"],
                   source=k, targets=[k], installedTargets=[k], validationStatus="valid-format")
              for i, k in enumerate(keys)]
    installed = [dict(id=t["id"], label=t["label"], installed=t["installed"]) for t in tools]
    return {
        "/api/connectivity": dict(ok=True, schema=1, tools=installed, chat=dict(saved=2, verified=1, needsKey=1),
                                  runtime=dict(node=True, git=True, tailscale=False, opencode=True),
                                  remote={"enabled": False}),
        "/api/devspace/summary": dict(ok=True, installed=True, configured=True, roots=1, running=True),
        "/api/devspace/status": dict(ok=True, installed=True, configured=True, allowedRoots=["D:/Projects/Guide"],
                                     service=dict(running=True, managed=False), daemon=dict(running=False),
                                     models=[dict(id="gpt-5.6-sol")], defaultModel="gpt-5.6-sol", targets=[]),
        "/api/setup": dict(ok=True, tools=tools, connections=[], requirements=[], local={"available": False, "models": []}),
        "/api/status": {"tools": evidence["tools"]}, "/api/health": dict(ok=True, service="ai-console"),
        "/api/schedules": {"ok": True, "jobs": []}, "/api/dispatches": {"ok": True, "dispatches": evidence["dispatches"]},
        "/api/dispatch/tools": dict(ok=True, tools=[], auto=""),
        "/api/dispatch/usage": dict(ok=True, tools=[
            dict(id=k, label=TOOL_NAMES[k], mode="headless", ready=True, limited=False, state="ready",
                 today={"jobs": 2, "in": 3240 + i * 1200, "out": 1250, "usd": 0})
            for i, k in enumerate(("codex", "kimi"))]),
        "/api/skills": dict(ok=True, skills=skills, targets=targets), "/api/skills/starters": dict(ok=True, starters=starters),
        "/api/refresh": dict(ok=True, sources=sources), "/data/index.json": index,
        "/api/remote": dict(ok=True, enabled=False, bind="", port=5188, url="", tokenTail="", tailscale=False),
    }


def capture(dist, executable, out):
    assert (dist / "index.html").is_file()
    out.mkdir(parents=True, exist_ok=True)
    errors, views, unexpected = [], [], set()
    fixtures = samples()

    def respond(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith((WEB, PHONE)) or (req.method != "GET" and (req.method, path) != ("POST", "/api/refresh")):
            errors.append(req.method + " " + path)
            return route.abort()
        if req.url.startswith(PHONE) and path == "/api/dispatches":
            recent = dict(id="demo-1", tool="Codex", task="確認手冊上的設備清單與領取地點",
                          mode="headless", state="done", started="20261229-100000", log="")
            return route.fulfill(json={"ok": True, "dispatches": [recent]})
        if path == "/api/work-state":
            snapshot = SNAPSHOT()
            snapshot["sources"]["registry"].update(selectedCount=3, rowCount=3)
            return route.fulfill(json=snapshot)
        if path.startswith("/data/conv/") or path == "/api/conv/tail":
            messages = [dict(role=role, text=text, ts=datetime.now(timezone.utc).isoformat())
                        for role, text in [("user", "整理第一天的設備與帳號清單，讓新同事能自行核對。"),
                                           ("assistant", "已分成設備、帳號與聯絡人三欄。下一步是確認每項設備的領取地點。")]]
            return route.fulfill(json=dict(ok=True, id="demo-0", title="到職手冊", tool="codex", messages=messages,
                                           truncated=False))
        if path.startswith(("/api/", "/data/")):
            if path not in fixtures:
                unexpected.add(path)
            return route.fulfill(json=fixtures.get(path, {"ok": True}))
        if path.startswith("/m/assets/") or path == "/m/favicon.png":
            path = path[2:]
        asset = (dist / ("index.html" if path in ("/", "/m/") else path.lstrip("/"))).resolve()
        if not asset.is_relative_to(dist) or not asset.is_file():
            errors.append("Unexpected file " + path)
            return route.abort()
        return route.fulfill(path=str(asset))

    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=executable, args=["--disable-gpu", "--disable-background-networking"])
        context = browser.new_context(locale="zh-TW", timezone_id="Asia/Taipei", color_scheme="light",
                                      reduced_motion="reduce", viewport=dict(width=1376, height=950),
                                      service_workers="block")
        context.route("**/*", respond)
        page = context.new_page()
        page.set_default_timeout(6000)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.add_init_script("""window.acOpenCode={
            discover:async()=>({installed:true,bridgeReady:true}),
            heartbeat:async()=>({mcp:'stopped'}),
            status:async()=>({ok:true,status:{installed:true,configured:true,allowedRoots:['D:/Projects/Guide'],
                bridgeReady:true,devspaceService:'reachable',mcp:'stopped',running:false,starting:false,model:'gpt-5.6-sol'}})
        }""")

        def visit(key, selector):
            page.goto(WEB + "?view=" + key)
            page.locator(selector).first.wait_for()

        def snap(name, selector="body"):
            page.mouse.move(0, 0)
            page.wait_for_load_state("networkidle")
            page.evaluate("document.fonts.ready")
            values = page.locator("input:visible, textarea:visible").evaluate_all("es => es.map(e=>e.value).join(' ')")
            visible = page.locator("body").inner_text() + " " + values
            if (SAMPLE_TOKEN in visible or re.search(r"(?i)[a-z]:[\\/]+users[\\/]|/users/|/home/|@\w+\.|gh[pous]_[\w-]{20}|sk-[\w-]{20}", visible)
                    or page.locator("input[type=password]:visible").evaluate_all("e=>e.some(i=>!!i.value)")):
                raise ValueError("Sensitive content in " + name)
            if errors:
                raise RuntimeError(errors)
            if re.search("額度資訊拿不到|連線失敗|缺少必要資料|工作紀錄讀取失敗", visible):
                raise RuntimeError("Incomplete fixture: " + name)
            page.locator(selector).first.screenshot(path=str(out / (name + ".png")), animations="disabled")
            views.append(name)
            print(name, flush=True)

        visit("connections", ".cc-item")
        assert page.locator(".cc-item").count() == 13
        page.set_viewport_size(dict(width=1376, height=1110))
        snap("screenshot-home", ".cc-root")
        page.set_viewport_size(dict(width=1376, height=960))
        page.get_by_role("button", name="查看工具", exact=True).click()
        page.locator("#setup-tools-title").wait_for()
        page.set_viewport_size(dict(width=1376, height=1090))
        snap("screenshot-setup")
        visit("connections", ".cc-item")
        page.locator(".cc-item").filter(has=page.get_by_text("同步與匯入", exact=True)).first.click()
        page.locator("#conversation-sync-title").wait_for()
        page.get_by_text("開始搜尋常見位置", exact=True).click()
        page.get_by_text("同步完成", exact=False).first.wait_for()
        page.set_viewport_size(dict(width=1570, height=1040))
        snap("screenshot-sync", "[aria-labelledby=conversation-sync-title]")
        page.set_viewport_size(dict(width=1376, height=1090))
        visit("skills", "#import-title")
        page.set_viewport_size(dict(width=1376, height=1370))
        snap("screenshot-skills")
        visit("history", "#console-heading")
        page.set_viewport_size(dict(width=1376, height=1210))
        page.locator("#console-workdir").fill("D:/Projects/Guide")
        page.locator("#console-task").fill("核對到職手冊中的設備與帳號，列出尚未確認的項目，保留原始紀錄。")
        page.locator("#console-task").blur()
        snap("screenshot-console")
        page.set_viewport_size(dict(width=1376, height=960))
        visit("opencode", "#opencode-heading")
        snap("screenshot-opencode")
        visit("mindmap", "[data-work-state-view]")
        page.set_viewport_size(dict(width=1376, height=1180))
        page.get_by_role("button", name="整圖檢視", exact=True).click()
        snap("screenshot-mindmap")
        page.set_viewport_size(dict(width=1376, height=980))
        visit("office", "[data-room-image=ready]")
        page.locator(".room-board").click()
        page.locator(".studio-pin").first.click()
        page.locator(".studio-projects article").first.get_by_text("加入草稿",exact=True).click()
        page.locator("#studio-draft").blur()
        snap("office-projects","[data-studio]")
        page.locator(".studio-projects article").first.get_by_text("接續對話",exact=False).click()
        page.get_by_text("在 ChatGPT 對話續作",exact=True).last.wait_for()
        page.locator("dialog[open] textarea").first.fill("請接著整理領取地點、聯絡窗口與第一週的設備歸還流程。")
        snap("screenshot-continue")
        visit("devspace", "#devspace-heading")
        page.set_viewport_size(dict(width=1376, height=1130))
        page.locator("#devspace-allowed-project").select_option("D:/Projects/Guide")
        page.locator("#devspace-instructions").fill("請核對新進同事手冊中的設備清單，整理仍缺少領取地點的項目。")
        page.locator("#devspace-instructions").blur()
        page.locator("#devspace-heading").scroll_into_view_if_needed()
        snap("screenshot-devspace")
        page.set_viewport_size(dict(width=390, height=844))
        page.goto(PHONE + "m/#t=" + SAMPLE_TOKEN)
        page.get_by_text("AI 控制台 遙控",exact=True).wait_for()
        assert SAMPLE_TOKEN not in page.url
        page.locator("input[placeholder*='C:/Projects']").fill("D:/Projects/Guide")
        page.locator("textarea").first.fill("整理新進同事手冊中還缺少的聯絡窗口。")
        page.locator("textarea").first.blur()
        snap("screenshot-mobile")
        context.close()
        browser.close()
    assert not errors and not unexpected, (errors, sorted(unexpected))
    print(json.dumps(dict(images=views, unexpected=sorted(unexpected))))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--dist", type=Path, default=ROOT / "dist")
    cli.add_argument("--browser", help="Chromium executable")
    cli.add_argument("--screenshots", type=Path, default=ROOT / ".audit-tmp/gallery")
    arguments = cli.parse_args()
    capture(arguments.dist.resolve(), arguments.browser, arguments.screenshots)
