#!/usr/bin/env node
// 假的 BlueMagpie-TTS V2 服務(離線測試用,只聽 127.0.0.1)。用法:node fake-bluemagpie.mjs <埠> <請求記錄檔>
// GET /health → {ok, model, default_seed, description, native_sample_rate};
// POST /tts {text, seed, rate, sample_rate} → 單聲道 16-bit WAV:長度 = 字數 × 0.18 秒 / rate(最少 0.8 秒),頻率依 seed(同 seed 同聲音);
//   文字含 SILENT → 靜音;含 FAIL → 500 {error};sample_rate 不在 16000/24000/44100/48000 → 400 {error}。
// 每個 /tts 請求追加一行 JSON 到記錄檔:{text, seed, rate, sample_rate, hasDescription}
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';

const [port, logFile] = process.argv.slice(2);
function wav(seconds, rate, freq, silent) {
  const n = Math.round(seconds * rate), data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) data.writeInt16LE(silent ? 0 : Math.round(9000 * Math.sin(2 * Math.PI * freq * i / rate)), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8, 'latin1'); h.write('fmt ', 12, 'latin1');
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
createServer((req, res) => {
  const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (req.method === 'GET' && req.url === '/health') return json(200, { ok: true, model: 'BlueMagpie-TTS-v2', default_seed: 1, description: '假的實況主', native_sample_rate: 16000 });
  if (req.method === 'POST' && req.url === '/tts') {
    let body = ''; req.on('data', d => body += d); req.on('end', () => {
      let j; try { j = JSON.parse(body); } catch { return json(400, { error: 'bad json' }); }
      appendFileSync(logFile, JSON.stringify({ text: j.text, seed: j.seed, rate: j.rate, sample_rate: j.sample_rate, hasDescription: 'description' in j }) + '\n');
      if (typeof j.text !== 'string' || !j.text) return json(400, { error: 'text required' });
      if (/FAIL/.test(j.text)) return json(500, { error: 'model crashed' });
      const sr = j.sample_rate ?? 16000; if (![16000, 24000, 44100, 48000].includes(sr)) return json(400, { error: 'bad sample_rate' });
      const seed = j.seed ?? 1, secs = Math.max(0.8, [...j.text].length * 0.18 / (j.rate ?? 1));
      const buf = wav(secs, sr, 180 + (seed % 7) * 20, /SILENT/.test(j.text));
      res.writeHead(200, { 'Content-Type': 'audio/wav', 'X-Seed': String(seed), 'X-Seconds': secs.toFixed(2), 'Content-Length': buf.length }); res.end(buf);
    });
    return;
  }
  json(404, { error: 'not found' });
}).listen(Number(port), '127.0.0.1');
