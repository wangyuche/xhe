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
export const mergeInventories = (invs) => ({ url: invs[0]?.url, final_url: invs[0]?.final_url, images: invs.flatMap(v => v?.images ?? []), atlases: invs.flatMap(v => v?.atlases ?? []), extra_urls: invs.slice(1).flatMap(v => [v?.url, v?.final_url]) });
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
  return { source_fingerprints: [...fp.values()].sort((a, b) => a.sha256.localeCompare(b.sha256)), source_stems: stemHashes(names) };
}

// PNG 像素雜湊(重新編碼過的複本也認得):sha256("<寬>x<高>\n" + RGBA8),img = sprite.mjs decodePng 的結果
export const pixelHash = (img) => createHash('sha256').update(`${img.width}x${img.height}\n`).update(img.data).digest('hex');
