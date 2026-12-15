#!/bin/bash
# game-art-kit 自我測試(離線):假 ComfyUI + 所有 workflow 骨架 + sheet.mjs + scrub-check + 遊戲素材(sprite.mjs、audio.mjs、schema)。
# 素材改風格:假老虎機 HTTP 頁(tests/fake-slot.mjs,只聽 127.0.0.1)+ 假 codex;inventory 需要 Google Chrome(CHROME_PATH 可覆寫)。
# 需要 Node ≥ 22;sheet / inventory 需要 Google Chrome、audio.mjs 需要 ffmpeg(含 libopus / aac)(沒有時 SKIP 並印原因)。測完刪除暫存目錄、停掉假伺服器與 Chrome。
# 實機測試:另外設 COMFYUI_URL 後跑 `bash tests/run.sh --live`(只送 1 張 4 步小圖,上傳與輸出都在 temp,跑完刪 history)。
set -uo pipefail
K="$(cd "$(dirname "$0")/.." && pwd)"
C() { node "$K/scripts/comfy.mjs" "$@"; }
PASS=0; FAIL=0; SKIP=0
ok()   { echo "PASS  $1"; PASS=$((PASS + 1)); }
bad()  { echo "FAIL  $1"; [ -n "${2:-}" ] && echo "$2" | sed 's/^/      /' | tail -15; FAIL=$((FAIL + 1)); }
skip() { echo "SKIP  $1"; SKIP=$((SKIP + 1)); }
W="$(mktemp -d)"; PID=""; REAL_HOME="$HOME"
PID2=""; PID3=""
cleanup() { [ -n "${TT:-}" ] && rm -rf "$TT"; [ -n "$PID" ] && kill "$PID" 2>/dev/null; [ -n "$PID2" ] && kill "$PID2" 2>/dev/null; [ -n "$PID3" ] && kill "$PID3" 2>/dev/null; pkill -f "user-data-dir=$W/" 2>/dev/null; rm -rf "$W"; }
trap cleanup EXIT

if [ "${1:-}" = "--live" ]; then
  c="$(C check 2>&1)" && ok "live check" || { bad "live check" "$c"; echo "pass=$PASS fail=$FAIL skip=$SKIP"; exit 1; }
  d() { echo "$c" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')).defaults;console.log(d['$1']??'')"; }
  if [ -n "$(d qwen_unet)" ]; then
    r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/live" --name live --set unet="$(d qwen_unet)" --set clip="$(d qwen_clip)" --set vae="$(d qwen_vae)" \
      --set lora="$( [ -n "$(d qwen_lightning)" ] && d qwen_lightning || echo none)" --set lora_strength=1 --set shift=3.1 --set "prompt=a red apple on a table" --set negative= \
      --set width=512 --set height=512 --set seed=1 --set steps=4 --set cfg=1 --set sampler=euler --set scheduler=simple 2>&1)" \
      && [ "$(C pngsize "$W/live/live.png")" = '{"width":512,"height":512}' ] && ok "live qwen-t2i 512×512" || bad "live qwen-t2i" "$r"
  else skip "live qwen-t2i(這台沒有 Qwen-Image)"; fi
  echo "---"; echo "pass=$PASS fail=$FAIL skip=$SKIP"; [ "$FAIL" -eq 0 ]; exit
fi

PORT=$((20000 + RANDOM % 20000))
node "$K/tests/fake-comfy.mjs" "$PORT" "$W/req.log" > "$W/fake.out" 2>&1 & PID=$!
for i in $(seq 1 50); do grep -q listening "$W/fake.out" 2>/dev/null && break; sleep 0.1; done
export COMFYUI_URL="http://127.0.0.1:$PORT"
export HOME="$W/home"; mkdir -p "$HOME"   # 不讀使用者的 ~/.config
export TMPDIR="$W/tmp"; mkdir -p "$TMPDIR"   # 下載暫存留在測試目錄
export GAK_CACHE_DIR="$W/cache"                 # 節點旗標快取也留在測試目錄

# 1. 位址解析
o="$(env -u COMFYUI_URL node "$K/scripts/comfy.mjs" check 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '找不到 ComfyUI 位址' && ok "沒有位址 → 結束碼 2 並附設定方式" || bad "沒有位址" "$o"
mkdir -p "$HOME/.config/game-art-kit"; printf 'export COMFYUI_URL="http://127.0.0.1:%s"  # 區網主機\n' "$PORT" > "$HOME/.config/game-art-kit/config"
o="$(env -u COMFYUI_URL node "$K/scripts/comfy.mjs" check 2>&1)" && ok "從 ~/.config/game-art-kit/config 讀位址(export、引號、註解)" || bad "讀設定檔" "$o"
o="$(C check --url http://127.0.0.1:1 2>&1)"; [ $? -eq 5 ] && ok "--url 覆寫優先、連不上 → 結束碼 5" || bad "--url 覆寫" "$o"
for bu in 192.168.1.20:8188 comfy:8188 ftp://x:1; do
  o="$(C check --url "$bu" 2>&1)"; rc=$?; [ $rc -eq 2 ] && echo "$o" | grep -q '格式錯誤' && ok "位址 $bu 格式錯誤 → 結束碼 2" || bad "位址格式 $bu" "rc=$rc $o"
  o="$(C scrub-check "$K" --url "$bu" 2>&1)"; [ $? -eq 2 ] || bad "scrub-check 位址格式 $bu" "$o"
done

# 2. check
c="$(C check)"
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const m=d.consistency_methods.map(x=>x.method);process.exit(m.includes("qwen-image-edit")&&!m.includes("flux-kontext")&&d.workflows_available["qwen-t2i"]&&d.workflows_available["qwen-edit-3ref"]===true&&d.workflows_available["flux-t2i"]===true?0:1)' \
  && ok "check:依節點與模型判斷一致性方法(有 Qwen-Edit 1–3 參考、沒有 Kontext;flux-t2i 可用)" || bad "check 方法判斷" "$c"
echo "$c" | grep -q '"family": "qwen-image-edit"' && ! echo "$c" | grep -q '"family": "sdxl"' && echo "$c" | grep -q '"name": "t5xxl_fp8_e4m3fn.safetensors",' && ok "check:依檔名推斷模型家族(t5xxl 不誤判成 SDXL)" || bad "check 家族" "$c"
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(Array.isArray(d.unsupported_consistency)&&d.unsupported_consistency.length===0?0:1)' \
  && ok "check:沒有 IP-Adapter 時 unsupported_consistency 為空陣列" || bad "check unsupported_consistency" "$c"
# 只有 IP-Adapter 的主機:consistency_methods 為空(kit 沒有 IP-Adapter 骨架),IP-Adapter 只列在 unsupported_consistency
P2=$((PORT - 10000))   # PORT 在 20000–39999,P2 在 10000–29999:和第一個不同,也避開 macOS 臨時埠(49152 起)
node "$K/tests/fake-comfy.mjs" "$P2" "$W/req2.log" ipadapter-only > "$W/fake2.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake2.out" 2>/dev/null && break; sleep 0.1; done
if ! grep -q listening "$W/fake2.out"; then bad "第二個假 ComfyUI 沒有啟動(埠 $P2)" "$(cat "$W/fake2.out")"; kill "$PID2" 2>/dev/null; PID2=""; else
c2="$(C check --url "http://127.0.0.1:$P2" 2>"$W/c2.err")"
kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c2" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available;const ok=d.consistency_methods.length===0&&d.unsupported_consistency.map(x=>x.method).join()==="ipadapter"&&w["flux-t2i"]===true&&w["qwen-edit-1ref"]===false&&w["flux-kontext"]===false;process.exit(ok?0:1)' \
  && ok "check:只有 IP-Adapter 的主機 → consistency_methods 為空、ipadapter 列在 unsupported_consistency" || bad "check IP-Adapter-only" "$c2 $(cat "$W/c2.err")"
fi

# 3. 骨架:每個都能填、送出、拿回正確尺寸
QS=(--set unet=u --set clip=c --set vae=v --set lora=none --set lora_strength=1 --set shift=3 --set prompt=p --set negative=n --set seed=1 --set steps=4 --set cfg=1 --set sampler=euler --set scheduler=simple)
FS=(--set unet=u --set clip_l=a --set t5=b --set vae=v --set guidance=3 --set prompt=p --set seed=1 --set steps=4 --set sampler=euler --set scheduler=simple)
r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name q1 "${QS[@]}" --set width=96 --set height=64)" && [ "$(C pngsize "$W/o/q1.png")" = '{"width":96,"height":64}' ] \
  && ok "qwen-t2i:輸出尺寸等於設定" || bad "qwen-t2i" "$r"
grep -q '"LoraLoaderModelOnly"' "$W/o/workflows/q1.json" && bad "lora=none 應拿掉 LoRA 節點" || ok "lora=none 拿掉 LoRA 節點並重接 model"
for n in 1 2 3; do
  refs=(); for i in $(seq 1 $n); do refs+=(--set "ref$i=r$i.png [temp]"); done
  r="$(C run "$K/workflows/qwen-edit-${n}ref.json" --out "$W/o" --name e$n "${QS[@]}" --set width=64 --set height=64 "${refs[@]}")" && ok "qwen-edit-${n}ref 送出成功" || bad "qwen-edit-${n}ref" "$r"
done
r="$(C run "$K/workflows/flux-t2i.json" --out "$W/o" --name f1 "${FS[@]}" --set width=64 --set height=64)" && ok "flux-t2i 送出成功" || bad "flux-t2i" "$r"
r="$(C run "$K/workflows/flux-t2i.json" --out "$W/o" --name fneg "${FS[@]}" --set width=64 --set height=64 --set negative=n 2>&1)"; rc=$?
[ $rc -eq 2 ] && echo "$r" | grep -q negative && [ ! -e "$W/o/fneg.png" ] && ok "Flux 骨架沒有 negative:多給 → 結束碼 2(agent 只在 _meta.params 有 negative 時才給)" || bad "flux-t2i 多給 negative" "rc=$rc $r"
r="$(C run "$K/workflows/flux-kontext.json" --out "$W/o" --name k1 "${FS[@]}" --set 'ref1=r.png [temp]')" && ok "flux-kontext 送出成功" || bad "flux-kontext" "$r"
r="$(C run "$K/workflows/zimage-t2i.json" --out "$W/o" --name z1 --set unet=u --set clip=c --set vae=v --set shift=3 --set prompt=p --set negative=n --set seed=1 --set steps=4 --set cfg=1 --set sampler=euler --set scheduler=simple --set width=64 --set height=64)" && ok "zimage-t2i 送出成功" || bad "zimage-t2i" "$r"
r="$(C run "$K/workflows/qwen-t2i-canny.json" --out "$W/o" --name c1 "${QS[@]}" --set width=64 --set height=64 --set controlnet=x --set 'control_image=s.png [temp]' --set control_strength=0.8 --set control_end=0.8)" && ok "qwen-t2i-canny 送出成功" || bad "qwen-t2i-canny" "$r"
grep -q '"path":"/history","query":{},"body":{"delete"' "$W/req.log" && ok "每張完成後刪除 history" || bad "每張完成後刪除 history" "$(tail -5 "$W/req.log")"
r="$( (exec node "$K/scripts/comfy.mjs" run "$K/workflows/qwen-t2i.json" --out "$W/sig" --name sg "${QS[@]/prompt=p/prompt=SLOW}" --set width=64 --set height=64 --timeout 60 2>&1) & p=$!; sleep 1.5; kill -TERM $p; wait $p; echo "rc=$?")"
echo "$r" | grep -q 'rc=143' && tail -3 "$W/req.log" | grep -q '"path":"/history","query":{},"body":{"delete"' && [ ! -e "$W/sig/sg.png" ] && ok "收到 SIGTERM → 取消並刪 history 後結束(143)" || bad "SIGTERM 收尾" "$r $(tail -3 "$W/req.log")"

# 4. 參數檢查與錯誤
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name x "${QS[@]}" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'width' && ok "缺參數 → 結束碼 2 並列出" || bad "缺參數" "$o"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name x "${QS[@]}" --set width=64 --set height=64 --set typo=1 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'typo' && ok "多餘參數 → 結束碼 2" || bad "多餘參數" "$o"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name failx "${QS[@]}" --set width=64 --set height=64 --set prompt=FAIL 2>&1)"; [ $? -eq 3 ] && [ ! -e "$W/o/workflows/failx.json" ] && ok "執行錯誤 → 結束碼 3,不留 workflow 檔" || bad "執行錯誤" "$o"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name x "${QS[@]}" --set width=64 --set height=64 --set prompt=SLOW --timeout 2 2>&1)"; rc=$?
tid="$(echo "$o" | sed -n 's/.*"prompt_id":"\([^"]*\)".*/\1/p')"
[ $rc -eq 4 ] && grep -q "\"path\":\"/interrupt\",\"query\":{},\"body\":{\"prompt_id\":\"$tid\"" "$W/req.log" && ok "逾時 → 指定 prompt_id 中斷自己的工作($tid)、結束碼 4" || bad "逾時" "$o rc=$rc tid=$tid"
r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name qd "${QS[@]/prompt=p/prompt=QUEUED}" --set width=64 --set height=64 --timeout 1 2>&1)" && [ -e "$W/o/qd.png" ] && ok "排隊時間不算 --timeout(排隊 2.5 秒、--timeout 1 仍成功)" || bad "排隊計時" "$r"
L0="$(wc -l < "$W/req.log" | tr -d ' ')"
r="$( (exec node "$K/scripts/comfy.mjs" run "$K/workflows/qwen-t2i.json" --out "$W/sig2" --name ss "${QS[@]/prompt=p/prompt=SLOW_SLOWSUBMIT}" --set width=64 --set height=64 --timeout 30 2>&1) & p=$!; sleep 0.5; kill -TERM $p; wait $p; echo "rc=$?")"
NEW="$(tail -n +"$((L0 + 1))" "$W/req.log")"
echo "$r" | grep -q 'rc=143' && echo "$NEW" | grep -q '"path":"/interrupt","query":{},"body":{"prompt_id":"fake-' && echo "$NEW" | tail -2 | grep -q '"path":"/history","query":{},"body":{"delete"' \
  && ok "送出途中收到 SIGTERM → 等到 prompt_id 再取消、刪 history(143)" || bad "送出途中中止" "$r $NEW"
r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name fh "${QS[@]/prompt=p/prompt=FLAKYHIST}" --set width=64 --set height=64 2>&1)" && [ -e "$W/o/fh.png" ] && ok "輪詢 /history 暫時斷線 → 重試後成功" || bad "輪詢斷線重試" "$r"
r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name qdn "${QS[@]/prompt=p/prompt=QUEUED_QUEUEDOWN}" --set width=64 --set height=64 --timeout 5 --queue-timeout 1 2>&1)" && [ -e "$W/o/qdn.png" ] && ok "/queue 一直回 500:不套排隊逾時、靠總時限兜底,工作完成" || bad "/queue 持續錯誤" "$r"
r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name qe "${QS[@]/prompt=p/prompt=QUEUED_QUEUEERR}" --set width=64 --set height=64 --timeout 1 2>&1)" && [ -e "$W/o/qe.png" ] && ok "/queue 暫時回 500 不當成已開始執行" || bad "/queue 錯誤誤判" "$r"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name qx "${QS[@]/prompt=p/prompt=QUEUED}" --set width=64 --set height=64 --queue-timeout 1 2>&1)"; [ $? -eq 4 ] && echo "$o" | grep -q '"reason":"queue"' && ok "排隊超過 --queue-timeout → 移出佇列、結束碼 4" || bad "--queue-timeout" "$o"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name x "${QS[@]}" --set width=64 --set height=64 --timeout 5m 2>&1)"; [ $? -eq 2 ] && ok "--timeout 不是數字 → 結束碼 2" || bad "--timeout 檢查" "$o"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name x "${QS[@]/seed=1/seed=18446744073709551615}" --set width=64 --set height=64 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q seed && ok "seed 超過安全整數 → 結束碼 2" || bad "大 seed" "$o"
r="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name s1 "${QS[@]/negative=n/negative=0}" --set width=64 --set height=64)" && grep -q '"text": "0"' "$W/o/workflows/s1.json" && grep -q '"seed": 1,' "$W/o/workflows/s1.json" \
  && ok "只有 numeric 參數轉數字(negative=0 保持字串、seed 是數字)" || bad "參數型別" "$r $(grep -n '"text"\|"seed"' "$W/o/workflows/s1.json")"
o="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name x "${QS[@]/prompt=p/prompt=DROPVIEW}" --set width=64 --set height=64 2>&1)"; rc=$?
id="$(grep '"path":"/prompt"' "$W/req.log" | wc -l | tr -d ' ')"
[ $rc -eq 5 ] && grep -q "\"delete\":\[\"fake-$id\"\]" "$W/req.log" && ok "下載途中斷線 → 結束碼 5,仍刪掉自己的 history" || bad "斷線清理" "$o rc=$rc id=$id"
sed 's/"PreviewImage"/"SaveImage"/' "$K/workflows/qwen-t2i.json" > "$W/save.json"
o="$(C run "$W/save.json" --out "$W/o" --name x "${QS[@]}" --set width=64 --set height=64 2>&1)"; [ $? -eq 2 ] && ok "拒絕 SaveImage(不在伺服器留檔)" || bad "SaveImage 沒被擋" "$o"
node -e 'const g=require(process.argv[1]);g["99"]={class_type:"NoSuchNode",inputs:{}};require("fs").writeFileSync(process.argv[2],JSON.stringify(g))' "$K/workflows/qwen-t2i.json" "$W/badnode.json"
o="$(C run "$W/badnode.json" --out "$W/o" --name x "${QS[@]}" --set width=64 --set height=64 2>&1)"; [ $? -eq 3 ] && echo "$o" | grep -q NoSuchNode && ok "未知節點 → 結束碼 3 並印出 node_errors" || bad "未知節點" "$o"

# 5. upload:放 temp、檔名含雜湊
printf 'fakepng' > "$W/ref.png"
o="$(C upload "$W/ref.png" --prefix 'my game/hero')" && echo "$o" | grep -q '"loadImage":"my-game-hero-[0-9a-f]\{8\}.png \[temp\]"' && grep -q '"type":"temp"' "$W/req.log" \
  && ok "upload:上傳到 temp、檔名 <prefix>-<雜湊>" || bad "upload" "$o $(grep upload "$W/req.log")"

# 6. 產出不含位址
grep -rq "127.0.0.1:$PORT" "$W/o" && bad "workflow 產出含位址" || ok "存下的 workflow 不含 ComfyUI 位址"
o="$(C scrub-check "$W/o")" && ok "scrub-check:乾淨目錄通過" || bad "scrub-check 乾淨" "$o"
echo '{"note":"from http://192.168.1.20:8188"}' > "$W/o/leak.json"
o="$(C scrub-check "$W/o")"; [ $? -eq 1 ] && echo "$o" | grep -q 'leak.json:1' && ok "scrub-check:找到私有 IP → 結束碼 1" || bad "scrub-check 沒抓到" "$o"
rm "$W/o/leak.json"; mkdir -p "$W/s"; echo 'uses comfy.mjs run' > "$W/s/a.md"
o="$(env -u COMFYUI_URL HOME="$W/nohome" node "$K/scripts/comfy.mjs" scrub-check "$W/s")" && ok "scrub-check:沒有設定位址也照常檢查(不會結束碼 2)" || bad "scrub-check 沒位址" "$o"
o="$(C scrub-check "$W/s" --url http://comfy)" && ok "scrub-check:主機名稱 comfy 不誤中 comfy.mjs" || bad "scrub-check 主機名稱誤判" "$o"
echo 'rendered on gpu-box.tailnet.ts.net' > "$W/s/c.md"; o="$(C scrub-check "$W/s" --url http://gpu-box.tailnet.ts.net:8000)"; [ $? -eq 1 ] && echo "$o" | grep -q 'c.md' && ok "scrub-check:含點的主機名稱沒有埠號也抓得到" || bad "scrub-check 主機名稱無埠" "$o"
rm "$W/s/c.md"; echo 'peer 100.101.102.103 ok' > "$W/s/d.md"; o="$(C scrub-check "$W/s" --url http://comfy)"; [ $? -eq 1 ] && echo "$o" | grep -q 'd.md' && ok "scrub-check:Tailscale 100.64/10 位址" || bad "scrub-check 100.x" "$o"
rm "$W/s/d.md"
echo 'see http://comfy/view' > "$W/s/b.md"; o="$(C scrub-check "$W/s" --url http://comfy)"; [ $? -eq 1 ] && ok "scrub-check:--url 覆寫的主機也會檢查" || bad "scrub-check --url" "$o"

# 8. 遊戲素材模式:去背、音訊、雲端節點、sprite.mjs、audio.mjs、介面 schema
c="$(C check)"
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const bg=d.background_removal;const w=d.workflows_available;
const ok=bg.length===1&&bg[0].node==="RMBG"&&bg[0].models.join()==="RMBG-2.0"&&d.audio_models.sfx.length===1&&d.audio_models.bgm.length===1&&w["qwen-t2i-sprite"]&&w["qwen-edit-1ref-sprite"]&&w["stable-audio-sfx"]&&w["ace-step-bgm"]&&d.defaults.sfx_clip==="t5gemma_b_b_ul2.safetensors"&&d.defaults.bgm_ckpt==="ace_step_1.5_turbo_aio.safetensors";process.exit(ok?0:1)' \
  && ok "check:本機去背只列檔案齊全的選項(BEN / BEN2 缺檔不列)、音訊模型(ACE-Step 只配 1.5)與 sprite / 音訊骨架可用" || bad "check 去背 / 音訊" "$c"
P3=$((PORT - 9000))
FAKE_NO_RMBG=1 FAKE_NO_AUDIO=1 FAKE_NO_VIDEO=1 node "$K/tests/fake-comfy.mjs" "$P3" "$W/req3.log" > "$W/fake3.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake3.out" 2>/dev/null && break; sleep 0.1; done
grep -q listening "$W/fake3.out" || bad "第 3 個假 ComfyUI 沒有啟動" "$(cat "$W/fake3.out")"
c3="$(C check --url "http://127.0.0.1:$P3" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c3" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available;process.exit(d.background_removal.length===0&&d.audio_models.sfx.length===0&&d.audio_models.bgm.length===0&&w["qwen-t2i-sprite"]===false&&w["stable-audio-sfx"]===false&&w["ace-step-bgm"]===false&&w["ltx23-i2v"]===false&&w["wan22-i2v"]===false&&d.video_models.length===0&&w["qwen-t2i"]===true?0:1)' \
  && ok "check:沒有去背模型檔 / 音訊 / 影片模型 → background_removal、audio_models、video_models 為空、對應骨架不可用" || bad "check 缺去背 / 音訊" "$c3"
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available,f=d.defaults;
const ok=w["ltx23-i2v"]===true&&w["wan22-i2v"]===true&&d.video_models[0]===f.ltx_ckpt&&f.ltx_ckpt==="ltx-2.3-22b-dev-fp8.safetensors"&&f.ltx_te==="gemma_3_12B_it_fp4_mixed.safetensors"&&/distill/.test(f.ltx_distill_lora)&&f.wan_ti2v_unet==="wan2.2_ti2v_5B_fp16.safetensors"&&f.wan_clip==="umt5_xxl_fp8_e4m3fn_scaled.safetensors"&&f.wan_vae==="wan2.2_vae.safetensors";process.exit(ok?0:1)' \
  && ok "check:影片模型 LTX-2.3(有蒸餾 LoRA 時用 dev 版)/ Wan 2.2 偵測、video_models 以 LTX 優先" || bad "check 影片模型" "$c"
P5=$((PORT - 7000))
FAKE_LTX_NOLORA=1 node "$K/tests/fake-comfy.mjs" "$P5" "$W/req5.log" > "$W/fake5.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake5.out" 2>/dev/null && break; sleep 0.1; done
grep -q listening "$W/fake5.out" || bad "第 5 個假 ComfyUI 沒有啟動" "$(cat "$W/fake5.out")"
c5="$(C check --url "http://127.0.0.1:$P5" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c5" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const f=d.defaults;process.exit(f.ltx_ckpt==="ltx-2.3-22b-distilled-fp8.safetensors"&&f.ltx_distill_lora==="none"&&d.workflows_available["ltx23-i2v"]===true?0:1)' \
  && ok "check:沒有蒸餾 LoRA → 改用已蒸餾 checkpoint、lora=none,ltx23-i2v 仍可用" || bad "check 已蒸餾 LTX" "$c5"
r="$(C run "$K/workflows/ltx23-i2v.json" --out "$W/v5" --name n --set ckpt=a --set te=b --set lora=none --set lora_strength=1 --set prompt=p --set width=704 --set height=1280 --set length=49 --set seed=1 --set 'ref=x.png [temp]')" \
  && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(Object.values(g).some(v=>v&&v.class_type==="LoraLoaderModelOnly")?1:0)' "$W/v5/workflows/n.json" \
  && ok "ltx23-i2v:lora=none 時拿掉 LoRA 節點仍可送出" || bad "ltx23-i2v lora=none" "$r"
r="$(C run "$K/workflows/ltx23-i2v.json" --out "$W/v" --name clip-1 --set ckpt=a --set te=b --set lora=c --set lora_strength=1 --set prompt=steam --set width=704 --set height=1280 --set length=121 --set seed=1 --set 'ref=x.png [temp]')" \
  && [ -s "$W/v/clip-1-1.png" ] && [ -s "$W/v/clip-1-3.png" ] && ok "ltx23-i2v:送出並逐格下載成 <name>-1..N.png" || bad "ltx23-i2v 逐格" "$r"
r="$(C run "$K/workflows/wan22-i2v.json" --out "$W/v" --name w --set unet=a --set clip=b --set vae=c --set prompt=p --set negative=n --set width=704 --set height=1280 --set length=49 --set seed=1 --set steps=20 --set cfg=5 --set shift=8 --set 'ref=x.png [temp]')" \
  && [ -s "$W/v/w-3.png" ] && ok "wan22-i2v:送出並逐格下載" || bad "wan22-i2v" "$r"
e="$(C run "$K/workflows/wan22-i2v.json" --out "$W/v" --name w2 --download-timeout 0 --set unet=a --set clip=b --set vae=c --set prompt=p --set negative=n --set width=704 --set height=1280 --set length=49 --set seed=1 --set steps=20 --set cfg=5 --set shift=8 --set 'ref=x.png [temp]' 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'download-timeout 要是正數' && ok "run:--download-timeout 不是正數 → 結束碼 2" || bad "--download-timeout 驗證"
e="$(C run "$K/workflows/wan22-i2v.json" --out "$W/v" --name w4 --set unet=a --set clip=b --set vae=c --set prompt=p --set negative=n --set width=704 --set height=1280 --set length=121 --set seed=1 --set steps=20 --set cfg=5 --set shift=8 --set 'ref=x.png [temp]' 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '上限 97' && ok "wan22-i2v:length 121 超過骨架上限 97 → 結束碼 2" || bad "wan length 上限" "$e"
e="$(C run "$K/workflows/wan22-i2v.json" --out "$W/v" --name w3 --timeout 400 --queue-timeout 60 --download-timeout 60 --set unet=a --set clip=b --set vae=c --set prompt=p --set negative=n --set width=704 --set height=1280 --set length=49 --set seed=1 --set steps=20 --set cfg=5 --set shift=8 --set 'ref=x.png [temp]' 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '超過 480' && ok "run:三個時限合計 > 480 秒 → 結束碼 2" || bad "時限合計上限" "$e"
# Wan 2.2 I2V A14B(雙階段)與 Wan-Alpha(文生透明影片)
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available,f=d.defaults;const fam=n=>Object.values(d.models).flat().find(x=>x.name===n)?.family;
const ok=w["wan22-i2v-14b"]===true&&w["wan-alpha-t2v"]===true&&f.wan14b_high_unet==="wan2.2_i2v_high_noise_14B_fp16.safetensors"&&f.wan14b_low_unet==="wan2.2_i2v_low_noise_14B_fp16.safetensors"&&f.wan14b_vae==="wan_2.1_vae.safetensors"
&&f.wan14b_lightx2v_high==="wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors"&&f.wan14b_lightx2v_low==="wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors"
&&f.wan_alpha_unet==="wan2.1_t2v_14B_fp16.safetensors"&&f.wan_alpha_lora==="wan_alpha_2.1_rgba_lora.safetensors"&&f.wan_alpha_vae_rgb==="wan_alpha_2.1_vae_rgb_channel.safetensors"&&f.wan_alpha_vae_alpha==="wan_alpha_2.1_vae_alpha_channel.safetensors"
&&/lightx2v_T2V_14B/.test(f.wan_alpha_lightx2v)&&d.video_models.includes(f.wan14b_high_unet)&&d.video_models.includes(f.wan_alpha_unet)&&d.video_models[0]===f.ltx_ckpt
&&fam("wan2.2_i2v_high_noise_14B_fp16.safetensors")==="wan2.2-i2v-14b"&&fam("wan_alpha_2.1_vae_alpha_channel.safetensors")==="wan-alpha"&&fam("wan2.1_t2v_14B_fp16.safetensors")==="wan2.1"&&fam("wan2.2_ti2v_5B_fp16.safetensors")==="wan2.2-ti2v";process.exit(ok?0:1)' \
  && ok "check:wan22-i2v-14b(high / low、Wan 2.1 VAE、lightx2v 兩段 LoRA)與 wan-alpha-t2v(T2V 14B、RGBA LoRA、RGB / alpha VAE)偵測與家族" || bad "check wan14b / wan-alpha" "$c"
echo "$c3" | node -e 'const w=JSON.parse(require("fs").readFileSync(0,"utf8")).workflows_available;process.exit(w["wan22-i2v-14b"]===false&&w["wan-alpha-t2v"]===false?0:1)' \
  && ok "check:沒有影片模型 → wan22-i2v-14b、wan-alpha-t2v 不可用" || bad "check 無影片 wan14b" "$c3"
P8=$((PORT - 6600))
FAKE_WAN14B_NOLORA=1 FAKE_NO_IMAGETOMASK=1 FAKE_NO_FLF=1 node "$K/tests/fake-comfy.mjs" "$P8" "$W/req8.log" > "$W/fake8.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake8.out" 2>/dev/null && break; sleep 0.1; done
if ! grep -q listening "$W/fake8.out"; then bad "第 8 個假 ComfyUI 沒有啟動(埠 $P8)" "$(cat "$W/fake8.out")"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""; else
c8="$(C check --url "http://127.0.0.1:$P8" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c8" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available,f=d.defaults;process.exit(f.wan14b_lightx2v_high==="none"&&f.wan14b_lightx2v_low==="none"&&w["wan22-i2v-14b"]===false&&w["wan-alpha-t2v"]===false&&!d.video_models.includes(f.wan_alpha_unet)?0:1)' \
  && ok "check:lightx2v 只有一段 → 兩段都 none、wan22-i2v-14b 不可用;缺 ImageToMask → wan-alpha-t2v 不可用" || bad "check wan14b 缺 LoRA / 缺節點" "$c8"
fi
P9=$((PORT - 6500))
FAKE_WAN22_LIGHTNING=1 FAKE_NO_T2V_LORA=1 node "$K/tests/fake-comfy.mjs" "$P9" "$W/req9.log" > "$W/fake9.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake9.out" 2>/dev/null && break; sleep 0.1; done
if ! grep -q listening "$W/fake9.out"; then bad "第 9 個假 ComfyUI 沒有啟動(埠 $P9)" "$(cat "$W/fake9.out")"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""; else
c9="$(C check --url "http://127.0.0.1:$P9" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c9" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available,f=d.defaults;process.exit(/Lightning.*HIGH/.test(f.wan14b_lightx2v_high)&&/Lightning.*LOW/.test(f.wan14b_lightx2v_low)&&w["wan22-i2v-14b"]===true&&f.wan_alpha_lightx2v==="none"&&w["wan-alpha-t2v"]===false?0:1)' \
  && ok "check:Lightning 命名的 Wan 2.2 LoRA 也認得;沒有 lightx2v T2V LoRA → wan-alpha-t2v 不可用" || bad "check Lightning / 無 T2V LoRA" "$c9"
fi
WB=(--set unet_high=h --set unet_low=l --set clip=c --set vae=v --set lora_strength=1 --set prompt=p --set negative=n --set width=480 --set height=480 --set length=33 --set seed=1 --set 'ref=x.png [temp]')
r="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name s "${WB[@]}" --set lora_high=lh --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=2)" \
  && [ -s "$W/v14/s-3.png" ] && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const ks=Object.values(g).filter(v=>v&&v.class_type==="KSamplerAdvanced");
const [a,b]=ks;process.exit(ks.length===2&&a.inputs.end_at_step===2&&a.inputs.add_noise==="enable"&&a.inputs.return_with_leftover_noise==="enable"&&b.inputs.start_at_step===2&&b.inputs.add_noise==="disable"&&b.inputs.latent_image[0]===Object.keys(g).find(k=>g[k]===a)&&Object.values(g).filter(v=>v&&v.class_type==="LoraLoaderModelOnly").length===2?0:1)' "$W/v14/workflows/s.json" \
  && ok "wan22-i2v-14b:兩段 KSamplerAdvanced 依 split 切換(high 留噪聲 → low 接續)、逐格下載" || bad "wan22-i2v-14b 送出" "$r"
r="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name n "${WB[@]}" --set lora_high=none --set lora_low=none --set steps=20 --set cfg=3.5 --set shift=8 --set split=10)" \
  && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const ms=Object.values(g).filter(v=>v&&v.class_type==="ModelSamplingSD3");process.exit(!Object.values(g).some(v=>v&&v.class_type==="LoraLoaderModelOnly")&&ms.every(m=>g[m.inputs.model[0]].class_type==="UNETLoader")?0:1)' "$W/v14/workflows/n.json" \
  && ok "wan22-i2v-14b:lora_high / lora_low = none 拿掉兩個 LoRA,ModelSamplingSD3 直接接 UNETLoader" || bad "wan22-i2v-14b lora none" "$r"
e="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name m "${WB[@]}" --set lora_high=none --set lora_low=none --set steps=4 --set cfg=1 --set shift=5 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '沒填的參數:split' && ok "wan22-i2v-14b:缺 split → 結束碼 2" || bad "wan14b 缺 split" "$e"
e="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name m "${WB[@]/length=33/length=97}" --set lora_high=none --set lora_low=none --set steps=4 --set cfg=1 --set shift=5 --set split=2 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '上限 81' && ok "wan22-i2v-14b:length 97 超過上限 81 → 結束碼 2" || bad "wan14b length 上限" "$e"
WA=(--set unet=u --set clip=c --set lora=lx --set lora_strength=1 --set vae_rgb=vr --set vae_alpha=va --set prompt=p --set negative=n --set width=480 --set height=480 --set length=33 --set seed=1 --set steps=4 --set cfg=1 --set shift=5)
r="$(C run "$K/workflows/wan-alpha-t2v.json" --out "$W/va" --name a "${WA[@]}" --set alpha_lora=al)" \
  && echo "$r" | node -e 'const r=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(r.files.length===3&&r.files.every(f=>f.channels===4&&f.width===480)?0:1)' \
  && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const j=Object.values(g).find(v=>v&&v.class_type==="JoinImageWithAlpha");const inv=g[j.inputs.alpha[0]];const m=g[inv.inputs.mask[0]];const dec=g[m.inputs.image[0]];
process.exit(inv.class_type==="InvertMask"&&m.class_type==="ImageToMask"&&g[dec.inputs.vae[0]].inputs.vae_name==="va"&&g[g[j.inputs.image[0]].inputs.vae[0]].inputs.vae_name==="vr"?0:1)' "$W/va/workflows/a.json" \
  && ok "wan-alpha-t2v:RGB VAE 解碼 + alpha VAE 解碼 → ImageToMask → InvertMask → JoinImageWithAlpha,逐格下載 RGBA(channels 4)" || bad "wan-alpha-t2v 送出" "$r"
e="$(C run "$K/workflows/wan-alpha-t2v.json" --out "$W/va" --name b "${WA[@]}" 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '沒填的參數:alpha_lora' && ok "wan-alpha-t2v:缺 alpha_lora → 結束碼 2" || bad "wan-alpha 缺參" "$e"
e="$(C run "$K/workflows/wan-alpha-t2v.json" --out "$W/va" --name b "${WA[@]}" --set alpha_lora=al --set ref=x 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '不在這個 workflow 裡:ref' && ok "wan-alpha-t2v:文生影片不收 ref → 結束碼 2" || bad "wan-alpha 多參" "$e"
e="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name c1 "${WB[@]}" --set lora_high=lh --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=10 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'split = 10 必須大於' && ok "wan22-i2v-14b:split ≥ steps → 結束碼 2" || bad "wan14b split 範圍" "$e"
e="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name c2 "${WB[@]}" --set lora_high=none --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=2 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '要嘛都填 none' && ok "wan22-i2v-14b:只有一段 LoRA 是 none → 結束碼 2" || bad "wan14b LoRA 成組" "$e"
e="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name c3 "${WB[@]/length=33/length=81}" --set lora_high=none --set lora_low=none --set steps=20 --set cfg=3.5 --set shift=8 --set split=10 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'length 上限 33' && ok "wan22-i2v-14b:不用 LoRA 時 length > 33 → 結束碼 2" || bad "wan14b 無 LoRA 格數上限" "$e"
e="$(C run "$K/workflows/wan-alpha-t2v.json" --out "$W/va" --name c4 "${WA[@]}" --set alpha_lora=none 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'alpha_lora 不可為 none' && ok "wan-alpha-t2v:alpha_lora=none → 結束碼 2" || bad "wan-alpha alpha_lora none" "$e"
e="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$W/v14" --name c5 "${WB[@]/length=33/length=81}" --set lora_high=None --set lora_low=NONE --set steps=20 --set cfg=3.5 --set shift=8 --set split=10 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'length 上限 33' && ok "wan22-i2v-14b:None / NONE 也當 none(不分大小寫)" || bad "wan14b none 大小寫" "$e"
# 頭尾格(循環接得上):wan22-flf2v-14b / ltx23-flf2v
echo "$c" | node -e 'const w=JSON.parse(require("fs").readFileSync(0,"utf8")).workflows_available;process.exit(w["wan22-flf2v-14b"]===true&&w["ltx23-flf2v"]===true?0:1)' \
  && ok "check:有 WanFirstLastFrameToVideo / LTXVAddGuide / LTXVCropGuides → 兩個頭尾格骨架可用" || bad "check 頭尾格可用" "$c"
echo "$c3" | node -e 'const w=JSON.parse(require("fs").readFileSync(0,"utf8")).workflows_available;process.exit(w["wan22-flf2v-14b"]===false&&w["ltx23-flf2v"]===false?0:1)' \
  && ok "check:沒有影片模型 → 頭尾格骨架不可用" || bad "check 無影片 頭尾格" "$c3"
P10=$((PORT - 6700))
FAKE_NO_FLF=1 node "$K/tests/fake-comfy.mjs" "$P10" "$W/req10.log" > "$W/fake10.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake10.out" 2>/dev/null && break; sleep 0.1; done
if ! grep -q listening "$W/fake10.out"; then bad "第 10 個假 ComfyUI 沒有啟動(埠 $P10)" "$(cat "$W/fake10.out")"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""; else
c10="$(C check --url "http://127.0.0.1:$P10" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c10" | node -e 'const w=JSON.parse(require("fs").readFileSync(0,"utf8")).workflows_available;process.exit(w["wan22-i2v-14b"]===true&&w["wan22-flf2v-14b"]===false&&w["ltx23-i2v"]===true&&w["ltx23-flf2v"]===false?0:1)' \
  && ok "check:有 LoRA 但缺頭尾格節點 → wan22-i2v-14b / ltx23-i2v 可用、兩個頭尾格骨架不可用" || bad "check 缺頭尾格節點" "$c10"
fi
r="$(C run "$K/workflows/wan22-flf2v-14b.json" --out "$W/flf" --name w "${WB[@]}" --set 'ref_end=y.png [temp]' --set lora_high=lh --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=2)" \
  && [ -s "$W/flf/w-3.png" ] && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const f=Object.values(g).find(v=>v&&v.class_type==="WanFirstLastFrameToVideo");const img=l=>g[g[l[0]].inputs.image[0]].inputs.image;
const ks=Object.values(g).filter(v=>v&&v.class_type==="KSamplerAdvanced");process.exit(f&&img(f.inputs.start_image)==="x.png [temp]"&&img(f.inputs.end_image)==="y.png [temp]"&&f.inputs.length===33&&ks.length===2&&ks.every(k=>g[k.inputs.positive[0]]===f)&&!Object.values(g).some(v=>v&&v.class_type==="WanImageToVideo")?0:1)' "$W/flf/workflows/w.json" \
  && ok "wan22-flf2v-14b:第一格 ref、最後一格 ref_end 接到 WanFirstLastFrameToVideo,兩段取樣、逐格下載" || bad "wan22-flf2v-14b 送出" "$r"
e="$(C run "$K/workflows/wan22-flf2v-14b.json" --out "$W/flf" --name w2 "${WB[@]}" --set lora_high=lh --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=2 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '沒填的參數:ref_end' && ok "wan22-flf2v-14b:缺 ref_end → 結束碼 2" || bad "flf 缺 ref_end" "$e"
e="$(C run "$K/workflows/wan22-flf2v-14b.json" --out "$W/flf" --name w3 "${WB[@]/length=33/length=97}" --set 'ref_end=y.png [temp]' --set lora_high=lh --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=2 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '上限 81' && ok "wan22-flf2v-14b:沿用 length 上限 81" || bad "flf length 上限" "$e"
LB=(--set ckpt=a --set te=b --set lora_strength=1 --set prompt=p --set width=704 --set height=1280 --set length=49 --set seed=1 --set 'ref=x.png [temp]' --set 'ref_end=y.png [temp]' --set end_strength=1)
r="$(C run "$K/workflows/ltx23-flf2v.json" --out "$W/flf" --name l "${LB[@]}" --set lora=c)" \
  && [ -s "$W/flf/l-3.png" ] && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const id=t=>Object.keys(g).find(k=>g[k]&&g[k].class_type===t);const n=t=>g[id(t)];
const a=n("LTXVAddGuide"),c=n("LTXVCropGuides"),gd=n("CFGGuider"),cat=n("LTXVConcatAVLatent"),dec=n("VAEDecodeTiled"),inp=n("LTXVImgToVideoInplace");
const end=g[g[g[a.inputs.image[0]].inputs.image[0]].inputs.image[0]].inputs.image, start=g[g[g[inp.inputs.image[0]].inputs.image[0]].inputs.image[0]].inputs.image;
process.exit(a.inputs.frame_idx===-1&&a.inputs.strength===1&&a.inputs.latent[0]===id("LTXVImgToVideoInplace")&&cat.inputs.video_latent[0]===id("LTXVAddGuide")&&gd.inputs.positive[0]===id("LTXVAddGuide")&&gd.inputs.negative[0]===id("LTXVAddGuide")
&&c.inputs.latent[0]===id("LTXVSeparateAVLatent")&&dec.inputs.samples[0]===id("LTXVCropGuides")&&dec.inputs.samples[1]===2&&start==="x.png [temp]"&&end==="y.png [temp]"?0:1)' "$W/flf/workflows/l.json" \
  && ok "ltx23-flf2v:第一格 Inplace、最後一格 LTXVAddGuide(frame_idx -1)→ 取樣 → LTXVCropGuides 後才解碼" || bad "ltx23-flf2v 送出" "$r"
e="$(C run "$K/workflows/ltx23-flf2v.json" --out "$W/flf" --name l3 "${LB[@]/end_strength=1/end_strength=8}" --set lora=c 2>&1)"; [ $? -eq 2 ] && ok "ltx23-flf2v:end_strength 8 超出範圍 → 結束碼 2" || bad "ltx flf end_strength 範圍" "$e"
r="$(C run "$K/workflows/ltx23-flf2v.json" --out "$W/flf" --name l2 "${LB[@]}" --set lora=none)" \
  && ! grep -q LoraLoaderModelOnly "$W/flf/workflows/l2.json" && ok "ltx23-flf2v:lora=none 拿掉 LoRA 節點仍可送出" || bad "ltx23-flf2v lora none" "$r"
# VACE(遮罩重畫 + 動作草稿影片):wan22-vace-14b
echo "$c" | node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(j.workflows_available["wan22-vace-14b"]===true&&j.defaults.wan14b_vace_high==="wan2.2_fun_vace_high_noise_14B_bf16.safetensors"&&j.defaults.wan14b_vace_low==="wan2.2_fun_vace_low_noise_14B_bf16.safetensors"&&!/vace/i.test(j.defaults.wan14b_high_unet)?0:1)' \
  && ok "check:有 VACE high / low 模型與節點 → wan22-vace-14b 可用,defaults 填完整 VACE 模型(不選 Kijai 模組檔;i2v 模型不會選到 VACE)" || bad "check VACE 可用" "$c"
echo "$c3" | node -e 'const w=JSON.parse(require("fs").readFileSync(0,"utf8")).workflows_available;process.exit(w["wan22-vace-14b"]===false?0:1)' \
  && ok "check:沒有影片模型 → wan22-vace-14b 不可用" || bad "check 無影片 VACE" "$c3"
P11=$((PORT - 6800))
FAKE_NO_VACE_NODES=1 FAKE_SAM3D=1 node "$K/tests/fake-comfy.mjs" "$P11" "$W/req11.log" > "$W/fake11.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake11.out" 2>/dev/null && break; sleep 0.1; done
if ! grep -q listening "$W/fake11.out"; then bad "第 11 個假 ComfyUI 沒有啟動(埠 $P11)" "$(cat "$W/fake11.out")"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""; else
c11="$(C check --url "http://127.0.0.1:$P11" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c11" | node -e 'const w=JSON.parse(require("fs").readFileSync(0,"utf8")).workflows_available;process.exit(w["wan22-vace-14b"]===false&&w["wan22-i2v-14b"]===true?0:1)' \
  && ok "check:有 VACE 模型但缺 WanVaceToVideo / LoadVideo 節點 → wan22-vace-14b 不可用" || bad "check 缺 VACE 節點" "$c11"
echo "$c11" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.defaults.sam3_ckpt===null&&d.workflows_available["sam3-segment"]===false?0:1)' \
  && ok "check:只有 SAM 3D 的 checkpoint(sam-3d-objects、sam3d_body)→ 不當成 SAM 3,sam3-segment 不可用" || bad "check SAM 3D 誤判" "$c11"
fi
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.defaults.sam3_ckpt==="sam3.1_multiplex_fp16.safetensors"&&d.workflows_available["sam3-segment"]===true?0:1)' \
  && ok "check:SAM 3 checkpoint(排在 SAM 3D 後面也選對)+ SAM3_Detect → sam3-segment 可用" || bad "check sam3" "$c"
r="$(C run "$K/workflows/sam3-segment.json" --out "$W/sam" --name s --set sam3_ckpt=k --set 'image=x.png [temp]' --set 'text=WILD text' --set threshold=0.4)" \
  && [ -s "$W/sam/s.png" ] && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const id=t=>Object.keys(g).find(k=>g[k]&&g[k].class_type===t);const d=g[id("SAM3_Detect")],t=g[id("CLIPTextEncode")];
process.exit(d.inputs.threshold===0.4&&d.inputs.conditioning[0]===id("CLIPTextEncode")&&t.inputs.clip[0]===id("CheckpointLoaderSimple")&&t.inputs.clip[1]===1&&t.inputs.text==="WILD text"&&d.inputs.model[0]===id("CheckpointLoaderSimple")&&g[id("MaskToImage")].inputs.mask[0]===id("SAM3_Detect")?0:1)' "$W/sam/workflows/s.json" \
  && ok "sam3-segment:checkpoint 的 MODEL / CLIP 接 SAM3_Detect 與文字條件,threshold 轉數字,遮罩轉圖輸出" || bad "sam3-segment 送出" "$r"
e="$(C run "$K/workflows/sam3-segment.json" --out "$W/sam" --name s2 --set sam3_ckpt=k --set 'image=x.png [temp]' --set 'text=WILD text' 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'threshold' && ok "sam3-segment:threshold 必填,沒給 → 結束碼 2" || bad "sam3 缺 threshold" "$e"
VB=(--set unet_high=vh --set unet_low=vl --set clip=c --set vae=v --set shift=8 --set prompt=p --set negative=n --set 'control=c.mp4 [temp]' --set 'mask=m.mp4 [temp]' --set 'ref=r.png [temp]' --set width=480 --set height=480 --set length=33 --set strength=1 --set seed=1 --set steps=16 --set cfg=3.5 --set split=8)
r="$(C run "$K/workflows/wan22-vace-14b.json" --out "$W/vace" --name v "${VB[@]}")" \
  && [ -s "$W/vace/v-3.png" ] && node -e 'const g=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const f=Object.values(g).find(v=>v&&v.class_type==="WanVaceToVideo");const vid=l=>g[g[l[0]].inputs.video[0]].inputs.file;
const m=g[f.inputs.control_masks[0]];const ks=Object.values(g).filter(v=>v&&v.class_type==="KSamplerAdvanced");const tr=Object.values(g).find(v=>v&&v.class_type==="TrimVideoLatent");const dec=Object.values(g).find(v=>v&&v.class_type==="VAEDecode");
process.exit(f&&vid(f.inputs.control_video)==="c.mp4 [temp]"&&m.class_type==="ImageToMask"&&m.inputs.channel==="red"&&vid(m.inputs.image)==="m.mp4 [temp]"&&f.inputs.length===33&&ks.length===2&&ks.every(k=>g[k.inputs.positive[0]]===f)&&tr&&g[tr.inputs.trim_amount[0]]===f&&tr.inputs.trim_amount[1]===3&&g[dec.inputs.samples[0]]===tr&&g[f.inputs.reference_image[0]].inputs.image==="r.png [temp]"?0:1)' "$W/vace/workflows/v.json" \
  && ok "wan22-vace-14b:草稿影片 + 遮罩影片(紅色通道)+ 參考圖接 WanVaceToVideo,兩段取樣 → TrimVideoLatent → 解碼、逐格下載" || bad "wan22-vace-14b 送出" "$r"
e="$(C run "$K/workflows/wan22-vace-14b.json" --out "$W/vace" --name v2 "${VB[@]/length=33/length=81}" 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q '上限 49' && ok "wan22-vace-14b:length 上限 49" || bad "vace length 上限" "$e"
VB_EMPTY=(); for a in "${VB[@]}"; do [ "$a" = 'mask=m.mp4 [temp]' ] && a='mask='; VB_EMPTY+=("$a"); done
e="$(C run "$K/workflows/wan22-vace-14b.json" --out "$W/vace" --name v3 "${VB_EMPTY[@]}" 2>&1)"; [ $? -eq 2 ] && echo "$e" | grep -q 'mask 不可是空值' && ok "wan22-vace-14b:mask 空值 → 結束碼 2(本機擋下,不送出)" || bad "vace 空 mask" "$e"
e="$(C run "$K/workflows/qwen-t2i.json" --out "$W/o" --name lim "${QS[@]}" --set width=64 --set height=64 --timeout 240 --queue-timeout 180 2>&1)"; [ $? -eq 0 ] && ok "run:預設時限(240 + 180 + 60 = 480)仍可執行" || bad "預設時限被擋" "$e"
P4=$((PORT - 8000))
FAKE_WIN_PATHS=1 node "$K/tests/fake-comfy.mjs" "$P4" "$W/req4.log" > "$W/fake4.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake4.out" 2>/dev/null && break; sleep 0.1; done
grep -q listening "$W/fake4.out" || bad "第 4 個假 ComfyUI 沒有啟動" "$(cat "$W/fake4.out")"
c4="$(C check --url "http://127.0.0.1:$P4" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""
echo "$c4" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.background_removal[0]?.models.join()==="RMBG-2.0"?0:1)' \
  && ok "check:Windows 主機的反斜線路徑也認得 RMBG 模型檔" || bad "check Windows 路徑" "$c4"
r="$(C run "$K/workflows/qwen-t2i-sprite.json" --out "$W/a" --name sp1 "${QS[@]}" --set width=96 --set height=128 --set bg_model=RMBG-2.0)" && echo "$r" | grep -q '"channels":4' \
  && ok "qwen-t2i-sprite:同一 workflow 去背,下載的 PNG 有 alpha" || bad "qwen-t2i-sprite" "$r"
r="$(C run "$K/workflows/qwen-edit-1ref-sprite.json" --out "$W/a" --name sp2 "${QS[@]}" --set width=64 --set height=64 --set 'ref1=r.png [temp]' --set bg_model=RMBG-2.0)" && echo "$r" | grep -q '"channels":4' \
  && ok "qwen-edit-1ref-sprite:角色一致 + 去背" || bad "qwen-edit-1ref-sprite" "$r"
o="$(C run "$K/workflows/qwen-t2i-sprite.json" --out "$W/a" --name spx "${QS[@]}" --set width=64 --set height=64 --set bg_model=BEN2 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'BEN2' && ok "run:RMBG 模型不在 check 確認檔案齊全的清單 → 拒絕(避免主機自動下載)" || bad "run RMBG 模型檢查" "$o"
node -e 'const fs=require("fs");const d=process.argv[1];for(const f of fs.readdirSync(d)){const p=d+"/"+f;const c=JSON.parse(fs.readFileSync(p));c.rmbgT=Date.now()-2*3600e3;fs.writeFileSync(p,JSON.stringify(c))}' "$GAK_CACHE_DIR"
r="$(C run "$K/workflows/qwen-t2i-sprite.json" --out "$W/a" --name spold "${QS[@]}" --set width=64 --set height=64 --set bg_model=RMBG-2.0 2>&1)" && echo "$r" | grep -q '"status":"ok"' && ok "run:RMBG 清單超過 1 小時(長批次)時自己重查 /models/rmbg,不中斷" || bad "run RMBG 清單過期" "$r"
SA=(--set ckpt=s --set clip=t --set prompt=boing --set negative=music --set seconds=3 --set seed=1 --set steps=8 --set cfg=6 --set sampler=euler --set scheduler=simple)
r="$(C run "$K/workflows/stable-audio-sfx.json" --out "$W/a" --name sfx "${SA[@]}")" && [ -s "$W/a/sfx.wav" ] && echo "$r" | grep -q '"kind":"audio"' \
  && ok "stable-audio-sfx:下載 PreviewAudio 的音訊(副檔名照伺服器)" || bad "stable-audio-sfx" "$r"
r="$(C run "$K/workflows/ace-step-bgm.json" --out "$W/a" --name bgm --set ckpt=a --set tags=cozy --set 'lyrics=[instrumental]' --set seconds=10 --set bpm=100 --set timesignature=4 --set 'keyscale=C major' --set seed=1 --set steps=8 --set cfg=1 --set shift=3 --set sampler=euler --set scheduler=simple)" && [ -s "$W/a/bgm.wav" ] \
  && ok "ace-step-bgm:送出並下載音訊" || bad "ace-step-bgm" "$r"
# 旁白:Qwen3-TTS(CustomVoice 預設聲音 / VoiceDesign + Base 台灣口音)
c="$(C check)"
echo "$c" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available,f=d.defaults;process.exit(w["qwen3-tts"]===true&&w["qwen3-tts-design"]===true&&f.tts_variant==="local:Qwen3-TTS-12Hz-1.7B-CustomVoice"&&d.audio_models.tts.join()==="qwen3-tts-design,qwen3-tts"?0:1)' \
  && ok "check:Qwen3-TTS 本機模型 + Shared Runtime → qwen3-tts / qwen3-tts-design 可用、defaults.tts_variant" || bad "check qwen3-tts" "$(echo "$c" | grep -n 'tts' )"
r="$(C run "$K/workflows/qwen3-tts.json" --out "$W/a" --name t1 --set variant=local:Qwen3-TTS-12Hz-1.7B-CustomVoice --set voice=Vivian --set 'instruct=輕快' --set 'text=你好,世界' --set seed=7)" && [ -s "$W/a/t1.wav" ] \
  && grep -q '"runtime_mode": "⚠️ Shared Runtime"' "$W/a/workflows/t1.json" && ok "qwen3-tts:送出並下載音訊(runtime_mode 固定 Shared Runtime)" || bad "qwen3-tts" "$r"
r="$(C run "$K/workflows/qwen3-tts-design.json" --out "$W/a" --name t2 --set 'design=台灣年輕女生' --set 'ref=大家好' --set 'text=你好' --set seed=7 --set dseed=11)" && [ -s "$W/a/t2.wav" ] \
  && [ "$(grep -c '"runtime_mode": "⚠️ Shared Runtime"' "$W/a/workflows/t2.json")" = 2 ] && grep -q '"seed": 11' "$W/a/workflows/t2.json" && ok "qwen3-tts-design:聲音設計 + Base 複製,兩個 engine 都 Shared Runtime、dseed 是數字" || bad "qwen3-tts-design" "$r"
o="$(C run "$K/workflows/qwen3-tts.json" --out "$W/a" --name t3 --set variant=x --set voice=Vivian --set instruct= --set text=x --set seed=4294967296 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q seed && ok "qwen3-tts:seed 超過 4294967295 → 結束碼 2" || bad "qwen3-tts seed 上限" "$o"
P7=$((PORT - 7100))
FAKE_COMBO=1 node "$K/tests/fake-comfy.mjs" "$P7" "$W/req7.log" > "$W/fake7.out" 2>&1 & PID2=$!
for i in $(seq 1 50); do grep -q listening "$W/fake7.out" 2>/dev/null && break; sleep 0.1; done
c7="$(C check --url "http://127.0.0.1:$P7" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""; rm -f "$W/fake7.out"
echo "$c7" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available;process.exit(w["qwen3-tts"]===true&&w["qwen3-tts-design"]===true?0:1)' \
  && ok "check:新版 ComfyUI COMBO 下拉格式 → Qwen3 仍判為可用" || bad "check FAKE_COMBO" "$c7"
for envv in FAKE_NO_TTS FAKE_TTS_MAIN_ONLY; do
  P6=$((PORT - 7000))
  env "$envv=1" node "$K/tests/fake-comfy.mjs" "$P6" "$W/req6.log" > "$W/fake6.out" 2>&1 & PID2=$!
  for i in $(seq 1 50); do grep -q listening "$W/fake6.out" 2>/dev/null && break; sleep 0.1; done
  c6="$(C check --url "http://127.0.0.1:$P6" 2>&1)"; kill "$PID2" 2>/dev/null; wait "$PID2" 2>/dev/null; PID2=""; rm -f "$W/fake6.out"
  echo "$c6" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const w=d.workflows_available;process.exit(w["qwen3-tts"]===false&&w["qwen3-tts-design"]===false&&d.audio_models.tts.length===0?0:1)' \
    && ok "check:$envv(沒有本機模型 / 沒有 Shared Runtime)→ qwen3-tts 不可用" || bad "check $envv" "$c6"
done
sed 's/"PreviewAudio"/"SaveAudio"/' "$K/workflows/stable-audio-sfx.json" > "$W/saveaudio.json"
o="$(C run "$W/saveaudio.json" --out "$W/a" --name x "${SA[@]}" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'Save' && ok "拒絕 SaveAudio(不在伺服器留檔)" || bad "SaveAudio 沒被擋" "$o"
for node in BriaRemoveImageBackground FancyApiNode; do
  node -e 'const g=require(process.argv[1]);g["99"]={class_type:process.argv[3],inputs:{}};require("fs").writeFileSync(process.argv[2],JSON.stringify(g))' "$K/workflows/qwen-t2i.json" "$W/cloud.json" "$node"
  n0="$(grep -c '"path":"/prompt"' "$W/req.log")"
  o="$(C run "$W/cloud.json" --out "$W/a" --name x "${QS[@]}" --set width=64 --set height=64 2>&1)"; rc=$?
  [ $rc -eq 2 ] && echo "$o" | grep -q "雲端 API 節點.*$node" && [ "$(grep -c '"path":"/prompt"' "$W/req.log")" = "$n0" ] && ok "拒絕雲端 API 節點 $node(名稱黑名單 / api_node 旗標),不送出" || bad "雲端節點 $node" "rc=$rc $o"
done
node -e 'const g=require(process.argv[1]);g["99"]={class_type:"CheckpointSave",inputs:{}};require("fs").writeFileSync(process.argv[2],JSON.stringify(g))' "$K/workflows/qwen-t2i.json" "$W/ckptsave.json"
o="$(C run "$W/ckptsave.json" --out "$W/a" --name x "${QS[@]}" --set width=64 --set height=64 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'CheckpointSave' && ok "拒絕其他會寫進伺服器的輸出節點(output_node,例如 CheckpointSave)" || bad "CheckpointSave 沒被擋" "$o"

S() { node "$K/scripts/sprite.mjs" "$@"; }
# 產生測試圖:透明底 300×400、主體矩形(位置與高度可調)、可選外框殘留、可選全不透明
mk2() { node --input-type=module -e '
import { encodePng } from "'"$K"'/scripts/sprite.mjs"; import { writeFileSync } from "node:fs";
const [out, ox, oy, h, border, alpha] = process.argv.slice(1); const W = 300, H = 400, d = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; d[o] = 90; d[o + 1] = 160; d[o + 2] = 90;
  const inBody = x >= +ox && x < +ox + 120 && y >= +oy && y < +oy + +h; const inBorder = border === "1" && (x < 6 || y < 6);
  d[o + 3] = alpha === "0" ? 255 : (inBody || inBorder) ? 255 : 0; }
writeFileSync(out, encodePng({ width: W, height: H, data: d }));' "$@"; }
mkdir -p "$W/sp"
mk2 "$W/sp/f1.png" 50 40 300 0 1; mk2 "$W/sp/f2.png" 120 80 290 0 1; mk2 "$W/sp/f3.png" 10 20 310 0 1; mk2 "$W/sp/f4.png" 90 60 300 0 1
o="$(S info "$W/sp/f1.png")" && echo "$o" | grep -q '"bbox":{"x":50,"y":40,"w":120,"h":300}' && ok "sprite.mjs info:讀 PNG、外接矩形正確" || bad "sprite info" "$o"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/one.png" --width 120 --height 160)" && o2="$(S check "$W/sp/one.png" --width 120 --height 160 --character)" \
  && ok "sprite.mjs fit + check:單張裁切、底部對齊、通過檢查" || bad "sprite fit 單張" "$o $o2"
o="$(S fit "$W/sp/f1.png" "$W/sp/f2.png" "$W/sp/f3.png" "$W/sp/f4.png" --out "$W/sp/run.png" --width 120 --height 160)" && echo "$o" | grep -q '"columns":4' \
  && o2="$(S check "$W/sp/run.png" --width 120 --height 160 --frames 4 --character)" && ok "sprite.mjs:4 格同一縮放比例、腳底基線一致、拼成 sheet" || bad "sprite 動作格" "$o $o2"
o="$(S fit "$W/sp/f1.png" "$W/sp/f2.png" "$W/sp/f3.png" "$W/sp/f4.png" "$W/sp/f1.png" "$W/sp/f2.png" --out "$W/sp/wide.png" --width 400 --height 300)" && echo "$o" | grep -q '"columns":5,"rows":2' \
  && ok "sprite.mjs:sheet 寬超過 2048 換行(400 寬 × 6 格 → 5 欄 2 列)" || bad "sprite 換行" "$o"
mk2 "$W/sp/dirty.png" 50 40 300 1 1
o="$(S check "$W/sp/dirty.png" --width 300 --height 400)"; [ $? -eq 1 ] && echo "$o" | grep -q '外框' && ok "sprite.mjs check:外框有殘留 → 不通過" || bad "sprite 外框殘留" "$o"
o="$(S check "$W/o/q1.png" --width 96 --height 64)"; [ $? -eq 1 ] && echo "$o" | grep -q 'alpha' && ok "sprite.mjs check:沒有 alpha → 不通過" || bad "sprite 沒有 alpha" "$o"
node --input-type=module -e '
import { encodePng } from "'"$K"'/scripts/sprite.mjs"; import { writeFileSync } from "node:fs";
const W = 300, H = 400, d = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; const inO = x >= 46 && x < 254 && y >= 46 && y < 380, inI = x >= 50 && x < 250 && y >= 50 && y < 376;
  if (inO) { const c = inI ? [90, 160, 90] : [250, 250, 250]; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255; } }
writeFileSync(process.argv[1], encodePng({ width: W, height: H, data: d }));' "$W/sp/halo.png" || bad "白框測試圖產生失敗(halo)" ""
o="$(S check "$W/sp/halo.png" --width 300 --height 400)"; [ $? -eq 1 ] && echo "$o" | grep -q '白色貼紙外框' && echo "$o" | grep -q 'sticker' \
  && o2="$(S check "$W/sp/one.png" --width 120 --height 160)" && ok "sprite.mjs check:主體外緣一圈白色貼紙框 → 不通過並提示改提示詞;沒有白框的照常通過" || bad "sprite 白框" "$o ${o2:-}"
for m in soft soft200 white; do node --input-type=module -e '
import { encodePng } from "'"$K"'/scripts/sprite.mjs"; import { writeFileSync } from "node:fs";
const [out, mode] = process.argv.slice(1); const W = 300, H = 400, d = Buffer.alloc(W * H * 4);
const r = (x, y, x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4;
  if (mode === "white") { if (r(x, y, 50, 50, 250, 376)) { d[o] = d[o + 1] = d[o + 2] = 245; d[o + 3] = 255; } continue; }
  if (r(x, y, 44, 44, 256, 382)) { d[o] = d[o + 1] = d[o + 2] = 250; d[o + 3] = r(x, y, 46, 46, 254, 380) ? 255 : (mode === "soft200" ? 200 : 60);
    if (r(x, y, 50, 50, 250, 376)) { d[o] = 90; d[o + 1] = 160; d[o + 2] = 90; } } }
writeFileSync(out, encodePng({ width: W, height: H, data: d }));' "$W/sp/$m.png" "$m" || bad "白框測試圖產生失敗($m)" ""; done
o="$(S check "$W/sp/soft.png" --width 300 --height 400)"; [ $? -eq 1 ] && echo "$o" | grep -q '白色貼紙外框' && ok "sprite.mjs check:白框外有半透明羽化邊(alpha 60)也抓得到" || bad "sprite 羽化白框" "$o"
o="$(S check "$W/sp/soft200.png" --width 300 --height 400)"; [ $? -eq 1 ] && echo "$o" | grep -q '白色貼紙外框' && ok "sprite.mjs check:白框外有 alpha 200 的過渡邊也抓得到" || bad "sprite 過渡邊白框" "$o"
o="$(S check "$W/sp/white.png" --width 300 --height 400)"; rc=$?; o2="$(S check "$W/sp/white.png" --width 300 --height 400 --allow-white-edge)" && [ $rc -eq 1 ] && ok "sprite.mjs check:白色主體預設不通過,加 --allow-white-edge 通過" || bad "sprite allow-white-edge" "rc=$rc $o ${o2:-}"
node --input-type=module -e '
import { encodePng } from "'"$K"'/scripts/sprite.mjs"; import { writeFileSync } from "node:fs";
const W = 300, H = 400, d = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; const r = (x0, y0, x1, y1) => x >= x0 && x < x1 && y >= y0 && y < y1;
  if (r(46, 46, 254, 380)) { const inner = r(50, 50, 250, 376); d[o] = inner ? 200 : 228; d[o + 1] = inner ? 170 : 228; d[o + 2] = inner ? 60 : 228; d[o + 3] = 255; } }
writeFileSync(process.argv[1], encodePng({ width: W, height: H, data: d }));' "$W/sp/greyaa.png" || bad "白框測試圖產生失敗(greyaa)" ""
o="$(S check "$W/sp/greyaa.png" --width 300 --height 400)" && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.frames[0].halo_edge>=20?0:1)' && ok "sprite.mjs check:淺灰(RGB 228)不透明外圈有算進外圈、但不算白框" || bad "sprite 淺灰外圈誤判" "$o"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/x.png" --width 120 --height 160 --foot 100 2>&1)"; [ $? -eq 2 ] && ok "sprite.mjs fit --foot:超過 (H − margin) / 2 → 結束碼 2(主體不會被縮到幾 px)" || bad "sprite --foot 上限" "$o"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/x.png" --width 120 --height 160 --foot 200 2>&1)"; r1=$?; o2="$(S fit "$W/sp/f1.png" --out "$W/sp/x.png" --width 120 --height 160 --foot 1 2>&1)"; r2=$?
o3="$(S fit "$W/sp/f1.png" --out "$W/sp/x.png" --width 120 --height 160 --foot 8 --align center 2>&1)"; r3=$?; o4="$(S fit "$W/sp/f1.png" --out "$W/sp/x.png" --width 96 --height 240 --margin 0 --foot 8 2>&1)"; r4=$?
[ $r1 -eq 2 ] && [ $r2 -eq 2 ] && [ $r3 -eq 2 ] && [ $r4 -eq 2 ] && ok "sprite.mjs fit --foot:太大 / 小於 2 / 搭配置中或 --margin 0 → 結束碼 2" || bad "sprite --foot 驗證" "$r1 $r2 $r3 $r4 $o $o2 $o3 $o4"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/foot8.png" --width 120 --height 160 --foot 8)" && o2="$(S info "$W/sp/foot8.png")" && echo "$o2" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.bbox.y+d.bbox.h===152?0:1)' \
  && o3="$(S info "$W/sp/one.png")" && echo "$o3" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.bbox.y+d.bbox.h===157?0:1)' && ok "sprite.mjs fit --foot 8:主體離下緣 8 px(不給時預設 3 px)" || bad "sprite --foot" "$o ${o2:-} ${o3:-}"
o="$(S check "$W/sp/one.png" --width 100 --height 160)"; [ $? -eq 1 ] && echo "$o" | grep -q '尺寸' && ok "sprite.mjs check:尺寸不符 → 不通過" || bad "sprite 尺寸" "$o"
o="$(S fit "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" "$W/sp/f1.png" --out "$W/sp/x.png" --width 64 --height 64 2>&1)"; [ $? -eq 2 ] && ok "sprite.mjs fit:超過 8 格 → 結束碼 2" || bad "sprite 9 格" "$o"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/ui.png" --width 96 --height 240 --margin 0)" && o2="$(S info "$W/sp/ui.png")" && echo "$o2" | grep -q '"bbox":{"x":0,"y":0,"w":96,"h":240}' \
  && o3="$(S check "$W/sp/ui.png" --width 96 --height 240 --full-bleed)" && ok "sprite.mjs fit --margin 0(UI / 九宮格):不留透明邊,check --full-bleed 通過" || bad "sprite margin 0" "$o $o2 $o3"
o="$(S check "$W/sp/ui.png" --width 96 --height 240)"; [ $? -eq 1 ] && ok "sprite.mjs check:不加 --full-bleed 時貼邊的 UI 不通過外框檢查" || bad "sprite full-bleed 對照" "$o"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/ui2.png" --width 240 --height 100 --margin 0 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '比例' && ok "sprite.mjs fit --margin 0:比例差太多 → 失敗(不拉伸變形)" || bad "sprite margin 0 比例" "$o"
node --input-type=module -e '
import { encodePng } from "'"$K"'/scripts/sprite.mjs"; import { writeFileSync } from "node:fs";
const W = 300, H = 400, d = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; d[o] = 90; d[o + 3] = (x >= 100 && x < 200 && y >= 100 && y < 380) ? 255 : 3; }
writeFileSync(process.argv[1], encodePng({ width: W, height: H, data: d }));' "$W/sp/noisy.png"
o="$(S info "$W/sp/noisy.png")" && echo "$o" | grep -q '"bbox":{"x":100,"y":100,"w":100,"h":280}' && o2="$(S fit "$W/sp/noisy.png" --out "$W/sp/noisy-fit.png" --width 120 --height 160)" && o3="$(S check "$W/sp/noisy-fit.png" --width 120 --height 160)" \
  && ok "sprite.mjs:去背殘留的低 alpha 雜訊(< 8)不算主體" || bad "sprite 低 alpha 雜訊" "$o $o2 $o3"
o="$(S fit "$W/sp/f1.png" --out "$W/sp/big.png" --width 2400 --height 1600 --margin 0 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'PX-RES-01' && ok "sprite.mjs fit:1x 超過 2048 → 結束碼 2(提示 density 上限)" || bad "sprite 2048 上限" "$o"
o="$(S density --width 300 --height 400 --frames 8)" && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.width*d.columns<=2048&&d.height*d.rows<=2048&&d.density<2&&d.lowered===true&&Number.isInteger(d.width)?0:1)' \
  && o4="$(S density --width 300 --height 1100)" && echo "$o4" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(Math.abs(d.height-Math.round(1100*d.density))<=1&&d.height<=2048?0:1)' && o2="$(S density --width 120 --height 160)" && echo "$o2" | grep -q '"density":2,"width":240,"height":320' && ! echo "$o2" | grep -q lowered && o5="$(S density --width 101 --height 100 --density 1.5)" && ! echo "$o5" | grep -q lowered && o6="$(S density --width 1280 --height 720)" && echo "$o6" | grep -q '"width":2048,.*"lowered":true' && o7="$(S density --width 20 --height 20 --density 1.15)" && echo "$o7" | grep -q '"width":23' && ok "sprite.mjs density:8 格大動作自動降 density 讓 sheet ≤ 2048、小素材為 2、1x 為整數" || bad "sprite density" "$o $o2 ${o4:-} ${o5:-} ${o6:-} ${o7:-}"
# frames 加 gutter 打包後也要 ≤ 2048(stack-pixi SKILL.md「frames 打包」:FRAME_PAD 8、FRAME_ALIGN 16、columns 搜尋取面積最小)
# 這裡獨立重算打包(不信 density 輸出的 packed 欄位);舊算法 1020 px 單格 → 2040 → 格距 2064 > 2048,build-assets 會失敗
PACK='const up=(n)=>Math.ceil(n/16)*16;const fits=(n,w,h)=>{const sx=up(w+16),sy=up(h+16);for(let c=1;c<=n;c++){if(c*sx<=2048&&Math.ceil(n/c)*sy<=2048)return true}return false};'
o="$(S density --width 1020 --height 300 --frames 1)" && echo "$o" | node -e "$PACK"'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(fits(1,d.width,d.height)&&d.width<2040&&d.lowered===true?0:1)' \
  && o2="$(node --input-type=module -e "import('$K/scripts/sprite.mjs').then((m)=>console.log(JSON.stringify(m.density1x(336,336,12))))")" && echo "$o2" | node -e "$PACK"'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(fits(12,d.width,d.height)&&d.width*d.columns<=2048&&d.height*d.rows<=2048?0:1)' \
  && o3="$(S density --width 120 --height 160)" && ! echo "$o3" | grep -q packed \
  && ok "sprite.mjs density:frames 加 gutter 打包後 ≤ 2048(1020 px 單格、12 格 336 px);單張圖不算 gutter" || bad "sprite density gutter" "${o:-} ${o2:-} ${o3:-}"
o="$(S density --width 101 --height 99 --frames 2 --density 1.5)" && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.width===150&&d.height%2===0&&Math.abs(d.height-99*d.density)<=1.5&&!d.lowered?0:1)' \
  && o2="$(S density --width 101 --height 99 --density 1.5)" && echo "$o2" | grep -q '"width":151' \
  && ok "sprite.mjs density:frames 的格寬高一定是偶數(build-assets 0.5x 要剛好一半),寬取最大偶數(101×99 / 1.5 → 150)、高就近調偶數,不標 lowered;單張圖不受影響" || bad "sprite density 偶數" "${o:-} ${o2:-}"
mkdir -p "$W/lnk"; ln -s "$K" "$W/lnk/kit"
o="$(node "$W/lnk/kit/scripts/sprite.mjs" check "$W/sp/dirty.png" --width 300 --height 400)"; rc=$?
o2="$(node "$W/lnk/kit/schemas/validate.mjs" needs "$W/sp/dirty.png")"; rc2=$?
o3="$(node "$W/lnk/kit/scripts/audio.mjs" check nope.ogg nope.m4a --type sfx --duration 1 2>&1)"; rc3=$?
[ $rc -eq 1 ] && echo "$o" | grep -q '外框' && [ $rc2 -eq 1 ] && [ $rc3 -ne 0 ] && ok "從連結路徑(~/.claude/skills 是連結)呼叫 sprite / validate / audio 仍會執行,不會空跑回 0" || bad "連結路徑呼叫" "rc=$rc rc2=$rc2 rc3=$rc3 $o $o2 $o3"
# 角色各格高度差太大(未用同一縮放、或生成時角色大小不一致)
node --input-type=module -e '
import { decodePng, encodePng } from "'"$K"'/scripts/sprite.mjs"; import { readFileSync, writeFileSync } from "node:fs";
const a = decodePng(readFileSync(process.argv[1])); const b = decodePng(readFileSync(process.argv[2]));
const s = { width: a.width * 2, height: a.height, data: Buffer.alloc(a.width * 2 * a.height * 4) };
for (let y = 0; y < a.height; y++) { a.data.copy(s.data, y * s.width * 4, y * a.width * 4, (y + 1) * a.width * 4); b.data.copy(s.data, (y * s.width + a.width) * 4, y * b.width * 4, (y + 1) * b.width * 4); }
writeFileSync(process.argv[3], encodePng(s));' "$W/sp/one.png" "$(S fit "$W/sp/f1.png" --out "$W/sp/small.png" --width 120 --height 160 --margin 40 >/dev/null; echo "$W/sp/small.png")" "$W/sp/mismatch.png"
o="$(S check "$W/sp/mismatch.png" --width 120 --height 160 --frames 2 --columns 2 --character)"; [ $? -eq 1 ] && echo "$o" | grep -q '高度差\|基線' && ok "sprite.mjs check:各格高度 / 基線不一致 → 不通過" || bad "sprite 各格不一致" "$o"
mk2 "$W/sp/tile.png" 0 0 400 0 0
o="$(S cover "$W/sp/tile.png" --out "$W/sp/cov.png" --width 200 --height 100)" && [ "$(C pngsize "$W/sp/cov.png")" = '{"width":200,"height":100}' ] && S check "$W/sp/cov.png" --width 200 --height 100 --opaque >/dev/null \
  && ok "sprite.mjs cover:不透明素材等比蓋滿裁切到 1x" || bad "sprite cover" "$o"
o="$(S cover "$W/sp/tile.png" --out "$W/sp/cov2.png" --width 200 --height 100 --exact 2>&1)"; [ $? -eq 1 ] && o2="$(S cover "$W/sp/tile.png" --out "$W/sp/cov3.png" --width 150 --height 200 --exact)" && ok "sprite.mjs cover --exact:比例不同失敗、同比例整張縮放(地圖塊不裁邊)" || bad "sprite cover --exact" "$o $o2"
node --input-type=module -e 'import { decodePng, encodePng } from "'"$K"'/scripts/sprite.mjs"; import { readFileSync, writeFileSync } from "node:fs"; const i = decodePng(readFileSync(process.argv[1])); for (let p = 3; p < i.data.length; p += 4) i.data[p] = 255; writeFileSync(process.argv[2], encodePng(i));' "$W/sp/one.png" "$W/sp/solid.png"
o="$(S check "$W/sp/solid.png" --width 120 --height 160)"; [ $? -eq 1 ] && echo "$o" | grep -q '透明像素' && ok "sprite.mjs check:RGBA 但完全不透明(去背失敗)→ 不通過" || bad "sprite 全不透明 RGBA" "$o"
head -c 200 "$W/sp/f1.png" > "$W/sp/trunc.png"; o="$(S info "$W/sp/trunc.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '不完整\|損壞' && ok "sprite.mjs:截斷的 PNG → 結束碼 2" || bad "sprite 截斷 PNG" "$o"
o="$(S check "$W/sp/tile.png" --width 300 --height 400 --opaque --tileable)" && ok "sprite.mjs check:均勻地圖塊可平鋪" || bad "sprite tileable 均勻" "$o"
node --input-type=module -e '
import { encodePng } from "'"$K"'/scripts/sprite.mjs"; import { writeFileSync } from "node:fs";
const W = 64, H = 64, d = Buffer.alloc(W * H * 4); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4; d[o] = x * 4; d[o + 1] = 0; d[o + 2] = 0; d[o + 3] = 255; }
writeFileSync(process.argv[1], encodePng({ width: W, height: H, data: d }));' "$W/sp/grad.png"
o="$(S check "$W/sp/grad.png" --width 64 --height 64 --opaque --tileable)"; [ $? -eq 1 ] && echo "$o" | grep -q '平鋪' && ok "sprite.mjs check:漸層地圖塊左右接不起來 → 不通過" || bad "sprite tileable 漸層" "$o"

A() { node "$K/scripts/audio.mjs" "$@"; }
if A tools >/dev/null 2>&1; then
  mkdir -p "$W/au"
  ffmpeg -v error -y -f lavfi -i "anullsrc=r=48000:cl=stereo:d=0.5" -f lavfi -i "sine=f=660:d=0.8,volume=0.9" -f lavfi -i "anullsrc=r=48000:cl=stereo:d=1" -filter_complex "[1]aformat=sample_rates=48000:channel_layouts=stereo[s];[0][s][2]concat=n=3:v=0:a=1" "$W/au/raw.wav"
  o="$(A process "$W/au/raw.wav" --type sfx --duration 3 --out "$W/au" --name sfx.jump)" && o2="$(A check "$W/au/sfx.jump.ogg" "$W/au/sfx.jump.m4a" --type sfx --duration 3)" \
    && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.durationSec<1&&d.durationSec>0.7?0:1)' \
    && ok "audio.mjs sfx:去頭尾靜音(2.3 秒 → 約 0.8 秒)、−16 LUFS、ogg + m4a 通過檢查" || bad "audio sfx" "$o $o2"
  ffmpeg -v error -y -f lavfi -i "anullsrc=r=48000:cl=stereo:d=2" "$W/au/silent.wav"
  o="$(A process "$W/au/silent.wav" --type sfx --duration 2 --out "$W/au" --name s 2>&1)"; [ $? -eq 1 ] && ok "audio.mjs:靜音輸入 → 結束碼 1" || bad "audio 靜音" "$o"
  ffmpeg -v error -y -f lavfi -i "anullsrc=r=48000:cl=stereo:d=0.2" -f lavfi -i "sine=f=1200:d=0.15,volume=0.8" -filter_complex "[1]aformat=sample_rates=48000:channel_layouts=stereo[s];[0][s]concat=n=2:v=0:a=1" "$W/au/click.wav"
  o="$(A process "$W/au/click.wav" --type sfx --duration 0.3 --out "$W/au" --name sfx.click)" && echo "$o" | grep -q '"normalized":"peak"' && echo "$o" | grep -q '"lufs":null' \
    && o2="$(A check "$W/au/sfx.click.ogg" "$W/au/sfx.click.m4a" --type sfx --duration 0.3 --peak)" && ok "audio.mjs:短於 0.4 秒的音效改以峰值正規化,check 不套整體響度" || bad "audio 短音效" "$o $o2"
  ffmpeg -v error -y -f lavfi -i "aevalsrc='0.95*exp(-12*mod(t\,0.5))*sin(2*PI*900*t)':s=48000:d=1.5" -ac 2 "$W/au/punch.wav"
  o="$(A process "$W/au/punch.wav" --type sfx --duration 1.5 --out "$W/au" --name sfx.hit)" && o2="$(A check "$W/au/sfx.hit.ogg" "$W/au/sfx.hit.m4a" --type sfx --duration 1.5)" \
    && ok "audio.mjs:峰值因數大的衝擊音效經限幅後同時達到響度與峰值" || bad "audio 衝擊音效" "$o $o2"
  ffmpeg -v error -y -f lavfi -i "sine=f=220:d=6.5,volume=0.5" -f lavfi -i "sine=f=330:d=6.5,volume=0.3" -filter_complex "[0][1]amix=inputs=2,aformat=sample_rates=48000:channel_layouts=stereo" "$W/au/music.wav"
  o="$(A process "$W/au/music.wav" --type bgm --duration 6 --loop --out "$W/au" --name bgm.stage1)" && echo "$o" | grep -q '"loop":true' \
    && o2="$(A check "$W/au/bgm.stage1.ogg" "$W/au/bgm.stage1.m4a" --type bgm --duration 6 --loop)" && ok "audio.mjs bgm:交叉淡化循環、−18 LUFS、接縫檢查通過" || bad "audio bgm loop" "$o $o2"
  o="$(A process "$W/au/click.wav" --type bgm --duration 0.3 --out "$W/au" --name x 2>&1)"; [ $? -eq 2 ] && ok "audio.mjs:配樂短於 0.4 秒 → 結束碼 2" || bad "audio 短配樂" "$o"
  o="$(A process "$W/au/music.wav" --type bgm --duration 6.3 --loop --out "$W/au" --name x 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'duration + 1' && ok "audio.mjs:--loop 輸入不夠長 → 結束碼 2 並提示生成長度" || bad "audio loop 太短" "$o"
  printf 'not audio' > "$W/au/broken.wav"
  o="$(A process "$W/au/broken.wav" --type sfx --duration 1 --out "$W/au" --name b 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '失敗\|讀不了' && ! echo "$o" | grep -q '靜音' && ok "audio.mjs:損壞的檔案 → 結束碼 2(不誤報成靜音)" || bad "audio 損壞檔案" "$o"
  o="$(A check "$W/au/bgm.stage1.ogg" "$W/au/bgm.stage1.m4a" --type bgm --duration 6 --approx 2>&1)"; [ $? -eq 2 ] && o2="$(A check "$W/au/bgm.stage1.ogg" "$W/au/bgm.stage1.m4a" --type bgm --duration 6 --loop --approx)" && ok "audio.mjs check --approx:要配 --loop;接縫只回報" || bad "audio --approx" "$o $o2"
  o="$(A check "$W/au/bgm.stage1.ogg" "$W/au/bgm.stage1.m4a" --type bgm --duration 20)"; [ $? -eq 1 ] && echo "$o" | grep -q '長度' && ok "audio.mjs check:長度不符 → 不通過" || bad "audio check 長度" "$o"
  ffmpeg -v error -y -f lavfi -i "sine=f=440:d=2,volume=8" "$W/au/loud.ogg"; ffmpeg -v error -y -f lavfi -i "sine=f=440:d=2,volume=8" "$W/au/loud.m4a"
  o="$(A check "$W/au/loud.ogg" "$W/au/loud.m4a" --type sfx --duration 3)"; [ $? -eq 1 ] && echo "$o" | grep -q 'true peak' && ok "audio.mjs check:削波 / 過大聲 → 不通過" || bad "audio check 削波" "$o"
  o="$(A check "$W/au/sfx.jump.ogg" --type sfx --duration 3 2>&1)"; [ $? -eq 1 ] && ok "audio.mjs check:缺 m4a → 不通過" || bad "audio check 缺檔" "$o"
else skip "audio.mjs(沒有 ffmpeg / libopus / aac)"; fi

V() { node "$K/schemas/validate.mjs" "$@"; }
# needs 指定 density 的 frames 也用 stack-pixi 的 gutter 打包檢查:1020 px 單格 × density 2 = 2040 → 格距 2064 > 2048 要失敗
mkdir -p "$W/v"
echo '{"version":1,"design":{"width":1920,"height":1080},"needs":[{"id":"fx.big","type":"frames","group":"g","purpose":"p","width":1020,"height":300,"frames":{"count":2,"fps":10},"density":2}]}' > "$W/v/gutter.json"
o="$(V needs "$W/v/gutter.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'gutter' && ok "schema needs:frames 1020 px 寬 2 格 density 2 加 gutter 後超過 2048 → 失敗" || bad "schema needs gutter" "$o"
echo '{"version":1,"design":{"width":1920,"height":1080},"needs":[{"id":"fx.ok","type":"frames","group":"g","purpose":"p","width":1012,"height":300,"frames":{"count":2,"fps":10},"density":2},{"id":"ui.wide","type":"ui","group":"g","purpose":"p","width":1020,"height":300,"density":2}]}' > "$W/v/gutter-ok.json"
# assets:frames 的高就近調成偶數(±1)要接受,奇數格寬高要拒
node -e 'const j={version:1,assets:[{id:"fx.even",type:"frames",group:"table",files:["table/fx.even.png"],width:101,height:99,density:1.4851,anchor:[0.5,0.5],frames:{count:2,fps:10,frameWidth:150,frameHeight:148,columns:2},source:"out/x/manifest.json#e",review:"pending"}]};require("fs").writeFileSync(process.argv[1],JSON.stringify(j));j.assets[0].frames.frameWidth=151;j.assets[0].density=1.495;require("fs").writeFileSync(process.argv[2],JSON.stringify(j))' "$W/v/even.json" "$W/v/odd.json"
o="$(V assets "$W/v/even.json" 2>&1)"; o2="$(V assets "$W/v/odd.json" 2>&1)"
echo "$o" | grep -q '"ok":true' && echo "$o2" | grep -q '要是偶數' && ok "schema assets:frames 高就近偶數(148,±1)接受、奇數格寬(151)拒絕" || bad "schema assets 偶數" "$o | $o2"
echo '{"version":1,"design":{"width":1920,"height":1080},"needs":[{"id":"fx.odd","type":"frames","group":"g","purpose":"p","width":1009,"height":1009,"frames":{"count":2,"fps":10},"density":1}]}' > "$W/v/odd-w.json"
o="$(V needs "$W/v/odd-w.json")" && ok "schema needs:frames 1009×1009 density 1 兩格(寬高先取偶數 1008,和 sprite.mjs 一致)→ 通過" || bad "schema needs 1009" "$o"
echo '{"version":1,"design":{"width":1920,"height":1080},"needs":[{"id":"fx.tiny","type":"frames","group":"g","purpose":"p","width":1,"height":4,"frames":{"count":2,"fps":10},"density":1}]}' > "$W/v/tiny.json"
o="$(V needs "$W/v/tiny.json")"; rc1=$?; o2="$(S density --width 1 --height 4 --frames 2 --density 1 2>&1)"; rc2=$?
[ $rc1 = 1 ] && echo "$o" | grep -q '至少 2 px' && [ $rc2 != 0 ] && echo "$o2" | grep -q '至少 2 px' && ok "frames 1x 格寬只有 1 px:validate needs 與 sprite.mjs density 都拒絕(一致)" || bad "frames 1 px" "$o | $o2"
o="$(V needs "$W/v/gutter-ok.json")" && ok "schema needs:1012 px 寬 2 格(格距 2048)與非 frames 的 1020 px 單張都通過" || bad "schema needs gutter ok" "$o"
mkdir -p "$W/v/table"
echo '{"version":1,"design":{"width":1920,"height":1080},"needs":[{"id":"hero.run","type":"frames","group":"table","purpose":"跑","width":120,"height":160,"frames":{"count":4,"fps":10},"character":"farmer"},{"id":"sfx.jump","type":"sfx","group":"table","purpose":"跳","durationSec":1}]}' > "$W/v/needs.json"
o="$(V needs "$W/v/needs.json")" && ok "schema:合法 needs 通過" || bad "schema needs 合法" "$o"
echo '{"version":1,"design":{"width":1920,"height":1080},"needs":[{"id":"Hero","type":"frames","group":"table","purpose":"x","width":120,"height":160},{"id":"sfx.a","type":"sfx","group":"table","purpose":"x","width":3}]}' > "$W/v/bad.json"
o="$(V needs "$W/v/bad.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '缺少 frames' && echo "$o" | grep -q '缺少 durationSec' && echo "$o" | grep -q '不可有 width' && ok "schema:id 格式、frames 必填、音訊不可有尺寸" || bad "schema needs 錯誤" "$o"
cp "$W/sp/run.png" "$W/v/table/hero.run.png"; printf 'x' > "$W/v/table/sfx.jump.ogg"
echo '{"version":1,"assets":[{"id":"hero.run","type":"frames","group":"table","files":["table/hero.run.png"],"width":60,"height":80,"density":2,"anchor":[0.5,1],"frames":{"count":4,"fps":10,"frameWidth":120,"frameHeight":160,"columns":4},"character":"farmer","source":"out/20261122-assets/manifest.json#hero-run","review":"pending"},{"id":"sfx.jump","type":"sfx","group":"table","files":["table/sfx.jump.ogg","table/sfx.jump.m4a"],"durationSec":0.8,"lufs":-16,"source":"out/20261122-assets/manifest.json#sfx-jump","review":"pending"}]}' > "$W/v/assets.json"
o="$(V assets "$W/v/assets.json")" && ok "schema:合法 assets 通過" || bad "schema assets 合法" "$o"
# deliver.mjs:stage → art/assets 全有或全無
D() { node "$K/scripts/deliver.mjs" "$@"; }
dl_reset() { rm -rf "$W/dl"; mkdir -p "$W/dl/assets/table" "$W/dl/stage/table"; printf 'OLDOGG' > "$W/dl/assets/table/sfx.jump.ogg"; printf 'OLDM4A' > "$W/dl/assets/table/sfx.jump.m4a"
  echo '{"version":1,"assets":[{"id":"sfx.jump","type":"sfx","group":"table","files":["table/sfx.jump.ogg","table/sfx.jump.m4a"],"durationSec":0.8,"lufs":-16,"source":"out/a/manifest.json#old","review":"pending"}]}' > "$W/dl/assets/assets.json"
  cp "$W/dl/assets/assets.json" "$W/dl/old.json"; printf 'NEWOGG' > "$W/dl/stage/table/sfx.jump.ogg"; printf 'NEWM4A' > "$W/dl/stage/table/sfx.jump.m4a"
  sed 's/#old/#new/' "$W/dl/old.json" > "$W/dl/new.json"; }
dl_old() { [ "$(cat "$W/dl/assets/table/sfx.jump.ogg")$(cat "$W/dl/assets/table/sfx.jump.m4a")" = OLDOGGOLDM4A ] && cmp -s "$W/dl/assets/assets.json" "$W/dl/old.json" && [ -z "$(ls -A "$W/dl/assets/table" | grep -v '^sfx.jump.ogg$' | grep -v '^sfx.jump.m4a$')" ] && [ -z "$(ls -A "$W/dl/assets" | grep -v '^table$' | grep -v '^assets.json$')" ]; }
dl_reset; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a)" \
  && [ "$(cat "$W/dl/assets/table/sfx.jump.ogg")$(cat "$W/dl/assets/table/sfx.jump.m4a")" = NEWOGGNEWM4A ] && grep -q '#new' "$W/dl/assets/assets.json" && [ -z "$(ls -A "$W/dl/assets/table" | grep -v -e '^sfx.jump.ogg$' -e '^sfx.jump.m4a$')" ] \
  && ok "deliver.mjs:兩個檔與 assets.json 一起換上,不留暫存 / 備份檔" || bad "deliver 正常" "$o $(ls -A "$W/dl/assets/table")"
dl_reset; rm "$W/dl/stage/table/sfx.jump.m4a"; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a)"; [ $? -eq 1 ] && dl_old && ok "deliver.mjs:stage 少一個音訊檔 → 結束碼 1,交付檔與 assets.json 不動" || bad "deliver 少檔" "$o"
for at in copy place; do dl_reset; o="$(DELIVER_TEST=1 DELIVER_FAIL_AT=$at D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a)"; [ $? -eq 1 ] && dl_old && ok "deliver.mjs:$at 階段失敗 → 已還原(舊檔、舊 assets.json、沒有殘留)" || bad "deliver 失敗還原 $at" "$o $(ls -A "$W/dl/assets/table")"; done
dl_reset; echo '{"version":1,"assets":[{"id":"sfx.jump","type":"sfx","group":"table","files":["table/sfx.jump.ogg","table/sfx.jump.m4a"],"durationSec":0.8,"source":"x","review":"pending"}]}' > "$W/dl/new.json"
o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a)"; [ $? -eq 2 ] && echo "$o" | grep -q '格式不通過' && dl_old && ok "deliver.mjs:新 assets.json 格式不通過 → 結束碼 2,什麼都不動" || bad "deliver 格式失敗" "$o"
dl_reset; o="$(DELIVER_TEST=1 DELIVER_FAIL_AT=validate D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a)"; [ $? -eq 1 ] && dl_old && ok "deliver.mjs:換檔後檢查失敗 → 全部還原" || bad "deliver 換檔後失敗" "$o"
dl_reset; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.ogg 2>&1)"; [ $? -eq 2 ] && dl_old && ok "deliver.mjs:同一個檔列兩次 → 結束碼 2,舊檔不動" || bad "deliver 重複" "$o"
dl_reset; cp "$W/sp/f1.png" "$W/dl/stage/table/other.png"; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/other.png 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '沒有任何項目的 files' && dl_old && ok "deliver.mjs:交付的檔沒列在新 assets.json → 結束碼 2" || bad "deliver 未列檔" "$o"
# 模擬換檔中途被砍:新 ogg 已換上、舊檔在備份、日誌 placing
dl_reset; mv "$W/dl/assets/table/sfx.jump.ogg" "$W/dl/assets/table/sfx.jump.ogg.deliver-9.bak"; printf 'NEWOGG' > "$W/dl/assets/table/sfx.jump.ogg"; printf 'NEWM4A' > "$W/dl/assets/table/sfx.jump.m4a.deliver-9"
echo '{"state":"placing","entries":[{"dest":"table/sfx.jump.ogg","tmp":"table/sfx.jump.ogg.deliver-9","bak":"table/sfx.jump.ogg.deliver-9.bak","placed":true},{"dest":"table/sfx.jump.m4a","tmp":"table/sfx.jump.m4a.deliver-9","bak":null,"placed":false}],"jsonTmp":"assets.json.deliver-9","jsonBak":"assets.json.deliver-9.bak","createdDirs":[]}' > "$W/dl/assets/.deliver-journal.json"
o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a 2>&1)"; rc=$?
o2="$(D --recover --assets "$W/dl/assets")"; [ $rc -eq 2 ] && echo "$o" | grep -q -- '--recover' && echo "$o2" | grep -q '"recovered":true' && dl_old && ok "deliver.mjs:上次中斷留下日誌 → 拒絕;--recover 依日誌把舊檔換回、清掉殘留" || bad "deliver recover" "$o | $o2 | $(ls -A "$W/dl/assets/table")"
dl_reset; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '沒有一起交付' && dl_old && ok "deliver.mjs:有變更的音訊項目只交付 .ogg → 結束碼 2(要和 .m4a 一起)" || bad "deliver 部分項目" "$o"
dl_reset; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg TABLE/sfx.jump.ogg 2>&1)"; [ $? -eq 2 ] && dl_old && ok "deliver.mjs:路徑只差大小寫也算重複" || bad "deliver 大小寫" "$o"
dl_reset; python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));a=d["assets"][0];d["assets"][0]={k:a[k] for k in reversed(list(a))};json.dump(d,open(sys.argv[2],"w"))' "$W/dl/old.json" "$W/dl/reorder.json"
python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));d["assets"].append({"id":"sfx.new","type":"sfx","group":"table","files":["table/sfx.new.ogg","table/sfx.new.m4a"],"durationSec":0.5,"lufs":-16,"source":"out/a/manifest.json#new","review":"pending"});json.dump(d,open(sys.argv[2],"w"))' "$W/dl/reorder.json" "$W/dl/add.json"
printf A > "$W/dl/stage/table/sfx.new.ogg"; printf B > "$W/dl/stage/table/sfx.new.m4a"
o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/add.json" table/sfx.new.ogg table/sfx.new.m4a)" && [ "$(cat "$W/dl/assets/table/sfx.jump.ogg")" = OLDOGG ] && ok "deliver.mjs:沒變的項目只是鍵順序不同,不算變更" || bad "deliver 鍵順序" "$o"
rm -rf "$W/dl1"; mkdir -p "$W/dl1/stage/shop" "$W/dl1/assets"; printf N > "$W/dl1/stage/shop/shop.x.ogg"; printf M > "$W/dl1/stage/shop/shop.x.m4a"
echo '{"version":1,"assets":[{"id":"shop.x","type":"sfx","group":"shop","files":["shop/shop.x.ogg","shop/shop.x.m4a"],"durationSec":0.5,"lufs":-16,"source":"out/a/manifest.json#x","review":"pending"}]}' > "$W/dl1/new.json"
for at in copy validate; do o="$(DELIVER_TEST=1 DELIVER_FAIL_AT=$at D --stage "$W/dl1/stage" --assets "$W/dl1/assets" --json "$W/dl1/new.json" shop/shop.x.ogg shop/shop.x.m4a)"; [ $? -eq 1 ] && [ -z "$(ls -A "$W/dl1/assets")" ] && ok "deliver.mjs:第一次交付、新 group,$at 失敗 → assets 目錄回到空的(沒留空資料夾、沒留 assets.json)" || bad "deliver 首次交付還原 $at" "$o $(ls -AR "$W/dl1/assets")"; done
dl_reset; echo '{"version":1,"assets":[]}' > "$W/dl/empty.json"; printf A > "$W/dl/stage/table/sfx.new.ogg"; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/empty.json" table/sfx.new.ogg 2>&1)"; [ $? -eq 2 ] && dl_old && ok "deliver.mjs:新 assets.json 少了既有項目 → 結束碼 2" || bad "deliver 掉項目" "$o"
dl_reset; printf '{"state":"pla' > "$W/dl/assets/.deliver-journal.json"; o="$(D --recover --assets "$W/dl/assets" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '讀不出來' && ok "deliver.mjs:日誌損壞時 --recover 回結束碼 1 並說明人工處理方式" || bad "deliver 日誌損壞" "$o"; rm -f "$W/dl/assets/.deliver-journal.json"
dl_reset; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/old.json" table/sfx.jump.ogg table/sfx.jump.m4a 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '沒有變更' && dl_old && ok "deliver.mjs:換檔但項目沒更新(source / review 沒改)→ 結束碼 2" || bad "deliver 未更新項目" "$o"
dl_reset; python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));d["assets"].append({"id":"legacy.bg","type":"sfx","group":"table","files":["table/legacy-bad-name.ogg","table/legacy-bad-name.m4a"],"durationSec":0.5,"lufs":-16,"source":"out/a/manifest.json#l","review":"approved"});json.dump(d,open(sys.argv[2],"w"))' "$W/dl/old.json" "$W/dl/assets/assets.json"; cp "$W/dl/assets/assets.json" "$W/dl/old.json"; sed 's/#old/#new/' "$W/dl/old.json" > "$W/dl/new.json"
o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" table/sfx.jump.ogg table/sfx.jump.m4a)" && echo "$o" | grep -q '舊項目不符合目前格式' && ok "deliver.mjs:沒動到的舊項目不符合格式 → 只警告、照常交付" || bad "deliver 舊項目格式" "$o"
dl_reset; python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));d["assets"].append({"id":"hero.run","type":"frames","group":"table","files":["table/hero.run.png"],"width":60,"height":80,"density":2,"anchor":[0.5,1],"frames":{"count":4,"fps":10,"frameWidth":120,"frameHeight":160,"columns":4},"source":"out/a/manifest.json#h","review":"pending"});json.dump(d,open(sys.argv[2],"w"))' "$W/dl/old.json" "$W/dl/sz.json"; cp "$W/sp/one.png" "$W/dl/stage/table/hero.run.png"
o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/sz.json" table/hero.run.png 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'stage 的檔案驗證不通過' && dl_old && ok "deliver.mjs:stage 的 PNG 尺寸和 assets.json 不符 → 交付前擋下,什麼都不換" || bad "deliver 尺寸" "$o"
dl_reset; echo null > "$W/dl/bad.json"; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/bad.json" table/sfx.jump.ogg 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '格式不對' && ok "deliver.mjs:--json 是 null → 結束碼 2" || bad "deliver null json" "$o"
dl_reset; o="$(D --stage "$W/dl/stage" --assets "$W/dl/assets" --json "$W/dl/new.json" ../escape.png 2>&1)"; [ $? -eq 2 ] && ok "deliver.mjs:相對路徑含 .. → 結束碼 2" || bad "deliver 路徑" "$o"
o="$(V assets "$W/v/assets.json" --root "$W/v")"; [ $? -eq 1 ] && echo "$o" | grep -q 'sfx.jump.m4a' && ok "schema:--root 檢查檔案存在(缺 m4a)" || bad "schema --root" "$o"
echo '{"version":1,"assets":[{"id":"ui.btn","type":"ui","group":"lobby","files":["lobby/ui.btn.png"],"width":200,"height":80,"density":2,"anchor":[0.5,0.5],"nineSlice":[20,20,20,20],"nineSlice1x":[20,20,20,20],"source":"out/x/manifest.json#b","review":"pending"},{"id":"bgm.a","type":"bgm","group":"lobby","files":["lobby/bgm.a.ogg"],"durationSec":60,"lufs":-18,"source":"out/x/manifest.json#a","review":"pending"},{"id":"sfx.z","type":"sfx","group":"lobby","files":["lobby/sfx.z.ogg","lobby/sfx.z.m4a"],"durationSec":1,"lufs":-16,"source":"out/x/manifest.json#z","review":"done"}]}' > "$W/v/a2.json"
o="$(V assets "$W/v/a2.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'nineSlice1x 應為 \[40,40,40,40\]' && echo "$o" | grep -q '.ogg 與 .m4a' && echo "$o" | grep -q 'review' && ok "schema:nineSlice1x = nineSlice × density、音訊雙格式、review 值" || bad "schema assets 錯誤" "$o"
echo '{"version":1,"assets":[{"id":"sfx.click","type":"sfx","group":"ui","files":["ui/sfx.click.ogg","ui/sfx.click.m4a"],"durationSec":0.15,"normalized":"peak","source":"out/x/manifest.json#c","review":"pending"},{"id":"sfx.b","type":"sfx","group":"ui","files":["ui/sfx.b.ogg","ui/sfx.b.m4a"],"durationSec":1,"source":"out/x/manifest.json#b","review":"pending"}]}' > "$W/v/a3.json"
o="$(V assets "$W/v/a3.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'assets\[1\]: 缺少 lufs' && ! echo "$o" | grep -q 'assets\[0\]' && ok "schema:短音效 normalized: peak 不需要 lufs,一般音訊仍必填" || bad "schema normalized" "$o"
echo '{"version":1,"design":{"width":10,"height":10},"needs":[{"id":"ui.x","type":"ui","group":"l","purpose":"x","width":10,"height":10,"nineSlice":20},{"id":"a.b","type":"sfx","group":"l","purpose":"x","durationSec":1}]}' > "$W/v/crash.json"
o="$(V needs "$W/v/crash.json" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '"ok":false' && echo "$o" | grep -q 'nineSlice: 應為 array' && ok "schema:型別錯誤只回報錯誤,不丟例外" || bad "schema 型別錯誤崩潰" "$o"
echo '{"version":1,"design":{"width":10,"height":10},"needs":[{"id":"a.b","group":"l","purpose":"x","width":10,"height":10}]}' > "$W/v/notype.json"
o="$(V needs "$W/v/notype.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '缺少 type' && ! echo "$o" | grep -q 'durationSec' && ok "schema:缺 type 只報缺 type,不疊出矛盾的錯誤" || bad "schema 缺 type" "$o"
for bad in '{"version":1,"design":{"width":10,"height":10},"needs":"oops"}' 'null' '[1,2]' '{"version":1,"design":{"width":10,"height":10},"needs":["x",3,null]}' \
  '{"version":1,"design":{"width":10,"height":10},"needs":[{"id":"a.b","type":"frames","group":"g","purpose":"p","width":10,"height":10,"frames":5}]}' \
  '{"version":1,"design":{"width":10,"height":10},"needs":[{"id":"a.b","type":"ui","group":"g","purpose":"p","width":10,"height":10,"nineSlice":"1,2,3,4","density":"2"}]}'; do
  echo "$bad" > "$W/v/t.json"; o="$(V needs "$W/v/t.json" 2>&1)"; rc=$?
  [ $rc -eq 1 ] && echo "$o" | grep -q '"ok":false' && ! echo "$o" | grep -q 'TypeError\|at ' || { bad "schema 型別錯誤不丟例外:$bad" "rc=$rc $o"; continue; }
done; ok "schema:needs / 根物件 / frames / nineSlice / density 型別錯誤都只回報錯誤(結束碼 1),不丟例外"
for bad in '{"version":1,"assets":"x"}' '{"version":1,"assets":[{"id":"a.b","type":"sfx","group":"g","files":"g/a.b.ogg","durationSec":1,"lufs":-16,"source":"out/x/manifest.json#a","review":"pending"}]}' \
  '{"version":1,"assets":[{"id":"a.b","type":"frames","group":"g","files":[1,2],"width":1,"height":1,"density":2,"anchor":[0.5,1],"frames":7,"source":"out/x/manifest.json#a","review":"pending"}]}'; do
  echo "$bad" > "$W/v/t.json"; o="$(V assets "$W/v/t.json" --root "$W/v" 2>&1)"; rc=$?
  [ $rc -eq 1 ] && echo "$o" | grep -q '"ok":false' || { bad "assets 型別錯誤不丟例外:$bad" "rc=$rc $o"; continue; }
done; ok "schema:assets / files / frames 型別錯誤(含 --root)都只回報錯誤"
node --input-type=module -e 'import { validate } from "'"$K"'/schemas/validate.mjs"; const e = validate("needs", { version: 1, design: { width: 1, height: 1 }, needs: [{ id: "a.b", type: "ui", group: "g", purpose: "p", width: 5, height: 5, nineSlice: 9 }] }); process.exit(Array.isArray(e) && e.length ? 0 : 1)' \
  && ok "schema:import 呼叫 validate() 遇型別錯誤回傳錯誤陣列,不丟例外" || bad "validate() import 型別錯誤" ""
echo '{"version":1,"assets":[{"id":"hero.run","type":"frames","group":"table","files":["table/hero.run.png"],"width":60,"height":80,"density":2,"anchor":[0.5,1],"frames":{"count":4,"fps":10,"frameWidth":100,"frameHeight":160,"columns":4},"source":"out/x/manifest.json#r","review":"pending"},{"id":"sfx.l","type":"sfx","group":"table","files":["table/sfx.l.ogg","table/sfx.l.m4a"],"durationSec":1,"lufs":-16,"loop":true,"source":"out/x/manifest.json#l","review":"pending"}]}' > "$W/v/fw.json"
o="$(V assets "$W/v/fw.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'frameWidth' && echo "$o" | grep -q 'assets\[1\]: 不可有 loop' && ok "schema:frames 尺寸要等於顯示 × density、音效不可有 loop" || bad "schema frames / sfx loop" "$o"
echo '{"version":1,"assets":[{"id":"hero.idle","type":"sprite","group":"table","files":["table/hero.run.png"],"width":60,"height":80,"density":2,"anchor":[0.5,1],"source":"out/x/manifest.json#r","review":"pending"},{"id":"hero.x","type":"sprite","group":"table","files":["table/hero.x.png"],"width":60,"height":80,"density":2,"anchor":[0.5,1],"constructor":1,"source":"out/x/manifest.json#x","review":"pending"}]}' > "$W/v/name.json"
o="$(V assets "$W/v/name.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '檔名' && echo "$o" | grep -q '未知欄位 constructor' && ok "schema:檔名要等於 id、prototype 名稱的欄位也算未知" || bad "schema 檔名 / prototype" "$o"
cp "$W/sp/one.png" "$W/v/table/hero.run.png"
o="$(V assets "$W/v/assets.json" --root "$W/v" 2>&1)"; echo "$o" | grep -q 'hero.run.png 實際 120×160,應為 480×160' && ok "schema --root:PNG 實際尺寸要等於 1x(sheet)" || bad "schema --root PNG 尺寸" "$o"

# 9. 角色動作(Codex)與角色語音(ElevenLabs)(2026-11-27,付費服務;測試用假 codex / 假 ElevenLabs,不花錢)
S() { node "$K/scripts/sprite.mjs" "$@"; }; A() { node "$K/scripts/actions.mjs" "$@"; }; VO() { node "$K/scripts/voice.mjs" "$@"; }
mkdir -p "$W/act"
GAK_SPRITE="$K/scripts/sprite.mjs" GAK_OUT="$W/act" node --input-type=module -e '
const { encodePng } = await import(process.env.GAK_SPRITE); const fs = await import("node:fs"); const OUT = process.env.GAK_OUT;
const mk = (w, h, f) => { const d = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, v = f(x, y); d[o] = v[0]; d[o + 1] = v[1]; d[o + 2] = v[2]; d[o + 3] = v[3]; } return { width: w, height: h, data: d }; };
const body = (x, y) => x >= 24 && x < 40 && y >= 16 && y < 80;
fs.writeFileSync(OUT + "/cut.png", encodePng(mk(64, 96, (x, y) => body(x, y) ? [200, 80, 40, 253] : x < 4 && y < 4 ? [0, 0, 0, 255] : [180, 180, 180, 10])));
fs.writeFileSync(OUT + "/white.png", encodePng(mk(64, 96, (x, y) => body(x, y) ? [30, 30, 30, 255] : [255, 255, 255, 255])));
fs.writeFileSync(OUT + "/touch.png", encodePng(mk(64, 96, (x, y) => x >= 24 && x < 40 && y >= 16 ? [200, 80, 40, 255] : [0, 0, 0, 0])));
'
o="$(S clean "$W/act/cut.png" --out "$W/act/c.png")" && GAK_SPRITE="$K/scripts/sprite.mjs" GAK_IN="$W/act/c.png" node --input-type=module -e '
const { decodePng } = await import(process.env.GAK_SPRITE); const i = decodePng((await import("node:fs")).readFileSync(process.env.GAK_IN)); const a = (x, y) => i.data[(y * 64 + x) * 4 + 3];
process.exit(a(30, 40) === 255 && a(1, 1) === 0 && a(55, 60) === 0 ? 0 : 1)' \
  && ok "sprite clean:人物 alpha 253 → 255、背景霧清掉、不相連的碎塊刪掉" || bad "sprite clean" "$o"
o="$(S clean "$W/act/white.png" --out "$W/act/x.png" 2>&1)"; [ $? -eq 2 ] && ok "sprite clean:沒有透明像素、沒加 --key-white → 結束碼 2" || bad "clean 不透明輸入" "$o"
o="$(S clean "$W/act/white.png" --key-white --out "$W/act/w.png")" && echo "$o" | grep -q '"ok":true' && ok "sprite clean --key-white:白底去背 + 自我檢查通過" || bad "clean --key-white" "$o"
o="$(S clean "$W/act/touch.png" --out "$W/act/t.png")"; [ $? -eq 1 ] && echo "$o" | grep -q '"touches":\["bottom"\]' && ok "sprite clean:碰邊 → 結束碼 1、touches 列出碰到的邊" || bad "clean touches" "$o"
o="$(S headshot "$W/act/c.png" --anchor 0.5,0.3,0.3 --size 64 --out "$W/act/av.png")" && echo "$o" | grep -q '"width":64,"height":64' && ok "sprite headshot:依 anchor 裁方形頭像" || bad "headshot" "$o"
# actions.mjs(假 codex)
export CODEX_EXE="$K/tests/fake-codex.mjs" CODEX_HOME="$W/codexhome" FAKE_CODEX_LOG="$W/codex.log"; mkdir -p "$CODEX_HOME"; : > "$FAKE_CODEX_LOG"
AD="$W/act/art/characters/fox/actions"; O="$W/act/art/out/20261127-actions-fox"; BG="$W/act/budget/r1/budget.json"; mkdir -p "$AD"; cp "$W/act/c.png" "$AD/base.png"
echo '{"id":"fox","name":"Mr. Fox","pronoun":"she","base":"characters/fox/actions/base.png","style":"2D cartoon","features":"big brown eyes","outfit":"green waistcoat","anchor":{"x":0.5,"y":0.3,"h":0.3}}' > "$AD/actions.json"
o="$(A prompt --config "$AD/actions.json" --action happy)" && echo "$o" | grep -q 'in front of her chest' && echo "$o" | grep -q 'model sheet for Mr. Fox' && ok "actions prompt:代名詞依 pronoun 代入(she → her)、鎖定句帶角色特徵" || bad "actions prompt" "$o"
o="$(OPENAI_API_KEY=sk-should-not-pass ELEVENLABS_API_KEY=el-should-not-pass GH_TOKEN=gh-should-not-pass A gen --config "$AD/actions.json" --action happy --out-dir "$O" --budget "$BG" --limit 3 --run t-1)" && [ -e "$O/happy-1.png" ] && echo "$o" | grep -q '"thread_cleaned":true' \
  && [ -z "$(ls -A "$CODEX_HOME/generated_images" 2>/dev/null)" ] && tail -1 "$FAKE_CODEX_LOG" | grep -q '"hasOpenAIKey":false' && tail -1 "$FAKE_CODEX_LOG" | grep -q '"hasElevenKey":false,"hasOtherToken":false' && tail -1 "$FAKE_CODEX_LOG" | grep -q '"-s","read-only"' && grep -q '"used": 1' "$BG" \
  && ok "actions gen:Codex 出圖 → 抄出、刪掉 thread 目錄、子程序只拿白名單環境變數(沒有 OPENAI / ElevenLabs 金鑰、其他 token)、唯讀沙箱、累計 1 張" || bad "actions gen" "$o $(tail -1 "$FAKE_CODEX_LOG")"
o="$(A gen --config "$AD/actions.json" --action happy --out-dir "$O" --budget "$BG" --limit 3 --run t-1)" && [ -e "$O/happy-2.png" ] && ok "actions gen:同一個動作再出 → 往上編號(happy-2),不覆蓋" || bad "actions 編號" "$o"
o="$(HOME="$W/realhome" A gen --config "$AD/actions.json" --action happy --out-dir "$O" --budget "$BG" --limit 3 --run t-1)"; node $K/scripts/comfy.mjs scrub-check "$W/act/art" --paths >/dev/null && ! grep -q "$W" "$O/manifest.json" && ok "actions manifest:不記本機絕對路徑(scrub-check --paths 通過)" || bad "manifest 路徑" "$(grep -n 'Users\|home' "$O/manifest.json" | head -3)"
n0=$(wc -l < "$FAKE_CODEX_LOG")
o="$(A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BG" --limit 3 --run t-1 2>&1)"; rc=$?
[ $rc -eq 6 ] && [ "$(wc -l < "$FAKE_CODEX_LOG")" -eq "$n0" ] && [ ! -e "$O/sad-1.png" ] && ok "actions gen:超過張數上限 → 結束碼 6,沒有呼叫 codex" || bad "actions 張數上限" "rc=$rc $o"
o="$(FAKE_CODEX_LOGIN=apikey A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$W/act/budget/r2/budget.json" --limit 5 --run t-2 2>&1)"; rc=$?
[ $rc -eq 2 ] && echo "$o" | grep -q ChatGPT && [ ! -e "$W/act/budget/r2/budget.json" ] && ok "actions gen:codex 用 API key 登入 → 結束碼 2,不送出、不記用量" || bad "actions apikey" "rc=$rc $o"
BG3="$W/act/budget/r3/budget.json"
o="$(FAKE_CODEX_MODE=violation A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BG3" --limit 5 --run t-3 2>&1)"; rc=$?
[ $rc -eq 7 ] && [ ! -e "$O/sad-1.png" ] && echo "$o" | grep -q command_execution && [ -z "$(ls -A "$CODEX_HOME/generated_images" 2>/dev/null)" ] && grep -q '"used": 1' "$BG3" \
  && ! grep -rq FAKELEAK "$W/act/art" && ! echo "$o" | grep -q FAKELEAK \
  && ok "actions gen:Codex 執行了指令(白名單以外)→ 結束碼 7、不採用、仍刪 thread、算 1 張、指令輸出(含金鑰)不進 manifest 與輸出" || bad "actions violation" "rc=$rc $o"
o="$(FAKE_CODEX_MODE=noimage A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BG3" --limit 5 --run t-3 2>&1)"; rc=$?
[ $rc -eq 3 ] && echo "$o" | grep -q '"quota":true' && grep -q '"used": 2' "$BG3" && ok "actions gen:沒出圖(額度上限)→ 結束碼 3、quota:true、算 1 張" || bad "actions noimage" "rc=$rc $o"
o="$(FAKE_CODEX_MODE=badthread A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BG3" --limit 5 --run t-3 2>&1)"; rc=$?
[ $rc -eq 3 ] && [ -d "$CODEX_HOME/generated_images/not-a-uuid" ] && echo "$o" | grep -q '"thread_cleaned":false' && ok "actions gen:thread id 不是 UUID → 不刪、不採用(結束碼 3)" || bad "actions badthread" "rc=$rc $o"
rm -rf "$CODEX_HOME/generated_images/not-a-uuid"
t0=$(date +%s); o="$(FAKE_CODEX_MODE=slow A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BG3" --limit 5 --run t-3 --timeout 2 2>&1)"; rc=$?; t1=$(date +%s)
sleep 1; [ $rc -eq 4 ] && [ $((t1 - t0)) -lt 15 ] && ! pgrep -f "fake-codex.mjs exec" >/dev/null && ok "actions gen:逾時 → 殺整個程序群組、結束碼 4" || bad "actions 逾時" "rc=$rc $((t1 - t0))s $o"
o="$(FAKE_CODEX_MODE=todolist A gen --config "$AD/actions.json" --action idle2 --out-dir "$O" --budget "$W/act/budget/r4/b.json" --limit 5 --run t-4)" && [ -s "$O/idle2-1.png" ] && ok "actions gen:todo_list 這類非工具 item 不算違規" || bad "actions todo_list" "$o"
o="$(FAKE_CODEX_MODE=exitearly A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$W/act/budget/r5/b.json" --limit 5 --run t-5 2>&1)"; rc=$?
[ $rc -eq 3 ] && [ ! -e "$O/sad-1.png" ] && ok "actions gen:codex 沒讀提示詞就結束 → 不當掉(EPIPE 已處理)、結束碼 3、不留佔位檔" || bad "actions EPIPE" "rc=$rc $o"
o="$(S headshot "$W/act/c.png" --anchor 0.5,0.3,0.3 --zoom 1,2 --out "$W/act/avx.png" 2>&1)"; [ $? -eq 2 ] && ok "sprite headshot:--zoom 不是數字 → 結束碼 2" || bad "headshot zoom" "$o"
o="$(A sheet --out "$W/act/s0.png" --cols 0 "$AD/base.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '正整數' && ok "actions sheet --cols 0 → 用法錯誤(結束碼 2)" || bad "sheet cols 0" "$o"
[ ! -e "$O/sad-1.png" ] && ok "actions gen:沒出圖時檔名佔位檔已刪" || bad "佔位檔殘留" "$(ls -la "$O" | head)"
BP="$W/act/budget/par/b.json"; ( A gen --config "$AD/actions.json" --action nervous --out-dir "$O" --budget "$BP" --limit 1 --run t-p >/dev/null 2>&1; echo $? > "$W/act/p1" ) & PA=$!; ( A gen --config "$AD/actions.json" --action nervous --out-dir "$O" --budget "$BP" --limit 1 --run t-p >/dev/null 2>&1; echo $? > "$W/act/p2" ) & PB=$!; wait $PA $PB   # 只等這兩個(不帶參數的 wait 會連背景的假伺服器一起等)
[ "$(cat "$W/act/p1" "$W/act/p2" | sort | tr '\n' ' ')" = "0 6 " ] && grep -q '"used": 1' "$BP" && [ ! -e "$BP.lock" ] && ok "budget:兩個 gen 同時跑、上限 1 → 只有一個送出(檔案鎖),另一個結束碼 6" || bad "budget 平行" "$(cat "$W/act/p1" "$W/act/p2") $(cat "$BP")"
BS="$W/act/budget/stale/b.json"; mkdir -p "$(dirname "$BS")"; echo x > "$BS.lock"; touch -t 202001010000 "$BS.lock"
o="$(A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BS" --limit 5 --run t-s 2>&1)"; rc=$?; [ $rc -eq 6 ] && echo "$o" | grep -q '手動刪除' && [ -e "$BS.lock" ] && ok "budget:鎖超過 30 秒 → 不自動刪、結束碼 6、請人確認" || bad "budget 舊鎖" "rc=$rc $o"
( A gen --config "$AD/actions.json" --action idle2 --out-dir "$O" --budget "$W/act/budget/pm/b.json" --limit 5 --run t-pm >/dev/null 2>&1 ) & PA=$!; ( A gen --config "$AD/actions.json" --action idle2 --out-dir "$O" --budget "$W/act/budget/pm/b.json" --limit 5 --run t-pm >/dev/null 2>&1 ) & PB=$!; wait $PA $PB
[ "$(grep -c '"run": "t-pm"' "$O/manifest.json")" -eq 2 ] && ok "manifest:兩個 gen 同時寫同一份 manifest,兩筆都在(加鎖 + 改名)" || bad "manifest 平行" "$(grep -c t-pm "$O/manifest.json")"
o="$(A gen --config "$AD/actions.json" --action sad --out-dir "$O" --budget "$BG" --limit 24 --run t-1 2>&1)"; [ $? -eq 6 ] && echo "$o" | grep -q '上限不能改' && ok "budget:同一個累計檔換更大的 --limit → 結束碼 6(上限不能中途放寬)" || bad "budget 改上限" "$o"
echo 'see https://example.com/home/page and ~/.codex/generated_images' > "$O/notes.md"; node $K/scripts/comfy.mjs scrub-check "$W/act/art" --paths >/dev/null && ok "scrub-check --paths:網址裡的 /home/、已遮蔽的 ~/.codex/generated_images 不誤報" || bad "scrub 誤報" "$(node $K/scripts/comfy.mjs scrub-check "$W/act/art" --paths | head -3)"; rm "$O/notes.md"
( FAKE_CODEX_MODE=slow A gen --config "$AD/actions.json" --action discard --out-dir "$O" --budget "$W/act/budget/sig/b.json" --limit 5 --run t-sig >/dev/null 2>&1 ) & PS=$!; sleep 2; pkill -TERM -f 'actions.mjs gen .*--run t-sig'; wait $PS 2>/dev/null
sleep 1; [ ! -e "$O/discard-1.png" ] && ! pgrep -f 'fake-codex.mjs exec' >/dev/null && ok "actions gen:被 SIGTERM 中止 → 不留佔位檔、codex 一起結束" || bad "actions SIGTERM" "$(ls -la "$O" | grep discard)"
o="$(A masks --config "$AD/actions.json" --image "$O/happy-1.png" --out "$O/masks.png")" && [ -e "$O/masks.png" ] && ok "actions masks:anchor 預覽" || bad "actions masks" "$o"
o="$(A sheet --out "$AD/sheet.png" "$AD/base.png" "$O/happy-1.png" "$O/happy-2.png")" && echo "$o" | grep -q '"columns":2,"rows":2' && ok "actions sheet:候選對照表" || bad "actions sheet" "$o"
node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.base="/Users/x/ref.png";require("fs").writeFileSync(process.argv[2],JSON.stringify(j))' "$AD/actions.json" "$W/act/abs.json"
o="$(A prompt --config "$W/act/abs.json" --art "$W/act/art" --action happy 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '相對 art/' && ok "actions:base 是本機絕對路徑 → 結束碼 2" || bad "actions base 絕對路徑" "$o"
unset CODEX_EXE CODEX_HOME FAKE_CODEX_LOG
# 語音(假 ElevenLabs)
if [ -z "$(node "$K/scripts/audio.mjs" tools 2>/dev/null | grep '"ok":true')" ]; then skip "角色語音(沒有 ffmpeg / libopus / aac)"; else
  EP=$((PORT - 5300)); node "$K/tests/fake-elevenlabs.mjs" "$EP" "$W/el.log" > "$W/el.out" 2>&1 & PID2=$!
  for i in $(seq 1 50); do grep -q listening "$W/el.out" 2>/dev/null && break; sleep 0.1; done
  mkdir -p "$HOME/.elevenlabs"; echo 'ELEVENLABS_API_KEY=sk_REALKEY_must_not_be_used' > "$HOME/.elevenlabs/.env"
  export ELEVENLABS_API_URL="http://127.0.0.1:$EP"
  VD="$W/act/art/characters/fox"; VB="$W/act/budget/v1/budget.json"; PT="$(printf 'Good evening, everyone! [playfully] Shall we have a fun game tonight? I promise to play fair, mostly. Ha ha!')"
  node -e 'require("fs").writeFileSync(process.argv[1],JSON.stringify({id:"fox",design:"A cheerful young man, warm tenor",design_source:"開朗",preview_text:process.argv[2],voice_name:"test Fox"}))' "$VD/voice.json" "$PT"
  o="$(ELEVENLABS_API_URL=https://evil.example VO design --voice "$VD/voice.json" --out-dir "$W/x" --budget "$VB" --limit 2000 --run v-1 2>&1)"; [ $? -eq 2 ] && ok "voice:ELEVENLABS_API_URL 不是 127.0.0.1 → 結束碼 2" || bad "voice URL 白名單" "$o"
  o="$(VO design --voice "$VD/voice.json" --out-dir "$W/act/art/out/v" --budget "$VB" --limit 2000 --run v-1)" && echo "$o" | grep -q '"n":3' && [ -e "$W/act/art/out/v/candidate-3.m4a" ] \
    && grep -q "\"used\": ${#PT}" "$VB" && ! grep -q REALKEY "$W/el.log" && grep -q '"key":"test-key-not-real"' "$W/el.log" && echo "$o" | grep -q '"key_scan":{"found":false' \
    && ok "voice design:3 個候選(--type voice 正規化)、字元累計 = preview_text 長度、測試模式不讀真金鑰、金鑰掃描無" || bad "voice design" "$o"
  node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.preview_text="too short";require("fs").writeFileSync(process.argv[2],JSON.stringify(j))' "$VD/voice.json" "$W/act/vshort.json"
  n0=$(wc -l < "$W/el.log"); o="$(VO design --voice "$W/act/vshort.json" --out-dir "$W/x" --budget "$W/act/budget/v9/b.json" --limit 2000 --run v-9 2>&1)"; [ $? -eq 2 ] && [ "$(wc -l < "$W/el.log")" -eq "$n0" ] && ok "voice design:preview_text 不在 100–1000 字元 → 結束碼 2,沒有送出" || bad "voice preview 長度" "$o"
  o="$(VO pick --voice "$VD/voice.json" --n 2)" && grep -q '"voice_id": "voice-gen-2"' "$VD/voice.json" && ok "voice pick:候選建成正式 voice,voice_id 寫回" || bad "voice pick" "$o"
  o="$(VO pick --voice "$VD/voice.json" --n 1 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q repick && grep -q '"voice_id": "voice-gen-2"' "$VD/voice.json" && ok "voice pick:已選定沒加 --repick → 結束碼 2,不換" || bad "voice repick 保護" "$o"
  o="$(VO design --voice "$VD/voice.json" --out-dir "$W/act/art/out/v" --budget "$VB" --limit 2000 --run v-1 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q redesign && ok "voice design:已選定音色沒加 --redesign → 結束碼 2" || bad "voice redesign 保護" "$o"
  echo '{"greet":"[cheerfully] Hello there!","win":"I win!"}' > "$W/act/lines.json"
  o="$(VO plan --voice "$VD/voice.json" --lines "$W/act/lines.json")" && echo "$o" | grep -q '"first_chars":31' && echo "$o" | grep -q '"max_chars":93' && ok "voice plan:首次字元與含重錄最多字元(× 3)" || bad "voice plan" "$o"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/lines.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$VB" --limit 2000 --run v-1)" && echo "$o" | grep -q '"recorded":2' \
    && grep -q '"text":"\[cheerfully\] Hello there!"' "$W/el.log" && [ -e "$W/act/art/voice/fox/greet.m4a" ] && [ -e "$W/act/art/out/v/raw/greet.mp3" ] && ok "voice lines:2 句、情緒標記保留送出、原檔在 raw/" || bad "voice lines" "$o"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/lines.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$VB" --limit 2000 --run v-1)" && echo "$o" | grep -q '"recorded":0,"skipped":2' && ok "voice lines:沒改的不重錄" || bad "voice 增量" "$o"
  echo '{"greet":"[cheerfully] Hello there!","win":"I win again!"}' > "$W/act/lines.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/lines.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$VB" --limit 2000 --run v-1)" && echo "$o" | grep -q '"recorded":1,"skipped":1' && ok "voice lines:只重錄改過的那句" || bad "voice 改一句" "$o"
  o="$(VO status --voice "$VD/voice.json" --lines "$W/act/lines.json" --out "$W/act/art/voice/fox")" && echo "$o" | grep -q '"outdated":\[\]' && ok "voice status:雜湊一致、檔案都在" || bad "voice status" "$o"
  echo '{"yes":"SHORT yes"}' > "$W/act/ls.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/ls.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/vs/b.json" --limit 500 --run v-s)" && echo "$o" | grep -q '"recorded":1' && ok "voice lines:短於 0.4 秒的台詞(峰值正規化)check 通過、不重錄" || bad "voice 短台詞" "$o"
  echo '{"long":"LONG line"}' > "$W/act/ll.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/ll.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/vl/b.json" --limit 500 --run v-l)"; rc=$?
  [ $rc -eq 1 ] && [ "$(grep -c '"key": "long"' "$W/act/art/out/v/manifest.json")" -eq 1 ] && [ ! -e "$W/act/art/voice/fox/long.ogg" ] && ok "voice lines:超過 15 秒 → 不重錄(請拆句)、不放進成品" || bad "voice 太長" "rc=$rc $o"
  s0=$(shasum "$W/act/art/voice/fox/win.ogg" | cut -c1-40); echo '{"win":"SILENT now"}' > "$W/act/lw.json"
  VO lines --voice "$VD/voice.json" --lines "$W/act/lw.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/vw/b.json" --limit 500 --run v-w >/dev/null 2>&1
  [ "$(shasum "$W/act/art/voice/fox/win.ogg" | cut -c1-40)" = "$s0" ] && ok "voice lines:重錄全部失敗 → 原本好的錄音不被蓋掉" || bad "voice 覆蓋好錄音" "$s0"
  echo '{"lose":"SILENT"}' > "$W/act/l2.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/l2.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$VB" --limit 2000 --run v-1)"; rc=$?
  [ $rc -eq 1 ] && [ "$(grep -c '"key": "lose"' "$W/act/art/out/v/manifest.json")" -eq 3 ] && ok "voice lines:靜音換 seed 重錄,最多 2 次,仍不過 → 結束碼 1" || bad "voice 重錄上限" "rc=$rc $o"
  echo '{"a1":"one two three four","a2":"five six seven"}' > "$W/act/l3.json"; VB2="$W/act/budget/v2/budget.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/l3.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$VB2" --limit 25 --run v-2 2>&1)"; rc=$?
  [ $rc -eq 6 ] && [ -e "$W/act/art/voice/fox/a1.ogg" ] && [ ! -e "$W/act/art/voice/fox/a2.ogg" ] && grep -q '"used": 18' "$VB2" && ok "voice lines:下一句會超過字元上限 → 不送、結束碼 6,已完成的保留" || bad "voice 字元上限" "rc=$rc $o"
  for t in 'QUOTA:4' 'AUTH:5'; do echo "{\"q\":\"${t%%:*} line\"}" > "$W/act/l4.json"
    o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/l4.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/v3$t/b.json" --limit 500 --run v-3 2>&1)"; rc=$?
    [ $rc -eq "${t##*:}" ] && ok "voice:${t%%:*} → 結束碼 ${t##*:}" || bad "voice ${t%%:*}" "rc=$rc $o"; done
  echo '{"r1":"REJECT me","r2":"fine line"}' > "$W/act/lr.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/lr.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/vr/b.json" --limit 500 --run v-r)"; rc=$?
  [ $rc -eq 1 ] && echo "$o" | grep -q '"recorded":1' && echo "$o" | grep -q '"key":"r1"' && ok "voice lines:一句被拒(400)→ 只記這句失敗,其他句照錄" || bad "voice 400 單句" "rc=$rc $o"
  o="$(A prompt --config "$AD/actions.json" --action '../x' 2>&1)"; [ $? -eq 2 ] && ok "actions:動作名稱不合規(../x)→ 結束碼 2" || bad "action 名稱" "$o"
  echo '{"b":"BUSY line"}' > "$W/act/l5.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/l5.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/v5/b.json" --limit 500 --run v-5)" && echo "$o" | grep -q '"recorded":1' && grep -q '"used": 9' "$W/act/budget/v5/b.json" && ok "voice:429 → 看 retry-after 重試後成功;429 那次不計費、退回字元" || bad "voice 429" "$o $(grep used "$W/act/budget/v5/b.json")"
  node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.voice_name="LIMIT";delete j.voice_id;require("fs").writeFileSync(process.argv[2],JSON.stringify(j))' "$VD/voice.json" "$W/act/vlimit.json"
  o="$(VO pick --voice "$W/act/vlimit.json" --n 1 2>&1)"; [ $? -eq 8 ] && ok "voice pick:帳號 voice 名額已滿 → 結束碼 8" || bad "voice limit" "$o"
  echo '{"d1":"deadline one"}' > "$W/act/ld.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/ld.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/vd/b.json" --limit 500 --run v-d --max-seconds 60 2>&1)"; rc=$?
  [ $rc -eq 2 ] && echo "$o" | grep -q '至少 120' && [ ! -e "$W/act/budget/vd/b.json" ] && ok "voice lines:--max-seconds < 120 → 結束碼 2(不會一句都錄不到又叫人一直重跑)" || bad "voice 時限下限" "rc=$rc $o"
  node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.voice_name="FIVEXX";delete j.voice_id;require("fs").writeFileSync(process.argv[2],JSON.stringify(j))' "$VD/voice.json" "$W/act/v5xx.json"
  n0=$(grep -c '"/v1/text-to-voice"' "$W/el.log"); o="$(VO pick --voice "$W/act/v5xx.json" --n 1 2>&1)"; rc=$?
  [ $rc -eq 3 ] && [ $(( $(grep -c '"/v1/text-to-voice"' "$W/el.log") - n0 )) -eq 1 ] && ok "voice pick:5xx 不重送(建立 voice 不是冪等,避免重複建立付費 voice)" || bad "voice pick 不重送" "rc=$rc $o"
  echo '{"m1":"one","m2":"two","m3":"three"}' > "$W/act/lm.json"
  o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/lm.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/art/out/v" --budget "$W/act/budget/vm/b.json" --limit 500 --run v-m --max 2)" && echo "$o" | grep -q '"recorded":2' && echo "$o" | grep -q '"deferred":1' && ok "voice lines --max 2:只錄前 2 句、其餘 deferred" || bad "voice --max" "$o"
  echo '{"../x":"hi"}' > "$W/act/bad.json"; o="$(VO lines --voice "$VD/voice.json" --lines "$W/act/bad.json" --out "$W/act/art/voice/fox" --raw-dir "$W/act/out/vbad" --budget "$W/act/budget/v6/b.json" --limit 99 --run v-6 2>&1)"; [ $? -eq 2 ] && [ ! -e "$W/act/out/vbad" ] && ok "voice lines:key 不合規 → 整批結束碼 2,不送任何一句" || bad "voice key 檢查" "$o"
  o="$(VO design --voice "$VD/voice.json" --out-dir "$W/act/art/out/v" --budget "$W/act/budget/v7/b.json" --limit 2000 --run v-7 --redesign)" && grep -q '"prev_voice_id": "voice-gen-2"' "$VD/voice.json" && ! grep -q '"voice_id"' <(node -e 'const j=require(process.argv[1]);console.log(JSON.stringify({voice_id:j.voice_id}))' "$VD/voice.json" | grep -v undefined) && ok "voice design --redesign:新候選有了才取消舊選定(留 prev_voice_id)" || bad "voice redesign" "$o"
  mkdir -p "$W/act/art/characters/wolf"
  node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.design="LONGPREVIEW BADPREVIEW warm voice";delete j.voice_id;delete j.candidates_for;require("fs").writeFileSync(process.argv[2],JSON.stringify(j))' "$VD/voice.json" "$W/act/art/characters/wolf/voice.json"
  o="$(VO design --voice "$W/act/art/characters/wolf/voice.json" --out-dir "$W/act/art/out/vlong" --budget "$W/act/budget/vlong/b.json" --limit 2000 --run v-lg)" && node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1]));process.exit(j.candidates.length===2&&j.candidates.every(c=>c.check==="ok")?0:1)' "$W/act/art/characters/wolf/voice.json" \
    && ok "voice design:20 秒試聽候選 check 通過(上限 60 秒);缺欄位的 preview 略過,其餘照存" || bad "voice design 長試聽 / 壞 preview" "$o $(node -e 'console.log(JSON.stringify(require(process.argv[1]).candidates))' "$W/act/art/characters/wolf/voice.json")"
  echo 'leak test-key-not-real' > "$W/act/art/out/leak.txt"; o="$(VO scan --art "$W/act/art")"; rc=$?
  o2="$(VO design --voice "$VD/voice.json" --out-dir "$W/act/art/out/v" --budget "$W/act/budget/v8/b.json" --limit 2000 --run v-8 --redesign)"; rc2=$?; rm "$W/act/art/out/leak.txt"
  [ $rc2 -eq 1 ] && echo "$o2" | grep -q '"key_scan":{"found":true' && ok "voice design:金鑰掃描找到 → 結束碼 1(不是 0)" || bad "key_scan 結束碼" "rc=$rc2 $o2"
  [ $rc -eq 1 ] && echo "$o" | grep -q '"found":true' && ! echo "$o" | grep -q 'test-key-not-real' && ok "voice scan:金鑰出現在 art/ → 列檔名、不印金鑰、結束碼 1" || bad "voice scan" "$o"
  node $K/scripts/comfy.mjs scrub-check "$W/act/art" --paths >/dev/null && ok "語音 / 動作產出不含本機絕對路徑(scrub-check --paths)" || bad "語音路徑" "$(node $K/scripts/comfy.mjs scrub-check "$W/act/art" --paths | head -3)"
  kill $PID2 2>/dev/null; wait $PID2 2>/dev/null; PID2=""; unset ELEVENLABS_API_URL
fi

# 10. 素材改風格(2026-12-01):inventory(本機 Chrome + 假老虎機頁)、restyle.mjs(假 codex)、validate plan、sprite slices、assets stretchTo
R() { node "$K/scripts/restyle.mjs" "$@"; }; V() { node "$K/schemas/validate.mjs" "$@"; }; S() { node "$K/scripts/sprite.mjs" "$@"; }
jq_() { node -e 'const j=JSON.parse(require("fs").readFileSync(0,"utf8"));const v=(new Function("j","return ("+process.argv[1]+")"))(j);console.log(typeof v==="object"?JSON.stringify(v):v)' "$1"; }
RW="$W/rs"; RA="$RW/art"; RO="$RA/out/20261201-restyle"; RB="$RA/restyle/budget.json"; mkdir -p "$RA/restyle"
SPORT=$((PORT - 6100)); node "$K/tests/fake-slot.mjs" "$SPORT" "$W/slot.log" > "$W/slot.out" 2>&1 & PID3=$!
for _ in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$SPORT/slot/" && break; sleep 0.1; done
CH="${CHROME_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
INV="$RW/inv/inventory.json"
nochrome() { ! pgrep -f "user-data-dir=$RW/" >/dev/null; }
if [ -x "$CH" ]; then
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/slot/" --out "$RW/inv" --wait 6 --click 100,100)"; rc=$?; INVO="$o"
  [ $rc -eq 0 ] && [ -s "$RW/inv/shot-1.png" ] && [ -s "$RW/inv/shot-2.png" ] && [ -s "$RW/inv/shot-3.png" ] && [ ! -e "$RW/inv/chrome" ] && nochrome \
    && ok "inventory:載入、3 張截圖、結束後 Chrome 關掉且拋棄式 profile 已刪" || bad "inventory 基本" "rc=$rc $o"
  [ "$(jq_ 'j.images.map(i=>i.url.split("/").pop()+":"+i.format+":"+i.width+"x"+i.height).sort().join(",")' < "$INV")" = "after_click.png:png:20x20,bg_dragon_palace.png:png:160x90,hero.png:png:48x24,lantern.jpg:jpeg:70x50,spark.gif:gif:1x1,sym:png:8x8,sym:png:8x8,sym_avif.avif:avif:24x16,symbols.png:png:64x32,ui_panel.png:png:300x100,ui_spin_btn.png:png:64x64,ui_turbo.png:png:48x48" ] \
    && ! grep -q 'v=3' "$INV" && [ "$(jq_ 'j.images.every(i=>/^[0-9a-f]{64}$/.test(i.sha256)&&i.bytes>0&&i.mime.startsWith("image/"))' < "$INV")" = true ] \
    && ok "inventory:圖片回應(PNG / JPEG / GIF 檔頭寬高、sha256、MIME、路徑去 query);點擊 (100,100) 後才載入的圖也有(--click 有效)" || bad "inventory 圖片" "$(jq_ 'j.images' < "$INV")"
  t0=$(date +%s); o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/slot/" --out "$RW/invc" --wait 2 --click 1230,40@4 --click 1230,40)"; rc=$?; t1=$(date +%s)
  [ $rc -eq 0 ] && [ $((t1 - t0)) -ge 8 ] && [ "$(jq_ 'JSON.stringify(j.clicks)' < "$RW/invc/inventory.json")" = '[[1230,40,4],[1230,40,1]]' ] && ok "inventory --click x,y@秒:點完等指定秒數再點下一個(預設 1 秒),inventory.json 記點擊與等待" || bad "inventory click@" "rc=$rc $((t1 - t0))s $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/slot/" --out "$RW/invc2" --click 1,1@99 2>&1)"; [ $? -eq 2 ] && ok "inventory --click 的 @秒 超過 60 → 結束碼 2" || bad "inventory click@ 範圍" "$o"
  [ "$(jq_ 'j.atlases.map(a=>a.kind+":"+a.frames.map(f=>f.name+"="+f.width+"x"+f.height+(f.sha256?"#":"")).join("|")).join(",")' < "$INV")" = "texturepacker:dragon_gold.png=32x32#|sym_PearlHigh.png=40x40#,spine:tiger_claw=24x24#|phoenixFeather=24x24" ] \
    && ok "inventory:圖集(TexturePacker hash frames 用 sourceSize、Spine .atlas region;frame 像素雜湊,rotated 不算)" || bad "inventory 圖集" "$(jq_ 'j.atlases' < "$INV")"
  [ "$(jq_ 'j.viewports.map(v=>v.width+":"+v.canvas.width+"x"+v.canvas.height+"/"+v.canvas.clientWidth+"/"+v.devicePixelRatio).join(",")+":"+j.adaptive_canvas' < "$INV")" = "1280:1280x720/1280/1,1920:1280x720/1920/1:false" ] \
    && ok "inventory:兩種視窗各記主 canvas 屬性寬高 / clientWidth / DPR,固定屬性 → adaptive_canvas false" || bad "inventory canvas" "$(jq_ 'j.viewports' < "$INV")"
  px() { node --input-type=module -e "const { decodePng } = await import(process.argv[1] + '/scripts/sprite.mjs'); const fs = await import('node:fs'); const i = decodePng(fs.readFileSync(process.argv[2])); const o = (Number(process.argv[4]) * i.width + Number(process.argv[3])) * 4; console.log([...i.data.subarray(o, o + 3)].join(','))" "$K" "$@"; }
  [ "$(px "$RW/inv/shot-3.png" 400 260)" = "255,0,0" ] && [ "$(px "$RW/inv/shot-3.png" 1184 624)" = "40,180,60" ] && [ "$(px "$RW/inv/shot-3.png" 100 100)" = "250,250,0" ] && [ "$(px "$RW/inv/shot-3.png" 700 100)" = "30,60,90" ] \
    && ok "fake-slot:素材真的畫在 canvas 上(截圖看得到背景、圖集 frame、按鈕、點擊後的圖)" || bad "fake-slot 截圖內容" "$(px "$RW/inv/shot-3.png" 400 260) $(px "$RW/inv/shot-3.png" 1184 624) $(px "$RW/inv/shot-3.png" 100 100) $(px "$RW/inv/shot-3.png" 700 100)"
  [ "$(jq_ 'j.animations.map(a=>a.kind+":"+a.animations.map(x=>x.name+"="+(x.seconds??x.frames)+(x.win_like?"*":"")).join("|")).sort().join(",")' < "$INV")" = "sequence:pearl_win=3*,spine:tiger_claw_win=1.2*|idle=2" ] && echo "$INVO" | grep -q '"win_like":2' \
    && ok "inventory:動畫設定(Spine skeleton JSON 的動畫名稱與秒數、Pixi spritesheet animations 的格數;像中獎演出的標 win_like)" || bad "inventory 動畫" "$(jq_ 'j.animations' < "$INV") $INVO"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/adaptive/" --out "$RW/inv2" --wait 3)"; rc=$?
  [ $rc -eq 0 ] && [ "$(jq_ 'j.adaptive_canvas+":"+j.atlases[0].frames[0].name' < "$RW/inv2/inventory.json")" = "true:btn_koi.png" ] && [ ! -e "$RW/inv2/chrome" ] \
    && ok "inventory:自適應 canvas(兩種視窗屬性尺寸不同)→ adaptive_canvas true;TexturePacker array frames" || bad "inventory adaptive" "rc=$rc $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/adaptive/" --out "$RW/invm" --wait 3 --mobile)"; rc=$?
  [ $rc -eq 0 ] && [ "$(jq_ 'j.viewports.map(v=>v.width+"@"+v.devicePixelRatio).join(",")' < "$RW/invm/inventory.json")" = "390@3,430@3" ] && ok "inventory --mobile:390×844 / 430×932、DPR 3" || bad "inventory mobile" "rc=$rc $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/redirect" --out "$RW/inv3" --wait 3)"; rc=$?
  [ $rc -eq 3 ] && echo "$o" | grep -q '別的主網域' && [ ! -e "$RW/inv3/chrome" ] && ok "inventory:轉址到別的主網域(127.0.0.1 → localhost)→ 結束碼 3、profile 已刪" || bad "inventory 轉址" "rc=$rc $o"
  mkdir -p "$RW/inv-busy"; echo keep > "$RW/inv-busy/Chrome"; o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/slot/" --out "$RW/inv-busy" --wait 3 2>&1)"; [ $? -eq 2 ] && [ -f "$RW/inv-busy/Chrome" ] && ok "inventory:--out 已存在且不是空目錄 → 結束碼 2、什麼都不刪" || bad "inventory --out 非空" "$o"
  t0=$(date +%s); o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/poll/" --out "$RW/invp" --wait 3)"; rc=$?; dt=$(( $(date +%s) - t0 )); [ $rc -eq 0 ] && [ $dt -lt 60 ] && ok "inventory:頁面一直輪詢 JSON → 照樣結束碼 0(${dt} 秒,不會等到整體逾時)" || bad "inventory 輪詢" "rc=$rc dt=$dt $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/noimg/" --out "$RW/inv4" --wait 3)"; rc=$?
  [ $rc -eq 4 ] && [ -s "$RW/inv4/shot-3.png" ] && [ -s "$RW/inv4/inventory.json" ] && [ ! -e "$RW/inv4/chrome" ] && ok "inventory:沒有任何圖 → 結束碼 4(仍寫 inventory.json)" || bad "inventory 沒圖" "rc=$rc $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/missing" --out "$RW/inv5" --wait 3)"; rc=$?
  [ $rc -eq 3 ] && echo "$o" | grep -q '404' && [ ! -e "$RW/inv5/chrome" ] && ok "inventory:主文件 404 → 結束碼 3" || bad "inventory 404" "rc=$rc $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:1/x" --out "$RW/inv6" --wait 3 --load-timeout 5)"; rc=$?
  [ $rc -eq 3 ] && [ ! -e "$RW/inv6/chrome" ] && ok "inventory:連不上 → 結束碼 3" || bad "inventory 連不上" "rc=$rc $o"
  o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "ftp://x" --out "$RW/inv7" 2>&1)"; [ $? -eq 2 ] && o2="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/slot/" --out "$RW/inv7" --click 1 2>&1)"; [ $? -eq 2 ] && ok "inventory:用法錯誤(非 http、--click 格式)→ 結束碼 2" || bad "inventory 用法" "$o $o2"
  HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:$SPORT/slot/" --out "$RW/inv8" --wait 30 >/dev/null 2>&1 & PI=$!
  for _ in $(seq 50); do [ -e "$RW/inv8/chrome/DevToolsActivePort" ] && break; sleep 0.2; done; sleep 1; kill -TERM $PI; wait $PI; rc=$?; sleep 1
  [ $rc -eq 143 ] && [ ! -e "$RW/inv8/chrome" ] && nochrome && ok "inventory:被 SIGTERM 中止 → 關 Chrome、刪 profile(結束碼 143)" || bad "inventory SIGTERM" "rc=$rc $(ls "$RW/inv8") $(pgrep -fl "user-data-dir=$RW/" | head -2)"
  rm -rf "$RW/inv2" "$RW/invm" "$RW/inv3" "$RW/inv4" "$RW/inv5" "$RW/inv6" "$RW/inv7" "$RW/inv8"
else
  skip "inventory(找不到 Google Chrome:$CH;可用 CHROME_PATH 指定)— 後面的 restyle 測試改用合成的 inventory.json"
  mkdir -p "$RW/inv"; node --input-type=module -e "$(cat <<'EOF'
const [K, INV, SPORT] = process.argv.slice(1);
const { encodePng } = await import(K + '/scripts/sprite.mjs'); const { pixelHash } = await import(K + '/scripts/stems.mjs');
const c = await import('node:crypto'), fs = await import('node:fs'); const u = 'http://127.0.0.1:' + SPORT;
const red = { width: 32, height: 32, data: Buffer.alloc(32 * 32 * 4) }; for (let i = 0; i < 32 * 32; i++) { red.data[i * 4] = 255; red.data[i * 4 + 3] = 255; }
const bg = Buffer.from(await (await fetch(u + '/slot/assets/bg_dragon_palace.png')).arrayBuffer());
const inv = { version: 1, url: u + '/slot/', final_url: u + '/slot/', images: [{ url: u + '/slot/assets/bg_dragon_palace.png', width: 160, height: 90, sha256: c.createHash('sha256').update(bg).digest('hex') }],
  atlases: [{ url: u + '/slot/assets/symbols.json', kind: 'texturepacker', frames: [{ name: 'dragon_gold.png', width: 32, height: 32, frame_width: 32, frame_height: 32, sha256: pixelHash(red) }, { name: 'sym_PearlHigh.png', width: 40, height: 40 }] },
    { url: u + '/slot/assets/hero.atlas', kind: 'spine', frames: [{ name: 'tiger_claw', width: 24, height: 24 }, { name: 'phoenixFeather', width: 24, height: 24 }] }],
  animations: [{ kind: 'spine', url: u + '/slot/assets/hero.json', animations: [{ name: 'tiger_claw_win', seconds: 1.2, win_like: true }, { name: 'idle', seconds: 2, win_like: false }] }, { kind: 'sequence', url: u + '/slot/assets/symbols.json', animations: [{ name: 'pearl_win', frames: 3, win_like: true }] }] };
fs.writeFileSync(INV, JSON.stringify(inv));
EOF
)" "$K" "$INV" "$SPORT"
fi

# plan-sources → plan.json
o="$(R plan-sources --inventory "$INV")"; echo "$o" > "$RW/src.json"
echo '{"url":"http://127.0.0.1/help/","images":[{"url":"http://127.0.0.1/help/paytable_kirin.png","sha256":"abcdefabcdefabcdef00","width":10,"height":10}],"atlases":[]}' > "$RW/inv-rules.json"
o2="$(R plan-sources --inventory "$INV" --inventory "$RW/inv-rules.json")" && [ "$(echo "$o2" | jq_ 'j.source_fingerprints.some(f=>f.sha256==="abcdefabcdefabcd")')" = true ] && [ "$(echo "$o2" | jq_ 'j.source_stems.length')" -gt "$(echo "$o" | jq_ 'j.source_stems.length')" ] && ok "restyle plan-sources:--inventory 可給多次(說明頁那幾次的圖片與網址詞幹一起算)" || bad "plan-sources 多個" "$o2"
[ "$(echo "$o" | jq_ 'j.source_fingerprints.length>=2&&j.source_stems.length>=5&&j.source_fingerprints.every(f=>/^[0-9a-f]{16}$/.test(f.sha256))')" = true ] && ! echo "$o" | grep -qi 'dragon\|pearl\|tiger\|phoenix\|palace' \
  && ok "restyle plan-sources:印 source_fingerprints / source_stems(只有雜湊前 16 碼,不含原檔名)" || bad "plan-sources" "$o"
node -e '
const fs = require("fs"), src = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const plan = { version: 1, source_url: "https://example.com/slot/", captured_at: "2026-12-01T10:00:00Z", design: { width: 1280, height: 720 }, scale: 1,
  trials: [{ n: 1, interpretation: "bold ink outlines, flat washi paper colors, warm red and indigo" }, { n: 2, interpretation: "thin lines, soft watercolor shading, pastel tones" }, { n: 3, interpretation: "no outlines, glossy lacquer rendering, deep black and amber" }],
  items: [
    { id: "symbol.high1", group: "symbols", role: "symbol-high", type: "sprite", width: 120, height: 120, subject: "a red paper lamp with silk tassels", gen_aspect: "square", win_anim: { has: true, seconds: 1.2, source: "spine" } },
    { id: "symbol.wild", group: "symbols", role: "symbol-wild", type: "sprite", width: 120, height: 120, subject: "a jade koi fish leaping", gen_aspect: "square", win_anim: { has: false } },
    { id: "symbol.low-a", group: "symbols", role: "symbol-low", type: "sprite", width: 120, height: 120, subject: "the playing-card letter A carved in cedar wood", gen_aspect: "square", win_anim: { has: false } },
    { id: "bg.main", group: "bg", role: "background", type: "background", width: 1280, height: 720, opaque: true, subject: "a misty bamboo forest at dawn", gen_aspect: "landscape" },
    { id: "ui.panel", group: "ui", role: "panel", type: "ui", width: 300, height: 200, nineSlice: [20, 20, 20, 20], stretch_to: [600, 200], subject: "a lacquered wooden panel with brass corners", gen_aspect: "landscape" } ],
  skipped: [{ what: "animated main character", reason: "Spine 動畫" }], ...src };
fs.writeFileSync(process.argv[2], JSON.stringify(plan, null, 1));' "$RW/src.json" "$RA/restyle/plan.json"
PL="$RA/restyle/plan.json"
o="$(V plan "$PL")" && o2="$(V plan "$PL" --inventory "$INV")" && ok "validate plan:格式、語意、stems(含 --inventory 重算)通過" || bad "validate plan" "$o $o2"
echo null > "$RW/inv-null.json"; o="$(V plan "$PL" --inventory "$RW/inv-null.json" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '不是 inventory 物件' && ok "validate plan:--inventory 檔案是 null → 結束碼 2" || bad "validate inventory null" "$o"
o="$(V plan "$PL" --inventory "$INV" --inventory "$RW/inv-rules.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'source_fingerprints 少了' && ok "validate plan:--inventory 可給多次(說明頁那次的指紋沒進 plan → 不通過)" || bad "validate 多個 inventory" "$o"
pmod() { node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));(new Function("p",process.argv[3]))(p);fs.writeFileSync(process.argv[2],JSON.stringify(p))' "$PL" "$2" "$1"; }
pmod 'p.items[4].id="area.win"' "$RW/p-area.json"; o="$(V plan "$RW/p-area.json" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '不能以 area. 開頭' && ok "validate plan:item id 不能以 area. 開頭" || bad "validate area id" "$o"
pmod 'p.items[0].subject="a golden Dragons coiled around a pearl"' "$RW/p1.json"; o="$(V plan "$RW/p1.json")"; rc=$?
[ $rc -eq 1 ] && echo "$o" | grep -q 'dragons' && echo "$o" | grep -q 'pearl' && ok "validate plan:subject 用了原檔名的詞(dragon 複數、pearl)→ 不通過並列出詞" || bad "plan stems 命中" "rc=$rc $o"
pmod 'p.items[0].subject="a golden Dragons coiled around a pearl";p.allowed_stems=["dragon","pearl"]' "$RW/p2.json"; o="$(V plan "$RW/p2.json")" && ok "validate plan:allowed_stems 放行(使用者同意的詞)" || bad "plan allowed_stems" "$o"
pmod 'p.skipped[0].what="tiger claw animation";p.trials[1].interpretation="phoenix palace mood"' "$RW/p3.json"; o="$(V plan "$RW/p3.json")"; rc=$?
[ $rc -eq 1 ] && echo "$o" | grep -q 'skipped\[0\].what' && echo "$o" | grep -q 'trials\[1\].interpretation' && ok "validate plan:skipped.what 與 trials.interpretation 也檢查" || bad "plan what / interpretation" "rc=$rc $o"
pmod 'p.items[0].subject="spin button with wild symbol frame"' "$RW/p4.json"; o="$(V plan "$RW/p4.json")" && ok "validate plan:通用詞(spin / button / wild / symbol / frame)不算命中" || bad "plan 通用詞" "$o"
pmod 'p.source_stems=p.source_stems.slice(1)' "$RW/p5.json"; o="$(V plan "$RW/p5.json" --inventory "$INV")"; rc=$?
[ $rc -eq 1 ] && echo "$o" | grep -q 'source_stems 少了 1' && ok "validate plan --inventory:plan 的 source_stems 有漏 → 不通過" || bad "plan --inventory 漏" "rc=$rc $o"
pmod 'delete p.items[4].nineSlice' "$RW/p6.json"; o="$(V plan "$RW/p6.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '缺少 nineSlice' && ok "validate plan:stretch_to 沒有 nineSlice → 不通過" || bad "plan stretch_to" "$o"
pmod 'p.items[4].width=400' "$RW/p7.json"; o="$(V plan "$RW/p7.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '生成比例' && ok "validate plan:有 stretch_to 的項目交付比例 ≠ 生成比例 → 不通過" || bad "plan 比例" "$o"
pmod 'p.items.push({id:"ui.logo",group:"ui",role:"logo",type:"ui",width:300,height:200,subject:"title lettering",gen_aspect:"landscape"})' "$RW/p8.json"; o="$(V plan "$RW/p8.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'title' && ok "validate plan:logo 沒有 title → 不通過" || bad "plan logo" "$o"
pmod 'p.trials.pop();p.items[0].role="hero"' "$RW/p9.json"; o="$(V plan "$RW/p9.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'trials' && echo "$o" | grep -q 'role' && ok "validate plan:trials 不是 3 個、role 不在列舉 → 不通過" || bad "plan schema" "$o"
o="$(V plan "$PL" --root x 2>&1)"; [ $? -eq 2 ] && ok "validate plan:--root 不適用 → 用法錯誤" || bad "plan --root" "$o"
for u in 'http://192.168.1.5:8080/slot/' 'http://127.0.0.1:3000/' 'http://slot-dev.local/' 'http://localhost/x' 'https://172.20.0.3/'; do
  pmod "p.source_url='$u'" "$RW/pl.json"; o="$(V plan "$RW/pl.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'source_url.*<local>' || { bad "plan source_url 本機 / 區網 $u" "$o"; continue; }; done
pmod 'p.source_url="<local>"' "$RW/pl.json"; o="$(V plan "$RW/pl.json")" && pmod 'p.source_url="https://172.32.0.3/"' "$RW/pl2.json" && o2="$(V plan "$RW/pl2.json")" \
  && ok "validate plan:source_url 是本機 / 區網位址(192.168 / 127 / .local / localhost / 172.16–31)→ 要改寫成 \"<local>\";\"<local>\" 與公開位址通過" || bad "plan source_url <local>" "$o $o2"

# needs
o="$(R needs --plan "$PL")" && V needs "$RA/restyle/assets.needs.json" >/dev/null && grep -q 'nineSlice 拉到 600×200' "$RA/restyle/assets.needs.json" && [ "$(jq_ 'j.needs.length+":"+j.design.width' < "$RA/restyle/assets.needs.json")" = "6:1280" ] && grep -q '"id": "anim.high1-win"' "$RA/restyle/assets.needs.json" \
  && ok "restyle needs:plan → assets.needs.json(通過 needs 驗證、stretch_to 寫進 purpose、有中獎動畫的符號自動加 anim.<名稱>-win)" || bad "restyle needs" "$o"
o="$(R needs --plan "$RW/p1.json" --art "$RA" 2>&1)"; [ $? -eq 2 ] && ok "restyle needs:plan 驗證不通過 → 結束碼 2" || bad "needs 壞 plan" "$o"
# 中獎動畫(使用者 2026-12-04:盤點漏掉哪些符號有中獎動畫)
o="$(V needs "$RA/restyle/assets.needs.json")" && [ "$(jq_ 'JSON.stringify([j.needs.find(n=>n.id==="anim.high1-win")].map(n=>[n.type,n.group,n.width,n.height,n.frames]))' < "$RA/restyle/assets.needs.json")" = '[["frames","anim",120,120,{"count":8,"fps":12}]]' ] && ! grep -qi 'tiger\|pearl_win\|claw' "$RA/restyle/assets.needs.json" "$PL" \
  && ok "中獎動畫:anim.high1-win 是 frames 8 格 12 fps、尺寸同符號;plan / needs 不含原動畫名稱" || bad "anim needs" "$o $(cat "$RA/restyle/assets.needs.json")"
pmod 'p.items.forEach(i=>delete i.win_anim)' "$RW/pw1.json"; o="$(V plan "$RW/pw1.json" --inventory "$INV")"; rc=$?
[ $rc -eq 1 ] && echo "$o" | grep -q '盤點看到 2 個像中獎演出的動畫,這些符號沒標 win_anim:symbol.high1, symbol.wild, symbol.low-a' && o2="$(V plan "$RW/pw1.json")" \
  && ok "validate plan --inventory:盤點看到中獎動畫、plan 沒標 win_anim(重現 brass-fortune 漏掉)→ 不通過並列出符號;沒帶 inventory(第二次)不要求" || bad "win_anim 漏標" "rc=$rc $o ${o2:-}"
pmod 'p.items.forEach(i=>{if(i.win_anim)i.win_anim={has:false}})' "$RW/pw2.json"; o="$(V plan "$RW/pw2.json" --inventory "$INV")"; [ $? -eq 1 ] && echo "$o" | grep -q '沒有任何符號標 has: true' && ok "validate plan --inventory:看到中獎動畫但全部 has: false → 不通過" || bad "win_anim 全 false" "$o"
pmod 'p.items.forEach(i=>{if(i.win_anim)i.win_anim={has:false}});p.win_anim_confirmed_none=true' "$RW/pw2b.json"; o="$(V plan "$RW/pw2b.json" --inventory "$INV")" \
  && pmod 'p.win_anim_confirmed_none=true' "$RW/pw2c.json" && { o2="$(V plan "$RW/pw2c.json")"; [ $? -eq 1 ]; } && echo "$o2" | grep -q '互相矛盾' \
  && ok "validate plan:全部 has: false 要明確寫 win_anim_confirmed_none: true 才放行;和 has: true 同時出現 → 不通過" || bad "win_anim_confirmed_none" "$o ${o2:-}"
pmod 'p.items.forEach(i=>delete i.win_anim);p.win_anim_confirmed_none=true' "$RW/pw2d.json"; o="$(V plan "$RW/pw2d.json" --inventory "$INV")" && ok "validate plan:看到像中獎的動畫時,win_anim_confirmed_none: true 一樣放行(和沒有像中獎名稱的分支一致)" || bad "confirmed_none winLike 分支" "$o"
node -e 'const fs=require("fs"),i=JSON.parse(fs.readFileSync(process.argv[1]));i.animations=[{kind:"spine",url:i.url,animations:[{name:"bigwin_intro",seconds:3,win_like:false},{name:"mega_win",seconds:4,win_like:false},{name:"twinkle",seconds:1,win_like:false}]}];fs.writeFileSync(process.argv[2],JSON.stringify(i))' "$INV" "$RW/inv-big.json"
R plan-sources --inventory "$RW/inv-big.json" --plan "$RW/pw1.json" > "$RW/src-big.json"; node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1])),s=JSON.parse(fs.readFileSync(process.argv[2]));Object.assign(p,s);fs.writeFileSync(process.argv[3],JSON.stringify(p))' "$RW/pw1.json" "$RW/src-big.json" "$RW/pw1b.json"
node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1]));p.items.forEach(i=>{if(i.role.startsWith("symbol-"))i.win_anim={has:false}});fs.writeFileSync(process.argv[2],JSON.stringify(p))' "$RW/pw1b.json" "$RW/pw1c.json"
{ o="$(V plan "$RW/pw1b.json" --inventory "$RW/inv-big.json")"; [ $? -eq 1 ]; } && echo "$o" | grep -q '認不出哪些是中獎演出;這些符號沒標 win_anim' && o3="$(V plan "$RW/pw1c.json" --inventory "$RW/inv-big.json")" \
  && o2="$(node --input-type=module -e "const { isWinLike } = await import('$K/scripts/stems.mjs'); console.log(['symbol_win','wildHit','highlight_01','super_seven_win','big_fish_win','BigWin','big_win_intro','mega_win','super_win','grand-win','twinkle','white_glow','window'].map(isWinLike).join())")" && [ "$o2" = "true,true,true,true,true,false,false,false,false,false,false,false,false" ] \
  && ok "win_like:拆詞後整詞比對(twinkle / white / window 不算)、BigWin / mega_win / super_win 這類大獎演出不算(super 只有緊鄰 win 才算,super_seven_win 照算);只有大獎演出時每個符號要明確標(全部 has: false 即可)" || bad "win_like 只有 bigwin" "$o ${o2:-} ${o3:-}"
node -e 'const fs=require("fs"),i=JSON.parse(fs.readFileSync(process.argv[1]));i.animations=[{kind:"spine-binary",url:i.url.replace(/\/$/,"")+"/assets/fx.skel",animations:[]}];fs.writeFileSync(process.argv[2],JSON.stringify(i))' "$INV" "$RW/inv-skel.json"
R plan-sources --inventory "$RW/inv-skel.json" --plan "$RW/pw1.json" > "$RW/src-skel.json"; node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1])),s=JSON.parse(fs.readFileSync(process.argv[2]));Object.assign(p,s);fs.writeFileSync(process.argv[3],JSON.stringify(p));p.win_anim_confirmed_none=true;fs.writeFileSync(process.argv[4],JSON.stringify(p))' "$RW/pw1.json" "$RW/src-skel.json" "$RW/pw1d.json" "$RW/pw1e.json"
{ o="$(V plan "$RW/pw1d.json" --inventory "$RW/inv-skel.json")"; [ $? -eq 1 ]; } && echo "$o" | grep -q '其中 1 個是 Spine 二進位' && o2="$(V plan "$RW/pw1e.json" --inventory "$RW/inv-skel.json")" \
  && ok "validate plan --inventory:只有 Spine 二進位(.skel,讀不到名稱)→ 每個符號要明確標 win_anim 或寫 win_anim_confirmed_none,否則不通過" || bad "win_anim spine-binary" "$o ${o2:-}"
pmod 'p.items[3].win_anim={has:true};p.items[1].win_anim={has:false,seconds:1}' "$RW/pw3.json"; o="$(V plan "$RW/pw3.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'win_anim 只用在 symbol-\*' && echo "$o" | grep -q 'has 是 false 時不寫' && ok "validate plan:win_anim 只用在 symbol-*、has false 不寫秒數" || bad "win_anim 語意" "$o"
pmod 'p.items.push({id:"anim.high1-win",group:"anim",role:"effect",type:"sprite",width:10,height:10,subject:"x",gen_aspect:"square"})' "$RW/pw4.json"; o="$(V plan "$RW/pw4.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '撞名' && ok "validate plan:中獎動畫 id 和既有 item 撞名 → 不通過" || bad "win_anim 撞名" "$o"
pmod 'p.items.push({id:"sym.high1",group:"sym",role:"symbol-high",type:"sprite",width:120,height:120,subject:"a bronze bell",gen_aspect:"square",win_anim:{has:true}})' "$RW/pw4b.json"; o="$(V plan "$RW/pw4b.json")"; [ $? -eq 1 ] && echo "$o" | grep -q 'anim.high1-win 和 symbol.high1 產生的一樣' && ok "validate plan:不同 group 同名的符號產生相同的中獎動畫 id → 不通過並指出兩個 item" || bad "win_anim id 重複" "$o"
o="$(node --input-type=module -e "const { frameSequences } = await import('$K/scripts/stems.mjs'); const f = (name, w = 64) => ({ name, width: w, height: w }); const r = frameSequences({ url: 'u', frames: [...[1,2,3,4].map(n => f('coin_win_000' + n + '.png')), ...[1,2,3].map(n => f('symbol_0' + n + '.png')), ...[1,2,3,4].map(n => f('high' + n)), ...[1,2,3,4,5].map(n => f('L' + n)), ...Array.from({ length: 20 }, (_, n) => f('win_line_' + String(n + 1).padStart(2, '0'))), ...[1,2,4,5].map(n => f('gap_glow_' + n)), ...[1,2,3,4].map(n => f('mixed_spark_' + n, 60 + n)), ...[1,2,3,4].map(n => f('coin_flip' + n))] }); console.log(JSON.stringify(r))")"
[ "$o" = '{"kind":"sequence","url":"u","animations":[{"name":"coin_win","frames":4,"win_like":true},{"name":"coin_flip","frames":4,"win_like":false}]}' ] && ok "stems frameSequences:同名 + 連號 ≥ 4 張且尺寸一樣才算序列;symbol_01..03、high1..4、L1..L5、win_line_01..20、跳號、尺寸不一的都不算" || bad "frameSequences" "$o"
o="$(node --input-type=module -e "const { frameSequences, atlasSequences } = await import('$K/scripts/stems.mjs'); const f = (name, extra = {}) => ({ name, width: 40, height: 40, ...extra }); const a = frameSequences({ url: 'u', frames: [0,1,2,3].map(i => f('coin', { index: i })) }); const b = atlasSequences([{ url: 'm', frames: [f('gem_win_01'), f('gem_win_02')] }, { url: 'm', frames: [f('gem_win_03'), f('gem_win_04')] }]); console.log(JSON.stringify([a.animations, b.map(x => x.animations)]))")"
[ "$o" = '[[{"name":"coin","frames":4,"win_like":false}],[[{"name":"gem_win","frames":4,"win_like":true}]]]' ] && ok "序列偵測:Spine atlas 同名 region + index 當序列;TexturePacker multipack 同一圖集 JSON 的各頁先合併再判斷" || bad "序列 index / multipack" "$o"
o="$(node --input-type=module -e "const { frameSequences, atlasSequences } = await import('$K/scripts/stems.mjs'); const f = (name) => ({ name, width: 40, height: 40 }); const pg = [1,2,3,4].map(n => f('gem_win_0' + n)); const a = atlasSequences([{ url: 'm', frames: pg }, { url: 'm', frames: pg }]); const b = frameSequences({ url: 'u', frames: [10001,10002,10003,10004].map(n => f('spark_' + n)) }); console.log(JSON.stringify([a.map(x => x.animations), b.animations]))")"
[ "$o" = '[[[{"name":"gem_win","frames":4,"win_like":true}]],[{"name":"spark","frames":4,"win_like":false}]]' ] && ok "序列偵測:同一圖集重複載入(同名 frame 出現兩次)以 (前綴, 編號) 去重仍是 4 格;尾數取完整數字(spark_10001..10004)" || bad "序列去重 / 長尾數" "$o"
o="$(node --input-type=module -e "const { animationsFrom } = await import('$K/scripts/stems.mjs'); console.log(JSON.stringify([animationsFrom({ animations: { a_win: ['x', 'y'] } }, 'u'), animationsFrom({ frames: {}, animations: { a_win: [1, 2] } }, 'u'), animationsFrom({ meta: {}, animations: { a_win: ['x', 'y'] } }, 'u')?.animations.length]))")"
[ "$o" = '[null,null,1]' ] && ok "stems animationsFrom:Pixi 分支要有 frames / meta 且 animations 是字串陣列(一般設定 JSON 的 animations 不算)" || bad "animationsFrom Pixi" "$o"
node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],JSON.stringify({url:"http://127.0.0.1/x/",images:[],atlases:[],animations:[{kind:"spine",url:"http://127.0.0.1/x/a.json",animations:[{name:"highlight_appear",seconds:1,win_like:true},{name:"glow_loop",seconds:1,win_like:false},{name:"hit_land",seconds:1,win_like:true},{name:"intro_idle",seconds:1,win_like:false},{name:"tiger_hit",seconds:1,win_like:true}]}]}))' "$RW/inv-verbs.json"
R plan-sources --inventory "$RW/inv-verbs.json" > "$RW/src-verbs.json"; node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1])),s=JSON.parse(fs.readFileSync(process.argv[2]));Object.assign(p,s);p.items[0].subject="gold highlights that appear in a seamless loop";fs.writeFileSync(process.argv[3],JSON.stringify(p));p.items[0].subject="a tiger mask";fs.writeFileSync(process.argv[4],JSON.stringify(p))' "$PL" "$RW/src-verbs.json" "$RW/pv1.json" "$RW/pv2.json"
o="$(V plan "$RW/pv1.json")" && { o2="$(V plan "$RW/pv2.json")"; [ $? -eq 1 ]; } && echo "$o2" | grep -q 'tiger' \
  && ok "動畫名稱拆詞後去掉常見動作詞再進 stems:subject『gold highlights that appear in a seamless loop』不被擋;題材詞(tiger)照擋" || bad "動畫動作詞 stems" "$o ${o2:-}"
o="$(V plan "$RW/pw1.json" --inventory "$INV" --inventory "$INV")"; [ $? -eq 1 ] && echo "$o" | grep -q '盤點看到 2 個像中獎演出的動畫' && ok "validate plan:同一份盤點給兩次(多個 inventory 重複載入)→ 中獎動畫以 url + name 去重,不重複計數" || bad "win_like 去重" "$o"
node -e 'const fs=require("fs"),i=JSON.parse(fs.readFileSync(process.argv[1])),u=i.url+"assets/fx.json";i.animations=[{kind:"sequence",url:u,animations:[{name:"symA_win",frames:3,win_like:true}]},{kind:"sequence",url:u,animations:[{name:"coin",frames:4,win_like:false}]}];fs.writeFileSync(process.argv[2],JSON.stringify(i))' "$INV" "$RW/inv-same.json"
R plan-sources --inventory "$RW/inv-same.json" --plan "$RW/pw1.json" > "$RW/src-same.json"; node -e 'const fs=require("fs"),p=JSON.parse(fs.readFileSync(process.argv[1])),s=JSON.parse(fs.readFileSync(process.argv[2]));Object.assign(p,s);fs.writeFileSync(process.argv[3],JSON.stringify(p))' "$RW/pw1.json" "$RW/src-same.json" "$RW/pw1s.json"
o="$(V plan "$RW/pw1s.json" --inventory "$RW/inv-same.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '盤點看到 1 個像中獎演出的動畫' && o2="$(node --input-type=module -e "const { animSummary } = await import('$K/scripts/stems.mjs'); const i = JSON.parse((await import('node:fs')).readFileSync('$RW/inv-same.json')); console.log(JSON.stringify(animSummary(i.animations)))")" && [ "$o2" = '{"groups":1,"animations":2,"win_like":1,"binary":0}' ] \
  && ok "動畫計數逐個動畫以 kind|url|名稱去重:同一份 spritesheet 的 animations(symA_win)與流水號序列(coin_0001..4)不互相覆蓋,winLike = 1" || bad "動畫去重 同 url" "$o ${o2:-}"
AN="$RW/an/art"; mkdir -p "$AN/restyle" "$AN/assets/symbols" "$AN/assets/anim"; cp "$PL" "$AN/restyle/plan.json"; APL="$AN/restyle/plan.json"
o="$(R anims --plan "$APL" --needs-only 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '沒有 .*assets.needs.json' && ok "restyle anims:沒有 needs → 不通過,提示重跑 restyle.mjs needs" || bad "anims 沒 needs" "$o"
R needs --plan "$APL" >/dev/null; o="$(R anims --plan "$APL" --needs-only)" && [ "$(echo "$o" | jq_ 'j.win_anims.map(w=>w.id+"<"+w.symbol).join()')" = "anim.high1-win<symbol.high1" ] && ok "restyle anims --needs-only:needs 有 anim.high1-win → 通過" || bad "anims needs-only" "$o"
node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));d.needs=d.needs.filter(n=>n.group!=="anim");fs.writeFileSync(f,JSON.stringify(d))' "$AN/restyle/assets.needs.json"
o="$(R anims --plan "$APL" --needs-only 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'assets.needs.json 少了 anim.high1-win(symbol.high1 有中獎動畫):重跑 restyle.mjs needs' && ok "restyle anims:plan 標了中獎動畫、needs 沒有對應 anim 項 → 不通過並指出要補的 id" || bad "anims 漏 needs" "$o"
R needs --plan "$APL" >/dev/null; pmod 'p.items[0].win_anim={has:false}' "$RW/pw5.json"; o="$(R anims --plan "$RW/pw5.json" --art "$AN" --needs-only 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '有 anim.high1-win,但 plan 沒有符號標' && ok "restyle anims:needs 留著 plan 沒標的 anim 項 → 不通過" || bad "anims 多餘 needs" "$o"
pmod 'p.items.push({id:"anim.extra-win",group:"anim",role:"effect",type:"sprite",width:60,height:60,subject:"a sparkle burst",gen_aspect:"square"})' "$AN/restyle/plan2.json"; R needs --plan "$AN/restyle/plan2.json" --out "$RW/needs-extra.json" >/dev/null; o="$(R anims --plan "$AN/restyle/plan2.json" --needs "$RW/needs-extra.json" --needs-only)" && ok "restyle anims:plan 自己的 item 剛好叫 anim.*-win 不算殘留的中獎動畫需求" || bad "anims 排除 plan item" "$o"
o="$(R anims --plan "$APL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'anim.high1-win 沒交付:先交付 symbol.high1' && ok "restyle anims:符號都還沒交付 → 不通過、提示先交付符號" || bad "anims 沒符號" "$o"
o="$(R pending --plan "$APL")" && [ "$(echo "$o" | jq_ 'j.win_anims.todo.map(t=>t.id+":"+t.reason).join()+"/"+j.win_anims.delivered.length')" = "anim.high1-win:還沒交付/0" ] && ok "restyle pending:列出還沒交付的中獎動畫(第 0 步算 ComfyUI 生成數)" || bad "pending win_anims" "$o"
node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],JSON.stringify({version:1,assets:[{id:"symbol.high1",type:"sprite",group:"symbols",files:["symbols/symbol.high1.png"],width:120,height:120,density:2,anchor:[0.5,0.5],source:"out/x/manifest.json#a",review:"pending"}]}))' "$AN/assets/assets.json"; node --input-type=module -e "const S = await import('$K/scripts/sprite.mjs'); (await import('node:fs')).writeFileSync('$AN/assets/symbols/symbol.high1.png', S.encodePng(S.blank(8, 8)))"
o="$(R anims --plan "$APL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'anim.high1-win 沒交付(symbol.high1 在參考遊戲有中獎動畫):以交付的 symbol.high1 為第一格:sprite.mjs anim-ref → ComfyUI wan22-i2v-14b → sprite.mjs hybrid' && ok "restyle anims:符號已交付、中獎動畫沒交付(重現漏做)→ 不通過並寫出補做流程" || bad "anims 沒交付" "$o"
node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));d.assets.push({id:"anim.high1-win",type:"frames",group:"anim",files:["anim/anim.high1-win.png"],width:120,height:120,density:2,frames:{count:4,fps:12,frameWidth:240,frameHeight:240,columns:4},anchor:[0.5,0.5],source:"out/x/manifest.json#b",review:"pending"});fs.writeFileSync(f,JSON.stringify(d))' "$AN/assets/assets.json"
o="$(R anims --plan "$APL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '交付內容不對:要是 frames 8 格 12 fps;檔案不存在' && ok "restyle anims:交付的格數不對、檔案不存在 → 不通過" || bad "anims 交付內容" "$o"
node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));d.assets[1].frames={count:8,fps:12,frameWidth:240,frameHeight:240,columns:8};fs.writeFileSync(f,JSON.stringify(d))' "$AN/assets/assets.json"; : > "$AN/assets/anim/anim.high1-win.png"
o="$(R anims --plan "$APL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'anim.high1-win 沒有交付的這張的 check --ref 記錄' && ok "restyle anims:格數尺寸都對、但沒有 check --ref / 對照圖的品質記錄 → 不通過(不知道有沒有檢查就不算完成)" || bad "anims 缺品質記錄" "$o"
rm -rf "$RW/an"
o="$(R prompt --plan "$PL" --trial 2)" && echo "$o" | grep -q 'soft watercolor' && echo "$o" | grep -q 'red paper lamp' && echo "$o" | grep -q 'jade koi' && echo "$o" | grep -q 'letter A' && ok "restyle prompt --trial:代表組合(高分 1、Wild、低分 A)+ 該詮釋" || bad "prompt trial" "$o"

# trial(假 codex,不附圖)
export CODEX_EXE="$K/tests/fake-codex.mjs" CODEX_HOME="$W/codexhome-rs" FAKE_CODEX_LOG="$W/codex-rs.log"; mkdir -p "$CODEX_HOME"; : > "$FAKE_CODEX_LOG"
cnt() { wc -l < "$FAKE_CODEX_LOG" | tr -d ' '; }
o="$(OPENAI_API_KEY=sk-should-not-pass R trial --plan "$PL" --n 1 --out-dir "$RO" --budget "$RB" --run r-1)"; rc=$?
[ $rc -eq 0 ] && [ -s "$RO/trial-1.png" ] && tail -1 "$FAKE_CODEX_LOG" | grep -q '"hasImage":false' && tail -1 "$FAKE_CODEX_LOG" | grep -q '"noImageTask":true' && tail -1 "$FAKE_CODEX_LOG" | grep -q '"hasOpenAIKey":false' \
  && [ "$(jq_ 'j.used+":"+("limit" in j)+":"+j.runs.length+":"+("limit" in j.runs[0])' < "$RB")" = "1:false:1:false" ] && [ -z "$(ls -A "$CODEX_HOME/generated_images")" ] \
  && [ "$(jq_ 'j.items.map(e=>e.kind+":"+e.n+":"+e.file+":"+JSON.stringify(e.refs)+":"+e.status+":"+e.verdict+":"+e.budget_used).join()' < "$RO/manifest.json")" = 'trial:1:trial-1.png:[]:ok:null:1' ] \
  && ok "restyle trial:不附圖(沒有 -i、前言寫明沒附圖)→ trial-1.png;專案累計 1 張;manifest pending → ok 同一筆、refs [];thread 目錄已刪" || bad "restyle trial" "rc=$rc $o $(tail -1 "$FAKE_CODEX_LOG")"
n0=$(cnt); o="$(R trial --plan "$PL" --n 1 --out-dir "$RO" --budget "$RB" --run r-1 2>&1)"; [ $? -eq 2 ] && [ "$(cnt)" = "$n0" ] && ok "restyle trial:trial-1.png 已存在、沒加 --redo → 結束碼 2,不送出" || bad "trial 重複" "$o"
R trial --plan "$PL" --n 2 --out-dir "$RO" --budget "$RB" --run r-1 >/dev/null && R trial --plan "$PL" --n 3 --out-dir "$RO" --budget "$RB" --run r-1 >/dev/null && [ "$(jq_ 'j.used' < "$RB")" = 3 ] && ok "restyle trial:3 張試作,累計 3" || bad "trial 2/3" "$(cat "$RB")"
o="$(R trial --plan "$PL" --n 1 --out-dir "$RA/out/x" --budget "$RB" --run r-1 2>&1)"; [ $? -eq 2 ] && o2="$(R trial --plan "$PL" --n 1 --out-dir "$RO" --budget "$RW/b.json" --run r-1 --redo 2>&1)"; [ $? -eq 2 ] && echo "$o2" | grep -q 'art/restyle/budget.json' \
  && ok "restyle trial:--out-dir 不是 art/out/*-restyle、--budget 不是專案層級累計檔 → 結束碼 2" || bad "trial 路徑檢查" "$o $o2"
o="$(R pending --plan "$PL")" && [ "$(echo "$o" | jq_ 'j.anchor+":"+j.count+":"+j.skipped.length')" = "false:5:0" ] && echo "$o" | grep -q 'pick' && [ "$(node "$K/scripts/comfy.mjs" pngsize "$RO/trial-1.png")" = '{"width":144,"height":96}' ] \
  && ok "restyle pending:還沒有 anchor → 全部 5 項要生成(提示先 pick);假 codex 試作依 Canvas 出橫圖" || bad "pending 無 anchor" "$o"

# pick
mkdir -p "$RA/out/20261130-restyle"; cp "$RO/trial-2.png" "$RA/out/20261130-restyle/trial-2.png"
o="$(R pick --plan "$PL" --trial "$RA/out/20261130-restyle/trial-2.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'Codex 產生' && [ ! -e "$RA/restyle/anchor.png" ] && ok "restyle pick:manifest 沒記錄的圖(可能是原圖)不能當 anchor → 結束碼 2" || bad "pick 非 Codex 圖" "$o"
rm -rf "$RA/out/20261130-restyle"
o="$(R pick --plan "$PL" --trial "$RO/trial-1.png")" && cmp -s "$RO/trial-1.png" "$RA/restyle/anchor.png" && [ "$(jq_ 'j.trial' < "$RA/restyle/style.json")" = 1 ] && echo "$o" | grep -q '"style_needs_text":true' \
  && ok "restyle pick:trial-1 → anchor.png、style.json trial = 1(風格文字待寫)" || bad "restyle pick" "$o"
n0=$(cnt); o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-2 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q 'style' && [ "$(cnt)" = "$n0" ] && ok "restyle gen:style.json 的 style 是空的 → 結束碼 2,不送出" || bad "gen 沒 style" "$o"
node -e 'const fs=require("fs"),f=process.argv[1],s=JSON.parse(fs.readFileSync(f));Object.assign(s,{style:"bold ink outlines, flat washi paper colors",palette:"vermilion, indigo, cream",line:"thick brush ink",avoid:"photorealism, text",source:"和風、紙感"});fs.writeFileSync(f,JSON.stringify(s))' "$RA/restyle/style.json"
cp "$RA/restyle/anchor.png" "$RW/other.png"; n0=$(cnt); o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RW/other.png" --out-dir "$RO" --budget "$RB" --run r-2 2>&1)"; [ $? -eq 2 ] && [ "$(cnt)" = "$n0" ] && ok "restyle gen:--ref 不是 art/restyle/anchor.png → 結束碼 2" || bad "gen ref" "$o"

# gen
o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-2)"; rc=$?
[ $rc -eq 0 ] && [ -s "$RO/symbol.high1-1.png" ] && tail -1 "$FAKE_CODEX_LOG" | grep -q '"hasImage":true,"ref":"anchor.png"' && tail -1 "$FAKE_CODEX_LOG" | grep -q '"styleOnlyTask":true' \
  && [ "$(jq_ '(e=>[e.kind,e.id,e.n,e.file,JSON.stringify(e.refs),/^[0-9a-f]{16}$/.test(e.anchor_sha),/^[0-9a-f]{16}$/.test(e.subject_sha),e.status,e.verdict,e.budget_used,e.thread_cleaned].join())(j.items.at(-1))' < "$RO/manifest.json")" = 'item,symbol.high1,1,symbol.high1-1.png,["restyle/anchor.png"],true,true,ok,,4,true' ] \
  && ok "restyle gen:只附 anchor.png(前言:只代表畫風)→ symbol.high1-1.png;manifest 記 refs、anchor_sha、subject_sha、累計 4" || bad "restyle gen" "rc=$rc $o $(tail -1 "$FAKE_CODEX_LOG")"
o="$(R prompt --plan "$PL" --item ui.panel)" && echo "$o" | grep -q 'plain flat single-color center' && echo "$o" | grep -q 'vermilion' && echo "$o" | grep -q 'horizontal 3:2' && ok "restyle prompt --item:role 範本 + style.json + subject + 生成比例" || bad "prompt item" "$o"
o="$(R verdict --art "$RA" --out-dir "$RO" --item symbol.high1 --n 1 accepted)" && [ "$(jq_ 'j.items.at(-1).verdict' < "$RO/manifest.json")" = accepted ] && ok "restyle verdict:看圖後寫 accepted" || bad "verdict" "$o"
o="$(R verdict --art "$RA" --out-dir "$RO" --item symbol.high1 --n 9 accepted 2>&1)"; [ $? -eq 2 ] && ok "restyle verdict:找不到那一張 → 結束碼 2" || bad "verdict 找不到" "$o"
n0=$(cnt); o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-3)" && echo "$o" | grep -q '"skipped":true' && [ "$(cnt)" = "$n0" ] && [ "$(jq_ 'j.used' < "$RB")" = 4 ] \
  && ok "restyle gen:最新一筆 accepted 且雜湊相同 → 跳過(不送出、不記張數)" || bad "gen 跳過" "$o"
n0=$(cnt); o="$(R pending --plan "$PL" --art "$RA")" && [ "$(echo "$o" | jq_ 'j.count+":"+j.skipped.join()+":"+j.items.map(i=>i.id).join()')" = "4:symbol.high1:symbol.wild,symbol.low-a,bg.main,ui.panel" ] && [ "$(cnt)" = "$n0" ] \
  && o2="$(R pending --plan "$PL" --redo symbol.high1 --redo bg.main)" && [ "$(echo "$o2" | jq_ 'j.count+":"+j.skipped.length+":"+j.items.find(i=>i.id==="symbol.high1").reason')" = "5:0:重做" ] \
  && ok "restyle pending:accepted 且雜湊相同的跳過(和 gen 同一段判斷),--redo 可給多次;不送出" || bad "pending" "$o $o2"
o="$(node --input-type=module -e "import { itemState } from '$K/scripts/restyle.mjs'; const it={id:'symbol.wild',subject:'koi'}; const st=itemState([{e:{kind:'item',id:'symbol.wild',file:'symbol.wild-1.png',status:'ok',verdict:'accepted',anchor_sha:'A',subject_sha:itemState([],it,'A').subject_sha}},{e:{kind:'item',id:'symbol.wild',file:null,status:'逾時',verdict:null,anchor_sha:'A',subject_sha:'x'}}],it,'A'); console.log(JSON.stringify(st.skip)); process.exit(st.skip?0:1)")" && ok "restyle itemState:accepted 之後的 --redo 失敗(沒有檔案)不讓 accepted 失效 → 照樣跳過" || bad "itemState redo 失敗" "$o"
o="$(node --input-type=module -e "import { validate } from '$K/schemas/validate.mjs'; import { readFileSync } from 'node:fs'; const p=JSON.parse(readFileSync('$PL','utf8')); p.items[0]={...p.items[0],id:p.items[0].group+'.btn-2'}; const e=validate('plan',p); console.log(JSON.stringify(e)); process.exit(e.some(x=>x.includes('-數字'))?0:1)")" && ok "validate plan:id 以 -數字 結尾 → 不通過" || bad "plan id -數字" "$o"
mkdir -p "$RW/gifart"; o="$(node --input-type=module -e "import { audit } from '$K/scripts/restyle.mjs'; import { writeFileSync, mkdirSync } from 'node:fs'; import { createHash } from 'node:crypto'; const b=Buffer.from('R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==','base64'); mkdirSync('$RW/gifart/restyle',{recursive:true}); writeFileSync('$RW/gifart/restyle/spark.gif',b); writeFileSync('$RW/gifart/restyle/plan.json',JSON.stringify({source_fingerprints:[{sha256:createHash('sha256').update(b).digest('hex').slice(0,16),width:1,height:1}]})); let r; try { r=audit({art:'$RW/gifart',plan:'$RW/gifart/restyle/plan.json'}); } catch(e){ r={err:e.message,code:e.code}; } console.log(JSON.stringify(r)); process.exit(r.hits?.length?0:1)" 2>&1)" ; [ $? -eq 0 ] || echo "$o" | grep -q 'spark.gif' && ok "restyle audit:art/ 裡的原 GIF 也抓得到" || bad "audit gif" "$o"
o="$(node --input-type=module -e "import { itemState, contentSha } from '$K/scripts/restyle.mjs'; const it={id:'symbol.wild',subject:'koi',role:'symbol-wild',gen_aspect:'square'}; const s1={style:'ukiyo-e',palette:'red'}, s2={style:'ukiyo-e',palette:'warm amber'}; const e=[{e:{kind:'item',id:'symbol.wild',file:'symbol.wild-1.png',status:'ok',verdict:'accepted',anchor_sha:'A',subject_sha:contentSha(it,s1)}}]; const a=itemState(e,it,'A',false,s1).skip, b=itemState(e,it,'A',false,s2).skip; console.log(a,b); process.exit(a&&!b?0:1)")" && ok "restyle itemState:只改 style.json 的風格描述 → 不再跳過(要重畫)" || bad "itemState 風格變更" "$o"
o="$(node --input-type=module -e "import { validate } from '$K/schemas/validate.mjs'; import { readFileSync } from 'node:fs'; const p=JSON.parse(readFileSync('$PL','utf8')); p.source_url='https://demo.vendor.com/slot/?token=abc&playerId=u42'; const e=validate('plan',p); console.log(JSON.stringify(e)); process.exit(e.some(x=>x.includes('查詢字串'))?0:1)")" && ok "validate plan:source_url 帶查詢字串(token / 帳號)→ 不通過" || bad "source_url query" "$o"
o="$(node --input-type=module -e "import { measureSlices } from '$K/scripts/sprite.mjs'; const W=300,H=200,d=Buffer.alloc(W*H*4); for(let y=0;y<H;y++)for(let x=0;x<W;x++){const o=(y*W+x)*4; const edge=x<8||y<8||x>=W-8||y>=H-8; const corner=(x<30||x>=W-30)&&(y<30||y>=H-30); const c=edge||corner?[220,180,40]:[120,20,20]; d[o]=c[0];d[o+1]=c[1];d[o+2]=c[2];d[o+3]=255;} const r=measureSlices({width:W,height:H,data:d},1); console.log(JSON.stringify(r.border1x)); process.exit(r.border1x.left>=30&&r.border1x.top>=30?0:1)")" && ok "sprite slices:四角花飾比邊框厚 → 切線在花飾外側" || bad "slices 四角" "$o"
o="$(node --input-type=module -e "import { itemState, contentSha } from '$K/scripts/restyle.mjs'; const it={id:'brand.logo',subject:'title plate',role:'logo',gen_aspect:'landscape'}; const st={style:'s'}; const e=[{e:{kind:'item',id:'brand.logo',file:'brand.logo-1.png',status:'ok',verdict:'accepted',anchor_sha:'A',subject_sha:contentSha(it,st,{title:'Jade Fortune'})}}]; const a=itemState(e,it,'A',false,st,{title:'Jade Fortune'}).skip, b=itemState(e,it,'A',false,st,{title:'Ruby Rush'}).skip; console.log(a,b); process.exit(a&&!b?0:1)")" && ok "restyle itemState:改了新標題(plan.title)→ logo 要重畫" || bad "itemState 標題" "$o"
o="$(node --input-type=module -e "import { planSources, stemHashes } from '$K/scripts/stems.mjs'; const r=planSources({images:[{url:'https://x.example/a/placeholder.png',aliases:['https://x.example/a/sym_tiger.png'],sha256:'a'.repeat(64),width:4,height:4}]}); const t=stemHashes(['tiger'])[0]; process.exit(r.source_stems.includes(t)?0:1)" 2>&1)" && ok "stems planSources:同一張圖的其他網址(aliases)也拆詞幹" || bad "aliases 詞幹" "$o"
mkdir -p "$RW/badm/art/out/20261201-restyle" && cp "$PL" "$RW/badm/plan.json" && echo '{broken' > "$RW/badm/art/out/20261201-restyle/manifest.json"; o="$(R pending --plan "$RW/badm/plan.json" --art "$RW/badm/art" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '壞了' && ok "restyle:manifest 壞掉 → 結束碼 2(不當成空的)" || bad "manifest 壞掉" "$o"
o="$(node --input-type=module -e "import { measureSlices } from '$K/scripts/sprite.mjs'; const W=480,H=320,d=Buffer.alloc(W*H*4); for(let y=0;y<H;y++)for(let x=0;x<W;x++){const o=(y*W+x)*4; const edge=x<8||y<8||x>=W-8||y>=H-8; const speck=(x===250||x===251)&&(y===160||y===161); const c=edge||speck?[220,180,40]:[120,20,20]; d[o]=c[0];d[o+1]=c[1];d[o+2]=c[2];d[o+3]=255;} const r=measureSlices({width:W,height:H,data:d},1); console.log(JSON.stringify(r.border1x),r.ok); process.exit(r.ok&&r.border1x.left<=10&&r.border1x.top<=10?0:1)")" && ok "sprite slices:中段有 2 px 小斑點 → 不當成邊框(量到的仍是 8 px 邊框)" || bad "slices 斑點" "$o"
echo x > "$RW/inv-file"; o="$(HOME="$REAL_HOME" node "$K/scripts/inventory.mjs" "http://127.0.0.1:1/" --out "$RW/inv-file" 2>&1)"; [ $? -eq 2 ] && ok "inventory:--out 是檔案 → 結束碼 2" || bad "inventory --out 檔案" "$o"
o="$(node --input-type=module -e "import { measureSlices } from '$K/scripts/sprite.mjs'; let seed=7; const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647; const W=480,H=320,d=Buffer.alloc(W*H*4); for(let y=0;y<H;y++)for(let x=0;x<W;x++){const o=(y*W+x)*4; const edge=x<8||y<8||x>=W-8||y>=H-8; const noise=!edge&&rnd()<0.02; const c=edge?[220,180,40]:noise?[200,200,200]:[120,20,20]; d[o]=c[0];d[o+1]=c[1];d[o+2]=c[2];d[o+3]=255;} const r=measureSlices({width:W,height:H,data:d},1); console.log(JSON.stringify(r.border1x),r.ok,JSON.stringify(r.errors)); process.exit(r.ok&&r.border1x.left<=10&&r.border1x.top<=10?0:1)")" && ok "sprite slices:中段有 2% 零星雜訊(AI 圖常見)→ 照樣量到 8 px 邊框、通過" || bad "slices 雜訊" "$o"
o="$(node --input-type=module -e "import { validate } from '$K/schemas/validate.mjs'; import { readFileSync } from 'node:fs'; import { stemHashes } from '$K/scripts/stems.mjs'; const p=JSON.parse(readFileSync('$PL','utf8')); p.source_stems=[...(p.source_stems??[]),...stemHashes(['dragon','palace'])]; p.title='Dragon Palace Deluxe'; p.items[0]={...p.items[0],id:p.items[0].group+'.clean'}; const e=validate('plan',p); console.log(JSON.stringify(e)); process.exit(e.some(x=>x.startsWith('title'))&&e.some(x=>x.includes('.clean'))?0:1)")" && ok "validate plan:新標題用了原檔名的詞、id 以 .clean 結尾 → 不通過" || bad "plan title / .clean" "$o"
mkdir -p "$RW/nofp/restyle" && echo '{"version":1}' > "$RW/nofp/restyle/plan.json"; o="$(R audit --art "$RW/nofp" --plan "$RW/nofp/restyle/plan.json" 2>&1)"; [ $? -eq 2 ] && ok "restyle audit:plan 沒有 source_fingerprints → 結束碼 2(不當成通過)" || bad "audit 沒指紋" "$o"
o="$(node --input-type=module -e "import { itemState, contentSha } from '$K/scripts/restyle.mjs'; const st={style:'s'}; const i1={id:'s.w',subject:'S1',role:'symbol-wild',gen_aspect:'square'}, i2={...i1,subject:'S2'}; const e=[{e:{kind:'item',id:'s.w',file:'s.w-1.png',status:'ok',verdict:'accepted',anchor_sha:'A',subject_sha:contentSha(i1,st)}},{e:{kind:'item',id:'s.w',file:'s.w-2.png',status:'ok',verdict:'rejected',anchor_sha:'A',subject_sha:contentSha(i2,st)}}]; const r=itemState(e,i1,'A',false,st).skip; process.exit(r?0:1)")" && ok "restyle itemState:別的 subject 下的 rejected 不影響改回原 subject 時沿用 accepted" || bad "itemState 跨 subject rejected" "$o"
o="$(node --input-type=module -e "import { validate } from '$K/schemas/validate.mjs'; import { readFileSync } from 'node:fs'; const p=JSON.parse(readFileSync('$PL','utf8')); const b=p.items[0]; p.items=Array.from({length:12},(_, k)=>({...b,id:b.group+'.n'+k})); p.items[1].id=b.group+'.btn-2'; delete p.items[11].subject; const e=validate('plan',p); console.log(JSON.stringify(e)); process.exit(e.some(x=>x.startsWith('items[1](')&&x.includes('-數字'))?0:1)")" && ok "validate plan:items[11] 有 schema 錯誤時 items[1] 的語意檢查照常進行" || bad "validate items 前綴" "$o"
o="$(node --input-type=module -e "import { measureSlices } from '$K/scripts/sprite.mjs'; const W=200,H=120,d=Buffer.alloc(W*H*4); for(let y=0;y<H;y++)for(let x=0;x<W;x++){const o=(y*W+x)*4; const b=(x>=1&&x<=2)||(y>=1&&y<=2)||(x>=W-3&&x<=W-2)||(y>=H-3&&y<=H-2); const c=b?[220,180,40]:[120,20,20]; d[o]=c[0];d[o+1]=c[1];d[o+2]=c[2];d[o+3]=255;} const r=measureSlices({width:W,height:H,data:d},1); console.log(JSON.stringify(r.border1x)); process.exit(r.border1x.left===3&&r.border1x.top===3?0:1)")" && ok "sprite slices:2 px 細框外面還有一圈底色 → 量到 3(不是 0)" || bad "slices 外圈底色" "$o"
o="$(node --input-type=module -e "import { itemState, contentSha } from '$K/scripts/restyle.mjs'; const st={style:'s'}; const it={id:'s.w',subject:'S',role:'symbol-wild',gen_aspect:'square'}; const h=contentSha(it,st); const e=[{e:{kind:'item',id:'s.w',file:'s.w-1.png',status:'ok',verdict:'accepted',anchor_sha:'A',subject_sha:h}},{e:{kind:'item',id:'s.w',file:'s.w-2.png',status:'ok',verdict:null,anchor_sha:'A',subject_sha:h}}]; const r=itemState(e,it,'A',false,st); console.log(JSON.stringify(r.reason)); process.exit(!r.skip&&r.undecided?0:1)")" && ok "restyle itemState:重做後的新圖還沒判定 → 不跳過(先判定那張)" || bad "itemState 未判定" "$o"
o="$(node --input-type=module -e "import { isLocalUrl } from '$K/schemas/validate.mjs'; const loc=['http://0.1.2.3/','http://[::]:8080/','http://[::c0a8:105]/','http://[64:ff9b::c0a8:105]/']; const bad=loc.filter(u=>!isLocalUrl(u)); console.log(JSON.stringify(bad)); process.exit(bad.length?1:0)")" && ok "validate isLocalUrl:0.x、[::]、IPv4-compatible、NAT64 都算區網" || bad "isLocalUrl 補強" "$o"
o="$(R verdict --out-dir "$RW/notstage" --item symbol.high1 --n 1 accepted 2>&1)"; [ $? -eq 2 ] && ok "restyle verdict:--out-dir 不是 *-restyle → 結束碼 2" || bad "verdict out-dir" "$o"
o="$(node --input-type=module -e "import { itemState, contentSha } from '$K/scripts/restyle.mjs'; const st={style:'s'}; const it={id:'s.w',subject:'S',role:'symbol-wild',gen_aspect:'square'}; const h=contentSha(it,st); const e=[{e:{kind:'item',id:'s.w',file:'s.w-1.png',status:'ok',verdict:null,anchor_sha:'A',subject_sha:h}}]; const r=itemState(e,it,'A',false,st); process.exit(r.undecided&&!r.skip?0:1)")" && ok "restyle itemState:第一張出圖後還沒判定(沒有 accepted)也算 undecided → 不再送出" || bad "itemState 第一張未判定" "$o"
o="$(R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-x --timeout 900 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '840' && ok "restyle gen:--timeout 超過 840 秒 → 結束碼 2" || bad "gen timeout 上限" "$o"
mkdir -p "$RW/rp/assets"; echo '{"version":1,"assets":[{"id":"ui.panel","width":150,"height":100,"stretchTo":[300,100]}]}' > "$RW/rp/assets/assets.json"; o="$(node --input-type=module -e "import { needsReprocess } from '$K/scripts/restyle.mjs'; const a=needsReprocess('$RW/rp',{id:'ui.panel',width:150,height:100,stretch_to:[300,100]}), b=needsReprocess('$RW/rp',{id:'ui.panel',width:225,height:150,stretch_to:[450,150]}); console.log(JSON.stringify([a,b])); process.exit(a===null&&b?0:1)")" && ok "restyle needsReprocess:已交付的尺寸 / stretchTo 和 plan 不同 → 要重做後處理(不重畫)" || bad "needsReprocess" "$o"
o="$(node --input-type=module -e "import { stemHits, stemHashes } from '$K/scripts/stems.mjs'; const st=new Set(stemHashes(['cherries'])); const a=stemHits('a bunch of cherries', st, ['cherry']), b=stemHits('a bunch of cherries', st, []); console.log(JSON.stringify([a,b])); process.exit(a.length===0&&b.length>0?0:1)")" && ok "stems:允許詞 cherry 也放行 cherries" || bad "allowed 複數" "$o"
mkdir -p "$RW/avart/restyle" && printf 'AVIFDATA' > "$RW/avart/restyle/x.avif" && h=$(shasum -a 256 "$RW/avart/restyle/x.avif" | cut -c1-16) && echo "{\"source_fingerprints\":[{\"sha256\":\"$h\",\"width\":1,\"height\":1}]}" > "$RW/avart/restyle/plan.json"; o="$(R audit --art "$RW/avart" --plan "$RW/avart/restyle/plan.json" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'x.avif' && ok "restyle audit:art/ 裡的原 AVIF 也抓得到" || bad "audit avif" "$o"
o="$(node --input-type=module -e "import { stemHits, stemHashes } from '$K/scripts/stems.mjs'; const st=new Set(stemHashes(['btn_koi.png','sym_fox.png'])); const a=stemHits('golden koi and a red fox', st); console.log(JSON.stringify(a)); process.exit(a.includes('koi')&&a.includes('fox')&&!a.includes('red')?0:1)")" && ok "stems:3 個字母的原檔名詞(koi、fox)也擋;btn / sym / png 這類通用詞不算" || bad "stems 短詞" "$o"
o="$(R pending --plan "$PL" --redo nope 2>&1)"; [ $? -eq 2 ] && ok "restyle pending:--redo 的 id 不在 plan → 結束碼 2" || bad "pending redo id" "$o"
cp "$RO/manifest.json" "$RW/m.bak"; node -e 'const f=process.argv[1],fs=require("fs"),m=JSON.parse(fs.readFileSync(f,"utf8"));const e=[...m.items].reverse().find(x=>x.kind==="item"&&x.id==="symbol.high1"&&x.anchor_sha);m.items.push({...e,uid:"inflight-test",status:"pending",verdict:null,file:null,at:new Date().toISOString()});fs.writeFileSync(f,JSON.stringify(m,null,1))' "$RO/manifest.json"
n0=$(cnt); o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-5 --redo 2>&1)"; rc=$?; cp "$RW/m.bak" "$RO/manifest.json"; [ $rc -eq 2 ] && echo "$o" | grep -q '平行' && [ "$(cnt)" = "$n0" ] && ok "restyle gen:同 id 有 15 分鐘內的 pending(平行的 gen 正在出圖)→ 結束碼 2、不送出" || bad "gen in-flight" "rc=$rc $o"
R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-3 --redo >/dev/null && R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-3 --redo >/dev/null
n0=$(cnt); o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-3 --redo 2>&1)"; rc=$?
[ $rc -eq 5 ] && [ "$(cnt)" = "$n0" ] && [ -s "$RO/symbol.high1-3.png" ] && [ ! -e "$RO/symbol.high1-4.png" ] && [ "$(jq_ 'j.used' < "$RB")" = 6 ] && ok "restyle gen:同 id 同雜湊已成功生成 3 張(重做 2 次)→ 結束碼 5,不送出、不記張數(失敗的嘗試不算)" || bad "gen 3 次上限" "rc=$rc $o"
n0=$(cnt); o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-4)" && echo "$o" | grep -q '"undecided":true' && [ "$(cnt)" = "$n0" ] && o2="$(R pending --plan "$PL")" && [ "$(echo "$o2" | jq_ 'j.undecided.some(u=>u.id==="symbol.high1")')" = true ] && ok "restyle gen / pending:重做後的新圖還沒判定 → 不記帳不送出、交回那張;pending 列在 undecided" || bad "gen undecided" "$o ${o2:-}"
pmod 'p.items[0].subject="a red paper lamp with cotton tassels"' "$RW/pnew.json"; cp "$RW/pnew.json" "$PL"
o="$(R gen --plan "$PL" --item symbol.high1 --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-3)" && [ -s "$RO/symbol.high1-4.png" ] && ok "restyle gen:改了 subject(雜湊不同)→ 重畫(計數重新算)" || bad "gen 改題材" "$o"
o="$(R pick --plan "$PL" --trial "$RO/trial-2.png" 2>&1)"; rc=$?
[ $rc -eq 2 ] && echo "$o" | grep -q '"affected":\["symbol.high1"\],"count":1' && [ "$(jq_ 'j.trial' < "$RA/restyle/style.json")" = 1 ] && ok "restyle pick:已選定 1、要換 2 沒加 --repick → 結束碼 2,列出受影響的 id 與張數" || bad "pick 換選" "rc=$rc $o"
o="$(R pick --plan "$PL" --trial "$RO/trial-1.png")" && echo "$o" | grep -q '"reused":true' && ok "restyle pick:同一張 → 沿用" || bad "pick 沿用" "$o"
o="$(FAKE_CODEX_MODE=violation R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-4 2>&1)"; rc=$?
[ $rc -eq 7 ] && ! echo "$o" | grep -q 'sk_FAKELEAK0123456789' && [ ! -e "$RO/symbol.wild-1.png" ] && [ "$(jq_ '(e=>e.status.startsWith("不符合")+":"+e.file+":"+e.n)(j.items.at(-1))' < "$RO/manifest.json")" = "true:null:null" ] \
  && ok "restyle gen:Codex 用了白名單以外的工具 → 結束碼 7、不採用、manifest 同一筆更新成不符合" || bad "gen violation" "rc=$rc $o"
o="$(FAKE_CODEX_MODE=noimage R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-4 2>&1)"; rc=$?
[ $rc -eq 3 ] && echo "$o" | grep -q '"quota":true' && ok "restyle gen:沒出圖(額度上限)→ 結束碼 3、quota:true" || bad "gen noimage" "rc=$rc $o"
o="$(FAKE_CODEX_MODE=slow R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-4 --timeout 2 2>&1)"; rc=$?; sleep 1
[ $rc -eq 4 ] && ! pgrep -f 'fake-codex.mjs exec' >/dev/null && [ "$(jq_ 'j.items.at(-1).status' < "$RO/manifest.json")" = "逾時" ] && ok "restyle gen:逾時 → 結束碼 4、殺程序群組" || bad "gen 逾時" "rc=$rc $o"
( FAKE_CODEX_MODE=slow R gen --plan "$PL" --item symbol.low-a --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-sig >/dev/null 2>&1 ) & PS=$!; sleep 2; pkill -TERM -f 'restyle.mjs gen .*--run r-sig'; wait $PS 2>/dev/null; sleep 1
[ ! -e "$RO/symbol.low-a-1.png" ] && ! ls -A "$RO" | grep -q '\.part$' && ! pgrep -f 'fake-codex.mjs exec' >/dev/null && [ "$(jq_ 'j.items.at(-1).status' < "$RO/manifest.json")" = "被中止" ] \
  && ok "restyle gen:被 SIGTERM 中止 → 不留佔位檔、codex 一起結束、manifest 同一筆改成被中止" || bad "gen SIGTERM" "$(ls -A "$RO") $(jq_ 'j.items.at(-1)' < "$RO/manifest.json")"
n0=$(cnt); o="$(FAKE_CODEX_LOGIN=apikey R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-5 2>&1)"; rc=$?
u0="$(jq_ 'j.used' < "$RB")"; [ $rc -eq 2 ] && echo "$o" | grep -q ChatGPT && [ "$(cnt)" = "$n0" ] && ok "restyle gen:不是 ChatGPT 登入 → 結束碼 2,不送出、不記張數" || bad "gen apikey" "rc=$rc $o"
o="$(R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --limit 3 --run r-5 2>&1)"; rc=$?
[ $rc -eq 2 ] && echo "$o" | grep -q '已取消' && [ "$(cnt)" = "$n0" ] && [ "$(jq_ 'j.used' < "$RB")" = "$u0" ] && ok "restyle gen:帶舊的 --limit → 結束碼 2(上限已取消),不送出、不記張數" || bad "gen --limit 已取消" "rc=$rc $o"

# budget 核對
o="$(R budget --art "$RA")" && [ "$(echo "$o" | jq_ 'j.used+":"+j.consistent+":"+j.diff+":"+("limit" in j)')" = "$u0:true:0:false" ] && ok "restyle budget:累計 = 所有 *-restyle manifest 的 trial|item 筆數(consistent)" || bad "budget 一致" "$o"
node -e 'const fs=require("fs"),f=process.argv[1],b=JSON.parse(fs.readFileSync(f));b.used+=2;fs.writeFileSync(f,JSON.stringify(b))' "$RB"
o="$(R budget --art "$RA")" && [ "$(echo "$o" | jq_ 'j.used+":"+j.consistent+":"+j.diff')" = "$((u0 + 2)):false:2" ] && ok "restyle budget:累計檔比 manifest 多(程序被強制終止)→ consistent:false、差額、取較大者" || bad "budget 不一致" "$o"
mkdir -p "$RA/out/20261202-restyle"; node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],JSON.stringify({items:[1,2,3,4].map(i=>({kind:"item",id:"symbol.wild",n:null,status:"pending"}))}))' "$RA/out/20261202-restyle/manifest.json"
o="$(R budget --art "$RA")" && [ "$(echo "$o" | jq_ 'j.used+":"+j.consistent+":"+j.diff')" = "$((u0 + 4)):false:-2" ] && ok "restyle budget:跨日期目錄加總;manifest 比累計檔多 → 取 manifest 筆數" || bad "budget 跨日期" "$o"
o="$(R gen --plan "$PL" --item symbol.wild --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-6 2>&1)"; [ $? -eq 0 ] && [ "$(jq_ 'j.used' < "$RB")" = $((u0 + 5)) ] && [ "$(jq_ '"limit" in j' < "$RB")" = false ] && ok "restyle gen:沒有張數上限照常送出;記帳從較大的已用張數 +1、累計檔不寫 limit" || bad "gen 無上限記帳" "$o $(cat "$RB")"
rm -rf "$RA/out/20261202-restyle"
# 端到端:面板 gen → clean → fit --margin 0 → check --full-bleed → slices;背景 gen → cover → check --opaque
o="$(R gen --plan "$PL" --item ui.panel --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-7)" && PF="$(echo "$o" | jq_ 'j.file')" && d="$(S density --width 300 --height 200)" \
  && DW="$(echo "$d" | jq_ 'j.width')" && DH="$(echo "$d" | jq_ 'j.height')" && DD="$(echo "$d" | jq_ 'j.density')" && [ "$(node "$K/scripts/comfy.mjs" pngsize "$PF")" = '{"width":144,"height":96}' ] \
  && o1="$(S clean "$PF" --out "$RO/stage/ui/ui.panel.clean.png")" && o2="$(S fit "$RO/stage/ui/ui.panel.clean.png" --out "$RO/stage/ui/ui.panel.png" --width "$DW" --height "$DH" --margin 0)" \
  && o3="$(S check "$RO/stage/ui/ui.panel.png" --width "$DW" --height "$DH" --full-bleed)" && o4="$(S slices "$RO/stage/ui/ui.panel.png" --density "$DD" --out "$RO/stage/ui/ui.panel-slices.png")" \
  && [ "$(echo "$o4" | jq_ 'j.nineSlice.every(v=>v>=18&&v<=24)')" = true ] \
  && ok "端到端 nineSlice:gen 面板(橫圖、邊框等寬、中段素色)→ clean → fit --margin 0 → check --full-bleed → slices 通過 $(echo "$o4" | jq_ 'JSON.stringify(j.nineSlice)')" || bad "端到端 nineSlice" "$o | $o1 | $o2 | $o3 | $o4"
o="$(R gen --plan "$PL" --item bg.main --ref "$RA/restyle/anchor.png" --out-dir "$RO" --budget "$RB" --run r-7)" && BF="$(echo "$o" | jq_ 'j.file')" \
  && o1="$(S cover "$BF" --out "$RO/stage/bg/bg.main.png" --width 2048 --height 1152)" && o2="$(S check "$RO/stage/bg/bg.main.png" --width 2048 --height 1152 --opaque)" \
  && ok "端到端背景:gen(不透明滿版橫圖)→ cover → check --opaque 通過" || bad "端到端背景" "$o | ${o1:-} | ${o2:-}"

# audit
o="$(R audit --art "$RA" --plan "$PL")" && ok "restyle audit:art/ 沒有原圖(只有 Codex 產出)" || bad "audit 乾淨" "$o"
curl -s -o "$RA/restyle/copied.png" "http://127.0.0.1:$SPORT/slot/assets/bg_dragon_palace.png"
node --input-type=module -e "const { encodePng } = await import(process.argv[1] + '/scripts/sprite.mjs'); const fs = await import('node:fs'); const d = Buffer.alloc(32 * 32 * 4); for (let i = 0; i < 32 * 32; i++) { d[i * 4] = 255; d[i * 4 + 3] = 255; } const p = encodePng({ width: 32, height: 32, data: d }); fs.writeFileSync(process.argv[2], Buffer.concat([p.subarray(0, 33), Buffer.from([0, 0, 0, 0, 0x74, 0x45, 0x58, 0x74, 0x2c, 0x3b, 0x9e, 0x89]), p.subarray(33)]));" "$K" "$RA/restyle/frame.png"
o="$(R audit --art "$RA" --plan "$PL" 2>/dev/null)"; rc=$?
[ $rc -eq 1 ] && echo "$o" | grep -q '"file":"restyle/copied.png","match":"file"' && echo "$o" | grep -q '"file":"restyle/frame.png","match":"pixels"' && ok "restyle audit:原圖複本(檔案雜湊)與圖集 frame 裁出重存的(像素雜湊)→ 結束碼 1 並列出" || bad "audit 命中" "rc=$rc $o"
rm -f "$RA/restyle/copied.png" "$RA/restyle/frame.png"
o="$(R audit --art "$RW/no-art" --plan "$RW/no-art/restyle/plan.json" --allow-missing)" && echo "$o" | grep -q '"missing":true' && ok "restyle audit --allow-missing:art/ 還不存在 → 通過(missing: true)" || bad "audit 沒有 art" "$o"
o="$(R audit --art "$RW/no-art" --plan "$PL" 2>&1)"; [ $? -eq 2 ] && ok "restyle audit:art/ 不存在又沒加 --allow-missing → 結束碼 2" || bad "audit 沒有 art 未放行" "$o"
o="$(C scrub-check "$RW/no-art" --paths --allow-missing)" && echo "$o" | grep -q 'missing: true' && echo "$o" | grep -q '^hits=0$' && ok "scrub-check --allow-missing:目錄不存在 → hits=0、missing: true、結束碼 0" || bad "scrub-check 目錄不存在" "$o"
o="$(C scrub-check "$RW/no-art" --paths 2>&1)"; [ $? -eq 2 ] && ok "scrub-check:目錄不存在又沒加 --allow-missing → 結束碼 2" || bad "scrub-check 目錄不存在未放行" "$o"
o="$(node --input-type=module -e "import { isLocalUrl } from '$K/schemas/validate.mjs'; const loc=['http://nas:8080/','http://nas.local.:8080/s','http://localhost./','http://qa.corp.internal/s','http://box.lan/','http://h.home.arpa/','http://x.localdomain/','http://[::ffff:c0a8:105]/','http://[::ffff:192.168.1.5]/'], pub=['https://example.com/slot/','https://cdn.games.io/a','http://8.8.8.8/']; const bad=[...loc.filter(u=>!isLocalUrl(u)),...pub.filter(u=>isLocalUrl(u))]; console.log(JSON.stringify(bad)); process.exit(bad.length?1:0)")" && ok "validate isLocalUrl:單段主機名、內網尾碼、IPv4-mapped IPv6 都算本機 / 區網;公開網域不算" || bad "isLocalUrl 擴充" "$o"

# cleanup
ST="$RO/stage"; mkdir -p "$ST/symbols" "$RW/notstage"; for f in symbol.high1.png symbol.high1-slices.png symbol.high1.clean.png symbol.high1-2.png symbol.high10.png symbol.high1-alt.png symbol.high1.big.png; do echo x > "$ST/symbols/$f"; done; echo x > "$RW/notstage/a.png"
o="$(R cleanup --art "$RA" --stage "$ST" --item symbol.high1)" && [ ! -e "$ST/symbols/symbol.high1.png" ] && [ ! -e "$ST/symbols/symbol.high1-slices.png" ] && [ ! -e "$ST/symbols/symbol.high1.clean.png" ] && [ -e "$ST/symbols/symbol.high1-2.png" ] && [ -e "$ST/symbols/symbol.high1-alt.png" ] && [ -e "$ST/symbols/symbol.high1.big.png" ] && [ -e "$ST/symbols/symbol.high10.png" ] && ok "restyle cleanup --item:只刪該項的輸出(symbol.high10 不動)" || bad "cleanup item" "$o $(ls "$ST/symbols")"
o="$(R cleanup --stage "$RW/notstage" 2>&1)"; rc1=$?; o2="$(R cleanup --stage "$RA/restyle" 2>&1)"; rc2=$?; o3="$(R cleanup --tmp "$RW/notstage" 2>&1)"; rc3=$?; o4="$(R cleanup --stage "$ST/../../../restyle" 2>&1)"; rc4=$?
[ $rc1 -eq 2 ] && [ $rc2 -eq 2 ] && [ $rc3 -eq 2 ] && [ $rc4 -eq 2 ] && [ -e "$RW/notstage/a.png" ] && [ -e "$RA/restyle/plan.json" ] && ok "restyle cleanup:stage / tmp 範圍外(含 ..)→ 結束碼 2,不刪" || bad "cleanup 範圍" "$rc1 $rc2 $rc3 $rc4 $o $o2 $o3 $o4"
GAKROOT="$(node -e 'console.log(require("os").tmpdir())')/game-art-kit"; [ -d "$GAKROOT" ] && GAKROOT_EXISTED=1 || GAKROOT_EXISTED=0; TT="$GAKROOT/gak-selftest-$$"; mkdir -p "$TT/run1"; echo x > "$TT/run1/shot-1.png"
mkdir -p "$TT/projx"; o="$(R cleanup --tmp "$TT" 2>&1)"; [ $? -eq 2 ] && [ -d "$TT/projx" ] && ok "restyle cleanup:--tmp 是 <name> 那層(不是派工 id)→ 結束碼 2、不刪" || bad "cleanup tmp 層級" "$o"; rm -rf "$TT/projx"
mkdir -p "$RW/pixi/scripts/schemas"; cp "$K/schemas/validate.mjs" "$K/schemas/assets.schema.json" "$K/schemas/needs.schema.json" "$RW/pixi/scripts/schemas/"; echo '{"version":1,"design":{"width":1280,"height":720},"needs":[{"id":"ui.panel","type":"ui","group":"ui","purpose":"p","width":300,"height":100}]}' > "$RW/pixi/n.json"; o="$(node "$RW/pixi/scripts/schemas/validate.mjs" needs "$RW/pixi/n.json" 2>&1)" && ok "validate.mjs 只複製到遊戲專案(沒有 stems.mjs)時 needs 驗證照常可用" || bad "validate 單獨複製" "$o"
mkdir -p "$RW/other/art/out/20261101-restyle/stage/x"; o="$(R cleanup --art "$RA" --stage "$RW/other/art/out/20261101-restyle/stage" 2>&1)"; [ $? -eq 2 ] && [ -d "$RW/other/art/out/20261101-restyle/stage/x" ] && ok "restyle cleanup:別的專案的 stage(不在 --art 的 out/ 底下)→ 結束碼 2、不刪" || bad "cleanup 跨專案" "$o"
echo '{broken' > "$RW/bb.json"; mkdir -p "$RW/bbart/restyle"; cp "$RW/bb.json" "$RW/bbart/restyle/budget.json"; o="$(R budget --art "$RW/bbart" 2>&1)"; rc=$?; [ $rc -eq 2 ] && ok "restyle budget:累計檔壞掉 → 結束碼 2" || bad "budget 壞檔" "rc=$rc $o"
# 玩法規格(gameplay.md)
o="$(R plan-sources --inventory "$RW/inv-rules.json" --plan "$PL")" && [ "$(echo "$o" | node -e 'const fs=require("fs"),o=JSON.parse(fs.readFileSync(0)),p=JSON.parse(fs.readFileSync(process.argv[1]));console.log(Object.keys(o).sort().join()==="source_fingerprints,source_stems"&&p.source_fingerprints.every(f=>o.source_fingerprints.some(g=>g.sha256===f.sha256))&&p.source_stems.every(h=>o.source_stems.includes(h))&&o.source_fingerprints.some(f=>f.sha256==="abcdefabcdefabcd"))' "$PL")" = true ] && ok "restyle plan-sources --plan:新的說明頁盤點併入 plan 現有的指紋與詞幹(只加不刪)" || bad "plan-sources --plan" "$o"
GPF="$RA/restyle/gameplay.md"; cp "$K/templates/gameplay.md" "$GPF"
o="$(R gameplay --plan "$PL" 2>&1)"; rc=$?; [ $rc -eq 1 ] && echo "$o" | grep -q '「盤面」是空的' && echo "$o" | grep -q '少了 plan 裡的符號' && ok "restyle gameplay:沒填的範本 → 結束碼 1,列出空的節與缺的符號" || bad "gameplay 範本" "rc=$rc $o"
gp() { cat > "$GPF" <<GP
# 玩法規格

## 盤面

5 軸 × 3 列,沒有連鎖消除。

## 中獎計算

20 條固定線,從左到右,最少 3 連。

## 符號與賠率

| item id | 角色 | 3 連 | 4 連 | 5 連 |
|---|---|---|---|---|
| symbol.high1 | 高分 | 10 | 50 | 200 |
| symbol.wild | Wild | 20 | 100 | 500 |
| ${1:-symbol.low-a} | 低分 | 2 | 5 | 20 |

## 特殊符號

symbol.wild 代替所有一般符號。

## 特殊玩法

${2:-無}

## 押注

每線 1–10,共 10 級。

## 流程

押注 → 轉動 → 由左到右停輪 → 中獎線閃爍並顯示金額。

## 無法從畫面判定

實際機率 / RTP 在對方伺服器,看不到;試玩版用自己的權重模擬。
GP
}
gp; o="$(R gameplay --plan "$PL")" && [ "$(echo "$o" | jq_ 'j.ok+":"+j.symbols')" = "true:3" ] && ok "restyle gameplay:填好的玩法規格通過(符號表 = plan 的 symbol-* id)" || bad "gameplay 通過" "$o"
gp symbol.cherry; o="$(R gameplay --plan "$PL" 2>&1)"; rc=$?; [ $rc -eq 1 ] && echo "$o" | grep -q 'symbol.low-a' && echo "$o" | grep -q '沒有的符號 id:symbol.cherry' && ok "restyle gameplay:符號表用了 plan 沒有的 id、漏了 symbol.low-a → 結束碼 1" || bad "gameplay 符號表" "rc=$rc $o"
gp symbol.low-a "免費遊戲 10 次,詳見 https://example.test/help;觸發時有 dragon 動畫"; o="$(R gameplay --plan "$PL" 2>&1)"; rc=$?; [ $rc -eq 1 ] && echo "$o" | grep -q '不寫網址' && echo "$o" | grep -q 'dragon' && ok "restyle gameplay:寫了網址與原檔名的詞 → 結束碼 1" || bad "gameplay 網址 / stems" "rc=$rc $o"
gp; sed -i.bak 's/^## 押注$/## 下注/' "$GPF"; o="$(R gameplay --plan "$PL" 2>&1)"; rc=$?; [ $rc -eq 1 ] && echo "$o" | grep -q '節標題要剛好是' && ok "restyle gameplay:改了節標題 → 結束碼 1" || bad "gameplay 標題" "rc=$rc $o"
gp; sed -i.bak 's#^實際機率 / RTP.*#全部看得到。#' "$GPF"; o="$(R gameplay --plan "$PL" 2>&1)"; rc=$?; [ $rc -eq 1 ] && echo "$o" | grep -q 'RTP' && ok "restyle gameplay:沒寫機率 / RTP 看不到 → 結束碼 1" || bad "gameplay RTP" "rc=$rc $o"
gp; o="$(R gameplay --plan "$PL" --deny 'Lucky Koi' --deny '金龍' --deny '固定線' 2>&1)"; rc=$?; o2="$(R gameplay --plan "$PL" --deny 'lucky koi' --deny 'wil' 2>&1)"; rc2=$?
[ $rc -eq 1 ] && echo "$o" | grep -q '第 3 個' && ! echo "$o" | grep -q '固定線' && [ $rc2 -eq 0 ] && ok "restyle gameplay --deny:說明頁看到的原名稱出現在文中 → 結束碼 1,只寫第幾個、不回顯;整詞比對(wil 不撞 wild)" || bad "gameplay --deny" "rc=$rc $o / rc2=$rc2 $o2"
sed -i.bak 's/^5 軸 × 3 列,沒有連鎖消除。$/5 軸 × 3 列,金龍寶藏的盤面。/' "$GPF"; o="$(R gameplay --plan "$PL" --deny '金龍' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1 個' && ok "restyle gameplay --deny:中文原名稱用子字串比對" || bad "gameplay --deny 中文" "$o"
gp symbol.low-a "免費遊戲 10 次(TigerClaws 連寫也算)"; printf '\n<!-- 原作 Lucky Koi 的說明頁 -->\n' >> "$GPF"; o="$(R gameplay --plan "$PL" --deny 'Lucky Koi' --deny 'tiger claw' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1、2 個' && ok "restyle gameplay --deny:註解裡的原名稱、camelCase 連寫 + 複數也擋下" || bad "gameplay --deny 註解 / 連寫" "$o"
gp; node -e 'const fs=require("fs"),f=process.argv[1];let t=fs.readFileSync(f,"utf8");t=t.replace(/(## 符號與賠率\n\n)[\s\S]*?(\n## 特殊符號)/,"$1見無法從畫面判定。\n$2");fs.writeFileSync(f,t)' "$GPF"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:整節賠率看不到(只寫「見無法從畫面判定」、沒有表格)→ 通過" || bad "gameplay 賠率看不到" "$o"
gp; printf '\n' > /dev/null; node -e 'const fs=require("fs"),f=process.argv[1];let t=fs.readFileSync(f,"utf8");t=t.replace("\n## 特殊符號","\n線型:\n\n| 線 | 位置 |\n|:--|--:|\n| 1 | 中列 |\n\n## 特殊符號");fs.writeFileSync(f,t)' "$GPF"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:符號表後面另一張表(線型)不影響,只看第一張表、略過分隔行" || bad "gameplay 第二張表" "$o"
gp; { echo '前言'; cat "$GPF"; } > "$GPF.x" && mv "$GPF.x" "$GPF"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第一行' && ok "restyle gameplay:第一個非空行不是「# 玩法規格」→ 結束碼 1" || bad "gameplay 第一行" "$o"
gp; o="$(R gameplay --plan "$PL" --deny 'WILD' --deny 'Golden Horse')" && [ "$(echo "$o" | jq_ 'JSON.stringify(j.deny_ignored_generic)+":"+j.deny_checked')" = "[1]:1" ] && ok "restyle gameplay --deny:通用符號名(WILD)略過、列在 deny_ignored_generic" || bad "gameplay deny 通用詞" "$o"
gp "symbol.high1"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '重複:symbol.high1' && echo "$o" | grep -q 'symbol.low-a' && ok "restyle gameplay:符號表 id 重複 → 結束碼 1" || bad "gameplay 重複 id" "$o"
gp "bg.main"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '沒有的符號 id:bg.main' && ok "restyle gameplay:符號表列了非符號的 id(bg.main)→ 結束碼 1" || bad "gameplay 非符號 id" "$o"
gp symbol.low-a "詳見 game.vendor.com/help"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '網域' && ok "restyle gameplay:沒寫協定的網域也算網址 → 結束碼 1" || bad "gameplay 網域" "$o"
gp; node -e 'const fs=require("fs"),f=process.argv[1];let t=fs.readFileSync(f,"utf8");t=t.replace("## 符號與賠率\n\n","## 符號與賠率\n\n倍數 | 乘線注\n\n");fs.writeFileSync(f,t)' "$GPF"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:表格前有含 | 的文字行 → 以「下一行是分隔行」認表格起點" || bad "gameplay 表格起點" "$o"
cp "$K/templates/gameplay.md" "$GPF"; o="$(node --input-type=module -e "import { stemHashes } from '$K/scripts/stems.mjs'; import fs from 'fs'; const p=JSON.parse(fs.readFileSync('$PL')); p.source_stems=[...new Set([...p.source_stems, ...stemHashes(['jackpot_grand.png','243ways.png'])])]; fs.writeFileSync('$RW/pj.json', JSON.stringify(p));" && mkdir -p "$RW/pjart/restyle" && cp "$RW/pj.json" "$RW/pjart/restyle/plan.json" && R gameplay --plan "$RW/pjart/restyle/plan.json" --file "$GPF" 2>&1)"; echo "$o" | grep -q '「盤面」是空的' && ! echo "$o" | grep -q '原素材檔名' && ok "restyle gameplay:沒改過的範本註解(Ways、Jackpot)不算原檔名詞" || bad "gameplay 範本註解" "$o"
o="$(R plan-sources --inventory --plan "$PL" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '\-\-inventory 缺值' && ok "restyle plan-sources:--inventory 後面接旗標 → 結束碼 2、缺值" || bad "plan-sources 缺值" "$o"
gp symbol.low-a "Gonzo Quest 風格的免費遊戲;Wild Bonus 標題;Grand Jackpot 觸發"; o="$(R gameplay --plan "$PL" --deny "Gonzo's Quest" --deny 'Wild Bonus' --deny 'Ga' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1、2 個' && ! echo "$o" | grep -q '原素材檔名' && ok "restyle gameplay --deny:撇號(Gonzo's)、多詞通用名(Wild Bonus)照樣擋;短詞不誤判;jackpot 是玩法通用詞" || bad "gameplay deny 撇號 / 片語" "$o"
gp symbol.low-a "詳見 vendor.com 說明,倍數 1.5x"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '網域' && ok "restyle gameplay:沒有路徑的網域(vendor.com)也擋" || bad "gameplay 裸網域" "$o"
gp symbol.low-a "倍數 1.5x,線注 0.2"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:數字(1.5x、0.2)不算網域" || bad "gameplay 數字誤判" "$o"
gp symbol.low-a "說明見 192.168.1.20:8080/slot/help"; o="$(R gameplay --plan "$PL" 2>&1)"; r1=$?; gp symbol.low-a "說明見 localhost:3000/help"; o2="$(R gameplay --plan "$PL" 2>&1)"; r2=$?; [ $r1 -eq 1 ] && echo "$o" | grep -q '區網' && [ $r2 -eq 1 ] && echo "$o2" | grep -q '區網' && ok "restyle gameplay:區網 IP、localhost 也擋" || bad "gameplay 區網" "$o ${o2:-}"
pmod 'p.items.push({id:"symbol.club",group:"symbols",role:"symbol-low",type:"sprite",width:120,height:120,subject:"a carved cedar club suit",gen_aspect:"square"})' "$RA/restyle/plan-club.json"; gp symbol.low-a; node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("| symbol.low-a |","| symbol.club | 低分 | 1 | 2 | 3 |\n| symbol.low-a |"))' "$GPF"; o="$(R gameplay --plan "$RA/restyle/plan-club.json" --file "$GPF" --deny 'Lucky Koi' --deny ' ')" && [ "$(echo "$o" | jq_ 'j.deny_checked')" = 1 ] && ok "restyle gameplay:plan 的 id(symbol.club)不算網域;deny_checked 只算比對過的詞" || bad "gameplay id 像網域" "$o"; rm -f "$RA/restyle/plan-club.json"
gp symbol.low-a "Pokemon Riches 的免費遊戲"; o="$(R gameplay --plan "$PL" --deny 'Pokémon Riches' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1 個' && ok "restyle gameplay --deny:重音拉丁字母去重音後比對(Pokémon = Pokemon)" || bad "gameplay deny 重音" "$o"
gp symbol.low-a "2.Wild/Scatter 不能互相代替;另見 symbol.wild-2 的說明"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:2.Wild/、item id 的衍生檔名(symbol.wild-2)不算網域" || bad "gameplay 網域誤判" "$o"
cp "$K/templates/gameplay.md" "$GPF.tpl"; gp; { head -6 "$GPF.tpl"; tail -n +2 "$GPF"; } > "$GPF.x" && mv "$GPF.x" "$GPF"; rm -f "$GPF.tpl"; printf '詳見 Vendor.Games\n' >> "$GPF"; ln_=$(wc -l < "$GPF" | tr -d ' '); o3="$(R gameplay --plan "$PL" 2>&1)"; echo "$o3" | grep -q "第 $ln_ 行" && echo "$o3" | grep -q '整段刪掉' && ! echo "$o3" | grep -q '補空格即可\|是句子就' && ok "restyle gameplay:行號和原檔一致(範本註解保留行數);Vendor.Games 要刪不提示補空格" || bad "gameplay 行號 / Vendor.Games" "ln=$ln_ $o3"
gp symbol.low-a "贏分顯示在 area.win,押注在 area.bet,說明在 area.info;見 layout.json/ 的設定;3 個以上 symbols.Win 依賠率表,達到 jackpot.Win 金額"; o="$(R gameplay --plan "$PL" 2>&1)" && ok "restyle gameplay:area.win / area.bet / area.info 與 layout.json/ 不算網域" || bad "gameplay area 誤判" "$o"
dfail=""; for d in "（規則見 spinvendor.studio/）" "詳見 area.bet/promo" "詳見 slotvendor.Com 說明" "見 vendor.Tw/" "規則見 spinvendor.studio/ 說明" "規則見 Total.Win/help" "規則見 slotvendor.md/help" "詳見 slotvendor.Bet/規則" "規則見 plan.md/rules" "見 vendor.studio" "詳見 Mega.Games" "詳見 slotvendor.Bet 說明"; do gp symbol.low-a "$d"; o="$(R gameplay --plan "$PL" 2>&1)"; { [ $? -eq 1 ] && echo "$o" | grep -q '不要只加空格' && ! echo "$o" | grep -q '是句子就'; } || dfail="$dfail [$d] $o"; done; gp symbol.low-a "symbol.wild/symbol.high1 可互相代替;symbol.wild/2 與 symbol.wild/Scatter 也是"; o="$(R gameplay --plan "$PL" 2>&1)" || dfail="$dfail [id/id] $o"; [ -z "$dfail" ] && ok "restyle gameplay:大寫頂級網域、斜線後空白、Total.Win/help 都當網域(不給補空格提示);item id/item id 不算" || bad "gameplay 網域 4" "$dfail"
dfail=""; for d in "（規則見 spinvendor.studio/）" "詳見 area.bet/promo"; do gp symbol.low-a "$d"; o="$(R gameplay --plan "$PL" 2>&1)"; { [ $? -eq 1 ] && echo "$o" | grep -q '網域'; } || dfail="$dfail [$d] $o"; done; gp symbol.low-a "由左到右 left to right.In 免費遊戲中"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '是句子就' && ! echo "$o" | grep -q '不要只加空格' && ok "restyle gameplay:right.In(小寫.大寫玩法字)給補空格提示,不叫整段刪" || bad "gameplay right.In" "$o"
gp symbol.low-a "押注 max.Bet/總注 10 倍"; o="$(R gameplay --plan "$PL" 2>&1)"; { [ $? -eq 1 ] && echo "$o" | grep -q '是句子就'; } || dfail="$dfail [max.Bet/] $o"; gp symbol.low-a "規則見 free.Games/ 說明"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] || dfail="$dfail [free.Games/] $o"; gp symbol.low-a "left to right.Top row 先停"; o="$(R gameplay --plan "$PL" 2>&1)" || dfail="$dfail [.Top] $o"; [ -z "$dfail" ] && ok "restyle gameplay:斜線接右括號的網域、area.bet/ 後接路徑都擋;max.Bet/總注 有斜線要改(提示補空格);free.Games/ 擋;.Top 不算" || bad "gameplay 網域 3" "$dfail"
gp; node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("| symbol.high1 | 高分 | 10 | 50 | 200 |","| symbol.high1 | 高分 | — | 50 | 200 |"))' "$GPF"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '— / – 不收' && ok "restyle gameplay:賠率格的 — 不收(只有半形 - 是不賠)" || bad "gameplay em dash" "$o"
gp symbol.low-a "規則見 Mega.Win/slots/x"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '不要只加空格' && ok "restyle gameplay:Mega.Win/slots/… 這類有英數路徑的一律當網址" || bad "gameplay Mega.Win/路徑" "$o"
gp; node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("| symbol.high1 | 高分 | 10 | 50 | 200 |","| symbol.high1 | 高分 | - | - | - |"))' "$GPF"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '整列都是 -' && ok "restyle gameplay:整列都是 - → 結束碼 1" || bad "gameplay 整列 -" "$o"
echo null > "$RW/inv-null2.json"; o="$(R plan-sources --inventory "$RW/inv-null2.json" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '不是 inventory 物件' && ok "restyle plan-sources:inventory 是 null → 結束碼 2" || bad "plan-sources null" "$o"
gp symbol.low-a "押注 Max.Bet/總注 10 倍"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '是句子就' && ! echo "$o" | grep -q '不要只加空格' && ok "restyle gameplay:Max.Bet/ 後面接斜線也當句子提示" || bad "gameplay Max.Bet/" "$o"
pmod 'const {createHash}=require("crypto");p.source_stems=[...p.source_stems,createHash("sha256").update("scripts").digest("hex").slice(0,16)]' "$RA/restyle/plan-leg.json"; gp; printf '\n<!-- 新寫的註解提到 scripts -->\n' >> "$GPF"; o="$(R gameplay --plan "$RA/restyle/plan-leg.json" --file "$GPF" 2>&1)"; r0=$?; gp; node -e 'const fs=require("fs"),f=process.argv[1],c=require(process.argv[2]).comments[0];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("# 玩法規格\n","# 玩法規格\n\n"+c+"\n"))' "$GPF" "$K/templates/gameplay.legacy-comments.json"; o2="$(R gameplay --plan "$RA/restyle/plan-leg.json" --file "$GPF" 2>&1)"; r1=$?; rm -f "$RA/restyle/plan-leg.json"; [ $r0 -eq 1 ] && echo "$o" | grep -q 'scripts' && [ $r1 -eq 0 ] && ok "restyle gameplay:舊版範本註解(含 scripts)放過,新寫的註解含 scripts 照擋" || bad "gameplay legacy 對照" "r0=$r0 $o / r1=$r1 $o2"
node -e 'const j=require(process.argv[1]);process.exit(j.comments.length>=1?0:1)' "$K/templates/gameplay.legacy-comments.json" && { gp; node -e 'const fs=require("fs"),f=process.argv[1],c=require(process.argv[2]).comments[0];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("# 玩法規格\n","# 玩法規格\n\n"+c+"\n"))' "$GPF" "$K/templates/gameplay.legacy-comments.json"; o="$(R gameplay --plan "$PL")"; } && ok "restyle gameplay:舊版範本的註解(legacy-comments)不做網址 / 詞幹檢查" || bad "gameplay 舊範本註解" "${o:-}"
gp symbol.low-a "Max.Bet 時一樣,max.Bet 也是"; o0="$(R gameplay --plan "$PL" 2>&1)"; r0=$?; gp symbol.low-a "left to right.In 免費遊戲"; o="$(R gameplay --plan "$PL" 2>&1)"; r1=$?; gp symbol.low-a "詳見 vendor.com 說明"; o2="$(R gameplay --plan "$PL" 2>&1)"; r2=$?
[ $r0 -eq 0 ] && [ $r1 -eq 1 ] && ! echo "$o" | grep -q 'right.In' && echo "$o" | grep -q '行有「英文字.大寫開頭的字」' && echo "$o" | grep -q '補空格' && [ $r2 -eq 1 ] && echo "$o2" | grep -q '整段刪掉' && ! echo "$o2" | grep -q 'vendor.com' && ! echo "$o2" | grep -q '補空格' && ok "restyle gameplay:Max.Bet / max.Bet 一樣放過;right.In 提示補空格;真網域要刪、不回顯" || bad "gameplay 網域提示" "$o0 / $o / $o2"
gp; node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("| symbol.low-a | 低分 | 2 | 5 | 20 |","| symbol.low-a | 低分 | - | 5 | 20 |"))' "$GPF"; o="$(R gameplay --plan "$PL" --deny Wild --deny Scatter --deny Cascade)" && [ "$(echo "$o" | jq_ 'j.deny_ignored_generic.length+":"+j.deny_checked')" = "2:1" ] && ok "restyle gameplay:賠率格可填 -(不賠);Wild / Scatter 在 --deny 略過,Cascade 照比" || bad "gameplay - / Cascade" "$o"
gp symbol.low-a "Line bet x20 = total pays.Bet levels 1-10"; sed -i.bak 's#^實際機率 / RTP.*#實際 rtp 與符號分布看不到,試玩版自訂權重。#' "$GPF"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:小寫 rtp 也算寫明;pays.Bet 不算網域" || bad "gameplay rtp / pays.Bet" "$o"
gp symbol.low-a "免費遊戲由LuckyKoi觸發;Dragon符號代替"; o="$(R gameplay --plan "$PL" --deny 'Lucky Koi' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1 個' && echo "$o" | grep -q 'dragon' && ok "restyle gameplay:中文夾英文(沒空格)的原名稱與原檔名詞也擋" || bad "gameplay 中英夾雜" "$o"
dfail=""; for d in "規則見 slotvendor.games/" "詳見 Vendor.Bet" "詳見 vendor.bet/help" "games.vendor.vip" "詳見 Vendor.com 說明" "規則見 SLOTVENDOR.COM/help"; do gp symbol.low-a "$d"; o="$(R gameplay --plan "$PL" 2>&1)"; { [ $? -eq 1 ] && echo "$o" | grep -q '網域'; } || dfail="$dfail [$d] $o"; done; [ -z "$dfail" ] && ok "restyle gameplay:有路徑的 host.tld/、.bet / .vip、大寫的 Vendor.com / SLOTVENDOR.COM/ 都擋" || bad "gameplay 網域" "$dfail"
gp symbol.low-a "觸發金龍Gold 獎勵,由ＬｕｃｋｙＫｏｉ觸發"; o="$(R gameplay --plan "$PL" --deny '金龍Gold' --deny 'Lucky Koi' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1、2 個' && ok "restyle gameplay --deny:中英混合名稱、全形英數也擋" || bad "gameplay deny 混合 / 全形" "$o"
gp symbol.low-a "TigerClaw 觸發;Dragon-Ball;3 個 Scatter 觸發;Mega 的免費遊戲"; o="$(R gameplay --plan "$PL" --deny 'Tigerclaw' --deny 'Dragonball' --deny '發' --deny 'Mega' 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '第 1、2、4 個' && ok "restyle gameplay --deny:單字名稱比相鄰詞連寫;一般詞(Mega)照比;單一中日韓字略過" || bad "gameplay deny 單字 / 短詞" "$o"
gp; node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("| symbol.high1 | 高分 | 10 | 50 | 200 |","| symbol.high1 | 高分 |  |  |  |"))' "$GPF"; o="$(R gameplay --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '賠率格' && ok "restyle gameplay:賠率格空白 → 結束碼 1" || bad "gameplay 空賠率" "$o"
gp; node -e 'const fs=require("fs"),f=process.argv[1];fs.writeFileSync(f,fs.readFileSync(f,"utf8").replace("| symbol.wild | Wild | 20 | 100 | 500 |","| symbol.wild | Wild | 無連線賠率 | 無連線賠率 | 無連線賠率 |").replace("押注 → 轉動","範例:\n\n```\n## note\n```\n\n押注 → 轉動"))' "$GPF"; o="$(R gameplay --plan "$PL")" && ok "restyle gameplay:「無連線賠率」可用;code 區塊裡的 ## 不當節標題" || bad "gameplay 無連線 / code" "$o"
dfail=""; for d in "詳見 Vendor.Bet/help" "見 Vendor.Games" "見 vendor.gg" "見 slotvendor.ph"; do gp symbol.low-a "$d"; o="$(R gameplay --plan "$PL" 2>&1)"; { [ $? -eq 1 ] && echo "$o" | grep -q '網域'; } || dfail="$dfail [$d] $o"; done; [ -z "$dfail" ] && ok "restyle gameplay:大寫的 Vendor.Bet/、Vendor.Games、.gg / .ph 也擋" || bad "gameplay 網域 2" "$dfail"
rm -f "$GPF" "$GPF.bak"

# 畫面佈局(layout.json)
LYF="$RA/restyle/layout.json"
ly() { node -e 'const fs=require("fs");const L={version:1,layouts:[{name:"landscape",design:{width:1280,height:720},elements:[{id:"bg.main",box:[0,0,1,1],z:0},{id:"area.reels",box:[0.26,0.27,0.48,0.5],z:1},{id:"ui.panel",box:[0.38,0.83,0.24,0.14],z:2},{id:"area.balance",box:[0.02,0.9,0.2,0.08]}]}]};(new Function("L",process.argv[2]||""))(L);fs.writeFileSync(process.argv[1],JSON.stringify(L))' "$LYF" "${1:-}"; }
o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '沒有' && ok "restyle layout:沒有 layout.json → 結束碼 2" || bad "layout 沒檔" "$o"
ly; o="$(R layout --plan "$PL")" && [ "$(echo "$o" | jq_ 'j.layouts[0].name+":"+j.layouts[0].elements')" = "landscape:4" ] && ok "restyle layout:合格的佈局通過(item id + area.*、比例座標)" || bad "layout 通過" "$o"
ly 'L.layouts[0].elements=L.layouts[0].elements.filter(e=>e.id!=="ui.panel"&&e.id!=="area.reels")'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'area.reels' && echo "$o" | grep -q '少了這些元件的位置:ui.panel' && ok "restyle layout:缺滾輪區、缺 plan 的面板 → 結束碼 1" || bad "layout 缺元件" "$o"
ly 'L.layouts[0].elements[1].box=[0.8,0.2,0.4,0.5];L.layouts[0].elements.push({id:"symbol.cherry",box:[0,0,0.1,0.1]});L.layouts[0].elements[0].note="原作 Lucky Koi"'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '要在畫面內' && echo "$o" | grep -q 'id 要是 plan' && echo "$o" | grep -q '有不認得的欄位' && ! echo "$o" | grep -q 'Lucky Koi\|symbol.cherry' && ok "restyle layout:超出畫面、未知 id、多出的文字欄位 → 結束碼 1" || bad "layout 錯誤" "$o"
ly 'L.layouts[0].design={width:720,height:1280}'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '方向不符' && echo "$o" | grep -q '等於 plan.design' && ok "restyle layout:design 和方向 / plan.design 不符 → 結束碼 1" || bad "layout design" "$o"
ly 'L.offscreen=["ui.panel"];L.layouts[0].elements=L.layouts[0].elements.filter(e=>e.id!=="ui.panel")'; o="$(R layout --plan "$PL")"; r1=$?; ly 'L.offscreen=["ui.panel","symbol.cherry","symbol.cherry"]'; o2="$(R layout --plan "$PL" 2>&1)"; r2=$?
[ $r1 -eq 0 ] && [ "$(echo "$o" | jq_ 'j.offscreen')" = 1 ] && [ $r2 -eq 1 ] && echo "$o2" | grep -q '同時在 elements 與 offscreen' && echo "$o2" | grep -q 'offscreen 第 2 個' && ! echo "$o2" | grep -q 'symbol.cherry' && echo "$o2" | grep -q 'offscreen 的 id 重複' && ok "restyle layout:只在彈出畫面出現的元件列 offscreen;重複或不存在的 id → 結束碼 1" || bad "layout offscreen" "$o / $o2"
ly 'L.layouts.push({name:"portrait",design:{width:720,height:1280},elements:[{id:"bg.main",box:[0,0,1,1]},{id:"area.reels",box:[0.05,0.25,0.9,0.4]},{id:"ui.panel",box:[0.1,0.8,0.8,0.12]}]})'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '只放一個' && ok "restyle layout:多放直式佈局 → 結束碼 1(另一個方向前端顯示旋轉提示)" || bad "layout 只一個" "$o"
pmod 'p.design={width:720,height:1280};p.items.find(i=>i.id==="bg.main").width=720;p.items.find(i=>i.id==="bg.main").height=1280;p.items.find(i=>i.id==="bg.main").gen_aspect="portrait"' "$RA/restyle/plan-portrait.json"; ly 'L.layouts[0].name="landscape";L.layouts[0].design={width:1280,height:720}'; o="$(R layout --plan "$RA/restyle/plan-portrait.json" --file "$LYF" 2>&1)"; r1=$?; ly 'L.layouts[0].name="portrait";L.layouts[0].design={width:720,height:1280}'; o2="$(R layout --plan "$RA/restyle/plan-portrait.json" --file "$LYF")"; r2=$?; rm -f "$RA/restyle/plan-portrait.json"; [ $r1 -eq 1 ] && echo "$o" | grep -q 'name 要是 portrait' && [ $r2 -eq 0 ] && ok "restyle layout:直式參考遊戲(plan.design 720×1280)→ 只收 portrait" || bad "layout 直式遊戲" "$o / $o2"
ly 'L.layouts[0].elements[2].box=[0.38,0.83,0.24,0.03]'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '不比九宮格邊框大' && ok "restyle layout:nineSlice 項目的框比邊框小 → 結束碼 1" || bad "layout nineSlice 框" "$o"
pmod 'p.design={width:1080,height:1080};p.items.find(i=>i.id==="bg.main").width=1080;p.items.find(i=>i.id==="bg.main").height=1080;p.items.find(i=>i.id==="bg.main").gen_aspect="square"' "$RA/restyle/plan-sq.json"; ly 'L.layouts[0].name="portrait";L.layouts[0].design={width:1080,height:1080}'; o="$(R layout --plan "$RA/restyle/plan-sq.json" --file "$LYF")"; r=$?; rm -f "$RA/restyle/plan-sq.json"; [ $r -eq 0 ] && ok "restyle layout:正方形 design 的 name 寫 portrait 也收" || bad "layout 正方形" "$o"
ly 'L.offscreen=["bg.main"];L.layouts[0].elements=L.layouts[0].elements.filter(e=>e.id!=="bg.main")'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '主畫面要有一個背景' && ok "restyle layout:唯一的背景列 offscreen → 結束碼 1(主畫面要有背景)" || bad "layout offscreen 背景" "$o"
ly 'L.layouts[0].elements[0].z=null'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'z 要是整數' && ok "restyle layout:z 是 null → 結束碼 1" || bad "layout z null" "$o"
ly 'L.layouts[0].elements.push({id:"area.lucky-koi",box:[0,0,0.1,0.1]})'; o="$(R layout --plan "$PL" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'area.<reels' && ! echo "$o" | grep -q 'lucky' && ok "restyle layout:area.* 只收固定名稱,錯的名字不回顯" || bad "layout area 名稱" "$o"
rm -f "$LYF"
o="$(R budget --art "$RA" --limit 5 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '已取消' && ok "restyle budget:帶舊的 --limit → 結束碼 2(上限已取消)" || bad "budget --limit" "$o"
o="$(R cleanup --art "$RA" --stage "$ST" --tmp "$TT/run1")" && [ ! -e "$ST" ] && [ ! -e "$TT/run1" ] && ok "restyle cleanup:stage 整個與 \$TMPDIR/game-art-kit/ 底下的 tmp 刪除" || bad "cleanup 整個" "$o"
rm -rf "$TT"; [ "$GAKROOT_EXISTED" = 0 ] && rmdir "$GAKROOT" 2>/dev/null # 只刪這次建立的上層目錄

o="$(node "$K/scripts/comfy.mjs" scrub-check "$RA" --paths)" && ! grep -rq "$W" "$RA" && ok "素材改風格產出不含本機絕對路徑(scrub-check --paths)" || bad "restyle 路徑" "$o"
unset CODEX_EXE CODEX_HOME FAKE_CODEX_LOG

# symbol 中獎循環:anim-ref / hybrid / check --ref / compare(使用者 2026-12-04:影片格直接縮回 1x 糊、有紫紅雜邊卻被交付)
HY="$W/hy"; mkdir -p "$HY"
node --input-type=module -e "$(cat <<'JS'
const [K, D] = process.argv.slice(1);
const S = await import(K + '/scripts/sprite.mjs'); const fs = await import('node:fs');
const put = (f, im) => fs.writeFileSync(D + '/' + f, S.encodePng(im));
// 原 symbol:120×120 透明,橘色圓盤 + 深棕描邊 + 格紋細節(銳利)
const sym = S.blank(120, 120);
for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) { const r = Math.hypot(x - 59.5, y - 59.5), o = (y * 120 + x) * 4; if (r > 42) continue; const c = r > 38 ? [60, 30, 10] : ((x >> 2) + (y >> 2)) & 1 ? [235, 150, 40] : [200, 100, 20]; sym.data.set([...c, 255], o); }
sym.hasAlpha = true; put('sym.png', sym);
const greenSym = S.blank(120, 120); for (let i = 0; i < sym.data.length; i += 4) if (sym.data[i + 3]) greenSym.data.set([30, 200, 40, 255], i); put('green.png', greenSym);
// 模擬影片:anim-ref 的綠底 480×480、整張模糊(影片較軟)、圓盤內一個亮點逐格移動;bad 版另在輪廓外加 2 px 紫紅邊(第一輪的雜邊)
const ref = S.animRef(sym, 480, 480, 'auto').image, p = S.refPlacement(sym, 480, 480);
const blur = (im, r) => { const o = { width: im.width, height: im.height, data: Buffer.from(im.data) }; for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) for (let c = 0; c < 3; c++) { let s = 0, n = 0; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const xx = Math.min(im.width - 1, Math.max(0, x + dx)), yy = Math.min(im.height - 1, Math.max(0, y + dy)); s += im.data[(yy * im.width + xx) * 4 + c]; n++; } o.data[(y * im.width + x) * 4 + c] = Math.round(s / n); } return o; };
const cx = p.ox + 60 * p.k, cy = p.oy + 60 * p.k, R = 42 * p.k;
for (const kind of ['ok', 'bad']) for (let i = 1; i <= 5; i++) {
  const f = { width: 480, height: 480, data: Buffer.from(ref.data) };
  for (let y = 0; y < 480; y++) for (let x = 0; x < 480; x++) { const o = (y * 480 + x) * 4, d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (kind === 'bad' && d > R && d <= R + 2 * p.k) f.data.set([190, 40, 200], o);
    if (i > 1 && Math.hypot(x - (cx - 40 + i * 14), y - cy) < 14) f.data.set([255, 240, 160], o); }
  put(kind + '-' + i + '.png', blur(f, 3));
}
// 第一輪的做法:影片格簡單門檻去背、沒有去溢色 / 混合,直接縮回 1x(糊 + 紫紅邊)
const naive = S.blank(120 * 5, 120);
for (let i = 1; i <= 5; i++) { const f = S.decodePng(fs.readFileSync(D + '/bad-' + i + '.png')); for (let q = 0; q < f.data.length; q += 4) f.data[q + 3] = f.data[q + 1] - Math.max(f.data[q], f.data[q + 2]) > 60 ? 0 : 255; f.hasAlpha = true; S.blit(naive, S.resample(f, p.ox, p.oy, 120 * p.k, 120 * p.k, 120, 120), (i - 1) * 120, 0); }
naive.hasAlpha = true; put('naive.png', naive);
JS
)" "$K" "$HY"
node --input-type=module -e "const S = await import('$K/scripts/sprite.mjs'); const fs = await import('node:fs'); const im = S.blank(120, 120); for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) if (Math.hypot(x - 59.5, y - 59.5) < 42) im.data.set(x < 60 ? [120, 150, 100, 255] : [200, 120, 40, 255], (y * 120 + x) * 4); im.hasAlpha = true; fs.writeFileSync('$HY/olive.png', S.encodePng(im)); const px = Buffer.alloc(25 * 4); for (let i = 0; i < 25; i++) px.set([120, 150, 100, 255], i * 4); const k = S.keyFrame({ width: 5, height: 5, data: px }, { type: 'green', K: S.KEYS.green }); console.log(k.data[12 * 4 + 3]);" > "$HY/olive-alpha.txt"
o="$(S anim-ref "$HY/olive.png" --out "$HY/ro.png" --width 480 --height 480)" && [ "$(echo "$o" | jq_ 'j.key')" = magenta ] && { o2="$(S anim-ref "$HY/olive.png" --out "$HY/ro2.png" --width 480 --height 480 --key green 2>&1)"; [ $? -eq 1 ]; } && [ "$(cat "$HY/olive-alpha.txt")" -lt 255 ] \
  && ok "sprite anim-ref:主體一半是橄欖綠 (120,150,100)(綠鍵去背會變半透明)→ 自動改洋紅、指定綠鍵結束碼 1(選鍵和去背用同一個門檻)" || bad "anim-ref 橄欖綠" "$o ${o2:-} $(cat "$HY/olive-alpha.txt")"
o="$(S anim-ref "$HY/sym.png" --out "$HY/ref.png" --width 480 --height 480)" && [ "$(echo "$o" | jq_ 'j.key+":"+j.background+":"+j.width')" = "green:#00b140:480" ] && o2="$(S anim-ref "$HY/green.png" --out "$HY/ref2.png" --width 480 --height 480)" && [ "$(echo "$o2" | jq_ 'j.key')" = magenta ] \
  && { o3="$(S anim-ref "$HY/green.png" --out "$HY/ref3.png" --width 480 --height 480 --key green 2>&1)"; [ $? -eq 1 ]; } && echo "$o3" | grep -q '換另一個 --key' && ok "sprite anim-ref:色鍵底(預設綠 #00b140,主體偏綠自動改洋紅;指定的色鍵會吃掉主體 → 結束碼 1)" || bad "anim-ref" "$o ${o2:-} ${o3:-}"
o="$(S check "$HY/naive.png" --width 120 --height 120 --frames 5 --columns 5 --ref "$HY/sym.png" --density 2)"; rc=$?
[ $rc -eq 1 ] && echo "$o" | grep -q '第 1 格比原 symbol 糊' && echo "$o" | grep -q '輪廓外有異色雜邊' && echo "$o" | grep -q 'sprite.mjs hybrid' \
  && ok "sprite check --ref:重現第一輪(影片格直接縮回 1x:糊 + 紫紅邊)→ 不通過,訊息指出改用 hybrid 或重跑" || bad "check --ref 擋糊 / 紫邊" "rc=$rc $o"
node --input-type=module -e "$(cat <<'JS'
const [K, D] = process.argv.slice(1);
const S = await import(K + '/scripts/sprite.mjs'); const fs = await import('node:fs');
// 160×160 原圖(圓盤半徑 42)+ 第 2 格:一枚金幣飛出輪廓約 10 px;bad 版金幣外圈 2 px 紫紅邊 rgb(190,40,200)
const W = 160, disk = (im, ox) => { for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const r = Math.hypot(x - 79.5, y - 79.5); if (r <= 42) im.data.set([...(r > 38 ? [60, 30, 10] : [235, 150, 40]), 255], ((y) * im.width + x + ox) * 4); } };
const sym = S.blank(W, W); disk(sym, 0); sym.hasAlpha = true; fs.writeFileSync(D + '/sym160.png', S.encodePng(sym));
for (const kind of ['ring', 'clean']) { const sh = S.blank(W * 2, W); disk(sh, 0); disk(sh, W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const r = Math.hypot(x - 79.5, y - 22); const o = (y * W * 2 + x + W) * 4; if (r <= 6) sh.data.set([230, 180, 40, 255], o); else if (kind === 'ring' && r <= 8) sh.data.set([190, 40, 200, 255], o); }
  sh.hasAlpha = true; fs.writeFileSync(D + '/coin-' + kind + '.png', S.encodePng(sh)); }
JS
)" "$K" "$HY"
o="$(S check "$HY/coin-ring.png" --width 160 --height 160 --frames 2 --columns 2 --ref "$HY/sym160.png" --density 2)"; rc=$?; o2="$(S check "$HY/coin-clean.png" --width 160 --height 160 --frames 2 --columns 2 --ref "$HY/sym160.png" --density 2)"
[ $rc -eq 1 ] && echo "$o" | grep -q '第 2 格輪廓外有異色雜邊' && ! echo "$o2" | grep -q '雜邊' \
  && ok "sprite check --ref:移出原圖輪廓約 10 px 的物件(飛出的金幣)帶紫紅邊 → 不通過;同一枚金幣沒有紫紅邊 → 不報雜邊" || bad "check --ref 移出輪廓的雜邊" "rc=$rc $o / ${o2:-}"
o="$(S check "$HY/naive.png" --width 120 --height 120 --frames 5 --columns 5)"; [ $? -eq 0 ] && ok "sprite check(不加 --ref):同一組糊 + 紫紅邊的序列照樣通過 → 證明舊檢查擋不到,要加 --ref" || bad "check 對照" "$o"
o="$(S hybrid "$HY"/bad-{1,2,3,4,5,4,3,2}.png --symbol "$HY/sym.png" --out "$HY/hy.png" --width 120 --height 120 --frames-dir "$HY/hyf")" && [ "$(echo "$o" | jq_ 'j.key+":"+j.frames+":"+j.columns+":"+(j.motion[0]===0&&j.motion[3]>0.01)')" = "green:8:8:true" ] && [ -s "$HY/hyf/frame-8.png" ] \
  && o2="$(S check "$HY/hy.png" --width 120 --height 120 --frames 8 --columns 8 --ref "$HY/sym.png" --density 2)" && [ "$(echo "$o2" | jq_ 'j.frames[0].sharpness_1x>=0.99&&j.frames.every(f=>f.fringe===0)')" = true ] \
  && ok "sprite hybrid:同一組糊 + 紫紅邊的影片格(pingpong 8 格)混合後:第 1 格 = 原圖、靜止區用原圖像素、只有移動的亮點用影片 → check --ref 通過" || bad "hybrid" "$o ${o2:-}"
o="$(S hybrid "$HY/ok-1.png" "$HY/ok-1.png" --symbol "$HY/sym.png" --out "$HY/still.png" --width 120 --height 120)"; [ $? -eq 1 ] && echo "$o" | grep -q '影片沒有動作' && ok "sprite hybrid:每格都一樣(影片沒動)→ 結束碼 1" || bad "hybrid 沒動" "$o"
node --input-type=module -e "$(cat <<'JS'
const [K, D] = process.argv.slice(1);
const S = await import(K + '/scripts/sprite.mjs'); const fs = await import('node:fs');
// 影片第 2 格在圓盤內部(core)有一塊色鍵殘色:綠鍵去背後 alpha 只有個位數 → 輸出那裡要接近原圖的顏色,不是殘色
const sym = S.decodePng(fs.readFileSync(D + '/sym.png')), ref = S.animRef(sym, 480, 480, 'green').image, p = S.refPlacement(sym, 480, 480);
const f2 = { width: 480, height: 480, data: Buffer.from(ref.data) }, cx = p.ox + 60 * p.k, cy = p.oy + 60 * p.k;
for (let y = 0; y < 480; y++) for (let x = 0; x < 480; x++) if (Math.abs(x - cx) < 12 && Math.abs(y - cy) < 12) f2.data.set([5, 175, 64, 255], (y * 480 + x) * 4);
const kd = S.keyFrame(f2, S.detectKey(ref)), ka = kd.data[(Math.round(cy) * 480 + Math.round(cx)) * 4 + 3];
const r = S.hybrid(sym, [ref, f2], 120, 120), o = (60 * 120 + 60) * 4, out = r.frames[1].data, sd = sym.data;
const dist = Math.hypot(out[o] - sd[o], out[o + 1] - sd[o + 1], out[o + 2] - sd[o + 2]);
console.log(JSON.stringify({ ka, alpha: out[o + 3], dist: Math.round(dist), motion: r.motion[1] }));
JS
)" "$K" "$HY" > "$HY/core.json"
[ "$(jq_ 'j.ka<=8&&j.alpha===255&&j.dist<40&&j.motion>0' < "$HY/core.json")" = true ] && ok "sprite hybrid:影片在主體內部有色鍵殘色(去背後 alpha 個位數)→ 輸出那裡是原圖的顏色、不透明,不會留下暗青 / 紫斑" || bad "hybrid core 殘色" "$(cat "$HY/core.json")"
node --input-type=module -e "$(cat <<'JS'
const [K, D] = process.argv.slice(1);
const S = await import(K + '/scripts/sprite.mjs'); const fs = await import('node:fs');
// 整個符號在影片裡上移 10 px(1x)→ 原本下緣那裡影片已經透明,輸出要透明,不能留原圖殘影
const sym = S.decodePng(fs.readFileSync(D + '/sym.png')), ref = S.animRef(sym, 480, 480, 'green').image, p = S.refPlacement(sym, 480, 480), dy = Math.round(10 * p.k);
const f2 = { width: 480, height: 480, data: Buffer.alloc(480 * 480 * 4) }; for (let i = 0; i < 480 * 480; i++) f2.data.set(S.KEYS.green.concat(255), i * 4);
for (let y = 0; y < 480 - dy; y++) ref.data.copy(f2.data, y * 480 * 4, (y + dy) * 480 * 4, (y + dy + 1) * 480 * 4);
const r = S.hybrid(sym, [ref, f2], 120, 120), A = (x, y) => r.frames[1].data[(y * 120 + x) * 4 + 3];
console.log(JSON.stringify({ bottom: A(60, 96), moved: A(60, 86), top: A(60, 14) }));
JS
)" "$K" "$HY" > "$HY/shift.json"
[ "$(jq_ 'j.bottom<30&&j.moved===255' < "$HY/shift.json")" = true ] && ok "sprite hybrid:整個符號上移 10 px → 原下緣處輸出透明(原圖實心內部只在沒動的地方保底,不留殘影)" || bad "hybrid 位移殘影" "$(cat "$HY/shift.json")"
node --input-type=module -e "$(cat <<'JS'
const [K, D] = process.argv.slice(1);
const S = await import(K + '/scripts/sprite.mjs'); const fs = await import('node:fs');
// 原圖有 70% alpha 的光暈環(半徑 42–48);影片只有圓盤中心一個亮點在動 → 第 1 格逐位元等於原圖、第 2 格的光暈(靜止區)仍是 70%
const W = 120, sym = S.blank(W, W);
for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const r = Math.hypot(x - 59.5, y - 59.5), o = (y * W + x) * 4; if (r <= 38) sym.data.set([235, 150, 40, 255], o); else if (r <= 42) sym.data.set([60, 30, 10, 255], o); else if (r <= 48) sym.data.set([255, 230, 120, 179], o); }
sym.hasAlpha = true; fs.writeFileSync(D + '/glow.png', S.encodePng(sym));
const ref = S.animRef(sym, 480, 480, 'green').image, p = S.refPlacement(sym, 480, 480), f2 = { width: 480, height: 480, data: Buffer.from(ref.data) }, cx = p.ox + 60 * p.k, cy = p.oy + 60 * p.k;
for (let y = 0; y < 480; y++) for (let x = 0; x < 480; x++) if (Math.hypot(x - cx, y - cy) < 30) f2.data.set([255, 255, 200, 255], (y * 480 + x) * 4);
const r = S.hybrid(sym, [ref, f2, ref], W, W), halo = (60 * W + 60 + 45) * 4;
// 交付前 check --ref 用的 sheet:第 1 格光暈被改成實心;另一張的第 1 格輪廓縮小(半徑 34 的新符號)
const solid = S.blank(W * 2, W), small = S.blank(W * 2, W);
for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 4, s2 = (y * W * 2 + x) * 4; sym.data.copy(solid.data, s2, o, o + 4); if (solid.data[s2 + 3] === 179) solid.data[s2 + 3] = 255; sym.data.copy(solid.data, s2 + W * 4, o, o + 4); const rr = Math.hypot(x - 59.5, y - 59.5); if (rr <= 34) small.data.set([235, 150, 40, 255], s2); sym.data.copy(small.data, s2 + W * 4, o, o + 4); }
solid.hasAlpha = small.hasAlpha = true; fs.writeFileSync(D + '/glow-solid.png', S.encodePng(solid)); fs.writeFileSync(D + '/glow-small.png', S.encodePng(small));
console.log(JSON.stringify({ first: Buffer.compare(r.frames[0].data, sym.data) === 0, halo1: r.frames[1].data[halo + 3], halo2: r.frames[2].data[halo + 3] }));
JS
)" "$K" "$HY" > "$HY/glow.json"
o="$(S check "$HY/glow-solid.png" --width 120 --height 120 --frames 2 --columns 2 --ref "$HY/glow.png" --density 2)"; rc=$?; o2="$(S check "$HY/glow-small.png" --width 120 --height 120 --frames 2 --columns 2 --ref "$HY/glow.png" --density 2)"; rc2=$?
[ "$(jq_ 'j.first&&j.halo1===179&&j.halo2===179' < "$HY/glow.json")" = true ] && [ $rc -eq 1 ] && echo "$o" | grep -q '第 1 格的透明度 / 輪廓和 --ref 的符號不同' && [ $rc2 -eq 1 ] && echo "$o2" | grep -q '第 1 格的透明度 / 輪廓' \
  && ok "hybrid 第 1 格逐位元等於原圖、靜止區的 70% 光暈保持 70%;check --ref 比第 1 格的 alpha:光暈變實心、輪廓較小的新符號都不通過" || bad "hybrid 光暈 / alpha 比對" "$(cat "$HY/glow.json") / rc=$rc $o / rc2=$rc2 $o2"
o="$(node --input-type=module -e "const S = await import('$K/scripts/sprite.mjs'); const px = Buffer.alloc(49 * 4); for (let i = 0; i < 49; i++) px.set([8, 170, 70, 255], i * 4); const k = S.keyFrame({ width: 7, height: 7, data: px }, { type: 'green', K: S.KEYS.green }); const m = Buffer.alloc(49 * 4); for (let i = 0; i < 49; i++) m.set([248, 8, 250, 255], i * 4); const k2 = S.keyFrame({ width: 7, height: 7, data: m }, { type: 'magenta', K: S.KEYS.magenta }); console.log(k.data[24 * 4 + 3] + ',' + k2.data[24 * 4 + 3])")"
[ "$o" = "0,0" ] && ok "keyFrame 容差帶:綠底漂成 (8,170,70)、洋紅底漂成 (248,8,250) 仍完全透明(不留半透明灰霧)" || bad "keyFrame 容差" "$o"
node --input-type=module -e "const S = await import('$K/scripts/sprite.mjs'); const fs = await import('node:fs'); const im = S.blank(120, 120); for (let y = 0; y < 120; y++) for (let x = 0; x < 120; x++) if (Math.hypot(x - 59.5, y - 59.5) < 42) im.data.set(x < 60 ? [30, 200, 40, 255] : [220, 30, 220, 255], (y * 120 + x) * 4); im.hasAlpha = true; fs.writeFileSync('$HY/gm.png', S.encodePng(im));"
o="$(S anim-ref "$HY/gm.png" --out "$HY/gm-ref.png" --width 480 --height 480)" && [ "$(echo "$o" | jq_ 'j.key')" = white ] && ok "anim-ref auto:主體一半綠一半洋紅 → 依序試 green → magenta → white,選 white" || bad "anim-ref auto white" "$o"
o="$(S hybrid "$HY/sym.png" "$HY/sym.png" --symbol "$HY/sym.png" --out "$HY/x.png" --width 120 --height 120 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '不是白 / 綠 / 洋紅' && ok "sprite hybrid:影片格底色不是白 / 綠 / 洋紅(不是 anim-ref 的底)→ 結束碼 2" || bad "hybrid 底色" "$o"
o="$(S check "$HY/hy.png" --width 120 --height 120 --frames 8 --columns 8 --ref "$HY/sym.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '要一起給' && ok "sprite check:--ref 沒給 --density → 結束碼 2(以顯示大小比較)" || bad "check --ref 缺 density" "$o"
o="$(S compare "$HY/sym.png" "$HY/hy.png" --frames 8 --width 120 --height 120 --columns 8 --density 2 --out "$HY/cmp.png")" && [ "$(C pngsize "$HY/cmp.png")" = '{"width":620,"height":76}' ] && ok "sprite compare:原圖 | 8 格,顯示大小(÷ density)、深色底對照圖" || bad "compare" "$o $(C pngsize "$HY/cmp.png")"
# 端到端(離線):anim-ref → 假 ComfyUI wan22-i2v-14b(依 length 出格、以上傳圖為底)→ hybrid → check --ref --record → compare --record → 交付 → restyle anims 通過;重做符號後 → 不通過
E="$HY/e2e"; EA="$E/art"; EQ="$EA/out/20261204-anim/quality.json"; mkdir -p "$EA/restyle" "$EA/assets/symbols" "$EA/assets/anim" "$EA/out/20261204-anim"
pmod 'p.items[0].width=60;p.items[0].height=60' "$EA/restyle/plan.json"; R needs --plan "$EA/restyle/plan.json" >/dev/null; cp "$HY/sym.png" "$EA/assets/symbols/symbol.high1.png"
node -e 'require("fs").writeFileSync(process.argv[1],JSON.stringify({version:1,assets:[{id:"symbol.high1",type:"sprite",group:"symbols",files:["symbols/symbol.high1.png"],width:60,height:60,density:2,anchor:[0.5,0.5],source:"out/x/manifest.json#a",review:"pending"}]}))' "$EA/assets/assets.json"
S anim-ref "$EA/assets/symbols/symbol.high1.png" --out "$E/ref.png" --width 480 --height 480 >/dev/null; LI="$(C upload "$E/ref.png" --prefix e2e-anim | jq_ 'j.loadImage')"
r="$(C run "$K/workflows/wan22-i2v-14b.json" --out "$E/v" --name anim.high1-win-v1 --set unet_high=h --set unet_low=l --set clip=c --set vae=v --set lora_strength=1 --set prompt=p --set negative=n --set width=480 --set height=480 --set length=17 --set seed=1 --set "ref=$LI" --set lora_high=lh --set lora_low=ll --set steps=4 --set cfg=1 --set shift=5 --set split=2 2>&1)"
D="$(S density --width 60 --height 60 --frames 8)"; C8="$(echo "$D" | jq_ 'j.columns')"
V1="$E/v/anim.high1-win-v1"; o="$(S hybrid "$V1"-{1,3,5,7,9,7,5,3}.png --symbol "$EA/assets/symbols/symbol.high1.png" --out "$E/stage/anim/anim.high1-win.png" --width 120 --height 120 2>&1)" \
  && o2="$(S check "$E/stage/anim/anim.high1-win.png" --width 120 --height 120 --frames 8 --columns "$C8" --ref "$EA/assets/symbols/symbol.high1.png" --density 2 --record "$EQ" --id anim.high1-win)" \
  && o3="$(S compare "$EA/assets/symbols/symbol.high1.png" "$E/stage/anim/anim.high1-win.png" --frames 8 --width 120 --height 120 --columns "$C8" --density 2 --out "$EA/out/20261204-anim/anim.high1-win-compare.png" --record "$EQ" --id anim.high1-win)" \
  && [ -s "$V1-17.png" ] && [ ! -e "$V1-18.png" ] && [ "$(jq_ 'Object.values(j.items).filter(r=>r.id==="anim.high1-win").map(r=>r.check_ref+":"+r.compare).join()' < "$EQ")" = "pass:anim.high1-win-compare.png" ] \
  && ok "端到端:anim-ref → 假 ComfyUI 影片(依 length 出 17 格、保留色鍵底)→ hybrid → check --ref 通過並寫品質記錄 → compare 記對照圖" || bad "中獎動畫端到端" "$r $o ${o2:-} ${o3:-}"
cp "$E/stage/anim/anim.high1-win.png" "$EA/assets/anim/"
node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));d.assets.push({id:"anim.high1-win",type:"frames",group:"anim",files:["anim/anim.high1-win.png"],width:60,height:60,density:2,frames:{count:8,fps:12,frameWidth:120,frameHeight:120,columns:Number(process.argv[2])},anchor:[0.5,0.5],source:"out/20261204-anim/manifest.json#anim.high1-win.png",review:"pending"});fs.writeFileSync(f,JSON.stringify(d))' "$EA/assets/assets.json" "$C8"
o="$(R anims --plan "$EA/restyle/plan.json")" && [ "$(echo "$o" | jq_ 'j.delivered.join()')" = "anim.high1-win" ] && o2="$(R pending --plan "$EA/restyle/plan.json")" && [ "$(echo "$o2" | jq_ 'j.win_anims.todo.length+":"+j.win_anims.delivered.join()')" = "0:anim.high1-win" ] \
  && ok "restyle anims:交付的動畫有 check --ref pass 與對照圖記錄、第一格是目前的符號 → 通過;pending 不再列 todo" || bad "anims 端到端通過" "$o ${o2:-}"
mkdir -p "$EA/out/20261204-assets"; mv "$EQ" "$E/q-anim-bak.json"
S check "$EA/assets/anim/anim.high1-win.png" --width 120 --height 120 --frames 8 --columns "$C8" --ref "$EA/assets/symbols/symbol.high1.png" --density 2 --record "$EA/out/20261204-assets/quality.json" --id anim.high1-win >/dev/null \
  && S compare "$EA/assets/symbols/symbol.high1.png" "$EA/assets/anim/anim.high1-win.png" --frames 8 --width 120 --height 120 --columns "$C8" --density 2 --out "$EA/out/20261204-assets/anim.high1-win-compare.png" --record "$EA/out/20261204-assets/quality.json" --id anim.high1-win >/dev/null \
  && o="$(R anims --plan "$EA/restyle/plan.json")" && ok "遊戲素材模式的過程目錄(art/out/<日期>-assets/quality.json)也收:check --record / compare --record 寫得進去,restyle anims 掃得到" || bad "assets 目錄品質記錄" "${o:-}"
rm -rf "$EA/out/20261204-assets"; mv "$E/q-anim-bak.json" "$EQ"
node --input-type=module -e "const S = await import('$K/scripts/sprite.mjs'); const fs = await import('node:fs'); const im = S.decodePng(fs.readFileSync('$E/stage/anim/anim.high1-win.png')); for (let i = 0; i < im.data.length; i += 4) if (im.data[i + 3]) im.data[i] = 255 - im.data[i]; fs.writeFileSync('$E/cand2.png', S.encodePng(im));"
S check "$E/cand2.png" --width 120 --height 120 --frames 8 --columns "$C8" --ref "$EA/assets/symbols/symbol.high1.png" --density 2 --record "$EQ" --id anim.high1-win >/dev/null
mkdir -p "$EA/out/20261204-anim-2" "$EA/out/20261204-anim-10"; echo '{broken' > "$EA/out/20261204-anim-10/quality.json"
node -e 'const fs=require("fs"),d=JSON.parse(fs.readFileSync(process.argv[1]));const r=Object.values(d.items).find(x=>x.id==="anim.high1-win"&&x.check_ref==="pass");fs.writeFileSync(process.argv[2],JSON.stringify({version:1,items:{k:{...r,check_ref:"fail",at:"2000-01-01T00:00:00Z"}}}))' "$EQ" "$EA/out/20261204-anim-2/quality.json"
o="$(R anims --plan "$EA/restyle/plan.json")" && [ "$(jq_ 'Object.keys(j.items).length' < "$EQ")" = 2 ] \
  && ok "品質記錄以 id + sheet 雜湊為鍵:再檢查另一個候選不會蓋掉交付那張的 pass;多個 -anim 目錄依記錄時間挑最新(-anim-2 裡較舊的 fail 不算);壞掉的 quality.json 只記警告" || bad "quality 鍵 / 排序 / 壞檔" "$o"
rm -rf "$EA/out/20261204-anim-2" "$EA/out/20261204-anim-10"
node -e 'const fs=require("fs"),f=process.argv[1],b=fs.readFileSync(f),t=Buffer.from("tEXtComment\0resaved");const c=Buffer.alloc(12+t.length-4);c.writeUInt32BE(t.length-4,0);t.copy(c,4);fs.writeFileSync(f,Buffer.concat([b.subarray(0,b.length-12),c,b.subarray(b.length-12)]))' "$EA/assets/symbols/symbol.high1.png"
o="$(R anims --plan "$EA/restyle/plan.json")" && ok "第一格符號比像素雜湊:同一張圖重新存檔(檔案位元組不同、像素相同)不算換過" || bad "符號像素雜湊" "$o"
cp "$EA/assets/anim/anim.high1-win.png" "$E/sheet-bak.png"; node -e 'const fs=require("fs"),f=process.argv[1],b=fs.readFileSync(f),t=Buffer.from("tEXtComment\0resaved");const c=Buffer.alloc(12+t.length-4);c.writeUInt32BE(t.length-4,0);t.copy(c,4);fs.writeFileSync(f,Buffer.concat([b.subarray(0,b.length-12),c,b.subarray(b.length-12)]))' "$EA/assets/anim/anim.high1-win.png"
o="$(R anims --plan "$EA/restyle/plan.json")" && ok "交付的 sheet 也比像素雜湊:重新存檔(位元組不同、像素相同)仍對得上品質記錄" || bad "sheet 像素雜湊" "$o"; cp "$E/sheet-bak.png" "$EA/assets/anim/anim.high1-win.png"
node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));d.assets.find(a=>a.id==="anim.high1-win").density=1.5;fs.writeFileSync(process.argv[2],JSON.stringify(d))' "$EA/assets/assets.json" "$E/a-dens.json"; cp "$EA/assets/assets.json" "$E/a-ok.json"; cp "$E/a-dens.json" "$EA/assets/assets.json"
o="$(R anims --plan "$EA/restyle/plan.json" 2>&1)"; rc=$?; cp "$E/a-ok.json" "$EA/assets/assets.json"
[ $rc -eq 1 ] && echo "$o" | grep -q '品質記錄檢查的是 8 格、density 2、columns [0-9]*,交付的是 8 格、density 1.5' && ok "restyle anims:品質記錄的格數 / density 和交付的不同 → 不通過" || bad "anims 記錄 frames/density" "rc=$rc $o"
cp "$EQ" "$E/q-cmp-ok.json"; node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));Object.values(d.items).filter(r=>r.id==="anim.high1-win"&&r.compare).forEach(r=>r.compare_columns=99);fs.writeFileSync(f,JSON.stringify(d))' "$EQ"
o="$(R anims --plan "$EA/restyle/plan.json" 2>&1)"; rc=$?; cp "$E/q-cmp-ok.json" "$EQ"; [ $rc -eq 1 ] && echo "$o" | grep -q '對照圖記錄的參數' && ok "restyle anims:對照圖記錄的 frames / density / columns 也要等於交付的" || bad "anims compare 參數" "rc=$rc $o"
cp "$EA/assets/assets.json" "$E/a-ok2.json"; echo '{broken' > "$EA/assets/assets.json"; o="$(R pending --plan "$EA/restyle/plan.json")"; cp "$E/a-ok2.json" "$EA/assets/assets.json"
echo "$o" | jq_ 'j.win_anims.error' | grep -q 'assets.json 讀不到' && [ "$(echo "$o" | jq_ 'j.win_anims.todo.length')" = 0 ] && ok "restyle pending:assets.json 壞掉 → win_anims.error 說明無法判定,不當成全部未交付" || bad "pending assets 壞" "$o"
o="$(S check "$E/stage/anim/anim.high1-win.png" --width 120 --height 120 --frames 8 --columns "$C8" --ref "$EA/assets/symbols/symbol.high1.png" --density 2 --record "$E/q9/quality.json" --id anim.high1-win 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '只接受 out/<名稱>-anim(-N)/quality.json' && [ ! -e "$E/q9" ] && ok "sprite check --record:路徑不是 out/<名稱>-anim(-N)/quality.json → 結束碼 2、不寫" || bad "record 路徑" "$o"
mkdir -p "$EA/out/20261204-anim-3"; node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));const [k,r]=Object.entries(d.items).find(([,x])=>x.id==="anim.high1-win"&&x.compare);const c={...r};delete c.check_ref;delete c.symbol_sha;fs.writeFileSync(process.argv[2],JSON.stringify({version:1,items:{[k]:c}}));delete r.compare;delete r.compare_sheet_sha;fs.writeFileSync(f,JSON.stringify(d))' "$EQ" "$EA/out/20261204-anim-3/quality.json"; mv "$EA/out/20261204-anim/anim.high1-win-compare.png" "$EA/out/20261204-anim-3/"
o="$(R anims --plan "$EA/restyle/plan.json")" && ok "restyle anims:check --ref 與 compare 的記錄寫在不同 -anim 目錄 → 同 id + sheet 合併欄位後判斷,通過" || bad "anims 合併記錄" "$o"
o="$(S compare "$EA/assets/symbols/symbol.high1.png" "$E/stage/anim/anim.high1-win.png" --frames 8 --width 120 --height 120 --columns "$C8" --out "$E/c2.png" 2>&1)"; rc=$?
o2="$(S compare "$EA/assets/symbols/symbol.high1.png" "$E/stage/anim/anim.high1-win.png" --frames 8 --width 100 --height 120 --columns "$C8" --density 2 --out "$E/c3.png" --record "$E/q2/quality.json" --id anim.high1-win 2>&1)"; rc2=$?
[ $rc -eq 2 ] && echo "$o" | grep -q '缺 --density' && [ $rc2 -eq 2 ] && echo "$o2" | grep -q 'sheet 尺寸' && [ ! -e "$E/q2/quality.json" ] && [ ! -e "$E/c3.png" ] \
  && ok "sprite compare:沒給 --density、或 sheet 尺寸和 --frames / --width / --height 不符 → 結束碼 2,不寫對照圖與記錄" || bad "compare 參數檢查" "rc=$rc $o / rc2=$rc2 $o2"
node -e 'const fs=require("fs"),f=process.argv[1],d=JSON.parse(fs.readFileSync(f));Object.values(d.items).find(r=>r.id==="anim.high1-win").check_ref="fail";fs.writeFileSync(process.argv[2],JSON.stringify(d))' "$EQ" "$E/q-fail.json"; cp "$EQ" "$E/q-ok.json"; cp "$E/q-fail.json" "$EQ"
o="$(R anims --plan "$EA/restyle/plan.json" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q 'check --ref 記錄是 fail' && ok "restyle anims:品質記錄是 fail → 不通過" || bad "anims 記錄 fail" "$o"; cp "$E/q-ok.json" "$EQ"
node --input-type=module -e "const S = await import('$K/scripts/sprite.mjs'); const fs = await import('node:fs'); const f = '$EA/assets/symbols/symbol.high1.png'; const im = S.decodePng(fs.readFileSync(f)); for (let i = 0; i < im.data.length; i += 4) if (im.data[i + 3]) im.data[i + 2] = 120; fs.writeFileSync(f, S.encodePng(im));"
o="$(R anims --plan "$EA/restyle/plan.json" 2>&1)"; rc=$?; o2="$(R pending --plan "$EA/restyle/plan.json")"
[ $rc -eq 1 ] && echo "$o" | grep -q '第一格的 symbol.high1 已經換過' && echo "$o2" | jq_ 'j.win_anims.todo.map(t=>t.id).join()' | grep -q '^anim.high1-win$' \
  && ok "重做符號後舊的中獎動畫不算完成:anims 不通過、pending 列回 todo(比對品質記錄裡第一格符號的雜湊)" || bad "符號重做後 anim" "rc=$rc $o ${o2:-}"
o="$(S check "$EA/assets/anim/anim.high1-win.png" --width 120 --height 120 --frames 8 --columns "$C8" --ref "$EA/assets/symbols/symbol.high1.png" --density 2 --record "$EQ" --id anim.high1-win)"; rc=$?; o2="$(R anims --plan "$EA/restyle/plan.json" 2>&1)"; rc2=$?
[ $rc -eq 1 ] && echo "$o" | grep -q '第 1 格和 --ref 的符號不是同一張' && [ $rc2 -eq 1 ] && echo "$o2" | grep -q 'check --ref 記錄是 fail' \
  && ok "check --ref:重做符號後拿舊 sheet 配新符號重跑 → 第 1 格和新符號不同,不通過(刷新不了 symbol_sha),anims 仍不通過" || bad "舊 sheet 新符號" "rc=$rc $o / rc2=$rc2 $o2"
rm "$EA/assets/symbols/symbol.high1.png"; o="$(R pending --plan "$EA/restyle/plan.json")" && echo "$o" | jq_ 'j.win_anims.todo.map(t=>t.reason).join()' | grep -q '找不到交付的 symbol.high1 檔案' && ok "restyle pending:第一格的符號檔不見 → 列回 todo 並說明(不略過比對)" || bad "符號檔不見" "$o"
node --input-type=module -e "$(cat <<'JS'
const [K, D] = process.argv.slice(1);
const S = await import(K + '/scripts/sprite.mjs'); const fs = await import('node:fs');
// 平滑的原圖(漸層 + 細紋,沒有格紋)→ 縮一半再最近鄰放大 2 倍(點陣感:顯示大小的銳利度反而不低)
const W = 120, sym = S.blank(W, W); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const r = Math.hypot(x - 59.5, y - 59.5); if (r > 42) continue; const n = rnd() * 40; sym.data.set(r > 39 ? [60, 30, 10, 255] : [Math.round(150 + x * 0.6 + n), Math.round(90 + y * 0.5 + n / 2), 30, 255], (y * W + x) * 4); }
sym.hasAlpha = true; fs.writeFileSync(D + '/smooth.png', S.encodePng(sym));
const sm = S.resample(sym, 0, 0, W, W, W / 2, W / 2), nn = S.blank(W, W);
for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) sm.data.copy(nn.data, (y * W + x) * 4, ((y >> 1) * (W / 2) + (x >> 1)) * 4, ((y >> 1) * (W / 2) + (x >> 1)) * 4 + 4);
nn.hasAlpha = true; fs.writeFileSync(D + '/nn.png', S.encodePng(nn));
JS
)" "$K" "$HY"
o="$(S check "$HY/nn.png" --width 120 --height 120 --ref "$HY/smooth.png" --density 2)"; rc=$?; o2="$(S check "$HY/smooth.png" --width 120 --height 120 --ref "$HY/smooth.png" --density 2)"
[ $rc -eq 1 ] && echo "$o" | grep -q '方塊 / 點陣感' && echo "$o2" | grep -q '"ok":true' && ok "sprite check --ref:最近鄰放大的方塊 / 點陣感 → 不通過(原圖本身照常通過)" || bad "check --ref 方塊" "rc=$rc $o ${o2:-}"
rm -rf "$HY"
# sprite.mjs slices
node --input-type=module -e "
const { encodePng } = await import(process.argv[1] + '/scripts/sprite.mjs'); const fs = await import('node:fs');
const mk = (pattern) => { const w = 200, h = 120, d = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 4, b = Math.min(x, y, w - 1 - x, h - 1 - y);
  const c = b < 12 ? [120, 60, 20, 255] : b < 14 ? [200, 160, 60, 255] : pattern && ((x >> 3) + (y >> 3)) % 2 ? [20, 20, 200, 255] : [240, 220, 180, 255]; d.set(c, o); } return encodePng({ width: w, height: h, data: d }); };
fs.writeFileSync(process.argv[2], mk(false)); fs.writeFileSync(process.argv[3], mk(true));" "$K" "$RW/panel.png" "$RW/panel-pat.png"
o="$(S slices "$RW/panel.png" --density 2 --out "$RW/slices.png")" && [ "$(echo "$o" | jq_ 'JSON.stringify(j.border1x)+JSON.stringify(j.nineSlice)+JSON.stringify(j.nineSlice1x)')" = '{"top":14,"right":14,"bottom":14,"left":14}[9,9,9,9][18,18,18,18]' ] && [ -s "$RW/slices.png" ] \
  && ok "sprite slices:量到邊框 14 px(1x)→ nineSlice = 14 ÷ 2 + 2 = 9、nineSlice1x 18,輸出切線預覽" || bad "slices" "$o"
o="$(S slices "$RW/panel-pat.png" --density 2 --out "$RW/slices2.png")"; [ $? -eq 1 ] && echo "$o" | grep -q '中段不是素色' && ok "sprite slices:中段有圖案 → 結束碼 1" || bad "slices 圖案" "$o"
o="$(S slices "$RW/panel.png" --out "$RW/slices3.png" 2>&1)"; [ $? -eq 2 ] && ok "sprite slices:缺 --density → 結束碼 2" || bad "slices 用法" "$o"

# assets.schema stretchTo
mkdir -p "$RW/as/ui"; cp "$RW/panel.png" "$RW/as/ui/ui.panel.png"
amod() { node -e 'const a={id:"ui.panel",type:"ui",group:"ui",files:["ui/ui.panel.png"],width:100,height:60,density:2,anchor:[0.5,0.5],nineSlice:[9,9,9,9],nineSlice1x:[18,18,18,18],stretchTo:[600,200],source:"out/20261201-restyle/manifest.json#ui.panel-1.png",review:"pending"};(new Function("a",process.argv[2]))(a);require("fs").writeFileSync(process.argv[1],JSON.stringify({version:1,assets:[a]}))' "$RW/as/assets.json" "$1"; }
amod ''; o="$(V assets "$RW/as/assets.json" --root "$RW/as")" && ok "assets stretchTo:選填 [寬, 高] 通過驗證(含 --root)" || bad "stretchTo ok" "$o"
amod 'delete a.nineSlice;delete a.nineSlice1x'; o="$(V assets "$RW/as/assets.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '缺少 nineSlice' && ok "assets stretchTo:沒有 nineSlice → 不通過" || bad "stretchTo 無 nineSlice" "$o"
amod 'a.stretchTo=[16,200]'; o="$(V assets "$RW/as/assets.json")"; [ $? -eq 1 ] && echo "$o" | grep -q '放不下' && ok "assets stretchTo:拉伸尺寸放不下 nineSlice 四邊 → 不通過" || bad "stretchTo 太小" "$o"
amod 'a.stretchTo=[600]'; o="$(V assets "$RW/as/assets.json")"; [ $? -eq 1 ] && ok "assets stretchTo:不是 2 個正整數 → 不通過" || bad "stretchTo 格式" "$o"
kill $PID3 2>/dev/null; wait $PID3 2>/dev/null; PID3=""

# 7. sheet.mjs
# 不需要 Chrome:尺寸讀不出來時,在啟動 Chrome 之前就結束
mkdir -p "$W/o"; printf 'RIFFxxxxWEBPVP8X' > "$W/o/bad.webp"
echo '{"items":[{"image":"bad.webp"}]}' > "$W/o/bw.json"; o="$(node "$K/scripts/sheet.mjs" "$W/o/bw.json" "$W/o/bw.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '不完整' && ok "sheet.mjs:截斷的 WebP → 結束碼 2" || bad "sheet 截斷 WebP" "$o"
if [ -x "${CHROME_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}" ]; then
  cp "$W/o/q1.png" "$W/o/a.png"; cp "$W/o/q1.png" "$W/o/b.png"
  echo '{"title":"測試分鏡","cols":2,"cellWidth":300,"items":[{"image":"a.png","label":"01","caption":"第一格"},{"image":"b.png","label":"02","caption":"第二格","note":"備註"},{"image":"a.png","label":"03","caption":"第三格"}]}' > "$W/o/spec.json"
  o="$(HOME="$REAL_HOME" node "$K/scripts/sheet.mjs" "$W/o/spec.json" "$W/o/sheet.png" 2>&1)" && echo "$o" | grep -q '"items":3' && [ "$(C pngsize "$W/o/sheet.png" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));console.log(d.width)')" = 668 ] \
    && ok "sheet.mjs:2 欄 3 格、寬度正確" || bad "sheet.mjs" "$o"
  # 高度 = 上下 padding 48 + 標題 64 + 兩列(圖 200 + 說明 64)+ 一個間距 20 = 660(最後一列不加間距)
  [ "$(C pngsize "$W/o/sheet.png" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).height)')" = 660 ] && ok "sheet.mjs:高度正確(最後一列不多算間距)" || bad "sheet 高度" "$(C pngsize "$W/o/sheet.png")"
  node -e 'const fs=require("fs");const b=Buffer.alloc(30);b.write("RIFF",0);b.write("WEBP",8);b.write("VP8X",12);b.writeUIntLE(1023,24,3);b.writeUIntLE(511,27,3);fs.writeFileSync(process.argv[1],b)' "$W/o/x.webp"
  echo '{"cols":1,"cellWidth":300,"items":[{"image":"x.webp","caption":"webp"}]}' > "$W/o/w.json"
  o="$(HOME="$REAL_HOME" node "$K/scripts/sheet.mjs" "$W/o/w.json" "$W/o/w.png" 2>&1)"; h="$(C pngsize "$W/o/w.png" 2>/dev/null | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).height)' 2>/dev/null)"
  [ "$h" = "$((48 + 150 + 64))" ] && ok "sheet.mjs:WebP 依實際比例(1024×512 → 高 150)" || bad "sheet WebP 比例" "$o h=$h"
  echo '{"items":[{"image":"q1.png"},{"image":"nope.jpg"}]}' > "$W/o/j.json"; cp "$W/o/q1.png" "$W/o/nope.jpg"
  o="$(node "$K/scripts/sheet.mjs" "$W/o/j.json" "$W/o/j.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '讀不出' && ok "sheet.mjs:讀不出尺寸 → 結束碼 2(不猜比例)" || bad "sheet 尺寸讀不出" "$o"
  node -e 'const fs=require("fs");const app1=Buffer.alloc(2+2+6+8+2+12+4);let o=0;app1.writeUInt16BE(0xffe1,o);o+=2;app1.writeUInt16BE(app1.length-2,o);o+=2;app1.write("Exif\0\0",o,"latin1");o+=6;const t=o;app1.write("MM",o);o+=2;app1.writeUInt16BE(42,o);o+=2;app1.writeUInt32BE(8,o);o+=4;app1.writeUInt16BE(1,o);o+=2;app1.writeUInt16BE(0x0112,o);app1.writeUInt16BE(3,o+2);app1.writeUInt32BE(1,o+4);app1.writeUInt16BE(6,o+8);const sof=Buffer.from([0xff,0xc0,0,11,8,0,100,0,200,1,1,0x11,0]);fs.writeFileSync(process.argv[1],Buffer.concat([Buffer.from([0xff,0xd8]),app1,sof,Buffer.from([0xff,0xd9])]))' "$W/o/rot.jpg"
  echo '{"cols":1,"cellWidth":300,"items":[{"image":"rot.jpg"}]}' > "$W/o/r.json"
  o="$(HOME="$REAL_HOME" node "$K/scripts/sheet.mjs" "$W/o/r.json" "$W/o/r.png" 2>&1)"; h="$(C pngsize "$W/o/r.png" 2>/dev/null | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).height)' 2>/dev/null)"
  [ "$h" = "$((48 + 600 + 64))" ] && ok "sheet.mjs:JPEG 依 EXIF 方向(200×100、Orientation 6 → 直式 100×200,圖高 600)" || bad "sheet EXIF" "$o h=$h"
  echo '{"cols":2.5,"items":[{"image":"a.png"}]}' > "$W/o/c.json"; o="$(node "$K/scripts/sheet.mjs" "$W/o/c.json" "$W/o/c.png" 2>&1)"; [ $? -eq 2 ] && ok "sheet.mjs:cols 不是正整數 → 結束碼 2" || bad "sheet cols" "$o"
  o="$(node "$K/scripts/sheet.mjs" "$W/o/nope.json" "$W/o/x.png" 2>&1)"; [ $? -eq 2 ] && ok "sheet.mjs:spec 不存在 → 結束碼 2" || bad "sheet.mjs 錯誤處理" "$o"
else skip "sheet.mjs(沒有 Google Chrome)"; fi

# fx.mjs:特效圖量測與對照(純 Node)
FX() { node "$K/scripts/fx.mjs" "$@"; }
mkdir -p "$W/fx"
GAK_SPRITE="$K/scripts/sprite.mjs" GAK_OUT="$W/fx" node --input-type=module -e '
const { encodePng, blank } = await import(process.env.GAK_SPRITE);
const { writeFileSync } = await import("node:fs");
// 高斯光暈:add = 黑底亮度、alpha = 透明度;base = 同大小的灰底畫面(模擬特效出現前那一格)
function glow(W, H, cx, cy, s, c, { alpha = false, base = 0 } = {}) { const im = blank(W, H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = s ? Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (2 * s * s)) : 0; const o = (y * W + x) * 4;
  if (alpha) { im.data.set([c[0], c[1], c[2], Math.round(v * 255)], o); } else { for (let k = 0; k < 3; k++) im.data[o + k] = Math.min(255, Math.round(base + (c[k] - base) * v)); im.data[o + 3] = 255; } } return im; }
const w = (f, im) => writeFileSync(process.env.GAK_OUT + "/" + f, encodePng(im));
w("ref.png", glow(300, 300, 150, 150, 30, [128, 255, 192]));
w("same2x.png", glow(600, 600, 300, 300, 60, [128, 255, 192]));
w("big.png", glow(300, 300, 150, 150, 45, [255, 255, 255]));
w("alpha.png", glow(200, 200, 100, 100, 20, [255, 128, 0], { alpha: true }));
w("refalpha.png", glow(300, 300, 150, 150, 30, [128, 255, 192], { alpha: true }));
w("greyalpha.png", glow(300, 300, 150, 150, 30, [128, 128, 128], { alpha: true }));
w("greyadd.png", glow(300, 300, 150, 150, 30, [128, 128, 128]));
// 錄下的畫面:灰底(60)上加色疊一個光暈(不超過 255);對照組是同一個光暈畫在黑底
{ const g = glow(300, 300, 200, 150, 30, [100, 180, 140]); for (let i = 0; i < g.data.length; i += 4) for (let k = 0; k < 3; k++) g.data[i + k] = Math.min(255, g.data[i + k] + 60); w("shotadd.png", g); }
w("glowadd.png", glow(300, 300, 150, 150, 30, [100, 180, 140]));
// 格位附近不透明、遠處有一點半透明(截圖的抗鋸齒邊):自動判斷只看量測範圍
{ const im = glow(600, 600, 150, 150, 30, [128, 255, 192]); im.data[(590 * 600 + 590) * 4 + 3] = 128; w("edge.png", im); }
w("black.png", glow(100, 100, 0, 0, 0, [0, 0, 0]));
w("base.png", glow(300, 300, 0, 0, 0, [60, 60, 60], { base: 60 }));
w("shot.png", glow(300, 300, 200, 150, 30, [128, 255, 192], { base: 60 }));
// 同一張畫面在格子很遠的地方(右下角)另有一塊變亮(例如得分數字):只量格位四周時不能算進來
{ const im = glow(600, 600, 150, 150, 30, [128, 255, 192], { base: 60 }); for (let y = 520; y < 600; y++) for (let x = 520; x < 600; x++) im.data.set([255, 255, 255, 255], (y * 600 + x) * 4); w("far.png", im); }
w("farbase.png", glow(600, 600, 0, 0, 0, [60, 60, 60], { base: 60 }));
'
o="$(FX measure "$W/fx/ref.png" --cell 100,100,100,100)" && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.mode==="add"&&d.center[0]===0.5&&d.center[1]===0.5&&d.r90>0.4&&d.r90<0.7&&d.core.startsWith("#")?0:1)' \
  && ok "fx.mjs measure:黑底光暈的重心在格子中心、r90 以格寬為單位" || bad "fx measure" "$o"
o="$(FX measure "$W/fx/alpha.png")" && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));const c=[1,3,5].map(i=>parseInt(d.core.slice(i,i+2),16));process.exit(d.mode==="alpha"&&c[0]>=220&&c[1]>=100&&c[1]<=130&&c[2]<10?0:1)' \
  && ok "fx.mjs measure:透明圖自動用 alpha、顏色是疊在黑底上看到的顏色" || bad "fx measure alpha" "$o"
o="$(FX diff "$W/fx/ref.png" "$W/fx/same2x.png" --ref-cell 100,100,100,100 --ours-cell 200,200,200,200)"; [ $? -eq 0 ] && echo "$o" | grep -q '"pass":true' \
  && ok "fx.mjs diff:解析度不同、以各自格子為單位 → 一樣大一樣色就通過" || bad "fx diff 同" "$o"
o="$(FX diff "$W/fx/ref.png" "$W/fx/big.png" --ref-cell 100,100,100,100 --ours-cell 100,100,100,100)"; rc=$?
[ $rc -eq 1 ] && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(["r90","core","body"].every(k=>d.failed.includes(k))?0:1)' \
  && ok "fx.mjs diff:光暈太大、顏色偏白 → 結束碼 1,列出 r90 / core / body" || bad "fx diff 異" "rc=$rc $o"
o="$(FX measure "$W/fx/shot.png" --base "$W/fx/base.png" --cell 100,100,100,100)" && echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(Math.abs(d.center[0]-1)<0.02&&Math.abs(d.center[1]-0.5)<0.02?0:1)' \
  && ok "fx.mjs measure --base:扣掉特效前的畫面,只量特效(重心在格子右緣)" || bad "fx base" "$o"
o="$(FX diff "$W/fx/far.png" "$W/fx/shot.png" --ref-cell 100,100,100,100 --ours-cell 150,100,100,100 --ref-base "$W/fx/farbase.png" --ours-base "$W/fx/base.png")"; [ $? -eq 0 ] \
  && ok "fx.mjs diff --base:只量格位四周,畫面遠處的變化不算進來" || bad "fx roi" "$o"
o="$(FX diff "$W/fx/alpha.png" "$W/fx/ref.png" --ref-cell 50,50,100,100 --ours-cell 100,100,100,100)"; echo "$o" | node -e 'const d=JSON.parse(require("fs").readFileSync(0,"utf8"));process.exit(d.ref.mode==="alpha"&&d.ours.mode==="add"&&d.ref.file==="alpha.png"?0:1)' \
  && ok "fx.mjs diff:兩邊各自判斷模式(透明參考對黑底成品),輸出只記檔名" || bad "fx 模式" "$o"
o="$(FX diff "$W/fx/refalpha.png" "$W/fx/ref.png" --ref-cell 100,100,100,100 --ours-cell 100,100,100,100)"; [ $? -eq 0 ] \
  && ok "fx.mjs diff:同一個光暈的透明版和黑底版 → 顏色以黑底上看到的為準,通過" || bad "fx alpha vs add" "$o"
o="$(FX diff "$W/fx/refalpha.png" "$W/fx/ref.png" --ref-cell 100,100,100,100 --ours-cell 100,100,100,100 --mode add)"; [ $? -eq 0 ] \
  && ok "fx.mjs diff --mode add:強制用黑底模式量透明圖,顏色也乘上透明度" || bad "fx 強制 add" "$o"
o="$(FX diff "$W/fx/greyalpha.png" "$W/fx/greyadd.png" --ref-cell 100,100,100,100 --ours-cell 100,100,100,100)"; [ $? -eq 0 ] \
  && ok "fx.mjs diff:沒有通道到 255 的灰色光暈,透明版和黑底版亮度、大小一致" || bad "fx 灰色 alpha vs add" "$o"
o="$(FX diff "$W/fx/shotadd.png" "$W/fx/glowadd.png" --ref-cell 150,100,100,100 --ref-base "$W/fx/base.png" --ours-cell 100,100,100,100)"; [ $? -eq 0 ] \
  && ok "fx.mjs diff:錄下的畫面(--base,灰底)對黑底成品,顏色扣掉底色後一致" || bad "fx base vs 黑底" "$o"
o="$(FX measure "$W/fx/edge.png" --cell 100,100,100,100)"; echo "$o" | grep -q '"mode":"add"' && ok "fx.mjs measure:量測範圍外的半透明像素不影響模式判斷" || bad "fx 模式範圍" "$o"
o="$(FX measure "$W/fx/black.png" 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '"empty":true' && ok "fx.mjs measure:全黑 → empty、結束碼 1" || bad "fx empty" "$o"
o="$(FX crop "$W/fx/ref.png" --cell 100,100,100,100 --pad 2 --size 128 --out "$W/fx/c.png")" && [ "$(C pngsize "$W/fx/c.png")" = '{"width":128,"height":128}' ] \
  && FX diff "$W/fx/ref.png" "$W/fx/c.png" --ref-cell 100,100,100,100 --ours-cell 51.2,51.2,25.6,25.6 > /dev/null \
  && ok "fx.mjs crop:超出原圖補底色、縮放後量測和原圖一致" || bad "fx crop" "$o"
o="$(FX crop "$W/fx/ref.png" --cell 1,2 --out "$W/fx/x.png" 2>&1)"; [ $? -eq 2 ] && ok "fx.mjs:格位格式錯 → 結束碼 2" || bad "fx 用法" "$o"
o="$(FX diff "$W/fx/ref.png" "$W/fx/ref.png" --ref-base "$W/fx/alpha.png" 2>&1)"; [ $? -eq 2 ] && echo "$o" | grep -q '尺寸' && ok "fx.mjs:base 尺寸不同 → 結束碼 2" || bad "fx base 尺寸" "$o"
o="$(FX measure "$W/fx/ref.png" --bogus 1 2>&1)"; [ $? -eq 2 ] && ok "fx.mjs:不認得的參數 → 結束碼 2" || bad "fx 參數" "$o"

echo "---"
echo "pass=$PASS fail=$FAIL skip=$SKIP"
[ "$FAIL" -eq 0 ]
