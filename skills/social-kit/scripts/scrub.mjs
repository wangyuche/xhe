#!/usr/bin/env node
// 掃描產出是否含 token、私鑰、簽名網址、私有 IP、本機路徑、設定值(金鑰路徑、bucket 名)。
//   node scrub.mjs <檔案或目錄>...
// 只掃文字檔(json / md / html / txt / log / jsonl);總覽頁內嵌的縮圖 base64 不掃。命中 → 結束碼 1,只印檔名、行號、種類(不印內容)。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { loadConfig, scanText, out, fail } from './_lib.mjs';

const targets = process.argv.slice(2);
if (!targets.length) fail('用法:node scrub.mjs <檔案或目錄>...', 2);
const cfg = loadConfig({ required: false });
const extra = [cfg.SK_GCS_SA_KEY_FILE, cfg.SK_GCS_BUCKET].filter(Boolean);
const TEXT = new Set(['.json', '.jsonl', '.md', '.html', '.txt', '.log']);
const hits = [];
let files = 0;
function walk(p) {
  if (!existsSync(p)) fail(`不存在:${p}`, 2);
  const st = statSync(p);
  if (st.isDirectory()) { for (const f of readdirSync(p)) walk(join(p, f)); return; }
  if (!TEXT.has(extname(p).toLowerCase())) return;
  files++;
  const t = readFileSync(p, 'utf8').replace(/data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, '');
  for (const h of scanText(t, { extra })) hits.push({ file: p, ...h });
}
targets.forEach(walk);
out({ files, hits: hits.length, details: hits.map((h) => ({ file: h.file.split('/').slice(-4).join('/'), line: h.line, kind: h.kind })) });
process.exit(hits.length ? 1 : 0);
