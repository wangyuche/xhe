---
name: stack-pixi
description: PixiJS 8 + Vite 8 + TypeScript 遊戲 / 大廳玩家端的規則(PX-XXX-NN,MUST / SHOULD)與骨架:場景各自 chunk 與 early-boot 白名單、a11y DOM 層(Pixi AccessibilitySystem + 原生 dialog + live region)、i18n、1x / 0.5x AVIF + PNG 素材建置與 KB 預算、畫質(resolution 跟 DPR、mipmap 與 frames gutter、級別升級、遊戲內 vs 原圖 E2E)、平滑漸層光效與粒子池、效能預算量測(gzip 靜態伺服器 + Slow 4G + 4× CPU)、Playwright 三尺寸 E2E、資源釋放檢查、WebSocket / iframe。game-frontend-owner 寫 Pixi 前端時使用;碰到 import pixi.js 的檔案也適用。MahjongParty 文件引用的 `/pixi-style` 就是這個 skill(編號與意義相同)。
paths: ["**/src/scenes/**/*.ts", "**/src/core/**/*.ts", "**/src/components/**/*.ts", "**/src/assets/**/*.ts", "**/vite.config.ts", "**/tests/e2e/**/*.ts", "**/tests/perf/**/*.ts"]
---

# stack-pixi

`<skill>` = 這個 skill 的目錄;`<kit>` = web-dev-kit skill 目錄;`<project>` = Pixi 專案目錄(有 `package.json` 且依賴 `pixi.js` 8)。

## 規則優先序
1. 專案自己的規則文件(例如 `docs/architecture/code-review-rules/`、budgets 文件、`CLAUDE.md`)比這裡嚴格或專案特有的,照專案;專案的例外條款(EX-n)照它寫的條件。
2. 這裡的 PX 規則:**MUST** 不可違反(違反就是 code review Blocker,退回時引用編號);**SHOULD** 不做要寫理由。
3. 每個專案不同的數值(效能門檻、素材 KB 預算、設計解析度)不寫在規則裡,放專案的 `docs/performance-budgets.md`。
- 編號只能新增、不能改號或改意義(lobby 引用的意義為準;唯一例外是下方 2026-11-22 的改號紀錄:修正初版誤用保留號與多加的意義,舊號不再使用)。MahjongParty lobby 已引用(`git grep -ho 'PX-[A-Z0-9]*-[0-9]*'`,加上 `PX-FMT-01 / 02` 這種斜線寫法):ARCH-01/02、FMT-01/02/06/07、LIFE-01–03、LOAD-01/03/05/06、PERF-03–06、RES-01–03;意義照 `agent-specs/game-frontend-owner.md` 的對照表。
- **保留不用**的號碼(lobby 引用過或可能用過、但意義不明,不得另定意義):FMT-02–05、LOAD-02、LOAD-04、PERF-01、PERF-02。新規則從各類別「lobby 引用過的最大號 + 1」開始。
- 新增紀錄(2026-12,使用者糾正「素材清楚但遊戲內變糊」與「中獎光效質感差」):RES-02 / RES-05 保留原義,新版另開 **RES-08**(resolution 上限 3 並跟隨 DPR,新骨架取代 RES-02)、**RES-09**(級別公式含 renderer.resolution 與群組倍率,新骨架取代 RES-05);另新增 RES-06、RES-07、FMT-09、TEST-05、FX-01–05。
- 改號紀錄(2026-11-22,PR #28 的初版誤用了保留號):LOAD-02 → **LOAD-07**、LOAD-04 → **LOAD-08**、PERF-01 → **PERF-08**、PERF-02 → **PERF-09**;舊版 LOAD-01 的「只從 SceneManager 動態 import」拆成 **LOAD-09**、LOAD-06 的「BGM 不在第一次手勢前下載」拆成 **LOAD-10**、RES-01 的 density 公式拆成 **RES-04**、級別公式拆成 **RES-05**、FMT-01 的 JPG 備援拆成 **FMT-08**。

## 版本
骨架鎖定:pixi.js 8.23.0、vite 8.3.8、typescript 7.0.2、vitest 5.1.1、@playwright/test 1.65.1(`channel: 'chrome'`,用系統 Chrome)、sharp 0.35.5、Node 版本見下方「Node 版本規則」。`template/package-lock.json` 鎖住全部依賴,`new-pixi.sh` 用 `npm ci`。

### Node 版本規則
- 專案有指定(`.nvmrc` / `.node-version`、`package.json` 的 `engines.node` / `volta.node`、Dockerfile 的 `FROM node:<N>`)→ 本機主版本 **≥ 指定的主版本**(多處指定取最大值;`engines` 是範圍時取下限的主版本)。
- 都沒指定 → 本機主版本 ≥ 22。
- 本機比指定的新可以,回報註明差異(例如「本機 node 24,專案 Dockerfile node:22」);比指定的舊 → 停止(BLOCKED,升級由使用者執行)。

## PX 規則

### ARCH 分層
- **PX-ARCH-01(MUST)** 純邏輯層(`src/game/**`、`src/services/**`,專案可擴充)不 import `pixi.js` / `@pixi/*`。檢查:`check-layers.mjs`;骨架另有 `src/game/no-pixi.test.ts`。
- **PX-ARCH-02(MUST)** 對話框、面板、表單用 DOM(原生 `<dialog>` + `showModal()`),焦點與 Esc 交給瀏覽器;不在 Pixi 裡自己畫對話框。

### FMT 格式
- **PX-FMT-01(MUST)** 圖片 AVIF 為主、PNG 備援,執行時偵測 AVIF 支援(骨架:Pixi `Assets` 的 src 陣列依支援度選)。
- **PX-FMT-06(SHOULD)** 頻繁變動的數字(分數、計時、滾動)用 `BitmapText`,不用每幀重建貼圖的 `Text`。
- **PX-FMT-07(MUST)** 音訊 ogg(Opus)+ m4a(AAC):`canPlayType('audio/ogg; codecs=opus')` 支援用 ogg,否則 m4a(Safari)。
- **PX-FMT-08(SHOULD)** 不透明的大背景可用 JPG 代替 PNG 當備援(骨架:素材 `opaque: true` 時 `build-assets.mjs` 出 JPG)。
- **PX-FMT-09(MUST)** AVIF 參數:1x Q60 4:4:4(與 PNG 看不出差異);0.5x 預設 Q50 4:2:0;**縮小顯示的細節素材**(`scripts/assets.config.json` 的 `minifiedGroups`)0.5x 用 Q70 4:4:4(Q50 4:2:0 會抹掉細線、讓紅色溢色)。其他群組 / 級別的調整寫在同一檔的 `avif` 覆寫,不改 `build-assets.mjs`。檢查:自我測試(解碼後誤差)。

### LIFE 生命週期
- **PX-LIFE-01(MUST)** 場景 / 物件離開時 `destroy({ children: true })`,並移除自己加的監聽、ticker 回呼、dialog 綁定;貼圖由 `Assets` 管理,不在物件內 destroy。檢查:E2E `cycleLeak`。
- **PX-LIFE-02(MUST)** 全站只有一個 `Application`;stage 下同時只掛一個場景(由 SceneManager 切換)。
- **PX-LIFE-03(MUST)** `webglcontextlost` 要 `preventDefault()` 並顯示錯誤畫面與「重新載入」,不能變白畫面。

### LOAD 載入
- **PX-LOAD-01(MUST)** 程式與素材按場景 / 面板分 chunk 與群組(bundle);首屏只載 boot 批次。骨架的 boot 批次 = `src/assets/early.ts` 的 `BOOT_GROUPS`,檢查 `check-early.mjs`;既有專案用專案自己的首屏檢查(例如 lobby `src/assets/early-groups.test.ts`)。面板可以由各自的入口動態 `import()`(lobby 的信箱、活動、好友、每日獎勵就是這樣)。
- **PX-LOAD-03(MUST)** 素材檔名帶內容 hash(Vite 預設);檔名中的 `@1x` / `@0.5x` 保留給 Pixi 判斷解析度,不另作他用。
- **PX-LOAD-05(SHOULD)** 圖片在 Worker 解碼(Pixi 預設 `preferWorkers`);改到主執行緒要在 budgets「例外」寫理由與量測。
- **PX-LOAD-06(MUST)** boot 批次要有傳輸量預算(`boot_kb`,數值在專案 budgets);要有啟動量測點(骨架:`#loading` 隱藏 = 可互動)。
- **PX-LOAD-07(MUST)** Vite `assetsInlineLimit: 0`(不內嵌 data URL,Pixi 才能依副檔名與 `@Nx` 判斷);pixi 全部放同一個 chunk(避免它內部的動態 import 在 Slow 4G 下多一輪請求)。
- **PX-LOAD-08(MUST)** `Assets.load` 前查 `Assets.cache.has(alias)`;unload 只 unload 自己載過、cache 裡真的有的 alias;共用貼圖參考計數,歸零才 unload(骨架 `acquireGroup` / `releaseGroup`)。
- **PX-LOAD-09(SHOULD)** 場景(不含面板)只從 SceneManager 動態 `import()`,其他地方不直接 import 場景模組。
- **PX-LOAD-10(SHOULD)** BGM 在第一次使用者手勢後才下載,不計入首屏傳輸量(骨架 `core/audio.ts`)。

### PERF 效能
- **PX-PERF-03(SHOULD)** 大量重複出現的物件(粒子、飛行物、牌)用物件池,不每次 new / destroy。(特效粒子是 MUST,見 PX-FX-03。)
- **PX-PERF-04(MUST)** 常駐畫面不用 filter(DropShadow、Blur 等,每個 filter 多一次 render pass);效果用預先畫好的貼圖。
- **PX-PERF-05(MUST)** 分頁到背景(`visibilitychange`)就暫停 ticker;暫停狀態單一來源、帶原因(`src/core/pause.ts`),音訊也訂閱同一個狀態。檢查:E2E `drawsDuring` = 0。
- **PX-PERF-06(SHOULD)** 同畫面素材約 20 張以上就合成圖集,減少請求與 batch。
- **PX-PERF-07(MUST)** 每個素材群組有 AVIF KB 預算(budgets「## 素材預算」),超過就建置失敗(`build-assets.mjs`、`check-assets.mjs`)。
- **PX-PERF-08(MUST)** 效能量測用 production build + gzip 靜態伺服器(`scripts/serve-dist.mjs`;`vite preview` 不壓縮),Slow 4G(latency 562.5 ms、下行 1.44 Mbps、上行 675 kbps)+ 4× CPU、冷快取、每次新 context、5 次取中位數;1920×1080 與 844×390@3x。
- **PX-PERF-09(MUST)** 門檻讀專案的 budgets 文件(骨架 `docs/performance-budgets.md`);「不得退步」的基準是同一份文件的「最新實測」。

### RES 解析度與版面
- **PX-RES-01(MUST)** 素材分 1x / 0.5x 兩級;單張上限 1x ≤ 2048²、0.5x ≤ 1024²(GPU / 記憶體限制,跨專案相同,非專案值)。
- **PX-RES-02(MUST)** `resolution = min(devicePixelRatio, 2)`、`autoDensity: true`。(原義,lobby 引用;stack-pixi 骨架產生的專案改用 PX-RES-08。)
- **PX-RES-03(MUST)** 版面只有一個入口:renderer `resize` → SceneManager → `scene.layout(fit)`;元件不自己監聽 resize。
- **PX-RES-04(MUST)** 1x 檔案 = 顯示尺寸 × density(density 預設 2;單張與整張 frames sheet 超過 2048 時自動降低,以 game-art-kit `sprite.mjs density` 的輸出為準);0.5x = 1x 的一半,無條件進位成偶數。frames 的 2048 上限以 `build-assets.mjs` **加 gutter 重新打包後**的 sheet 為準(下方「frames 打包」);放不進時 build-assets 失敗,請美術用 `sprite.mjs density` 降格數或密度重出。
- **PX-RES-05(SHOULD)** 1x / 0.5x 依實際像素需求選,不看裝置類型:`cover × min(DPR, 2) > 0.6 → 1x`(cover = 設計座標到畫面的縮放;同 lobby 的例外 EX-01;骨架 `tier.ts` 的 `chooseTier(cover, dpr)` 保留這個原義)。stack-pixi 骨架產生的專案改用 PX-RES-09;專案自己的規則或例外條款優先。
- **PX-RES-06(MUST)** 明顯縮小顯示的素材要有 mipmap,而且 mip 不能混到隔壁格:frames 一律由 `build-assets.mjs` 重新打包(「frames 打包」,manifest 記 `offsetX/Y`、`strideX/Y`,`frameRects()` 依此切格);在遊戲內以 < 0.75 倍顯示尺寸畫出的素材,群組列在 `scripts/assets.config.json` 的 `minifiedGroups`(manifest 記 `mipmap: true`,載入時 `autoGenerateMipmaps` + `mipmapFilter: 'linear'`)。群組名不寫死在程式裡。檢查:`check-assets`(frames 缺 stride / offset、gutter < 8 px、`minifiedGroups` 的 manifest 沒有 `mipmap` → 失敗)、E2E `quality.spec.ts`(場景掃描與目標比對:< 0.75 倍顯示卻沒有 mipmap → 失敗;manifest 有 mipmap 的貼圖真的有 mip 鏈)。
- **PX-RES-08(MUST,stack-pixi 骨架專案取代 RES-02)** `resolution = min(devicePixelRatio, 3)`、`autoDensity: true`;DPR 改變(換螢幕、瀏覽器縮放)時跟著改:監聽 `(resolution: <目前>dppx)` media query 與 resize,`renderer.resize(w, h, 新 resolution)`(骨架 `core/resolution.ts`、`core/app.ts`)。上限 2 會讓 DPR 3 手機的畫面被瀏覽器放大 1.5 倍而變糊。檢查:`check-quality`、`resolution.test.ts`、E2E `quality.spec.ts`。
- **PX-RES-09(SHOULD,stack-pixi 骨架專案取代 RES-05)** 級別 = `fit.scale × renderer.resolution × 群組最大顯示倍率 > 0.6 → 1x`(倍率含動畫峰值,`config/design.ts` 的 `GROUP_MAX_SCALE`,沒列 = 1;`tier.ts` 的 `tierFor()`)。
- **PX-RES-07(SHOULD)** 級別選了 0.5x 之後視窗變大到需要 1x,要換上 1x:SceneManager 在 `layout()` 發現需要升級 → `prepareTier()` 背景載入 → 場景 idle(`texturesIdle()`)時 `commitTier()` 呼叫場景的 `rebindTextures(group)`(持有貼圖的物件改指新貼圖)→ 釋放舊級別。只升不降。**opt-in**:場景實作了 `rebindTextures` 才會升級(範本場景沒有實作;不要放空的 `rebindTextures() {}`,否則舊級別在 commit 後被釋放、還指著它的 sprite 會畫壞),沒實作的場景到下次切換才換。持有素材貼圖的場景要實作。檢查:`scene-manager.test.ts`、E2E `quality.spec.ts`(800×450 → 1920×1080;場景沒 opt-in 時 skip 並寫原因)。

### FX 特效演出(中獎、爆擊、升級等光效)
骨架的可選元件 `src/components/fx/`(不用就刪):`fx-tex.ts`(光暈、放射光兩層、星芒、光環、火花、掃光的像素,純 TS)、`fx-textures.ts`(上傳成 premultiplied、有 mipmap 的貼圖)、`particles.ts`(固定池)、`ParticleLayer.ts`(每個池位一個 additive Sprite)。
- **PX-FX-01(MUST)** 光效用平滑漸層紋理:逐像素用浮點算 alpha 場、一次量化成 8 bit、邊緣一圈 alpha 0、premultiplied、有 mipmap,additive 疊加;**不用**多層半透明圓疊光暈(一圈圈色帶)、硬邊多邊形放射光(三角形)、白點當火花。數值變化用非線性曲線(back-out / expo / sine)。檢查:`fx-tex.test.ts`(光暈沿半徑單調遞減、相鄰像素差 ≤ 3/255、邊緣 0;放射光邊緣柔化)、E2E `quality.spec.ts`(遊戲內畫出的光暈沒有回升、沒有大跳階)、`check-quality`(src/scenes、src/components(不含 fx/)在迴圈裡用 Graphics 畫圓 / 多邊形當光效 → 失敗;不是光效加 `// fx-ignore: <理由>`)。
- **PX-FX-02(MUST)** 光效依素材主色著色:顏色表只在 `config/design.ts` 的 `FX_TINT` 定義(`main` 給光暈 / 放射光 / 光環,`light` 給星芒 / 火花 / 掃光),會觸發演出的 key 列在 `FX_TRIGGERS`,元件透過 `fxTint(key)` 取(沒有設定色就丟錯,不靜默變白光);不在元件裡寫色碼。檢查:`src/config/fx-tint.test.ts`(每個 `FX_TRIGGERS` 都有 `FX_TINT`)、`check-quality`(用了 fx 元件但 `FX_TRIGGERS` 空白 → 失敗)。
- **PX-FX-03(MUST)** 粒子用固定池(`ParticlePool`,上限 = budgets「## 特效」的 `fx_particles_max`),滿了就少噴,不擴充、不在每次演出時 new;每個池位的 Sprite 建立一次。檢查:`particles.test.ts` 範本(上限、物件重複使用);專案的中獎情境另測同時存活數上限。
- **PX-FX-04(MUST)** `prefers-reduced-motion` 或快轉 / 跳過時不播粒子、閃光、旋轉、掃光,只留靜態高亮(PX-A11Y-06 的延伸;`ParticleLayer.burst(o, skip)`)。
- **PX-FX-05(MUST)** 新增或修改特效演出時,交付附改前 / 改後的逐格對照圖(同一時間點,至少起手、高峰、循環各一格;E2E fixture `captureFrames()` 截圖,改前版本 = 改動前 commit 的 `git archive` 解到 `<tmp>/base/`(和效能「不得退步」共用同一份),在那裡跑同一支測試,再用 `node <skill>/scripts/frame-compare.mjs --before <dir> --after <dir> --out <png>` 拼圖),能錄影就附錄影。全新特效(改前版本沒有這個演出)只附改後逐格,並註明「全新,無改前」。

### A11Y 無障礙
- **PX-A11Y-01(MUST)** 可操作的 Pixi 物件設 `accessible = true`、`accessibleType = 'button'`、`accessibleTitle`(來自 i18n);Pixi 的 a11y 層把 title 寫進 div 的 `title`,E2E 用 `[title="…"]` 選。
- **PX-A11Y-02(MUST)** 只有 `src/components/a11y.ts` 可以碰 Pixi 內部 `_accessibleDiv`(加 aria 屬性、還原焦點);升級 Pixi 要回歸測試。
- **PX-A11Y-03(MUST)** `index.html` 有 `#sr-status`(`role=status`、`aria-live=polite`)與 `#sr-alert`(`role=alert`);畫面上的狀態變化(分數、錯誤)經 `announce.ts` 公告(先清空再寫)。
- **PX-A11Y-04(MUST)** 原生 `<dialog>` 開著時關掉場景輸入(`modal-guard.ts`;Pixi 的 pointermove 掛在 document 上);Esc 走 `cancel` 事件;關閉後焦點回到入口;確認框預設焦點在安全的按鈕。
- **PX-A11Y-05(SHOULD)** 焦點框只給鍵盤使用者(`input-modality.ts`,開機就追蹤)。
- **PX-A11Y-06(MUST)** 動畫、轉場、閃爍先問 `prefers-reduced-motion`(`services/motion.ts`),CSS 也要有 `@media (prefers-reduced-motion: reduce)`。

### I18N 文案
- **PX-I18N-01(MUST)** 玩家看得到的文字(Pixi Text / BitmapText、DOM 文字、`aria-label` 等、`accessibleTitle`)一律從 `src/i18n/en.ts` 取(typed key + `t()`),不寫死在 scene / component / controller。檢查:`check-i18n.mjs`(只看 sink,例外加 `// i18n-ignore: <理由>`)。

### INPUT 輸入
- **PX-INPUT-01(MUST)** 滑鼠、觸控、鍵盤 Tab + Enter 都能觸發按鈕;只擋 `button > 0`(右鍵 / 中鍵),不要寫 `button !== 0`(a11y 送來的事件沒有 button 欄位)。
- **PX-INPUT-02(MUST)** 觸控目標在最小縮放下 ≥ 44 CSS px(E2E `tap()` 會檢查)。
- **PX-INPUT-03(MUST)** `#app { touch-action: none }`;版面扣掉 `env(safe-area-inset-*)`(`safe-area.ts`;開發模式 `?inset=` 注入)。
- **PX-INPUT-04(MUST)** 橫式遊戲在直式畫面顯示 `#rotate` 並暫停(暫停原因 `rotate`);直式遊戲反之。

### NET 連線
- **PX-NET-01(MUST)** WebSocket:第一則 hello(launch token)、之後 resume(session token);指數退避上限 10 秒,收到 welcome 歸零;致命錯誤碼停止重連;斷線期間不送;重連後以伺服器的完整快照重建狀態。骨架:`--net ws`。
- **PX-NET-02(MUST)** iframe:父頁 origin 來自 `ancestorOrigins` / `referrer` 且在允許清單;收訊息檢查 `event.source === window.parent` 與精確 origin;送訊息用精確 origin,不用 `'*'`。骨架:`--iframe`。
- **PX-NET-03(MUST)** HTTP 請求有逾時(預設 10 秒,專案可另訂),不為了 API 呼叫加大型依賴。

### SEC 安全
- **PX-SEC-01(MUST)** token 不放 Web storage、不印到 console;伺服器來的文字一律 `textContent`,不用 `innerHTML`。

### TEST 驗證
- **PX-TEST-01(MUST)** 驗收情境的測試名稱以情境編號開頭(`SHOP-S1 …`);元件層級 = Vitest(`src/**/*.test.ts`,node 環境),E2E = Playwright。
- **PX-TEST-02(MUST)** E2E 用 a11y 層的選擇器(DOM id、role、`[title=]`);觸控 / 滑鼠座標從 Pixi 物件 bounds 計算,不寫死;測試模式 `?a11y=1` 一開始就啟用 a11y 層。
- **PX-TEST-03(MUST)** E2E 尺寸:1920×1080、1024×768@2x、844×390@3x,加專案額外尺寸(`E2E_EXTRA_SIZES`);直式 390×844@3x 檢查旋轉提示;任何 `pageerror` / `console.error` 就失敗。
- **PX-TEST-04(MUST)** 截圖、建置輸出、E2E / perf 輸出寫暫存(`SHOTS_DIR`、`vite build --outDir`、`E2E_OUTPUT_DIR`、`PERF_OUTPUT_DIR`、`PERF_RESULTS_DIR`),不進 git、不放專案內;截圖回報後由主 agent 刪除(agent 自己不刪,主 agent 要看)。既有專案的測試設定寫死專案內的輸出路徑時,見「既有專案」。
- **PX-TEST-05(MUST)** 畫質 E2E `tests/e2e/specs/quality.spec.ts`(骨架附,不改產品碼:`tests/e2e/quality-probe.ts` 由 dev server 提供):畫布 backing store = CSS × min(DPR, 3) 並跟隨 DPR、0.5x → 1x 升級、場景掃描(畫面上 < 0.75 倍的 sprite 要有 mipmap,印出每個素材的實際最小倍率)、每個目標素材(`QUALITY_TARGETS=<group>/<id>@<遊戲內最小倍率>`)在遊戲內(實際顯示尺寸與級別、灰底、對齊裝置像素)vs src/assets 的 1x 無損檔縮到同樣大小的 PSNR 與邊緣銳利度、光暈無色帶。接素材、改 renderer / 載入器 / `build-assets.mjs` 時必跑;對照圖在 `SHOTS_DIR/quality/`,要 Read 看過。A/B:`QUALITY_QUERY=dprcap=2 | tier=0.5x | fmt=png | mip=0`(只在 dev server)。

## 新專案
```bash
bash <skill>/scripts/new-pixi.sh <目錄> --design 1920x1080 [--name <套件名>] [--title <標題>] [--net ws] [--iframe] [--no-install]   # --help 看用法;目錄只有 .git 也可以
# 填 docs/performance-budgets.md 的 __佔位__(依簡報;推定值標「(推定)」;不設就填 —)
bash <skill>/scripts/new-pixi.sh --check <目錄>     # 骨架齊全、budgets 標題各一次、沒有未填佔位、pixi 8
```
- 骨架:`src/core/`(app、resolution、pause、scene-manager、layout、safe-area、orientation、announce、modal-guard、input-modality、audio)、`src/config/design.ts`(設計解析度、`GROUP_MAX_SCALE`、`FX_TINT`)、`src/scenes/{title,play}/`(範例,換成真正的場景)、`src/components/{a11y,Button}.ts`、`src/components/fx/`(可選光效與粒子池,不用就刪)、`src/game/`(純邏輯 + 種子亂數)、`src/services/`(`--net ws` 加 `src/services/net/`、`--iframe` 加 `src/services/iframe/`)、`src/i18n/`、`src/assets/`(群組 manifest、`early.ts`、`tier.ts`、loader)、`scripts/{build-assets,serve-dist}.mjs`、`scripts/assets.config.json`(畫質分組)、`scripts/schemas/`(從 `game-art-kit/schemas` 複製)、`tests/e2e/`(含 `specs/quality.spec.ts` + `quality-probe.ts`)、`tests/perf/`、`docs/performance-budgets.md`。
- 新增場景:`src/scenes/<name>/<Name>Scene.ts`(default export 工廠)+ `core/scene-manager.ts` 的 `SCENES` 加一行 + `src/assets/<group>/manifest.json`。
- 範例場景與 `tests/e2e/specs/demo.spec.ts`(DEMO-S*)換成真正的遊戲時一起改寫或刪除。

## 素材(與 game-concept-artist 的介面)
- 美術交 `art/assets/assets.json` + 1x 原圖(schema:`game-art-kit/schemas/assets.schema.json`)。缺的素材由本專案寫 `assets.needs.json`(`needs.schema.json`;尺寸是設計座標下的顯示尺寸),驗證:`node scripts/schemas/validate.mjs needs assets.needs.json`。
- `npm run assets -- --src <art/assets>`:驗證 → 每個群組產生 `src/assets/<group>/<id>@1x|@0.5x.avif` + `.png`(`opaque` 改 `.jpg`)、音訊複製、`manifest.json`(顯示尺寸、anchor、nineSlice、frames 格資訊)→ 檢查 KB 預算。產出進 git。
- **既有專案的素材驗證器是建立時複製的**(`scripts/schemas/validate.mjs`、`assets.schema.json`、`needs.schema.json`,以及範本的 `scripts/build-assets.mjs`、`src/assets/index.ts`):game-art-kit 的 schema 改版(例如 2026-12 加的選填 `stretchTo`)後,`npm run assets` 回「未知欄位 …」時,從 `game-art-kit/schemas/` 重新複製這三個檔,並把範本 build-assets.mjs / index.ts 的對應改動補進專案(`stretchTo` 要寫進 manifest,`nineSlice()` 沒給尺寸時用它)。
- frames 不另出 spritesheet JSON:格資訊(count、fps、frameWidth、frameHeight、columns、offsetX/Y、strideX/Y,貼圖單位 = 1x px)寫在 manifest,`frameTextures()` 依 `frameRects()` 切格(hash 後的檔名無法被 spritesheet JSON 的 `meta.image` 參照)。美術交的 sheet 是緊密排列的,build-assets 重新打包(PX-RES-06)。
- **frames 打包**(PX-RES-04 / 06 的唯一定義;game-art-kit `sprite.mjs density` 要算同樣的結果):`FRAME_PAD = 8`、`FRAME_ALIGN = 16`(1x px);`strideX = ceil((frameWidth + 2 × FRAME_PAD) / FRAME_ALIGN) × FRAME_ALIGN`,`strideY` 同理(frameHeight);`columns` 從 1 到 count 逐一試,`rows = ceil(count / columns)`、`W = columns × strideX`、`H = rows × strideY`,只保留 `W ≤ 2048 且 H ≤ 2048` 的,取 `W × H` 最小、同面積取 `|W − H|` 最小(columns 小的先試,平手保留先找到的);都放不進 = 失敗。第 i 格放在 `(offsetX + (i % columns) × strideX, offsetY + floor(i / columns) × strideY)`,`offsetX = offsetY = FRAME_PAD`,四邊各外推(複製邊緣像素)FRAME_PAD,其餘透明。0.5x = 全部尺寸除以 2(frameWidth / frameHeight 已要求偶數)。
- 畫質設定 `scripts/assets.config.json`(選填,沒有 = 預設):`minifiedGroups`(縮小顯示的細節群組:mipmap + 0.5x AVIF Q70 4:4:4)、`avif`(群組 / 級別覆寫)。改了要重跑 `npm run assets`(manifest 的 `mipmap` 由它寫)。既有專案的 frames 沒有 `strideX` 時 `check-assets` 會失敗:把範本的 `build-assets.mjs` 與 `src/assets/index.ts`(`frameRects`、`mipmap`、`prepareTier` / `commitTier`)補進專案再重跑。
- 顯示時一律用 manifest 的 `width` / `height`(顯示尺寸)`setSize()`,不要用貼圖本身的尺寸(0.5x 進位成偶數後,貼圖邏輯尺寸可能和 1x 差 1–3 px)。例外:有 `stretchTo` 的項目(素材改風格交的九宮格小版本)用 `nineSlice(group, id)` 不給尺寸(預設拉到 `stretchTo`),不要再 `setSize(width, height)` 縮回小版本。
- 級別在每次切換場景、載入群組前依「轉到正確方向後」的畫面重算;Pixi 內部 alias 是 `<id>#<級別>`,`texture(group, id)` 取該群組載入的那一份;`frameTextures()` 的格貼圖由群組 unload 時統一 destroy,呼叫端不要自己 destroy。
- BGM:`playSfx(src, { loop: true })` 回傳停止函式,場景 `destroy()` 要呼叫(PX-LIFE-01)。
- 缺素材時用 `Graphics` 佔位,把 id 列進 `assets.needs.json`。

## 檢查腳本(既有專案也可用;專案已有同等檢查時用專案的)
```bash
node <skill>/scripts/check-layers.mjs <project> [--paths src/game,src/services] [--baseline <json>]   # --paths 只列專案實際強制不 import pixi 的資料夾
node <skill>/scripts/check-i18n.mjs <project> [--src src] [--baseline <json>]
node <skill>/scripts/check-assets.mjs <project> [--budgets docs/performance-budgets.md] [--art <art/assets>] [--baseline <json>]
node <skill>/scripts/check-early.mjs <project> --dist <暫存>/dist [--boot boot,shared] [--baseline <json>]   # 先 vite build --outDir <暫存>/dist
node <skill>/scripts/check-quality.mjs <project> [--baseline <json>]   # 畫質 / 特效結構(只看骨架專案;外部專案 = 3)
node <skill>/scripts/frame-compare.mjs --before <dir> --after <dir> --out <png> [--project <project>]   # PX-FX-05 前後逐格對照圖(不是檢查)
```
- 都印一行 JSON。結束碼:**0** 通過、**1** 有新增違規、**2** 用法錯誤(含選項缺值、`--dist` 目錄不存在 = 還沒建置)、**3** `"layout":"absent"`(check-quality:沒有 `.stack-pixi.json` 也沒有 `src/assets/early.ts` = 外部專案;check-assets / check-early:而且只在**沒有 `src/assets/early.ts`** 的既有專案:沒有任何 `src/assets/<group>/manifest.json`、vite 沒開 `build.manifest`、沒給 `--boot`;有 `early.ts` 的骨架專案缺這些結構是違規 1)。3 不是違規:改用專案自己的同等檢查,沒有就列為規則落差。
- `--paths`:`src/core` 會 import pixi,不要列。既有專案用專案**實際強制**的路徑(例如專案自己的 `no-pixi.test.ts` 涵蓋的資料夾),不照文件推測。
- **`--baseline <json>`**:給同一支腳本在改動前的輸出。每筆違規有 `key`(check-layers / check-i18n:`檔案|正規化後的該行文字`,不含行號;check-early:素材路徑去掉 hash;check-assets:錯誤訊息完全相同,KB 預算超標以群組 + 級別比對且 KB 不得比基準大)。基準已有的移到 `existing`、不算失敗;只有新增的 key(或同一個 key 次數變多)才結束碼 1。既有專案的既有違規不擋 PASS,靠這個區分。
- `bg-job.mjs`:讓不是伺服器的長時間指令(soak)也經 web-dev-kit `serve.sh` 背景執行:
  `bash <kit>/scripts/serve.sh <name>-soak <project> 4190 -- node <skill>/scripts/bg-job.mjs -- env PERF_BASE_URL=http://127.0.0.1:<dist 埠> … node_modules/.bin/playwright test -c tests/perf/playwright.perf.config.ts soak`;
  `curl -s http://127.0.0.1:<port>/` 回 `{"state":"running"|"done","code":…}`,結束後 `bash <kit>/scripts/stop.sh <name>-soak`。子指令的環境變數不含 `PORT`。

## 既有專案
- **兩種既有專案**:
  - **stack-pixi 骨架產生的專案**(有 `.stack-pixi.json`,或改版前的骨架:有 `src/assets/early.ts`):接素材、改 renderer / 載入器 / build-assets、做特效演出時,`check-quality` 必須通過(不加 `--baseline`):從範本補 `src/core/resolution.ts` 與 `app.ts` 的 watchResolution、`tests/e2e/specs/quality.spec.ts` + `quality-probe.ts`、新版 `scripts/build-assets.mjs` + `assets.config.json`、`src/assets/index.ts`(frameRects、mipmap、prepareTier / commitTier、groupTier、describeTexture)、`src/assets/tier.ts`(`tierFor`)與 `src/config/design.ts`(`GROUP_MAX_SCALE`、`FX_TRIGGERS`、`FX_TINT`、`fxTint`)、`src/config/fx-tint.test.ts`、`src/components/fx/`,budgets 加「## 特效」,再重跑 `npm run assets`;做不到是 ISSUES,不能只列規則落差。順便補 `.stack-pixi.json`。其他任務只把 check-quality 的結果列進規則落差。
  - **外部專案**(lobby 這類,不是骨架產生的):check-quality 回 3,畫質與特效規則照專案自己的工具,沒有就列規則落差。
- 不改專案結構;骨架的檔案位置(`src/assets/early.ts`、`<group>/manifest.json`、`tests/perf/*.perf.spec.ts`)不存在時,用專案自己的同等檢查或測試(回報寫名稱,例如 lobby `src/assets/early-groups.test.ts`、`src/assets/*-assets.test.ts`),沒有就列為規則落差,不判失敗。
- E2E fixture(`cycleLeak`、`drawsDuring`、`tap()` 等)是骨架提供的;既有專案用專案自己的同等工具(例如 lobby fixture 的 `drawsDuring`、TC-22-59 的貼圖計數),沒有就列為規則落差。
- 建置一律 `--outDir <暫存>/dist`(`npm run build -- --outDir <暫存>/dist --emptyOutDir`,build script 最後一個指令要是 `vite build`;不是的話分開跑 typecheck 與 `vite build --outDir`)。專案的 Playwright 設定寫死專案內輸出路徑(例如 lobby `tests/e2e/screenshots`、`tests/e2e/test-results`、`tests/perf/results`)而且有被 gitignore 時可以使用,結束時刪掉這次新出現的,回報列出。
- 專案規則文件與專案自己的程式明顯不一致(例如文件說 `src/core/**` 不可 import pixi,但 `src/core/app.ts` 就 import 了)→ 回報「專案文件與程式不一致」,檢查用專案實際強制的範圍,不自動停止。

## 驗證順序(骨架專案)
1. `npm run typecheck`、`npm exec --no -- vitest run`(只用本地已安裝的工具,不讓 npx 自動下載)、`npm run build -- --outDir <暫存>/dist --emptyOutDir`。
2. 五個檢查腳本(check-layers / i18n / assets / early / quality)。
3. E2E:`bash <kit>/scripts/serve.sh <name>-dev <project> 5173 -- npm run dev`,`PORT=<serve.sh 回的埠> SHOTS_DIR=<暫存>/shots E2E_OUTPUT_DIR=<暫存>/e2e npm exec --no -- playwright test`;要後端時照簡報給的方式啟動,結束 teardown;`bash <kit>/scripts/stop.sh <name>-dev`。
4. 效能:`vite build --outDir <暫存>/dist`,`bash <kit>/scripts/serve.sh <name>-dist <project> 4175 -- node scripts/serve-dist.mjs <暫存>/dist`,
   `PORT=<埠> PERF_VIEW=desktop PERF_RESULTS_DIR=<暫存>/perf PERF_OUTPUT_DIR=<暫存>/perf-out npm exec --no -- playwright test -c tests/perf/playwright.perf.config.ts first-screen scene-switch`,再 `PERF_VIEW=phone` 跑一次;soak 單獨跑(預估超過 540 秒就經 `serve.sh` + `bg-job.mjs` 背景執行)。每次 Bash 呼叫前估算 5 ×(可互動 + 等待)+ 啟動 ≤ 540 秒。
5. 畫質:`check-quality`;E2E 步驟已含 `quality.spec.ts`(PX-TEST-05);沒有素材時比對項會 skip,接素材後必須實際跑到。特效演出另附 PX-FX-05 對照圖。
6. 資源釋放:`cycleLeak`(進出 4 次,第 3、4 次不可多於第 2 次;Pixi 8 的 GC 會延遲釋放 GPU 資源,快照前 fixture 會強制跑一次 `renderer.gc.run()`)、`drawsDuring` = 0。

## 已驗證的坑
- Pixi 8 的 `Container` 沒有 `worldVisible`;看可見性要往上走 `parent` 檢查 `visible`。
- 改了物件位置後立刻 `getBounds()` 可能拿到舊的 world transform:先等兩個影格(fixture `boundsOf`)。
- 非 batch 的 Graphics(較大的圖形)destroy 後 GL buffer 由 `GCSystem` 延遲釋放(預設 60 s),不是洩漏;量測前要強制 GC。
- Playwright 的 `isMobile + hasTouch` context 用 `page.touchscreen.tap()`,Pixi 收到 `pointerType: 'touch'`。
- 缺 favicon 會產生 404 console.error,骨架 `index.html` 放了 `<link rel="icon" href="data:,">`。
- headless Chrome 用 CDP 改 `deviceScaleFactor` 不會觸發 `(resolution: …dppx)` media query 也不會發 resize:測 DPR 改變時改完要自己 `dispatchEvent(new Event('resize'))`(真實瀏覽器縮放會發 resize,換螢幕會觸發 media query,走同一段程式)。
- 遊戲內 vs 原圖的參考圖用 mitchell 縮放:lanczos 比 GPU 的 trilinear 銳利,正常畫面也會被判糊;銳利度只算原圖邊緣處(平坦區的 AVIF 雜訊會讓梯度總和失真)。

## 自我測試
```bash
bash <skill>/tests/run.sh          # 建骨架 → npm ci → tsc / vitest / build(暫存)/ 五個檢查(違規、--baseline、layout absent、用法錯誤)/ E2E 全尺寸 / perf 一次(soak 經 bg-job)/ 素材管線(frames gutter、mipmap、AVIF 分組)/ 畫質 E2E(含 ?dprcap=2 應失敗)/ check-i18n 誤報漏報 / Worker 限速
```
需要網路(npm registry)與本機 Google Chrome;測完刪除暫存並停止服務。
