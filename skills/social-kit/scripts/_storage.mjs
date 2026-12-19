// social-kit:媒體暫存到 GCS(IG / Threads 需要公開網址)。
// 真實:用 SK_GCS_SA_KEY_FILE 在獨立的 CLOUDSDK_CONFIG 暫存目錄啟用 SA(不碰使用者的 gcloud 設定),
//       上傳到 gs://<bucket>/social-kit/<隨機>-<檔名>,簽 1 小時網址;remove() 刪掉。
// 測試:SK_FAKE_STORAGE=<目錄> 且 SK_FAKE_STORAGE_URL=http://127.0.0.1:<埠>(只在測試模式)。
import { mkdtempSync, rmSync, copyFileSync, existsSync, readdirSync, mkdirSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { testMode, fail, redact } from './_lib.mjs';

export const PREFIX = 'social-kit/';

function fake() {
  const d = process.env.SK_FAKE_STORAGE;
  if (!d) return null;
  if (!testMode() || !/^http:\/\/127\.0\.0\.1:\d+$/.test(process.env.SK_FAKE_STORAGE_URL || '')) fail('SK_FAKE_STORAGE 只能在測試模式使用', 2);
  return { dir: d, url: process.env.SK_FAKE_STORAGE_URL };
}

export class Storage {
  constructor(cfg) { this.cfg = cfg; this.gc = null; }

  _gcloud(args) {
    if (!this.gc) {
      const { SK_GCS_BUCKET: b, SK_GCS_SA_KEY_FILE: k } = this.cfg;
      if (!b || !k) throw new Error('設定檔缺 SK_GCS_BUCKET 或 SK_GCS_SA_KEY_FILE');
      if (!existsSync(k)) throw new Error('SK_GCS_SA_KEY_FILE 指的檔案不存在');
      if (statSync(k).mode & 0o077) throw new Error('SA 金鑰檔權限要 600');
      this.gc = mkdtempSync(join(tmpdir(), 'sk-gcloud-'));
      const r = spawnSync('gcloud', ['auth', 'activate-service-account', `--key-file=${k}`, '--quiet'], { env: { ...process.env, CLOUDSDK_CONFIG: this.gc }, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`啟用 SA 失敗:${redact(r.stderr).slice(0, 300)}`);
    }
    const r = spawnSync('gcloud', [...args, '--quiet'], { env: { ...process.env, CLOUDSDK_CONFIG: this.gc }, encoding: 'utf8', timeout: 300000 });
    if (r.status !== 0) throw new Error(`gcloud ${args[0]} ${args[1]} 失敗:${redact(r.stderr).slice(0, 300)}`);
    return r.stdout;
  }

  /** 上傳並回傳 {object, url} */
  upload(file) {
    const name = `${PREFIX}${randomBytes(8).toString('hex')}-${basename(file).replace(/[^\w.-]/g, '_')}`;
    const f = fake();
    if (f) { mkdirSync(join(f.dir, 'social-kit'), { recursive: true }); copyFileSync(file, join(f.dir, name)); return { object: name, url: `${f.url}/media/${name}` }; }
    const b = this.cfg.SK_GCS_BUCKET;
    this._gcloud(['storage', 'cp', file, `gs://${b}/${name}`]);
    const outp = this._gcloud(['storage', 'sign-url', `gs://${b}/${name}`, `--private-key-file=${this.cfg.SK_GCS_SA_KEY_FILE}`, '--duration=1h', '--format=json']);
    const j = JSON.parse(outp); const url = (Array.isArray(j) ? j[0] : j).signed_url;
    if (!url) throw new Error('簽名網址失敗');
    return { object: name, url };
  }

  remove(object) {
    if (!object?.startsWith(PREFIX)) throw new Error('只刪 social-kit/ 前綴的物件');
    const f = fake();
    if (f) { rmSync(join(f.dir, object), { force: true }); return; }
    this._gcloud(['storage', 'rm', `gs://${this.cfg.SK_GCS_BUCKET}/${object}`]);
  }

  /** 列出殘留物件 */
  list() {
    const f = fake();
    if (f) { const d = join(f.dir, 'social-kit'); return existsSync(d) ? readdirSync(d).map((x) => `${PREFIX}${x}`) : []; }
    let outp;
    try { outp = this._gcloud(['storage', 'ls', `gs://${this.cfg.SK_GCS_BUCKET}/${PREFIX}`]).trim(); }
    catch (e) { if (/matched no objects|One or more URLs matched no/i.test(String(e.message))) return []; throw e; } // 前綴是空的 = 沒有殘留
    return outp ? outp.split('\n').map((l) => l.replace(`gs://${this.cfg.SK_GCS_BUCKET}/`, '')) : [];
  }

  /** bucket 是否有「social-kit/ 前綴、age ≤ 1 天就刪」的 lifecycle 規則 */
  lifecycleOk() {
    if (fake()) return true;
    const j = JSON.parse(this._gcloud(['storage', 'buckets', 'describe', `gs://${this.cfg.SK_GCS_BUCKET}`, '--format=json(lifecycle_config)']));
    const rules = j.lifecycle_config?.rule || [];
    return rules.some((r) => r.action?.type === 'Delete' && Number(r.condition?.age) <= 1 && (!r.condition?.matchesPrefix || r.condition.matchesPrefix.some((p) => PREFIX.startsWith(p))));
  }

  close() { if (this.gc) rmSync(this.gc, { recursive: true, force: true }); this.gc = null; }
}
