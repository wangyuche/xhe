---
name: game-art-kit
description: 遊戲示意圖、分鏡與遊戲素材用的 ComfyUI 固定腳本:位址解析(本機設定,不進 git)、check(模型、模型家族、可用的角色一致性方法、本機去背、音訊模型)、上傳參考圖到 temp、送 workflow 並輪詢下載圖片與音訊(含逾時、刪 history、不在伺服器留檔、拒絕雲端 API 節點)、workflow 技術骨架(Qwen-Image、Qwen-Image-Edit 1–3 張參考圖、Flux、Flux Kontext、Z-Image、ControlNet canny、同 workflow 去背的透明 sprite、Stable Audio 音效、ACE-Step 配樂、Qwen3-TTS 旁白(預設聲音 / 台灣口音聲音設計)、LTX-2.3 / Wan 2.2(5B、A14B 雙階段)圖生影片與頭尾格影片(單向循環)、Wan-Alpha 透明文生影片(逐格輸出))、角色動作圖(actions.mjs:Codex 以預設圖出表情 / 姿勢候選,ChatGPT 方案額度,事件白名單、張數累計;8 種動作提示詞範本)、角色語音(voice.mjs:ElevenLabs 設計 / 選定 / 台詞雜湊增量、字元累計、金鑰掃描)、素材改風格(inventory.mjs 用本機 Chrome 盤點別人遊戲網址的素材清單與尺寸、哪些符號有中獎動畫(只記名稱與長度),原圖只在記憶體;restyle.mjs 用 Codex 依新風格試作 / 選定 / 整套重畫,有中獎動畫的符號自動加 anim.*-win 需求並檢查交付,專案層級張數累計、原檔名詞幹與原圖雜湊稽核、暫存清理)、拼分鏡表、fx.mjs(特效圖和參考同比例裁切、量顏色 / 半徑 / 柔邊 / 亮度、逐項比對)、sprite.mjs(純 Node PNG 裁切 / 對齊 / 拼 sheet / 檢查 / 清理 / 頭像 / 九宮格量測;symbol 中獎循環的色鍵參考圖、影片格混合後製、和原圖比銳利度與紫紅雜邊、對照圖)、audio.mjs(ffmpeg 響度 / 循環 / ogg + m4a / 檢查)、遊戲素材介面 schema(needs / assets)、產出不含位址檢查。game-concept-artist 出圖、做遊戲素材與素材改風格時使用;game-frontend-owner 用 schema 寫素材需求;short-video-maker 生成短影音的 AI 插圖、動態鏡頭、配樂、音效、旁白時也使用;任何要用區網 ComfyUI 批次出圖、出影片或出音效的情境也可用。
---

# game-art-kit

`<kit>` = 這個 skill 的目錄。只用 Node 內建模組(≥ 22.0);`sheet.mjs` 需要本機 Google Chrome;`audio.mjs` 需要 ffmpeg / ffprobe(含 libopus 與 aac 編碼器,`brew install ffmpeg`)。**風格不放在這裡**:配色、畫風、提示詞基底寫在各遊戲的 `art/STYLE.md`。

## ComfyUI 位址(本機環境設定,不進 git)

優先序:`--url <位址>` > 環境變數 `COMFYUI_URL` > `~/.config/game-art-kit/config` 的 `COMFYUI_URL=`。

```bash
mkdir -p ~/.config/game-art-kit && chmod 700 ~/.config/game-art-kit
echo 'COMFYUI_URL=http://<主機>:8188' > ~/.config/game-art-kit/config && chmod 600 ~/.config/game-art-kit/config
```

ComfyUI 要用 `--listen` 啟動。macOS 連區網被擋(`No route to host`、0 ms 失敗,但瀏覽器打得開)時,到「系統設定 → 隱私權與安全性 → 本機網路」允許執行 Claude Code 的終端機 app,或排除 VPN 對區網的接管。

## 腳本

```bash
node <kit>/scripts/comfy.mjs check                     # JSON:models(含 family)、consistency_methods(只列有可用骨架的)、unsupported_consistency(主機有但沒骨架,例如 IP-Adapter)、
#   background_removal(本機 RMBG 節點、模型需要的檔案全在主機上的選項;缺檔的不列,避免主機自動下載)、audio_models(sfx / bgm)、workflows_available、defaults(建議檔名)
node <kit>/scripts/comfy.mjs upload <圖或 mp4> --prefix <專案>-<角色id>
#   → {"loadImage":"<prefix>-<雜湊8>.png [temp]"}:放 ComfyUI temp 區(重開即清),workflow 的 ref 參數填 loadImage
node <kit>/scripts/comfy.mjs run <kit>/workflows/<骨架>.json --out <目錄> --name <檔名> --set key=value ... [--timeout 240] [--queue-timeout 180]
#   --timeout 只算開始執行後;排隊等待另算(--queue-timeout,預設 180);下載另算(--download-timeout,預設 60)。預設值已符合下面的規則。三者相加(≤ 480)要比呼叫端(例如 Bash 工具,最長 600 秒)的逾時
#   少 180 秒以上(`--timeout` + `--queue-timeout` + `--download-timeout` > 480 直接結束碼 2;送出前要節點旗標:用 `check` 存在 `~/.cache/game-art-kit/` 的快取,1 小時內、而且 workflow 的節點都在快取裡就不另外抓;用 RMBG 的骨架必須先跑過 check;沒有快取時抓 `/object_info` 最多 30 秒(落在 180 秒餘量內),所以**先跑 check 再 run**;時限到了之後:偵測最多約 50 秒、下載上限 `--download-timeout`(預設 60 秒)、收尾上限 40 秒),例如 --timeout 240 --queue-timeout 180 配 600 秒;否則會被外部中止而拿不到 timeout 結果。被 Ctrl-C / SIGHUP / SIGTERM 中止時取消自己的工作再結束(130 / 129 / 143)
#   → <目錄>/<檔名>.png(去背骨架是 RGBA)或 <檔名>.<伺服器給的音訊副檔名>(通常 .flac)、<目錄>/workflows/<檔名>.json(實際送出的參數,不含位址);
#     印 {"status":"ok","seconds":…,"files":[{file,width,height,channels} 或 {file,kind:"audio",bytes}]}
#   逾時印 {"status":"timeout","reason":"run|queue|total","seconds":<設定的上限>,"elapsed":<實際秒數>}
node <kit>/scripts/comfy.mjs pngsize <圖>              # {"width":…,"height":…}
node <kit>/scripts/comfy.mjs scrub-check <目錄> [--paths] [--allow-missing]   # 產出含 ComfyUI 位址 / 私有 IP / :8188 → 結束碼 1;--paths 另查 $HOME、/Users/、/home/、generated_images(角色動作 / 語音用);目錄不存在 → 結束碼 2(加 --allow-missing 才印 missing: true、hits=0、結束碼 0)
node <kit>/scripts/sheet.mjs <spec.json> <輸出.png>    # 拼分鏡表 / 標註表(格式見檔頭)
node <kit>/scripts/fx.mjs crop <png> --cell x,y,w,h --out <png> [--pad 1] [--size 256] [--bg 000000]
#   特效圖對照用:以符號格為中心、四周各加 pad 格裁切並縮成 size×size;參考和我們的圖用同一組 pad / size,比例才一樣(再用 sheet.mjs 拼兩列)
node <kit>/scripts/fx.mjs measure <png> [--cell x,y,w,h] [--pad 1] [--base <特效出現前那一格>] [--mode add|alpha]
#   量特效:center(重心,格子中心 = 0.5,0.5)、r50 / r90(累積 50% / 90% 亮度的半徑,以格子邊長為 1)、softness(r50 ÷ r90,越小外圍拖越長)、
#   cover(亮起面積 ÷ 一格)、level / peak(亮度)、core(最亮 10% 的顏色)、body(中間亮度的顏色)。add = 黑底疊加圖(亮度 = RGB 最大值),alpha = 透明圖;
#   強度與顏色一律以「疊在黑底上看到的」為準(alpha 模式乘上透明度),所以透明圖、黑底圖、錄下的畫面(--base,顏色記比特效出現前亮了多少)三種可以互相比。
#   --base 用在錄下來的畫面:扣掉符號與背景只量特效。有 --cell 時只量格位四周各 pad 格(畫面別處的變化不算)。輸出只記檔名。JPG / AVIF 先用 ffmpeg 轉 PNG。量不到任何亮起像素 → empty、結束碼 1
node <kit>/scripts/fx.mjs diff <ref.png> <ours.png> [--ref-cell …] [--ours-cell …] [--pad 1] [--ref-base …] [--ours-base …] [--mode add|alpha] [--tol-size 0.15] [--tol-center 0.05] [--tol-color 40] [--tol-cover 0.25] [--tol-level 0.1]
#   兩邊各以自己的格子為單位量測再逐項比較(解析度不同也能比;--mode 沒給時兩邊各自判斷,透明參考對黑底成品也能比);印 {pass, failed:[…], items:{r50,r90,softness,center,cover,level,core,body:{ref,ours,diff,tol,pass}}};有項目不通過 → 結束碼 1
node <kit>/scripts/sprite.mjs density --width <顯示寬> --height <顯示高> [--frames N] [--density d]   # 單張圖(sprite / ui / 背景)不要給 --frames;給了(含 --frames 1)就當 frames sheet 算(偶數寬高、加 gutter 打包); 整數 1x 尺寸 + 實際 density(單格與 sheet 都 ≤ 2048;frames 另外保證 stack-pixi 加 gutter 打包後 ≤ 2048(輸出 packed)且格寬高為偶數;needs 指定的 density 由 validate.mjs 用同一套打包檢查)
node <kit>/scripts/sprite.mjs fit <去背後.png>... --out <id>.png --width <1x 寬> --height <1x 高> [--align bottom|center] [--margin 0] [--foot px]
#   裁透明邊 → 同一動作各格用同一縮放比例 → 角色底部對齊(腳底離下緣 3 px;簡報要求和既有素材對齊時用 --foot,例如 --foot 8,範圍 2 ~ (H − margin) / 2;同一動作的所有格要在同一次 fit 用同一個 --foot)/ 其他置中補到 1x 尺寸;--margin 0(單張 UI / 九宮格)等比放滿,比例差 > 3% 失敗 → 多格拼 sheet(橫向,寬超過 2048 換行);印 columns / rows
node <kit>/scripts/sprite.mjs cover <背景.png> --out <id>.png --width <1x 寬> --height <1x 高> [--exact]   # 不透明素材:等比蓋滿再置中裁切;地圖塊加 --exact(同比例、不裁切)
node <kit>/scripts/sprite.mjs check <id>.png --width <1x 寬> --height <1x 高> [--frames N --columns C] [--character] [--opaque] [--tileable] [--full-bleed] [--allow-white-edge]
#   有 alpha、尺寸、每格覆蓋率 10–90%、外框 2 px 不透明 < 1%(--full-bleed:fit --margin 0 的 UI 不查外框與覆蓋率上限)、外緣白框 ≤ 30%(白色貼紙外框;主體本身是白色或很淺的顏色(白票、雲、銀白物件)時加 --allow-white-edge,並在回報說明)、各格基線差 ≤ 2 px / 高度差 ≤ 10%(--character)、平鋪邊緣差 ≤ 8(--tileable)
node <kit>/scripts/deliver.mjs --stage <stage 根目錄> --assets art/assets --json <新的 assets.json> <相對 art/assets 的檔案>...
#   stage → art/assets 全有或全無交付(有交付日誌,提交前失敗全部還原,結束碼 1);有變更的項目 files 要全部一起交付;
#   上次中斷留下日誌時先 node <kit>/scripts/deliver.mjs --recover --assets art/assets
node <kit>/scripts/sprite.mjs clean <透明圖> --out <out.png> [--key-white]
#   角色動作圖清理:alpha 依 16..250 拉開(人物調實、背景霧清掉)→ 只留跟中間直帶連在一起的塊 → 離實心處 > 4 px 的淡線透明;--key-white 只給白底不透明圖。
#   印 {ok,errors,coverage,border,touches};碰邊(touches)或覆蓋率不對 → 結束碼 1
node <kit>/scripts/sprite.mjs headshot <透明圖> --anchor x,y,h --out <avatar.png> [--size 256] [--zoom 1.15] [--pad l,t,r,b]   # 依頭中心 / 頭高(0–1)裁方形頭像
node <kit>/scripts/sprite.mjs check <sheet.png> --width <W1> --height <H1> --frames N --columns C --ref <原 1x symbol.png> --density <d> [--record <過程目錄>/quality.json --id <anim id>]
#   symbol 中獎循環另加:第 1 格 1x 銳利度 < 原圖 85%、任一格顯示大小 < 50%(糊)、主體外圈 > 5% 是原圖附近沒有的紫紅 / 洋紅 / 綠(色鍵雜邊;移出原圖輪廓 > 4 px 的物件改和它自己的內部比),
#   或方塊 / 點陣感(最近鄰放大:相鄰像素差依 x mod 2..4 分相位,某相位幾乎是 0)→ 不通過;--record 把 pass / fail、sheet 與原 symbol 的 sha256 前 16 碼寫進品質記錄
node <kit>/scripts/sprite.mjs anim-ref <1x symbol.png> --out <ref.png> --width 480 --height 480 [--key auto|green|magenta|white]   # 影片第一格:置中到色鍵底(auto 依序試綠 #00b140 → 洋紅 #ff00ff → 白,取第一個主體被去背吃掉的像素 ≤ 12% 的;門檻和去背相同,橄欖綠也算接近綠)
node <kit>/scripts/sprite.mjs hybrid <影片格 2–8 張,依播放順序> --symbol <同一張 1x symbol> --out <sheet.png> --width <W1> --height <H1> [--frames-dir <目錄>]
#   混合後製:色鍵 unmix 去背、去溢色、alpha 收縮 1 px、半透明邊用內側實心色;依 anim-ref 擺位(第 1 格外框微調)縮回 symbol 畫布;
#   和第 1 格比的變動區用影片像素(色彩線性對齊原圖),第 1 格直接輸出原圖(逐位元相同);靜止區顏色與 alpha 完全照原圖(半透明光暈不變);只有變動區(遮罩 ≥ 0.5)才保底 alpha:影片自己的實心內部,或原圖實心內部裡被影片主體包住的低 alpha 洞(色鍵殘色);和外面相連的透明不保底(位移不留殘影);顏色依影片 alpha 往原圖混。去背有容差帶:spill ≥ 色鍵 spill − 18 一律完全透明(色鍵底漂幾個色階不留灰霧)。影片沒動 → 結束碼 1
node <kit>/scripts/sprite.mjs compare <原 symbol.png> <sheet.png> --frames N --width <W1> --height <H1> [--columns C] --density <d> --out <對照.png> [--record <quality.json> --id <anim id>]   # 原圖 | 每格,顯示大小、深色底
node <kit>/scripts/sprite.mjs slices <png> --density <d> --out <預覽.png>
#   九宮格量測:中間 20% 要素色(或全透明),從中段往四邊掃出實際邊框厚度 → 建議 nineSlice(顯示座標)= ceil(厚度 ÷ density) + 2、nineSlice1x;輸出疊洋紅切線的預覽;中段不是素色 / 放不下 → 結束碼 1
node <kit>/scripts/actions.mjs prompt|gen|masks|sheet …   # 角色動作(Codex,見下方「角色動作」)
node <kit>/scripts/inventory.mjs <網址> --out <tmp>/inv …   # 素材改風格的盤點(Chrome,見下方「素材改風格」)
#   --out 要是新的或空的目錄(不是就結束碼 2,不會刪任何東西);兩個視窗任一量不到 canvas 時 adaptive_canvas = null(無法判定)
node <kit>/scripts/restyle.mjs pending|plan-sources|needs|prompt|trial|gen|verdict|pick|budget|audit|gameplay|layout|anims|cleanup …   # 素材改風格(Codex,見下方)
node <kit>/scripts/voice.mjs design|pick|plan|lines|status|scan …   # 角色語音(ElevenLabs,見下方「角色語音」)
node <kit>/scripts/audio.mjs process <下載的音訊> --type sfx|bgm|voice --duration <秒> --out <目錄> --name <id> [--loop]
#   sfx:去頭尾靜音、裁到 ≤ duration、−16 LUFS(短於 0.4 秒改峰值正規化,輸出 normalized: peak,check 要加 --peak);bgm:裁到 duration(--loop 頭尾 0.5 秒交叉淡化,輸入要 ≥ duration + 0.5)、−18 LUFS;
#   限幅器保證 true peak ≤ −1.5 dBTP;輸出 <id>.ogg(Opus)+ <id>.m4a(AAC)
node <kit>/scripts/audio.mjs check <id>.ogg <id>.m4a --type sfx|bgm|voice --duration <秒> [--loop [--approx]] [--peak]
#   長度、非靜音(RMS > −50 dBFS)、true peak ≤ −1 dBTP、響度(sfx −20~−12、bgm −20~−16 LUFS)、接縫 RMS 差 ≤ 6 dB(--loop)
node <kit>/schemas/validate.mjs needs|assets <檔案.json> [--root <art/assets>]   # 遊戲素材介面 schema 驗證(--root 檢查檔案存在)
node <kit>/schemas/validate.mjs plan art/restyle/plan.json [--inventory <inventory.json>]   # 素材改風格 plan:格式、語意、原檔名詞幹(見下方)
bash <kit>/tests/run.sh                                # 離線自我測試(假 ComfyUI、假 codex、假老虎機頁 tests/fake-slot.mjs;inventory / sheet 用本機 Chrome)
bash <kit>/tests/run.sh --live                         # 實機:check + 1 張 512×512 4 步小圖
```

結束碼(comfy.mjs):0 成功;1 一般錯誤 / scrub 找到位址;2 用法或參數錯誤(缺參數、多餘參數、Save* 節點、雲端 API 節點);3 ComfyUI 拒絕或執行失敗(印 node_errors);4 逾時(已中斷自己的工作並刪 history);5 連不上。

**不在伺服器留檔:** 上傳到 temp、輸出用 `PreviewImage` / `PreviewAudio`(`run` 拒絕 `SaveImage`、`SaveAudio` 等 Save* 節點)、下載後刪 history。**不用雲端 API 節點:** `run` 依名稱(Bria、Recraft、Stability…)與 `/object_info` 的 `api_node` 旗標拒絕,送出前就擋下。逾時或中途出錯(含斷線)也會收尾:佇列中的移出、執行中的用 `prompt_id` 只中斷自己的工作,等 history 出現再刪。

## workflow 骨架(`workflows/`)

只放節點結構;`{{key}}` 由 `--set` 填。只有 `_meta.numeric` 列的參數會轉成數字(`_meta.max` 列了上限的參數超過就結束碼 2,例如 `wan22-i2v` 的 `length` ≤ 97、`wan22-i2v-14b` / `wan-alpha-t2v` ≤ 81)(seed 不可超過 2^53−1),其他(提示詞、檔名)一律是字串。骨架也可宣告參數組合限制,不合就結束碼 2:`_meta.not_none`(必填 LoRA 不可 none)、`same_none`(成組 LoRA 要嘛都 none 要嘛都有)、`between`(例如 `wan22-i2v-14b` 的 0 < split < steps)、`max_if_none`(例如不用加速 LoRA 時 length ≤ 33)。缺參數或多給參數都會結束碼 2(例如 Flux 骨架沒有 `negative`,不能給)。每個檔的 `_meta.params` 列出所有參數與說明。`lora=none` 會拿掉 LoRA 節點(`wan22-i2v-14b` 的 `lora_high` / `lora_low` 各自拿掉,要不用就兩個都填 `none`)。

| 骨架 | 用途 | 實測參數(2026-11,秒數依硬體而異) |
|---|---|---|
| `qwen-t2i` | 文生圖(場景、定裝、UI) | Lightning LoRA:steps 4、cfg 1、euler/simple、shift 3.1(約 30 秒 / 1024²)。不用 LoRA:steps 20、cfg 2.5 |
| `qwen-edit-1ref` / `2ref` / `3ref` | **角色一致**:以 1–3 張參考圖編輯 / 生成新畫面 | Edit Lightning LoRA:steps 4、cfg 1、shift 3.1。提示詞用 `the character in image 1`、`image 2`… 指稱 |
| `flux-t2i` | 文生圖(寫實 / 繪畫感場景) | guidance 3.5、steps 20、euler/simple |
| `flux-kontext` | **角色一致**:1 張參考圖,輸出尺寸跟參考圖 | guidance 2.5、steps 20。臉部細節(疤痕等)保留最好,但每張約 45 秒 |
| `zimage-t2i` | 快速草圖 / UI 示意 | steps 8、cfg 1、res_multistep/simple、shift 3(約 16 秒) |
| `qwen-t2i-canny` | 依草圖線條控制構圖(分鏡指定構圖) | control_strength 0.8、control_end 0.8、steps 20、cfg 2.5 |
| `qwen-t2i-sprite` | **透明 sprite / UI**:文生圖 → RMBG 去背 → `InvertMask` → `JoinImageWithAlpha`,同一個 workflow | 同 qwen-t2i;`bg_model` 用 `RMBG-2.0`(768×1024 全身角色去背乾淨,約 30 秒)。提示詞要 `plain flat light grey background, single subject, full body, centered` |
| `qwen-edit-1ref-sprite` | **角色一致的透明 sprite / 動作格**:以角色 ref 生成新姿勢 + 去背 | 同 qwen-edit-1ref + `bg_model` |
| `stable-audio-sfx` | 音效(Stable Audio 3,本機) | `ckpt` = `defaults.sfx_ckpt`、`clip` = `defaults.sfx_clip`(t5gemma,CLIPLoader type stable_audio);steps 50、cfg 6、dpmpp_3m_sde_gpu / exponential;seconds 比目標長 1 秒(3 秒約 4 秒) |
| `ltx23-i2v` | **圖生影片(優先)**:第一格 = 參考圖,LTX-2.3 + 8 步蒸餾 LoRA,cfg 1(負向提示詞固定在骨架裡) | 704×1280、`length` = 8k+1(24 fps,121 格 ≈ 5 秒):121 格約 110 秒(含載入模型),49 格約 40 秒。`run` 加 `--queue-timeout 120 --download-timeout 90`(121 張 PNG 約 140 MB;240 + 120 + 抓 /object_info 30 + 偵測 50 + 90 + 收尾 40 = 570 秒 < 600)。`lora` 用 `defaults.ltx_distill_lora`(主機只有已蒸餾的 checkpoint 時是 `none`)。同名重跑時 `run` 只覆寫 `<name>-1..N`,上一輪多出來的格數還在:組影片用 short-video-kit 的 `frames.sh --frames N`(N = 這次的 `length`)只取 1..N。動作與運鏡明顯,但背景偶爾冒出亂碼字,逐格看圖 |
| `wan22-i2v` | 圖生影片(備援,`ltx23-i2v` 不可用時) | 704×1280、`length` = 4k+1,**上限 97 格(≈ 4 秒)**、steps 20、cfg 5、shift 8、uni_pc/simple:97 格約 270 秒,121 格約 340 秒(冷啟動再加載入模型的時間,會逼近時限,所以不用 121 格;`--timeout 360 --queue-timeout 40`,下載維持預設 60 秒:360 + 40 + 30 + 50 + 60 + 40 = 580 秒;主機忙碌排隊超過 40 秒會逾時,改用 LTX 或稍後再試;慢速網路下載不完時改用 LTX 或縮短格數),49 格約 110 秒。畫面穩、動作小 |
| `wan22-i2v-14b` | **大動作圖生影片(遊戲 symbol 動畫)**:(需要成組的 lightx2v / Lightning high + low LoRA,沒有時 check 標為不可用)Wan 2.2 I2V A14B,high noise → low noise 兩段 `KSamplerAdvanced`(第 0..`split` 步 high、`split`..`steps` 步 low,high 段留噪聲交給 low 段),第一格 = 參考圖;跳、轉身、翻滾整圈也不變形 | 模型用 `defaults.wan14b_high_unet` / `wan14b_low_unet` / `wan_clip` / `wan14b_vae`(Wan 2.1 VAE)。lightx2v 4 步 LoRA(`lora_high` / `lora_low` = `defaults.wan14b_lightx2v_high` / `_low`,權重 1):steps 4、cfg 1、shift 5、split 2、euler/simple;沒有 LoRA(defaults 是 `none`)時 steps 20、cfg 3.5、shift 8、split 10。symbol 用 480×480(16 的倍數;直式 480×832),`length` = 4k+1(16 fps),**上限 81 格(≈ 5 秒)**。實測(2026-12,GB10):LoRA 版 480×480 33 格約 50 秒(含載入兩個 14B 模型)、81 格淨執行約 80 秒;不用 LoRA 20 步 33 格總計約 290 秒(主機同時有別的工作,含排隊,淨執行未分離;可能逼近 `--timeout 300`,只在沒有 LoRA 時用、而且 ≤ 33 格)。`run` 加 `--timeout 300 --queue-timeout 100`,下載維持預設 60 秒(81 張 480×480 約 28 MB):300 + 100 + 30 + 50 + 60 + 40 = 580 秒 < 600。輸出不透明;提示詞寫明 `static camera, plain <顏色> background` |
| `wan22-flf2v-14b` | **頭尾格生影片(單向循環,例如掃光)**:模型、參數、時限同 `wan22-i2v-14b`,改用 `WanFirstLastFrameToVideo`,第一格 = `ref`、最後一格 = `ref_end`(多一個參數) | 做無縫循環時 `ref_end` 填和 `ref` 同一張,組循環時**丟掉最後一格**(它等於第一格)。實測(2026-12-05,GB10):480×480 33 格約 51 秒(含載入);色鍵底金幣 + 掃光提示詞,主體不動、光從左上掃到右下,最後一格和原圖平均差 2.8 / 255、倒數第二格到第一格 1.4(接得上)。提示詞把光寫成會移動的東西與方向(`a narrow diagonal beam of white light sweeps from the top-left corner to the bottom-right corner`)並寫明主體 `stays completely still` |
| `ltx23-flf2v` | 頭尾格生影片(備援,`wan22-flf2v-14b` 不可用時):同 `ltx23-i2v`,第一格用 `LTXVImgToVideoInplace`,最後一格用 `LTXVAddGuide`(`frame_idx` −1、`end_strength`),取樣後 `LTXVCropGuides` 再解碼 | 參數與時限同 `ltx23-i2v` 加 `ref_end`、`end_strength`(1)。實測(2026-12-05):480×480 49 格約 43 秒;首尾接得上(最後一格差 2.7、倒數第二格到第一格 4.2),但同一段掃光提示詞的光會掃過**整個背景**、改到色鍵底,不適合要去背的 symbol;不用在 symbol 中獎循環(不可用 Wan 時退回 pingpong);其他不需去背的頭尾格用途才用,逐格看圖 |
| `wan22-vace-14b` | **遮罩重畫影片(只動局部,例如 symbol 中間的字像滾輪往下捲、外框不動)**:Wan 2.2 Fun VACE A14B high / low noise(`defaults.wan14b_vace_high` / `wan14b_vace_low`)、Wan 2.1 VAE、umt5;`control` = 動作草稿影片、`mask` = 遮罩影片(都用 `comfy.mjs upload` 上傳 mp4,`LoadVideo` 讀;遮罩紅色通道白 = 重畫、黑 = 保留草稿像素)、`ref` = 參考圖(通常是第 1 格原圖,接 `reference_image`:鎖住主體顏色與畫風,不給時主體常被整個改色)→ `WanVaceToVideo` → 兩段 `KSamplerAdvanced` → `TrimVideoLatent` → 逐格 | `length` 上限 49(不用 LoRA);steps 16、cfg 3.5、shift 8、split 8。**時限要調長**:`--timeout 380 --queue-timeout 40 --download-timeout 60`(33 格約 3 分鐘、49 格約 4–5 分鐘,預設 240 秒會逾時)。只認完整模型(`wan2.2_fun_vace_{high,low}_noise_14B_*`);Kijai 的 `…VACE_module…` 模組檔不能單獨載入,check 不會選。草稿與遮罩格數、尺寸要等於 `length`、`width×height`,用無失真編碼(`ffmpeg -framerate 16 -i f-%03d.png -c:v libx264rgb -crf 0 -pix_fmt rgb24`)。第 1 格與最後一格遮罩全黑 = 原圖,單向循環接得上(挑格同頭尾格:丟掉最後一格)。實測(2026-12-07,GB10):480×480 33 格約 3 分鐘;色鍵底 WILD 徽章,草稿 = 字的橫帶往下捲 4 圈帶動態模糊、遮罩 = 那條橫帶 → 外框、拉桿、色鍵底不動,只有字像滾輪捲動後停回原位(只靠文字提示詞的 `wan22-i2v-14b` / `wan22-flf2v-14b` 同樣要求 3 次都失敗:字母散開、整排飛走、冒出不存在的齒輪) |
| `sam3-segment` | **文字描述分割(做遮罩)**:SAM 3,輸入一張圖與英文名詞片語(`text`,例如 `WILD text`、`red ball lever`),輸出黑白遮罩 PNG(白 = 描述的東西);`CheckpointLoaderSimple` 載入 SAM 3 checkpoint(MODEL 接 `SAM3_Detect`、CLIP 接 `CLIPTextEncode` 當文字條件)→ `MaskToImage` | `sam3_ckpt` = `defaults.sam3_ckpt`(SAM 3D 的 checkpoint 不算);`threshold` 必填,建議 0.4,切不到東西時調低。輸出是 `<name>.png` 單張。實測(2026-12-09,GB10):`sam3.1_multiplex_fp16`,512×512 約 4 秒,紅圓與藍方塊的圖用 `red circle` 只切出紅圓。用途:從原圖切出要動的區域,做成 `wan22-vace-14b` 的遮罩影片 |
| `wan-alpha-t2v` | **透明文生影片**:(需要 lightx2v T2V LoRA,沒有時 check 標為不可用)Wan-Alpha(Wan 2.1 T2V 14B + RGBA LoRA + lightx2v T2V LoRA),RGB VAE 與 alpha VAE 各解碼一次 → `ImageToMask`(red)→ `InvertMask` → `JoinImageWithAlpha`,逐格 RGBA(`channels: 4`)。只支援文生(官方尚未釋出 I2V 權重),外觀只靠提示詞,不能沿用角色 ref | `unet` = `defaults.wan_alpha_unet`、`alpha_lora` = `defaults.wan_alpha_lora`(必填)、`vae_rgb` / `vae_alpha` = `defaults.wan_alpha_vae_rgb` / `_alpha`、`lora` = `defaults.wan_alpha_lightx2v`;steps 4、cfg 1、shift 5、uni_pc/simple(官方範例設定);提示詞結尾加 `The background of this video is transparent.`。480×480、`length` ≤ 81(16 fps)。實測(2026-12,GB10):33 格淨執行約 40 秒(含載入模型),背景全透明、主體 alpha 約 240–255、光暈 / 粒子是半透明。`run` 加 `--timeout 300 --queue-timeout 100`(同上 580 秒)。官方 ComfyUI 範例的 RGBA 存檔節點是自訂節點而且寫進 output/,本骨架改用核心節點,**主機不需要裝任何自訂節點** |
| `ace-step-bgm` | 配樂(ACE-Step 1.5 turbo,本機,純音樂) | steps 8、cfg 1、shift 3、euler/simple;`lyrics` = `[instrumental]`;另需 `bpm`、`timesignature`(2 / 3 / 4 / 6)、`keyscale`(例如 `C major`);seconds = 目標長度 + 1(循環要多 0.5 秒以上;20 秒約 11 秒) |
| `qwen3-tts-design` | **旁白(台灣口音,motion-video-kit `tts.mjs` 預設)**:VoiceDesign 1.7B 依 `design` 描述設計聲音(念 `ref` 參考句)→ Base 1.7B 複製該聲音念 `text`;兩個 engine 都 `⚠️ Shared Runtime` | 同一支片 `design` / `ref` / `dseed` 固定,聲音才一致;`seed` 控制念法。`check`:`workflows_available.qwen3-tts-design` 要主機有 `local:Qwen3-TTS-12Hz-1.7B-VoiceDesign` 與 `-Base` 和 `UnifiedVoiceDesignerNode`。`--timeout 200 --queue-timeout 60` |
| `qwen3-tts` | 旁白(Qwen3 預設聲音,偏大陸口音):CustomVoice 1.7B,`voice`(Vivian 等)+ `instruct` 語氣指示 | `variant` = `defaults.tts_variant`;`runtime_mode` 固定 `⚠️ Shared Runtime`(2026-11-24 實測 Main Environment 載入失敗,只回 1 秒靜音);seed ≤ 4294967295 |

模型檔名用 `check` 的 `defaults` 或 STYLE.md 的生成設定,不要寫死。

## 出圖要點(實測)

- **單一角色要寫明** `only one person, single character`:參考圖編輯模型常把角色複製成兩個人。
- 參考圖編輯會保留服裝與髮型,但小細節(疤痕、飾品)容易掉;`character.md` 的識別物要寫進提示詞,看圖時逐項檢查。
- 擴散模型寫不好字:UI 示意上的文字不要求可讀,需要標註時用 `sheet.mjs` 的 caption / note。
- 定裝圖用素色背景、全身、中性姿勢(`full body, standing, plain light grey background`),參考效果最好。
- 去背骨架下載的 PNG 是 RGBA(`run` 輸出 `channels: 4`);接著 `sprite.mjs fit` 再 `check`,不要直接交未裁切的生成圖。
- **影片骨架逐格輸出**(`wan-alpha-t2v` 下載的每格是 RGBA,其他影片骨架是 RGB):ComfyUI 沒有不存檔的影片預覽節點(`SaveVideo` 會留檔,`run` 拒絕),所以影片骨架用 `PreviewImage` 輸出每一格,`run` 下載成 `<name>-1.png … <name>-N.png`(121 格 704×1280 約 140 MB,有線區網實測 60 秒內下載完;Wi-Fi 等慢速網路加大 `--download-timeout` 時要同時調小 `--queue-timeout`,三者合計 ≤ 480,例如 LTX 用 `--queue-timeout 60 --download-timeout 180`);組成影片用 short-video-kit 的 `frames.sh`。LTX-2.3 會同時生成音訊,骨架直接丟棄。
- **symbol 中獎循環不要把影片格直接去背縮回 1x**(2026-12-04 實例:LTX 快速版直接縮回,糊、輪廓外紫紅雜邊,總覽圖看不出來):一律 `anim-ref` → `hybrid` → `check --ref --density --record` → Read `compare` 對照圖(看清楚、邊緣、方塊 / 鋸齒、首尾);循環用 pingpong(第 1 格 = 影片第 1 格 = 原圖);單向演出(掃光、光點繞一圈,pingpong 會倒著掃回去)改用 `wan22-flf2v-14b`(`ref_end` = 同一張 anim-ref、`length` 33,單向挑 1,5,…,29,丟掉等於第 1 格的最後一格;不可用時退回 pingpong,不用 `ltx23-flf2v`)。門檻校準:使用者接受的 18 組 hybrid 序列第 1 格 1x 銳利度 1.00、各格顯示大小最低 0.64、紫紅雜邊 ≤ 2%;同一批影片直接縮回的第 1 格只有 0.27–0.39。
- 音訊只做機械檢查(長度、響度、峰值、非靜音、接縫),沒有人耳試聽;回報要寫明。

## 角色動作(`actions.mjs`,Codex)

立繪級的表情 / 姿勢集(不是動畫格)。**用使用者 ChatGPT 方案額度**(`codex exec`;`codex login status` 必須是「Logged in using ChatGPT」,否則結束碼 2;子程序環境拿掉 `OPENAI_API_KEY` / `CODEX_API_KEY`)。會把底圖送到 OpenAI:只在簡報有使用者同意旗標時用。

設定檔 `art/characters/<id>/actions/actions.json`:`id`、`name`、`pronoun`(he / she / they)、`base`(相對 `art/`,不寫本機絕對路徑)、`style`、`features`、`outfit`、`hands`(選填)、`anchor {x,y,h}`(0–1,在選定的 idle1 上估)、`count`(預設 2)、`candidates.<動作>`、`picks.<動作> = {n, reason}`、`actions.<動作>` 覆寫(expr / pose / extra)。

```bash
node <kit>/scripts/actions.mjs prompt --config <actions.json> --action happy
node <kit>/scripts/actions.mjs gen    --config <actions.json> --action happy --out-dir art/out/<日期>-actions-<id> --budget $TMPDIR/game-art-kit/<name>/<派工 id>/budget.json --limit <M> --run <派工 id> [--timeout 540]
#   一次一張(約 1–3 分鐘)→ <out-dir>/<動作>-<n>.png(n 往上編號)、追加 manifest.json;結束碼:3 沒出圖("quota":true = 額度上限,停止)、4 逾時(殺程序群組)、
#   6 超過 M 張(沒送出)、7 Codex 用了白名單以外的工具(item 只允許 agent_message / reasoning / todo_list / error 與 image_gen* 開頭的出圖工具;不採用、停止剩下的動作)
node <kit>/scripts/actions.mjs masks  --config <actions.json> --image <選定的 idle1> --out art/out/<日期>-actions-<id>/masks.png   # anchor 預覽
node <kit>/scripts/actions.mjs sheet  --out art/characters/<id>/actions/sheet.png <底圖> <候選>...
node <kit>/scripts/sprite.mjs clean <選定候選> --out art/characters/<id>/actions/<動作>.png
node <kit>/scripts/sprite.mjs headshot art/characters/<id>/actions/idle1.png --anchor x,y,h --out art/characters/<id>/actions/avatar.png
```

- Codex 的圖從 `$CODEX_HOME/generated_images/<thread id>/` 抄出後就刪掉該目錄(thread id 要是 UUID、realpath 在 generated_images 底下);manifest 不記本機路徑。
- 實測(2026-11,codex-cli 0.172):一張 57 秒–3 分鐘,1024×1536 透明 PNG;`--json` 事件只有 `agent_message`(出圖工具不出現在事件裡);臉、服裝、尾巴與底圖一致,表情與姿勢照指示改。
- 已知限制:codex 0.172 沒有能關掉 shell 工具的旗標,白名單是事後偵測(資料可能已送出),違規就整批停下。

## 角色語音(`voice.mjs`,ElevenLabs)

付費:只在簡報有「使用者同意 ElevenLabs 付費:最多 N 字元」時用。金鑰:環境變數 `ELEVENLABS_API_KEY` 或 `~/.elevenlabs/.env`(`ELEVENLABS_API_KEY=...`,chmod 600,使用者自己建立,不貼進對話);只進記憶體。字元 = 送出文字的長度(含 `[sweetly]` 這類標記)。

`art/characters/<id>/voice.json`:`design`(英文描述;不寫真實人物 / 既有角色的名字)、`design_notes`、`design_source`、`preview_text`(100–1000 字元)、`voice_name`、`models`(預設 `eleven_ttv_v3` / `eleven_v4` / `mp3_44100_128`)、`stability`(0.5)、`candidates`、`voice_id`、`prev_voice_id`、`line_seeds`、`lines`(key → 雜湊)。

```bash
node <kit>/scripts/voice.mjs design --voice <voice.json> --out-dir art/out/<日期>-voice-<id> --budget … --limit <N> --run <派工 id> [--redesign]   # 3 個候選 → 請使用者試聽
node <kit>/scripts/voice.mjs pick   --voice <voice.json> --n 2 [--repick]           # 建成正式 voice(已選定要換選加 --repick,舊的留 prev_voice_id)
node <kit>/scripts/voice.mjs plan   --voice <voice.json> --lines <lines.json> [--out art/voice/<id>]   # 首次字元、含重錄最多字元
node <kit>/scripts/voice.mjs lines  --voice <voice.json> --lines <lines.json> --out art/voice/<id> --raw-dir art/out/<日期>-voice-<id> --budget … --limit <N> --run <派工 id> [--all] [--max-seconds 480]
node <kit>/scripts/voice.mjs status --voice <voice.json> --lines <lines.json> --out art/voice/<id>
node <kit>/scripts/voice.mjs scan   --art art          # 金鑰完全比對(只印有 / 無與檔名)
```

- 字元在**每次 HTTP 嘗試**前都記(逾時 / 5xx 重試的請求服務端可能已計費;429 限流退回);`plan` 的 `max_chars` 含重錄、不含網路重試,上限 N 宜留一點餘裕;試聽候選的長度上限是 60 秒;錄音先放過程目錄的 `stage/`,check 通過才換掉 `art/voice/` 的成品(失敗不蓋掉原本好的);超過 15 秒不重錄(請拆句)。
- 台詞 key 要符合 `^[a-z0-9][a-z0-9._-]*$`(不合 → 整批結束碼 2)。雜湊 = sha256(JSON([原文, voice_id, tts 模型, stability, output_format, seed]));只重錄雜湊不同或缺檔的;check 不過換 seed 重錄,每句最多 2 次;每句完成就存。
- 結束碼:1 有句子不合格;3 HTTP 錯誤(429 / 409 / 5xx 已退避重試,最多 5 次嘗試 = 4 次重試);4 額度用完(402 / 401 quota);5 金鑰錯誤或找不到;6 超過字元上限(沒送出);8 帳號 voice 名額已滿。
- 測試:`ELEVENLABS_API_URL` 只接受 `http://127.0.0.1:<埠>`,有設時用假金鑰、不讀真的。尚未以真實帳號實測(使用者買了 ElevenLabs 之後補)。

## 素材改風格(`inventory.mjs` + `restyle.mjs`,Codex)

參考的老虎機是**別人的**:原圖只用來知道「有哪些素材、各是什麼角色、多大、要不要透明」;原圖與截圖不寫進 `art/`、不送 Codex / ComfyUI、不當參考圖(截圖只在 `<tmp>`)。每個素材只沿用遊戲功能角色與尺寸,畫什麼由新風格決定。Codex 用使用者 ChatGPT 方案額度,保護同角色動作(`codex.mjs` 共用:ChatGPT 登入檢查、唯讀沙箱、空暫存工作目錄、事件白名單、環境白名單、thread 目錄清除、逾時 / 中止殺程序群組)。

交付的 `assets.json` 可能有選填 `stretchTo`(九宮格要拉到的顯示尺寸)。接素材的遊戲專案若在這個欄位加入前建立,專案內複製的驗證器與 build-assets.mjs 是舊版,`npm run assets` 會回「未知欄位 stretchTo」:先照 stack-pixi SKILL.md「既有專案的素材驗證器」更新,再接素材(game-frontend-owner 負責)。

```bash
# 1. 盤點(本機 Chrome headless、拋棄式 profile <out>/chrome + --disk-cache-size=1,結束(含錯誤 / SIGINT / SIGTERM)關 Chrome、刪 profile)
node <kit>/scripts/inventory.mjs <網址> --out <tmp>/inv [--wait 15] [--click x,y[@秒]]... [--mobile] [--load-timeout 30]
#   桌面 1280×720 + 1920×1080(--mobile:390×844 + 430×932,DPR 3)各載入一次;第一個視窗在 5 秒、wait/2、wait 截 shot-<n>.png
#   (--click 在第一次截圖後依序點,每點完等 @秒(0.5–60,預設 1;進入遊戲要載入時用例如 640,600@10),剩下的截圖從點完起算);記主 canvas(面積最大)屬性寬高、clientWidth/Height、DPR,兩視窗屬性不同 → adaptive_canvas
#   圖片回應:網址去 query、MIME、bytes、寬高(PNG / JPEG / WebP / GIF 檔頭)、sha256、PNG 另有 pixel_sha256;
#   圖集:TexturePacker / Pixi JSON(hash / array / textures[])、Spine .atlas(size / bounds、orig / offsets),frame 有像素雜湊(rotated 除外)
#   → <out>/inventory.json。結束碼:0;2 用法 / 沒有 Chrome;3 打不開(主文件非 200、轉到別的網站(去 www. 後不是起始主機或它的子網域;IP 只比完全相同)、逾時);4 沒抓到點陣圖
node <kit>/scripts/restyle.mjs plan-sources --inventory <tmp>/inv/inventory.json [--inventory <tmp>/rules-<k>/inventory.json]... [--plan art/restyle/plan.json]   # 多次盤點合併(--plan 再併入 plan 現有值,只加不刪)→ source_fingerprints、source_stems(只有雜湊前 16 碼,不含檔名),貼進 plan.json
node <kit>/schemas/validate.mjs plan art/restyle/plan.json [--inventory <tmp>/inv/inventory.json] [--inventory <tmp>/rules-<k>/inventory.json]...   # 多個 inventory 合併比對
node <kit>/scripts/restyle.mjs needs --plan art/restyle/plan.json                  # → art/restyle/assets.needs.json(通過 needs 驗證)
node <kit>/scripts/restyle.mjs prompt --plan … --trial <n> | --item <id>           # 看提示詞
# 2. 試作(不附任何圖)與選定
node <kit>/scripts/restyle.mjs trial --plan … --n <1..3> --out-dir art/out/<日期>-restyle --budget art/restyle/budget.json --run <派工 id> [--redo]
node <kit>/scripts/restyle.mjs pick  --plan … --trial art/out/<日期>-restyle/trial-<n>.png [--repick]   # → art/restyle/anchor.png、style.json 的 trial
# 3. 整套(只附 anchor.png,前言寫明它只代表畫風)
node <kit>/scripts/restyle.mjs gen   --plan … --item <id> --ref art/restyle/anchor.png --out-dir art/out/<日期>-restyle --budget art/restyle/budget.json --run <派工 id> [--redo] [--timeout 540]
node <kit>/scripts/restyle.mjs pending --plan art/restyle/plan.json --art art [--redo <id>]...   # 第二次派工第 0 步預估:這次要生成的 items / count、skipped、blocked(已 3 張);和 gen 的跳過判斷同一段程式,不送出
node <kit>/scripts/restyle.mjs verdict --art art --out-dir art/out/<日期>-restyle --item <id> --n <n> accepted|rejected
node <kit>/scripts/restyle.mjs budget --art art                       # 專案累計張數(不設上限,只記帳)
node <kit>/scripts/restyle.mjs layout --plan art/restyle/plan.json                # 畫面佈局 art/restyle/layout.json 檢查
node <kit>/scripts/restyle.mjs anims --plan art/restyle/plan.json [--needs-only]   # 中獎動畫:標 win_anim.has 的符號在 needs 有 anim.<名稱>-win(8 格 12 fps、尺寸同符號)、已交付且 art/out/*-anim/quality.json 有交付檔的 check --ref pass 與對照圖、第一格 = 目前的符號(--needs-only 只查 needs)
node <kit>/scripts/restyle.mjs gameplay --plan art/restyle/plan.json [--deny <說明頁看到的原名稱>]...   # 玩法規格 art/restyle/gameplay.md(範本 templates/gameplay.md)檢查
node <kit>/scripts/restyle.mjs audit  --art art --plan art/restyle/plan.json
node <kit>/scripts/restyle.mjs cleanup --stage art/out/<日期>-restyle/stage [--item <id>] [--tmp $TMPDIR/game-art-kit/<name>/<派工 id>]
```

- **檔案**:`art/restyle/plan.json`(`schemas/restyle-plan.schema.json`:`version`、`source_url`(本機 / 區網位址(localhost、`*.local`、127 / 10 / 192.168 / 172.16–31 / 169.254 / 100.64–127)一律寫固定字串 `"<local>"`,否則 `validate.mjs plan` 不通過:環境值不進 git,`scrub-check` 也會命中)、`captured_at`、`title`(選填,logo 的新遊戲名稱)、`design`、`scale`(1 / 2)、`scale_estimated`、`trials`(3 個 `{n, interpretation}`)、`items`(`{id, group, role, type, width, height, opaque?, nineSlice?, stretch_to?, subject, gen_aspect, estimated?, win_anim?}`;`win_anim` 只在 `symbol-*`:`{has, seconds?, source?: spine|sequence|screen}`,不寫原動畫名稱)、`skipped`、`source_fingerprints`、`source_stems`、`allowed_stems`);`style.json`(`style`、`palette`、`line`、`avoid`、`source`、`trial`;`pick` 只寫 `trial`,其他欄位 agent 寫,`gen` 要求 `style` 不是空的);`anchor.png`;`budget.json`(`{used, runs}`,kit 寫;沒有上限)、`gameplay.md`(玩法規格,給試玩版照做);過程目錄 `art/out/<日期>-restyle/`(後續派工沿用):`trial-<n>.png`、`<id>-<n>.png`、`manifest.json`(每張 `{uid, run, kind: trial|item, id, n, file, prompt, refs, anchor_sha, subject_sha, thread, reply, usage, violations, status, verdict, budget_used}`,不記本機絕對路徑)、`stage/`。
- **提示詞**:`templates/restyle-roles.json`:`task_trial`(不附圖)/ `task_ref`(附 anchor,只代表畫風、不照抄內容)+ `trial` 或各 role 範本 + `style.json` + subject + 生成比例(Codex 只出 1:1 / 2:3 / 3:2);`generic_words` 是拆詞幹時排除的通用詞(role 名稱拆出的詞自動加入;`gold`、`coin`、`star` 這類描述詞不在裡面,要用 `allowed_stems` 放行)。
- **原檔名詞幹**:原圖 / 圖集網址的主機名與路徑、frame 名、頁面網址 → 非英數字切開、camelCase 與字母數字交界切開、小寫、長度 ≥ 3、非純數字、去通用詞 → sha256 前 16 碼(另加單數形)。`validate.mjs plan` 把 `subject` / `skipped.what` / `trials.interpretation` 的詞同樣處理後比對,命中列出詞;`allowed_stems` 放行。`--inventory` 另檢查 plan 的指紋 / 詞幹沒有漏。
- **張數(專案層級)**:`trial` / `gen` 的 `--budget` 必須是 `art/restyle/budget.json`;**不設上限**(使用者 2026-12-02 取消;帶 `--limit` → 結束碼 2):送出前在鎖內讀累計(和所有 `art/out/*-restyle/manifest.json` 的 trial|item 筆數取大者)、先記 1 張(送出失敗也算);manifest 先寫 `status: pending`,出圖後更新同一筆;每次記在 `runs`。`budget` 核對兩者,不一致印 `consistent: false` 與 `diff`(結束碼 0)。
- **gen 的保護**:`--ref` 只能是 `art/restyle/anchor.png`;`pick` 只接受 manifest 裡 Codex 產生的試作(雜湊比對),原圖不可能變成 anchor;已有 anchor 換選要 `--repick`(否則結束碼 2,列受影響的 id 與張數)。該 id 最新一筆 `verdict: accepted` 且 `anchor_sha` / `subject_sha` 沒變、沒加 `--redo` → 跳過不送出。同 id 同雜湊已成功生成 3 張 → 結束碼 5。
- **玩法規格**(`gameplay`):`art/restyle/gameplay.md` 照 `templates/gameplay.md` 寫(試玩版玩法照參考遊戲,用自己的話寫);檢查:`# 玩法規格` 與 8 個節標題(盤面、中獎計算、符號與賠率、特殊符號、特殊玩法、押注、流程、無法從畫面判定)依序、每節有內容(範本註解不算)、「符號與賠率」第一張表格的第一欄 = plan 每個 `symbol-*` 的 item id(不多不少;整節只寫「見無法從畫面判定」時不檢查表格)、「無法從畫面判定」寫到 RTP / 機率 / 返還率(不分大小寫)、全文(含註解)沒有網址與原檔名詞幹(`allowed_stems` 放行),也沒有 `--deny` 的詞(說明頁上的原遊戲名 / 符號名不在檔名裡,由 agent 從指令列傳入、不寫檔;英數分詞(camelCase / 連字號)、單複數、多詞名稱連寫成一個詞、去重音(Pokémon = Pokemon)都認得,含中日韓字的用子字串比對;撇號先拿掉(Gonzo's = Gonzos = Gonzo);只有一個詞且是老虎機通用符號名(Wild、Scatter、Bonus…,`SLOT_GENERIC`)的不比對(jackpot 等級名、Turbo、Cascade 這類可能是遊戲名的照比,等級名不要放 --deny),列在 `deny_ignored_generic`(多詞名稱如 Wild Bonus、Free Spins 照樣比對);單字名稱也和文中相鄰 1–4 個詞連寫比(Tigerclaw = Tiger Claw);只有 1 個中日韓字的名稱(發、福)會撞到一般用字,不比對,列在 `deny_ignored_short`(agent 要自己確認沒寫);符號表的賠率格要是數字、`-`(這個連數不賠)、「無連線賠率」或「見無法從畫面判定」,不能空白;網址 / 網域只回報行號(不回顯內容,可能是原廠商網域),真網域要整段刪掉;「句子常見字.大寫玩法字」(pays.Bet、Max.Bet、Total.Win,大小寫都算)視為句點後少空格的句子、放過;其他「小寫詞.大寫字」與後面接 / 的 Max.Bet/ 會失敗並提示補空格(是網域就要刪);舊版範本的註解列在 `templates/gameplay.legacy-comments.json`,同樣不檢查(改範本註解時把舊的加進去);``` 區塊不當內容;錯誤只寫第幾個,不回顯);和範本一字不差的範本註解不做網址 / 詞幹 / deny 檢查(其他註解照查);沒寫協定的網域(`x.com/…`、`www.`、`//cdn…`、常見頂級網域結尾的 `vendor.com`)也算網址;玩法常用詞(jackpot、ways、multiplier、respin、cascade、grand / major / minor / mini、line、spin、bet…,`restyle.mjs` 的 `GAMEPLAY_TERMS`)只在 gameplay 檢查放行,其他檢查照樣當原檔名詞;plan 的 item id(`symbol.club`)不算網域;IP、localhost、`.local` 也擋;`deny_checked` 只算真的比對過的詞;不通過結束碼 1,印 `errors`。
- **畫面佈局**(`layout`):`art/restyle/layout.json` = `{version: 1, offscreen?: [item id…], layouts: [{name: "landscape" | "portrait", design: {width, height}, elements: [{id, box: [x, y, w, h], z?}]}]}`(只放一個 layout:方向與 design 都等於 plan.design;box 是相對遊戲畫面(canvas 可見區域,扣掉黑邊)的比例 0–1;id 是 plan 的 item id 或沒有素材、由程式畫的區域 `area.<名稱>`(`area.reels` 滾輪、`area.balance` 餘額、`area.win` 贏分、`area.bet` 押注,只收 kit 的固定名稱 `LAYOUT_AREAS`,不能自己取名);`z` 疊放順序,省略 = 0;只收 id / box / z,不寫文字)。檢查:id 是 plan 的 item id 或 `area.<名稱>`、不重複;box 四個數字、在畫面內、寬高 > 0;一定要有 `area.reels`(盤面放的位置;滾輪框素材另外給框),nineSlice 項目的框要比邊框大,plan 的 background / reel-frame / button / panel / logo 每項都有框(頂層 `offscreen: [id…]` 列的只在彈出畫面出現,不要求框;不能同時在 elements);只有一個 layout,name 是 plan.design 的方向、design = plan.design(另一個方向前端顯示旋轉提示);只收 version / offscreen / layouts / name / design / elements / id / box / z(沒有自由文字);`area.*` 只收固定名稱(`LAYOUT_AREAS`:reels、balance、win、bet、total-bet、lines、message、jackpot、free-spins、multiplier、menu、info、autoplay、turbo、title、paytable);box 超出 0–1 不通過(量測超出一點時由 agent 寫入前自己夾回,腳本不夾);背景至少一個在主畫面,只在彈出畫面用的背景 / 滾輪框可列 offscreen;錯誤訊息只寫位置,不回顯寫錯的字串;不通過結束碼 1。
- **中獎動畫**(使用者 2026-12-04):`inventory.mjs` 另記動畫設定(Spine skeleton JSON 的 animations 名稱與秒數、Pixi spritesheet 的 animations 格數、圖集「同名 + 連號(完整尾數,或 Spine 同名 region 的 index)、尺寸一樣」≥ 4 張的 frame(同一圖集網址的各頁先合併、同一張 frame 重複載入以 (前綴, 編號) 去重;symbol_01、high1、L1、win_line_01 這類靜態編號圖與 line / payline / frame 類不算);名稱拆詞(`_` `-` `.`、camelCase)後整詞是 win / hit / celebrate / payout / highlight 的標 `win_like`(twinkle、white、window 不算;big / mega / epic / huge / jackpot / super / grand / total / ultra 緊鄰 win 類詞的整體大獎演出不算,big_fish_win、super_seven_win 照算);Spine 二進位 `.skel` 只記有這個檔)到 `inventory.json` 的 `animations`(只在 `<tmp>`;名稱拆詞、去掉 loop / appear / highlight / win 這類常見動作詞(`stems.mjs` 的 `ANIM_WORDS`)後才算進 `source_stems`;計數逐個動畫以 kind|url|名稱去重(`stems.mjs` 的 `animSummary`,`validate.mjs plan` 與 inventory 摘要共用))。agent 依它與截圖在 plan 每個 `symbol-*` 寫 `win_anim`;`validate.mjs plan --inventory` 看到 `win_like` 動畫時,有符號沒標就不通過;有動畫設定但認不出中獎演出(只有 `spine-binary`、只有大獎演出)時,每個符號也要明確標(至少 `has: false`)或寫 `win_anim_confirmed_none: true`;不同 group 同名、產生相同 anim id 也不通過;全部 `has: false` 要在 plan 寫 `win_anim_confirmed_none: true` 才放行(和 `has: true` 同時出現也不通過)。`seconds` 只是參考,不影響交付。`restyle.mjs needs` 為每個 `has: true` 的符號加 `anim.<id 去掉 group>-win`(`frames` 8 格、12 fps、顯示尺寸同符號、group `anim`);做法是 ComfyUI `wan22-i2v-14b`(不可用時 `wan22-i2v` / `ltx23-i2v`,同樣要過 `check --ref`;單向演出例如掃光用 `wan22-flf2v-14b`,首尾都是 anim-ref、單向挑 8 格)以交付的新符號為第一格(`sprite.mjs anim-ref` → 影片 → pingpong 8 格(頭尾格骨架為單向)→ `hybrid` → `check --ref --density` → `compare`),不走 Codex、不算 Codex 張數;ComfyUI 次數不設上限、只記在回報;`check --ref` / `compare`(要 `--density`,sheet 尺寸不符結束碼 2、不寫記錄)加 `--record art/out/<日期>-anim/quality.json --id <anim id>`(以 id + sheet 雜湊為鍵,檢查別的候選不會蓋掉;`anims` 把同一張 sheet 分在各 `-anim` 目錄的記錄依時間合併、每欄取最新,壞掉的 quality.json 只在找不到記錄時列出;第一格符號檔不見也算問題;check 與 compare 記錄的格數 / density / columns 都要等於交付的;`pending` 讀不到 assets.json 時在 `win_anims.error` 說明無法判定;第一格符號比像素雜湊,重新存檔不算換過;`--record` 只接受 `out/<名稱>-anim(-N)/quality.json` 或遊戲素材模式的 `out/<名稱>-assets(-N)/quality.json`(通常在 `art/` 下),其他路徑結束碼 2;sheet 也比像素雜湊;`check --ref` 另要求第 1 格和 `--ref` 在實心處 RGB 平均差 ≤ 6、alpha 平均差 ≤ 0.02(第 1 格就是這張符號:舊 sheet 配新符號、光暈變實心、輪廓變大變小都會被擋));`restyle.mjs pending` 印 `win_anims.todo`(`{id, reason}`:還沒交付、缺品質記錄、第一格符號換過)/ `delivered`;`restyle.mjs anims` 在 needs 缺項、needs 有 plan 沒標的項、符號或動畫沒交付、交付格數 / 尺寸不對、交付檔沒有 check --ref pass 或對照圖記錄、第一格符號雜湊和目前交付的不同時結束碼 1,訊息寫出要補什麼。只照「哪些符號有中獎動畫」,演出內容依新題材自訂。
- **audit** / **scrub-check**:目錄不存在時結束碼 2;只有加 `--allow-missing`(第一次派工就 BLOCKED、`art/` 還沒建立)才通過(`missing: true`)。`art/` 下每張 png / jpg / jpeg / webp / gif 的檔案雜湊(含 gif;PNG 另算像素雜湊,重新編碼的複本與從圖集裁出的 frame 也認得)前 16 碼在 `source_fingerprints` → 結束碼 1。
- **cleanup**:只刪 `art/out/*-restyle/stage` 底下(`--item` 只刪檔名 `<id>.<副檔名>`、`<id>.clean.<副檔名>`、`<id>-slices.<副檔名>`,不刪其他 item 的檔)與 `$TMPDIR/game-art-kit/` 底下,其他(含 `..` 跳出)結束碼 2;不用 `rm`。
- **結束碼(restyle.mjs)**:0 成功;1 驗證 / audit 不通過;2 用法 / 設定 / 不是 ChatGPT 登入 / pick 需要 `--repick`;3 Codex 沒出圖(`"quota":true` = 額度上限,停止);4 逾時;5 同 id 同雜湊已 3 張;7 Codex 用了白名單以外的工具(不採用、停止)。
- **已知限制**:盤點只看得到頁面實際載入的檔案(加密包、WebGL 壓縮貼圖、跨網域 Worker 載入的抓不到 → 依截圖推定);rotated 的圖集 frame 沒有像素雜湊;`audit` 只防直接複製原檔或原像素(縮放、裁切過的不認得),截圖不進 `art/` 靠流程保證;沒消費 body 的 fetch 回應 Chrome 不會給內容(遊戲正常載入都會消費)。hybrid 的綠鍵去溢色會把變動區裡偏綠的主體顏色壓灰(主體偏綠時 anim-ref 會改用洋紅鍵;少量綠色細節仍可能變灰,看對照圖)。

- **離線測試的假件**:`tests/fake-slot.mjs`(只聽 127.0.0.1)是假老虎機頁:`/slot/` 把背景、TexturePacker 圖集 frame、Spine 圖集 region、兩個按鈕、橫長面板 ui_panel.png 真的 drawImage 到 1280×720 canvas(截圖看得到),另有 Spine skeleton `hero.json`(中獎動畫 1.2 秒 + idle)與 symbols.json 的 Pixi animations(盤點中獎動畫用);點 (100,100) 後才載入另一張;右上 (1230,40) 的「i」打開說明頁(賠率表 / 規則兩頁,只畫文字);`/adaptive/` 自適應 canvas;`/redirect` 轉到別的主網域;`/noimg/` 沒有圖;`/missing` 404(內容見檔頭)。`tests/fake-comfy.mjs` 的圖生影片:LoadImage 指到這次上傳的 PNG 時依 `length` 出格、以上傳圖為底(色鍵底保留)加移動亮點,讓 anim-ref → hybrid → check --ref 能離線走通。`tests/fake-codex.mjs` 依提示詞的 `Canvas:` 行出方 / 橫 / 直圖:背景不透明滿版、面板(nine-slice)邊框等寬中段素色、框(hollow)中段透明、其他是透明底實心塊,所以面板的 clean → fit --margin 0 → check --full-bleed → slices 能離線走通。

## 付費用量累計(`budget.mjs`)

角色動作的張數(M)與角色語音的字元(N)都記在本次派工專屬的累計檔(`$TMPDIR/game-art-kit/<name>/<派工 id>/budget.json`),每次送出前檢查「累計 + 本次 ≤ 上限」,超過不送(結束碼 6)。素材改風格例外:專案層級的 `art/restyle/budget.json`,**不設上限**、只記帳(見上)。manifest 每筆記派工 id 與當時累計值。

## 遊戲素材介面(`schemas/`)

`needs.schema.json`(遊戲端寫 `assets.needs.json`)與 `assets.schema.json`(美術寫 `art/assets/assets.json`)。重點:`width` / `height` 是設計座標的**顯示尺寸**;1x 檔案 = 顯示 × `density`(預設 2,但單張與 frames 整張 sheet 都要 ≤ 2048,超過時 density 往下調;以 `sprite.mjs density` 的輸出為準);`frames` 的尺寸是單格;音訊只有 `durationSec` / `loop`;`nineSlice1x` = `nineSlice` × density 四捨五入;`stretchTo`(選填,[寬, 高] 顯示尺寸,要有 `nineSlice`)= 遊戲端用 nineSlice 把圖拉到的尺寸(素材改風格的長條 UI 交小版本);`review` 一律先寫 `pending`。機器可驗證的定義以本 kit 的 schema、`validate.mjs` 與 `sprite.mjs density` 為準(輸出 `lowered: true` 表示 density 被調低);`agent-specs/game-frontend-owner.md`「尺寸定義與素材介面」是文字說明。
