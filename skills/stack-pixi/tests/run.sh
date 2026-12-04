#!/bin/bash
# stack-pixi 自我測試:建骨架 → npm ci → tsc / vitest / build(輸出到暫存)/ 四個檢查(含故意違規、--baseline、layout absent、用法錯誤)/
#   素材管線 / E2E 全尺寸 / perf 一次(soak 經 serve.sh + bg-job.mjs)/ Worker 限速。
# 需要網路(npm registry)、本機 Google Chrome、同層的 game-art-kit 與 web-dev-kit。測完刪除暫存、停止服務。
set -uo pipefail
K="$(cd "$(dirname "$0")/.." && pwd)"
WK="$K/../web-dev-kit/scripts"
PASS=0; FAIL=0
ok()  { echo "PASS  $1"; PASS=$((PASS + 1)); }
bad() { echo "FAIL  $1"; [ -n "${2:-}" ] && echo "$2" | tail -20 | sed 's/^/      /'; FAIL=$((FAIL + 1)); }
t()   { local name=$1; shift; local out; if out=$("$@" 2>&1); then ok "$name"; else bad "$name" "$out"; fi; }
tf()  { local name=$1; shift; local out; if out=$("$@" 2>&1); then bad "$name(應失敗)" "$out"; else ok "$name"; fi; }
# tc <結束碼> <名稱> <指令...>:結束碼必須剛好等於指定值
tc()  { local want=$1 name=$2; shift 2; local out rc; out=$("$@" 2>&1); rc=$?; if [ "$rc" = "$want" ]; then ok "$name"; else bad "$name(結束碼 $rc,應為 $want)" "$out"; fi; }
# jget <json> <js 運算式(變數 j)>
jget() { echo "$1" | node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log($2)"; }
# 跨平台取代(BSD / GNU sed 的 -i 不相容):repl <檔案> <舊> <新> [<舊> <新>]...
repl() { node -e 'const fs=require("fs");const [f,...p]=process.argv.slice(1);let s=fs.readFileSync(f,"utf8");for(let i=0;i<p.length;i+=2)s=s.split(p[i]).join(p[i+1]);fs.writeFileSync(f,s)' "$@"; }
W="$(mktemp -d)"; N="sptest$$"
export WEB_DEV_KIT_TMP="$W/web-dev-kit"   # serve.sh / stop.sh 的狀態目錄放在暫存裡,測完一起刪
cleanup() { for s in dev dist soak; do bash "$WK/stop.sh" "$N-$s" >/dev/null 2>&1; done; rm -rf "$W"; }
trap cleanup EXIT
P="$W/client"

# --- 骨架 ---
tf "new-pixi 缺 --design" bash "$K/scripts/new-pixi.sh" "$W/x" --no-install
tf "new-pixi --design 格式錯" bash "$K/scripts/new-pixi.sh" "$W/x" --design 1920 --no-install
tf "new-pixi --design 0 開頭(0800x0600)" bash "$K/scripts/new-pixi.sh" "$W/x" --design 0800x0600 --no-install
t  "new-pixi --help 印用法、結束碼 0" bash -c "bash '$K/scripts/new-pixi.sh' --help | grep -q -- '--design'"
t  "new-pixi --help 不建立名為 --help 的目錄" test ! -e "$W/--help" -a ! -e ./--help
mkdir -p "$W/withgit" && git -C "$W/withgit" init -q
t  "new-pixi 目錄只有 .git 時可以建骨架" bash -c "bash '$K/scripts/new-pixi.sh' '$W/withgit' --design 1280x720 --no-install >/dev/null 2>&1 && test -f '$W/withgit/src/main.ts' -a -d '$W/withgit/.git'"
rm -rf "$W/withgit"
mkdir -p "$W/full" && touch "$W/full/a"
tf "new-pixi 目錄已有檔案" bash "$K/scripts/new-pixi.sh" "$W/full" --design 1920x1080 --no-install
t  "new-pixi 建骨架 + npm ci(--net ws --iframe)" bash "$K/scripts/new-pixi.sh" "$P" --design 1920x1080 --title "Self Test" --net ws --iframe
tf "--check:budgets 未填時失敗" bash "$K/scripts/new-pixi.sh" --check "$P"
repl "$P/docs/performance-budgets.md" __FCP__ 3000 __INTERACTIVE__ 15000 __TBT__ 1000 __SCENE__ 5000 __BOOT__ 400 __ROUNDS__ 5 __HEAP__ 50 __NODES__ 20 __LISTENERS__ 10 __OBJECTS__ 0 __FX_PARTICLES__ 150 __FX_CONCURRENT__ 5
t  "--check:填好後通過" bash "$K/scripts/new-pixi.sh" --check "$P"
printf '| interactive_ms | 1 |\n' >> "$P/docs/performance-budgets.md"   # 「最新實測」節的數字不可蓋掉門檻
cp "$P/docs/performance-budgets.md" "$W/budgets.bak"; repl "$P/docs/performance-budgets.md" "| fx_particles_max | 150 |" "| fx_particles_max | __FX_PARTICLES__ |"
tf "--check:只剩 __FX_PARTICLES__(內含底線的佔位)也抓得到" bash "$K/scripts/new-pixi.sh" --check "$P"
cp "$W/budgets.bak" "$P/docs/performance-budgets.md"
python3 - "$P/docs/performance-budgets.md" "$W/nofx.md" <<'PY2'
import sys
s = open(sys.argv[1]).read(); a = s.index("## 特效"); b = s.index("## 素材預算"); open(sys.argv[2], "w").write(s[:a] + s[b:])
PY2
cp "$W/nofx.md" "$P/docs/performance-budgets.md"; mv "$P/.stack-pixi.json" "$W/marker.bak"
r=$(bash "$K/scripts/new-pixi.sh" --check "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q '缺「## 特效」(改版前的骨架' && echo "$r" | grep -q 'template/.stack-pixi.json' && ok "--check:舊骨架缺 ## 特效 / .stack-pixi.json → 失敗並寫怎麼補" || bad "--check 舊骨架訊息" "$r"
cp "$W/budgets.bak" "$P/docs/performance-budgets.md"; mv "$W/marker.bak" "$P/.stack-pixi.json"
t  "--check:相對路徑也可以" bash -c "cd '$W' && bash '$K/scripts/new-pixi.sh' --check client"
t  "design.ts 寫入 1920×1080" grep -q 'width: 1920, height: 1080' "$P/src/config/design.ts"
t  "--net ws / --iframe 模組已加入" test -f "$P/src/services/net/WsTransport.ts" -a -f "$P/src/services/iframe/bridge.ts"
t  "lockfile 鎖 pixi 8.23.0" node -e "process.exit(require('$P/package-lock.json').packages['node_modules/pixi.js'].version==='8.23.0'?0:1)"

cd "$P" || exit 1
# --- 指令 ---
t "typecheck" npm run typecheck
t "vitest" npx --no vitest run
t "build 輸出到暫存(--outDir),專案內沒有 dist/" bash -c "npm run build -- --outDir '$W/dist-check' --emptyOutDir >/dev/null 2>&1 && test -f '$W/dist-check/.vite/manifest.json' && test ! -e dist"
D="$W/dist-check"
# 改版前的骨架專案照 scripts/upgrade-files.txt 補完要能 typecheck(清單漏檔 → 失敗)。舊範本取自改版前的 commit(46ba91a);
# 不在 git 裡或找不到那個 commit 時略過。merge: 的檔案這裡整檔複製(舊專案沒有自己的改動要保留)。
REPO=$(git -C "$K" rev-parse --show-toplevel 2>/dev/null); OLD=46ba91a
if [ -n "$REPO" ] && git -C "$REPO" cat-file -e "$OLD^{commit}" 2>/dev/null; then
  O="$W/oldp"; mkdir -p "$O" "$W/old-src"
  git -C "$REPO" archive "$OLD" skills/stack-pixi/template | tar -x -C "$W/old-src"
  cp -R "$W/old-src/skills/stack-pixi/template/." "$O/"; rm -rf "$O/optional" "$W/old-src"
  ln -s "$P/node_modules" "$O/node_modules"
  upg() { grep -v '^#' "$K/scripts/upgrade-files.txt" | awk 'NF{print $1}' | while read -r f; do [ "$f" = "$1" ] && continue; mkdir -p "$O/$(dirname "$f")"; cp "$K/template/$f" "$O/$f"; done; repl "$O/src/config/design.ts" __DESIGN_W__ 1920 __DESIGN_H__ 1080; }
  upg src/core/scene-manager.ts
  tf "舊骨架只補清單的一部分(漏 scene-manager.ts,還在 import setTier)→ typecheck 失敗" bash -c "cd '$O' && node_modules/.bin/tsc --noEmit"
  tc 1 "舊骨架漏 scene-manager.ts → check-quality 抓到(PX-RES-07)" node "$K/scripts/check-quality.mjs" "$O"
  upg ""
  t  "舊骨架照 upgrade-files.txt 整份補完 → typecheck(含 tests 的 tsconfig.node)通過" bash -c "cd '$O' && node_modules/.bin/tsc --noEmit && node_modules/.bin/tsc -p tsconfig.node.json"
  t  "舊骨架照清單補完 → check-quality 通過" node "$K/scripts/check-quality.mjs" "$O"
  rm -rf "$O"
else echo "SKIP  舊範本遷移測試(不在 git 裡或沒有 commit $OLD)"; fi
# src/components/fx/ 是可選的:刪掉後 typecheck、vitest、build 仍要過(quality-probe 用 glob 載入 fx)
mv "$P/src/components/fx" "$W/fx.bak"
t  "刪掉可選的 src/components/fx/ 後 typecheck / vitest / build 仍通過" bash -c "npm run typecheck >/dev/null 2>&1 && npx --no vitest run >/dev/null 2>&1 && npx --no vite build --outDir '$W/dist-nofx' >/dev/null 2>&1"
mv "$W/fx.bak" "$P/src/components/fx"; rm -rf "$W/dist-nofx"

# --- 檢查腳本 ---
t  "check-layers 通過" node "$K/scripts/check-layers.mjs" "$P"
t  "check-i18n 通過" node "$K/scripts/check-i18n.mjs" "$P"
t  "check-assets 通過" node "$K/scripts/check-assets.mjs" "$P"
t  "check-early 通過(--dist 暫存)" node "$K/scripts/check-early.mjs" "$P" --dist "$D"
# check-quality(畫質 / 特效結構,只看骨架專案)
t  "check-quality 通過(新骨架)" node "$K/scripts/check-quality.mjs" "$P"
t  "骨架帶 .stack-pixi.json 標記" test -f "$P/.stack-pixi.json"
cat > "$P/src/components/WinGlow.ts" <<'TS'
import { Graphics } from 'pixi.js';
export function drawGlow(g: Graphics, r: number): void {
  for (let k = 0; k < 24; k++) {
    g.circle(0, 0, r * (1 - k / 24)).fill({ color: 0xffcc00, alpha: 0.06 });
  }
}
TS
r=$(node "$K/scripts/check-quality.mjs" "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'WinGlow.ts:4 在迴圈裡用 Graphics' && echo "$r" | grep -q 'components/fx' && ok "check-quality 抓到迴圈疊圓光暈(PX-FX-01),訊息指向 components/fx" || bad "check-quality 疊圓光暈" "$r"
printf "import { Graphics } from 'pixi.js';\nexport function rays(g: Graphics): void {\n  for (let k = 0; k < 12; k++) {\n    const a = (k / 12) * Math.PI * 2;\n    g.poly([0, 0, Math.cos(a) * 300, Math.sin(a) * 300, Math.cos(a + 0.1) * 300, Math.sin(a + 0.1) * 300]).fill(0xffee88);\n  }\n}\n// burst rays\n" > "$P/src/components/WinGlow.ts"
tc 1 "check-quality 抓到硬邊三角形放射光(poly)" node "$K/scripts/check-quality.mjs" "$P"
# fx-ignore:程式碼裡有光效字眼(glowDots)時,沒註明會失敗、註明了才放行
printf "import { Graphics } from 'pixi.js';\nexport function glowDots(g: Graphics): void {\n  for (let k = 0; k < 9; k++) {\n    g.circle(k * 40, 0, 4).fill(0x333333);\n  }\n}\n" > "$P/src/components/WinGlow.ts"
tc 1 "check-quality:glowDots 迴圈畫圓沒有 fx-ignore → 失敗" node "$K/scripts/check-quality.mjs" "$P"
printf "import { Graphics } from 'pixi.js';\nexport function glowDots(g: Graphics): void {\n  for (let k = 0; k < 9; k++) {\n    // fx-ignore: board pegs, not a light effect\n    g.circle(k * 40, 0, 4).fill(0x333333);\n  }\n}\n" > "$P/src/components/WinGlow.ts"
t  "check-quality:同一段加 fx-ignore 註明不是光效 → 放行" node "$K/scripts/check-quality.mjs" "$P"
# 字界:Array.from 迴圈畫指示燈(檔案裡有 highlight、flight 等字)不是光效字眼
printf "import { Graphics } from 'pixi.js';\n// highlight the current step; flight time indicator\nexport function indicator(g: Graphics): void {\n  Array.from({ length: 5 }, (_, i) => g.circle(i * 20, 0, 4).fill(0x888888));\n  const highlightOn = true;\n  if (highlightOn) g.circle(0, 0, 6).stroke(0xffffff);\n}\n" > "$P/src/components/WinGlow.ts"
t  "check-quality:Array.from 畫指示燈點、只有 highlight 字樣 → 不算光效" node "$K/scripts/check-quality.mjs" "$P"
printf "import { ParticleLayer } from './fx/ParticleLayer';\nexport const L = ParticleLayer;\n" > "$P/src/components/WinGlow.ts"
r=$(node "$K/scripts/check-quality.mjs" "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'FX_TRIGGERS' && ok "check-quality:用了 fx 元件但 FX_TRIGGERS 空白 → 失敗" || bad "check-quality FX_TRIGGERS" "$r"
printf "export const loadFx = () => import('./fx/ParticleLayer');\n" > "$P/src/components/WinGlow.ts"
tc 1 "check-quality:動態 import('…/fx/…') 也算用了特效(FX_TRIGGERS 空白 → 失敗)" node "$K/scripts/check-quality.mjs" "$P"
printf "export { upload } from './fx/fx-textures.ts';\n" > "$P/src/components/WinGlow.ts"
tc 1 "check-quality:帶副檔名的 './fx/fx-textures.ts' 也算用了特效" node "$K/scripts/check-quality.mjs" "$P"
printf "import { ParticleLayer } from './fx/ParticleLayer';\nexport const L = ParticleLayer;\n" > "$P/src/components/WinGlow.ts"
cp "$P/src/config/design.ts" "$W/design0.bak"; repl "$P/src/config/design.ts" "export const FX_TRIGGERS: readonly string[] = [];" "export const FX_TRIGGERS: readonly string[] = Object.keys(FX_TINT);"
t  "check-quality:FX_TRIGGERS 用非字面值(Object.keys(…))也算有設定" node "$K/scripts/check-quality.mjs" "$P"
repl "$P/src/config/design.ts" "Object.keys(FX_TINT);" "[] as const;"
tc 1 "check-quality:FX_TRIGGERS = [] as const 仍算空白" node "$K/scripts/check-quality.mjs" "$P"
repl "$P/src/config/design.ts" "[] as const;" "[
  'gem.red',
] as const satisfies readonly string[];"
t  "check-quality:多行陣列 + as const satisfies … 算有設定" node "$K/scripts/check-quality.mjs" "$P"
cp "$W/design0.bak" "$P/src/config/design.ts"
rm "$P/src/components/WinGlow.ts"
cp "$P/src/core/resolution.ts" "$W/res.bak"; repl "$P/src/core/resolution.ts" "MAX_RESOLUTION = 3" "MAX_RESOLUTION = 2"
tc 1 "check-quality:MAX_RESOLUTION 2 → 失敗(PX-RES-08)" node "$K/scripts/check-quality.mjs" "$P"
cp "$W/res.bak" "$P/src/core/resolution.ts"
mv "$P/tests/e2e/specs/quality.spec.ts" "$W/q.bak"
tc 1 "check-quality:舊骨架缺 quality.spec.ts → 失敗(PX-TEST-05)" node "$K/scripts/check-quality.mjs" "$P"
mv "$W/q.bak" "$P/tests/e2e/specs/quality.spec.ts"
mkdir -p "$W/ext/src/scenes"; tc 3 "check-quality:外部專案(沒有標記也沒有 early.ts)→ layout absent" node "$K/scripts/check-quality.mjs" "$W/ext"; rm -rf "$W/ext"
mkdir -p "$W/old/src/assets"; touch "$W/old/src/assets/early.ts"
r=$(node "$K/scripts/check-quality.mjs" "$W/old"); rc=$?
[ $rc = 1 ] && [ "$(jget "$r" 'j.violations.map(v=>v.rule).sort().join()')" = "PX-RES-06,PX-RES-07,PX-RES-07,PX-RES-08,PX-RES-08,PX-TEST-05,PX-TEST-05" ] && ok "check-quality:改版前的骨架(只有 early.ts)→ 列出要補的 resolution / quality.spec / build-assets" || bad "check-quality 舊骨架" "$r"
rm -rf "$W/old"
tc 2 "check-quality --baseline 缺值" node "$K/scripts/check-quality.mjs" "$P" --baseline
# PX-FX-02:FX_TRIGGERS 有 key 卻沒有 FX_TINT → vitest 失敗(不靜默變白光)
cp "$P/src/config/design.ts" "$W/design.bak"; repl "$P/src/config/design.ts" "export const FX_TRIGGERS: readonly string[] = [];" "export const FX_TRIGGERS: readonly string[] = ['gem.red'];"
tf "fx-tint.test:FX_TRIGGERS 的 key 沒有 FX_TINT → 失敗" npx --no vitest run src/config
cp "$W/design.bak" "$P/src/config/design.ts"
# 用法錯誤(選項放最後、沒有值)→ 結束碼 2,不是丟例外
tc 2 "check-i18n --src 缺值" node "$K/scripts/check-i18n.mjs" "$P" --src
tc 2 "check-layers --paths 缺值" node "$K/scripts/check-layers.mjs" "$P" --paths
tc 2 "check-early --dist 缺值" node "$K/scripts/check-early.mjs" "$P" --dist
tc 2 "check-assets --baseline 缺值" node "$K/scripts/check-assets.mjs" "$P" --baseline
tc 2 "build-assets --src 缺值" node scripts/build-assets.mjs --src
tc 2 "build-assets --budgets 缺值" node scripts/build-assets.mjs --budgets
tc 2 "check-early --dist 目錄不存在(還沒建置)" node "$K/scripts/check-early.mjs" "$P" --dist "$W/nope"
# 不是 stack-pixi 結構(既有專案)→ 結束碼 3 "layout":"absent",和違規(1)分開
X="$W/legacy"; mkdir -p "$X/dist" "$X/src/assets/panel"; printf 'x' > "$X/src/assets/panel/a@1x.png"
tc 3 "check-early:vite 沒開 build.manifest → layout absent" node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist"
mkdir -p "$X/dist/.vite" && echo '{}' > "$X/dist/.vite/manifest.json"
tc 3 "check-early:沒有 src/assets/early.ts 也沒給 --boot → layout absent" node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist"
t  "check-early:給 --boot 就照常檢查" node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist" --boot login
tc 3 "check-assets:沒有任何 <group>/manifest.json → layout absent" node "$K/scripts/check-assets.mjs" "$X"
r=$(node "$K/scripts/check-assets.mjs" "$X"); [ "$(jget "$r" 'j.layout')" = absent ] && ok "check-assets layout absent 印 layout: absent" || bad "check-assets layout 欄位" "$r"
tc 1 "check-assets layout absent 時 --art 仍驗證(有錯結束碼 1)" node "$K/scripts/check-assets.mjs" "$X" --art art
tc 2 "check-early --boot 空值 → 用法錯誤" node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist" --boot ""
# 骨架專案(有 src/assets/early.ts)把結構弄壞 = 違規(1),不是 layout absent
echo "export const BOOT_GROUPS: readonly string[] = ['boot'];" > "$X/src/assets/early.ts"
tc 1 "check-assets:骨架專案刪掉所有 manifest → 違規" node "$K/scripts/check-assets.mjs" "$X"
rm "$X/dist/.vite/manifest.json"
tc 1 "check-early:骨架專案關掉 build.manifest → 違規" node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist"
node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist" > "$W/early-layout-base.json"
tc 0 "check-early --baseline:基準就關掉 build.manifest → 既有" node "$K/scripts/check-early.mjs" "$X" --dist "$X/dist" --baseline "$W/early-layout-base.json"
rm -rf "$X"
echo "import { Sprite } from 'pixi.js'; export const s = Sprite;" > "$P/src/game/bad.ts"
tf "check-layers 抓到 src/game import pixi" node "$K/scripts/check-layers.mjs" "$P"
echo "import { Rectangle } from 'pixi.js/math-extras'; export const r = Rectangle;" > "$P/src/game/bad.ts"
tf "check-layers 抓到 pixi.js 子路徑" node "$K/scripts/check-layers.mjs" "$P"
printf "export const f = () => import(\n  'pixi.js'\n);\n" > "$P/src/game/bad.ts"
tf "check-layers 抓到跨行的 dynamic import" node "$K/scripts/check-layers.mjs" "$P"
echo "import { Rectangle } from 'pixi.js/math-extras'; export const r = Rectangle;" > "$P/src/game/bad.ts"
tf "vitest no-pixi 測試也擋" npx --no vitest run src/game/no-pixi.test.ts
printf "// never do: import { Sprite } from 'pixi.js'\nexport const ok = 1;\n" > "$P/src/game/bad.ts"
t  "check-layers 不把註解裡的 import 當違規" node "$K/scripts/check-layers.mjs" "$P"
printf "import { a } from './a';\n// CSP: no unsafe-eval at runtime\nimport 'pixi.js/unsafe-eval';\nexport const x = a;\n" > "$P/src/game/bad.ts"
r=$(node "$K/scripts/check-layers.mjs" "$P"); [ "$(jget "$r" 'j.violations.map(v=>v.line).join()')" = 3 ] && ok "check-layers 行號是 import 那一行(註解在上一行時)" || bad "check-layers 行號" "$r"
node "$K/scripts/check-layers.mjs" "$P" > "$W/layers-base.json"
tc 0 "check-layers --baseline:基準已有的不算失敗" node "$K/scripts/check-layers.mjs" "$P" --baseline "$W/layers-base.json"
printf '\n\n' | cat - "$P/src/game/bad.ts" > "$W/shift.ts" && mv "$W/shift.ts" "$P/src/game/bad.ts"
tc 0 "check-layers --baseline:行號移動不算新增" node "$K/scripts/check-layers.mjs" "$P" --baseline "$W/layers-base.json"
echo "import { Sprite } from 'pixi.js'; export const s = Sprite;" > "$P/src/game/bad2.ts"
r=$(node "$K/scripts/check-layers.mjs" "$P" --baseline "$W/layers-base.json"); rc=$?
[ $rc = 1 ] && [ "$(jget "$r" 'j.violations.length + "/" + j.existing.length')" = 1/1 ] && ok "check-layers --baseline:只有新增的算違規(1 新 / 1 既有)" || bad "check-layers --baseline 新增" "$r"
rm "$P/src/game/bad.ts" "$P/src/game/bad2.ts"
r=$(node "$K/scripts/check-i18n.mjs" "$K/tests/fixtures/i18n-bad"); n=$(echo "$r" | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).violations.length)")
[ "$n" = 16 ] && ok "check-i18n 漏報案例全抓到(16,含 < 後面的 regex)" || bad "check-i18n 漏報案例" "$r"
t  "check-i18n 誤報案例全部放行(含 .tsx 的 </b>)" node "$K/scripts/check-i18n.mjs" "$K/tests/fixtures/i18n-good"
# --baseline:既有違規不擋 PASS;比對用 檔案 + 正規化文字,不看行號
cp -R "$K/tests/fixtures/i18n-bad" "$W/i18n"; node "$K/scripts/check-i18n.mjs" "$W/i18n" > "$W/i18n-base.json"
tc 0 "check-i18n --baseline:基準已有的 16 筆不算失敗" node "$K/scripts/check-i18n.mjs" "$W/i18n" --baseline "$W/i18n-base.json"
B="$W/i18n/src/scenes/Bad.ts"; { printf '\n\n\n'; cat "$B"; printf "label.text = 'Brand new text';\n"; } > "$W/b.ts" && mv "$W/b.ts" "$B"
r=$(node "$K/scripts/check-i18n.mjs" "$W/i18n" --baseline "$W/i18n-base.json"); rc=$?
[ $rc = 1 ] && [ "$(jget "$r" 'j.violations.length + "/" + j.existing.length + "/" + j.violations[0].text')" = "1/16/label.text = 'Brand new text';" ] && ok "check-i18n --baseline:行號全部移動後只抓到新增的 1 筆" || bad "check-i18n --baseline" "$r"
printf "label.text = \"Game over\";\n" >> "$B"
r=$(node "$K/scripts/check-i18n.mjs" "$W/i18n" --baseline "$W/i18n-base.json"); [ "$(jget "$r" 'j.violations.length')" = 2 ] && ok "check-i18n --baseline:同一段文字多出一次也算新增" || bad "check-i18n --baseline 重複" "$r"
tc 2 "check-i18n --baseline 檔案不存在 → 用法錯誤" node "$K/scripts/check-i18n.mjs" "$W/i18n" --baseline "$W/nope.json"
rm -rf "$W/i18n"
# 首屏洩漏:main.ts 靜態 import play 群組的圖
node -e "
const sharp=require('$P/node_modules/sharp');sharp({create:{width:8,height:8,channels:4,background:'#f00'}}).png().toFile('$P/src/assets/play/leak@1x.png')" 
cp "$P/src/main.ts" "$W/main.bak"; printf "import leak from './assets/play/leak@1x.png?url';\nconsole.debug(leak);\n" | cat - "$W/main.bak" > "$P/src/main.ts"
npm run build -- --outDir "$D" --emptyOutDir >/dev/null 2>&1
tc 1 "check-early 抓到首屏漏進 play 素材" node "$K/scripts/check-early.mjs" "$P" --dist "$D"
node "$K/scripts/check-early.mjs" "$P" --dist "$D" > "$W/early-base.json"
tc 0 "check-early --baseline:基準已有的不算失敗" node "$K/scripts/check-early.mjs" "$P" --dist "$D" --baseline "$W/early-base.json"
tc 1 "check-assets 抓到孤兒檔" node "$K/scripts/check-assets.mjs" "$P"
node "$K/scripts/check-assets.mjs" "$P" > "$W/assets-base.json"
tc 0 "check-assets --baseline:基準已有的不算失敗" node "$K/scripts/check-assets.mjs" "$P" --baseline "$W/assets-base.json"
cp "$W/main.bak" "$P/src/main.ts"; rm "$P/src/assets/play/leak@1x.png"; npm run build -- --outDir "$D" --emptyOutDir >/dev/null 2>&1

# --- 素材管線(假的 art/assets:sprite density 2、frames、不透明背景、音效) ---
A="$W/art/assets"; mkdir -p "$A/play" "$A/title"
node -e "
const sharp=require('$P/node_modules/sharp');
(async()=>{
await sharp({create:{width:240,height:320,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:Buffer.from('<svg width=\"240\" height=\"320\"><circle cx=\"120\" cy=\"200\" r=\"100\" fill=\"#3a6\"/></svg>')}]).png().toFile('$A/play/hero.idle.png');
// frames:3 格不同顏色(紅 / 綠 / 藍),檢查 gutter 外推不混到隔壁格
await sharp({create:{width:480,height:160,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite(['#e02020','#20c040','#2050e0'].map((c,i)=>({input:Buffer.from('<svg width=\"160\" height=\"160\"><rect width=\"160\" height=\"160\" fill=\"'+c+'\"/></svg>'),left:i*160,top:0}))).png().toFile('$A/play/hero.run.png');
// 細線素材(畫質:AVIF 細節設定、遊戲內 vs 原圖銳利度)
let l='';for(let k=14;k<232;k+=10)l+='<line x1=\"'+k+'\" y1=\"10\" x2=\"'+k+'\" y2=\"230\" stroke=\"#202020\" stroke-width=\"2\"/>';
for(let k=20;k<232;k+=16)l+='<line x1=\"10\" y1=\"'+k+'\" x2=\"230\" y2=\"'+(k+40)+'\" stroke=\"#e01010\" stroke-width=\"1.5\"/>';
await sharp({create:{width:240,height:240,channels:4,background:{r:0,g:0,b:0,alpha:0}}}).composite([{input:Buffer.from('<svg width=\"240\" height=\"240\"><rect x=\"6\" y=\"6\" width=\"228\" height=\"228\" rx=\"18\" fill=\"#f4efe0\"/>'+l+'<circle cx=\"120\" cy=\"120\" r=\"60\" fill=\"none\" stroke=\"#1030c0\" stroke-width=\"3\"/></svg>')}]).png().toFile('$A/play/detail.lines.png');
await sharp({create:{width:2048,height:1152,channels:3,background:'#246'}}).png().toFile('$A/title/bg.title.png');
})()"
printf 'OggS-fake' > "$A/play/sfx.hit.ogg"; printf 'm4a-fake' > "$A/play/sfx.hit.m4a"
printf 'OggS-fake' > "$A/play/sfx.tick.ogg"; printf 'm4a-fake' > "$A/play/sfx.tick.m4a"
cat > "$A/assets.json" <<'JSON'
{"version":1,"assets":[
 {"id":"hero.idle","type":"sprite","group":"play","files":["play/hero.idle.png"],"width":120,"height":160,"density":2,"anchor":[0.5,1],"character":"hero","source":"out/x/manifest.json#hero.idle.png","review":"pending"},
 {"id":"hero.run","type":"frames","group":"play","files":["play/hero.run.png"],"width":80,"height":80,"density":2,"anchor":[0.5,1],"frames":{"count":3,"fps":10,"frameWidth":160,"frameHeight":160,"columns":3},"source":"out/x/manifest.json#hero.run.png","review":"pending"},
 {"id":"detail.lines","type":"sprite","group":"play","files":["play/detail.lines.png"],"width":120,"height":120,"density":2,"anchor":[0.5,0.5],"source":"out/x/manifest.json#detail.lines.png","review":"pending"},
 {"id":"bg.title","type":"background","group":"title","files":["title/bg.title.png"],"width":1920,"height":1080,"density":1.0666666666666667,"anchor":[0,0],"opaque":true,"source":"out/x/manifest.json#bg.title.png","review":"pending"},
 {"id":"sfx.hit","type":"sfx","group":"play","files":["play/sfx.hit.ogg","play/sfx.hit.m4a"],"durationSec":0.5,"lufs":-16,"source":"out/x/manifest.json#sfx.hit.ogg","review":"pending"},
 {"id":"sfx.tick","type":"sfx","group":"play","files":["play/sfx.tick.ogg","play/sfx.tick.m4a"],"durationSec":0.2,"normalized":"peak","source":"out/x/manifest.json#sfx.tick.ogg","review":"pending"}
]}
JSON
python3 - docs/performance-budgets.md <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
s = s.replace("| group | 1x_kb | 0.5x_kb |\n|---|---|---|\n", "| group | 1x_kb | 0.5x_kb |\n|---|---|---|\n| play | 100 | 50 |\n| title | 300 | 100 |\n", 1)
open(p, "w").write(s)
PY
t  "預算表寫入" grep -q '^| title | 300 | 100 |$' docs/performance-budgets.md
printf '{"group":"boot","assets":{"logo":{"type":"sprite","files":{"1x.avif":"logo@1x.avif"}}}}\n' > src/assets/boot/manifest.json; printf 'x' > src/assets/boot/logo@1x.avif
t  "build-assets 產生 1x / 0.5x 與 manifest" node scripts/build-assets.mjs --src "$A"
t  "手寫的 boot 群組不被動到" test -f src/assets/boot/logo@1x.avif
t  "產出:sprite AVIF + PNG 兩級、背景 JPG、音效複製" test -f src/assets/play/hero.idle@1x.avif -a -f src/assets/play/hero.idle@0.5x.png -a -f src/assets/title/bg.title@1x.jpg -a -f src/assets/play/sfx.hit.ogg
t  "0.5x 尺寸 = 一半(進位成偶數)" node -e "const s=require('sharp');s('src/assets/play/hero.idle@0.5x.png').metadata().then(m=>process.exit(m.width===120&&m.height===160?0:1))"
t  "frames 重新打包加 gutter:1x 176×528(格距 160+16)、0.5x 剛好一半 88×264" node -e "const s=require('sharp');Promise.all(['1x','0.5x'].map(t=>s('src/assets/play/hero.run@'+t+'.png').metadata())).then(([a,b])=>process.exit(a.width===176&&a.height===528&&b.width===88&&b.height===264?0:1))"
# 外推:格子的 gutter 是自己這格的邊緣像素(紅),隔壁格(綠)從下一個 stride 才開始;0.5x 同樣
cat > "$W/px.cjs" <<'JS'
const sharp = require(require('path').resolve('node_modules/sharp'));
const [file, ...pts] = process.argv.slice(2);
sharp(file).raw().toBuffer({ resolveWithObject: true }).then(({ data, info }) => {
  const want = { r: [224, 32, 32], g: [32, 192, 64] };
  for (const p of pts) {
    const [x, y, c] = p.split(':'); const i = (Number(y) * info.width + Number(x)) * info.channels;
    const px = [data[i], data[i + 1], data[i + 2]];
    if (px.some((v, k) => Math.abs(v - want[c][k]) > 6) || data[i + 3] < 250) { console.log(`(${x},${y}) = ${px} a=${data[i + 3]},應為 ${c}`); process.exit(1); }
  }
});
JS
t  "frames 1x gutter 外推本格像素、不混隔壁格" node "$W/px.cjs" src/assets/play/hero.run@1x.png 0:0:r 175:175:r 8:8:r 0:176:g 88:184:g
t  "frames 0.5x gutter 外推本格像素、不混隔壁格" node "$W/px.cjs" src/assets/play/hero.run@0.5x.png 0:0:r 87:87:r 0:88:g
t  "manifest 記 frames 版面(offset 8、stride 176、columns)與 mipmap" node -e "const r=require('./src/assets/play/manifest.json').assets['hero.run'];process.exit(r.frames.offsetX===8&&r.frames.offsetY===8&&r.frames.strideX===176&&r.frames.strideY===176&&r.frames.columns===1&&r.mipmap===true?0:1)"
t  "沒列在 minifiedGroups 的一般圖不開 mipmap" node -e "const m=require('./src/assets/play/manifest.json').assets;process.exit(m['hero.idle'].mipmap===undefined&&m['detail.lines'].mipmap===undefined?0:1)"
t  "短音效 normalized: peak(沒有 lufs)也接受" test -f src/assets/play/sfx.tick.ogg -a -f src/assets/play/sfx.tick.m4a
t  "manifest 記錄 frames 與顯示尺寸" node -e "const m=require('./src/assets/play/manifest.json');const r=m.assets['hero.run'];process.exit(r.frames.count===3&&r.width===80&&m.assets['sfx.hit'].files.m4a?0:1)"
# AVIF 分組設定(PX-FMT-09):縮小顯示群組的 0.5x 用 Q70 4:4:4,細線 / 紅線解碼後誤差明顯比預設 Q50 4:2:0 小
cat > "$W/mae.cjs" <<'JS'
const sharp = require(require('path').resolve('node_modules/sharp'));
const f = (p) => sharp(p).flatten({ background: { r: 128, g: 128, b: 128 } }).removeAlpha().raw().toBuffer();
Promise.all(process.argv.slice(2).map(f)).then(([a, b]) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); console.log((s / a.length).toFixed(3)); });
JS
MAE_DEFAULT=$(node "$W/mae.cjs" src/assets/play/detail.lines@0.5x.avif src/assets/play/detail.lines@0.5x.png)
echo '{"minifiedGroups":["play"],"avif":{}}' > scripts/assets.config.json
t  "minifiedGroups 重建" node scripts/build-assets.mjs --src "$A"
MAE_DETAIL=$(node "$W/mae.cjs" src/assets/play/detail.lines@0.5x.avif src/assets/play/detail.lines@0.5x.png)
t  "縮小顯示群組 0.5x AVIF 細節保留(MAE $MAE_DETAIL ≤ 6 且 < 0.6 × 預設 $MAE_DEFAULT)" node -e "process.exit($MAE_DETAIL<=6&&$MAE_DETAIL<0.6*$MAE_DEFAULT?0:1)"
t  "minifiedGroups:群組內每張圖都開 mipmap,其他群組不開" node -e "const m=require('./src/assets/play/manifest.json').assets,t=require('./src/assets/title/manifest.json').assets;process.exit(m['hero.idle'].mipmap&&m['detail.lines'].mipmap&&t['bg.title'].mipmap===undefined?0:1)"
SZ70=$(wc -c < src/assets/play/detail.lines@0.5x.avif)
echo '{"minifiedGroups":["play"],"avif":{"play":{"0.5x":{"quality":20}}}}' > scripts/assets.config.json
node scripts/build-assets.mjs --src "$A" >/dev/null
t  "avif 群組覆寫蓋過 minifiedGroups 的預設(Q20 檔案較小)" test "$(wc -c < src/assets/play/detail.lines@0.5x.avif)" -lt "$SZ70"
echo '{"minifiedGroups":["play"],"avif":{"play":{"2x":{"quality":20}}}}' > scripts/assets.config.json
tf "assets.config.json 級別寫錯 → build-assets 失敗" node scripts/build-assets.mjs --src "$A"
echo '{"minifed":["play"]}' > scripts/assets.config.json
tf "assets.config.json 未知欄位(拼錯)→ build-assets 失敗" node scripts/build-assets.mjs --src "$A"
for bad in '[]' '{"avif":[]}' '{"avif":{"play":5}}' '{"avif":{"play":{"0.5x":70}}}'; do
  echo "$bad" > scripts/assets.config.json
  r=$(node scripts/build-assets.mjs --src "$A" 2>&1); rc=$?
  [ $rc = 1 ] && echo "$r" | grep -q 'build-assets: scripts/assets.config.json' && ! echo "$r" | grep -q 'TypeError' && ok "assets.config.json 型別錯($bad)→ 友善訊息" || bad "assets.config.json 型別錯 $bad" "$r"
done
echo '{"minifiedGroups":["play"],"avif":{}}' > scripts/assets.config.json
node scripts/build-assets.mjs --src "$A" >/dev/null
echo '{"minifiedGroups":"play"}' > scripts/assets.config.json
r=$(node "$K/scripts/check-assets.mjs" "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'minifiedGroups 要是群組名稱' && ok "check-assets:minifiedGroups 不是字串陣列 → 報錯" || bad "check-assets minifiedGroups 型別" "$r"
echo '{"minifiedGroups":["play"],"avif":{}}' > scripts/assets.config.json
# check-assets:frames 沒有 gutter 欄位(舊版 build-assets)→ 失敗並指出改法;minifiedGroups 的 manifest 過期 → 失敗
cp src/assets/play/manifest.json "$W/play-manifest.json"
node -e "const f='src/assets/play/manifest.json';const m=require('./'+f);delete m.assets['hero.run'].frames.strideX;delete m.assets['hero.run'].frames.offsetX;require('fs').writeFileSync(f,JSON.stringify(m))"
r=$(node "$K/scripts/check-assets.mjs" "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'hero.run: frames 沒有 offsetX' && echo "$r" | grep -q '改法' && ok "check-assets:frames 沒有 stride / offset → 失敗並寫改法" || bad "check-assets frames gutter" "$r"
node -e "const f='src/assets/play/manifest.json';const m=require('$W/play-manifest.json');m.assets['hero.run'].frames.offsetX=2;require('fs').writeFileSync(f,JSON.stringify(m))"
tc 1 "check-assets:frames gutter 小於 8 px → 失敗" node "$K/scripts/check-assets.mjs" "$P"
node -e "const f='src/assets/play/manifest.json';const m=require('$W/play-manifest.json');delete m.assets['detail.lines'].mipmap;require('fs').writeFileSync(f,JSON.stringify(m))"
r=$(node "$K/scripts/check-assets.mjs" "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'detail.lines: play 列在 scripts/assets.config.json 的 minifiedGroups' && ok "check-assets:minifiedGroups 的 manifest 沒有 mipmap → 失敗" || bad "check-assets mipmap" "$r"
cp "$W/play-manifest.json" src/assets/play/manifest.json
node -e "const f='src/assets/play/manifest.json';const m=require('$W/play-manifest.json');delete m.assets['hero.run'].mipmap;require('fs').writeFileSync(f,JSON.stringify(m))"
r=$(node "$K/scripts/check-assets.mjs" "$P"); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'hero.run: frames 沒有 mipmap' && ok "check-assets:build-assets 產生的 frames 沒有 mipmap → 失敗" || bad "check-assets frames mipmap" "$r"
cp "$W/play-manifest.json" src/assets/play/manifest.json
cp src/assets/boot/manifest.json "$W/boot-manifest.json"
printf '{"group":"boot","assets":{"logo":{"type":"sprite","files":{"1x.avif":"logo@1x.avif"}},"spin":{"type":"frames","frames":{"count":2,"fps":10,"frameWidth":8,"frameHeight":8,"columns":2},"files":{}}}}\n' > src/assets/boot/manifest.json
t  "check-assets:手寫 manifest(boot,沒有 generatedBy)的 frames 不套 gutter / mipmap 規則" node "$K/scripts/check-assets.mjs" "$P" --art "$A"
cp "$W/boot-manifest.json" src/assets/boot/manifest.json
t  "check-assets 通過(含 --art)" node "$K/scripts/check-assets.mjs" "$P" --art "$A"
t  "接上素材後 build 與 check-early 仍通過" bash -c "npm run build -- --outDir '$D' --emptyOutDir >/dev/null 2>&1 && node '$K/scripts/check-early.mjs' '$P' --dist '$D'"
repl docs/performance-budgets.md '| title | 300 | 100 |' '| title | 0.1 | 100 |'
tf "build-assets 超過 KB 預算就失敗" node scripts/build-assets.mjs --src "$A"
t  "超過預算時既有產出不變(title 仍是舊的 manifest)" grep -q bg.title src/assets/title/manifest.json
tf "check-assets 超過 KB 預算就失敗" node "$K/scripts/check-assets.mjs" "$P"
node "$K/scripts/check-assets.mjs" "$P" > "$W/budget-base.json"
tc 0 "check-assets --baseline:預算超標但沒有變大 → 既有" node "$K/scripts/check-assets.mjs" "$P" --baseline "$W/budget-base.json"
node -e "const f='$W/budget-base.json';const j=JSON.parse(require('fs').readFileSync(f));j.errors=j.errors.map(e=>e.replace(/AVIF [\d.]+ KB/,'AVIF 0.01 KB'));require('fs').writeFileSync(f,JSON.stringify(j))"
tc 1 "check-assets --baseline:預算超標而且比基準更大 → 新增" node "$K/scripts/check-assets.mjs" "$P" --baseline "$W/budget-base.json"
repl docs/performance-budgets.md '| title | 0.1 | 100 |' '| title | 300 | 100 |'
node -e "const f='$A/assets.json';const d=JSON.parse(require('fs').readFileSync(f));d.assets[0].width=121;require('fs').writeFileSync('$W/bad.json',JSON.stringify(d))"; cp "$A/assets.json" "$W/good.json"; cp "$W/bad.json" "$A/assets.json"
tf "build-assets 1x 尺寸不等於顯示 × density 就失敗" node scripts/build-assets.mjs --src "$A"
t  "失敗時既有產出不動(manifest 與 hero.idle 還在)" test -f src/assets/play/manifest.json -a -f src/assets/play/hero.idle@1x.avif
cp "$W/good.json" "$A/assets.json"; node scripts/build-assets.mjs --src "$A" >/dev/null
# frames 加 gutter 後放不進 2048 → 失敗,訊息請美術用 sprite.mjs density 降格數 / 密度
node -e "require('sharp')({create:{width:2040,height:2040,channels:4,background:{r:9,g:9,b:9,alpha:1}}}).png().toFile('$A/play/big.run.png')"
node -e "const f='$A/assets.json';const d=JSON.parse(require('fs').readFileSync(f));d.assets.push({id:'big.run',type:'frames',group:'play',files:['play/big.run.png'],width:1020,height:510,density:2,anchor:[0.5,1],frames:{count:2,fps:10,frameWidth:2040,frameHeight:1020,columns:1},source:'out/x/manifest.json#big.run.png',review:'pending'});require('fs').writeFileSync(f,JSON.stringify(d))"
r=$(node scripts/build-assets.mjs --src "$A" 2>&1); rc=$?
[ $rc = 1 ] && echo "$r" | grep -q 'sprite.mjs density' && ok "build-assets:frames 加 gutter 後放不進 2048 → 失敗,請美術用 sprite.mjs density 重出" || bad "build-assets frames 放不進" "$r"
cp "$W/good.json" "$A/assets.json"; rm -f "$A/play/big.run.png"

# --- E2E(dev server,全尺寸) ---
out=$(bash "$WK/serve.sh" "$N-dev" "$P" 5173 -- npm run dev 2>&1); PORT_DEV=$(echo "$out" | sed -n 's/.*port=\([0-9]*\).*/\1/p')
if [ -n "$PORT_DEV" ]; then
  t "E2E 全尺寸(DEMO-S1/S3/S4/S5)" env PORT="$PORT_DEV" SHOTS_DIR="$W/shots" E2E_OUTPUT_DIR="$W/e2e-out" npx --no playwright test demo
  t "截圖 7 張寫在暫存" test "$(find "$W/shots" -maxdepth 1 -name '*.png' | wc -l | tr -d ' ')" = 7
  # PX-RES-07 是 opt-in:範本場景沒有 rebindTextures → 升級測試 skip 並寫原因;自我測試再讓 title 場景 opt-in(它不持有素材貼圖,空實作是正確的)
  out=$(env PORT="$PORT_DEV" SHOTS_DIR="$W/shots" E2E_OUTPUT_DIR="$W/e2e-out" npx --no playwright test quality -g "growing" 2>&1)
  echo "$out" | grep -q '1 skipped' && ok "E2E 畫質:場景沒有 opt-in rebindTextures → 升級測試 skip(不是失敗)" || bad "E2E 升級 opt-in skip" "$out"
  repl src/scenes/title/TitleScene.ts "  setInputEnabled(enabled: boolean): void {" "  rebindTextures(): void {} // self-test opt-in: the title scene holds no asset textures
  setInputEnabled(enabled: boolean): void {"
  # 畫質(PX-TEST-05):resolution 3 並跟隨 DPR、0.5x → 1x 升級、遊戲內 vs 原圖(PSNR / 邊緣銳利度 / mip 鏈)、光暈無色帶
  out=$(env PORT="$PORT_DEV" SHOTS_DIR="$W/shots" E2E_OUTPUT_DIR="$W/e2e-out" npx --no playwright test quality 2>&1); rc=$?
  [ $rc = 0 ] && echo "$out" | grep -q '6 passed' && ! echo "$out" | grep -q skipped && ok "E2E 畫質 6 項全部執行並通過(沒有 skip)" || bad "E2E 畫質" "$out"
  out=$(env PORT="$PORT_DEV" QUALITY_TARGETS="title/bg.title@0.5" SHOTS_DIR="$W/shots" E2E_OUTPUT_DIR="$W/e2e-out" npx --no playwright test quality -g "1920x1080" 2>&1)
  echo "$out" | grep -q 'title/bg.title: 遊戲內以 0.5 倍顯示' && ok "E2E 畫質:目標以 0.5 倍顯示卻沒有 mipmap → 失敗並指向 minifiedGroups" || bad "E2E 畫質 minified" "$out"
  cat > tests/e2e/specs/zz-scan.spec.ts <<'TS'
import { expect, test } from '@playwright/test';
import { gotoReady, openContext, SIZES } from '../fixtures/base';
test('scanStage reports on-screen scale and mipmap', async ({ browser }) => {
  const { context, page } = await openContext(browser, SIZES[0]!);
  await gotoReady(page);
  await page.evaluate('import("/tests/e2e/quality-probe.ts").then((m) => { window.__q = m; })');
  await page.evaluate(() => (window as any).__q.show((window as any).__app, 'play', 'detail.lines', 0, 0.5));
  const live = await page.evaluate(() => (window as any).__q.scanStage((window as any).__app));
  expect(live).toEqual([{ group: 'play', id: 'detail.lines', scale: 0.5, mipmap: true, mipLevels: expect.any(Number) }]);
  await context.close();
});
TS
  t "quality-probe scanStage 量到畫面上的實際倍率(0.5)與 mipmap" env PORT="$PORT_DEV" E2E_OUTPUT_DIR="$W/e2e-out" npx --no playwright test zz-scan
  rm tests/e2e/specs/zz-scan.spec.ts
  t "畫質對照圖(遊戲內 / 原圖)寫在暫存" test -f "$W/shots/quality/844x390@3x-play-detail.lines-ref.png" -a -f "$W/shots/quality/844x390@3x-play-detail.lines.png"
  # PX-FX-05:fixture captureFrames 逐格截圖 + frame-compare.mjs 拼前後對照圖
  cat > tests/e2e/specs/zz-frames.spec.ts <<'TS'
import { test } from '@playwright/test';
import { captureFrames, gotoReady, openContext, SIZES } from '../fixtures/base';
test('captureFrames writes one shot per time', async ({ browser }) => {
  const { context, page } = await openContext(browser, SIZES[0]!);
  await gotoReady(page);
  await captureFrames(page, 'title', [0, 200, 1200], process.env.FRAMES_DIR!);
  await context.close();
});
TS
  t "fixture captureFrames 截 3 格(0 / 200 / 1200 ms)" bash -c "env PORT='$PORT_DEV' FRAMES_DIR='$W/frames-a' E2E_OUTPUT_DIR='$W/e2e-out' npx --no playwright test zz-frames >/dev/null 2>&1 && test \$(ls '$W/frames-a' | wc -l | tr -d ' ') = 3"
  rm tests/e2e/specs/zz-frames.spec.ts
  mkdir -p "$W/frames-b" && cp "$W/frames-a/title-0ms.png" "$W/frames-a/title-200ms.png" "$W/frames-b/"
  r=$(node "$K/scripts/frame-compare.mjs" --project "$P" --before "$W/frames-b" --after "$W/frames-a" --out "$W/fx-compare.png" --width 320)
  [ "$(jget "$r" 'j.pairs + "/" + j.onlyAfter.join()')" = "2/title-1200ms.png" ] && test -f "$W/fx-compare.png" && ok "frame-compare 拼同名的前後格、列出只有一邊的" || bad "frame-compare" "$r"
  mkdir -p "$W/frames-empty"
  tc 2 "frame-compare 兩邊沒有同名檔 → 用法錯誤" node "$K/scripts/frame-compare.mjs" --project "$P" --before "$W/frames-empty" --after "$W/frames-a" --out "$W/x.png"
  tc 2 "frame-compare --width 不是整數 → 用法錯誤" node "$K/scripts/frame-compare.mjs" --project "$P" --before "$W/frames-b" --after "$W/frames-a" --out "$W/x.png" --width 320.5
  out=$(env PORT="$PORT_DEV" QUALITY_QUERY=dprcap=2 SHOTS_DIR="$W/shots" E2E_OUTPUT_DIR="$W/e2e-out" npx --no playwright test quality -g "844x390" 2>&1)
  echo "$out" | grep -q 'detail.lines: 銳利度' && ok "E2E 畫質抓得到 DPR 3 手機畫在 resolution 2(?dprcap=2 → 銳利度不足)" || bad "E2E 畫質 dprcap=2 應失敗" "$out"
else bad "啟動 dev server" "$out"; fi
bash "$WK/stop.sh" "$N-dev" >/dev/null 2>&1

# --- perf(production build + gzip,各 1 次)與 Worker 限速 ---
npx --no vite build --outDir "$W/dist" >/dev/null 2>&1
head -c 368640 /dev/urandom > "$W/dist/blob.bin"
out=$(bash "$WK/serve.sh" "$N-dist" "$P" 4175 -- node scripts/serve-dist.mjs "$W/dist" 2>&1); PORT_DIST=$(echo "$out" | sed -n 's/.*port=\([0-9]*\).*/\1/p')
if [ -n "$PORT_DIST" ]; then
  t "serve-dist 壞掉的網址回 400 且伺服器還活著" bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' 'http://127.0.0.1:$PORT_DIST/%E0%A4%A')\" = 400 ] && curl -sf -o /dev/null http://127.0.0.1:$PORT_DIST/index.html"
  t "serve-dist 擋住 dist 以外的路徑" bash -c "[ \"\$(curl -s -o /dev/null -w '%{http_code}' --path-as-is 'http://127.0.0.1:$PORT_DIST/..%2F..%2Fetc%2Fhosts')\" != 200 ]"
  JS=$(cd "$W/dist" && ls assets/*.js | head -1)
  t "serve-dist gzip 壓縮 JS($JS)" bash -c "curl -s -H 'Accept-Encoding: gzip' -o /dev/null -w '%header{content-encoding}' http://127.0.0.1:$PORT_DIST/$JS | grep -q gzip"
  cat > tests/perf/zz-worker.perf.spec.ts <<'TS'
import { expect, test } from '@playwright/test';
import { newPage, throttle } from './lib';
test('worker fetch is throttled', async ({ browser }) => {
  const page = await newPage(browser, 'desktop');
  await page.goto('/');
  await throttle(page, 1);
  const ms = await page.evaluate(() => new Promise<number>((res) => {
    const src = "onmessage = async (e) => { const t0 = performance.now(); await (await fetch(e.data + '/blob.bin?' + Math.random())).arrayBuffer(); postMessage(performance.now() - t0); };";
    const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    w.onmessage = (e) => res(e.data); w.postMessage(location.origin);
  }));
  console.log('worker-fetch-ms', ms);
  expect(ms).toBeGreaterThan(2000);
});
TS
  t "Worker 內 fetch 360 KB 在 Slow 4G 下 > 2 秒" env PORT="$PORT_DIST" PERF_OUTPUT_DIR="$W/perf-out" npx --no playwright test -c tests/perf/playwright.perf.config.ts zz-worker
  rm tests/perf/zz-worker.perf.spec.ts
  t "perf 首屏 / 場景切換(各 1 次,desktop)" env PORT="$PORT_DIST" PERF_RUNS=1 PERF_VIEW=desktop PERF_RESULTS_DIR="$W/perf" PERF_OUTPUT_DIR="$W/perf-out" npx --no playwright test -c tests/perf/playwright.perf.config.ts first-screen scene-switch
  # soak 照 agent 的做法:經 serve.sh + bg-job.mjs 在背景執行,輪詢狀態,stop.sh 收掉
  out=$(bash "$WK/serve.sh" "$N-soak" "$P" 4190 -- node "$K/scripts/bg-job.mjs" -- env PERF_BASE_URL="http://127.0.0.1:$PORT_DIST" PERF_RUNS=1 PERF_VIEW=desktop PERF_RESULTS_DIR="$W/perf" PERF_OUTPUT_DIR="$W/perf-out" node_modules/.bin/playwright test -c tests/perf/playwright.perf.config.ts soak 2>&1)
  PORT_SOAK=$(echo "$out" | sed -n 's/.*port=\([0-9]*\).*/\1/p'); st=""
  if [ -n "$PORT_SOAK" ]; then
    for _ in $(seq 1 600); do st=$(curl -s "http://127.0.0.1:$PORT_SOAK/"); echo "$st" | grep -q '"state":"done"' && break; sleep 1; done
    [ "$(jget "$st" 'j.state + ":" + j.code')" = "done:0" ] && ok "soak 經 serve.sh + bg-job 背景執行並結束碼 0" || bad "soak(bg-job)" "$st $(tail -20 "$WEB_DEV_KIT_TMP/$N-soak/server.log")"
  else bad "啟動 bg-job" "$out"; fi
  bash "$WK/stop.sh" "$N-soak" >/dev/null 2>&1
  if [ -n "$PORT_SOAK" ]; then t "bg-job 已停止(埠釋放)" bash -c "! lsof -nP -iTCP:$PORT_SOAK -sTCP:LISTEN -t >/dev/null 2>&1"; fi
  t "perf 首屏(phone 844×390@3x)" env PORT="$PORT_DIST" PERF_RUNS=1 PERF_VIEW=phone PERF_RESULTS_DIR="$W/perf" PERF_OUTPUT_DIR="$W/perf-out" npx --no playwright test -c tests/perf/playwright.perf.config.ts first-screen
  t "perf 結果寫進 jsonl" test "$(wc -l < "$W/perf/perf.jsonl" | tr -d ' ')" = 4
else bad "啟動 serve-dist" "$out"; fi
bash "$WK/stop.sh" "$N-dist" >/dev/null 2>&1
t "專案內沒有建置 / E2E / perf 輸出(dist、test-results、perf results)" test ! -e "$P/dist" -a ! -e "$P/tests/e2e/test-results" -a ! -e "$P/tests/perf/results"

echo "---- $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
