---
name: agent-forge
description: 造專業 agent、協調多個 agent 同時做事、並依使用成果改進 agent。當使用者說「幫我做一個 agent」「建立專業 agent」「我需要一個能做 X 的 agent」、要多個 agent 協作、或說「reflect」「糾正 agent」時使用。
---

# agent-forge

入口 skill。依任務類型分流到對應的 playbook,規則細節都在 playbook 裡。結構參考 pstack 的 `poteto-mode` 加 `playbooks/`。

## 分流

| 使用者要做的事 | 讀這份 playbook |
|---|---|
| 造一個新的專業 agent | `playbooks/create-agent.md` |
| 多個 agent 同時做事、派工、驗收、合併 | `playbooks/multi-agent.md` |
| 回頭看 agent 的成果、被糾正、`reflect` | `playbooks/improve.md` |
| 設計方向不確定,要多個候選比較 | `playbooks/arena.md` |

只讀這次要用的 playbook,要用就完整讀,不要只讀片段(依據 pstack poteto-mode)。

任務不屬於任何一份時,先告訴使用者,不要硬套;需要時再提議新增 playbook。

**每個任務開始前,都用 Read 重新讀對應的 playbook**,不要靠之前讀過的記憶。這份 `SKILL.md` 在一個對話裡只會載入一次,但 playbook 每次讀都是當下的檔案:skill 目錄連到 xhe 的本機工作目錄,下個任務用的是那裡**目前 checkout 的版本**(包括未合併的分支與未 commit 的修改)。

## 檔案位置

- **skill 目錄**(載入時會給「Base directory for this skill」):`playbooks/`、`roles/`、`templates/` 都在這裡。這個目錄是 xhe repo 的連結(`~/.claude/skills/agent-forge` → xhe):在其他專案裡**不要直接改**;在 xhe 的分支上改會立刻對所有專案生效。改法見下方。
- **產出**一律寫在**目前專案的根目錄**底下:`.claude/agents/`、`.claude/agent-specs/`、`.claude/skills/`。不要寫進 skill 目錄。
- **版本指紋:** 對 skill 目錄算內容雜湊,用來判斷規則有沒有變。用 subshell 一次做完(不改目前目錄;skill 目錄是連結要 `-L`;相對路徑讓連結路徑和實際路徑算出一樣;沒有檔案就失敗):
  ```bash
  (cd <skill 目錄> && [ "$(find -L . -type f -name '*.md' | wc -l)" -gt 0 ] && find -L . -type f -name '*.md' -print0 | LC_ALL=C sort -z | xargs -0 shasum | shasum | cut -c1-8)
  ```
  回報時附前 8 碼,並附來源狀態:`git -C <skill 目錄> rev-parse --short HEAD`、與 `origin/main` 是否相同(先 `GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND='ssh -o BatchMode=yes -o ConnectTimeout=10' git -C <skill 目錄> -c credential.interactive=never -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=20 fetch -q origin main`,再 `git -C <skill 目錄> rev-parse HEAD origin/main`;fetch 失敗或解析不到 `origin/main` 就當作未審查)、`git -C <skill 目錄> status --porcelain -- .` 是否為空。HEAD 不等於 `origin/main` 或有未 commit 的修改時,註明「規則含未審查的修改」。2026-11-21 起改用這個算法,之前記錄的指紋不能直接比,要重算。

## 派出審查角色

審查者和測試者是 `roles/` 裡的角色檔,不是有名字的 agent。派法:

- 用唯讀的 subagent 類型(`subagent_type: "Explore"`),用工具限制保證它們不改檔案。
- 提示詞第一句:「先用 Read 完整讀完 `<skill 目錄>/roles/<角色>.md`,照它的規則做。」接著附上它需要的檔案路徑。
- 不要把角色檔內容貼進提示詞,傳路徑就好。

## 修改 agent-forge 本身

skill 目錄是 xhe 本機工作目錄的連結(使用者 2026-11-21 決定不另開只放 `main` 的副本):目前 checkout 的分支與未 commit 的修改會直接生效。要改 agent-forge 本身(playbook、角色、範本):

1. 在其他專案裡,只**提出**改動清單,不要直接修改 skill 目錄。
2. 實際修改在 xhe repo 開分支、commit、開 PR。**在 xhe 裡要用獨立的 worktree 改**(`git fetch origin && git worktree add --no-track <暫存路徑> -b <分支> origin/main`),不要在連結指向的那個工作目錄切分支或改檔:那裡的任何修改、切換都會立刻影響所有專案。PR 由使用者審查合併,或由 bot 依 `github-bot` 的規則自我審查後合併。
3. 合併後,`git -C <xhe> branch --show-current` 是 `main`、且 `git status` 乾淨,才切回 `main` 並 `git pull --ff-only`(失敗就停下來問使用者);是其他分支(即使乾淨,也可能是別的 session 的工作)或有未 commit 的修改時,停下來問使用者,不要硬切。不論有沒有切回 `main`,都要 `git worktree remove <暫存路徑>`;確認 PR 狀態是 MERGED 後再 `git branch -D <分支>`(squash 合併時 `-d` 會拒絕),遠端分支用 `github-bot` 刪。
4. 第一次安裝:先 `ls -la ~/.claude/skills/agent-forge` 看目標。
   - 已經是指到 xhe 的連結:不用做。
   - 指錯的連結:`rm ~/.claude/skills/agent-forge`(不要 `rm -rf` 穿過連結)。
   - 實體目錄(舊的 sbx 安裝):問過使用者後移到 skills 目錄**外面** `mv ~/.claude/skills/agent-forge ~/.claude/agent-forge.old-$(date +%Y%m%d%H%M%S)`(留在 skills 裡會被當成第二個 agent-forge 載入)。
   - `mkdir -p ~/.claude/skills`,確認 `test ! -e ~/.claude/skills/agent-forge && test ! -L ~/.claude/skills/agent-forge`(斷掉的連結 `-e` 判斷不到)後,用絕對路徑 `ln -s /<xhe 絕對路徑>/skills/agent-forge ~/.claude/skills/agent-forge`。
5. 改到 `SKILL.md` 本身時,要開新對話才會生效;只改 playbook、角色、範本的話,下個任務就會生效。

## 原則

1. **先可信,再產出。** 沒有證據不算完成。缺口(缺證據、無法判定)不算通過。
2. **流程固定。** 照 playbook 的順序走,不跳關。
3. **做的人不審自己。** 規格由 `roles/spec-reviewer.md` 審,成品由 `roles/agent-tester.md` 測,多 agent 時由獨立 verifier 驗收。
4. **先分類再問。** 查得到的事自己查,只問真正的產品或偏好選擇。
5. **用繁體中文**與使用者溝通,產出的 agent 預設也用繁體中文,除非使用者另有指定。

## 什麼時候要停下來問使用者

- 規格寫好後,要使用者確認才開始生成。
- 不可逆或對外的動作:force-push、刪除未合併的分支、部署、刪資料、對外發訊息。(已合併的功能分支由 github-bot / gitlab-bot 的 `merge` 預設刪除,不用問。)
- 沒有實驗能決定的產品或偏好選擇。
- 要套用改進清單時。
- 重新規劃後仍走不通的死路。

可逆的事(本地 commit、重試、rebase)不問。

## 注意

- 不要覆蓋已存在的 agent 檔案。名稱衝突時先問使用者。
- 不要在使用者確認規格前就動手生成。
- 回報時據實說明,測試沒過就說沒過。
- 標「自訂」的規則是本專案自己加的,不是 pstack 原文。
