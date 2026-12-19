---
name: social-kit
description: 社群小編的固定腳本(social-editor 使用):多社群帳號設定(account.json + persona.md 10 個固定標題,不提供預設值)、FB 粉專 / IG 專業帳號 / Threads 官方 API 介接(平台模組化,可加新平台)、讀來源(IG Business Discovery、Threads profile_posts、FB 粉專;缺權限列「無法判定」;inbox 只用使用者貼的文字,不開連結、不爬網頁)與去重、草稿檢查 lint(字數、hashtag、禁用詞、轉分享來源與連結、與原文最長共同字串 ≤ 30、AI 標示、媒體規格)、草稿雜湊、文字卡(Chrome)、總覽頁與核對、核准檔(主 agent)、發布(排他鎖、雜湊與核准版本比對、GCS 簽名網址、finally 刪除、重試 1 次、冪等)、token(使用者自己放入鑰匙圈)、環境檢查、敏感內容掃描、守門 hook(帳號鎖定 + 指令允許清單)、離線自我測試(假 Graph API)。主 agent 處理「今天的貼文」「核准 xx 的 1、3」也用它的 tokens refresh / attach / review / approve。
---

# social-kit

`<kit>` = 這個 skill 的目錄(載入時給的 Base directory,例如 `~/.claude/skills/social-kit`)。全部是 Node 腳本(node 22+,不需 npm 套件),輸出 JSON。

## 初次設定(使用者做,agent 不做)

1. 設定檔 `~/.config/social-kit/config`(權限 600):
   ```
   SK_WORKSPACE=~/Social
   SK_GCS_BUCKET=<bucket 名>
   SK_GCS_SA_KEY_FILE=<SA 金鑰 JSON 絕對路徑,權限 600>
   SK_META_APP_ID=<Meta App ID>
   SK_THREADS_APP_ID=<Threads App ID>
   ```
2. GCS:建一個專用 bucket(不公開、統一存取),SA 只給這個 bucket 的 `roles/storage.objectAdmin`;加 lifecycle 規則「前綴 `social-kit/`、age 1 天刪除」(第二道防線,`check.mjs` 會驗)。
3. Meta:FB 粉專 + 連結的 IG 專業帳號;Meta App 要有發文權限(見下表)。Threads 用獨立 App。
4. App secret 與 token(在自己的終端機,從 stdin 貼上,不會顯示):
   ```
   node <kit>/scripts/tokens.mjs secret meta
   node <kit>/scripts/tokens.mjs secret threads
   node <kit>/scripts/tokens.mjs add <帳號 id> fb|ig|threads
   ```
5. `node <kit>/scripts/check.mjs <帳號 id>` 確認全部 ok。

| 平台 | 讀別人(來源) | 發文權限 |
|---|---|---|
| IG | Business Discovery:`instagram_basic`、`instagram_manage_insights`、`pages_read_engagement`;目標要是商業 / 創作者帳號 | `instagram_basic`、`instagram_content_publish`、`pages_show_list`、`pages_read_engagement`;圖片只收 JPEG、要公開網址 |
| Threads | `threads_profile_discovery`(App Review Advanced Access + 商家驗證,否則只讀得到 @meta 等);目標 ≥ 100 追蹤 | `threads_basic`、`threads_content_publish` |
| FB 粉專 | Page Public Content Access(App Review) | `pages_manage_posts`、`pages_read_engagement`、`pages_show_list` |

## 資料目錄(`SK_WORKSPACE`,不在 git)

```
accounts/<id>/account.json  persona.md  voice.json  voice-audition/  recordings/  inbox.txt
              state/seen.json  drafts/<YYYYMMDD>/<n>/{post.json, media/, video-brief.json, lint.json, published.json}  published.jsonl
review/<date>.html、review/<date>-<generatedAt>.html(歷史版)   approvals/<date>.json   enabled/<id>   templates/<名稱>/   logs/
```

- `account.json`:`id`、`name`、`platforms`(`fb:{page_id}`、`ig:{ig_user_id}`、`threads:{user_id}`)、`daily`(各平台每天幾則)、`reshare_max`、`sources`(`[{platform, username | page_id, game}]`;用自己同平台的帳號讀)、`games`、`video`(null、`{kind:"template", days:[…], template}` 或 `{kind:"codex-gameplay"}`)、`hashtags_max`。沒有 `enabled`:啟用狀態在 `enabled/<id>`。
- `persona.md` 10 個固定標題:定位與人設、口吻與用語、禁用詞與禁忌話題(`- 詞` 條列;含冒號的是說明不算詞)、emoji 與 hashtag、AI 標示語、範例貼文、圖片風格、影片風格(codex-gameplay 時底下要有 `### Codex 影片指令`)、聲音(`- 描述:`、`- 參考句:`;沒有影片可留空)、內容主題。
- `inbox.txt`:每筆以一行 `---` 分隔;第一行網址,可加一行 `作者:@xxx`,其餘是使用者貼的原文或重點。不會去開網址。
- `post.json`:`{account, platform, kind:"original"|"reshare", text, media:[{path:"media/1.jpg", type:"image"|"video"}], link?, source?:{platform, author, permalink}, ai_generated, video_pending?}`;每則目前最多 1 個媒體。

## 腳本

```bash
node <kit>/scripts/profile.mjs init|check <id>                 # 建骨架 / 檢查(不判斷內容好壞)
node <kit>/scripts/profile.mjs enable|disable <id> --user-text "<原話>"   # 只給主 agent
node <kit>/scripts/sources.mjs fetch <id> [YYYYMMDD]           # 新來源合併進 drafts/<date>/sources.json(不寫 seen)
node <kit>/scripts/sources.mjs commit <id> [YYYYMMDD] [--hold <key>,…]   # 當天草稿都過 lint 後寫 seen.json(錄影只在有 brief 用到時);--hold 暫緩的來源記到 state/held.json
node <kit>/scripts/sources.mjs fetch <id> [YYYYMMDD] --release <key>,…   # 使用者同意後放回暫緩的來源
node <kit>/scripts/draft.mjs next <id> [YYYYMMDD]              # 下一個草稿編號並建目錄
node <kit>/scripts/draft.mjs add-media <草稿> <本帳號內的圖>    # 轉 JPEG → media/<k>.jpg,加進 post.json
node <kit>/scripts/draft.mjs attach <草稿> <mp4>               # 主 agent:影片 9:16、≤ 90 秒 → media/video.mp4,移除 video_pending
node <kit>/scripts/draft.mjs hash <草稿>
node <kit>/scripts/draft.mjs instructions <草稿>               # codex-gameplay:persona「### Codex 影片指令」原文 → codex-instructions.md,brief 補 instruction 與 sha256
node <kit>/scripts/card.mjs <草稿> --title "…" --bg "#rrggbb" --fg "#rrggbb" [--sub "…"] [--accent "#…"]   # 1080×1350 文字卡;沒有預設配色
node <kit>/scripts/lint.mjs <草稿> | <id> <YYYYMMDD>          # fail → 結束碼 1;pending(等影片)→ 0 但不可核准
node <kit>/scripts/review.mjs <YYYYMMDD>                       # 總覽頁(+ 歷史版);內含 sk-data 與每則 sha256
node <kit>/scripts/review.mjs --check <YYYYMMDD>               # 主 agent 核准前必跑
node <kit>/scripts/approve.mjs <YYYYMMDD> --page <generatedAt> --items <id>:<n>,… --user-text "<原話>"   # 只給主 agent;--page = 給使用者看的那版總覽頁(review.mjs 輸出)
node <kit>/scripts/publish.mjs run <YYYYMMDD> --account <id>   # 結束碼 0 全部完成 / 1 有失敗 / 3 沒核准檔 / 4 發布進行中
node <kit>/scripts/check.mjs <id> | all | gcs-ls
node <kit>/scripts/tokens.mjs refresh                          # 主 agent 每日流程開頭;add / secret 只給使用者
node <kit>/scripts/scrub.mjs <檔案或目錄>...                   # token、私鑰、簽名網址、私有 IP、本機路徑、設定值
node <kit>/tests/selftest.mjs [--keep]                         # 離線自我測試
```

## 主 agent 流程

- **新增社群**:先問使用者人設、口吻、禁忌、圖片 / 影片風格、聲音描述與參考句(有影片時)、關注的遊戲與來源帳號、平台 ID、每天幾則 → 派 social-editor「新增社群」(描述原文放簡報)→ 把 persona 給使用者看(標「待確認」的句子要確認)→ 使用者同意後 `profile.mjs enable <id> --user-text "<原話>"`。之後提醒使用者自己放 token。
- **今天的貼文**:① `tokens.mjs refresh` ② 每個已啟用帳號派 social-editor 每日模式(多帳號最多 4 個平行,簡報寫「平行」)③ 每份 `video-brief.json` 派 short-video-maker(派工前**主 agent 自己**跑 `draft.mjs instructions <草稿>` 檢查 brief 的路徑,結束碼 1 就不派;`mode: template` → 模板模式,模板目錄與聲音設定檔用它輸出的 `template_dir` / `voice_profile`(模板要在 `<ws>/templates/`、聲音是本帳號 `voice.json`);`mode: codex-gameplay` → Codex 實況模式,簡報附旗標原文「使用者同意用 Codex 額度」「錄影為使用者自有」(先問過使用者);派工前**主 agent 自己**再跑一次 `draft.mjs instructions <草稿>`(從 persona.md 重抽影片指令,並檢查錄影在本帳號 `recordings/`、聲音設定檔是本帳號 `voice.json`;結束碼 1 就不派),簡報的錄影、Codex 影片指令檔、聲音設定檔一律用它輸出的 `recording` / `instruction` / `voice_profile`,不採用 brief 裡的路徑(brief 可被 social-editor 改寫);Codex 給的 caption 不直接用,交給 social-editor 修改社群 / 草稿時依人設改寫,內文要有「AI 合成語音」)→ `draft.mjs attach <草稿> <final.mp4>` → `lint.mjs <草稿>`(影片產生的貼文文字建議可交給 social-editor 修改草稿模式依人設改寫)④ `review.mjs <日期>`,把總覽頁路徑給使用者,記下輸出的 `generatedAt`(核准時 `--page` 用)。
- **暫緩的來源**:social-editor 回報「暫緩來源 <key>」時轉給使用者;同意寫的話,下次每日模式簡報加「放行來源 <key>」。
- **核准**(使用者說「核准 xx 的 1、3」):`review.mjs --check <日期>`(失敗就重建總覽頁請使用者重看)→ `approve.mjs <日期> --page <給使用者看的那版 generatedAt> --items xx:1,xx:3 --user-text "<原話>"`(主 agent 給使用者總覽頁路徑時要記下 review.mjs 輸出的 `generatedAt`;草稿在那之後被改過就不能核准) → 每個帳號派 social-editor 發布模式 → 回報 permalink。
- **影片聲音**:派 social-editor 聲音試聽 → 把 3 個 wav 路徑給使用者聽 → 使用者說「選 2」→ 派聲音選定。

## 發布的檢查順序(`publish.mjs`)

排他鎖 `<ws>/.publish.lock` → 每則:① 已有 `published.json` 略過 ② draft-hash = 核准的 sha256,且核准時看的那版總覽頁(`reviewGeneratedAt`)上這則 hash 相同、狀態可核准 ③ 有使用者原話 ④ 重跑 lint 必須 pass ⑤ 帳號啟用、token、配額 ⑥ IG / Threads 先上傳 GCS(1 小時簽名網址)→ 建容器 → 輪詢 → 發布;FB 直接上傳 ⑦ GCS 物件 finally 刪除。準備階段(上傳、建容器)失敗或明確被拒(4xx)重試 1 次;發文請求送出後失敗(逾時、斷線、5xx)可能已發出 → 不重試、狀態 `unknown`、寫草稿 `publish-unknown.json`,之後一律拒絕發布直到使用者確認並刪掉它(避免重複發文)。轉分享的原文連結一律寫在內文(IG / Threads 不帶 link 欄位)。

## 守門(`scripts/guard.mjs`,social-editor 的 PreToolUse hook)

- 帳號鎖定:每個 agent(`agent_id`)第一次 `profile.mjs init|check <id>` 後只能操作該帳號;狀態在 `~/.cache/social-kit/guard/`。
- Bash 只准 kit 入口(profile init/check、sources、draft next/hash/add-media、lint、card、review、publish run --account <自己>、check、scrub)、game-art-kit `comfy.mjs check|run`(`--out` 在本帳號 drafts/)、`sprite.mjs`、motion-video-kit `voice-audition.mjs --account <自己>`,以及 `ls`(不遞迴)、`cat`、`head`、`tail`、`wc`、`shasum`、`file`、`date`、`ps`、`pwd`。引號外不得有 `; & | < > ( ) $ \` * ? [ ] { } ~ ! #`,雙引號內不得有 `$ \` \\`;含標點的文字用單引號。
- Write / Edit 只准本帳號 `account.json`、`persona.md`、`inbox.txt`、`drafts/<date>/<n>/post.json`(已發布不可)、`video-brief.json`。
- Read / Grep / Glob / cat / ls 不准碰 social-kit 設定、SA 金鑰、gcloud / codex 設定、鑰匙圈、`.env`、其他帳號;Grep / Glob 要給 path。

## 加新平台

`platforms/<name>.mjs` 匯出與 `fb.mjs` 相同的介面(`limits`、`readScopes`、`publishScopes`、`needsPublicUrl`、`fetchSources`、`publish`、`quota`),在 `platforms/index.mjs` 登記,`_lib.mjs` 的 `PLATFORMS` 與 `_account.mjs` 的 ID 欄位補上,`tests/mock-graph.mjs` 加路由、`selftest.mjs` 加案例。agent 本體不用改。

## 已知限制

- 每則只支援 1 個媒體(輪播之後再加);IG 限動不支援。
- 平台的 AI 標示 API 目前一律當不支援,改用 persona 的「AI 標示語」附在文末;有影片(AI 配音:Qwen3-TTS 或 BlueMagpie)的草稿另外要有「AI 合成語音」字樣(lint 檢查)。
- Threads token 無法查權限清單,`check.mjs` 標 unknown,以實際呼叫為準。
- 真實 Meta API 只在使用者有帳號與 token 後才驗證得到;selftest 用假 API。
