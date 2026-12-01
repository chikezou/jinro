// AI 接続。どの接続先も OpenAI 互換の chat/completions を叩く。
// provider: 'dummy' | 'openrouter' | 'custom'（自分のキー・任意のURL） | 'ollama'

const OR_BASE = 'https://openrouter.ai/api/v1';

export const DEFAULT_SETTINGS = {
  provider: 'dummy',
  model: '', // 遊ぶ人が選ぶ
  fallbackModels: '', // 混雑時の予備（カンマ区切り、OpenRouter のみ）
  lightModel: '', // 投票・夜の行動・GM などの軽い用事に使うモデル（空ならメインと同じ）
  reasoning: 'auto', // 台詞などの考える量：auto（おまかせ）| low（少なめ）| none（なし）
  reasoningLight: 'low', // 軽い用事（投票・夜の行動・GM など）の考える量
  customUrl: 'https://openrouter.ai/api/v1/chat/completions',
  customKey: '',
  ollamaUrl: 'http://localhost:11434/v1/chat/completions',
  ollamaModel: 'qwen2.5:7b',
  keyStore: 'local', // 'local' | 'session'
  keyLimit: '5', // ログイン時に作るキーの利用上限（ドル）。'none' で上限なし
  speakersPerRound: 4,
  nudgeAfter: '2', // GM が投票を促すまでの、1人あたりの平均発言回数
  director: 'code', // 'code'（呼び出しを節約）| 'ai'
  temperature: 0.8,
  showSecrets: false,
};

// ---------- キーの保存 ----------
const KEY_NAME = 'jinro.orKey';
export function loadKey() {
  try { return sessionStorage.getItem(KEY_NAME) || localStorage.getItem(KEY_NAME) || ''; } catch { return ''; }
}
export function saveKey(key, where = 'local') {
  localStorage.removeItem(KEY_NAME); sessionStorage.removeItem(KEY_NAME);
  if (key) (where === 'session' ? sessionStorage : localStorage).setItem(KEY_NAME, key);
}

// ---------- OpenRouter OAuth PKCE ----------
function b64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function startLogin(limit = '5') {
  const v = new Uint8Array(48); crypto.getRandomValues(v);
  const verifier = b64url(v);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem('jinro.pkce', JSON.stringify({ verifier, state }));
  const cb = location.origin + location.pathname;
  const q = new URLSearchParams({
    callback_url: cb, code_challenge: challenge, code_challenge_method: 'S256', state,
    key_label: '洋館人狼事件', expiration: '30-days', ...(limit && limit !== 'none' ? { limit: String(limit) } : {}),
  });
  location.href = 'https://openrouter.ai/auth?' + q.toString();
}
// ページ読み込み時に呼ぶ。?code= があれば鍵に交換する。
export async function finishLogin(where) {
  const u = new URL(location.href);
  const code = u.searchParams.get('code');
  if (!code) return null;
  const saved = JSON.parse(sessionStorage.getItem('jinro.pkce') || 'null');
  u.searchParams.delete('code'); u.searchParams.delete('state');
  history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
  if (!saved) throw new Error('ログイン情報が見つかりません。もう一度ログインしてください。');
  const st = new URL(location.href).searchParams.get('state');
  if (st && st !== saved.state) throw new Error('ログインの確認に失敗しました。');
  const r = await fetch(OR_BASE + '/auth/keys', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: saved.verifier, code_challenge_method: 'S256' }),
  });
  sessionStorage.removeItem('jinro.pkce');
  if (!r.ok) throw new Error('キーの取得に失敗しました（' + r.status + '）');
  const { key } = await r.json();
  saveKey(key, where);
  return key;
}

export async function listModels() {
  const r = await fetch(OR_BASE + '/models');
  if (!r.ok) throw new Error('モデル一覧を取得できませんでした');
  const j = await r.json();
  return (j.data || []).map(m => ({
    id: m.id, name: m.name,
    free: m.id.endsWith(':free') || (m.pricing && +m.pricing.prompt === 0 && +m.pricing.completion === 0),
    prompt: m.pricing ? +m.pricing.prompt : 0, completion: m.pricing ? +m.pricing.completion : 0,
    ctx: m.context_length,
  })).sort((a, b) => (b.free - a.free) || a.id.localeCompare(b.id));
}

// ---------- 呼び出し ----------

export class AI {
  constructor(settings, { dummy, onCall } = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.dummy = dummy;      // (meta) => object  ダミー応答
    this.onCall = onCall;    // 呼び出しの記録（回数・費用・デバッグ表示）
  }

  endpoint(kind) {
    const s = this.settings;
    const main = String(s.model || '').trim(), light = String(s.lightModel || '').trim();
    const model = (LIGHT_KINDS.includes(kind) && light ? light : main) || light;
    if (s.provider === 'openrouter') return { url: OR_BASE + '/chat/completions', key: loadKey(), model };
    if (s.provider === 'custom') return { url: s.customUrl, key: s.customKey, model };
    if (s.provider === 'ollama') return { url: s.ollamaUrl, key: '', model: s.ollamaModel };
    return null;
  }

  // messages を送って JSON を受け取る。壊れていたら1回だけ作り直しを頼む。
  async json(kind, messages, meta = {}, { retries = 1 } = {}) {
    let msgs = messages;
    for (let i = 0; i <= retries; i++) {
      const text = await this.raw(kind, msgs, meta, i);
      const obj = parseJSON(text);
      if (obj) return obj;
      msgs = [...messages, { role: 'assistant', content: text }, { role: 'user', content: '指定の JSON だけを、説明なしで返してください。' }];
    }
    return null;
  }

  async raw(kind, messages, meta, attempt = 0) {
    const t0 = Date.now();
    if (this.settings.provider === 'dummy') {
      const obj = this.dummy ? await this.dummy({ kind, attempt, ...meta }) : {};
      const text = JSON.stringify(obj);
      this.onCall && this.onCall({ kind, messages, text, usage: { prompt_tokens: estTokens(messages), completion_tokens: estTokens(text) }, ms: Date.now() - t0, attempt, dummy: true });
      return text;
    }
    const ep = this.endpoint(kind);
    if (!ep.model) throw new Error('モデルが選ばれていません。「設定」の「モデル」欄に、使うモデル名（例：deepseek/deepseek-v4-flash）を入れてください');
    if (ep.url.includes('openrouter.ai') && !ep.key) throw new Error('OpenRouter にログインしていません');
    // 返事の長さの上限。指定しないと OpenRouter はモデルの最大長で費用を見積もり、
    // 同時に走る呼び出しの分まで残高を押さえてしまう（残高があっても 402 になる）
    const body = { model: ep.model, messages: prepareMessages(messages, ep.model), temperature: this.settings.temperature, response_format: { type: 'json_object' }, max_tokens: maxTokens(kind) };
    if (ep.url.includes('openrouter.ai')) {
      const eff = LIGHT_KINDS.includes(kind) ? (this.settings.reasoningLight || 'low') : this.settings.reasoning;
      if (eff === 'low') body.reasoning = { effort: 'low' };
      if (eff === 'none') body.reasoning = { effort: 'none' };
    }
    if (ep.url.includes('openrouter.ai')) body.usage = { include: true };
    const fb = String(this.settings.fallbackModels || '').split(/[,\s、]+/).map(m => m.trim()).filter(m => m && m !== ep.model);
    if (ep.url.includes('openrouter.ai') && fb.length) body.models = [ep.model, ...fb].slice(0, 3); // 混雑時に自動で切り替え
    let r = await this.post(ep, body);
    if (r.status === 400) { delete body.response_format; delete body.reasoning; r = await this.post(ep, body); } // JSON モードや考える量の指定に非対応のモデル
    // 混雑（429）や一時的な障害は、間を空けて何度か待つ。ただし1日の上限なら待っても無駄なのですぐ止める
    const waits = [5, 12, 25, 45];
    let err = r.ok ? null : await readError(r);
    // 同時に走っている呼び出しの分で残高が足りないと言われたら、少し待ってやり直す
    // キーの上限が近いときは、返事の長さを払える範囲に縮めて1回だけやり直す
    if (r.status === 402 && err.kind === 'keylimit') {
      const afford = +((err.message.match(/afford (\d+)/) || [])[1] || 0);
      if (afford >= 600) { body.max_tokens = afford - 20; r = await this.post(ep, body); err = r.ok ? null : await readError(r); }
    }
    for (let i = 0; i < 3 && r.status === 402 && err.kind === 'inflight'; i++) {
      await sleep(3000 + i * 3000);
      r = await this.post(ep, body);
      err = r.ok ? null : await readError(r);
    }
    for (let i = 0; i < waits.length && [429, 502, 503, 504].includes(r.status); i++) {
      if (err.kind === 'per_day') break;
      const ra = +r.headers.get('retry-after');
      const sec = err.kind === 'per_min' ? 60 : ra > 0 && ra <= 90 ? ra : waits[i];
      this.waits = (this.waits || 0) + 1;
      this.onWait && this.onWait(sec, i + 1, waits.length, err.provider);
      await sleep(sec * 1000);
      this.onWait && this.onWait(0);
      r = await this.post(ep, body);
      err = r.ok ? null : await readError(r);
    }
    if (!r.ok) {
      const hint = err.kind === 'per_day'
        ? '。今日の無料モデルの上限（50回）に達しました。日本時間の朝9時にリセットされます。続けるには有料モデルを選ぶか、OpenRouter で10ドル以上購入してください（上限が1日1000回になります）'
        : err.kind === 'per_min' ? '。1分あたりの上限（20回）に達しました。1分ほど待ってから押してください'
        : r.status === 429 ? `。${err.provider ? err.provider + ' が' : '提供元が'}混んでいます。少し待つか、設定で別のモデルを選んでください${body.models ? '（予備のモデルも混んでいました）' : ''}`
        : r.status === 401 ? '。もう一度ログインしてください'
        : r.status === 402 && err.kind === 'keylimit' ? '。このゲーム用のキーの利用上限に近づいています（アカウントの残高とは別の上限です）。OpenRouter のキーの設定で上限を上げるか空欄にするか、「設定」からログインし直して新しいキーを作ってください'
        : r.status === 402 && err.kind === 'inflight' ? '。同時に走っている呼び出しの分で、残高の見積もりが足りなくなりました。少し待ってからもう一度押してください。続くようなら、設定の「1巡で話す人数」を減らすか、クレジットを追加してください'
        : r.status === 402 ? '。残高が足りません。無料モデル（:free）を選ぶか、クレジットを追加してください' : '';
      throw new Error(`AIの呼び出しに失敗しました（${r.status}）${err.message ? '：' + err.message : ''}${hint}`);
    }
    const j = await r.json();
    const text = j.choices?.[0]?.message?.content || '';
    this.onCall && this.onCall({ kind, messages, text, model: j.model || body.model || '', usage: j.usage || { prompt_tokens: estTokens(messages), completion_tokens: estTokens(text) }, ms: Date.now() - t0, attempt });
    return text;
  }

  post(ep, body) {
    const h = { 'Content-Type': 'application/json' };
    if (ep.key) h.Authorization = 'Bearer ' + ep.key;
    if (ep.url.includes('openrouter.ai')) { h['HTTP-Referer'] = location.origin + location.pathname; h['X-Title'] = 'Yokan Jinro Jiken'; }
    return fetch(ep.url, { method: 'POST', headers: h, body: JSON.stringify(body) });
  }
}

// エラー応答を読み、種類を見分ける
export async function readError(r) {
  let j = null;
  try { j = await r.json(); } catch { /* */ }
  const e = (j && j.error) || {};
  const md = e.metadata || {};
  const raw = typeof md.raw === 'string' ? md.raw : md.raw ? JSON.stringify(md.raw) : '';
  const message = String(e.message || '').slice(0, 200);
  const all = message + ' ' + raw;
  const kind = /per-day|per_day|free-models-per-day/i.test(all) ? 'per_day' : /per-min|per_min|free-models-per-min/i.test(all) ? 'per_min'
    : /in-flight|in flight/i.test(all) ? 'inflight'
    : /can only afford|fewer max_tokens|key limit|limit exceeded/i.test(all) ? 'keylimit' : 'other';
  return { message: message + (md.provider_name ? `［${md.provider_name}］` : ''), provider: md.provider_name || '', kind };
}

// 今日の無料枠の残り（取れなければ null）
export async function freeQuota() {
  const key = loadKey();
  if (!key) return null;
  try {
    const r = await fetch(OR_BASE + '/key', { headers: { Authorization: 'Bearer ' + key } });
    if (!r.ok) return null;
    const j = await r.json();
    const find = o => {
      if (!o || typeof o !== 'object') return null;
      if ('limit' in o && 'remaining' in o && 'used' in o && typeof o.remaining === 'number') return o;
      for (const v of Object.values(o)) { const f = find(v); if (f) return f; }
      return null;
    };
    const q = find(j.data || j);
    return { ...(q || {}), freeTier: j.data && j.data.is_free_tier };
  } catch { return null; }
}

// 軽い用事（lightModel を使う）
export const LIGHT_KINDS = ['vote', 'night_seer', 'night_guard', 'night_wolves', 'director', 'gm'];

// プロンプトキャッシュの目印を処理する。Claude なら目印の前を cache_control 付きの別ブロックにする
export function prepareMessages(messages, model) {
  const claude = /anthropic\/|claude/i.test(String(model || ''));
  return messages.map(m => {
    if (typeof m.content !== 'string' || !m.content.includes('<<<CACHE>>>')) return m;
    const [a, ...rest] = m.content.split('<<<CACHE>>>');
    const b = rest.join('');
    if (!claude) return { ...m, content: (a + b).replace(/\n{3,}/g, '\n\n') };
    return { ...m, content: [{ type: 'text', text: a, cache_control: { type: 'ephemeral' } }, { type: 'text', text: b }] };
  });
}

// 呼び出しの種類ごとの返事の長さの上限（考える系のモデルの思考分も含めて余裕を持たせる）
export function maxTokens(kind) {
  return { summary: 9000, aftertalk: 4000, backstage_replay: 5000 }[kind] || 3000;
}

export function parseJSON(text) {
  if (!text) return null;
  let t = String(text).replace(/^```(?:json)?/m, '').replace(/```\s*$/m, '');
  // 思考タグを持つモデル対策
  t = t.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
export function estTokens(x) {
  const s = typeof x === 'string' ? x : JSON.stringify(x);
  return Math.ceil(s.length / 1.6); // 日本語はおおよそ1.5〜2文字で1トークン
}
