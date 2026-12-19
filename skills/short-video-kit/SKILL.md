---
name: short-video-kit
description: 9:16 短影音的固定腳本:工具檢查、影片探測、whisper 轉文字、停頓偵測、macOS say 旁白、Chrome 渲染卡片與字幕(安全區檢查)、Chrome 錄網頁、ffmpeg 合成(剪段 / 模糊背景 / 疊字幕 / 混音 / 響度 −14 LUFS / AI 圖運鏡 / 音效)、ComfyUI 逐格輸出組成影片、成品規格驗證;Codex 實況(codex-live.mjs:使用者自有遊戲錄影 + 社群的 Codex 影片指令 → Codex 在專用工作目錄分析與剪輯(沙箱、網路關、事件白名單即時停、用量累計),kit 依聲音設定檔配音(qwen3 / BlueMagpie)、ComfyUI 配樂音效、從原始錄影擷出分數畫面核對)。short-video-maker 製作短片時使用;任何要把 repo 或影片做成直式短片的情境也可用。
---

# short-video-kit

`<kit>` = 這個 skill 的目錄。需要 ffmpeg、node ≥ 22、Google Chrome、macOS `say`(Meijia);轉文字另需 `whisper-cli` 與模型檔。腳本暫存放 `${SHORT_VIDEO_KIT_TMP:-$TMPDIR/short-video-kit}/`,結束時自行刪除。

## 腳本

```bash
bash <kit>/scripts/check.sh [--video] [--url] [--no-say]   # 缺工具結束碼 3,印安裝指令;--no-say 不檢查 say(motion-video-kit 用 Qwen3 旁白時)
bash <kit>/scripts/probe.sh <影片>                  # {"duration","width","height","rotation","fps","hasAudio","orientation"}(已套用旋轉)
bash <kit>/scripts/transcribe.sh <影片> <out.json> [--lang auto|zh|en]   # {"lang","segments":[{start,end,text}]}
bash <kit>/scripts/silence.sh <影片> [--min 0.5] [--db -35]              # [{start,end}];沒有音軌結束碼 3
bash <kit>/scripts/tts.sh <句子檔> <輸出目錄> [--voice Meijia] [--rate 190]  # 每行一句 → [{i,text,file,duration}]
node <kit>/scripts/render.mjs <cards.json> <輸出目錄> [--asset-root <目錄>]  # 卡片 / 字幕 PNG;字幕放不下結束碼 4
node <kit>/scripts/record-web.mjs <本機網址> <actions.json> <out.mp4>        # 1080×1920 30fps 無聲
node <kit>/scripts/compose.mjs <timeline.json> [--dry-run]                  # final.mp4 + subtitles.srt;超過 60 秒結束碼 5
bash <kit>/scripts/frames.sh <影格目錄> <名稱> <out.mp4> --frames <length> [--fps 24]   # comfy.mjs 下載的 <名稱>-1..N.png → MP4;一律給 --frames(這次的 length),同名重跑的舊格數才不會混入;缺格 / 尺寸不一結束碼 2
bash <kit>/scripts/verify.sh <final.mp4> <checks 目錄> --boxes <boxes.json> --cover <cover.png> --scenes <scenes.json> [--size WxH] [--safe-json <safe.json>]
node <kit>/scripts/codex-live.mjs prepare|analyze|validate|narrate|audio|edit|verify|ledger …   # Codex 實況(付費例外,見下方)
bash <kit>/tests/run.sh                              # 自我測試(SKIP 不算通過;codex-live 用假 codex、假 ComfyUI、假 BlueMagpie)
```

## cards.json(render.mjs)

```json
{"theme": {"bg":"<#RRGGBB>","bg2":"<#RRGGBB>","fg":"<#RRGGBB>","accent":"<#RRGGBB>","muted":"<#RRGGBB>"},
 "cards": [
  {"type":"title","file":"001.png","tag":"github.com/o/r","title":"鉤子一句話","subtitle":"副標"},
  {"type":"point","file":"002.png","number":"1","title":"亮點","body":"說明","image":"docs/shot.png"},
  {"type":"code","file":"003.png","title":"(選填)","path":"src/main.go","code":"…"},
  {"type":"end","file":"004.png","title":"去 GitHub 看看","url":"github.com/o/r"},
  {"type":"cover","file":"cover.png","image":"first-frame.png","title":"封面標題"}   // image 省略 = 漸層底封面(repo 模式用)
 ]}
```

- **`theme` 沒有預設值**:有 title / point / code / end / headline 卡或沒有 image 的 cover 時,五個欄位都必填(缺了結束碼 2)。每支影片依來源自己選(repo 的 logo / 網站主色、影片畫面主色),不要沿用別支的色碼。只有字幕卡、有 image 的封面時可以省略(有圖封面的標題與 tag 一律白字,疊在照片上才看得清楚;theme 只影響漸層封面)。色碼一律 `#RRGGBB`(舊版接受的 `#RGB`、`#RRGGBBAA` 現在會結束碼 2,舊檔要改寫);要給 theme 時用物件格式 `{"theme":…,"cards":[…]}`。
- 全版卡(title / point / code / end)內容避開右側 170 px 與底部 340 px(平台按鈕區)。
- 文字一律以純文字放入,不解析 HTML;不要自己寫 HTML。
- `image` 只接受 `--asset-root` 內的相對路徑(symlink 解析後再檢查),沒給 `--asset-root` 就不接受圖片。所有網路請求都被擋掉,`blockedRequests` 會列出。
- code 卡最多 15 行,超過截斷並在 stderr 提示。
- subtitle / headline 由 compose.mjs 自動產生,通常不用手寫。

## 配色

`theme` 沒有預設值,每支影片自己選,不沿用別支或範例的色碼:
- 派工有指定 → 照做。
- repo → 依序找 logo / icon 圖、README 用的本機圖、網站或文件的主色(`theme-color`、`--primary`、`--brand`、tailwind 設定);都沒有就依專案性質推定並標明。
- 影片 → compose 前先從來源抽一格(`mkdir -p <job>/work/<n>`,再 `ffmpeg -y -ss <起點> -i <影片> -frames:v 1 <job>/work/<n>/palette.png`,放在 work/ 內,收尾一起刪),主色取 `accent`、暗部取 `bg`。
- 五個欄位都用 `#RRGGBB`。render.mjs(與 compose.mjs 的 headline 預檢)只檢查卡片裡實際畫出來的組合(值為 `0` 也算有畫),底色是漸層時沿漸層取樣取最低值,不足結束碼 2,通過時 stdout JSON 附 `contrast`:全版卡 → `fg` 對 bg~bg2 ≥ 4.5;漸層封面 → `fg` 對 bg~bg2~accent ≥ 4.5;有副標 → `muted` 對 bg~bg2 ≥ 3;有 tag 或 url → `accent` 對 bg~bg2 ≥ 3;有編號徽章或 headline → `bg` 對 accent ≥ 3。程式碼面板是固定深色底,不受 theme 影響。

## actions.json(record-web.mjs)

```json
[{"do":"goto","url":"/"},{"do":"wait","ms":1500},{"do":"type","selector":"#q","text":"牛奶"},
 {"do":"click","selector":"button.add"},{"do":"scroll","y":800,"ms":1200}]
```

手機視窗 540×960 @2x。輸出的 `marks` 是每個動作開始的秒數(相對成品開頭),排鏡頭時用它決定 `in`(例如要拍到劃掉的瞬間,`in` 取 click 的 t 減 0.5)。只能錄 `localhost` / `127.0.0.1`,頁面對外的請求會被擋並列在 `blockedRequests`。網站用 web-dev-kit 的 `serve.sh` 啟動。

## timeline.json(compose.mjs)

路徑都相對於 timeline.json 所在目錄。共同欄位:`mode`、`work`(必填,中間檔目錄)、`out`(預設 timeline 所在目錄)、`fit`(`blur` 模糊背景置中,預設 / `crop` 中央裁切;原聲模式與直式鏡頭用,橫式錄影鏡頭見下方「置頂」)、`theme`(同 cards.json,沒有預設;原聲模式有 `headline` 時五個欄位必填、有置頂鏡頭時 `theme.bg` 必填,缺了結束碼 2,dry-run 也會擋)、`music`(`{"path":…,"volume":0.25}`,說話時自動壓低,結尾淡出)。

**旁白模式**(repo 影片):

```json
{"mode":"narration","work":"../work/1","theme":{"bg":"<#RRGGBB>","bg2":"<#RRGGBB>","fg":"<#RRGGBB>","accent":"<#RRGGBB>","muted":"<#RRGGBB>"},
 "narration": <tts.sh 的輸出原樣貼上>,
 "scenes":[{"image":"../work/1/cards/001.png","sentences":[0]},
           {"video":"../work/1/rec-1.mp4","in":0,"sentences":[1,2]},
           {"video":"../work/1/app.mp4","in":3,"region":[250,40,745,830],"sentences":[3]}]}
```

- **置頂**:影片鏡頭(或它的 `region`)比 9:16 寬時,一律放大到寬 1080、放在字幕區上方(下緣 ≤ 1280),不受 `fit` 影響,不會被左右裁掉。放大後高 > 1240 → 結束碼 6:用 `region`(來源像素 `[x,y,w,h]`)框出旁白在講的區域,或拆成兩個鏡頭。每個鏡頭各自設 `region`,講到哪裡就框哪裡(例如講右側欄時,`region` 要包含右側欄)。

- 字幕時間是固定規則:第 1 句 0.3 秒開始,之後每句 start = 前一句 end + 0.25,end = start + 實測長度;片長 = 最後一句 end + 0.6。
- 鏡頭從它第一句的 start 開始(第一個鏡頭從 0),到下一個鏡頭開始為止。影片太短就停在最後一格。
- `sentences` 要依序涵蓋每一句各一次。
- **AI 素材欄位**(ComfyUI 生成的圖與影片用;卡片不要用):
  - 圖片鏡頭 `"fill": true`:等比蓋滿再置中裁切(預設是等比縮小加黑邊,給 1080×1920 卡片用)。
  - 圖片鏡頭 `"motion": "in" | "out" | "left" | "right"`:緩慢推近 / 拉遠 / 往左 / 往右平移(幅度 12%,自動蓋滿)。
  - 影片鏡頭 `"fit": "blur" | "crop"`:覆寫整支的 `fit`(AI 影片 704×1280 接近 9:16,用 `crop`)。
  - 任一鏡頭 `"sfx": {"path": "../work/1/ai/sfx-1.ogg", "volume": 0.8}`:鏡頭開始時播放,不會被背景音樂壓低。`volume` 是 0–2 的 JSON 數字(省略 = 0.8,0 = 靜音不混;字串會結束碼 2)。
  - 摘要的影片鏡頭有 `hold`:來源不夠長、停在最後一格的秒數(AI 鏡頭要 ≤ 0.5)。

```json
{"mode":"narration","work":"../work/1","theme":{…},"music":{"path":"../work/1/ai/bgm.flac","volume":0.2},
 "narration": <tts.sh 輸出>,
 "scenes":[{"video":"../work/1/ai/clip-1.mp4","fit":"crop","sentences":[0]},
           {"image":"../work/1/ai/img-2.png","motion":"in","sfx":{"path":"../work/1/ai/sfx-1.ogg","volume":0.8},"sentences":[1,2]},
           {"image":"../work/1/ai/img-3.png","motion":"left","sentences":[3]}]}
```

**原聲模式**(影片精華 / 精簡):

```json
{"mode":"original","work":"../work/1","source":"/path/talk.mp4","theme":{"bg":"<#RRGGBB>","bg2":"<#RRGGBB>","fg":"<#RRGGBB>","accent":"<#RRGGBB>","muted":"<#RRGGBB>"},
 "keep":[[62.4,98.1]],                      // 精華:保留區間;或
 "cut":<silence.sh 輸出或 [[s,e],…]>,         // 精簡:剪掉區間(每個剪點前後各留 0.1 秒)
 "segments":[{"start":62.4,"end":66.0,"text":"校正後的原話"},
             {"start":66.0,"end":71.2,"texts":["太長就拆","成兩句"],"texts2":["譯文1","譯文2"]}],
 "headline":"片頭 3 秒的標題疊字(選填)"}
```

- `segments` 用來源時間,compose 會扣掉剪掉的區間,重新對應到成品時間。
- `texts` 依字數比例切分 start–end。
- 沒有音軌時混入靜音,這種成品響度檢查不會過,要提供背景音樂。

混音(旁白排程、配樂 sidechain 壓低、音效、loudnorm 兩階段)在 `scripts/_mix.mjs`,motion-video-kit 的 `mix.mjs` 也 import 它(不複製)。

**輸出**:`<out>/final.mp4`、`<out>/subtitles.srt`、`<work>/subtitles/*.png` + `boxes.json`、`<work>/first-frame.png`(封面用,沒有字幕)、`<work>/mix.wav`、`<work>/scenes.json`(每個鏡頭的成品起訖,給 `verify.sh --scenes`)。stdout 摘要含 `duration`、`scenes`(置頂鏡頭有 `uiBottom`)、`keep`、`cuts`、`totalCut`、`sourceDuration`、`actualDuration`。

**字幕版面**:最多 2 行,字級 64 px 起往下縮到 44 px;字幕框必須在 x∈[60,930]、y∈[1300,1620]。放不下時 compose 結束碼 4,把該句改成 `texts` 拆句(原聲),或把旁白拆成兩句重跑 tts。

## ComfyUI AI 素材(搭配 game-art-kit)

ComfyUI 的連線、骨架、上傳、下載都用 game-art-kit 的 `comfy.mjs`(見它的 SKILL.md),本 kit 不重寫。短影音常用:

| 素材 | 骨架 | 建議參數 | 接進 timeline |
|---|---|---|---|
| 插圖 / 背景 | `qwen-t2i` | 928×1664(9:16),Lightning 4 步 | 圖片鏡頭 + `motion`(或 `fill`);卡片的 `image`(`render.mjs --asset-root <ai 目錄>`) |
| 同一角色多鏡頭 | `qwen-edit-1ref` | 第一張當參考 | 同上 |
| 動態鏡頭 | `ltx23-i2v`(優先)/ `wan22-i2v` | 704×1280;LTX 上限 121 格(≈ 5 秒)、Wan 上限 97 格(≈ 4 秒,骨架強制);起始格 = 上面的插圖 | `frames.sh --frames <length>` → 影片鏡頭 + `"fit":"crop"` |
| 配樂 | `ace-step-bgm` | `lyrics` `[instrumental]`、seconds = 片長 + 2 | `music`(volume 0.2) |
| 音效 | `stable-audio-sfx` | 先 `audio.mjs process --type sfx` | 鏡頭的 `sfx` |

所有輸出放 `<job>/work/<n>/ai/`(`run --out` 指這裡),跟著 `work/` 刪除。擴散模型寫不好字:畫面上的字一律用 `render.mjs` 疊。

## verify.sh 檢查項目

尺寸(`--size`,預設 1080×1920;motion-video-kit 的 3:4 片用 `--size 1080x1440`)、30 fps、h264 + yuv420p、aac 48000 Hz、faststart、長度 ≤ 60 秒;響度 −15 ~ −13 LUFS、true peak ≤ −1.0;5 張擷圖(0.1 秒、25%、50%、75%、末 1 秒)最暗的平均亮度 > 5;boxes.json 全在安全區(找不到算失敗;沒給 `--safe-json` 用 x∈[60,930]、y∈[1300,1620];有給時 `safe.json` = `{"subtitle":[x0,y0,x1,y1],"headline":[x0,y0,x1,y1]}`,依每筆的 `kind` 比對,沒有 `kind` 當 `subtitle`);cover 與 `--size` 相同;`--scenes`(必填)的鏡頭從 0 首尾相接到片長,並在每個鏡頭中點與結尾前 0.2 秒各擷一張(`checks/scene-NN-mid.png`、`scene-NN-end.png`,列在 `sceneChecks`)。印一行 JSON,失敗時有 `failures`,結束碼 1。

## Codex 實況(`codex-live.mjs`,付費例外)

使用者自有的遊戲錄影 + 社群 persona.md `## 影片風格` → `### Codex 影片指令` 的原文 → 幽默實況短片。**用使用者 ChatGPT 方案的 Codex 額度**:只在簡報有「使用者同意用 Codex 額度」「錄影為使用者自有」時用。Codex 呼叫共用 game-art-kit `codex.mjs` 的 `runCodexWorkspace`(ChatGPT 登入檢查、環境白名單、逾時 / 中止殺程序群組)。

```bash
node <kit>/scripts/codex-live.mjs prepare  --job <job> --recording <錄影絕對路徑> --instructions <指令檔>
node <kit>/scripts/codex-live.mjs analyze  --job <job> --run <派工 id> [--ledger <累計檔>] [--timeout 1200]   # Codex 第一段 → narration.txt、edit-plan.json(kit 驗證)
node <kit>/scripts/codex-live.mjs narrate  --job <job> --voice-profile <voice.json>                          # kit 配音:整段旁白 → narration.wav + narration.json
node <kit>/scripts/codex-live.mjs audio    --job <job> (--spec <audio-spec.json> | --no-comfy)               # ComfyUI 配樂 + 2–4 個音效 → codex/audio/
node <kit>/scripts/codex-live.mjs edit     --job <job> --run <派工 id> [--ledger …] [--timeout 1800]          # Codex 第二段 → final.mp4、caption.md;kit 響度正規化後交付 <job>/1/
node <kit>/scripts/codex-live.mjs verify   --job <job>                                                       # 規格 + 從原始錄影擷出分數 / 結算畫面
node <kit>/scripts/codex-live.mjs ledger   [--ledger …]                                                      # Codex 用量累計
```

- **目錄**:Codex 唯一能寫的是 `<job>/work/codex/`(prepare 新建,只放 `recording.<ext>` 複本與 `INSTRUCTIONS.md` 使用者原文;已存在 → 結束碼 2)。kit 狀態 `<job>/work/live.json`;交付 `<job>/1/`(`final.mp4`、`caption.md`、`edit-plan.json`、`narration.txt`、`checks/`)。
- **Codex 沙箱**:`codex exec --ignore-user-config --ignore-rules -s workspace-write -c sandbox_workspace_write.network_access=false -c sandbox_workspace_write.exclude_slash_tmp=true -c sandbox_workspace_write.exclude_tmpdir_env_var=true -c web_search="disabled" -C <job>/work/codex`。實測(codex 0.172 的 `codex sandbox -P :workspace`):網路與家目錄寫入被擋,但 `/tmp` 仍可寫,所以 kit 的偵測是必要的第二道。
- **事件白名單(即時)**:item 只允許 `agent_message` / `reasoning` / `todo_list` / `error` / `command_execution` / `file_change` / `view_image`;`file_change` / `view_image` 路徑在工作目錄外、其他 item(`web_search`、`mcp_tool_call`…)→ 立刻殺程序群組、結束碼 7、`live.json` 記 `stopped`,之後每個步驟都結束碼 7(整批停止)。**指令內容不逐條比對**(使用者 2026-12-19 決定):讀取不限制(Codex 可讀工作目錄外的檔,內容可能進到送給 OpenAI 的上下文),寫入靠沙箱限在工作目錄、網路由沙箱關閉;每段結束再比對 `<job>` 內工作目錄以外的檔案(多出 = 寫出工作目錄 → 7;沙箱擋不住的 `/tmp` 不在比對範圍)。第二段改了錄影複本、指令、edit-plan、旁白、配樂音效(含新增檔)→ 結束碼 1 並停止。交付前掃 caption / 旁白的本機路徑、私有 IP、私鑰與 token 樣式,有就不交付。
- **edit-plan.json**(Codex 寫、kit 驗證):`segments[{in,out,narration,event,score}]`、`scores[{t,value,where}]`、`result_screen{in,out,score}`、`hook`;時間都是原始錄影秒數,要在 0–錄影長度內、in < out;每段 narration 要在 narration.txt 裡;**旁白裡的阿拉伯數字都要在 scores / result_screen 有時間點**(「第 N 關」、時間、年份、量詞、血量、畫質這類非分數用法除外;1.2萬 / 3k 換算後比對;不能核對的數字 → 結束碼 1)。
- **配音分派**(`narrate`,依 `voice.json` 的 `engine`;加引擎 = 在 `NARRATORS` 加一個函式):
  - `qwen3`:motion-video-kit `tts.mjs --voice-profile`(同一聲音設定與 seed,80 字內逐句)→ 句間固定 0.12 秒接成一整段,`timing: measured`。
  - `bluemagpie`:BlueMagpie-TTS V2(motion-video-kit `bluemagpie.mjs`,獨立 HTTP 服務,位址 `BLUEMAGPIE_URL` 在 `~/.config/game-art-kit/config` 或環境變數,不寫進任何檔案)**整篇一次送出**(seed / rate / sampleRate 照 voice.json、不送 description),句子起訖依字數估計(`timing: estimated`)。輸出含官方浮水印,成品要標示「AI 合成語音」。
- **配樂音效**(`audio`):spec `{"bgm":{"tags","bpm","timesignature","keyscale"},"sfx":[{"name","prompt","seconds"}]}`(音效 2–4 個,英文提示詞);`ace-step-bgm` 長度 = 旁白 + 5 秒、`stable-audio-sfx`,經 game-art-kit `audio.mjs process` 放進 `codex/audio/`。ComfyUI 不可用或派工不用 → `comfy:false` 附原因(不加配樂音效,回報 ISSUES)。
- **交付**:Codex 的 final.mp4 必須是 1080×1920(不是 → 結束碼 1,kit 不替它縮放或加框);kit 只做音訊兩階段響度正規化(−14 LUFS,沿用 `_mix.mjs`)與 faststart,影像符合 H.264 / yuv420p / 30 fps 就直接複製。caption.md 沒有「AI 合成語音」就補一行(`caption_label_added`)。
- **verify**:1080×1920、30 fps、H.264 yuv420p、AAC 48 kHz、faststart、有音軌、響度 −15 ~ −13 LUFS、true peak ≤ −1.0、長度在指令範圍(「約 30～40 秒」→ 27–43 秒;沒寫 → ≤ 60)、不短於旁白、原始錄影 sha256 不變。擷圖:成品 6 張(`final-1..6.png`,最後一張是結尾)、**原始錄影**上 edit-plan 宣稱的每個分數時間點(`score-NN.png`、`segment-NN-score.png`)與結算畫面(`result-screen.png`),列在 `claims`;agent 逐張 Read,看不到宣稱的分數 = 捏造。
- **用量**:每次 Codex 呼叫在累計檔記一筆(kind `live-analyze` / `live-edit`、run、status、token、秒數),不設上限;預設 `${XDG_STATE_HOME:-~/.local/state}/short-video-kit/codex-ledger.json`。
- **結束碼**:0 成功;1 產出 / 驗證不通過;2 用法 / 不是 ChatGPT 登入 / 前一步沒做;3 Codex 沒產出(`"quota":true` = 額度上限);4 逾時;5 配音服務 / ComfyUI 連不上;7 Codex 違規(整批停止)。
- **離線測試假件**:`tests/fake-codex-live.mjs`(照規定在工作目錄真的跑 ffmpeg 寫出產出;模式 net / escape / escapefs / websearch / patchout / badplan / missing / fakenum / fakescore / tamper / wrongsize / slow / quota)、`tests/make-game.mjs`(drawbox 七段數字的假遊戲錄影,不需 drawtext)、game-art-kit `fake-comfy.mjs`、motion-video-kit `fake-bluemagpie.mjs`。

