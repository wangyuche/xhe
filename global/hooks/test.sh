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
# 使用者要英文成品、非互動(claude -p / SDK)→ 不擋
: > "$W/en.jsonl"; T3="$T"; T="$W/en.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"把這段翻成英文給我"}}'
line '{"type":"assistant","message":{"id":"e1","content":[{"type":"text","text":"Thank you for your patience. The new release is now available for everyone."}]}}'
: > "$W/sdk.jsonl"; T="$W/sdk.jsonl"
line '{"type":"user","entrypoint":"sdk-cli","message":{"content":"列出檔案"}}'
line '{"type":"assistant","message":{"id":"k1","content":[{"type":"text","text":"Here are the files in the project directory with their sizes listed below."}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/en.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:使用者這一輪要英文成品 → 不擋" || bad "stop 要英文" "$o"
o="$(J "{\"transcript_path\":\"$W/sdk.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:claude -p / SDK(entrypoint 不是 cli)→ 不擋" || bad "stop sdk" "$o"
# 桌面 app 等其他互動入口、摘要訊息裡提到 English 不算需求 → 照樣擋
: > "$W/desk.jsonl"; T="$W/desk.jsonl"
line '{"type":"user","entrypoint":"claude-desktop","message":{"content":"幫我整理碎裂特效的參數"}}'
line '{"type":"user","isCompactSummary":true,"message":{"content":"This session is being continued. The user asked to translate the docs into English."}}'
line '{"type":"assistant","message":{"id":"d1","content":[{"type":"text","text":"Here is the summary of all shatter parameters and their default values."}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/desk.jsonl\"}" | Z stop)"; echo "$o" | grep -q '"decision":"block"' \
  && ok "stop:桌面 app 入口照樣擋;摘要訊息裡的 English 不算使用者需求" || bad "stop 桌面" "$o"
# 翻譯需求後面接「繼續」與背景通知:往回找到真正的需求 → 不擋
: > "$W/cont.jsonl"; T="$W/cont.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"把這份說明翻成英文,特別是第二段要精確"}}'
line '{"type":"assistant","message":{"id":"c1","content":[{"type":"text","text":"開始翻譯。"}]}}'
line '{"type":"user","entrypoint":"cli","message":{"content":"<task-notification>done</task-notification>"}}'
line '{"type":"user","entrypoint":"cli","message":{"content":"繼續"}}'
line '{"type":"assistant","message":{"id":"c2","content":[{"type":"text","text":"Section two describes how the shatter effect splits each symbol into shards."}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/cont.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:翻譯需求後接「繼續」與背景通知 → 往回找到需求,不擋" || bad "stop 繼續" "$o"
# 步驟短句的提醒不看使用者訊息
: > "$W/neg.jsonl"; T="$W/neg.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"為什麼又用英文回我"}}'
line '{"type":"assistant","message":{"id":"g1","content":[{"type":"text","text":"Let me check which part of the output was written in English just now."}]}}'
line '{"type":"assistant","message":{"id":"g1","content":[{"type":"tool_use","id":"tg1","name":"Bash","input":{}}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/neg.jsonl\",\"session_id\":\"s-n\",\"tool_use_id\":\"tg1\"}" | Z post)"; echo "$o" | grep -q PostToolUse \
  && ok "post:步驟短句的提醒不看使用者訊息內容" || bad "post 抱怨" "$o"
o="$(J '{"last_assistant_message":"Here is the full report in English as requested by the script."}' | Z stop)"; [ -z "$o" ] && ok "stop:找不到紀錄(只有 last_assistant_message)→ 不擋" || bad "stop 無紀錄" "$o"
# 長時間自動工作:使用者輸入在 4 MB 之外,最後是英文 → 照樣擋;只有助手紀錄帶 sdk 入口 → 不擋
: > "$W/long.jsonl"; T="$W/long.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"幫我把特效都做完"}}'
node -e 'const big="x".repeat(600*1024);for(let i=0;i<9;i++)console.log(JSON.stringify({type:"user",entrypoint:"cli",message:{content:[{type:"tool_result",tool_use_id:"t"+i,content:big}]}}))' >> "$T"
line '{"type":"assistant","entrypoint":"cli","message":{"id":"l1","content":[{"type":"text","text":"All effects are finished and the preview page has been verified end to end."}]}}'
: > "$W/sdk2.jsonl"; T="$W/sdk2.jsonl"
line '{"type":"assistant","entrypoint":"sdk-cli","message":{"id":"k2","content":[{"type":"text","text":"Here are the files in the project directory with their sizes listed below."}]}}'
T="$T3"
[ "$(wc -c < "$W/long.jsonl")" -gt 5000000 ] && o="$(J "{\"transcript_path\":\"$W/long.jsonl\"}" | Z stop)" && echo "$o" | grep -q '"decision":"block"' \
  && ok "stop:使用者輸入在 4 MB 之外 → 往前讀到它,照樣擋英文" || bad "stop 長紀錄" "$o"
o="$(J "{\"transcript_path\":\"$W/sdk2.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:助手紀錄的入口是 sdk → 不擋(不必找到使用者輸入)" || bad "stop sdk 助手" "$o"
for t in "把這段翻成英文給我=english" "幫我寫一封英文信=english" "Translate this into English=english" "把這份說明翻成英文,特別是第二段要精確=english" "翻成英文,不要漏掉段落=english" "還是用英文寫好了=english" \
  "為什麼又用英文回我=check" "不要再用英文回我=check" "你又用英文回我了=check" "你還是沒用中文啊=check" "改一下 translations.json 的格式=check" "看一下 src/i18n/translate.ts=check" "幫我整理參數=check"; do
  q="${t%%=*}"; want="${t##*=}"; got="$(Z want "$q")"
  [ "$got" = "$want" ] && ok "提到英文:「${q}」→ ${want}" || bad "提到英文:${q}" "got=$got"
done
# 翻譯需求在 512 KB 之外,後面只有通知與「繼續」→ 一路往前讀到需求,不擋
: > "$W/far.jsonl"; T="$W/far.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"把這份說明全部翻成英文"}}'
node -e 'const big="x".repeat(350*1024);for(let i=0;i<2;i++)console.log(JSON.stringify({type:"user",entrypoint:"cli",message:{content:[{type:"tool_result",tool_use_id:"f"+i,content:big}]}}))' >> "$T"
line '{"type":"user","entrypoint":"cli","message":{"content":"<task-notification>done</task-notification>"}}'
line '{"type":"user","entrypoint":"cli","message":{"content":"繼續"}}'
line '{"type":"assistant","entrypoint":"cli","message":{"id":"f1","content":[{"type":"text","text":"Section three explains how the shards fly outward and fade over time."}]}}'
# 斜線指令的參數、貼上的內容後面接翻譯需求 → 不擋
: > "$W/cmd.jsonl"; T="$W/cmd.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"<command-message>doc</command-message>\n<command-name>/doc</command-name>\n<command-args>把 README 翻成英文</command-args>"}}'
line '{"type":"assistant","entrypoint":"cli","message":{"id":"m9","content":[{"type":"text","text":"This tool generates slot machine assets and assembles them into a playable preview."}]}}'
: > "$W/paste.jsonl"; T="$W/paste.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"<pasted_content id=\"p1\">碎裂特效說明……</pasted_content> 這段翻成英文"}}'
line '{"type":"assistant","entrypoint":"cli","message":{"id":"p9","content":[{"type":"text","text":"The shatter effect splits each symbol into shards that fly outward."}]}}'
T="$T3"
for f in far cmd paste; do o="$(J "{\"transcript_path\":\"$W/$f.jsonl\"}" | Z stop)"; [ -z "$o" ] && ok "stop:$f(翻譯需求在遠處 / 斜線指令參數 / 貼上內容)→ 不擋" || bad "stop $f" "$o"; done
# 最近三則都是短句、前面有很大的紀錄 → 讀到三則就停(不讀整個檔),照樣檢查
: > "$W/short.jsonl"; T="$W/short.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"把這份說明全部翻成英文"}}'
node -e 'const big="x".repeat(1024*1024);for(let i=0;i<40;i++)console.log(JSON.stringify({type:"user",entrypoint:"cli",message:{content:[{type:"tool_result",tool_use_id:"s"+i,content:big}]}}))' >> "$T"
line '{"type":"user","entrypoint":"cli","message":{"content":"好"}}'
line '{"type":"user","entrypoint":"cli","message":{"content":"繼續"}}'
line '{"type":"user","entrypoint":"cli","message":{"content":"push"}}'
line '{"type":"assistant","entrypoint":"cli","message":{"id":"s9","content":[{"type":"text","text":"Pushed the branch and opened the pull request for review just now."}]}}'
T="$T3"
t0=$(date +%s); o="$(J "{\"transcript_path\":\"$W/short.jsonl\"}" | Z stop)"; t1=$(date +%s)
echo "$o" | grep -q '"decision":"block"' && [ $((t1 - t0)) -le 3 ] && ok "stop:最近三則都是短句 → 讀到三則就停(不讀整個 40 MB)、照樣擋" || bad "stop 短句" "$((t1 - t0))s $o"
# 抱怨英文的那一輪照樣擋
: > "$W/comp.jsonl"; T="$W/comp.jsonl"
line '{"type":"user","entrypoint":"cli","message":{"content":"你又用英文回我了,不要再用英文"}}'
line '{"type":"assistant","entrypoint":"cli","message":{"id":"q1","content":[{"type":"text","text":"Understood, I will make sure everything is written properly from now on."}]}}'
T="$T3"
o="$(J "{\"transcript_path\":\"$W/comp.jsonl\"}" | Z stop)"; echo "$o" | grep -q '"decision":"block"' && ok "stop:抱怨「又用英文、不要再用英文」→ 照樣擋" || bad "stop 抱怨" "$o"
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
const ok=s.theme==="dark"&&c("Stop").includes("echo mine")&&c("Stop").some(x=>x.endsWith("zh-reply.mjs\" stop"))&&c("PostToolUse").length===1&&s.hooks.SessionStart[0].matcher==="compact";
process.exit(ok?0:1)' "$C/settings.json" && [ "$(node -e 'console.log((require("fs").statSync(process.argv[1]).mode & 0o777).toString(8))' "$C/settings.json")" = 600 ] \
  && ok "settings:補上 3 個 hook,保留原本設定、自己的 Stop hook 與檔案權限" || bad "settings 寫入" "$o"
cp "$C/settings.json" "$W/before.json"; o="$(node "$H/settings.mjs" "$C")" && cmp -s "$C/settings.json" "$W/before.json" && echo "$o" | grep -q '已設定 3' && ok "settings:再跑一次不重複加" || bad "settings 冪等" "$o"
echo '{ broken' > "$W/bad.json"; mkdir -p "$W/c2"; cp "$W/bad.json" "$W/c2/settings.json"
o="$(node "$H/settings.mjs" "$W/c2" 2>&1)"; [ $? -eq 1 ] && cmp -s "$W/c2/settings.json" "$W/bad.json" && ok "settings:不是合法 JSON → 不動、結束碼 1" || bad "settings 壞檔" "$o"
mkdir -p "$W/c3" && echo '{"a":1}' > "$W/real.json" && ln -s "$W/real.json" "$W/c3/settings.json" && node "$H/settings.mjs" "$W/c3" > /dev/null && [ -L "$W/c3/settings.json" ] && grep -q zh-reply "$W/real.json" \
  && ok "settings:settings.json 是連結 → 改它指到的檔、連結保留" || bad "settings 連結"
mkdir -p "$W/c4" && ln -s "$W/gone.json" "$W/c4/settings.json" && o="$(node "$H/settings.mjs" "$W/c4" 2>&1)"; rc=$?
[ $rc -eq 1 ] && [ -L "$W/c4/settings.json" ] && [ ! -e "$W/gone.json" ] && ok "settings:斷掉的連結 → 不動、結束碼 1" || bad "settings 斷連結" "rc=$rc $o"

# 6. link-all.sh
L="$W/home"; mkdir -p "$L"
o="$(CLAUDE_HOME="$L" bash "$R/scripts/link-all.sh" 2>&1)"; rc=$?
[ $rc -eq 0 ] && [ -L "$L/hooks/zh-reply.mjs" ] && [ ! -e "$L/hooks/settings.mjs" ] && grep -q "$L/hooks/zh-reply.mjs" "$L/settings.json" \
  && ok "link-all:連結 hook、不連 settings.mjs、寫進 settings.json" || bad "link-all" "rc=$rc $o"
o="$(CLAUDE_HOME="$L" bash "$R/scripts/link-all.sh" --check 2>&1)"; [ $? -eq 0 ] && ok "link-all --check:全部到位 → 結束碼 0" || bad "link-all check" "$o"
echo '{}' > "$L/settings.json"
o="$(CLAUDE_HOME="$L" bash "$R/scripts/link-all.sh" --check 2>&1)"; [ $? -eq 1 ] && echo "$o" | grep -q '缺少:.*PostToolUse' && ok "link-all --check:settings 缺 hook → 結束碼 1" || bad "link-all check 缺" "$o"

echo "---"
echo "pass=$PASS fail=$FAIL"
[ "$FAIL" -eq 0 ]
