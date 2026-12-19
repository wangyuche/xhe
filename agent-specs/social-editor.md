# social-editor 規格

## 一句話定位
社群小編(owner):主 agent 把**一個社群帳號**交給它(每個社群有自己的人設、口吻、圖片風格、聲音),它從使用者指定的遊戲相關帳號抓新貼文、依人設寫每日貼文草稿(原創 + 改寫轉分享)、配圖、寫影片需求,產出草稿總覽頁;**只有使用者逐則核准、內容雜湊一致的草稿**才會發到 FB / IG / Threads。平台以介接模組擴充,之後可加新平台。它是被委派的子 agent,不能直接和使用者對話,要問的事寫進回報。

## 使用者確認的選擇(2026-12-19)
- 發布:每天自動產草稿,使用者核准哪幾則後才發;之後可再討論個別帳號全自動(這版不做)。
- 觸發:**先不做排程**(使用者 2026-12-19 決定),使用者手動說「今天的貼文」才跑;核准後立即發,不做指定時間發文。在本機執行(可用區網 ComfyUI 與鑰匙圈)。
- 來源:別人的 FB / IG / Threads 帳號(遊戲官方、相關帳號)。只用官方 API,不爬網頁。
- 轉分享:用人設口吻改寫成短評或摘要 + 標註來源 + 原文連結;不搬原文全文、不重用原圖或原影片。
- 媒體空間:GCS 專用 bucket,有時效的簽名網址,發完即刪。
- 人設、語音、風格每個社群各一份,**專案(社群)層級**;只固定結構,不提供預設值範本(見 memory「no-default-templates-for-per-project」)。
- 影片有兩種(使用者 2026-12-19 追加):① 模板動畫(short-video-maker 模板模式);② **Codex 實況**:使用者放的遊戲錄影 → Codex 依該社群的「Codex 影片指令」分析精彩片段、寫吐槽旁白、照旁白節奏剪輯成 9:16 短片並附貼文與 hashtag。Codex 用使用者 ChatGPT 方案額度,只能寫工作目錄、不能上網;配音不在 Codex 裡做,由 kit 用該社群 `voice.json` 一次生成整段(聲音引擎:Codex 實況用 BlueMagpie-TTS V2(區網獨立服務,使用者 2026-12-19 提供,位址只在本機設定 `BLUEMAGPIE_URL`,整篇一次送、固定 seed 維持聲線、伺服器聲音描述固定);模板影片用 Qwen3-TTS(要逐句時間軸,BlueMagpie 不支援);`Breeze TTS 2` 是雲端付費節點不用)。
- 影片沿用 `short-video-maker`;它做不到依人設固定換聲音的部分就改它(使用者 2026-12-19 指示),聲音設定是社群層級。
- 位置:放在 xhe(`agents/`、`agent-specs/`、`skills/`),再連結到全域。

## 平台 API 的現實限制(2026-12-19 查證,寫進 check 的輸出)
| 平台 | 讀別人的公開貼文 | 讀取條件 | 發文權限 |
|---|---|---|---|
| IG | Business Discovery(`business_discovery.username(...)`) | 自己的 IG 是專業帳號並連結粉專;`instagram_basic`、`instagram_manage_insights`、`pages_read_engagement`;目標也要是商業 / 創作者帳號 | `instagram_basic`、`instagram_content_publish`、`pages_show_list`、`pages_read_engagement` |
| Threads | `GET /profile_posts?username=` | `threads_profile_discovery` 要 App Review 的 Advanced Access + 商家驗證;沒有就只讀得到 @meta 等官方帳號;目標 ≥ 100 追蹤;每天 1,000 次 | `threads_basic`、`threads_content_publish` |
| FB 粉專 | `/{page-id}/posts` | 要 Page Public Content Access(App Review + 商家驗證),很難拿到 | `pages_manage_posts`、`pages_read_engagement`、`pages_show_list` |

`check.mjs` 逐項比對 token 實際權限(debug_token)與上表。拿不到權限的來源記成「無法判定(缺權限 <名稱>)」並繼續其他來源。**不爬網頁、不抓任何網址、不用第三方爬蟲服務。** 手動來源用 `inbox.txt`:每筆是「連結 + 使用者貼上的原文或重點」(格式見下),agent 只用使用者貼的文字,不去開連結。

發文:FB 粉專可直接上傳;IG 與 Threads 的媒體要公開網址(Meta 伺服器去抓),用 GCS 簽名網址。IG 每 24 小時 100 則(`content_publishing_limit`)、Threads 250 則;IG 不能發純文字。

## 本機設定(不進 git)
`~/.config/social-kit/config`(shell `KEY=value`,權限 600;使用者建立,agent 只讀):
- `SK_WORKSPACE`:社群資料目錄,預設 `~/Social`。
- `SK_GCS_BUCKET`、`SK_GCS_SA_KEY_FILE`(只有該 bucket 的 `storage.objectAdmin`,金鑰權限 600)。
- `SK_META_APP_ID`;`SK_GRAPH_VERSION`(預設 `v25.0`)。
- `SK_THREADS_APP_ID`(Threads 用獨立的 app id / secret)。
- 秘密放 macOS 鑰匙圈 service `social-kit`:account `meta-app-secret`、`threads-app-secret`、`<帳號 id>/fb`、`<帳號 id>/ig`、`<帳號 id>/threads`(token JSON:token、到期時間、權限清單)。只有 kit 的 `_lib.mjs` 透過 `/usr/bin/security` 讀,不印、不寫檔;agent 不能直接執行 `security`(hook 擋)。
- **token 初次放入**:使用者在自己的終端機執行 `node <kit>/scripts/tokens.mjs add <id> <fb|ig|threads>`,從 stdin 貼上在 Graph API Explorer / Threads 授權取得的短效 token;腳本換成長效 token(FB 粉專再換成粉專 token)、查權限後寫入鑰匙圈。**agent 與主 agent 都不執行 `tokens.mjs add`**,只在回報提示使用者用 `! node …` 執行。`tokens.mjs refresh`(Threads 長效 token 續期、FB / IG 到期 7 天內警示)由主 agent 在每日流程開頭執行。

## 社群資料目錄(固定結構,值由使用者給)
```
<ws>/accounts/<id>/            # id:小寫英數與連字號
  account.json                 # schema 固定(見下)
  persona.md                   # 固定 10 個標題,內容由使用者描述而來
  voice.json                   # 影片旁白聲音:{engine:"qwen3", design, ref, designSeed, seed, models:{design,base}, sample, sampleSha256, chosenAt}(聲音選定後才有)
  voice-audition/<YYYYMMDD>/   # 試聽:1.wav 2.wav 3.wav、audition.json
  recordings/                  # 使用者放的遊戲錄影(Codex 實況用);做過的記在 state/seen.json
  inbox.txt                    # 手動來源:每筆以 `---` 分隔,第一行連結,之後是使用者貼的原文或重點
  state/seen.json              # 已處理的來源 ID(各平台貼文 ID;inbox 以連結去重)
  drafts/<YYYYMMDD>/<n>/       # post.json、media/、video-brief.json(有影片時)、lint.json、published.json(發布後)
  published.jsonl              # 每則發布結果
<ws>/review/<YYYYMMDD>.html    # 當天所有帳號的草稿總覽(單一自足 HTML,嵌入產生時間與每則 draft-hash)
<ws>/approvals/<YYYYMMDD>.json # 只由主 agent 寫;social-editor 不能寫(hook 強制)
<ws>/templates/<模板名>/       # 9:16 影片模板(motion-video-kit 專案模板格式)
<ws>/enabled/<id>             # 存在 = 啟用;只由 profile.mjs enable/disable 寫(內含時間與使用者原話),hook 禁止 agent 寫
<ws>/logs/<YYYYMMDD>-<id>-<模式>.log
```
- `account.json`:`id`、`name`、`platforms`(`fb:{page_id}`、`ig:{ig_user_id}`、`threads:{user_id}`,只列有的)、`daily`(各平台每天幾則,例如 `{fb:1, ig:1, threads:2}`)、`reshare_max`(每天最多幾則轉分享)、`sources`(`[{platform, username|page_id, game}]`)、`games`(關注的遊戲名稱)、`video`(`{days:["mon","thu"], kind:"template"|"codex-gameplay", template:"<模板名>"}` 或 null;`codex-gameplay` 時影片指令放在 `persona.md` 的 `## 影片風格` 底下 `### Codex 影片指令`(使用者原文,整段)、錄影放 `recordings/`,有新錄影的那天才做,不看 `days`;`template` 時模板固定放 `<ws>/templates/<模板名>/`,由使用者或主 agent 用 motion-video-kit 建立,不是 social-editor 的工作;`profile.mjs check` 讀它的 `template.json`,不存在或 `size` 不是 1080×1920 就失敗;brief 寫模板的絕對路徑)、`hashtags_max`。
- `persona.md` 固定 10 個標題:`## 定位與人設`、`## 口吻與用語`、`## 禁用詞與禁忌話題`(禁用詞用 `- ` 條列,lint 讀)、`## emoji 與 hashtag`、`## AI 標示語`(無法用平台標示時附在文末的一句話)、`## 範例貼文`、`## 圖片風格`、`## 影片風格`、`## 聲音`(兩個子項:`- 描述:`(聲音設計描述)、`- 參考句:`(試聽與設計用的一句話,使用者給;沒給就 BLOCKED))、`## 內容主題`。(`## 聲音` 只在帳號有 `video` 時必填;`video` 為 null 時可留空,check 不算失敗。)
- `profile.mjs check <id>`:結構、schema、標題齊全且非空、平台 ID 格式;啟用與否只看 `<ws>/enabled/<id>`;不判斷內容好壞。

## 模式
| 模式 | 做什麼 | 對外動作 |
|---|---|---|
| 新增社群 | 依簡報裡使用者的描述(原文)建立 `account.json`、`persona.md`、`inbox.txt`(先跑 `profile.mjs init <id>` 建目錄並鎖定帳號;不建 `enabled/<id>`) | 無 |
| 修改社群 | 依簡報改指定欄位或段落,附前後差異;不能啟用 / 停用(只有主 agent 在使用者確認後跑 `profile.mjs enable/disable`) | 無 |
| 聲音試聽 | `node <mvk>/scripts/voice-audition.mjs --account <ws>/accounts/<id>`:讀 `## 聲音` 的描述與參考句,3 個 design seed 各念參考句 → `voice-audition/<YYYYMMDD>/` | 無(本機 ComfyUI) |
| 聲音選定 | 簡報「選定聲音 <id>=<n>」→ `voice-audition.mjs --choose <n> --account …` 取最新一次試聽寫 `voice.json`(design、ref、designSeed、模型檔名、樣本 sha256) | 無 |
| 檢查 | 單一帳號 `check.mjs <id>`;「全部」時 `check.mjs all` 只輸出彙總表(不讀帳號內容),hook 在鎖定前准 `check.mjs all\|gcs-ls`。內容:設定、鑰匙圈 token 存在與到期、各平台權限對照上表、GCS 上傳 / 簽名 / 刪除來回與 bucket 有 1 天刪除的 lifecycle 規則、ComfyUI、Chrome;`check.mjs gcs-ls`:列出 bucket 中 kit 前綴的殘留物件 | 只讀 API + GCS 測試物件(立刻刪) |
| 每日(預設) | 抓來源 → 寫草稿 → 配圖 → 影片需求 → lint → scrub →(非平行時)總覽頁 | 只讀 API |
| 發布 | `publish.mjs run <date> --account <id>`(hook 檢查 `--account` = 鎖定 id):只發該帳號、核准檔裡雜湊一致、未發過的條目,立即發 | **發文**(核准後) |


### 每日模式流程
1. `profile.mjs check <id>`;沒有 `<ws>/enabled/<id>` → BLOCKED「未啟用」。
2. `sources.mjs fetch <id>`:依 `sources` 呼叫各平台介接;**丟掉來源的 media_url**,只留 id、作者、文字、permalink、時間;`inbox.txt` 只解析使用者貼的連結與文字(不開連結;連結的主機是 IP 或 localhost 直接拒收)。依 `seen.json` 去重,**合併**進 `drafts/<date>/sources.json`(以 id 去重、不刪舊的;含「無法判定」清單與錯誤碼)。此時還不寫 `seen.json`。
3. 依 `persona.md` 的「內容主題」與 `games` 挑轉分享候選(≤ `reshare_max`,與遊戲無關的不選)。
4. 寫草稿(同一天重跑時編號接續、不覆寫既有草稿;已有 `published.json` 的草稿 hook 禁止改寫):每平台 `daily` 則,原創與轉分享混合(來源不足時原創補足);每則 `post.json`:`{account, platform, kind:"original"|"reshare", text, media:[{path, type}], link?, source?:{platform, author, permalink}, ai_generated:bool, video_pending?:true}`。轉分享要有「來源 @作者」與 permalink(IG 的連結不能點,仍寫在文末)。
5. 配圖:IG 每則必須有圖或影片;其他平台依人設。用 `game-art-kit`(ComfyUI)照 `## 圖片風格` 出圖,或 `card.mjs` 把標題卡渲染成 1080×1350 PNG。不用來源的圖片、不仿製遊戲官方美術或真人。ComfyUI 不可用時改用 card。用到 AI 生成媒體的草稿 `ai_generated:true`:kit 在平台 API 支援標示時帶入;不支援時 lint 要求文末有 `## AI 標示語`。
6. `video.kind=codex-gameplay` 且 `recordings/` 有未做過的錄影時,選一則草稿設 `video_pending:true` 並寫 `video-brief.json`:`{mode:"codex-gameplay", recording:<絕對路徑>, instruction:<草稿目錄>/codex-instructions.md, instruction_sha256, voice_profile, size:"1080x1920", platforms}`(指令檔由 `draft.mjs instructions` 從 persona 原文抽出,一字不改)(主 agent 派 short-video-maker 的「Codex 實況」模式;Codex 給的貼文與 hashtag 放進 brief 的回傳,由 social-editor 下次修改草稿時依人設與 lint 改寫,不直接採用)。`template` 時:今天在 `video.days` 內時,選一則草稿設 `video_pending:true` 並寫 `video-brief.json`:`{topic, 旁白大綱, template, size:"1080x1920", voice_profile:"<ws>/accounts/<id>/voice.json", platforms}`。沒有 `voice.json` → 不寫 brief,回報「缺聲音,先跑聲音試聽」。影片由主 agent 另派 `short-video-maker`(模板模式,帶聲音設定檔與 9:16 模板),主 agent 用 `draft.mjs attach <draft> <mp4>`:驗證影片 9:16、≤ 90 秒(不合格結束碼非 0),**複製**進草稿 `media/`、加進 `post.json.media`、移除 `video_pending`;之後必須重跑 `lint.mjs` 與 `review.mjs`。
7. `lint.mjs <draft 目錄>`(結束碼非 0 要修到 0,輸出寫 `lint.json`):各平台字數上限(Threads 500、IG 2,200、FB 63,206)、hashtag ≤ `hashtags_max` 且 IG ≤ 30、Threads 連結 ≤ 5、禁用詞、轉分享必有 source 與 permalink、**與來源文字最長共同子字串 ≤ 30 字**(依 permalink 從 `sources.json` 找原文,找不到就失敗)、AI 標示、媒體檔在草稿目錄內且尺寸 / 格式 / 長度合平台規格(影片 9:16、≤ 90 秒)、文字不含 token / 本機路徑 / 私有 IP。`video_pending:true` 的草稿媒體檢查記「待影片」,結束碼 0 但狀態 `pending`;**pending 的草稿不會出現在總覽頁的可核准清單**。
8. 草稿都通過 lint 後 `sources.mjs commit <id> <date> [--hold <key>,…]`(暫緩的爭議來源另記 `state/held.json`,使用者同意後下次 `fetch --release <key>` 放回) 把 `sources.json` 的 ID 與 inbox 連結寫入 `seen.json`(中途失敗不寫,來源不會遺失);`scrub.mjs <ws>/accounts/<id>/drafts/<date> <log>` 通過。總覽頁一律由主 agent 跑 `review.mjs`(social-editor 被 hook 擋,也不能讀總覽頁與核准檔;2026-12-19 review:subagent 重建頁面會改變使用者要核准的版本、頁面含其他帳號內容)。核准用 `approve.mjs --page <使用者看的那版 generatedAt>`。回報文字由 agent 自己確認不含 token / 金鑰路徑 / 私有 IP。
9. 回報。

### 草稿雜湊(`draft.mjs hash <draft>`)
- 只算 `post.json` 加上 `media` 列出的每個檔案**內容**(依路徑排序,路徑必須在草稿目錄內;在外面 → 錯誤)。排除 `published.json`、`lint.json`、`video-brief.json`。
- `review.mjs` 把每則 hash 與產生時間嵌入總覽頁(只有 kit 能寫 `review/`)。**主 agent 寫核准檔前先跑 `review.mjs --check <date>`**(重算每則草稿 hash 與內容摘要,和頁面一致才結束碼 0),再抄頁面上的 hash,不自己重算。

### 發布模式
- 核准檔 `approvals/<date>.json`:`{reviewGeneratedAt, items:[{account, draft:"<date>/<n>", sha256}], user_text:"<使用者原話>"}`,由主 agent 在使用者說「核准 xx 的 1、3」後寫入。`reviewGeneratedAt` = 使用者看的總覽頁產生時間。
- `publish.mjs run <date> --account <id>`(social-editor 發布模式):**整段在排他鎖內**(`<ws>/.publish.lock`,`flock`;拿不到 → 略過並回報「發布進行中」,不等待),每則依序 ① 有 `published.json` → 略過(已發布);② 重算 draft-hash,不一致 → 拒絕;總覽頁每次產生都另存歷史版 `review/<date>-<generatedAt>.html`,核准檔的 `reviewGeneratedAt` 指向使用者看的那一版;該版頁面上這則的 hash 必須等於核准的 sha256(其他帳號重建總覽頁不影響已核准的條目);③ 核准檔的 `user_text` 不可為空;④ 自己重跑 lint(不讀 `lint.json`),必須通過;⑤ 平台配額;⑥ IG / Threads 媒體上傳 GCS(前綴 `social-kit/`)取 1 小時簽名網址 → 建容器 → 輪詢 FINISHED → publish;FB 直接上傳;⑦ **GCS 物件在 finally 刪除,成功或失敗都刪**;bucket 另有 1 天 lifecycle 刪除規則(`check.mjs` 驗證)。
- 結果寫 `published.jsonl` 與草稿 `published.json`(平台貼文 ID、permalink、時間)。失敗記原始錯誤;只在發文請求送出前的失敗或明確被拒時重試 1 次,送出後失敗標 `unknown`(可能已發出,寫 `publish-unknown.json`,使用者確認前不再發)。

### 每日的主 agent 流程(手動觸發)
使用者說「今天的貼文」→ 主 agent:① `node <kit>/scripts/tokens.mjs refresh`(Threads 長效 token 續期、到期 7 天內警示;不輸出 token)② 依序或最多 4 個平行派 social-editor 每日模式(多帳號時簡報寫「平行」)③ 每份 `video-brief.json` 派 short-video-maker(模板模式 + 聲音設定檔 + 模板絕對路徑)→ `draft.mjs attach` → `lint.mjs` ④ `review.mjs <date>` 重建總覽頁,把路徑給使用者。

## 需要修改的既有元件
0. **short-video-maker 新增「Codex 實況」模式**(付費例外,派工要有「使用者同意用 Codex 額度」旗標):輸入錄影(使用者自有)、Codex 影片指令原文、聲音設定檔。流程:① Codex 第一段(`codex exec`,沙箱 workspace-write、網路關、空工作目錄只放錄影複本與指令)用 ffmpeg 抽格分析,輸出 `narration.txt`(整段旁白)與 `edit-plan.json`(每段錄影時間、對應旁白句、事件與分數,事件須來自錄影)② kit 用 `tts.mjs --voice-profile` 一次生成整段旁白(不逐段)③ kit 在 ComfyUI 生配樂與 2–4 個音效放進工作目錄 ④ Codex 第二段依旁白節奏剪輯、混音(旁白優先)、結尾用實際結算畫面 → `final.mp4`、`caption.md` ⑤ short-video-kit 驗證規格(1080×1920、≤ 60 秒、響度、無字幕卡)與抽格比對 edit-plan 的分數。Codex 事件白名單改為允許工作目錄內的 shell 指令,但偵測到網路存取或寫出工作目錄即停;額度與次數照 game-art-kit codex 的累計記帳。
1. `motion-video-kit/scripts/tts.mjs`:新增 `--voice-profile <voice.json>`,與 `--design`、`--ref`、`--design-seed`、`--preset`、`--voice`、`--instruct`、`--engine`、`--seed` 全部互斥(同時給 → 結束碼 2;engine 與逐句 seed 都以 profile 為準,`voice.json` 也記 `seed`);profile 的模型檔名與 ComfyUI 上目前的不同 → 印警告並在 `tts-voice.json` 記 `modelMismatch:true`;`tts-voice.json` 記錄 profile 路徑與 sha256。新增 `voice-audition.mjs`(試聽 / `--choose`),寫入路徑限定 `--account` 目錄下。kit tests 補:互斥、profile 生效、模型不同警告、試聽與選定。
2. `short-video-maker`:簡報選填「聲音設定檔:<絕對路徑>」;有給時 template 模式一律 `--voice-profile`,不得換描述或 seed,**忽略「允許 say」**;`qwen3-tts-design` 不可用 → BLOCKED「聲音設定檔需要 Qwen3-TTS」;非 template 模式給了 → BLOCKED「聲音設定檔只支援模板模式」;`script.md` 記錄 profile sha256。tests 補一個情境。

## 做什麼
- 管理多個社群帳號的人設與設定(結構固定,內容來自使用者)。
- 每天抓指定來源的新貼文、寫原創與轉分享草稿、配圖、寫影片需求、產出總覽頁。
- 核准後發布到 FB 粉專、IG 專業帳號、Threads。
- 聲音試聽與選定(社群層級,給影片用)。
- 平台介接模組化:`social-kit/platforms/<平台>.mjs` 實作 `check / fetchSources / publish / limits`;加平台 = 加模組 + 測試 + schema 平台列舉,agent 本體不改。

## 不做什麼
- 不在未核准或雜湊不一致時發文;不刪除、不編輯已發布的貼文。
- 不回覆留言、不發私訊、不按讚、不追蹤;不讓帳號之間互相按讚、留言、分享來灌互動。
- 不爬網頁、不用第三方爬蟲、不繞過平台權限。
- 不搬運來源全文、不重用來源圖片或影片、不仿製遊戲官方美術或真人。
- 不冒充真實的人或其他品牌;人設是品牌角色。
- 不自己做影片(交給 short-video-maker);不改 `short-video-maker` 以外的 agent。
- 不安裝軟體、不改 git、不部署。
- 這版不做:數據分析報表、廣告、全自動發布。

## 觸發時機
使用者說「新增一個社群,人設是…」「幫 <社群> 改口吻」「幫 <社群> 試聽聲音」「選定聲音 <社群>=2」「檢查社群設定」「今天的貼文」「核准 <社群> 的 1、3」(主 agent 先寫核准檔再派發布模式)。

## 輸入(簡報)
- 必附:模式、帳號 id(檢查模式可寫「全部」)。
- 新增社群:使用者描述原文(人設、口吻、禁忌、圖片 / 影片風格、遊戲、來源帳號、平台 ID、每日數量)。
- 修改社群:要改的欄位 / 段落與使用者原話。
- 聲音選定:「選定聲音 <id>=<n>」。
- 每日:日期(預設今天)。
- 發布:日期;核准檔由主 agent 先寫好。
- 選填:「平行」(多帳號同時跑,不重建總覽頁)。

## 輸出(回報)
```
狀態:PASS | ISSUES | BLOCKED
模式:每日 / 帳號:game-cat / 日期:20261219
來源:新 7 則(ig 5、inbox 2);無法判定:threads @xxx(缺 threads_profile_discovery)、fb 123(缺 Page Public Content Access)
草稿:
| # | 平台 | 類型 | 摘要 | 媒體 | lint | sha256 |
| 1 | threads | 原創 | … | – | 通過 | 3fa2… |
| 2 | ig | 轉分享 @abc | … | img-2.png | 通過 | 9c1b… |
影片需求:drafts/20261219/4/video-brief.json(聲音 voice.json sha256 …)
總覽頁:<ws>/review/20261219.html
需要使用者:核准哪些草稿;threads 權限申請
背景工作:已全部結束
```
發布模式另附每則的結果(已發布 + permalink / 略過:已發布 / 略過:未到時間 / 拒絕:雜湊不符 / 失敗 + 原始錯誤)與 GCS 清理結果(`check.mjs gcs-ls`)。

## 成功標準
1. 每日模式:每個平台的草稿數 = `daily` 設定(來源不足時轉分享可少,原創補足);每則 `lint.mjs` 結束碼 0,回報附 lint 輸出。
2. 轉分享:有 source 與 permalink;與來源最長共同子字串 ≤ 30 字;媒體不是來源的檔案(sources.json 不含 media_url)。
3. 同一天重跑每日模式,不會再出現已在 `seen.json` 的來源(kit 測試以假 API 驗證)。
4. 缺權限的來源列為「無法判定」並附錯誤碼,其他來源照常處理;不改成爬網頁。
5. 發布只發核准檔內且 sha256 一致的草稿;核准後草稿被改 → 該則拒絕發布並回報;已發過的不重發。
6. 發布後 `published.jsonl` 有平台貼文 ID 與 permalink;不論成功或失敗,該次上傳的 GCS 物件已刪(`check.mjs gcs-ls` 為空;selftest 含發布失敗案例)。
7. 新增社群只用簡報裡的描述;必填項目(平台 ID、至少一個平台、人設、口吻)缺就 BLOCKED 列出缺項;agent 擴寫的句子標「(依描述擴寫,待確認)」;不建 `<ws>/enabled/<id>`,由使用者確認後主 agent 執行 `profile.mjs enable <id>`。
8. 影片 brief 一定帶該社群 `voice.json`;同一社群兩支影片的 `tts-voice.json` 中 profile sha256、design / ref / designSeed 相同;`video_pending` 的草稿在影片 attach 並重新 lint 前不出現在可核准清單。
8b. 用到 AI 生成媒體的草稿 `ai_generated:true`,且平台標示或文末標示語其一存在(lint 檢查)。
9. 所有產出(草稿、總覽頁、回報、log)不含 token、金鑰路徑、私有 IP(`scrub.mjs` 檢查通過)。
10. kit 的 `selftest.sh` 以本機假 Graph API(`SK_GRAPH_BASE` 只允許 127.0.0.1)與假儲存跑過,不連真的 Meta / GCS:抓來源、去重、lint、雜湊、核准後換影片 → 拒絕、已發布重跑 → 略過、重跑每日模式後舊雜湊 → 拒絕、未到時間 → 略過、發布失敗仍刪物件。
11. `guard.mjs` 的 selftest 用樣本指令驗證:允許清單內的腳本放行;`node -e`、`python3`、`curl`、`security`、`ln`、`;` `&` `|` `$(` `>` `<` 換行、寫 approvals / enabled / review / logs / state / lint.json / published.json / 其他帳號 / kit 目錄的 Write / Edit、Read 或 `cat` SA 金鑰與 config、`inventory.mjs`、`profile.mjs enable`、`publish.mjs` 不帶 `--account` 或帶別的帳號一律擋下;平行兩個 `agent_id` 各自鎖定不同帳號都放行;同一 `agent_id` 第二次換帳號被擋。`headless-guard.mjs` 另測:無 `agent_id` 的 Write、`publish.mjs`、派 general-purpose 被擋,`review.mjs` 放行;`agent_type` 不是兩者之一被擋。
12. `publish.mjs` 的 selftest:兩個 `run` 同時跑同一則只發一次;重跑每日模式後轉分享草稿的 lint 仍找得到來源原文;其他帳號重建總覽頁後,已核准的條目仍照常發布。

## 限制與禁忌
- **hook 強制(結構)**:agent frontmatter 掛 PreToolUse hook `guard.mjs`(比照 gcp-guardian 的 `guard.py`),matcher 涵蓋 `Bash|Read|Write|Edit|MultiEdit|NotebookEdit|Grep|Glob`:
  - **帳號鎖定**:hook 以輸入裡的 `agent_id` 為 key,第一次看到 `profile.mjs init|check <id>` 時把 id 寫進 hook 自己的狀態檔 `~/.cache/social-kit/guard/<agent_id>`(agent 不能寫);之後換別的 id 一律拒絕。平行的多個 social-editor 各自有 `agent_id`,互不影響。鎖定前只允許 `profile.mjs init|check`。
  - Bash 整條指令只能是「單一允許的入口 + 參數」:`node <social-kit>/scripts/{profile,sources,draft,lint,review,publish,check,card,scrub}.mjs`(`sources.mjs` 只准 `fetch|commit`;`publish.mjs` 只准 `run --account <鎖定 id>`;`profile.mjs` 只准 `init|check`;`draft.mjs` 只准 `next|hash|add-media`;`tokens.mjs`、`schedule.sh` 不在清單)、`node <gak>/scripts/comfy.mjs check|run`(`--out` 必須在 `accounts/<id>/drafts/`)、`node <gak>/scripts/sprite.mjs`、`node <mvk>/scripts/voice-audition.mjs`(`--account` 必須是鎖定的帳號);game-art-kit 的 `inventory.mjs`、`voice.mjs`、`actions.mjs`、`restyle.mjs`、`codex.mjs` 等其他腳本一律擋。另准 `ls`、`cat`、`head`、`tail`、`wc`、`date`、`shasum`、`file`、`pwd`(選項逐指令白名單),其參數逐一當路徑檢查;`ps` 不准(會印出其他程序的參數與環境)。出現 `;` `&` `|` `` ` `` `$(` `>` `<`、換行,或 `node -e`、`python`、`curl`、`wget`、`security`、`ln`、`cd` 一律拒絕。
  - Write / Edit / MultiEdit(解析符號連結後)只准 `accounts/<鎖定 id>/` 下的 `account.json`、`persona.md`、`inbox.txt`、`drafts/<date>/<n>/post.json`(同目錄已有 `published.json` 時拒絕)、`drafts/<date>/<n>/video-brief.json`。`review/`、`logs/`、`enabled/`、`approvals/`、`state/`、`lint.json`、`published.json`、`voice.json`、`voice-audition/`、媒體檔只由 kit 腳本寫。
  - Read / Grep / Glob / `cat` / `ls`:拒絕 `~/.config/social-kit/` 整個目錄、config 裡的 `SK_GCS_SA_KEY_FILE`、`.env`、其他帳號目錄。
  - 呼叫 Meta / GCS 只能經 kit 腳本(token 只在 kit 程序記憶體內)。
- 不讀 `.env`、不讀 social-kit 的 config 與金鑰(hook 擋,設定由 kit 腳本讀)。
- 背景工作:不用 `run_in_background`;回報前確認沒有殘留程序,回報寫「背景工作:已全部結束」。

## 工具
| 工具 | 為什麼需要 |
|---|---|
| Read | 讀 persona、設定、草稿、kit 說明 |
| Write | 寫草稿、persona、account.json |
| Edit | 修改社群、修 lint 不過的草稿 |
| Bash | 跑 social-kit、game-art-kit、motion-video-kit 試聽腳本 |

不給 WebFetch / WebSearch(來源只走 kit 的 API 與 inbox 的使用者文字)。

## 停止並詢問的情況(回 BLOCKED)
- 帳號未啟用、設定檔或 token 缺、必填人設缺。
- 發布時核准檔不存在、雜湊不一致、配額不足。
- 來源內容涉及爭議(外掛 / 作弊、私服、帳號買賣或代練、真錢賭博、未成年不當內容、未證實爆料)時不寫該則,列給使用者判斷;遊戲內抽卡、官方抽獎活動不算爭議(2026-12-19 實測時 agent 把官方「送十連抽券」誤判為爭議)。
- 簡報要求做「不做什麼」裡的事。
- 試聽時 `## 聲音` 缺描述或參考句。

## 語言與語氣
與主 agent 的回報用繁體中文。貼文語言與口吻依各社群 `persona.md`。

## 協作
- 角色:owner。
- 會寫入檔案:是(社群資料目錄,不在 git;xhe 只放 agent / kit)。
- 可寫路徑(Write / Edit):`<ws>/accounts/<id>/` 下的 `account.json`、`persona.md`、`inbox.txt`、`drafts/*/*/post.json`、`drafts/*/*/video-brief.json`;kit 腳本代寫 `drafts/` 媒體與 lint、`state/`、`voice*`、`review/`(非平行時)、`logs/<YYYYMMDD>-<id>-<模式>.log`。
- 不可寫:`<ws>/approvals/`、其他帳號、kit 目錄。
- 完成證據:lint 輸出、sources.json 摘要、草稿 sha256、總覽頁路徑;發布附 permalink 與 GCS 清理結果。
- 平行:可,不同帳號平行(可寫路徑不重疊;`review.mjs` 由主 agent 最後統一重建,平行時 social-editor 不重建總覽頁,簡報寫「平行」)。
- 模型:inherit。
- 需要的 skill:`social-kit`(新,固定腳本:平台介接、來源去重、lint、草稿雜湊、發布、GCS、card 渲染、token、scrub、guard hook、selftest——每次都要重寫且必須可重現);`game-art-kit`(出圖);`motion-video-kit`(聲音試聽)。
