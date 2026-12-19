// social-kit:帳號設定檢查(profile.mjs check、check.mjs、lint.mjs 共用)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountDir, PERSONA_HEADINGS, parsePersona, PLATFORMS, ID_RE } from './_lib.mjs';

export function checkAccount(ws, id) {
  const dir = accountDir(ws, id);
  const errors = [], warnings = [];
  if (!existsSync(dir)) return { ok: false, enabled: false, errors: ['帳號目錄不存在'], warnings };
  const ap = join(dir, 'account.json');
  let a = null;
  if (!existsSync(ap)) errors.push('缺 account.json');
  else {
    try { a = JSON.parse(readFileSync(ap, 'utf8')); } catch (e) { errors.push(`account.json 不是合法 JSON:${e.message}`); }
  }
  if (a) {
    const known = ['id', 'name', 'platforms', 'daily', 'reshare_max', 'sources', 'games', 'video', 'hashtags_max'];
    for (const k of Object.keys(a)) if (!known.includes(k)) errors.push(`account.json 有未知欄位 ${k}${k === 'enabled' ? '(啟用狀態不放這裡,由 profile.mjs enable 管理)' : ''}`);
    if (a.id !== id) errors.push(`account.json 的 id(${a.id})要等於目錄名 ${id}`);
    if (typeof a.name !== 'string' || !a.name.trim()) errors.push('name 必填');
    const plats = a.platforms && typeof a.platforms === 'object' ? Object.keys(a.platforms) : [];
    if (!plats.length) errors.push('platforms 至少一個平台');
    for (const p of plats) if (!PLATFORMS.includes(p)) errors.push(`platforms 有不支援的平台 ${p}`);
    const idField = { fb: 'page_id', ig: 'ig_user_id', threads: 'user_id' };
    for (const p of plats) {
      const v = a.platforms[p]?.[idField[p]];
      if (!/^\d{5,25}$/.test(String(v ?? ''))) errors.push(`platforms.${p}.${idField[p]} 要是數字 ID`);
    }
    if (!a.daily || typeof a.daily !== 'object') errors.push('daily 必填(各平台每天幾則)');
    else for (const [p, n] of Object.entries(a.daily)) {
      if (!plats.includes(p)) errors.push(`daily.${p} 不在 platforms 裡`);
      if (!Number.isInteger(n) || n < 0 || n > 10) errors.push(`daily.${p} 要是 0–10 的整數`);
    }
    if (!Number.isInteger(a.reshare_max) || a.reshare_max < 0) errors.push('reshare_max 要是 ≥ 0 的整數');
    if (!Number.isInteger(a.hashtags_max) || a.hashtags_max < 0 || a.hashtags_max > 30) errors.push('hashtags_max 要是 0–30 的整數');
    if (!Array.isArray(a.games)) errors.push('games 要是陣列');
    if (!Array.isArray(a.sources)) errors.push('sources 要是陣列(可空)');
    else a.sources.forEach((s, i) => {
      if (!PLATFORMS.includes(s.platform)) errors.push(`sources[${i}].platform 不支援`);
      else if (s.platform === 'fb' ? !/^[\w.-]{2,80}$/.test(s.page_id || '') : !/^[\w.]{1,30}$/.test(s.username || '')) errors.push(`sources[${i}] 缺 ${s.platform === 'fb' ? 'page_id' : 'username'} 或格式不對`);
      else if (!plats.includes(s.platform)) warnings.push(`sources[${i}] 是 ${s.platform},但本帳號沒有該平台 token 可讀(要用同平台的自己帳號讀)`);
    });
    if (a.video != null) {
      const v = a.video;
      if (!['template', 'codex-gameplay'].includes(v.kind)) errors.push('video.kind 要是 template 或 codex-gameplay');
      if (v.kind === 'template') {
        if (!Array.isArray(v.days) || !v.days.every((d) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].includes(d))) errors.push('video.days 要是 mon…sun 的陣列');
        if (!ID_RE.test(v.template || '')) errors.push('video.template 要是模板名稱');
        else {
          const tj = join(ws, 'templates', v.template, 'template.json');
          if (!existsSync(tj)) errors.push(`找不到模板 ${tj}(模板由使用者或主 agent 用 motion-video-kit 建立)`);
          else {
            try {
              const t = JSON.parse(readFileSync(tj, 'utf8'));
              // motion-video-kit 的 template.json:"size": [w, h]
              const [w, h] = Array.isArray(t.size) ? t.size : [t.size?.width ?? t.width, t.size?.height ?? t.height];
              if (!(w === 1080 && h === 1920)) errors.push(`模板 ${v.template} 尺寸是 ${w}×${h},要 1080×1920`);
            } catch { errors.push(`模板 ${v.template} 的 template.json 不是合法 JSON`); }
          }
        }
      }
    }
  }
  const pp = join(dir, 'persona.md');
  if (!existsSync(pp)) errors.push('缺 persona.md');
  else {
    const per = parsePersona(readFileSync(pp, 'utf8'));
    for (const h of PERSONA_HEADINGS) {
      if (!(h in per)) { errors.push(`persona.md 缺標題 ## ${h}`); continue; }
      const needed = h !== '聲音' || (a && a.video);
      if (needed && !per[h]) errors.push(`persona.md 的 ## ${h} 是空的`);
    }
    if (a?.video) {
      const v = per['聲音'] || '';
      // BlueMagpie(Codex 實況)伺服器聲音描述固定,描述只是紀錄:缺了只警告
      if (!/^\s*-\s*描述[::]\s*\S/m.test(v)) (a.video.kind === 'codex-gameplay' ? warnings : errors).push('## 聲音 缺「- 描述:」');
      if (!/^\s*-\s*參考句[::]\s*\S/m.test(v)) errors.push('## 聲音 缺「- 參考句:」');
      if (a.video.kind === 'codex-gameplay' && !/^###\s+Codex 影片指令\s*$/m.test(per['影片風格'] || '')) errors.push('video.kind 是 codex-gameplay,## 影片風格 底下要有 ### Codex 影片指令');
      if (!existsSync(join(dir, 'voice.json'))) warnings.push('還沒有 voice.json(先跑聲音試聽、使用者選定)');
    }
    if (/(依描述擴寫,待確認)/.test(readFileSync(pp, 'utf8'))) warnings.push('persona.md 還有「(依描述擴寫,待確認)」的句子');
  }
  const enabled = existsSync(join(ws, 'enabled', id));
  return { ok: errors.length === 0, enabled, errors, warnings };
}
