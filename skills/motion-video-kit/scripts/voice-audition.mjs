#!/usr/bin/env node
// 社群層級的聲音試聽與選定(給 tts.mjs --voice-profile 用)。
// 用法:
//   node voice-audition.mjs --account <社群目錄> [--seeds 11,23,37]
//   node voice-audition.mjs --account <社群目錄> --engine bluemagpie [--seeds 1,2,3] [--rate 1.0]
//     BlueMagpie-TTS V2(獨立 HTTP 服務,位址見 bluemagpie.mjs):每個 seed 各念一次參考句(48 kHz);persona 的「- 描述:」只記錄在 audition.json、
//     不送出(伺服器用固定的實況主聲音),可省略;樣本長度 > 0.5 秒且 max_volume > −30 dB 才 ok(不重生:換 seed 就是換聲線)。
//     audition.json {createdAt, engine:"bluemagpie", description, ref, rate, sampleRate, model, samples:[{n,file,seed,ok,duration,sha256}]};
//     --choose 寫 voice.json {engine:"bluemagpie", seed, rate, sampleRate, sample, sampleSha256, chosenAt}。
//     讀 <社群目錄>/persona.md 的 `## 聲音` 段落子項 `- 描述:`(聲音設計描述)與 `- 參考句:`(缺 → 結束碼 2,訊息說缺哪個);
//     用 qwen3-tts-design 以每個 design seed 各念參考句(逐句 seed 固定 7;實際合成交給 tts.mjs,同樣去靜音 / 48 kHz / 不合格重生)
//     → <社群目錄>/voice-audition/<YYYYMMDD>/1.wav 2.wav 3.wav 與 audition.json
//       {createdAt, design, ref, seed, models:{design,base}, samples:[{n,file,designSeed,seed,ok,duration,sha256}]}。
//       同一天再試聽 → <YYYYMMDD>-2、-3…(不覆蓋舊的試聽,已選定的 voice.json 樣本雜湊才對得上)。
//   node voice-audition.mjs --choose <n> --account <社群目錄>
//     取最新一次試聽(audition.json 的 createdAt 最大)的第 n 個樣本(要 ok、檔案 sha256 與 audition.json 相同),
//     寫 <社群目錄>/voice.json:{engine:"qwen3", design, ref, designSeed, seed, models:{design,base}, sample, sampleSha256, chosenAt}
//     (sample = 相對社群目錄的路徑)。
// 寫入只限 --account 目錄底下:每一層目錄解析 realpath 後必須仍在社群目錄內;要寫的檔案是符號連結 → 拒絕。
// ComfyUI 位址由 game-art-kit comfy.mjs 自己讀本機設定,本腳本不碰。
// 結束碼:0 成功;1 有樣本重生 2 次仍不合格(audition.json 照寫,ok:false)或其他;2 參數 / persona / 路徑不合法;
//         3 ComfyUI 沒有 qwen3-tts-design;4 ComfyUI 逾時;5 連不上。
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, readdirSync, lstatSync, realpathSync, statSync, copyFileSync, renameSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, sep, relative } from 'node:path';
import { main, fail, parseArgs, isSeed, sha256File, comfyTtsModels, loadVoiceProfile, probeDuration, maxVolume, r3 } from './_lib.mjs';
import * as bm from './bluemagpie.mjs';

const USAGE = '用法:node voice-audition.mjs --account <社群目錄> [--seeds 11,23,37]\n      node voice-audition.mjs --account <社群目錄> --engine bluemagpie [--seeds 1,2,3] [--rate 1.0]\n      node voice-audition.mjs --choose <n> --account <社群目錄>';
const SEED = 7;   // 逐句 seed(同 tts.mjs 預設);寫進 voice.json,影片每句都用它
const TTS = fileURLToPath(new URL('./tts.mjs', import.meta.url));

main(async () => {
  const a = parseArgs(process.argv.slice(2), { '--account': 'v', '--choose': 'v', '--seeds': 'v', '--engine': 'v', '--rate': 'v' }, USAGE);
  const engine = a.engine ?? 'qwen3';
  if (!['qwen3', 'bluemagpie'].includes(engine)) fail('--engine 只能是 qwen3 或 bluemagpie', 2);
  if (a.choose !== undefined && (a.engine !== undefined || a.rate !== undefined)) fail('--choose 依最新一次試聽的 engine,不用給 --engine / --rate', 2);
  if (a.rate !== undefined && engine !== 'bluemagpie') fail('--rate 只給 --engine bluemagpie', 2);
  if (a._.length || !a.account) fail(USAGE, 2);
  if (a.choose !== undefined && a.seeds !== undefined) fail('--choose 與 --seeds 不能一起用', 2);
  let acct;
  try { acct = realpathSync(resolve(a.account)); } catch { fail(`找不到社群目錄 ${resolve(a.account)}`, 2); }
  if (!statSync(acct).isDirectory()) fail(`--account 要是目錄:${acct}`, 2);

  // 在社群目錄底下建目錄(逐層檢查 realpath,不跟著符號連結寫到外面)
  const inside = (p) => p === acct || p.startsWith(acct + sep);
  function safeDir(...parts) {
    let p = acct;
    for (const part of parts) {
      p = join(p, part);
      if (!existsSync(p) && !isLink(p)) mkdirSync(p);
      let r; try { r = realpathSync(p); } catch { fail(`${p} 是壞掉的符號連結,拒絕寫入`, 2); }
      if (!inside(r) || !statSync(r).isDirectory()) fail(`${p} 解析後不在社群目錄 ${acct} 內(或不是目錄),拒絕寫入`, 2);
    }
    return p;
  }
  const notLink = (f) => { if (isLink(f)) fail(`${f} 是符號連結,拒絕寫入`, 2); return f; };
  const isLink = (f) => { try { return lstatSync(f).isSymbolicLink(); } catch { return false; } };

  if (a.choose !== undefined) return choose();

  // ---------- 試聽 ----------
  const { design, ref } = readPersonaVoice(join(acct, 'persona.md'), engine === 'qwen3');
  if (engine === 'bluemagpie') return auditionBluemagpie();
  const seeds = (a.seeds ?? '11,23,37').split(',').map(x => x.trim());
  if (!seeds.every(x => /^\d+$/.test(x) && isSeed(Number(x)))) fail('--seeds 要是逗號分隔的 1 ~ 4294967295 整數', 2);
  const dseeds = seeds.map(Number);
  if (dseeds.length < 1 || dseeds.length > 6 || new Set(dseeds).size !== dseeds.length) fail('--seeds 要 1 ~ 6 個不重複的值', 2);

  const m = comfyTtsModels();
  if (!m.ok) fail(`comfy.mjs check 失敗(結束碼 ${m.code}):${m.error}`, [4, 5].includes(m.code) ? m.code : 1);
  if (!m.available) fail('ComfyUI 沒有可用的 qwen3-tts-design(comfy.mjs check 的 workflows_available)', 3);

  const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  safeDir('voice-audition');
  let name = ymd;
  for (let k = 2; existsSync(join(acct, 'voice-audition', name)) || isLink(join(acct, 'voice-audition', name)); k++) name = `${ymd}-${k}`;
  const dir = safeDir('voice-audition', name);
  const work = safeDir('voice-audition', name, '.work');
  const samples = [];
  let code = 0;
  try {
    // 一句的 storyboard:字幕不重要(試聽不出片),念的就是參考句
    const sb = join(work, 'sb.json');
    writeFileSync(notLink(sb), JSON.stringify({ scenes: [{ headline: [['試聽', '']], lines: [{ text: '試聽', say: ref }] }] }));
    dseeds.forEach((ds, k) => {
      const n = k + 1, out = safeDir('voice-audition', name, '.work', String(n));
      process.stderr.write(`試聽 ${n}/${dseeds.length}(design seed ${ds})\n`);
      const p = spawnSync('node', [TTS, sb, out, '--design', design, '--ref', ref, '--design-seed', String(ds), '--seed', String(SEED)],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024 });
      if (p.status !== 0 && p.status !== 1) fail(`第 ${n} 個試聽 tts.mjs 失敗(結束碼 ${p.status})`, [2, 3, 4, 5].includes(p.status) ? p.status : 1);
      let r; try { r = JSON.parse(readFileSync(join(out, 'tts.json'), 'utf8'))[0]; } catch { fail(`第 ${n} 個試聽沒有 tts.json`); }
      const file = `${n}.wav`, dest = notLink(join(dir, file));
      copyFileSync(join(out, r.file), dest);
      if (!r.ok) code = 1;
      samples.push({ n, file, designSeed: ds, seed: r.seed, ok: r.ok, duration: r.duration, sha256: sha256File(dest) });
    });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });   // 不留不完整的試聽(否則會被當成「最新一次」)
    throw e;
  } finally { rmSync(work, { recursive: true, force: true }); }
  const audition = { createdAt: new Date().toISOString(), design, ref, seed: SEED, models: { design: m.design, base: m.base }, samples };
  writeFileSync(notLink(join(dir, 'audition.json')), JSON.stringify(audition, null, 1));
  console.log(JSON.stringify({ dir, ...audition }));
  if (code) { console.error('有樣本重生 2 次仍不合格(ok:false,不能選定):換參考句或 --seeds 再試聽'); process.exit(code); }

  // ---------- BlueMagpie 試聽 ----------
  async function auditionBluemagpie() {
    const seeds = (a.seeds ?? '1,2,3').split(',').map(x => x.trim());
    if (!seeds.every(x => /^\d+$/.test(x) && isSeed(Number(x)))) fail('--seeds 要是逗號分隔的 1 ~ 4294967295 整數', 2);
    const ss = seeds.map(Number);
    if (ss.length < 1 || ss.length > 6 || new Set(ss).size !== ss.length) fail('--seeds 要 1 ~ 6 個不重複的值', 2);
    const rate = a.rate === undefined ? 1.0 : Number(a.rate);
    if (!(rate >= 0.5 && rate <= 2)) fail('--rate 要是 0.5 ~ 2 的數字', 2);
    const sampleRate = 48000;
    let h; try { h = await bm.health(); } catch (e) { fail(e.message, e.code ?? 1); }
    const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    safeDir('voice-audition');
    let name = ymd;
    for (let k = 2; existsSync(join(acct, 'voice-audition', name)) || isLink(join(acct, 'voice-audition', name)); k++) name = `${ymd}-${k}`;
    const dir = safeDir('voice-audition', name);
    const samples = []; let code = 0;
    try {
      for (const [k, seed] of ss.entries()) {
        const n = k + 1, file = `${n}.wav`, dest = notLink(join(dir, file));
        process.stderr.write(`試聽 ${n}/${ss.length}(BlueMagpie seed ${seed})\n`);
        try { await bm.synth({ text: ref, out: dest, seed, rate, sampleRate }); } catch (e) { fail(`第 ${n} 個試聽失敗:${e.message}`, e.code ?? 1); }
        const duration = r3(probeDuration(dest)), mv = maxVolume(dest), ok = duration > 0.5 && mv > -30;
        if (!ok) code = 1;
        samples.push({ n, file, seed, ok, duration, maxVolume: Number.isFinite(mv) ? mv : -91, sha256: sha256File(dest) });
      }
    } catch (e) { rmSync(dir, { recursive: true, force: true }); throw e; }
    const audition = { createdAt: new Date().toISOString(), engine: 'bluemagpie', description: design || null, ref, rate, sampleRate, model: h.model, samples };
    writeFileSync(notLink(join(dir, 'audition.json')), JSON.stringify(audition, null, 1));
    console.log(JSON.stringify({ dir, ...audition }));
    if (code) { console.error('有樣本太短或幾乎無聲(ok:false,不能選定):換參考句或 --seeds 再試聽'); process.exit(code); }
  }

  // ---------- 選定 ----------
  function choose() {
    if (!/^\d+$/.test(a.choose) || Number(a.choose) < 1) fail('--choose 要是正整數', 2);
    const n = Number(a.choose);
    const root = join(acct, 'voice-audition');
    if (!existsSync(root)) fail(`${acct} 還沒有試聽(先跑 voice-audition.mjs --account …)`, 2);
    let latest = null;
    for (const e of readdirSync(root)) {
      if (!/^\d{8}(-\d+)?$/.test(e)) continue;
      const f = join(root, e, 'audition.json');
      let j; try { if (!inside(realpathSync(f))) continue; j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
      if (typeof j.createdAt !== 'string') continue;
      if (!latest || j.createdAt > latest.j.createdAt) latest = { e, j };
    }
    if (!latest) fail(`${root} 沒有可用的 audition.json`, 2);
    const { e, j } = latest;
    const s = (j.samples ?? []).find(x => x.n === n);
    if (!s) fail(`最新一次試聽 ${e} 沒有第 ${n} 個樣本(有 ${(j.samples ?? []).map(x => x.n).join('、')})`, 2);
    if (!s.ok) fail(`最新一次試聽 ${e} 的第 ${n} 個樣本不合格(ok:false),不能選定`, 2);
    const wav = join(root, e, s.file);
    let real; try { real = realpathSync(wav); } catch { fail(`找不到樣本 ${wav}`, 2); }
    if (!inside(real)) fail(`${wav} 解析後不在社群目錄內`, 2);
    const sha = sha256File(real);
    if (sha !== s.sha256) fail(`樣本 ${wav} 的 sha256 和 audition.json 不同(檔案被改過),重新試聽`, 2);
    const sample = relative(acct, wav).split(sep).join('/'), chosenAt = new Date().toISOString();
    const profile = j.engine === 'bluemagpie'
      ? { engine: 'bluemagpie', seed: s.seed, rate: j.rate, sampleRate: j.sampleRate, sample, sampleSha256: sha, chosenAt }
      : { engine: 'qwen3', design: j.design, ref: j.ref, designSeed: s.designSeed, seed: s.seed, models: j.models, sample, sampleSha256: sha, chosenAt };
    const out = notLink(join(acct, 'voice.json')), tmp = notLink(join(acct, '.voice.json.tmp'));
    writeFileSync(tmp, JSON.stringify(profile, null, 1));
    try { loadVoiceProfile(tmp); } catch (err) { rmSync(tmp, { force: true }); throw err; }   // 寫出前用 tts.mjs 的同一套檢查
    renameSync(tmp, out);
    console.log(JSON.stringify({ voiceProfile: out, sha256: sha256File(out), ...profile }));
  }
});

// persona.md 的 `## 聲音` 段落:`- 描述:…`、`- 參考句:…`(全形或半形冒號)
function readPersonaVoice(file, needDesign = true) {
  let text; try { text = readFileSync(file, 'utf8'); } catch { fail(`讀不到 ${file}`, 2); }
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex(l => /^##\s+聲音\s*$/.test(l));
  if (start < 0) fail(`${file} 缺「## 聲音」段落(要有${needDesign ? '「- 描述:」與' : ''}「- 參考句:」)`, 2);
  let end = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l)); if (end < 0) end = lines.length;
  const sec = lines.slice(start + 1, end);
  const item = (k) => { for (const l of sec) { const mm = l.match(new RegExp(`^\\s*[-*]\\s*${k}\\s*[::]\\s*(.*)$`)); if (mm) return mm[1].trim(); } return ''; };
  const design = item('描述'), ref = item('參考句');
  const miss = [needDesign && !design && '「- 描述:」', !ref && '「- 參考句:」'].filter(Boolean);
  if (miss.length) fail(`${file} 的「## 聲音」缺${miss.join('與')}(內容不能空白)`, 2);
  return { design, ref };
}
