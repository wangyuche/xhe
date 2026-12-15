#!/usr/bin/env bash
# 把 xhe 的 agent、skill 與全域規則連結到 ~/.claude(只補缺少的,不覆寫任何東西)
#
# 用法:bash scripts/link-all.sh [--check] [--prune]
#   (無參數)  建立缺少的連結:
#               agents/<名稱>.md   → ~/.claude/agents/<名稱>.md
#               skills/<名稱>/     → ~/.claude/skills/<名稱>(只限有 SKILL.md 的目錄)
#               global/CLAUDE.md   → ~/.claude/CLAUDE.md
#               global/hooks/*.mjs → ~/.claude/hooks/<名稱>.mjs(settings.mjs 除外),
#               並在 ~/.claude/settings.json 補上缺少的 hooks(global/hooks/settings.mjs,不改其他設定)
#   --check    只檢查、不修改;有任何缺少、指錯或斷掉的連結時結束碼 1
#   --prune    另外刪除 ~/.claude/agents、~/.claude/skills、~/.claude/hooks 與 ~/.claude/CLAUDE.md 中「指向這個 repo 但目標已不存在」的斷掉連結,
#              刪掉後重新建立正確的連結
#              (指向別處的連結與實體檔案一律不動)
#
# 已存在的實體檔案 / 目錄、指向別處的連結都不會被覆寫,只列為「衝突」,由使用者決定。
# 環境變數 CLAUDE_HOME 可改目標目錄(測試用),預設 ~/.claude。
set -euo pipefail

CHECK=0 PRUNE=0
for a in "$@"; do
  case $a in
    --check) CHECK=1 ;;
    --prune) PRUNE=1 ;;
    -h|--help) sed -n '2,/^set -euo/p' "$0" | sed '$d; s/^# \{0,1\}//'; exit 0 ;;
    *) echo "link-all.sh: 不認得的參數:$a" >&2; exit 2 ;;
  esac
done

REPO=$(cd "$(dirname "$0")/.." && pwd -P)
DEST=${CLAUDE_HOME:-$HOME/.claude}
created=0 ok=0 bad=0 pruned=0

# rp <路徑>:實體路徑(沒有 realpath 指令的舊 macOS 用 cd -P 退回);失敗印空字串
rp() {
  if command -v realpath >/dev/null 2>&1; then realpath "$1" 2>/dev/null || true; return; fi
  local p=$1 t n=0
  while [[ -L $p && $n -lt 40 ]]; do   # 逐層追連結(相對路徑以連結所在目錄為基準)
    t=$(readlink "$p") || return 0
    [[ $t == /* ]] && p=$t || p=$(dirname "$p")/$t
    n=$((n + 1))
  done
  if [[ -d $p ]]; then (cd -P "$p" 2>/dev/null && pwd -P) || true
  else (cd -P "$(dirname "$p")" 2>/dev/null && printf '%s/%s\n' "$(pwd -P)" "$(basename "$p")") || true; fi
}

# into_repo <連結>:斷掉的連結的目標是否在這個 repo 裡(目標不存在,用上層目錄轉實體路徑判斷)
into_repo() {
  local t tp td
  t=$(readlink "$1")
  [[ $t == /* ]] && tp=$t || tp=$(dirname "$1")/$t
  td=$(rp "$(dirname "$tp")")
  [[ -n $td && $td/ == "$REPO"/* ]]
}

# link <來源絕對路徑> <目標路徑>
link() {
  local src=$1 dst=$2 cur
  if [[ -L $dst ]]; then
    # 斷掉、指向這個 repo 的連結已在上面的檢查計過(或已被 --prune 刪除),這裡不重複計
    if [[ ! -e $dst ]] && into_repo "$dst"; then return; fi
    cur=$(readlink "$dst")
    # 比對實體路徑:經 symlink 路徑或相對路徑建立、但指向同一處的連結都算正確
    local a="" b=""
    if [[ -e $dst ]]; then a=$(rp "$dst"); b=$(rp "$src"); fi
    if [[ $cur == "$src" || ( -n $a && $a == "$b" ) ]]; then ok=$((ok + 1)); return; fi
    if [[ $dst == "$DEST/CLAUDE.md" ]]; then
      echo "提醒:$dst 連到 $cur(你自己管理的版本),沒有連到 xhe;要改用 xhe 的版本,先把內容合併進 $src,再移走 $dst 並重跑" >&2
      return
    fi
    echo "衝突:$dst 已連到 $cur(預期 $src),不動" >&2; bad=$((bad + 1)); return
  fi
  if [[ -e $dst ]]; then
    if [[ $dst == "$DEST/CLAUDE.md" ]]; then
      # 使用者自己的全域規則:只提醒,不算失敗
      echo "提醒:$dst 是你自己的實體檔案,沒有連到 xhe。要改用 xhe 的版本,先把內容合併進 $src,再移走 $dst 並重跑" >&2
      return
    fi
    echo "衝突:$dst 是實體檔案或目錄,不動" >&2; bad=$((bad + 1)); return
  fi
  if [[ $CHECK -eq 1 ]]; then
    echo "缺少:$dst → $src"; bad=$((bad + 1)); return
  fi
  mkdir -p "$(dirname "$dst")"
  ln -s "$src" "$dst"
  echo "已連結:$dst → $src"; created=$((created + 1))
}

shopt -s nullglob
# 先處理指向這個 repo 但目標已不存在的連結(例如 agent 改名或刪除後留下的);--prune 刪掉後,下面會重新建立正確的連結
for l in "$DEST"/agents/* "$DEST"/skills/* "$DEST"/hooks/* "$DEST/CLAUDE.md"; do
  [[ -L $l && ! -e $l ]] || continue
  if into_repo "$l"; then
    if [[ $PRUNE -eq 1 && $CHECK -eq 0 ]]; then rm -- "$l"; echo "已刪除斷掉的連結:$l"; pruned=$((pruned + 1))
    else echo "斷掉的連結:$l → $(readlink "$l")(加 --prune 刪除)" >&2; bad=$((bad + 1)); fi
  else
    echo "斷掉的連結(不是指向 xhe,不動):$l → $(readlink "$l")" >&2
  fi
done

for f in "$REPO"/agents/*.md; do
  link "$f" "$DEST/agents/$(basename "$f")"
done
for d in "$REPO"/skills/*/; do
  d=${d%/}
  [[ -f $d/SKILL.md ]] || continue
  link "$d" "$DEST/skills/$(basename "$d")"
done
[[ -f $REPO/global/CLAUDE.md ]] && link "$REPO/global/CLAUDE.md" "$DEST/CLAUDE.md"
for f in "$REPO"/global/hooks/*.mjs; do
  [[ $(basename "$f") == settings.mjs ]] && continue
  link "$f" "$DEST/hooks/$(basename "$f")"
done
# hooks 要寫進 settings.json 才會生效(連結本身不夠)
# zh-reply.mjs 的連結不是指向 xhe(衝突、還沒建立)時不寫 settings.json,免得每次工具呼叫都跑到別的腳本
hook_ok=0
if [[ -L $DEST/hooks/zh-reply.mjs && -e $DEST/hooks/zh-reply.mjs ]] \
  && [[ $(cd "$(dirname "$(readlink "$DEST/hooks/zh-reply.mjs")")" 2>/dev/null && pwd -P)/zh-reply.mjs == $(cd "$REPO/global/hooks" && pwd -P)/zh-reply.mjs ]]; then hook_ok=1; fi
if [[ -f $REPO/global/hooks/settings.mjs && $hook_ok -eq 0 ]]; then
  echo "略過 settings.json:$DEST/hooks/zh-reply.mjs 沒有連到 xhe,不寫 hook" >&2; bad=$((bad + 1))
elif [[ -f $REPO/global/hooks/settings.mjs ]]; then
  if [[ $CHECK -eq 1 ]]; then node "$REPO/global/hooks/settings.mjs" "$DEST" --check || bad=$((bad + 1))
  else node "$REPO/global/hooks/settings.mjs" "$DEST" || bad=$((bad + 1)); fi
fi


echo "連結:已存在 ${ok}、新建 ${created}、刪除 ${pruned}、待處理 ${bad}"
[[ $bad -eq 0 ]]
