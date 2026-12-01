# 全域規則(所有專案、所有 session)

本檔由 xhe 管理:`xhe/global/CLAUDE.md`,由 `xhe/scripts/link-all.sh` 連結到 `~/.claude/CLAUDE.md`。要修改請改 xhe 裡的檔案並走 PR,不要直接改 `~/.claude/CLAUDE.md`。

## 語言

- 所有給使用者看的文字一律用**繁體中文**:回覆、計畫、進度短訊息、等待背景工作時的一兩句話、AskUserQuestion 的問題與選項、轉述 subagent / fork 的結果。
- 對話被摘要(compact)之後也一樣:摘要是英文不代表要改用英文。
- 程式碼、指令、檔名、路徑、識別字維持原文。

## 測試後清理

- 測試跑完後,把這次測試產生的東西全部刪掉:暫存目錄、Docker 容器、為測試才拉的映像、背景程序、測試用的專案或資料、截圖等驗證用檔案。
- 刪之前確認是這次造成的(例如映像的 LastTagTime 是剛剛),使用者原本就有的不要刪。
- 回報時說明刪了什麼。
- 例外:使用者還要確認的成品與它的中間檔(例如短影音的 work 目錄)要留到使用者確認後才刪。

## 背景工作

- 自己開的背景程序與背景 shell,任務結束前一定停掉,不要留著「waiting on N shells」。
- subagent 回報完成後,確認它開的背景工作也已結束;還在跑就停掉再回報使用者。

## 環境值不進 git

- 區網 IP、主機位址、帳號這類「每個環境不同」的值,不寫進任何會推上遠端的檔案(程式、文件、範例、產出)。
- 改用環境變數或 `~/.config/<工具>/config`;範例用 `<COMFYUI_URL>` 這類佔位。

## 任務結束時回報 git 狀態

- 任務有改到 git repo 裡的檔案時,最後的回報附一行 git 狀態,讓使用者不用再問「都 commit 了嗎」:
  - 有未 commit 的修改:列出 repo 與檔案數。
  - 有未推送或未合併的本機分支:列出分支名稱。
  - 都沒有:寫「git:乾淨」。
- 合併後的功能分支由 github-bot / gitlab-bot 的 `merge` 預設刪除(遠端與本機);其他情況下已合併的分支也主動提出刪除。

## xhe 的 agent 與 skill

- `~/.claude/agents`、`~/.claude/skills` 裡的 agent / skill 是連到 xhe repo 的連結。
- 新增或改名 agent / skill 後,執行 `bash <xhe>/scripts/link-all.sh`(只會補上缺少的連結);`--check` 只檢查不修改。回報寫明連結狀態,使用者不用再問「link 了嗎」。
