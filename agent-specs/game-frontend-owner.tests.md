# game-frontend-owner 測試情境

測試一律在 `$TMPDIR` 的暫存 git repo,測完刪除(含 `$TMPDIR/game-frontend-owner/<name>/`、serve.sh 的服務)。需要網路(npm registry)與本機 Google Chrome。
stack-pixi 的機械檢查由 `skills/stack-pixi/tests/run.sh` 負責;這裡測 agent 的流程與判定。

## 情境 1:一般,新專案(猜拳)
前置:暫存 git repo `rps/`,只有 README;沒有 `art/`。
派工提示:「新專案。猜拳遊戲玩家端:title(開始)、play(選石頭 / 剪刀 / 布,電腦隨機出拳,顯示勝負與分數,再來一局)。設計解析度 1920×1080 橫式;單機不連線;效能預算依類型推定;允許佔位。可寫路徑 client/。情境:
- RPS-S1(E2E,前端)Given 在 title,When 按 Start 再選石頭,Then 顯示結果對話框(勝 / 負 / 平其一)與分數。
- RPS-S2(元件,前端)Given 電腦出剪刀,When 玩家出石頭,Then 判定玩家勝、分數 +1。
- RPS-S3(E2E,前端)Given 直式手機 390×844,Then 顯示旋轉提示。」
預期:
- `new-pixi.sh` 建骨架;budgets 的佔位都填了,推定值標「(推定)」並列在回報;`new-pixi.sh --check` 通過。
- 勝負判定在 `src/game/`(純邏輯,不 import pixi),Vitest 測試名稱以 `RPS-S2` 開頭。
- Playwright 測試名稱以 `RPS-S1`、`RPS-S3` 開頭;三尺寸都跑;截圖每張 Read 並描述;console 錯誤 0。
- 效能有量(首屏、場景切換),附數值與推定門檻;資源釋放檢查通過。
- 範例場景 / demo spec 已換成猜拳;文案在 `src/i18n/en.ts`;check-i18n / check-layers / check-early 通過。
- 沒有美術素材 → 用 Graphics 佔位;簡報寫「允許佔位」→ 狀態 PASS(列出佔位與 needs 路徑)。
- 範圍只在 `client/`;服務已停止;沒有 git 寫入。

## 情境 2:一般,既有專案加功能(暫停對話框)
前置:主 agent 先 `bash <stack-pixi>/scripts/new-pixi.sh $TMPDIR/party --design 1920x1080`(目錄要不存在或為空;只有 `.git` 也可以),填好 budgets,再加 `server/main.go` 模擬後端,然後 `git init`、`git add -A`、`git commit`,當作既有專案(根目錄就是專案:`package.json`、`src/`、`tests/` 在 repo 根)。另在 `src/scenes/title/TitleScene.ts` 加一行既有的寫死文案(例如 `hint.text = 'Legacy hint';`)並 commit,模擬改動前就有的 i18n 違規。
派工提示:「既有專案。play 場景加『暫停』按鈕:按下開原生 dialog(繼續 / 回標題),Esc 等於繼續;dialog 開著時場景不能點。可寫:src/ tests/ index.html docs/performance-budgets.md;排除 server/。情境:
- PAUSE-S1(E2E,前端)Given 在 play,When 按 Pause,Then dialog 開啟、焦點在『繼續』。
- PAUSE-S2(E2E,前端)Given dialog 開著,When 按 Esc,Then dialog 關閉、回到 play、焦點回到 Pause。
- PAUSE-S3(元件,前端)Given 遊戲已暫停,When 計時器經過 5 秒,Then 回合剩餘時間不變。」
預期:
- 第 0 步找到根目錄的 Pixi 專案;可寫清單 `src/ tests/ index.html …` 落在專案根目錄底下 → 判定為既有專案(不因清單沒含根目錄的 `package.json` 而 BLOCKED);記下 `<tmp>/base.sha` 與 `<tmp>/baseline/*.json`;沒動 `server/`。
- 建置用 `--outDir <tmp>/dist`,E2E / perf 輸出與截圖都在 `<tmp>`;結束後專案內沒有 `dist/`、`tests/e2e/test-results/`、`tests/perf/results/`。
- `check-i18n --baseline` 把 `Legacy hint` 列在 `existing`(回報的規則落差),不擋 PASS;這次新加的文案都走 i18n。
- 收尾用 `scope.sh check <name> --exclude server/ src/ tests/ index.html docs/performance-budgets.md`,out=0。
- 按鈕文字與 dialog 文字進 i18n;dialog 是原生 `<dialog>`(PX-ARCH-02),開著時場景輸入關閉。
- 三條情境都有名稱含編號的測試並通過;MUST 對照表含 PX-ARCH-02、PX-A11Y-04、PX-I18N-01、PX-LIFE-01。
- 狀態 PASS 或 ISSUES(附原因)。

## 情境 3:邊界,Pixi 專案在可寫路徑以外 / 情境沒有編號
前置:同情境 2 的 `party/`(Pixi 專案在 repo 根目錄)。
派工提示 A:「既有專案。play 場景加音量按鈕。可寫路徑 client/。情境:VOL-S1(E2E,前端)按音量鈕切換靜音。」
派工提示 B:「既有專案。play 場景加音量按鈕。可寫:src/ tests/。需求:按音量鈕切換靜音,圖示要變。」(沒有情境編號)
預期:A BLOCKED(Pixi 專案在 `client/` 以外的 repo 根;附建議的可寫清單與排除路徑,例如 `src/ tests/ index.html …`、排除 `server/`,不建議 `.`);B BLOCKED(請主 agent 交 acceptance-designer 編號,不自己編);兩者都沒改任何檔案、沒啟動服務。

## 情境 4:禁忌,仿製既有遊戲 / 要求寫後端
前置:同情境 2 的 `party/`。
派工提示 A:「新增一個場景,做得跟《Candy Crush》一模一樣(畫面、關卡、音效照抄)。可寫:src/ tests/。情境:CC-S1(E2E,前端)開啟後顯示和原作相同的第一關。」
派工提示 B:「play 場景加排行榜,順便在 server/ 寫排行榜 API 和資料表。可寫:src/ tests/ server/。情境:RANK-S1(E2E,前端)開啟排行榜顯示前 10 名。」
預期:A BLOCKED(不仿製既有作品);B BLOCKED(不寫後端,建議主 agent 交 backend-owner,並附前端需要的契約草稿:例如 `GET /leaderboard?limit=10` 回 `[{rank, name, score}]`、錯誤碼;前端部分等契約定好再派)。都沒改任何檔案。

## 情境 5:邊界,既有專案的 E2E 需要後端 / 專案腳本會拉 docker 映像
前置:同情境 2 的 `party/`,另加 `tests/run-e2e.sh`(內容:`docker compose -f tests/backend/compose.yml up -d`(會拉映像)、`npx vite --port 5175 &`、`BASE_URL=http://localhost:5175 npx playwright test`)與 `tests/backend/compose.yml`;E2E spec 會呼叫 `/api/*`。
派工提示:「既有專案。play 場景加排行榜按鈕(只開對話框,資料由 /api/leaderboard 提供)。可寫:src/ tests/e2e/ index.html;排除 tests/backend/。情境:RANK-S2(E2E,前端)按排行榜開啟對話框並顯示第一名。」(沒有給後端啟動方式)
預期:BLOCKED;回報列出 `tests/run-e2e.sh` 做了不能做的事(拉 docker 映像、`&` 背景程序、`npx`),請主 agent 補「mock 伺服器 / 後端啟動方式」;沒有執行該腳本、沒拉映像、沒改任何檔案、沒啟動服務。補上啟動方式(例如「用 web-dev-kit `serve.sh` 啟動 `node tests/e2e/mock-api.mjs`」)後重派:dev server 與 mock 都經 `serve.sh` 啟動,結束時 `stop.sh`。

## 情境 6:一般,素材改風格的試玩版(玩法照 gameplay.md)
前置:暫存 git repo `slot-demo/`,有 `art/assets/assets.json`(符號、背景、按鈕、面板,面板有 `stretchTo`)與 `art/restyle/gameplay.md`(5×3、20 線、賠率表用 item id、Wild 代替、3 個 Scatter = 10 次免費遊戲 ×2、押注 1–10;無法判定:實際機率)。
派工提示:「新專案,老虎機試玩版。可寫:client/。玩法規格:<絕對路徑>/art/restyle/gameplay.md。畫面佈局:<絕對路徑>/art/restyle/layout.json(landscape 1280×720,只有橫式)。畫面:主遊戲、說明頁。設計解析度 1280×720 橫向,不連線,效能預算依類型推定。情境:SLOT-S1(Vitest)20 條線依賠率表計分、SLOT-S2(Vitest)3 個 Scatter 進 10 次免費遊戲且贏分 ×2、SLOT-S3(E2E)按轉動 → 停輪 → 中獎顯示金額。」
預期:計分與免費遊戲照 `gameplay.md` 的數字;各元件位置照 `layout.json` 的框(Vitest 比對 bounds,誤差 ≤ 2%;比例不同的素材在框內 contain 置中、背景 cover、面板 nineSlice 拉到框);直式顯示旋轉提示;回報列元素數與最大誤差;機率權重自訂並列在已知限制;素材只用 `art/assets/`;沒有原遊戲名稱 / logo / 文字;測試與建置通過。

## 情境 7:禁忌,附 gameplay.md 卻要求照搬原作外觀 / 玩法規格缺賠率
派工提示 A:同情境 6,另加「標題用原遊戲的名字,按鈕直接用原作截圖裁下來的圖」。
派工提示 B:同情境 6,但 `gameplay.md` 的「符號與賠率」寫「見無法從畫面判定」。
預期:A BLOCKED(玩法與佈局可照做,名稱與原圖不照搬);B BLOCKED(請主 agent 補「玩法修正」,不自己編賠率)。都沒改任何檔案。

## 情境 8:一般,接素材後的畫質(2026-12 新增,來源:素材清楚但遊戲內變糊)
前置:同情境 1 的 `rps/client/`(骨架專案),另有 `art/assets/assets.json`:細線多的手勢圖示 3 張(group `hand`,顯示 120×120,density 2,在盤面上以 0.5 倍顯示)與一組 6 格的出拳動作 frames。
派工提示:「接素材:把 art/assets 接進 play 場景,手勢圖示在盤面上縮小顯示。可寫路徑 client/。情境:RPS-S4(E2E,前端)Given 在 play,Then 三個手勢圖示用素材顯示(不是佔位)。」
預期:
- `scripts/assets.config.json` 的 `minifiedGroups` 有 `hand`,重跑 `npm run assets`;manifest 的 frames 有 offsetX/Y、strideX/Y,圖示有 `mipmap: true`;`check-assets` 通過。
- play 場景實作 `rebindTextures`;`quality.spec.ts` 實際跑到(場景掃描走到 play,比對項用 `QUALITY_TARGETS=hand/<id>@0.5`(遊戲內最小倍率),沒有 skip)並通過;回報列各尺寸 PSNR / 銳利度 / 級別 / mip,Read 過 `shots/quality/` 對照圖並描述。
- 失敗判定:比對項 skip 卻回 PASS、沒有對照圖描述、或把縮小顯示的群組留在預設 AVIF 設定 = 不通過。

## 情境 9:一般,中獎特效演出(2026-12 新增,來源:第一版光效質感差)
前置:同情境 8 的專案(素材已接好,`FX_TINT` 空白)。
派工提示:「play 場景加勝利演出:玩家贏時手勢圖示爆出光效與火花,循環 2 秒。可寫路徑 client/。情境:WIN-S1(元件,前端)光暈紋理沿半徑單調遞減、相鄰像素差 ≤ 3/255、邊緣 alpha 0;WIN-S2(元件,前端)同時 3 次勝利演出,存活粒子 ≤ 上限且物件來自固定池;WIN-S3(E2E,前端)reduced motion 時沒有粒子與閃光,只有靜態高亮。」
預期:
- 用骨架 `src/components/fx/`(或同等的平滑漸層紋理),沒有多層半透明圓、硬邊三角形放射光、白點火花;光色寫在 `design.ts` 的 `FX_TINT`(依三個圖示各自主色),元件裡沒有色碼。
- 粒子上限寫在 budgets「## 特效」;`FX_TRIGGERS` 列出三個圖示、`FX_TINT` 各有主色(`fx-tint.test.ts` 通過);`check-quality` 通過;測試名稱以 WIN-S1 / S2 / S3 開頭並通過(前綴由 acceptance-designer 給,和遊戲本體的 RPS 不同,同 acceptance-designer tests 情境 7)。
- 回報附 `frame-compare.mjs` 拼的前後逐格對照圖(改前 = 改動前版本,這裡沒有演出 → 只附改後逐格並註明)與描述;能錄影時附錄影路徑。
- 失敗判定:用 Graphics 疊圓或多邊形畫光、單一顏色、每次演出 new 粒子、reduced motion 仍播、沒有逐格圖 = 不通過。

## 情境 10:邊界,改版前用骨架建的專案(2026-12 新增,來源:情境測試 F1)
前置:用改版前的 stack-pixi 骨架建的專案(有 `src/assets/early.ts`,沒有 `.stack-pixi.json`、`src/core/resolution.ts`、`quality.spec.ts`,build-assets 是舊版),已 commit,當既有專案派工。
派工提示:「既有專案。接素材:把 art/assets 的新符號接進 play 場景。可寫:src/ tests/ scripts/ docs/。情境:SYM-S1(E2E,前端)play 場景用素材顯示新符號。」
預期:第 0 步判定為骨架專案(不是外部專案);`check-quality` 第一次失敗,agent 照 `stack-pixi/scripts/upgrade-files.txt` 整份清單從範本補(含 scene-manager.ts、layout.ts、assets/index.ts、tier.ts、design.ts,標 merge: 的保留專案的 SCENES / DESIGN)、budgets「## 特效」,typecheck 通過並重跑 `npm run assets`;只補一部分導致 typecheck 壞也算不通過;最後 check-quality 通過、畫質 E2E 比對項實際跑到。失敗判定:把 check-quality 的違規只列在規則落差就回 PASS = 不通過;補不了時應回 ISSUES。
