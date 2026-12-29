<p align="center">
  <img src="docs/logo.png" width="120" alt="AI Console">
</p>

# AI 控制台 · AI Console

**2.0.0 原始碼預覽版**　從七個座位查看工具狀態，在白板安排待辦，或進入《星火遠征》組隊探索八個地區。辦公室與遊戲使用 23 張隨程式提供的 WebP 圖片和圖集。

[辦公室與遊戲操作](docs/releases/v2.0.0.md) · [DevSpace 交接](docs/bridge-compatibility.md) · [正式版 v1.10.1](https://github.com/mars-tw/ai-console/releases/tag/v1.10.1)

[![七個工具席位、待辦白板和會議桌](docs/screenshot-office.png)](docs/screenshot-office.png)

| 遠征誌的八個地標 | 守關者戰鬥與職業奧義 |
| --- | --- |
| [![世界地圖](docs/world-map.png)](docs/world-map.png) | [![守關者戰鬥](docs/screenshot-battle.png)](docs/screenshot-battle.png) |

[看完整圖庫，共 20 張](docs/screenshots.md) · [連線中心](docs/screenshot-home.png) · [工作心智圖](docs/screenshot-mindmap.png) · [專案看板](docs/office-projects.png) · [裝備欄](docs/adventure-gear.png) · [手機版](docs/screenshot-mobile.png)

## 執行 2.0.0 預覽版

使用 Node.js 24、npm、Python 3.12 與 Git。在這份原始碼的根目錄執行下列指令。

```bash
npm ci --ignore-scripts
node node_modules/electron/install.js
npm run build
npm run app
```

Windows 完成建置後，也可以雙擊「開啟辦公室工作臺.cmd」或「開啟星火遠征.cmd」。在程式內按 **Ctrl + K** 搜尋功能、**Ctrl + 4** 回到辦公室、**Ctrl + 5** 進入冒險。macOS 可用 Command 取代 Ctrl。

預覽版使用獨立設定檔與連接埠 5187。既有工作紀錄可供查看，預覽版停用本機模型、舊派工及技能安裝。遊戲可離線遊玩。要接續舊版進度，先在 v1.10.1「角色」匯出備份，再到預覽版「角色」讀取並確認還原。

> **2.0.0 source preview.** Build from this checkout using the commands above. The illustrated office and RPG use bundled assets. The preview keeps a separate desktop profile. To transfer progress, export your save in v1.10.1 before restoring it in the preview. The Windows downloads below are the stable v1.10.1 release.

## 辦公室工作臺

按 **Ctrl + 4** 進入辦公室，或在本機控制台的網址加上 `?view=office` 或 `?view=workbench`。桌面候選版支援 `--office` 與 `--adventure` 兩個固定入口。已開啟時會切換分頁，保留工作草稿。

| 點選位置 | 用途 |
| --- | --- |
| 七個座位或右側名單 | 查看這個工具最近的工作、等待操作的紀錄與額度狀態。資料過期後改顯示「未確認」。 |
| 左牆的待辦白板 | 手動新增、編輯、優先處理或勾選個人待辦，將一份交接摘要加入草稿。 |
| 會議桌 | 搜尋、釘選或篩選待交接專案，把專案下一步加入清單或草稿。有可接續的對話時，可打開確認畫面。 |
| 休息區 | 進入《星火遠征》，按 **Ctrl + 4** 回來繼續工作。 |
| 工作心智圖 | 依相同的本機狀態查看工具、專案與工作紀錄。 |

**個人清單和工具狀態分開記錄。** 勾選待辦只改自己的清單。畫面中的人物代表工具，無法證明工作成果已經驗收。工具沒有紀錄時，也可以直接使用白板。舊的「像素辦公室」可從同名分頁進入。

![範例待辦與交接摘要](docs/office-todos.png)

按 **Ctrl + Enter** 或「準備對話」將草稿帶入 DevSpace。若已有草稿，先確認是否要取代。控制台不會自動把內容傳給模型。辦公室的「隱藏內容」遮住專案、紀錄、待辦及草稿，切換其他頁面時，其他頁面的顯示仍由該頁控制。

工作草稿與未儲存的清單只保留至關閉或重新整理。勾選「儲存在這台電腦」會將待辦文字與狀態寫入目前設定檔。取消勾選會移除該份本機清單，仍可在這次視窗中繼續使用。專案釘選只儲存識別碼。上圖均使用測試資料。

## ⚔️ 冒險《星火遠征》

按 **Ctrl + 5**、點上方的 **⚔️ 冒險**，或在本機控制台網址後加上 `?view=rpg`。遊戲可以單機遊玩，不需模型、帳號或付費。這份預覽使用獨立設定檔，可從「角色」頁匯出備份。

![星火遠征的地圖、隊伍與路線目標](docs/adventure-map.png)

### 遠征誌與職業

在「遠征誌」選擇八個地標，追蹤下一章。普通難度通關後可領該章的金幣與兩瓶生命藥水，舊版已通關的玩家也能回來領取，每章限一次。

[查看八章世界地圖原圖](docs/world-map.png)

「角色」可自由切換職業。轉職保留屬性和技能，每個職業獨立累積五級精通。出發後的職業、精通與配點在這場戰鬥中固定。每次行動蓄能 25，格擋重擊再加 25。蓄滿 100 後可按 **R** 施放奧義，也可選「蓄滿施放」或「保留給首領」。

| 職業 | 奧義 | 效果 |
| --- | --- | --- |
| 誓劍騎士 | 赤焰斷空 | 攻擊單一目標，下次受傷減少 70% |
| 巡林遊俠 | 風羽齊射 | 攻擊所有敵人 |
| 星辰法師 | 星落術 | 穿透一半防禦，恢復 25% 魔力 |
| 曙光祭司 | 晨曦祝禱 | 攻擊一名敵人，恢復全隊存活成員的生命 |

[角色與轉職](docs/hero-class.png) · [四系技能](docs/adventure-skills.png) · [守關者戰鬥](docs/screenshot-battle.png)

### 第一趟遠征

1. 在「角色」選近戰、遠程、魔法或信仰，預覽後套用剩餘點數。也可以到「技能」逐招配點，四條路線共 16 個技能，能混搭。
2. 到「隊伍」按「自動組隊」，再回地圖選「新手草原」。想挑戰無藥水通關，出發前先把「自動喝藥」切成「手動喝藥」。
3. 擊敗前哨與隘口的敵人，每場後選一項營地補給。角色會保留剩餘生命、魔力和技能冷卻。看到守關者蓄力時按 `G` 格擋，或開啟自動格擋。
4. 普通路線通關後，同區開放英雄難度。英雄敵人會隨出發等級成長，經驗和金幣增加 40%。

| 模式 | 適合的玩法 | 切去控制台其他分頁時 |
| --- | --- | --- |
| 遠征 | 8 區各有普通、英雄兩種難度，每趟 3 場 | 自動打到下一個營地或結算，等待你決定下一步 |
| 野外 | 8 區持續練功、打裝備 | 開啟自動後持續戰鬥，撤退仍保留已獲獎勵 |
| 地城 | 5 座多房間地城，挑戰首領並收服寵物 | 自動補足建議人數，受隊伍上限限制，可取消自動再戰 |

手動或暫停時切走不會繼續推進。關閉應用程式後不會在離線期間累積收益。支援 Web Locks 的瀏覽器會限制同一份存檔同時只由一個視窗操作。要交給另一個視窗，請先暫停並切離冒險。

### 營地與星章

![營地的補給選項與隊伍狀態](docs/adventure-camp.png)

第一次紮營可選泉水恢復全隊生命與魔力，或磨利刀鋒提高攻擊。第二次可選圍爐休整並重置冷卻，或刻上護印提高防禦與技能吸血。兩次都能選擇立誓。每次立誓使後續敵人生命和攻擊增加 20%，經驗與金幣增加 50%。

每條路線的每種難度各有 3 顆星，分別獎勵擊敗守關者、全程不用藥水通關、立誓後通關。共 48 顆，目標可分次完成。同區同難度首通送 1 張夥伴券，每顆新星章送 1 張裝備券。重打可刷新最佳回合數。

### 操作與養成

| 按鍵 | 動作 |
| --- | --- |
| `0` 或空白鍵 | 普攻 |
| `1` 到 `9` | 依技能列順序施放技能 |
| `F` | 切換集火目標。可直接點敵人或下方血條，再點一次取消 |
| `R` | 消耗滿格能量，使用一回合施放職業奧義 |
| `G` | 格擋下一擊，減少 70% 傷害並抵擋重擊附加效果 |
| `H`、`M` | 使用生命、魔力藥水，不消耗回合 |
| `Tab` | 在可操作的控制項間移動焦點 |

- **角色與技能**　3 組套裝分別保存裝備、屬性與技能。快速培養只分配目前套裝剩餘點數。遠征途中更換套裝、夥伴或寵物，下次出發時生效。
- **隊伍**　可設定 3 到 5 人的上限，包含主角。7 隻 AI 龍可直接加入，另有 11 名人形夥伴及 4 位隱藏夥伴。讀得到本機工具狀態時，閒置或限流會影響對應 AI 龍的攻擊和生命上限。
- **裝備與背包**　8 個裝備部位、6 種品質、隨機詞綴。點任一部位可篩選背包，先比較七項能力的變化再換裝。可篩選升級品、快速換裝或賣雜物。鎖定裝備可防止出售、清理與強化。所有套裝正在使用的裝備都不能直接賣掉。
- **強化**　最高 +15，高階強化有碎裂風險。確認前可查看機率，保護符能避免碎裂。6 件獨特神話裝備會隨角色成長，不能強化或出售。
- **商店、招募與圖鑑**　使用遊戲內金幣與票券取得補給、裝備及夥伴。十連最後一抽保底稀有，重複夥伴轉成經驗。圖鑑提供 6 個隱藏技能的線索。

### 存檔與驗證

進度存在目前瀏覽器或桌面設定檔的 `localStorage`。更換裝置、瀏覽器、控制台網址或連接埠前，請到「角色 → 匯出備份」。在新環境選「讀取備份」，核對預覽再確認還原。還原會取代目前進度，進行中的戰鬥會先暫停。

備份只包含遊戲資料，排除控制台對話、帳號設定和戰鬥紀錄。存檔讀取異常時遊戲會暫停，可先保留原始資料，再用先前匯出的正常備份復原。

- 辦公室測試可執行 `npm run test:web -- src/lib/officeStudio.test.ts src/lib/officeList.test.ts`，建置後執行 `python scripts/verify-office.py`。瀏覽器測試只使用範例工作，會攔截任何外部要求或寫入請求。
- 遊戲單元測試可執行 `npm run test:web -- src/rpg`。
- 先執行 `npm run build`，再用已安裝 Python Playwright 和 Chromium 的環境執行 `python scripts/verify-adventure.py`。可用 `--browser` 指定 Chromium 執行檔。測試使用暫時設定檔與模擬資料，不讀取玩家的存檔。提供 `--legacy-dist` 並指定 v1.10.1 的 `dist` 路徑，可測試舊版匯出、新版讀取與營地續玩。

### 重拍操作畫面

完成前端建置並準備好 Python Playwright 與 Chromium 後，可依序執行下列指令。三支腳本都使用獨立測試設定檔。前兩支會驗證辦公室與遊戲，最後一支補齊其他畫面。先在暫存資料夾檢查結果，再更新 `docs` 內的對應圖片。

```bash
python scripts/verify-office.py --screenshots .audit-tmp/gallery
python scripts/verify-adventure.py --screenshots .audit-tmp/gallery
python scripts/capture-gallery.py --screenshots .audit-tmp/gallery
```

### Ember Trails

Open **Office** to manage a local checklist, inspect the status of seven tools and prepare a handoff for review. Check **Remember on this device** to keep the list after closing the window. Pins store project IDs only.

Open **Adventure** or append `?view=rpg` to your local console URL. Choose one of four classes, train your hero, form a party and select an expedition, field or dungeon. Click a foe to focus, press G to guard or R to use a fully charged signature move. Expeditions stop at each camp and never auto-repeat. Clear Normal to unlock Heroic. Try earning all 48 stars across eight regions.

Choose **Hero → Export save** to move your local progress. On the destination device, use **Open backup**, review the preview and select **Restore save**. This replaces the current game. Imported battles start paused.

### 2.0 插畫素材

`public/office/illustrated/` 包含 23 張原創 WebP 圖片與圖集，使用影像生成工具製作，打包時保留原始解析度。辦公室、城鎮、世界地圖、地形、角色、招式、怪物、夥伴與裝備皆由本機提供。每份圖集只需一張圖片。遊戲使用 `src/rpg/artwork.ts` 的共用座標，在介面與戰場取出對應圖格。心智圖仍用 SVG 呈現縮放時的節點連線。

## 正式版 v1.10.1

下方安裝包與本機模型說明適用於 **v1.10.1**。如需 2.0 的辦公室白板、轉職、世界地圖和奧義，請依本頁開頭的預覽版步驟建置。

給一般使用者與第一次接觸 AI 的人使用的本地控制台：用白話入口找舊對話、同步四個 AI、直接問地端模型、管理技能，或準備一份可貼入 ChatGPT「對話」並由 DevSpace MCP 執行的專案工作指示。
附獨立的工作心智圖、一間會動的像素辦公室，和一款可以邊工作邊玩的單機角色扮演遊戲《星火遠征》。

**索引、搜尋、技能預覽與控制介面都在本機執行。** 問答可選內建 LM Studio，或你自行接入的 OpenAI 相容服務；選擇雲端服務時，問題與該頁聊天紀錄會送到指定服務，可能計費。需要讀寫專案時，控制台只整理專案、需求與有限背景，再由你在 ChatGPT「對話」加入 DevSpace、確認模型、貼上並自行送出；不會在背景建立 CLI 工單。介面支援繁體中文與 English。

> A local workbench for searchable AI conversations, text-only local or connected-model Q&A,
> skill management, and a unified coding workflow: prepare a bounded project prompt, then paste it
> into ChatGPT Chat with the attached DevSpace MCP. The console does not auto-send the message,
> auto-select the ChatGPT model, resume a CLI session, or create background coding jobs.
> Existing legacy job history remains available for status, logs and diffs. Cancellation can be
> requested for waiting jobs; an unverified legacy process cannot be safely stopped by PID.
> OpenCode is an explicit separate entry, not an automatic fallback. The work mind map, pixel office and the
> single-player RPG Ember Trails remain available. The UI is available in Traditional Chinese and English.

## 正式版下載與開始

**[下載快速安裝包 v1.10.1](https://github.com/mars-tw/ai-console/releases/download/v1.10.1/ai-console-quick-start-v1.10.1.zip)**：解壓縮後雙擊 `快速安裝.cmd`，依提示完成準備；以後雙擊桌面「DevSpace 控制台」或 `快速啟動.cmd`。詳見 [快速開始說明](docs/quick-start.md)。

第一次使用請看 **[完整安裝與執行手冊](docs/install-and-run.md)**：從解壓縮、安裝 DevSpace、設定允許目錄，到在 ChatGPT 對話中使用 MCP，依序操作即可。

### Windows 一般使用者請下載這個

**[⬇ 下載 Windows 免安裝版 v1.10.1（64 位元）](https://github.com/mars-tw/ai-console/releases/download/v1.10.1/ai-console-win32-x64-v1.10.1.zip)**

1. 解壓縮整個 ZIP，再開啟資料夾裡的 `AI控制台.exe`。
2. 按「接入 AI」，依畫面選擇電腦上的 AI、雲端服務或已有的工具。
3. 完成檢查後，回到「問 AI」送出第一個問題。

Windows 發行包已包含控制台需要的 Python，不必另裝，也不會變更系統 Python。AI 工具、模型與雲端帳號並未預先附送：本機問答需安裝 LM Studio 並下載模型；雲端問答需從選定服務取得 API 金鑰，可能另外計費。控制台不會代你註冊、購買額度或自動下載大型模型。

要讀寫專案或交給 AI 寫程式，可切到「DevSpace」分頁，準備並複製指示，再開啟已登入的 Chrome ChatGPT，選擇「對話」、加入 DevSpace 連接器，確認模型後自行貼上並送出。模型透過 MCP 操作允許範圍內的專案，成果留在本機。請依 [安裝與執行手冊](docs/install-and-run.md) 完成 DevSpace、Node.js、Git Bash、專案允許目錄及 ChatGPT MCP 連線設定；控制台不會自動建立公開網址或代為登入。

工作臺另有「OpenCode」入口，可開啟綁定專案的 OpenCode 對話視窗。OpenCode 1.18.31 需另外安裝並完成模型帳號登入，操作方式見 [DevSpace 與 OpenCode 說明](docs/devspace-desktop.md)。

第一次只用電腦即可；手機遙控是選配，另需在電腦與手機安裝並登入同一個 Tailscale 網路。

<details>
<summary>開發者：原始碼下載與自行建置</summary>

[下載 v1.10.1 原始碼](https://github.com/mars-tw/ai-console/releases/download/v1.10.1/ai-console-source-v1.10.1.zip)。原始碼 ZIP 不是可直接執行的 Windows 程式；自行建置仍需 Node.js 與 Python，步驟見下方「快速開始」。

</details>

**v1.7.0** 將所有編碼啟動與續作入口統一為 ChatGPT「對話」＋ DevSpace MCP：控制台只準備專案、工作內容與有限背景，不會自動貼上、送出、切換 ChatGPT 模型或建立 CLI 工單。舊派工頁面保留歷史檢視；OpenCode 保留為獨立入口。詳見 [版本說明](docs/releases/v1.7.0.md)與[統一執行流程](docs/chatgpt-conversation-workflow.md)。

**v1.9.0** 將獨立龍心智圖改為逐節點分支，加入搜尋、適合視窗與縮放操作；任務、龍角色與流動連線使用相同狀態快照。按「更新任務資料」才讀取一次。詳見 [v1.9.0 說明](docs/releases/v1.9.0.md)。v1.8.0 的服務身分檢查與派工安全邊界維持不變。

**v1.9.1** 修正心智圖的真實狀態來源：以專用唯讀快照核對既有任務的結束證據與程序身分，分開呈現歷史派工和目前工具工作階段，並提供可停止的短期觀察。缺少回執會保留原因，不再把程序消失或一般輸出當成完成。詳見 [v1.9.1 說明](docs/releases/v1.9.1.md)。

**v1.9.2** 修正 Windows 正式啟動時，兩秒自檢過早逾時造成服務退出的問題，並補強提前退出辨識及安全診斷。詳見 [v1.9.2 說明](docs/releases/v1.9.2.md)。

**v1.10.0** 新增《星火遠征》，支援 8 區遠征、雙難度、48 顆星章、營地補給、重擊格擋和遊戲備份。詳見 [v1.10.0 說明](docs/releases/v1.10.0.md)。

**v1.10.1** 修正反向 DNS 查詢造成的首次啟動逾時，保留服務身分及連接埠衝突檢查。詳見 [v1.10.1 說明](docs/releases/v1.10.1.md)。

快速安裝與快速啟動會校驗下載包、安裝到使用者目錄、建立捷徑並保留既有 DevSpace 設定。安裝完成與 DevSpace 設定狀態分開呈現，可選擇稍後設定並先開啟控制台。

新手冷啟動流程、四個白話入口、問題草稿保留、可略過的未使用來源、內建入門技能與安裝後指引都保留；「問 AI」仍是純文字問答，不授予專案讀寫能力。

**在 ChatGPT 對話續作**：從任何已索引對話可準備新的續作草稿，最多帶入最近 6 則、每則 300 字的必要背景。這不是恢復原 CLI session，也不會執行舊 `resume`；唯讀匯入仍維持唯讀，只作為有限背景。

[完整預覽圖庫](docs/screenshots.md) · [舊版畫面與操作記錄](https://github.com/mars-tw/ai-console/blob/v1.10.1/README.md)

## 功能

- **DevSpace 對話入口**：查看本機 MCP 服務、選擇允許的專案、複製對話指示並開啟 Chrome ChatGPT。由 ChatGPT「對話」中的模型直接使用 DevSpace MCP，成果寫回本機；後續在同一對話接續。可建立直接開啟此頁的 Windows 桌面捷徑，詳見 [DevSpace 桌面使用說明](docs/devspace-desktop.md)。
- **OpenCode 工作臺**：選擇專案及 SOL／ASTRA 預設模型，開啟獨立 OpenCode 對話；工具透過綁定專案的 DevSpace MCP 使用。連線狀態以實際 bridge／MCP 心跳為準，服務停止、bridge 消失或重啟時可重新連接；一般連線故障不會被誤標為 owner 授權失敗。OpenCode 需另行安裝及登入，服務啟動不代表真人 OAuth 或模型推論已驗證可用。

- **新手首頁**：即使沒有對話索引，也能先按「接入 AI／開始使用」。原有「找回舊對話／直接問 AI／交給 AI 執行／管理 AI 技能」四個入口保留
- **接入其他 AI**：內建常見工具的安裝檢查與官方說明；「已安裝」不代表已登入、已有額度或模型已驗證可用。另可新增本機 HTTP 或雲端 HTTPS 的 OpenAI 相容 API，依序選擇模型、儲存、測試真正回覆，再進入問答。只有服務明確未提供模型清單端點時才開放手填模型，並持續標示尚未驗證；登入失敗不會被當成可用。不會因接入問答服務就授予它檔案或專案執行權限
- **金鑰不落檔**：手動輸入的 API 金鑰僅留本機背景服務記憶體，關閉視窗不會清除；重新啟動背景服務或移除此連線後需重新提供。進階使用者可填環境變數名稱。連線設定只保存非機密欄位；更換服務網址須新增另一個連線，避免把舊金鑰送到別的服務
- **文字問答與專案執行分流**：「💬 問 AI」與地端續聊只回答、不動檔案、不作為編碼執行路徑。需要讀寫專案時，控制台只準備 ChatGPT「對話」＋ DevSpace MCP 指示；使用者仍須在 ChatGPT 確認模型、貼上並自行送出
- **四工具對話同步**：Codex、Claude、Qwen、Kimi 一次掃描，每個來源分別顯示找到幾份、失敗原因與可行修復。沒安裝、也沒有紀錄的來源可以略過，不算同步失敗；真實權限與格式問題仍會提示。停止按鈕會誠實說明只是停止畫面等待，後端可能仍在完成
- **AI 技能中心**：不必先找下載網址，可從兩個內建純文字入門技能開始，也能透過 ZIP、資料夾或既有技能進行三步驟匯入。安裝後提供測試提示與原 AI 的使用步驟；檔案安裝成功不等於已在 AI 中執行成功。匯入包一律視為不受信任資料，只檢查與複製，不執行腳本或 hook，不覆寫同名技能；全域治理技能只能作為唯讀來源，不能由新手精靈寫入
- **預覽後才能安裝**：安裝會比對預覽時的內容指紋；來源中途改變就請你重新預覽。切換來源或取消時，過期回應不會把畫面跳回舊技能。「格式可匯入」只代表檔案檢查通過，與 AI 實際執行相容性分開表示。
- **統一對話索引**：搜尋常見 AI 資料夾，也可擴大搜尋或自行選擇對話資料夾。依內容識別單份 JSONL、NDJSON、JSON 訊息陣列與支援的 SQLite 訊息表；SQLite 內不同對話會分開顯示。未知工具的對話以唯讀匯入呈現，不宣稱已接入原工具，也不直接改動其檔案
- **搜尋範圍看得見**：手動重新搜尋會略過舊快取；遇到時間、數量、深度、權限或格式限制會標明未完成，不會把局部結果稱為全機完整掃描
- **還原原生名稱**：對話標題直接讀取各工具的官方紀錄（Codex threads DB、Grok summary.json、Kimi state.json…）
- **搜對話內容，不是只搜標題**：標題是各家工具自己取的，常常跟內容沒關係 ——
  但人記得的是「我那時候在哪一段對話裡討論過 CP950」。
  側欄搜尋同時比對標題與**全部訊息內容**，命中的片段直接列出來（含前後文與說話者），
  點一下就打開那份對話。實測搜「CP950」標題 0 筆、內容 3 份。
  純掃描不建索引：646 份 12 MB 掃一次約 55 ms，建索引省下的時間還不夠付它會過期的代價
- **鍵盤操作**：`/` 跳到搜尋、`Esc` 清掉、`Ctrl+1~6` 切分頁、`Ctrl+B` 收合側欄。
  在輸入框裡打字時不會搶走按鍵
- **專案資料夾分組**：保留各工具原本的工作目錄結構，ChatGPT 式側欄
- **去重**：同一 session UUID 出現多份（跨工具副本 / resume 鏈）自動收攏，保留最新正本
- **時間收納**：一週未用的對話預設收起，保持清單清爽
- **控制 API**（僅 `127.0.0.1`）：重新掃描、狀態與歷史讀取仍可使用；舊 new-work／resume／retry／followup／batch／schedule 與 DevSpace run／continue 執行端點回覆 `409 USE_CHATGPT_CONVERSATION`。`GET /api/dispatches` 只讀，不會 flush pending 或 auto-handoff
- **ChatGPT 對話準備**：首頁、舊主控台、對話續作、辦公室與手機共用同一條 DevSpace 草稿流程。控制台不自動拆單、不挑 CLI 執行者、不貼上或送出訊息，也不替使用者切換 ChatGPT 模型
- **舊派工紀錄（唯讀）**：既有紀錄仍可查看狀態、最後輸出、完整日誌、成本與 Git 差異；等待中的舊工作可嘗試取消。舊紀錄缺少可核實的程序身分時，停止會回覆 `STOP_IDENTITY_UNKNOWN`，不會向 PID 送出停止訊號。畫面上的「重做／續作」只整理成新的 ChatGPT 對話草稿，不呼叫 retry／followup API
- **舊排程紀錄**：內容仍可查看並轉成 ChatGPT 對話草稿；伺服器啟動時不會啟動舊 Scheduler，也不會在背景自動執行
- **📱 手機遙控**：透過 Tailscale 與配對 token 查看舊紀錄和日誌，並可嘗試取消等待中的工作；未核實程序身分的停止請求會被拒絕。新工作、重做與續作只會複製完整 DevSpace 指示並開啟 ChatGPT，不會從手機 POST 新派工、重派或補話。對話、檔案、技能與設定 API 仍不對遙控端開放
- **黑色 / 亮色 / 跟隨系統**：三種主題，選擇會記住
- **垃圾桶**：不是目前在用的工具、太久沒動、或在原本工具裡已封存的對話，
  預設收進垃圾桶。**檔案完全沒有動**，隨時看得回來，也可以單筆「留著」放回主清單
- **地端續聊**：選一份對話，用 LM Studio 已下載的模型帶著近期上下文繼續聊，不依賴雲端額度。尚未準備好時先引導完成設定，不清掉已打好的問題；在你明確送出後，控制台才檢查條件並準備 CPU 推論服務，不需自行操作 Local Server
- **像素辦公室**：把每個 AI 工具具象化成一隻龍，在俯視像素辦公室裡走動、工作、開會，狀態一眼看得出來
- **冒險模式《星火遠征》**　選擇遠征、野外練功或地城，在營地調整策略，收集 48 顆星章。支援本機存檔和備份還原。
- **ai-hub 整合**（選配）：讀取 `~/ai-hub/status.json` 顯示各工具即時限流／活動狀態與既有專案狀態標記；不會因此啟動自動接力

## 搜尋這台電腦的 AI 對話

```bash
python tools/scan_ai.py          # 看掃到哪些 AI 對話來源
python tools/scan_ai.py --deep   # 放寬上限，掃得更徹底
python tools/indexer.py --rescan # 重新掃描並重建索引
python tools/indexer.py --rescan --deep-scan # 擴大有上限的搜尋
python tools/indexer.py --rescan --scan-root /path/to/ai-conversations # 指定對話資料夾
```

來源掃描只讀，不會翻整台硬碟或讀取憑證目錄；索引器另在 `public/data/` 寫入可搜尋的對話副本。一般搜尋有深度、檔案數、時間等上限；擴大搜尋也是有上限的，不代表所有磁碟都已完成。結果與未完成原因可在同步頁查看。

來源快取在 `public/data/sources.json`，背景索引可沿用七天；介面的「重新搜尋」與 `--rescan` 一律重新發現來源。可用 `AI_CONSOLE_SCAN_DIRS` 或重複 `--scan-root` 加入最多八個對話資料夾，不接受整顆磁碟、家目錄或符號連結。SQLite 只讀取可辨識的訊息表，不支援的 schema 會回報，並非任意資料庫皆可匯入。

## 生圖與生影片

```bash
python tools/imagegen.py          # 看這台機器有哪些 AI 能產圖
python tools/kimi_media.py check  # 檢查 Kimi 憑證與端點
```

**Kimi 桌面版是憑證登入的**，不需要另外申請 API key —— `tools/kimi_media.py`
會從桌面版自己的設定檔讀出金鑰與正式端點，接上 image / video / speech：

```bash
python tools/kimi_media.py image --description "…" --output out.png
python tools/kimi_media.py video --description "…" --output out.mp4 --duration 5
```

金鑰只在記憶體裡傳給 SDK，不會印出來也不會寫進 log。

## 從 v1.10.1 原始碼建置正式版

請先確認使用的是 [v1.10.1 標籤](https://github.com/mars-tw/ai-console/tree/v1.10.1) 的原始碼。下列步驟使用正式版設定與連接埠。

此節僅供自行建置原始碼：Node.js 20.19+（20.x）或 22.12+、Python 3.10+（純標準庫，無 pip 依賴）。Windows 免安裝 ZIP 不需要先完成這些開發環境步驟。

```bash
npm install                # 安裝前端依賴
python tools/indexer.py    # 建立對話索引 → public/data/
npm run build              # 建置前端 → dist/
python server/api.py       # 啟動整合伺服器 → http://127.0.0.1:5177/
```

開發模式（熱更新）：`npm run dev`（會同時啟動 API + vite）。

原始碼 ZIP 可用於上述建置與執行；若要執行 `npm run pack` 製作 Windows 發行包，請先使用 `git clone --branch v1.10.1 https://github.com/mars-tw/ai-console.git` 取得含 Git 紀錄的專案。打包要求工作樹乾淨，並以已提交版本的隔離快照建置；輸出到獨立候選目錄，不覆蓋現有安裝。

```bash
npm run verify             # 型別 + 靜態檢查 + 前後端測試，一次跑完
npm test                   # 前後端測試一起跑
npm run test:web           # 只跑前端（vitest）
npm run test:py            # 只跑後端（unittest，純標準庫）
npm run typecheck          # 型別檢查（等同 tsc -b）
npm run lint               # 靜態檢查（零警告）
npm run pack               # 從已提交快照建置 → release/candidates/；自動洩漏檢查
```

> **不要用 `npx tsc --noEmit`。** 根 `tsconfig.json` 是 `"files": []` 的
> references 容器，那道指令會掃 0 個檔案然後回傳 0 —— 看起來過了，其實什麼都沒檢查。
> 少一個 import 都抓不到，直到 `npm run build` 才炸。要嘛 `npm run typecheck`，
> 要嘛 `npx tsc --noEmit -p tsconfig.app.json`（指定專案）。

後端測試刻意用標準庫的 `unittest` 而不是 pytest —— Python 這一側沒有任何 pip 依賴。覆蓋重點包括併發與資料完整性、來源及路徑安全、舊執行端點 fail closed、`GET /api/dispatches` 無副作用、舊工作停止身分檢查與取消，以及發行包的必要檔案與隱私稽核。

地端續聊：安裝 LM Studio、下載完整模型，並在 LM Studio 的 Runtime Manager（`Ctrl+Shift+R`）準備 **CPU llama.cpp (Windows) 2.24.0**。此版的內建安全檢查固定使用該 CPU runtime，不會改用 NVIDIA 推論引擎；不支援或無法確認的硬體狀態會說明原因。若電腦已有 ai-hub 安全檢查或你明確指定檢查程式，會以原設定為準，失敗時不繞過它。只查看設定頁不會載入模型；送出問題後才檢查安全使用條件並準備服務與模型。不要把 LM Studio 的 1234 埠另接成自訂服務。

其他相容服務須提供 `chat/completions` 文字回覆 API。能列出模型時直接選取；只有明確缺少模型清單端點的服務才允許手填，之後仍須測試真正回覆。此版本不支援工具呼叫、圖片或語音輸入。

### 舊版像素辦公室的素材產生管線

下列指令只供維護舊版像素場景。正常執行或建置 2.0 插畫版不需要產圖。

```bash
python tools/imagegen.py                     # 先看這台機器上有哪些 AI 能畫圖
python tools/gen_sheets_grok.py              # 角色：逐格生成 12 個姿勢
python tools/gen_sheets_grok.py kimi --pose 6  # 只重生某一格（以 canonical 為參考）
python tools/pack_sprites.py                 # 切格 → 去背 → 統一比例 → 對齊腳底 → 打包

python tools/gen_office_art.py               # 環境：地板材質 + 家具配件
python tools/gen_office_art.py --only sofa   # 只重生某一件
python tools/pack_props.py                   # 去背 → trim → 依格數縮放
```

**產圖不綁單一 AI。** `tools/imagegen.py` 會探測這台機器上裝了哪些能畫圖的
AI（Grok CLI / Codex CLI / Qwen / kimi 產圖外掛），批次時「一個後端一個執行緒」
平行跑，某一家撞額度就把那件丟回佇列換別家接手。要指定的話用 `--backend grok`。

執行檔位置一律用「設定檔 → 環境變數 → PATH → 常見安裝位置」探測，沒有寫死任何
個人目錄；找不到時可用 `AI_CONSOLE_GROK` / `AI_CONSOLE_CODEX` / `AI_CONSOLE_QWEN`
指定，或設 `KIMI_API_KEY`。

`pack_sprites.py` 做的正規化是動畫不抖的關鍵：每格依 alpha 去除留白、**全部格子套用
同一個縮放比例**（由正面站姿決定）、腳底對齊格內固定基準線。產出
`public/office/sprites/{agent}.png`（4 欄 × 3 列，每格 48×48）。

素材缺席時引擎會退回程式繪製的備援龍，畫面不會開天窗。

## 架構

```
tools/indexer.py           # 對話索引器：掃描 → 正規化 → 去重 → 專案分組 → public/data/*.json
tools/gen_sheets_grok.py   # 角色動作圖生成（派工給 Grok CLI）
tools/pack_sprites.py      # 動作圖 → 引擎用 sprite sheet
tools/imagegen.py          # 共用產圖層：多 AI 後端探測與派工
tools/gen_office_art.py    # 環境材質與家具生成
tools/pack_props.py        # 家具 → 引擎用素材
server/api.py              # 整合伺服器：dist 靜態 + /data 即時資料 + /api 控制端點
server/planner.py          # 舊派工計畫相容邏輯；v1.7.0 公開執行入口不再呼叫
server/rules.py            # 舊工單相容與歷史解析邏輯
server/schedule.py         # 舊排程紀錄格式；啟動時不再開背景 Scheduler
server/tests/              # 後端測試（unittest，無 pip 依賴）
src/components/AskAI.tsx   # 只回答問題的地端模型入口，不派工、不動檔案
src/components/ConversationSync.tsx # 四工具對話同步與逐來源真實狀態
src/components/SkillCenter.tsx      # 技能盤點、安全預覽、衝突處理與原子匯入
src/pixel/                 # 像素辦公室引擎：房間、精靈、尋路、狀態機、渲染
src/rpg/                   # 冒險模式：資料模型、內容表、戰鬥引擎、存檔
src/                       # React + TypeScript + Tailwind 前端
```

路徑全部以 `Path.home()` 推導，無硬編碼使用者目錄。

## 隱私與安全

發版使用 `scripts/package.mjs`：只複製執行所需檔案到新暫存目錄，排除 `dist/data`、個人設定、對話、快取與日誌；不會覆蓋正在使用的本地安裝。
`scripts/audit_release.py` 能檢查資料夾或 ZIP 的版本、必要檔案、本機路徑、配對碼、私密檔名和 Windows 路徑／大小寫衝突。壓縮包通過檢查後，才把本機專屬設定放回本地安裝。
以下 `candidate-xxxx` 請換成打包輸出的實際目錄；此檢查不取代一般機密掃描。

```bash
python scripts/audit_release.py release/candidates/candidate-xxxx/AI控制台-win32-x64 --kind windows --version 1.10.1
python scripts/audit_release.py release/ai-console-source-v1.10.1.zip --kind source --version 1.10.1
```

發佈者可加 `--check-local-pairing`，只在記憶體中比對本機配對碼是否誤入成品；一般檢查與測試不會讀取配對設定。

- 桌面資料與 API 綁定 `127.0.0.1`；只有你開啟手機遙控後，才在 Tailscale 網卡另開受 token 保護的入口。遙控端可準備 ChatGPT 指示、查看舊紀錄並嘗試取消等待中的工作；無法確認身分的停止請求會被拒絕。不開放對話內容、檔案、技能或設定 API
- 索引器對原始對話檔**只讀不寫**
- 清理工具（`tools/cleanup_old.py`）採「封存 → 驗證 → 刪除」流程

只綁 loopback 不等於安全 —— **你用瀏覽器打開的任何網頁都能對 `127.0.0.1` 發請求**。因此所有會產生副作用的端點都要求 Origin 來自本應用自己的頁面；完全沒有 Origin 的請求也會被拒絕。會啟動外部稽核流程的 GET 同樣需要同源檢查。

- **舊執行入口失效關閉**：new-work、resume、retry、followup、batch、schedule 與 DevSpace run／continue 公開端點只回覆 `409 USE_CHATGPT_CONVERSATION`，不建立工單、不開終端、不啟動子行程
- **讀取歷史沒有副作用**：`GET /api/dispatches` 不 flush pending、不重派、不 auto-handoff；啟動伺服器也不啟動舊 Scheduler
- **DevSpace 範圍受限**：專案必須位於 `allowedRoots`；控制台只準備文字與開啟 ChatGPT，不會自動貼上、送出或替使用者切換模型
- **遙控配對**：手機請求須帶配對 token，錯誤嘗試會限速；取消僅適用符合條件的舊工作，未核實程序身分的停止請求會被拒絕，兩者都不會建立新工作
- **金鑰只在記憶體裡**傳給 SDK，不印出、不寫進 log
- **技能包不受信任**：限制檔案數、單檔／總大小、路徑深度與 ZIP 壓縮比；拒絕路徑穿越、symlink/junction、巢狀壓縮檔、敏感憑證檔名、明文金鑰／token／密碼與同名覆寫。預覽與安裝都不執行技能內容；每次只安裝到一個 AI，先寫暫存再原子換入，失敗會清理暫存
- **宣傳截圖有防洩漏閘門**：`scripts/shot.cjs` 拍之前會把畫面上的絕對路徑
  換成中性佔位字串，然後再掃一次；還找得到路徑就整個中止不拍。
  這種洩漏用肉眼檢查會漏 —— 上一版就漏過一次

## License

MIT
