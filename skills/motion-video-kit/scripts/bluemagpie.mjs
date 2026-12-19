#!/usr/bin/env node
// BlueMagpie-TTS V2(區網獨立 HTTP 服務,不是 ComfyUI)的共用客戶端:voice-audition.mjs(試聽)與 short-video-kit codex-live.mjs(整段旁白)使用。
// 位址:環境變數 BLUEMAGPIE_URL > ~/.config/game-art-kit/config 的 `BLUEMAGPIE_URL=`(和 ComfyUI 位址同一個本機設定檔;不寫進任何 repo 檔案、產出或回報)。
// API:GET /health → {ok, model, default_seed, description, native_sample_rate};
//      POST /tts JSON {text, seed, rate, sample_rate} → audio/wav(header X-Seed、X-Seconds;錯誤回 JSON {error})。
//   - 一次送整篇,不要逐句送再拼接;固定 seed 才維持同一聲線;不送 description(伺服器用固定的實況主聲音);伺服器一次處理一個請求(排隊)。
//   - 輸出含官方浮水印:成品要標示「AI 合成語音」。
// CLI:
//   node bluemagpie.mjs health
//   node bluemagpie.mjs tts --text-file <檔> --out <wav> [--seed 1] [--rate 1.0] [--sample-rate 48000] [--timeout 180]
//     → stdout {ok, file, seconds, seed, sampleRate, bytes};不印位址。
// 結束碼:0 成功;1 服務回錯誤 / 輸出不是 WAV;2 參數 / 沒設定位址;4 逾時;5 連不上。
import { readFileSync, writeFileSync, renameSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

export class BmError extends Error { constructor(m, code = 1) { super(m); this.code = code; } }
export const SAMPLE_RATES = [16000, 24000, 44100, 48000];

export function bluemagpieUrl() {
  let u = process.env.BLUEMAGPIE_URL;
  if (!u) {
    const f = join(homedir(), '.config', 'game-art-kit', 'config');
    if (existsSync(f)) { const m = readFileSync(f, 'utf8').match(/^\s*(?:export\s+)?BLUEMAGPIE_URL\s*=\s*(["']?)([^"'\s#]+)\1\s*(?:#.*)?$/m); if (m) u = m[2]; }
  }
  if (!u) throw new BmError('找不到 BlueMagpie 位址。設定方式:在 ~/.config/game-art-kit/config 加一行 BLUEMAGPIE_URL=http://<主機>:<埠>(或設環境變數 BLUEMAGPIE_URL)', 2);
  if (!/^https?:\/\/[^/\s]+\/?$/.test(u)) throw new BmError('BLUEMAGPIE_URL 要是 http(s)://<主機>:<埠>(不含路徑)', 2);
  return u.replace(/\/$/, '');
}

// 回應本文也在逾時內讀完(伺服器送完 header 後卡住也會逾時):回 { ok, status, headers, buf }
async function call(path, init, timeoutMs) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try { const r = await fetch(bluemagpieUrl() + path, { ...init, signal: ac.signal }); const buf = Buffer.from(await r.arrayBuffer()); return { ok: r.ok, status: r.status, headers: r.headers, buf }; }
  catch (e) { if (e instanceof BmError) throw e; if (e.name === 'AbortError') throw new BmError(`BlueMagpie 超過 ${Math.round(timeoutMs / 1000)} 秒沒回應`, 4); throw new BmError(`連不上 BlueMagpie(${e.cause?.code || e.name})`, 5); }
  finally { clearTimeout(t); }
}

export async function health(timeoutMs = 10000) {
  const r = await call('/health', {}, timeoutMs);
  let j; try { j = JSON.parse(r.buf.toString('utf8')); } catch { throw new BmError(`/health 回應看不懂(HTTP ${r.status})`); }
  if (!r.ok || !j.ok) throw new BmError(`/health 不正常:${j.error ?? r.status}`);
  return { ok: true, model: j.model ?? null, default_seed: j.default_seed ?? null, native_sample_rate: j.native_sample_rate ?? null };
}

// 整篇文字 → 一個 WAV(先寫暫存檔、確認 RIFF/WAVE 再改名)
export async function synth({ text, out, seed = 1, rate = 1.0, sampleRate = 48000, timeoutMs = 180000 }) {
  if (typeof text !== 'string' || !text.trim()) throw new BmError('text 是空的', 2);
  if (!(Number.isInteger(seed) && seed >= 1 && seed <= 4294967295)) throw new BmError('seed 要是 1 ~ 4294967295 的整數', 2);
  if (!(typeof rate === 'number' && rate >= 0.5 && rate <= 2)) throw new BmError('rate 要是 0.5 ~ 2 的數字', 2);
  if (!SAMPLE_RATES.includes(sampleRate)) throw new BmError(`sampleRate 只能是 ${SAMPLE_RATES.join(' / ')}`, 2);
  const r = await call('/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: text.trim(), seed, rate, sample_rate: sampleRate }) }, timeoutMs);
  const buf = r.buf;
  if (!r.ok) { let msg = `HTTP ${r.status}`; try { msg = JSON.parse(buf.toString('utf8')).error ?? msg; } catch { /* */ } throw new BmError(`BlueMagpie 回錯誤:${String(msg).slice(0, 300)}`); }
  if (buf.length < 44 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') throw new BmError('BlueMagpie 回的不是 WAV');
  // 暫存檔先刪(是連結也只刪連結本身),再用 wx 獨占建立:不會跟著符號連結寫到別處
  const tmp = `${out}.part`; rmSync(tmp, { force: true }); writeFileSync(tmp, buf, { flag: 'wx' }); renameSync(tmp, out);
  return { ok: true, file: resolve(out), seconds: Number(r.headers.get('x-seconds')) || null, seed: Number(r.headers.get('x-seed')) || seed, sampleRate, bytes: buf.length };
}

const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  const f = {}; for (let i = 0; i < rest.length; i += 2) f[rest[i].replace(/^--/, '')] = rest[i + 1];
  try {
    let r;
    if (cmd === 'health') r = await health();
    else if (cmd === 'tts') {
      if (!f['text-file'] || !f.out) throw new BmError('用法:bluemagpie.mjs tts --text-file <檔> --out <wav> [--seed 1] [--rate 1.0] [--sample-rate 48000] [--timeout 180]', 2);
      r = await synth({ text: readFileSync(f['text-file'], 'utf8'), out: f.out, seed: Number(f.seed ?? 1), rate: Number(f.rate ?? 1), sampleRate: Number(f['sample-rate'] ?? 48000), timeoutMs: Number(f.timeout ?? 180) * 1000 });
    } else throw new BmError('用法:bluemagpie.mjs health | tts(見檔頭)', 2);
    console.log(JSON.stringify(r));
  } catch (e) { console.error(`錯誤:${e.message}`); process.exit(e instanceof BmError ? e.code : 1); }
}
