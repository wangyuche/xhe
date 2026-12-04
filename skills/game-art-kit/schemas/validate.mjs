#!/usr/bin/env node
// 無依賴的最小 JSON Schema 驗證器(只支援本目錄兩份 schema 用到的關鍵字),外加素材介面的語意檢查。
// 用法:node validate.mjs needs|assets <檔案.json> [--root <art/assets 目錄>]
//       node validate.mjs plan <art/restyle/plan.json> [--inventory <inventory.json>]...(可多個,合併比對)
//   plan(素材改風格):格式 + 語意(win_anim 只在 symbol-*、--inventory 看到像中獎演出的動畫時每個 symbol 都要標 win_anim 且至少一個 has: true、source_url 是本機 / 區網位址 → 要改寫成 "<local>"、nineSlice 在尺寸內、stretch_to 的項目交付比例 = 生成比例(差 ≤ 3%)、logo 要有 title)
//   + 原檔名詞幹:subject / skipped.what / trials.interpretation 的每個詞(去通用詞、去 allowed_stems)雜湊後和 source_stems 比對,命中列出詞;
//   --inventory:另用盤點結果重算詞幹一起比對,並檢查 plan 的 source_fingerprints / source_stems 沒有漏(漏了 → 用 restyle.mjs plan-sources 重產)。
//   結束碼 0 通過;1 不通過(stdout 印 {"ok":false,"errors":[…]});2 用法錯誤。
// 也可 import:import { validate } from './validate.mjs';validate('needs', obj, { root }) → 錯誤字串陣列。
// 支援的關鍵字:type、const、enum、pattern、minLength、minimum、maximum、exclusiveMinimum、minItems、maxItems、items、
//   properties、required、additionalProperties:false、$ref(#/$defs/…)、allOf、if / then / else;
//   自訂:forbidden(列出的鍵不得出現)、uniqueBy(陣列元素該欄位不得重複)。
import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
// stems.mjs 只有 plan 驗證要用:動態載入。stack-pixi 只把 validate.mjs 與兩個 schema 複製進遊戲專案,那裡沒有 stems.mjs,needs / assets 驗證不能因此壞掉
let stemsMod = null;
try { stemsMod = await import('../scripts/stems.mjs'); }
catch (e) { if (e?.code !== 'ERR_MODULE_NOT_FOUND' || !String(e?.message).includes('stems.mjs')) throw e; stemsMod = null; } // 只有「檔案不存在」才當成沒有;其他錯誤照實丟出

const HERE = dirname(fileURLToPath(import.meta.url));
const KNOWN = new Set(['$comment', 'type', 'const', 'enum', 'pattern', 'minLength', 'minimum', 'maximum', 'exclusiveMinimum', 'minItems', 'maxItems',
  'items', 'properties', 'required', 'additionalProperties', '$ref', 'allOf', 'if', 'then', 'else', 'forbidden', 'uniqueBy', '$defs']);

const typeOk = (t, v) => t === 'object' ? v !== null && typeof v === 'object' && !Array.isArray(v)
  : t === 'array' ? Array.isArray(v) : t === 'integer' ? Number.isInteger(v) : t === 'number' ? typeof v === 'number' && Number.isFinite(v)
  : typeof v === t;

function check(schema, v, path, root, errs) {
  for (const k of Object.keys(schema)) if (!KNOWN.has(k)) throw new Error(`schema 用了不支援的關鍵字 ${k}(${path})`);
  if (schema.$ref) {
    const m = /^#\/\$defs\/(.+)$/.exec(schema.$ref);
    if (!m || !root.$defs?.[m[1]]) throw new Error(`無法解析 $ref ${schema.$ref}`);
    check(root.$defs[m[1]], v, path, root, errs);
  }
  const err = (msg) => errs.push(`${path || '(根)'}: ${msg}`);
  if (schema.type && !typeOk(schema.type, v)) return err(`應為 ${schema.type}`);
  if ('const' in schema && v !== schema.const) err(`應為 ${JSON.stringify(schema.const)}`);
  if (schema.enum && !schema.enum.includes(v)) err(`應為 ${schema.enum.map(x => JSON.stringify(x)).join(' / ')} 之一`);
  if (typeof v === 'string') {
    if (schema.pattern && !new RegExp(schema.pattern).test(v)) err(`不符合 ${schema.pattern}`);
    if (schema.minLength != null && v.length < schema.minLength) err(`長度至少 ${schema.minLength}`);
  }
  if (typeof v === 'number') {
    if (schema.minimum != null && v < schema.minimum) err(`應 ≥ ${schema.minimum}`);
    if (schema.maximum != null && v > schema.maximum) err(`應 ≤ ${schema.maximum}`);
    if (schema.exclusiveMinimum != null && v <= schema.exclusiveMinimum) err(`應 > ${schema.exclusiveMinimum}`);
  }
  if (Array.isArray(v)) {
    if (schema.minItems != null && v.length < schema.minItems) err(`至少 ${schema.minItems} 項`);
    if (schema.maxItems != null && v.length > schema.maxItems) err(`最多 ${schema.maxItems} 項`);
    if (schema.items) v.forEach((x, i) => check(schema.items, x, `${path}[${i}]`, root, errs));
    if (schema.uniqueBy) {
      const seen = new Set();
      for (const x of v) { const key = x?.[schema.uniqueBy]; if (seen.has(key)) err(`${schema.uniqueBy} 重複:${key}`); seen.add(key); }
    }
  }
  if (typeOk('object', v)) {
    const own = (o, k) => Object.prototype.hasOwnProperty.call(o ?? {}, k);
    for (const r of schema.required ?? []) if (!own(v, r)) err(`缺少 ${r}`);
    for (const f of schema.forbidden ?? []) if (own(v, f)) err(`不可有 ${f}`);
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (own(v, k)) check(s, v[k], path ? `${path}.${k}` : k, root, errs);
    if (schema.additionalProperties === false) for (const k of Object.keys(v)) if (!own(schema.properties, k)) err(`未知欄位 ${k}`);
  }
  for (const s of schema.allOf ?? []) check(s, v, path, root, errs);
  if (schema.if) {
    const sub = []; check(schema.if, v, path, root, sub);
    if (sub.length === 0) { if (schema.then) check(schema.then, v, path, root, errs); }
    else if (schema.else) check(schema.else, v, path, root, errs);
  }
}

const IMAGE = new Set(['sprite', 'frames', 'tile', 'background', 'ui']);

// 語意檢查(schema 表達不了的)
function semantic(kind, obj, root, errs) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  const list = kind === 'needs' ? obj.needs : obj.assets;
  if (!Array.isArray(list)) return;
  list.forEach((a, i) => { try { semanticItem(kind, a, i, root, errs); } catch (e) { errs.push(`${kind}[${i}]: 格式錯誤,無法檢查(${e.message})`); } });
}

// stack-pixi build-assets 的 frames 打包(stack-pixi SKILL.md「frames 打包」;和 sprite.mjs packedFrames 同一套,這裡內嵌是因為
// validate.mjs 會被複製到遊戲專案的 scripts/schemas/,不能 import kit 的 scripts/):FRAME_PAD 8、FRAME_ALIGN 16,有任一 columns 放得進就算可以
function packedFits(count, fw, fh) {
  const up = (n) => Math.ceil(n / 16) * 16, sx = up(fw + 16), sy = up(fh + 16);
  for (let c = 1; c <= count; c++) if (c * sx <= 2048 && Math.ceil(count / c) * sy <= 2048) return true;
  return false;
}

function semanticItem(kind, a, i, root, errs) {
  {
    const p = `${kind}[${i}](${a?.id})`;
    if (!a || typeof a !== 'object') return;
    // schema 已報錯的項目(型別可能不對)不做語意檢查,避免丟例外
    if (errs.some(e => new RegExp(`^${kind}\\[${i}\\][.:\\[]`).test(e))) return;
    if (a.nineSlice && a.width && a.height) {
      const [t, r, b, l] = a.nineSlice;
      if (t + b >= a.height || l + r >= a.width) errs.push(`${p}: nineSlice 切線超出尺寸`);
    }
    if (kind === 'needs' && a.width && a.height && a.density) {
      // 和 sprite.mjs density 同樣取整:寬無條件捨去、高用實際 density 四捨五入
      // frames 和 sprite.mjs density 一致:寬向下取偶數,高 = 用那個寬的 density 換算後最近的偶數
      const fr = a.type === 'frames', W0 = Math.floor(a.width * a.density + 1e-9), W = fr && W0 % 2 && W0 > 2 ? W0 - 1 : W0, n = a.frames?.count ?? 1;
      const dens = +(W / a.width).toFixed(4), H = fr ? Math.max(2, 2 * Math.round((a.height * dens) / 2)) : Math.round(a.height * dens);
      const cols = Math.max(1, Math.min(n, Math.floor(2048 / W))), rows = Math.ceil(n / cols);
      if (fr && W < 2) errs.push(`${p}: frames 的 1x 格寬至少 2 px(要是偶數);提高 density 或顯示寬(sprite.mjs density 同樣拒絕)`);
      else if (Math.max(W, H) > 2048 || H * rows > 2048) errs.push(`${p}: 顯示尺寸 × density 超過 2048(PX-RES-01);降低 density 或不指定(交給 sprite.mjs density 算)`);
      else if (a.type === 'frames' && !packedFits(n, W, H)) errs.push(`${p}: frames 加 gutter 打包後超過 2048(stack-pixi build-assets 每格四邊 8 px、格距對齊 16;PX-RES-04 / 06);降低 density、減少格數,或不指定 density(交給 sprite.mjs density 算)`);
    }
    if (kind !== 'assets') return;
    const files = a.files ?? [];
    if (IMAGE.has(a.type)) {
      if (files.length !== 1 || !files[0].endsWith('.png')) errs.push(`${p}: 圖類素材應恰好一個 .png`);
    } else if (['sfx', 'bgm'].includes(a.type)) {
      const exts = files.map(f => f.split('.').pop()).sort().join(',');
      if (exts !== 'm4a,ogg') errs.push(`${p}: 音訊應恰好有 .ogg 與 .m4a 各一`);
    }
    for (const f of files) {
      if (!f.startsWith(`${a.group}/`)) errs.push(`${p}: 檔案 ${f} 應放在 ${a.group}/ 下`);
      if (f.split('/').pop().replace(/\.(png|ogg|m4a)$/, '') !== a.id) errs.push(`${p}: 檔名 ${f} 應為 <group>/${a.id}.<副檔名>`);
    }
    if (a.frames && a.width && a.density) {
      const fw = a.frames.frameWidth, fh = a.frames.frameHeight;
      // 高:sprite.mjs density 把 frames 的高就近調成偶數,和四捨五入最多差 1
      if (Math.abs(fw - a.width * a.density) > 1 || Math.abs(fh - Math.round(a.height * a.density)) > 1) errs.push(`${p}: frames.frameWidth/frameHeight ${fw}×${fh} 應為顯示 × density(約 ${Math.round(a.width * a.density)}×${Math.round(a.height * a.density)})`);
      else if (fw % 2 || fh % 2) errs.push(`${p}: frames.frameWidth/frameHeight ${fw}×${fh} 要是偶數(遊戲端 0.5x 要剛好一半;用 sprite.mjs density 算)`);
    }
    if (a.frames) {
      const { count, columns, frameWidth, frameHeight } = a.frames;
      if (columns > count) errs.push(`${p}: frames.columns 不可大於 count`);
      if (frameWidth * columns > 2048) errs.push(`${p}: sheet 寬 ${frameWidth * columns} 超過 2048,應換行(減少 columns)`);
      if (frameHeight * Math.ceil(count / columns) > 2048) errs.push(`${p}: sheet 高超過 2048`);
    }
    if (a.stretchTo && a.nineSlice) {
      const [t, r, b, l] = a.nineSlice, [sw, sh] = a.stretchTo;
      if (t + b >= sh || l + r >= sw) errs.push(`${p}: stretchTo ${sw}×${sh} 放不下 nineSlice 的四邊(上下 ${t + b}、左右 ${l + r})`);
    }
    if (a.nineSlice && a.nineSlice1x && a.density) {
      const want = a.nineSlice.map(x => Math.round(x * a.density));
      if (want.join() !== a.nineSlice1x.join()) errs.push(`${p}: nineSlice1x 應為 ${JSON.stringify(want)}(nineSlice × density 四捨五入)`);
    }
    if (root) for (const f of files) {
      const abs = resolve(root, f);
      if (!abs.startsWith(resolve(root) + sep)) errs.push(`${p}: 檔案路徑 ${f} 跑出 root`);
      else if (!existsSync(abs) || !statSync(abs).isFile()) errs.push(`${p}: 檔案不存在 ${f}`);
      else if (f.endsWith('.png') && a.width && a.density) {
        // 實際 PNG 尺寸 = 1x(frames 是整張 sheet)
        const b = readFileSync(abs);
        if (b.length >= 24 && b.toString('ascii', 1, 4) === 'PNG') {
          const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
          const fw = a.frames ? a.frames.frameWidth * a.frames.columns : Math.round(a.width * a.density);
          const fh = a.frames ? a.frames.frameHeight * Math.ceil(a.frames.count / a.frames.columns) : Math.round(a.height * a.density);
          if (Math.abs(w - fw) > 1 || Math.abs(h - fh) > 1) errs.push(`${p}: ${f} 實際 ${w}×${h},應為 ${fw}×${fh}`);
        } else errs.push(`${p}: ${f} 不是 PNG`);
      }
    }
  }
}

export function isLocalUrl(u) {
  let h; try { h = new URL(u).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, ''); } catch { return false; }
  if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h) || /^fe[c-f][0-9a-f]:/.test(h)) return true;
  // 內網常見的網域尾碼與單段主機名(例如 http://nas:8080/)
  if (/\.(localhost|local|lan|internal|intranet|corp|home|home\.arpa|localdomain|private)$/.test(h)) return true;
  if (!h.includes('.') && !h.includes(':')) return true;
  // IPv4-mapped IPv6(::ffff:c0a8:105 / ::ffff:192.168.1.5)轉回 IPv4 再判斷
  // 內嵌 IPv4 的 IPv6:IPv4-mapped(::ffff:)、IPv4-compatible(::)、NAT64(64:ff9b::)
  const mapped = /^(?:::ffff:|::|64:ff9b::)(?:(\d{1,3}(?:\.\d{1,3}){3})|([0-9a-f]{1,4}):([0-9a-f]{1,4}))$/.exec(h);
  if (mapped) h = mapped[1] ?? [parseInt(mapped[2], 16) >> 8, parseInt(mapped[2], 16) & 255, parseInt(mapped[3], 16) >> 8, parseInt(mapped[3], 16) & 255].join('.');
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h); if (!m) return false;
  const [a, b] = [+m[1], +m[2]];
  return a === 0 || a === 127 || a === 10 || (a === 198 && (b === 18 || b === 19)) || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}
const RATIO = { square: 1, portrait: 2 / 3, landscape: 3 / 2 };
// 中獎動畫的需求 id:symbol.high1 → anim.high1-win(restyle.mjs needs / anims 共用)
export const WIN_ANIM = { group: 'anim', count: 8, fps: 12 };
export const winAnimId = (item) => `anim.${String(item.id).split('.').slice(1).join('.')}-win`;
// 素材改風格 plan 的語意檢查與原檔名詞幹比對
function planSemantic(obj, inventory, errs) {
  if (!stemsMod) { errs.push('plan 驗證需要 game-art-kit 的 scripts/stems.mjs(請從 game-art-kit/schemas 執行 validate.mjs)'); return; }
  const { stemHits, planSources } = stemsMod;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
  const items = Array.isArray(obj.items) ? obj.items : [];
  items.forEach((a, i) => {
    const p = `items[${i}](${a?.id})`;
    if (!a || typeof a !== 'object' || errs.some(e => e.startsWith(`items[${i}].`) || e.startsWith(`items[${i}]:`) || e.startsWith(`items[${i}](`))) return;
    if (a.nineSlice && a.width && a.height) {
      const [t, r, b, l] = a.nineSlice;
      if (t + b >= a.height || l + r >= a.width) errs.push(`${p}: nineSlice 切線超出尺寸`);
    }
    if (a.stretch_to && a.width && a.height && RATIO[a.gen_aspect]) {
      const ratio = (a.width / a.height) / RATIO[a.gen_aspect];
      if (Math.abs(ratio - 1) > 0.03) errs.push(`${p}: 有 stretch_to 的項目交付比例要等於生成比例 ${a.gen_aspect}(現在 ${a.width}×${a.height})`);
      const [t, r, b, l] = a.nineSlice ?? [0, 0, 0, 0];
      if (t + b >= a.stretch_to[1] || l + r >= a.stretch_to[0]) errs.push(`${p}: stretch_to 放不下 nineSlice 的四邊`);
    }
    if (typeof a.id === 'string' && /^area\./.test(a.id)) errs.push(`${p}: id 不能以 area. 開頭(layout.json 的 area.* 是程式畫的區域)`);
    if (typeof a.id === 'string' && (/-(\d+|slices)$/.test(a.id) || /\.clean$/.test(a.id))) errs.push(`${p}: id 不能以 -數字、-slices 或 .clean 結尾(和後處理的檔名衝突),改用 . 分段,例如 ui.btn.2`);
    if (a.role === 'logo' && !obj.title) errs.push(`${p}: logo 要有 plan.title(簡報的「新標題」);沒給新標題的 logo 列進 skipped`);
    if (a.win_anim && !String(a.role).startsWith('symbol-')) errs.push(`${p}: win_anim 只用在 symbol-* 項目`);
    if (a.win_anim && !a.win_anim.has && (a.win_anim.seconds != null || a.win_anim.source != null)) errs.push(`${p}: win_anim.has 是 false 時不寫 seconds / source`);
    if (a.win_anim?.has && typeof a.id === 'string') { const aid = winAnimId(a); if (items.some(b => b?.id === aid)) errs.push(`${p}: 中獎動畫的 id ${aid} 和既有 item 撞名`); const twin = items.slice(0, i).find(b => b?.win_anim?.has && typeof b.id === 'string' && winAnimId(b) === aid); if (twin) errs.push(`${p}: 中獎動畫的 id ${aid} 和 ${twin.id} 產生的一樣(不同 group 同名):改其中一個 item 的名稱`); }
  });
  // 中獎動畫:盤點看到像中獎演出的動畫 → 每個 symbol 都要明確標 win_anim(有 / 沒有),而且至少一個有(漏標 = 第二次不會做 anim.*-win)
  if (inventory) {
    // 多個 inventory(盤點 + 說明頁…)會重複載入同一份 spritesheet:動畫組以 kind + url、動畫以 url + name 去重
    const anims = [...new Map((Array.isArray(inventory.animations) ? inventory.animations : []).filter(a => a && typeof a === 'object').map(a => [`${a.kind}|${a.url}`, a])).values()];
    const winLike = new Set(anims.flatMap(a => Array.isArray(a?.animations) ? a.animations.filter(x => x?.win_like).map(x => `${a.url}|${x.name}`) : [])).size;
    // 有動畫設定、但沒有像中獎的名稱(Spine 二進位 .skel 讀不到名稱、名稱藏在 JS bundle、只有大獎演出):一樣要每個符號明確標 win_anim(至少 has: false),或寫 win_anim_confirmed_none
    if (!winLike && anims.length) {
      const syms = items.filter(a => typeof a?.role === 'string' && a.role.startsWith('symbol-'));
      const undecided = syms.filter(a => !a.win_anim).map(a => a.id), bin = anims.filter(a => a?.kind === 'spine-binary').length;
      if (undecided.length && obj.win_anim_confirmed_none !== true) errs.push(`win_anim:盤點看到 ${anims.length} 組動畫設定${bin ? `(其中 ${bin} 個是 Spine 二進位,讀不到動畫名稱)` : ''},但認不出哪些是中獎演出;這些符號沒標 win_anim:${undecided.join(', ')}(依截圖判斷每個符號寫 {"has": true|false},或確定都沒有時在 plan 寫 "win_anim_confirmed_none": true;回報要列出請使用者確認)`);
    }
    if (winLike) {
      const syms = items.filter(a => typeof a?.role === 'string' && a.role.startsWith('symbol-'));
      const undecided = syms.filter(a => !a.win_anim).map(a => a.id);
      if (undecided.length) errs.push(`win_anim:盤點看到 ${winLike} 個像中獎演出的動畫,這些符號沒標 win_anim:${undecided.join(', ')}(對照 <tmp>/inv/inventory.json 的 animations 與截圖:有中獎動畫寫 {"has": true, "seconds": <長度>, "source": "spine|sequence|screen"},沒有寫 {"has": false};只寫有無與長度,不寫原動畫名稱)`);
      else if (syms.length && !syms.some(a => a.win_anim.has) && obj.win_anim_confirmed_none !== true) errs.push(`win_anim:盤點看到 ${winLike} 個像中獎演出的動畫,但沒有任何符號標 has: true;對照 inventory.json 的 animations 確認哪些符號有中獎動畫,確定都沒有才在 plan 寫 "win_anim_confirmed_none": true(回報要列出請使用者確認)`);
    }
  }
  if (obj.win_anim_confirmed_none === true && items.some(a => a?.win_anim?.has)) errs.push('win_anim_confirmed_none 是 true,但有符號標 win_anim.has: true(互相矛盾,拿掉其中一個)');
  // 本機 / 區網網址不進 git(scrub-check 也會命中):改寫成 "<local>"
  // 只存 origin + 路徑:查詢字串、# 與帳密常帶 token / 玩家帳號(環境值不進 git)
  if (typeof obj.source_url === 'string' && obj.source_url !== '<local>') { try { const x = new URL(obj.source_url); if (x.search || x.hash || x.username || x.password) errs.push(`source_url: 只寫 origin + 路徑(去掉 ? 之後的查詢字串、# 與帳密,常含 token / 帳號):改成 ${x.origin}${x.pathname}`); } catch { /* schema 已檢查格式 */ } }
  if (typeof obj.source_url === 'string' && obj.source_url !== '<local>' && isLocalUrl(obj.source_url)) errs.push(`source_url: 是本機或區網位址,不寫進 plan(環境值不進 git):改寫成 "<local>"`);
  // 原檔名詞幹
  const stems = new Set(Array.isArray(obj.source_stems) ? obj.source_stems : []);
  if (inventory) {
    const src = planSources(inventory);
    const missF = src.source_fingerprints.filter(f => !(Array.isArray(obj.source_fingerprints) ? obj.source_fingerprints : []).some(g => g?.sha256 === f.sha256)).length;
    const missS = src.source_stems.filter(h => !stems.has(h)).length;
    if (missF) errs.push(`source_fingerprints 少了 ${missF} 筆(和盤點結果不符):用 restyle.mjs plan-sources --inventory 重產`);
    if (missS) errs.push(`source_stems 少了 ${missS} 筆(和盤點結果不符):用 restyle.mjs plan-sources --inventory 重產`);
    for (const h of src.source_stems) stems.add(h);
  }
  const allowed = Array.isArray(obj.allowed_stems) ? obj.allowed_stems : [];
  const texts = [
    ...items.map((a, i) => [`items[${i}](${a?.id}).subject`, a?.subject]),
    ...(Array.isArray(obj.skipped) ? obj.skipped : []).map((s, i) => [`skipped[${i}].what`, s?.what]),
    ...(Array.isArray(obj.trials) ? obj.trials : []).map((t, i) => [`trials[${i}].interpretation`, t?.interpretation]),
    ['title', obj.title], // logo 的字
    ...items.flatMap((a, i) => [[`items[${i}].id`, a?.id], [`items[${i}].group`, a?.group]]), // 會變成 art/assets 的檔名
  ];
  for (const [where, text] of texts) {
    if (typeof text !== 'string') continue;
    const hits = stemHits(text, stems, allowed);
    if (hits.length) errs.push(`${where}: 用了原素材檔名裡的詞 ${hits.join(', ')}(新題材不沿用原作;一般描述詞經使用者同意後寫進 allowed_stems)`);
  }
}

export function validate(kind, obj, { root, inventory } = {}) {
  if (!['needs', 'assets', 'plan'].includes(kind)) throw new Error(`kind 應為 needs、assets 或 plan`);
  const schema = JSON.parse(readFileSync(join(HERE, `${kind === 'plan' ? 'restyle-plan' : kind}.schema.json`), 'utf8'));
  const errs = [];
  check(schema, obj, '', schema, errs);
  if (kind === 'plan') planSemantic(obj, inventory, errs);
  else semantic(kind, obj, root, errs);
  return errs;
}

// skill 目錄常是連結:比 realpath
const isMain = (() => { try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const [kind, file, ...rest] = process.argv.slice(2);
  const ri = rest.indexOf('--root'); const root = ri >= 0 ? rest[ri + 1] : undefined;
  // --inventory 可給多次(盤點 + 說明頁那幾次):合併後一起比對
  const invFiles = []; let invBad = false; rest.forEach((a, k) => { if (a === '--inventory') { const v = rest[k + 1]; if (!v || v.startsWith('--')) invBad = true; else invFiles.push(v); } });
  const ii = invFiles.length ? 0 : -1, invFile = invFiles[0];
  if (!['needs', 'assets', 'plan'].includes(kind) || !file || (ri >= 0 && !root) || invBad || (ii >= 0 && kind !== 'plan') || (ri >= 0 && kind === 'plan')) {
    console.error('用法:node validate.mjs needs|assets <檔案.json> [--root <art/assets 目錄>] | plan <plan.json> [--inventory <inventory.json>]...'); process.exit(2);
  }
  let inventory;
  if (invFile) {
    let invs; try { invs = invFiles.map(f => { const v = JSON.parse(readFileSync(f, 'utf8')); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${f} 不是 inventory 物件`); return v; }); } catch (e) { console.error(`讀不到 inventory:${e.message}`); process.exit(2); }
    inventory = stemsMod ? stemsMod.mergeInventories(invs) : invs[0];
  }
  let obj;
  try { obj = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.log(JSON.stringify({ ok: false, errors: [`讀不到或不是 JSON:${e.message}`] })); process.exit(1); }
  const errors = validate(kind, obj, { root, inventory });
  console.log(JSON.stringify({ ok: errors.length === 0, errors }));
  process.exit(errors.length ? 1 : 0);
}
