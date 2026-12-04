// game-art-kit:素材改風格的「原檔名詞幹」工具(restyle.mjs plan-sources 與 validate.mjs plan 共用)。純 Node。
// 詞幹 = 原檔名 / 圖集 frame 名 / 網址路徑拆出的詞(非字母數字切開、camelCase 與字母數字交界切開、小寫、長度 ≥ 3、不是純數字、
// 不在通用詞清單 templates/restyle-roles.json 的 generic_words),只存 sha256 前 16 碼(plan.json 不留原檔名)。
// 比對時另外試單數形(-s / -es / -ies → -y),兩邊都做。
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ROLES_FILE = join(KIT, 'templates', 'restyle-roles.json');
export const hash16 = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

let cached;
export function genericWords() {
  if (cached) return cached;
  const t = JSON.parse(readFileSync(ROLES_FILE, 'utf8'));
  cached = new Set([...(t.generic_words ?? []), ...Object.keys(t.roles ?? {}).flatMap(words)].map(w => w.toLowerCase()));
  return cached;
}

export function words(s) {
  return String(s ?? '')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .replace(/(\p{L})(\p{N})/gu, '$1 $2').replace(/(\p{N})(\p{L})/gu, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u).map(w => w.toLowerCase()).filter(Boolean);
}
const singulars = (w) => [...new Set([w, w.endsWith('ies') ? w.slice(0, -3) + 'y' : w, w.endsWith('es') ? w.slice(0, -2) : w, w.endsWith('s') ? w.slice(0, -1) : w])].filter(x => x.length >= 3);
const usable = (w, generic) => w.length >= 3 && !/^\p{N}+$/u.test(w) && !generic.has(w);

// 名稱清單 → 排序過的雜湊清單
export function stemHashes(names, generic = genericWords()) {
  const out = new Set();
  for (const n of names) for (const w of words(n)) if (usable(w, generic)) for (const s of singulars(w)) if (!generic.has(s)) out.add(hash16(s));
  return [...out].sort();
}

// 文字裡命中原檔名詞幹的詞(去掉通用詞與 allowed);回傳命中的詞(原樣小寫)
export function stemHits(text, stemSet, allowed = [], generic = genericWords()) {
  // 允許詞連同它的單數 / 複數變化一起放行(允許 cherry 時 cherries 也不擋)
  const allow = new Set(allowed.map(a => String(a).toLowerCase()));
  const allowed_ = (w) => allow.has(w) || singulars(w).some(s => allow.has(s));
  const hits = new Set();
  for (const w of words(text)) {
    if (!usable(w, generic) || allowed_(w)) continue;
    if (singulars(w).some(s => !allow.has(s) && stemSet.has(hash16(s)))) hits.add(w);
  }
  return [...hits];
}

// 盤點結果 → plan 的 source_fingerprints(檔案雜湊 + PNG 像素雜湊 + 圖集 frame 像素雜湊,前 16 碼,不含檔名)與 source_stems
// 詞幹來源:每個圖片 / 圖集網址的主機名與路徑、frame 名稱、頁面網址(含轉址後)的主機名與路徑
// 多個 inventory(盤點 + 說明頁 / 可玩畫面那幾次)合併成一個:第一個的網址當主網址,其他的網址進 extra_urls;restyle.mjs plan-sources 與 validate.mjs plan 共用
export const mergeInventories = (invs) => ({ url: invs[0]?.url, final_url: invs[0]?.final_url, images: invs.flatMap(v => v?.images ?? []), atlases: invs.flatMap(v => v?.atlases ?? []), animations: invs.flatMap(v => Array.isArray(v?.animations) ? v.animations : []), extra_urls: invs.slice(1).flatMap(v => [v?.url, v?.final_url]) });
export function planSources(inv) {
  const fp = new Map();
  // 讀不到尺寸的圖(例如沒有 ispe 的 AVIF)照樣記指紋,尺寸寫 1(只有雜湊會被比對)
  const add = (h, w, ht) => { w = w > 0 ? w : 1; ht = ht > 0 ? ht : 1; if (typeof h === 'string' && /^[0-9a-f]{16,}$/.test(h)) { const k = h.slice(0, 16); if (!fp.has(k)) fp.set(k, { sha256: k, width: w, height: ht }); } };
  const names = [];
  const urlWords = (u) => { try { const x = new URL(u); names.push(x.hostname, decodeURIComponent(x.pathname)); } catch { if (u) names.push(String(u)); } };
  for (const u of [inv?.url, inv?.final_url, ...(inv?.extra_urls ?? [])]) urlWords(u);
  for (const im of inv?.images ?? []) { add(im.sha256, im.width, im.height); add(im.pixel_sha256, im.width, im.height); urlWords(im.url); for (const a of im.aliases ?? []) urlWords(a); }
  for (const at of inv?.atlases ?? []) {
    urlWords(at.url); if (at.image) urlWords(at.image);
    for (const f of at.frames ?? []) { names.push(f.name); add(f.sha256, f.frame_width ?? f.width, f.frame_height ?? f.height); }
  }
  // 動畫設定(Spine skeleton / 序列):網址與動畫名稱也是原作用語
  // 動畫名稱拆詞後去掉常見動作詞(loop、appear、highlight、win…):這些是一般用詞,不是原作題材,進 stems 會誤擋 plan 的描述
  for (const an of inv?.animations ?? []) { urlWords(an.url); for (const a of an.animations ?? []) names.push(words(a.name).filter(w => !ANIM_WORDS.has(w)).join(' ')); }
  return { source_fingerprints: [...fp.values()].sort((a, b) => a.sha256.localeCompare(b.sha256)), source_stems: stemHashes(names) };
}

export const ANIM_WORDS = new Set(['anim', 'anims', 'animation', 'loop', 'loops', 'looping', 'appear', 'appears', 'appearance', 'disappear', 'highlight', 'highlights', 'highlighted', 'hit', 'hits', 'glow', 'glows', 'intro', 'outro', 'idle', 'win', 'wins', 'winning', 'spin', 'spins', 'spinning', 'land', 'landing', 'lands', 'stop', 'start', 'end', 'show', 'hide', 'fade', 'enter', 'exit', 'open', 'close', 'play', 'shine', 'shake', 'bounce', 'pulse', 'blink', 'flash', 'burst', 'pop', 'drop', 'fall', 'sparkle', 'celebrate', 'celebration', 'payout', 'active', 'static', 'normal', 'default', 'trigger', 'expand', 'collect', 'move', 'turn', 'rotate', 'scale', 'zoom', 'out']);
// PNG 像素雜湊(重新編碼過的複本也認得):sha256("<寬>x<高>\n" + RGBA8),img = sprite.mjs decodePng 的結果
export const pixelHash = (img) => createHash('sha256').update(`${img.width}x${img.height}\n`).update(img.data).digest('hex');

// ---------- 中獎動畫偵測(inventory.mjs 盤點時用;結果只在 <tmp>/inventory.json,名稱不進 art/)----------
// 名稱像「符號中獎」演出 → win_like:名稱用 words() 拆開(_ - . 空白、camelCase、字母數字交界)後整詞比對 win / hit / celebrate / payout / highlight 等;
// twinkle、white、window 不會中;有 big / mega / super / epic / huge / ultra / grand / total / jackpot 的(BigWin、mega_win)是整體大獎演出,不算符號的中獎動畫
const WIN_WORDS = new Set(['win', 'wins', 'winning', 'winner', 'hit', 'hits', 'celebrate', 'celebration', 'payout', 'highlight', 'highlighted']);
// 大獎演出:big / mega / epic / huge / jackpot / super / grand / total / ultra 緊鄰 win 類詞(big_win、BigWin、mega_win、super_win);
// 不相鄰的照算符號的中獎動畫(big_fish_win、super_seven_win)
const NEAR_BIG = new Set(['big', 'mega', 'epic', 'huge', 'jackpot', 'super', 'grand', 'total', 'ultra']);
export const isWinLike = (name) => {
  const w = words(name), at = w.map((x, i) => WIN_WORDS.has(x) ? i : -1).filter(i => i >= 0);
  if (!at.length) return false;
  return !at.some(i => NEAR_BIG.has(w[i - 1]) || NEAR_BIG.has(w[i + 1]));
};
const maxTime = (v) => { let m = 0; const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) { if (k === 'time' && typeof y === 'number' && y > m) m = y; else walk(y); } }; walk(v); return m; };
// Spine skeleton JSON({skeleton, animations})→ 每個動畫的名稱與長度(秒 = 時間軸最大 time);Pixi spritesheet 的 animations → 名稱與格數
export function animationsFrom(obj, url) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !obj.animations || typeof obj.animations !== 'object' || Array.isArray(obj.animations)) return null;
  if (obj.skeleton && typeof obj.skeleton === 'object') {
    const list = Object.entries(obj.animations).map(([name, a]) => { const t = +maxTime(a).toFixed(3); return { name, ...(t > 0 ? { seconds: t } : {}), win_like: isWinLike(name) }; }); // 時間軸讀不到長度(0)就不寫 seconds
    return list.length ? { kind: 'spine', url, animations: list } : null;
  }
  // Pixi spritesheet:要有 frames 或 meta,animations 的值是 frame 名稱(字串)陣列
  if (!obj.frames && !obj.meta) return null;
  const list = Object.entries(obj.animations).filter(([, v]) => Array.isArray(v) && v.length >= 2 && v.every(x => typeof x === 'string')).map(([name, v]) => ({ name, frames: v.length, win_like: isWinLike(name) }));
  return list.length ? { kind: 'sequence', url, animations: list } : null;
}
// 動畫設定的計數(validate.mjs plan 與 inventory.mjs 摘要共用):逐個動畫以 kind|url|名稱去重(同一份 spritesheet 的 animations 與流水號序列、
// multipack、多個 inventory 重複載入都不會互相覆蓋);spine-binary(沒有名稱)以 url 計
export function animSummary(animations) {
  const named = new Map(), binary = new Set(), groups = new Set();
  for (const a of Array.isArray(animations) ? animations : []) {
    if (!a || typeof a !== 'object') continue;
    groups.add(`${a.kind}|${a.url}`);
    if (a.kind === 'spine-binary') { binary.add(String(a.url)); continue; }
    for (const x of Array.isArray(a.animations) ? a.animations : []) if (x && x.name != null) { const k = `${a.kind}|${a.url}|${x.name}`; named.set(k, (named.get(k) ?? false) || !!x.win_like); }
  }
  return { groups: groups.size, animations: named.size, win_like: [...named.values()].filter(Boolean).length, binary: binary.size };
}
// 同一個圖集網址的各頁(TexturePacker multipack 的 textures[]、Spine 多頁)先合併 frames 再找序列
export function atlasSequences(atlases) {
  const byUrl = new Map(); for (const a of atlases ?? []) { if (!byUrl.has(a.url)) byUrl.set(a.url, []); byUrl.get(a.url).push(...(a.frames ?? [])); }
  return [...byUrl].map(([url, frames]) => frameSequences({ url, frames })).filter(Boolean);
}
// 圖集裡「同名 + 流水號」的 frame(coin_win_0001…)→ 序列動畫:至少 4 張、尺寸都一樣、編號連續;
// 靜態編號圖不算:前綴少於 3 個字母(L1..L5)、或最後一個詞是 symbol / high / low / icon / card / line / payline / frame / button / number 類(symbol_01..08、win_line_01..20)
const SEQ_EXCLUDE = new Set(['symbol', 'symbols', 'sym', 'high', 'low', 'icon', 'icons', 'card', 'cards', 'item', 'items', 'line', 'lines', 'payline', 'paylines', 'frame', 'frames', 'btn', 'button', 'buttons', 'num', 'number', 'numbers', 'digit', 'digits', 'reel', 'reels', 'bg', 'level', 'lv']);
export function frameSequences(atlas) {
  const groups = new Map();
  // Spine atlas 的同名 region + index(coin index 0..3)以 index 當編號;其他從名稱結尾的數字取
  for (const f of atlas?.frames ?? []) {
    let prefix, n;
    if (Number.isInteger(f.index) && f.index >= 0) { prefix = String(f.name); n = f.index; }
    else { const m = /^(.*?)[-_. ]?(\d+)(\.[a-z0-9]+)?$/i.exec(String(f.name)); if (!m || !m[1]) continue; prefix = m[1]; n = Number(m[2]); }
    // 同一圖集用不同 query 重複載入、或多頁合併時同一張 frame 會出現兩次:(前綴, 編號) 去重
    if (!groups.has(prefix)) groups.set(prefix, []); const g = groups.get(prefix); if (!g.some(x => x.n === n)) g.push({ n, w: f.width, h: f.height });
  }
  const isSeq = (prefix, fs) => {
    const w = words(prefix);
    if (fs.length < 4 || prefix.replace(/[^a-z]/gi, '').length < 3 || !w.length || SEQ_EXCLUDE.has(w.at(-1))) return false;
    if (fs.some(f => f.w !== fs[0].w || f.h !== fs[0].h)) return false;
    const ns = [...new Set(fs.map(f => f.n))].sort((a, b) => a - b);
    return ns.length === fs.length && ns.at(-1) - ns[0] === ns.length - 1;
  };
  const list = [...groups].filter(([p, fs]) => isSeq(p, fs)).map(([name, fs]) => ({ name, frames: fs.length, win_like: isWinLike(name) }));
  return list.length ? { kind: 'sequence', url: atlas.url, animations: list } : null;
}
