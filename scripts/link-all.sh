#!/usr/bin/env bash
# 把 xhe 的 agent、skill 與全域規則連結到 ~/.claude(只補缺少的,不覆寫任何東西)
#
# 用法:bash scripts/link-all.sh [--check] [--prune]
#   (無參數)  建立缺少的連結:
#               agents/<名稱>.md   → ~/.claude/agents/<名稱>.md
#               skills/<名稱>/     → ~/.claude/skills/<名稱>(只限有 SKILL.md 的目錄)
#               global/CLAUDE.md   → ~/.claude/CLAUDE.md
#   --check    只檢查、不修改;有任何缺少、指錯或斷掉的連結時結束碼 1
#   --prune    另外刪除 ~/.claude/agents、~/.claude/skills 裡「指向這個 repo 但目標已不存在」的斷掉連結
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

# link <來源絕對路徑> <目標路徑>
link() {
  local src=$1 dst=$2 cur
  if [[ -L $dst ]]; then
    cur=$(readlink "$dst")
    if [[ $cur == "$src" ]]; then ok=$((ok + 1)); return; fi
    echo "衝突:$dst 已連到 $cur(預期 $src),不動" >&2; bad=$((bad + 1)); return
  fi
  if [[ -e $dst ]]; then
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
for f in "$REPO"/agents/*.md; do
  link "$f" "$DEST/agents/$(basename "$f")"
done
for d in "$REPO"/skills/*/; do
  d=${d%/}
  [[ -f $d/SKILL.md ]] || continue
  link "$d" "$DEST/skills/$(basename "$d")"
done
[[ -f $REPO/global/CLAUDE.md ]] && link "$REPO/global/CLAUDE.md" "$DEST/CLAUDE.md"

# 指向這個 repo 但目標已不存在的連結(例如 agent 改名或刪除後留下的)
for l in "$DEST"/agents/* "$DEST"/skills/*; do
  [[ -L $l && ! -e $l ]] || continue
  t=$(readlink "$l")
  case $t in
    "$REPO"/*)
      if [[ $PRUNE -eq 1 && $CHECK -eq 0 ]]; then rm -- "$l"; echo "已刪除斷掉的連結:$l"; pruned=$((pruned + 1))
      else echo "斷掉的連結:$l → $t(加 --prune 刪除)" >&2; bad=$((bad + 1)); fi ;;
    *) echo "斷掉的連結(不是指向 xhe,不動):$l → $t" >&2 ;;
  esac
done

echo "連結:已存在 ${ok}、新建 ${created}、刪除 ${pruned}、待處理 ${bad}"
[[ $bad -eq 0 ]]
