#!/bin/bash
# 全域 hook 自我測試(離線):zh-reply.mjs 的判斷與三種模式、settings.mjs 寫入 settings.json、link-all.sh 的連結與 --check。
# 只用暫存目錄(CLAUDE_HOME、TMPDIR 都指到暫存),不碰使用者的 ~/.claude。測完刪除。
set -uo pipefail
R="$(cd "$(dirname "$0")/../.." && pwd)"
H="$R/global/hooks"
PASS=0; FAIL=0
ok()  { echo "PASS  $1"; PASS=$((PASS + 1)); }
bad() { echo "FAIL  $1"; [ -n "${2:-}" ] && echo "$2" | sed 's/^/      /' | tail -10; FAIL=$((FAIL + 1)); }
W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
export TMPDIR="$W/tmp"; mkdir -p "$TMPDIR"
export HOME="$W/userhome"; mkdir -p "$HOME"   # 去重記錄寫在 ~/.cache,不碰使用者的家目錄
Z() { node "$H/zh-reply.mjs" "$@"; }

# 1. 判斷
j() { Z test "$1" | node -e 'console.log(JSON.parse(require("fs").readFileSync(0,"utf8")).english)'; }
[ "$(j 'Next, the program side: render particles in the effects module.')" = true ] && ok "英文句子 → 英文" || bad "英文句子"
[ "$(j '型別檢查通過,API 也正常。接著實測三條路:ComfyUI 產生、上傳 PNG、Codex 產生。')" = false ] && ok "中文夾專有名詞 → 中文" || bad "中文夾專有名詞"
[ "$(j '改好了:`node scripts/run.mjs --out /tmp/a/b.png --width 512` 和 https://example.com/a/b?c=d 都在 src/effects/drop.ts')" = false ] && ok "程式碼、網址、路徑不算英文" || bad "技術字串"
[ "$(j '建置失敗,錯誤是 Error: Cannot find module named foo in the current working directory, please check install')" = false ] && ok "中文回覆引用英文錯誤訊息 → 中文" || bad "引用錯誤訊息"
[ "$(j '畫面顯示「Connection refused by the remote server while uploading assets」,我重試一次')" = false ] && ok "引號裡的英文原文不算" || bad "引號"
[ "$(j $'測試結果如下:\nnpm ERR! code ERESOLVE unable to resolve dependency tree for the project\n    at Object.run (internal/main.js:1:1)')" = false ] && ok "log 行、堆疊不算" || bad "log 行"
[ "$(j 'The build failed with error: missing module. I fixed it by reinstalling and the tests now pass.')" = true ] && ok "英文回覆裡有 error: 照樣算英文" || bad "英文含 error"
[ "$(j 'I fixed the error in the parser and every test passes now, the preview page is ready.')" = true ] && ok "英文句子裡的 error(沒有冒號)不算引用 → 英文" || bad "英文含 error 字"
[ "$(j '改好了,Stop hook 和 SessionStart hook 都會跑')" = false ] && ok "中文夾英文術語(Stop hook、SessionStart)→ 中文" || bad "中文夾術語 1"
[ "$(j '已更新 README 與 Dockerfile 的 build stage,PostToolUse hook 也設定好了')" = false ] && ok "中文夾多個英文術語 → 中文" || bad "中文夾術語 2"
[ "$(j 'The 碎裂 effect now works for all symbols on the reel.')" = true ] && ok "英文夾一個中文詞 → 英文" || bad "英文夾中文"
[ "$(j 'Error: the module could not be resolved, so I reinstalled the dependencies and every test passes now.')" = true ] && ok "以 Error: 開頭的英文回覆 → 英文" || bad "英文以 Error 開頭"
[ "$(j '已 merge PR,branch 也 delete 了')" = false ] && ok "短句中英夾雜(merge PR、branch)→ 中文" || bad "中英夾雜 1"
[ "$(j 'PR #60 的 review comment 已處理,fix commit 已 push')" = false ] && ok "短句中英夾雜(review comment、push)→ 中文" || bad "中英夾雜 2"
[ "$(j 'OK')" = false ] && ok "太短不判斷" || bad "太短"

# 對話紀錄:一行一筆 JSON
T="$W/t.jsonl"
line() { node -e 'console.log(JSON.stringify(JSON.parse(process.argv[1])))' "$1" >> "$T"; }
: > "$T"
line '{"type":"user","entrypoint":"cli","message":{"role":"user","content":"幫我做碎裂特效"}}'
line '{"type":"assistant","message":{"id":"m1","content":[{"type":"text","text":"Now launch the symbol-generation batch in the background while I write the code."}]}}'
line '{"type":"assistant","message":{"id":"m1","content":[{"type":"tool_use","id":"tu1","name":"Bash","input":{}}]}}'
line '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu1","content":"ok"}]}}'
line '{"type":"assistant","message":{"id":"m2","content":[{"type":"text","text":"符號都產好了,接著寫主程式。"}]}}'
line '{"type":"assistant","message":{"id":"m2","content":[{"type":"tool_use","id":"tu2","name":"Bash","input":{}}]}}'
line '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"tu2","content":"ok"}]}}'
line '{"type":"assistant","isSidechain":true,"message":{"id":"s1","content":[{"type":"text","text":"Subagent progress in English that the user never sees directly."}]}}'
line '{"type":"assistant","message":{"id":"m3","content":[{"type":"text","text":"All five effects play correctly and the preview page is ready for you to refresh now."}]}}'
J() { node -e 'console.log(JSON.stringify(JSON.parse(process.argv[1])))' "$1"; }

# 2. post
o="$(J "{\"transcript_path\":\"$T\",\"session_id\":\"s-a\",\"tool_use_id\":\"tu1\"}" | Z post)"
echo "$o" | grep -q '"hookEventName":"PostToolUse"' && echo "$o" | grep -q 'Now launch the symbol' && ok "post:工具前那句是英文 → 提醒(附開頭)" || bad "post 英文" "$o"
o="$(J "{\"transcript_path\":\"$T\",\"session_id\":\"s-a\",\"tool_use_id\":\"tu1\"}" | Z post)"; [ -z "$o" ] && ok "post:同一段只提醒一次" || bad "post 去重" "$o"
o="$(J "{\"transcript_path\":\"$T\",\"session_id\":\"s-b\",\"tool_use_id\":\"tu1\"}" | Z post)"; [ -n "$o" ] && ok "post:不同對話各自提醒" || bad "post 不同對話" "$o"
o="$(J "{\"transcript_path\":\"$T\",\"session_id\":\"s-a\",\"tool_use_id\":\"tu2\"}" | Z post)"; [ -z "$o" ] && ok "post:中文 → 不輸出" || bad "post 中文" "$o"
o="$(J "{\"transcript_path\":\"$T\",\"session_id\":\"s-a\",\"tool_use_id\":\"nope\"}" | Z post)"; [ -z "$o" ] && ok "post:找不到那次工具呼叫 → 放行" || bad "post 找不到" "$o"

# 3. stop
o="$(J "{\"transcript_path\":\"$T\"}" | Z stop)"
echo "$o" | grep -q '"decision":"block"' && echo "$o" | grep -q 'All five effects' && ok "stop:最後回覆是英文 → 擋下要求重寫" || bad "stop 英文" "$o"
o="$(J "{\"transcript_path\":\"$T\",\"stop_hook_active\":true}" | Z stop)"; [ -z "$o" ] && ok "stop:已經擋過一次 → 不再擋(避免迴圈)" || bad "stop 迴圈" "$o"
o="$(J '{"last_assistant_message":"好了,五個特效都能播放,重新整理預覽頁就能看到。"}' | Z stop)"; [ -z "$o" ] && ok "stop:有 last_assistant_message 時直接用它(中文 → 放行)" || bad "stop last" "$o"
line '{"type":"user","message":{"content":"好"}}'
line '{"type":"assistant","message":{"id":"m4","content":[{"type":"text","text":"收到,先這樣。"}]}}'
o="$(J "{\"transcript_path\":\"$T\"}" | Z stop)"; [ -z "$o" ] && ok "stop:只看這一輪最後的回覆(前一輪的英文不算)" || bad "stop 範圍" "$o"
: > "$W/side.jsonl"; T2="$T"; T="$W/side.jsonl"
line '{"type":"user","message":{"content":"開始"}}'
line '{"type":"assistant","isSidechain":true,"message":{"id":"x","content":[{"type":"text","text":"This is a subagent final report written fully in English words."}]}}'
T="$T2"
o="$(J "{\"transcript_path\":\"$W/side.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:subagent 的文字不檢查" || bad "stop sidechain" "$o"
o="$(J "{\"transcript_path\":\"$T\",\"session_id\":\"s-c\",\"tool_use_id\":\"tu1\",\"agent_id\":\"a1\"}" | Z post)"; [ -z "$o" ] && ok "post:subagent(agent_id)的工具呼叫不檢查" || bad "post agent_id" "$o"
[ -d "$HOME/.cache/zh-reply-guard" ] && [ "$(node -e 'console.log((require("fs").statSync(process.argv[1]).mode & 0o777).toString(8))' "$HOME/.cache/zh-reply-guard")" = 700 ] && ok "去重記錄在 ~/.cache/zh-reply-guard(0700)" || bad "去重位置"
# 使用者要英文成品:照樣擋一次,但說明交給模型判斷(英文成品保留、補一句中文);非互動(claude -p / SDK)→ 不擋
: > "$W/en.jsonl"; T3="$T"; T="$W/en.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"把這段翻成英文給我"}}'
line '{"type":"assistant","message":{"id":"e1","content":[{"type":"text","text":"Thank you for your patience. The new release is now available for everyone."}]}}'
: > "$W/sdk.jsonl"; T="$W/sdk.jsonl"
line '{"type":"user","entrypoint":"sdk-cli","message":{"content":"列出檔案"}}'
line '{"type":"assistant","message":{"id":"k1","content":[{"type":"text","text":"Here are the files in the project directory with their sizes listed below."}]}}'
: > "$W/desk.jsonl"; T="$W/desk.jsonl"
line '{"type":"user","entrypoint":"claude-desktop","message":{"content":"幫我整理碎裂特效的參數"}}'
line '{"type":"assistant","message":{"id":"d1","content":[{"type":"text","text":"Here is the summary of all shatter parameters and their default values."}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/en.jsonl\"}" | Z stop)"; echo "$o" | grep -q '"decision":"block"' && echo "$o" | grep -q '英文成品' && echo "$o" | grep -q '保留不動' \
  && ok "stop:英文回覆擋一次,說明寫明「要英文成品就保留英文、補一句中文」" || bad "stop 要英文" "$o"
o="$(J "{\"transcript_path\":\"$W/sdk.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:claude -p / SDK(entrypoint 是 sdk-*)→ 不擋" || bad "stop sdk" "$o"
o="$(J "{\"transcript_path\":\"$W/desk.jsonl\"}" | Z stop)"; echo "$o" | grep -q '"decision":"block"' && ok "stop:桌面 app 入口照樣擋" || bad "stop 桌面" "$o"
o="$(J '{"last_assistant_message":"Here is the full report in English as requested by the script."}' | Z stop)"; [ -z "$o" ] && ok "stop:沒有紀錄可讀(只有 last_assistant_message)→ 不擋" || bad "stop 無紀錄" "$o"
# 長時間自動工作:最後回覆前有超過 4 MB 的工具輸出 → 照樣擋;只有助手紀錄帶 sdk 入口 → 不擋
: > "$W/long.jsonl"; T="$W/long.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"幫我把特效都做完"}}'
node -e 'const big="x".repeat(600*1024);for(let i=0;i<9;i++)console.log(JSON.stringify({type:"user",entrypoint:"cli",message:{content:[{type:"tool_result",tool_use_id:"t"+i,content:big}]}}))' >> "$T"
line '{"type":"assistant","entrypoint":"cli","message":{"id":"l1","content":[{"type":"text","text":"All effects are finished and the preview page has been verified end to end."}]}}'
: > "$W/sdk2.jsonl"; T="$W/sdk2.jsonl"
line '{"type":"assistant","entrypoint":"sdk-cli","message":{"id":"k2","content":[{"type":"text","text":"Here are the files in the project directory with their sizes listed below."}]}}'
T="$T3"
t0=$(date +%s); o="$(J "{\"transcript_path\":\"$W/long.jsonl\"}" | Z stop)"; t1=$(date +%s)
echo "$o" | grep -q '"decision":"block"' && [ $((t1 - t0)) -le 3 ] && ok "stop:長時間工作後(5 MB 紀錄)照樣擋,只讀檔尾" || bad "stop 長紀錄" "$((t1 - t0))s $o"
o="$(J "{\"transcript_path\":\"$W/sdk2.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:助手紀錄的入口是 sdk → 不擋" || bad "stop sdk 助手" "$o"
# 步驟短句的提醒不看使用者訊息
: > "$W/neg.jsonl"; T="$W/neg.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"為什麼又用英文回我"}}'
line '{"type":"assistant","message":{"id":"g1","content":[{"type":"text","text":"Let me check which part of the output was written in English just now."}]}}'
line '{"type":"assistant","message":{"id":"g1","content":[{"type":"tool_use","id":"tg1","name":"Bash","input":{}}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/neg.jsonl\",\"session_id\":\"s-n\",\"tool_use_id\":\"tg1\"}" | Z post)"; echo "$o" | grep -q PostToolUse \
  && ok "post:步驟短句的英文照樣提醒" || bad "post 抱怨" "$o"
o="$(J "{\"transcript_path\":\"$W/none.jsonl\"}" | Z stop)"; rc=$?; [ $rc -eq 0 ] && [ -z "$o" ] && ok "stop:讀不到紀錄 → 放行" || bad "stop 讀不到" "rc=$rc $o"
o="$(echo 'not json' | Z stop)"; rc=$?; [ $rc -eq 0 ] && [ -z "$o" ] && ok "輸入不是 JSON → 放行" || bad "壞輸入" "rc=$rc $o"

# 4. compact
o="$(echo '{"source":"compact"}' | Z compact)"; echo "$o" | grep -q '"hookEventName":"SessionStart"' && echo "$o" | grep -q '繁體中文' && ok "compact:摘要後提醒語言規則" || bad "compact" "$o"
o="$(Z bogus < /dev/null 2>&1)"; [ $? -eq 2 ] && ok "不認得的模式 → 結束碼 2" || bad "模式" "$o"

# 5. settings.mjs
C="$W/claude"; mkdir -p "$C"
printf '{\n  "theme": "dark",\n  "hooks": {\n    "Stop": [{"hooks": [{"type": "command", "command": "echo mine"}]}]\n  }\n}\n' > "$C/settings.json"; chmod 600 "$C/settings.json"
o="$(node "$H/settings.mjs" "$C" --check)"; [ $? -eq 1 ] && [ "$(echo "$o" | grep -c 缺少)" = 3 ] && ok "settings --check:缺 3 個 → 結束碼 1、不改檔" || bad "settings check" "$o"
grep -q zh-reply "$C/settings.json" && bad "settings --check 改了檔"
o="$(node "$H/settings.mjs" "$C")" && node -e '
const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
const c=(e)=>s.hooks[e].flatMap(g=>g.hooks.map(h=>h.command));
const ok=s.theme==="dark"&&c("Stop").includes("echo mine")&&c("Stop").some(x=>x.endsWith("zh-reply.mjs\" stop")&&x.startsWith(JSON.stringify(process.argv[2])+" "))&&c("PostToolUse").length===1&&s.hooks.SessionStart[0].matcher==="compact";
process.exit(ok?0:1)' "$C/settings.json" "$(command -v node)" && [ "$(node -e 'console.log((require("fs").statSync(process.argv[1]).mode & 0o777).toString(8))' "$C/settings.json")" = 600 ] \
  && ok "settings:補上 3 個 hook,保留原本設定、自己的 Stop hook 與檔案權限" || bad "settings 寫入" "$o"
cp "$C/settings.json" "$W/before.json"; o="$(node "$H/settings.mjs" "$C")" && cmp -s "$C/settings.json" "$W/before.json" && echo "$o" | grep -q '已設定 3' && ok "settings:再跑一次不重複加" || bad "settings 冪等" "$o"
echo '{ broken' > "$W/bad.json"; mkdir -p "$W/c2"; cp "$W/bad.json" "$W/c2/settings.json"
o="$(node "$H/settings.mjs" "$W/c2" 2>&1)"; [ $? -eq 1 ] && cmp -s "$W/c2/settings.json" "$W/bad.json" && ok "settings:不是合法 JSON → 不動、結束碼 1" || bad "settings 壞檔" "$o"
mkdir -p "$W/c3" && echo '{"a":1}' > "$W/real.json" && ln -s "$W/real.json" "$W/c3/settings.json" && node "$H/settings.mjs" "$W/c3" > /dev/null && [ -L "$W/c3/settings.json" ] && grep -q zh-reply "$W/real.json" \
  && ok "settings:settings.json 是連結 → 改它指到的檔、連結保留" || bad "settings 連結"
mkdir -p "$W/c4" && ln -s "$W/gone.json" "$W/c4/settings.json" && o="$(node "$H/settings.mjs" "$W/c4" 2>&1)"; rc=$?
[ $rc -eq 1 ] && [ -L "$W/c4/settings.json" ] && [ ! -e "$W/gone.json" ] && ok "settings:斷掉的連結 → 不動、結束碼 1" || bad "settings 斷連結" "rc=$rc $o"

mkdir -p "$W/c5" && printf '{"hooks":{"Stop":{"hooks":[]},"PostToolUse":[{"hooks":"x"}]}}' > "$W/c5/settings.json" && cp "$W/c5/settings.json" "$W/c5.orig"
o="$(node "$H/settings.mjs" "$W/c5" --check 2>&1)"; rc1=$?; o2="$(node "$H/settings.mjs" "$W/c5" 2>&1)"; rc2=$?
[ $rc1 -eq 1 ] && [ $rc2 -eq 1 ] && ! echo "$o$o2" | grep -q TypeError && cmp -s "$W/c5/settings.json" "$W/c5.orig" && echo "$o2" | grep -q '不是陣列,不動' \
  && ok "settings:hooks 格式不對 → 不當掉、不動、結束碼 1" || bad "settings 格式" "$rc1 $rc2 $o $o2"
mkdir -p "$W/c6" && node -e '
const p=process.argv[1], d=process.argv[2]; const c=(m)=>`"/nonexistent/old-node/bin/node" "${d}/hooks/zh-reply.mjs" ${m}`;
require("fs").writeFileSync(p, JSON.stringify({hooks:{PostToolUse:[{matcher:"*",hooks:[{type:"command",command:c("post")}]}],Stop:[{hooks:[{type:"command",command:c("stop")}]}],SessionStart:[{matcher:"compact",hooks:[{type:"command",command:c("compact")}]}]}}))' "$W/c6/settings.json" "$W/c6"
o="$(node "$H/settings.mjs" "$W/c6" --check)"; rc=$?
[ $rc -eq 1 ] && [ "$(echo "$o" | grep -c 失效)" = 3 ] && ok "settings --check:指令裡的 node 已不存在 → 報失效、結束碼 1" || bad "settings 失效" "rc=$rc $o"
node "$H/settings.mjs" "$W/c6" > /dev/null && ! grep -q nonexistent "$W/c6/settings.json" && [ "$(grep -o zh-reply "$W/c6/settings.json" | wc -l | tr -d ' ')" = 3 ] \
  && node "$H/settings.mjs" "$W/c6" --check > /dev/null && ok "settings:失效的 node 改成目前的 node,不重複加" || bad "settings 失效修復" "$(cat "$W/c6/settings.json")"

# 6. link-all.sh
L="$W/home"; mkdir -p "$L"
o="$(CLAUDE_HOME="$L" bash "$R/scripts/link-all.sh" 2>&1)"; rc=$?
[ $rc -eq 0 ] && [ -L "$L/hooks/zh-reply.mjs" ] && [ ! -e "$L/hooks/settings.mjs" ] && grep -q "$L/hooks/zh-reply.mjs" "$L/settings.json" \
  && ok "link-all:連結 hook、不連 settings.mjs、寫進 settings.json" || bad "link-all" "rc=$rc $o"
o="$(CLAUDE_HOME="$L" bash "$R/scripts/link-all.sh" --check 2>&1)"; [ $? -eq 0 ] && ok "link-all --check:全部到位 → 結束碼 0" || bad "link-all check" "$o"
echo '{}' > "$L/settings.json"
o="$(CLAUDE_HOME="$L" bash "$R/scripts/link-all.sh" --check 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '缺少:.*PostToolUse' && ok "link-all --check:settings 缺 hook → 結束碼 1" || bad "link-all check 缺" "$o"

L2="$W/home2"; mkdir -p "$L2/hooks"; echo 'echo mine' > "$L2/hooks/zh-reply.mjs"
o="$(CLAUDE_HOME="$L2" bash "$R/scripts/link-all.sh" 2>&1)"; rc=$?
[ $rc -ne 0 ] && echo "$o" | grep -q '略過 settings.json' && ! grep -qs zh-reply "$L2/settings.json" && ok "link-all:hooks/zh-reply.mjs 衝突 → 不寫 settings.json" || bad "link-all 衝突" "rc=$rc $o"

L3="$W/home3"; mkdir -p "$L3/hooks"; ( cd "$L3/hooks" && ln -s "$(python3 -c 'import os,sys;print(os.path.relpath(os.path.realpath(sys.argv[1]),os.path.realpath(sys.argv[2])))' "$R/global/hooks/zh-reply.mjs" "$L3/hooks")" zh-reply.mjs )
o="$(cd / && CLAUDE_HOME="$L3" bash "$R/scripts/link-all.sh" 2>&1)"; rc=$?
[ $rc -eq 0 ] && grep -q zh-reply "$L3/settings.json" && ok "link-all:hooks/zh-reply.mjs 是相對連結 → 照樣寫進 settings.json" || bad "link-all 相對連結" "rc=$rc $o"

echo "---"
echo "pass=$PASS fail=$FAIL"
[ "$FAIL" -eq 0 ]
