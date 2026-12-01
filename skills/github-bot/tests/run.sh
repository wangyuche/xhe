#!/usr/bin/env bash
# github-bot 自我測試(離線:本機產生 RSA 金鑰 + 假 GitHub API)
set -uo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
BOT="$HERE/../scripts/bot.sh"
TMP=$(mktemp -d)
MOCK_PID=""
cleanup() { [[ -n $MOCK_PID ]] && { kill "$MOCK_PID" 2>/dev/null; wait "$MOCK_PID" 2>/dev/null; }; rm -rf "$TMP"; }
trap cleanup EXIT
# 在沒有 origin 的暫存 repo 裡跑,不受執行時所在目錄(例如 xhe 本身的 origin)影響
git init -q "$TMP/work" && cd "$TMP/work"

pass=0; fail=0
ok()  { echo "PASS $1"; pass=$((pass + 1)); }
bad() { echo "FAIL $1"; fail=$((fail + 1)); }
check() { local name=$1; shift; if "$@"; then ok "$name"; else bad "$name"; fi; }

openssl genrsa -traditional -out "$TMP/key.pem" 2048 2>/dev/null || openssl genrsa -out "$TMP/key.pem" 2048 2>/dev/null
openssl rsa -in "$TMP/key.pem" -pubout -out "$TMP/pub.pem" 2>/dev/null
printf 'APP_ID=123456\nKEY_FILE=%s\n' "$TMP/key.pem" > "$TMP/config"
export GITHUB_BOT_CONFIG="$TMP/config"
export GITHUB_BOT_TEST=1   # 允許 _ 開頭的測試用子指令
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1   # 不受開發者個人 git 設定(gpgsign 等)影響
unset GITHUB_BOT_APP_ID GITHUB_BOT_KEY_FILE GITHUB_BOT_GH_USER GITHUB_BOT_TOKEN_FILE GITHUB_BOT_API_URL \
      GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL

# --- JWT ---
J=$(bash "$BOT" _jwt)
IFS=. read -r JH JP JS <<<"$J"
unb64() { local s; s=$(printf '%s' "$1" | tr -- '-_' '+/'); while (( ${#s} % 4 )); do s+="="; done; printf '%s' "$s" | openssl base64 -d -A; }
check "jwt header RS256" [ "$(unb64 "$JH" | jq -r .alg)" = RS256 ]
check "jwt iss = APP_ID" [ "$(unb64 "$JP" | jq -r .iss)" = 123456 ]
check "jwt exp ≤ 10 分鐘" [ $(( $(unb64 "$JP" | jq -r '.exp - .iat') )) -le 600 ]
unb64 "$JS" > "$TMP/sig"
check "jwt 簽章可用公鑰驗證" bash -c "printf '%s' '$JH.$JP' | openssl dgst -sha256 -verify '$TMP/pub.pem' -signature '$TMP/sig' >/dev/null"

# --- 設定錯誤 ---
check "缺 APP_ID 會失敗" bash -c "GITHUB_BOT_CONFIG=/nonexistent bash '$BOT' _jwt 2>/dev/null; [ \$? -ne 0 ]"
check "環境變數覆蓋設定檔" bash -c "GITHUB_BOT_APP_ID=999 bash '$BOT' _jwt | cut -d. -f2 | tr -- '-_' '+/' | { read s; while (( \${#s} % 4 )); do s+='='; done; printf %s \"\$s\"; } | openssl base64 -d -A | jq -e '.iss==\"999\"' >/dev/null"

# --- 網址解析 ---
check "parse https" [ "$(bash "$BOT" _parse https://github.com/wangyuche/xhe.git)" = wangyuche/xhe ]
check "parse ssh"   [ "$(bash "$BOT" _parse git@github.com:wangyuche/xhe.git)" = wangyuche/xhe ]
check "parse 無 .git" [ "$(bash "$BOT" _parse https://github.com/a/b)" = a/b ]
check "非 GitHub 拒絕" bash -c "! bash '$BOT' _parse https://gitlab.com/a/b"
check "evilgithub.com 拒絕" bash -c "! bash '$BOT' _parse git@evilgithub.com:o/r.git"
check "github.com.example 拒絕" bash -c "! bash '$BOT' _parse https://github.com.example/o/r"
check "ssh:// 網址" [ "$(bash "$BOT" _parse ssh://git@github.com/a/b.git)" = a/b ]
check "repo 名稱怪字元拒絕" bash -c "! bash '$BOT' _parse 'https://github.com/a/b?x'"
check "ssh.github.com:443" [ "$(bash "$BOT" _parse ssh://git@ssh.github.com:443/a/b.git)" = a/b ]
check "結尾斜線" [ "$(bash "$BOT" _parse https://github.com/a/b/)" = a/b ]
printf 'APP_ID = "123456" \nKEY_FILE="%s"\n' "$TMP/key.pem" > "$TMP/config-quoted"
check "設定值去引號與空白" bash -c "GITHUB_BOT_CONFIG='$TMP/config-quoted' bash '$BOT' _jwt >/dev/null"
check "API 網址限制" bash -c "GITHUB_BOT_API_URL=http://attacker.example bash '$BOT' --repo o/r token 2>&1 | grep -q '只能是'"
printf 'APP_ID=123456  # my app\nKEY_FILE=%s\n' "$TMP/key.pem" > "$TMP/config-comment"
printf 'APP_ID=123456\nKEY_FILE="%s"\n' "$TMP/k #1.pem" > "$TMP/config-hash"; cp "$TMP/key.pem" "$TMP/k #1.pem"
check "引號內的 # 不當註解" bash -c "GITHUB_BOT_CONFIG='$TMP/config-hash' bash '$BOT' _jwt >/dev/null"
printf 'APP_ID=123456\nKEY_FILE="%s" # app key\n' "$TMP/key.pem" > "$TMP/config-qc"
check "引號值加行尾註解" bash -c "GITHUB_BOT_CONFIG='$TMP/config-qc' bash '$BOT' _jwt >/dev/null"
cp "$TMP/key.pem" "$TMP/keyeq="; printf 'APP_ID=123456\nKEY_FILE=%s\n' "$TMP/keyeq=" > "$TMP/config-eq"
check "值結尾的 = 保留(bash 3.2)" bash -c "GITHUB_BOT_CONFIG='$TMP/config-eq' /bin/bash '$BOT' _jwt >/dev/null"
check "設定行尾註解" bash -c "GITHUB_BOT_CONFIG='$TMP/config-comment' bash '$BOT' _jwt >/dev/null"
check "--repo 缺值不 crash" bash -c "bash '$BOT' --repo 2>&1 | grep -q '後面要接值'"
check "--repo 格式錯誤拒絕" bash -c "! bash '$BOT' --repo 'bad repo' token 2>/dev/null"

# --- 假 API ---
mkdir -p "$TMP/mock"
python3 -I "$HERE/mock_api.py" "$TMP/port" "$TMP/mock" & MOCK_PID=$!
for _ in $(seq 50); do [[ -s $TMP/port ]] && break; sleep 0.1; done
export GITHUB_BOT_API_URL="http://127.0.0.1:$(cat "$TMP/port")"

check "token" [ "$(bash "$BOT" --repo o/r token)" = ghs_testtoken ]
check "App 未安裝時失敗" bash -c "! bash '$BOT' --repo o/missing token 2>/dev/null"
ID=$(bash "$BOT" --repo o/r identity)
check "identity name"  grep -qx 'name=xhe-bot\[bot\]' <<<"$ID"
check "identity email" grep -qx 'email=12345+xhe-bot\[bot\]@users.noreply.github.com' <<<"$ID"

printf 'PR 內容\n第二行\n' > "$TMP/body.md"
check "pr 回傳網址" [ "$(bash "$BOT" --repo o/r pr --head feat/x --title 'T "q"' --body-file "$TMP/body.md")" = https://github.com/o/r/pull/7 ]
check "--repo 去掉 .git" [ "$(bash "$BOT" --repo o/r.git pr --head feat/x --title T)" = https://github.com/o/r/pull/7 ]
check "既有 PR 目標分支不同時不沿用" [ "$(bash "$BOT" --repo o/r pr --head feat/existing --base release --title T)" = https://github.com/o/r/pull/7 ]
check "pr 拒絕 owner:branch 與不合法分支名" bash -c "bash '$BOT' --repo o/r pr --head o:feat --title T 2>&1 | grep -q 不合法 && bash '$BOT' --repo o/r pr --head 'a..b' --title T 2>&1 | grep -q 不合法"
check "pr 拒絕 @{-1} 這類 git 縮寫" bash -c "bash '$BOT' --repo o/r pr --head '@{-1}' --title T 2>&1 | grep -q 不合法"
check "pr 標題可以 -- 開頭" [ "$(bash "$BOT" --repo o/r pr --head feat/x --title '--dry-run support')" = https://github.com/o/r/pull/7 ]
check "已有 open PR 時印出既有網址" [ "$(bash "$BOT" --repo o/r pr --head feat/existing --title T)" = https://github.com/o/r/pull/5 ]
check "pr 缺 title 失敗" bash -c "! bash '$BOT' --repo o/r pr --head feat/x 2>/dev/null"

check "push main 拒絕"   bash -c "! bash '$BOT' --repo o/r push main 2>/dev/null"
check "push master 拒絕" bash -c "! bash '$BOT' --repo o/r push master 2>/dev/null"
check "push 預設分支拒絕" bash -c "bash '$BOT' --repo o/r push develop 2>&1 | grep -q '不推預設分支'"
for b in HEAD refs/heads/main 'a..b' x.lock; do
  check "push 分支名 $b 拒絕" bash -c "bash '$BOT' --repo o/r push '$b' 2>&1 | grep -q 不合法"
done
check "push 選項式分支名拒絕" bash -c "! bash '$BOT' --repo o/r push --force 2>/dev/null"

printf 'GH_USER=xhe-bot\n' > "$TMP/config-gh0"; printf 'ghp_testpat\n' > "$TMP/pat0"
A40=$(printf 'a%.0s' $(seq 40)); B40=$(printf 'b%.0s' $(seq 40)); C40=$(printf 'c%.0s' $(seq 40))
# merge 會輪詢確認沒有 CI;測試把 sleep 換成空操作
mkdir -p "$TMP/fastbin"; printf '#!/bin/sh\nexit 0\n' > "$TMP/fastbin/sleep"; chmod +x "$TMP/fastbin/sleep"
mkdir -p "$TMP/slbin"; printf '#!/bin/sh\necho called >> "%s"\n' "$TMP/sleep.log" > "$TMP/slbin/sleep"; chmod +x "$TMP/slbin/sleep"
REAL_PATH=$PATH; export PATH="$TMP/fastbin:$PATH"
sha_of() { printf "$1%.0s" $(seq 40); }
check "沒有 CI 時合併,回傳 merge commit" [ "$(bash "$BOT" --repo o/r merge 7 --sha "$A40" 2>/dev/null)" = "$B40" ]
check "merge SHA 不符拒絕" bash -c "bash '$BOT' --repo o/r merge 7 --sha $C40 2>&1 | grep -q '重新 review'"
check "merge 缺 --sha 拒絕" bash -c "! bash '$BOT' --repo o/r merge 7 2>/dev/null"
check "merge 短 SHA 拒絕" bash -c "! bash '$BOT' --repo o/r merge 7 --sha abc1234 2>/dev/null"
check "merge 缺值不 crash" bash -c "bash '$BOT' --repo o/r merge 7 --sha 2>&1 | grep -q '後面要接值'"
check "merge 不明 method 拒絕" bash -c "! bash '$BOT' --repo o/r merge 7 --sha $A40 --method octopus 2>/dev/null"
check "merge 有衝突拒絕" bash -c "bash '$BOT' --repo o/r merge 8 --sha $A40 2>&1 | grep -q '有衝突'"
check "merge GitHub 說 unstable 拒絕" bash -c "bash '$BOT' --repo o/r merge 9 --sha $A40 2>&1 | grep -q '失敗或未完成的檢查'"
: > "$TMP/sleep.log"
check "merge closed 立即拒絕(不輪詢)" bash -c "PATH='$TMP/slbin:$PATH' bash '$BOT' --repo o/r merge 10 --sha $A40 2>&1 | grep -q '不是 open' && [ ! -s '$TMP/sleep.log' ]"
check "外部 CI App 的 check suite(還沒 run)算 CI" bash -c "bash '$BOT' --repo o/r merge 22 --sha $(sha_of e) 2>&1 | grep -q '外部 App 的 check suite@eeeeeeeeeeee(1)'"
check "只有 GitHub Actions 的空 check suite 不算 CI" [ "$(bash "$BOT" --repo o/r merge 11 --sha "$(sha_of 1)" 2>/dev/null)" = "$B40" ]
check "base 分支有 workflow 就不自動合併" bash -c "bash '$BOT' --repo o/r merge 20 --sha $(sha_of c) 2>&1 | grep -q '.github/workflows@abababababab'"
check "workflow 查詢回應不是 JSON 時拒絕(fail closed)" bash -c "bash '$BOT' --repo o/r merge 21 --sha $(sha_of d) 2>&1 | grep -q '不是預期的 JSON'"
check "base 分支 commit 有外部 CI status 就不自動合併" bash -c "bash '$BOT' --repo o/r merge 23 --sha $(sha_of 0) 2>&1 | grep -q 'commit status@acacacacacac(1)'"
check "Actions 關閉(runs 404)不算 CI" [ "$(bash "$BOT" --repo o/r merge 19 --sha "$(sha_of 9)" 2>/dev/null)" = "$B40" ]
check "有 check run 就不自動合併" bash -c "bash '$BOT' --repo o/r merge 12 --sha $(sha_of 2) 2>&1 | grep -q 'check run@222222222222(1)'"
check "有 commit status 就不自動合併" bash -c "bash '$BOT' --repo o/r merge 13 --sha $(sha_of 3) 2>&1 | grep -q 'commit status@333333333333(1)'"
check "有 workflow run 就不自動合併" bash -c "bash '$BOT' --repo o/r merge 14 --sha $(sha_of 4) 2>&1 | grep -q 'workflow run@444444444444(1)'"
check "有 .github/workflows 就不自動合併" bash -c "bash '$BOT' --repo o/r merge 15 --sha $(sha_of 5) 2>&1 | grep -q '.github/workflows@555555555555(1 個檔案)'"
check "workflows 查詢失敗時拒絕(fail closed)" bash -c "bash '$BOT' --repo o/r merge 16 --sha $(sha_of 6) 2>&1 | grep -q '查不到 repo 是否有 workflow'"
check "等待期間才登記的 CI 也擋" bash -c "bash '$BOT' --repo o/r merge 17 --sha $(sha_of 7) 2>&1 | grep -q '有 CI(.*commit status@777777777777(1)'"
check "合併前最後一次才出現的 CI 也擋" bash -c "bash '$BOT' --repo o/r merge 18 --sha $(sha_of 8) 2>&1 | grep -q '合併前偵測到 CI'"
: > "$TMP/sleep.log"
(PATH="$TMP/slbin:$PATH" bash "$BOT" --repo o/r merge 7 --sha "$A40" >/dev/null 2>&1)
check "沒有 CI 時也先等 15 秒(3 次 sleep)確認" [ "$(wc -l < "$TMP/sleep.log")" -eq 3 ]

# --- 合併後刪除功能分支 ---
DLOG="$TMP/mock/deletes.log"
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 7 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "預設刪遠端分支:stdout 仍只有 merge SHA" [ "$RC" -eq 0 -a "$OUT" = "$B40" ]
check "預設刪遠端分支:呼叫 DELETE refs" grep -qx 'feat/pr7' "$DLOG"
check "預設刪遠端分支:stderr 印結果" grep -qx 'deleted remote branch: feat/pr7' "$TMP/m.err"
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 7 --sha "$A40" --keep-branch 2>"$TMP/m.err"); RC=$?
check "--keep-branch 不刪遠端" [ "$RC" -eq 0 -a "$OUT" = "$B40" -a ! -s "$DLOG" ]
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 31 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "fork PR 不刪遠端" [ "$RC" -eq 0 -a "$OUT" = "$B40" -a ! -s "$DLOG" ]
check "fork PR 印說明" grep -q '來自 fork' "$TMP/m.err"
OUT=$(bash "$BOT" --repo o/r merge 32 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "DELETE 失敗只警告、結束碼 0" [ "$RC" -eq 0 -a "$OUT" = "$B40" ]
check "DELETE 失敗印警告" grep -q '刪除遠端分支 feat/fail 失敗' "$TMP/m.err"
check "DELETE 失敗警告含狀態碼與 message" grep -q 'HTTP 500 Server Error' "$TMP/m.err"
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 33 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "遠端分支已不存在(查分支 404)不呼叫 DELETE" bash -c "[ $RC -eq 0 ] && [ ! -s '$DLOG' ] && grep -q 'already gone: feat/gone' '$TMP/m.err' && ! grep -q 'deleted remote' '$TMP/m.err'"
for n_ref in 34:develop 35:release/x; do
  : > "$DLOG"
  OUT=$(bash "$BOT" --repo o/r merge "${n_ref%%:*}" --sha "$A40" 2>"$TMP/m.err"); RC=$?
  check "長期分支 ${n_ref#*:} 不刪" bash -c "[ $RC -eq 0 ] && [ '$OUT' = '$B40' ] && [ ! -s '$DLOG' ] && grep -q '長期分支' '$TMP/m.err'"
done
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 36 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "受保護分支不刪" bash -c "[ $RC -eq 0 ] && [ ! -s '$DLOG' ] && grep -q '受保護,不刪' '$TMP/m.err'"
OUT=$(bash "$BOT" --repo o/r merge 37 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "DELETE 422 且分支仍在 → 警告、不印 deleted、結束碼 0" bash -c "[ $RC -eq 0 ] && grep -q '警告.*HTTP 422 Cannot delete' '$TMP/m.err' && ! grep -qE 'deleted remote|already gone' '$TMP/m.err'"
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 38 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "查分支失敗不刪" bash -c "[ $RC -eq 0 ] && [ ! -s '$DLOG' ] && grep -q '查不到遠端分支 feat/qerr 的狀態(HTTP 500' '$TMP/m.err'"
OUT=$(bash "$BOT" --repo o/r merge 39 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "DELETE 422 但再查 404 → 已不存在" bash -c "[ $RC -eq 0 ] && grep -q 'already gone: feat/race' '$TMP/m.err' && ! grep -q 警告 '$TMP/m.err'"
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 40 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "還有以它為 base 的 open PR 時不刪遠端" bash -c "[ $RC -eq 0 ] && [ ! -s '$DLOG' ] && grep -q 'open PR(#41)' '$TMP/m.err'"
: > "$DLOG"
OUT=$(bash "$BOT" --repo o/r merge 41 --sha "$A40" 2>"$TMP/m.err"); RC=$?
check "查相依 PR 失敗時不刪遠端" bash -c "[ $RC -eq 0 ] && [ ! -s '$DLOG' ] && grep -q '查不到以 feat/depq 為 base 的 PR(HTTP 500)' '$TMP/m.err'"

# 本機分支:暫存 repo,PR 30 的 head SHA / ref 動態指定
LR="$TMP/lrepo"; GE=(env GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t)
git init -q -b develop "$LR" 2>/dev/null || { git init -q "$LR" && git -C "$LR" symbolic-ref HEAD refs/heads/develop; }
"${GE[@]}" git -C "$LR" commit -q --allow-empty -m base
git -C "$LR" remote add origin https://github.com/o/r.git   # 本機分支只在 origin 等於 --repo 時才刪
newbr() {   # newbr <分支>:從 develop 開分支並加一個 commit,印出 tip
  git -C "$LR" branch -f "$1" develop
  local tree; tree=$(git -C "$LR" rev-parse "develop^{tree}")
  local c; c=$("${GE[@]}" git -C "$LR" commit-tree "$tree" -p develop -m "$1")
  git -C "$LR" update-ref "refs/heads/$1" "$c"; printf '%s' "$c"
}
pr30() { printf '{"sha":"%s","ref":"%s"}' "$1" "$2" > "$TMP/mock/pr30.json"; }
lmerge() { (cd "$LR" && bash "$BOT" --repo o/r merge 30 --sha "$1" "${@:2}" 2>"$TMP/m.err"); }

S=$(newbr feat/l1); pr30 "$S" feat/l1; : > "$DLOG"
OUT=$(lmerge "$S"); RC=$?
check "本機:未 checkout 的分支預設刪除" bash -c "[ $RC -eq 0 ] && [ '$OUT' = '$B40' ] && ! git -C '$LR' rev-parse -q --verify refs/heads/feat/l1 >/dev/null"
check "本機:同時刪遠端" grep -qx 'feat/l1' "$DLOG"
check "本機:stderr 印 deleted local branch" grep -qx 'deleted local branch: feat/l1' "$TMP/m.err"

S=$(newbr feat/lo); pr30 "$S" feat/lo
git -C "$LR" remote set-url origin https://github.com/someone/fork.git
OUT=$(lmerge "$S"); RC=$?
git -C "$LR" remote set-url origin https://github.com/o/r.git
check "本機:目前目錄的 origin 不是 --repo 時不刪本機分支" bash -c "[ $RC -eq 0 ] && git -C '$LR' rev-parse -q --verify refs/heads/feat/lo >/dev/null && grep -q 'origin(someone/fork)不是 o/r' '$TMP/m.err'"

S=$(newbr feat/l2); pr30 "$S" feat/l2; : > "$DLOG"
OUT=$(lmerge "$S" --keep-branch); RC=$?
check "本機:--keep-branch 不刪" bash -c "[ $RC -eq 0 ] && git -C '$LR' rev-parse -q --verify refs/heads/feat/l2 >/dev/null && [ ! -s '$DLOG' ]"

S=$(newbr feat/l3); pr30 "$S" feat/l3
git -C "$LR" update-ref refs/heads/feat/l3 "$("${GE[@]}" git -C "$LR" commit-tree "$(git -C "$LR" rev-parse "develop^{tree}")" -p "$S" -m extra)"
OUT=$(lmerge "$S"); RC=$?
check "本機:tip 不等於 sha 不刪" bash -c "[ $RC -eq 0 ] && git -C '$LR' rev-parse -q --verify refs/heads/feat/l3 >/dev/null && grep -q '不是 review 過的' '$TMP/m.err'"

S=$(newbr feat/l4); pr30 "$S" feat/l4; git -C "$LR" switch -q feat/l4
OUT=$(lmerge "$S"); RC=$?
check "本機:目前分支且乾淨 → 切回預設分支後刪除" bash -c "[ $RC -eq 0 ] && [ \"\$(git -C '$LR' symbolic-ref --short HEAD)\" = develop ] && ! git -C '$LR' rev-parse -q --verify refs/heads/feat/l4 >/dev/null"
check "本機:切回後提醒 git pull" grep -q '請 git pull' "$TMP/m.err"

S=$(newbr feat/l5); pr30 "$S" feat/l5; git -C "$LR" switch -q feat/l5; echo dirty > "$LR/dirty.txt"
OUT=$(lmerge "$S"); RC=$?
check "本機:有未 commit 修改不刪" bash -c "[ $RC -eq 0 ] && [ \"\$(git -C '$LR' symbolic-ref --short HEAD)\" = feat/l5 ] && git -C '$LR' rev-parse -q --verify refs/heads/feat/l5 >/dev/null && grep -q '未 commit' '$TMP/m.err'"
rm -f "$LR/dirty.txt"; git -C "$LR" switch -q develop

S=$(newbr feat/l6); pr30 "$S" feat/l6; git -C "$LR" worktree add -q "$TMP/lwt" feat/l6
OUT=$(lmerge "$S"); RC=$?
check "本機:被其他 worktree checkout 不刪" bash -c "[ $RC -eq 0 ] && git -C '$LR' rev-parse -q --verify refs/heads/feat/l6 >/dev/null && grep -q '其他 worktree' '$TMP/m.err'"
git -C "$LR" worktree remove --force "$TMP/lwt"

git -C "$LR" switch -q -c release-1 2>/dev/null; git -C "$LR" switch -q develop
pr30 "$(git -C "$LR" rev-parse release-1)" release-1; : > "$DLOG"
OUT=$(lmerge "$(git -C "$LR" rev-parse release-1)"); RC=$?
check "本機:長期分支 release-1 不刪(tip 等於 sha 也不刪)" bash -c "[ $RC -eq 0 ] && git -C '$LR' rev-parse -q --verify refs/heads/release-1 >/dev/null && [ ! -s '$DLOG' ]"
pr30 "$(git -C "$LR" rev-parse develop)" develop
OUT=$(lmerge "$(git -C "$LR" rev-parse develop)"); RC=$?
check "本機:develop 不刪" bash -c "[ $RC -eq 0 ] && git -C '$LR' rev-parse -q --verify refs/heads/develop >/dev/null"

pr30 "$A40" 'feat/a+b#1'; : > "$DLOG"
OUT=$(lmerge "$A40"); RC=$?
check "遠端分支名特殊字元 URL encode(斜線保留)" bash -c "[ $RC -eq 0 ] && grep -qx 'feat/a%2Bb%231' '$DLOG'"
export PATH=$REAL_PATH

# --- push 用的 git 參數 ---
git init -q "$TMP/prepo"
CRED=$(cd "$TMP/prepo" && printf 'protocol=https\nhost=github.com\n\n' | bash "$BOT" _pushgit tok123 botuser credential fill)
check "credential 給 bot token" grep -qx 'password=tok123' <<<"$CRED"
check "credential 給 bot 使用者" grep -qx 'username=botuser' <<<"$CRED"
check "token 不在 git 子程序環境" bash -c "cd '$TMP/prepo' && ! bash '$BOT' _pushgit tok123 u -c alias.envdump='!env' envdump | grep -q tok123"
printf '[url "git@github.com:"]\n\tinsteadOf = https://github.com/\n' > "$TMP/gitconfig-ssh"
check "忽略全域 insteadOf" [ "$(cd "$TMP/prepo" && GIT_CONFIG_GLOBAL="$TMP/gitconfig-ssh" bash "$BOT" _pushgit t u ls-remote --get-url https://github.com/o/r.git)" = https://github.com/o/r.git ]
mkdir -p "$TMP/tt"
(cd "$TMP/prepo" && TMPDIR="$TMP/tt" bash "$BOT" _pushgit t u status >/dev/null 2>&1)
check "token 暫存檔結束後刪除" [ -z "$(ls -A "$TMP/tt")" ]
(cd "$TMP/prepo" && TMPDIR="$TMP/tt" bash "$BOT" _pushgit t u nosuchcmd >/dev/null 2>&1)
check "失敗時也刪除 token 暫存檔" [ -z "$(ls -A "$TMP/tt")" ]
printf 'machine github.com login me password ghp_personal\n' > "$TMP/.netrc"
check "推送時 HOME 不是使用者的(不讀 ~/.netrc)" bash -c "cd '$TMP/prepo' && h=\$(HOME='$TMP' bash '$BOT' _pushgit t u -c alias.h='!printf %s \"\$HOME\"' h) && [ \"\$h\" != '$TMP' ] && [ ! -e \"\$h/.netrc\" ]"
mkdir -p "$TMP/sigterm"
( bash "$BOT" _scratch hang > "$TMP/sigterm/out" & p=$!; /bin/sleep 0.5; kill -TERM $p; wait $p 2>/dev/null ) || true
sed -n 1p "$TMP/sigterm/out" > "$TMP/sigterm/dir"; CHILD=$(sed -n 2p "$TMP/sigterm/out")
check "中斷後不留下子程序" bash -c "[ -n '$CHILD' ] && ! kill -0 '$CHILD' 2>/dev/null"
check "被 SIGTERM 中斷也刪除暫存目錄" bash -c "d=\$(cat '$TMP/sigterm/dir'); [ -n \"\$d\" ] && [ ! -e \"\$d\" ]"
printf 'not a key\n' > "$TMP/badkey.pem"
check "私鑰壞掉時明確報錯" bash -c "GITHUB_BOT_APP_ID=1 GITHUB_BOT_KEY_FILE='$TMP/badkey.pem' bash '$BOT' _jwt 2>&1 | grep -q '私鑰簽章失敗'"
git init -q "$TMP/lfsrepo" && (cd "$TMP/lfsrepo" && printf '*.png filter=lfs diff=lfs merge=lfs -text\n' > .gitattributes && git add .gitattributes && GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t git commit -q -m lfs) >/dev/null 2>&1
check "Git LFS repo 拒絕推送" bash -c "cd '$TMP/lfsrepo' && bash '$BOT' --repo o/r push feat/x 2>&1 | grep -q 'Git LFS'"
mkdir -p "$TMP/lfsrepo/src"
git init -q "$TMP/lfsuser" && (cd "$TMP/lfsuser" && GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t git commit -q --allow-empty -m x) >/dev/null 2>&1
mkdir -p "$TMP/xdg/git"; echo '*.psd filter=lfs' > "$TMP/xdg/git/attributes"
check "使用者層級 attributes 的 LFS 也偵測" bash -c "cd '$TMP/lfsuser' && XDG_CONFIG_HOME='$TMP/xdg' bash '$BOT' --repo o/r push feat/x 2>&1 | grep -q 'Git LFS'"
git init -q "$TMP/lfshist" && (cd "$TMP/lfshist" && export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t
  echo '*.png filter=lfs' > .gitattributes && git add . && git commit -q -m a && : > .gitattributes && git add . && git commit -q -m b) >/dev/null 2>&1
check "中途拿掉 LFS 設定的 commit 也偵測" bash -c "cd '$TMP/lfshist' && bash '$BOT' --repo o/r push feat/x 2>&1 | grep -q 'Git LFS'"
check "從子目錄推送也偵測到 LFS" bash -c "cd '$TMP/lfsrepo/src' && bash '$BOT' --repo o/r push feat/x 2>&1 | grep -q 'Git LFS'"
git init -q "$TMP/lfsinfo" && (cd "$TMP/lfsinfo" && GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t git commit -q --allow-empty -m x && mkdir -p .git/info && echo '*.bin filter=lfs' > .git/info/attributes) >/dev/null 2>&1
check ".git/info/attributes 的 LFS 也偵測" bash -c "cd '$TMP/lfsinfo' && bash '$BOT' --repo o/r push feat/x 2>&1 | grep -q 'Git LFS'"
git -C "$TMP/lfsinfo" remote add origin https://github.com/o/a.git
check "origin 是 SSH 別名時仍比對 --repo" bash -c "cd '$TMP/lfsinfo' && rm -f .git/info/attributes && git remote set-url origin gh-work:o/a.git && bash '$BOT' --repo o/b push feat/x 2>&1 | grep -q '跟這個目錄的 origin(o/a)'; r=\$?; git remote set-url origin https://github.com/o/a.git; exit \$r"
check "--repo 跟 origin 不同時拒絕推送" bash -c "cd '$TMP/lfsinfo' && rm -f .git/info/attributes && bash '$BOT' --repo o/b push feat/x 2>&1 | grep -q '跟這個目錄的 origin'"
git -C "$TMP/prepo" config 'remote.https://github.com/o/r.git.pushurl' git@github.com:o/r.git
check "remote.<網址>.pushurl 拒絕" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status 2>&1 | grep -q '請先移除'"
git -C "$TMP/prepo" config --remove-section 'remote.https://github.com/o/r.git'
printf '[include]\n\tpath = %s\n' "$TMP/gc-inc" > "$TMP/gc-main"; printf '[safe]\n\tdirectory = /some/trusted/dir\n' > "$TMP/gc-inc"
check "include 進來的 safe.directory 也帶入" bash -c "cd '$TMP/prepo' && GIT_CONFIG_GLOBAL='$TMP/gc-main' bash '$BOT' _pushgit t u config --get-all safe.directory | grep -qx /some/trusted/dir"
printf '[safe]\n\tdirectory = ~/trusted\n' > "$TMP/gc-tilde"
check "safe.directory 的 ~/ 先展開(HOME 換掉後才不會失效)" bash -c "cd '$TMP/prepo' && HOME='$TMP/fh' GIT_CONFIG_GLOBAL='$TMP/gc-tilde' bash '$BOT' _pushgit t u config --get-all safe.directory | grep -qxF '$TMP/fh/trusted'"
printf '[safe]\n\tdirectory = /a\n\tdirectory =\n\tdirectory = /b\n' > "$TMP/gc-reset"
check "safe.directory 空值清除前面的項目" [ "$(cd "$TMP/prepo" && GIT_CONFIG_GLOBAL="$TMP/gc-reset" bash "$BOT" _pushgit t u config --get-all safe.directory | tr '\n' ' ')" = "/b " ]
printf '[safe]\n\tdirectory =\n\tdirectory = /a\n\tdirectory = ~nosuchuser-xhe/x\n\tdirectory = /b\n' > "$TMP/gc-baduser"
check "safe.directory 展不開的 ~user 略過,其他項目仍保留" [ "$(cd "$TMP/prepo" && GIT_CONFIG_GLOBAL="$TMP/gc-baduser" bash "$BOT" _pushgit t u config --get-all safe.directory 2>/dev/null | tr '\n' ' ')" = "/a /b " ]
check "safe.directory 展不開時印警告" bash -c "cd '$TMP/prepo' && GIT_CONFIG_GLOBAL='$TMP/gc-baduser' bash '$BOT' _pushgit t u status 2>&1 >/dev/null | grep -qF '~nosuchuser-xhe/x'"
printf '[safe]\n\tdirectory =\n\tdirectory = :(optional)~/opt-exists\n\tdirectory = :(optional)/no/such/xhe-dir\n\tdirectory = *\n' > "$TMP/gc-opt"; mkdir -p "$TMP/fh/opt-exists"
if [ -z "$(git -c 'x.y=:(optional)/no/such/xhe-dir' config --type=path x.y 2>/dev/null)" ]; then
check "safe.directory 的 :(optional) 展開;不存在的靜默略過;* 保留" [ "$(cd "$TMP/prepo" && HOME="$TMP/fh" GIT_CONFIG_GLOBAL="$TMP/gc-opt" bash "$BOT" _pushgit t u config --get-all safe.directory 2>&1 | tr '\n' ' ')" = "$TMP/fh/opt-exists * " ]
else echo "SKIP :(optional) 測試(這版 git 不支援)"; fi
check "呼叫端設了 GIT_CONFIG 時 safe.directory 仍帶入" bash -c "cd '$TMP/prepo' && GIT_CONFIG='$TMP/gc-reset' GIT_CONFIG_GLOBAL='$TMP/gc-reset' bash '$BOT' _pushgit t u config --get-all safe.directory 2>&1 | grep -qx /b"
check "暫存路徑含特殊字元時拒絕" bash -c "mkdir -p \"$TMP/o'q\" && TMPDIR=\"$TMP/o'q\" bash '$BOT' _scratch 2>&1 | grep -q '特殊字元'"
check "停用 hooks" [ "$(cd "$TMP/prepo" && bash "$BOT" _pushgit t u config core.hooksPath)" = /dev/null ]
check "credential 不受 extraheader 影響" [ "$(cd "$TMP/prepo" && bash "$BOT" _pushgit t u config --get-all http.extraHeader | tail -1)" = "" ]
printf '[url "git@github.com:"]\n\tpushInsteadOf = https://github.com/\n' > "$TMP/prepo/.git/extra.cfg"
git -C "$TMP/prepo" config include.path extra.cfg
check "include 的 url.* 拒絕" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status 2>&1 | grep -q '請先移除'"
git -C "$TMP/prepo" config --unset include.path
git -C "$TMP/prepo" config http.https://github.com/.extraheader 'AUTHORIZATION: basic xxx'
check "extraheader 拒絕" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status 2>&1 | grep -q extraheader"
git -C "$TMP/prepo" config --unset http.https://github.com/.extraheader
check "GIT_CONFIG_COUNT 注入無效" bash -c "cd '$TMP/prepo' && [ \"\$(GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=url.git@github.com:.insteadOf GIT_CONFIG_VALUE_0=https://github.com/ bash '$BOT' _pushgit t u ls-remote --get-url https://github.com/o/r.git)\" = https://github.com/o/r.git ]"
git -C "$TMP/prepo" config url."git@github.com:".insteadOf https://github.com/
check "repo 有 url.* 設定拒絕" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u ls-remote --get-url x 2>&1 | grep -q insteadof"
check "GIT_CONFIG 繞不過檢查" bash -c "cd '$TMP/prepo' && : > '$TMP/empty.cfg' && GIT_CONFIG='$TMP/empty.cfg' bash '$BOT' _pushgit t u status 2>&1 | grep -q insteadof"
git -C "$TMP/prepo" config --unset url."git@github.com:".insteadOf
for kv in http.proxy=http://evil:8080 http.sslVerify=false http.https://github.com/.proxy=http://evil credential.https://github.com.helper=evil; do
  git -C "$TMP/prepo" config "${kv%%=*}" "${kv#*=}"
  check "拒絕 ${kv%%=*}" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status 2>&1 | grep -q '請先移除'"
  git -C "$TMP/prepo" config --unset "${kv%%=*}"
done
git -C "$TMP/prepo" config extensions.worktreeConfig true
git -C "$TMP/prepo" config --worktree http.https://github.com/.proxy http://evil:1
check "worktree 設定的 http.* 拒絕" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status 2>&1 | grep -q '請先移除'"
git -C "$TMP/prepo" config --worktree --unset http.https://github.com/.proxy
check "SSL_CERT_FILE / CURL_CA_BUNDLE 被移除" [ -z "$(cd "$TMP/prepo" && SSL_CERT_FILE=/x CURL_CA_BUNDLE=/x bash "$BOT" _pushgit t u -c alias.e='!printenv SSL_CERT_FILE CURL_CA_BUNDLE' e)" ]
CRED2=$(cd "$TMP/prepo" && printf 'protocol=https\nhost=evil.example\n\n' | bash "$BOT" _pushgit tok123 u credential fill 2>/dev/null || true)
check "credential 不給 github.com 以外的主機" bash -c "! grep -q tok123 <<<'$CRED2'"
git -C "$TMP/prepo" config push.recurseSubmodules on-demand
check "push.recurseSubmodules 被覆蓋成 no" [ "$(cd "$TMP/prepo" && bash "$BOT" _pushgit t u config push.recurseSubmodules)" = no ]
git -C "$TMP/prepo" config --unset push.recurseSubmodules
git -C "$TMP/prepo" config submodule.lib.url https://github.com/o/lib.git; git -C "$TMP/prepo" config submodule.lib.active true
git -C "$TMP/prepo" config http.postBuffer 524288000
check "http.postBuffer 不擋推送" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status >/dev/null 2>&1"
git -C "$TMP/prepo" config --unset http.postBuffer
check "已初始化的 submodule 不擋推送" bash -c "cd '$TMP/prepo' && bash '$BOT' _pushgit t u status >/dev/null 2>&1"
git -C "$TMP/prepo" config --remove-section submodule.lib
git -C "$TMP/prepo" config include.path "$TMP/unreadable.cfg"; printf '[url "x"]\n\tinsteadOf = y\n' > "$TMP/unreadable.cfg"; chmod 000 "$TMP/unreadable.cfg"
check "設定檢查失敗時拒絕(fail closed)" bash -c "cd '$TMP/prepo' && ! bash '$BOT' _pushgit t u status >/dev/null 2>&1"
chmod 600 "$TMP/unreadable.cfg"; git -C "$TMP/prepo" config --unset include.path
check "GIT_SSL_NO_VERIFY 被移除" [ -z "$(cd "$TMP/prepo" && GIT_SSL_NO_VERIFY=1 bash "$BOT" _pushgit t u -c alias.e='!printenv GIT_SSL_NO_VERIFY' e)" ]
check "強制 sslVerify" [ "$(cd "$TMP/prepo" && bash "$BOT" _pushgit t u config http.sslVerify)" = true ]

# --- 模式選擇:環境變數蓋過設定檔 ---
check "env TOKEN_FILE 蓋過設定檔 GH_USER" [ "$(env GITHUB_BOT_CONFIG="$TMP/config-gh0" GITHUB_BOT_TOKEN_FILE="$TMP/pat0" bash "$BOT" --repo o/r token)" = ghp_testpat ]

check "default_branch 缺失時拒推" bash -c "GITHUB_BOT_TOKEN_FILE='$TMP/pat0' bash '$BOT' --repo o/nodef push develop 2>&1 | grep -q '缺 .default_branch'"

# --- commit 以 bot 身分 ---
git init -q "$TMP/repo" && (
  cd "$TMP/repo" && echo hi > a && git add a &&
  bash "$BOT" --repo o/r commit -q -m test
) >/dev/null 2>&1
check "commit 作者是 bot" [ "$(git -C "$TMP/repo" log -1 --format='%an <%ae>|%cn')" = 'xhe-bot[bot] <12345+xhe-bot[bot]@users.noreply.github.com>|xhe-bot[bot]' ]

# --- PAT 模式(機器人帳號)---
printf 'ghp_testpat\n' > "$TMP/pat"; chmod 600 "$TMP/pat"
printf 'TOKEN_FILE=%s\n' "$TMP/pat" > "$TMP/config-pat"
PAT_ENV="GITHUB_BOT_CONFIG=$TMP/config-pat"
check "pat token" [ "$(env "$PAT_ENV" bash "$BOT" --repo o/r token)" = ghp_testpat ]
ID=$(env "$PAT_ENV" bash "$BOT" identity)
check "pat identity name"  grep -qx 'name=xhe-bot' <<<"$ID"
check "pat identity email" grep -qx 'email=777+xhe-bot@users.noreply.github.com' <<<"$ID"
check "pat pr 回傳網址" [ "$(env "$PAT_ENV" bash "$BOT" --repo o/r pr --head feat/x --title T)" = https://github.com/o/r/pull/7 ]
check "pat push 預設分支拒絕" bash -c "env '$PAT_ENV' bash '$BOT' --repo o/r push develop 2>&1 | grep -q '不推預設分支'"
check "env TOKEN_FILE 展開 ~" bash -c "HOME='$TMP' GITHUB_BOT_TOKEN_FILE='~/pat0' bash '$BOT' --repo o/r token | grep -qx ghp_testpat"
printf '# 2027 到期\nghp_testpat\n# note\n' > "$TMP/pat-multi"
printf 'GH_TOKEN=ghp_testpat\n' > "$TMP/pat-kv"
check "token 檔 KEY=值 寫法" bash -c "GITHUB_BOT_TOKEN_FILE='$TMP/pat-kv' bash '$BOT' --repo o/r token | grep -qx ghp_testpat"
for line in 'export GH_TOKEN=ghp_testpat' 'GH_TOKEN = "ghp_testpat"' 'ghp_testpat  # note'; do
  printf '%s\n' "$line" > "$TMP/pat-fmt"
  check "token 檔格式:$line" bash -c "GITHUB_BOT_TOKEN_FILE='$TMP/pat-fmt' bash '$BOT' --repo o/r token | grep -qx ghp_testpat"
done
check "token 檔多行只取第一個 token" bash -c "GITHUB_BOT_TOKEN_FILE='$TMP/pat-multi' bash '$BOT' --repo o/r token | grep -qx ghp_testpat"
check "pat 讀不到檔案失敗" bash -c "! GITHUB_BOT_TOKEN_FILE=/nonexistent bash '$BOT' --repo o/r token 2>/dev/null"
git init -q "$TMP/repo2" && (
  cd "$TMP/repo2" && echo hi > a && git add a &&
  env "$PAT_ENV" bash "$BOT" commit -q -m test
) >/dev/null 2>&1
(cd "$TMP/repo2" && GIT_AUTHOR_NAME=Alice GIT_AUTHOR_EMAIL=a@x GIT_COMMITTER_NAME=Alice GIT_COMMITTER_EMAIL=a@x \
   env "$PAT_ENV" bash "$BOT" commit -q --allow-empty -m env) >/dev/null 2>&1
check "GIT_AUTHOR_* 環境變數蓋不過 bot" [ "$(git -C "$TMP/repo2" log -1 --format='%an|%cn')" = 'xhe-bot|xhe-bot' ]
git -C "$TMP/repo2" reset -q --hard HEAD~1 2>/dev/null
check "pat commit 作者是機器人帳號" [ "$(git -C "$TMP/repo2" log -1 --format='%an <%ae>')" = 'xhe-bot <777+xhe-bot@users.noreply.github.com>' ]

# --- gh 模式(token 從 gh auth token --user 取)---
mkdir -p "$TMP/bin"
cat > "$TMP/bin/gh" <<'GH'
#!/usr/bin/env bash
[[ "$*" == "auth token --help" ]] && { echo "  -u, --user string"; exit 0; }
[[ "$*" == "auth token --hostname github.com --user xhe-bot" ]] && { echo ghp_testpat; exit 0; }
echo "no account" >&2; exit 1
GH
chmod +x "$TMP/bin/gh"
printf 'GH_USER=xhe-bot\n' > "$TMP/config-gh"
GH_RUN="env PATH=$TMP/bin:$PATH GITHUB_BOT_CONFIG=$TMP/config-gh"
check "gh token" [ "$($GH_RUN bash "$BOT" --repo o/r token)" = ghp_testpat ]
check "gh identity" grep -qx 'name=xhe-bot' <<<"$($GH_RUN bash "$BOT" identity)"
mkdir -p "$TMP/oldgh"; printf '#!/bin/sh\necho "usage: gh auth token [--hostname]"\n' > "$TMP/oldgh/gh"; chmod +x "$TMP/oldgh/gh"
mkdir -p "$TMP/biggh"; printf '#!/bin/bash\nif [ "$*" = "auth token --help" ]; then echo "  -u, --user string"; for i in $(seq 5000); do echo "padding line $i"; done; exit 0; fi\n[ "$*" = "auth token --hostname github.com --user xhe-bot" ] && { echo ghp_testpat; exit 0; }\nexit 1\n' > "$TMP/biggh/gh"; chmod +x "$TMP/biggh/gh"
ok_all=1; for _ in 1 2 3 4 5; do [ "$(PATH="$TMP/biggh:$PATH" GITHUB_BOT_GH_USER=xhe-bot GITHUB_BOT_CONFIG=/nonexistent bash "$BOT" --repo o/r token 2>/dev/null)" = ghp_testpat ] || ok_all=0; done
check "gh --help 很長也不會 SIGPIPE 誤判" [ $ok_all -eq 1 ]
check "舊版 gh 明確提示升級" bash -c "PATH='$TMP/oldgh:$PATH' GITHUB_BOT_GH_USER=xhe-bot GITHUB_BOT_CONFIG=/nonexistent bash '$BOT' --repo o/r token 2>&1 | grep -q '版本太舊'"
check "gh 帳號未登入失敗" bash -c "! env PATH='$TMP/bin:$PATH' GITHUB_BOT_GH_USER=nobody GITHUB_BOT_CONFIG=/nonexistent bash '$BOT' --repo o/r token 2>/dev/null"
check "gh 優先於 TOKEN_FILE" [ "$(env PATH="$TMP/bin:$PATH" GITHUB_BOT_CONFIG="$TMP/config-pat" GITHUB_BOT_GH_USER=xhe-bot bash "$BOT" --repo o/r token)" = ghp_testpat ]

echo "---- $pass passed, $fail failed"
[[ $fail -eq 0 ]]
