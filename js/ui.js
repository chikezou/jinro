import { AI, DEFAULT_SETTINGS, loadKey, saveKey, startLogin, finishLogin, listModels, freeQuota } from './ai.js';
import { Game } from './game.js';
import { makeDummy } from './dummy.js';
import { NAME, ROLES, PLAYERS, pointsFor } from './data.js';
import * as E from './engine.js';

const $ = id => document.getElementById(id);
const SETTINGS_KEY = 'jinro.settings.v1';

let settings = { ...DEFAULT_SETTINGS, firstTime: 'yes', ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
const ai = new AI(settings, { dummy: makeDummy(Date.now() % 100000) });
const game = new Game(ai, { onUpdate: render });
game.firstTime = settings.firstTime !== 'no';
game.load();

let models = [];
let waitInfo = null;
ai.onWait = (sec, n, max, who) => { waitInfo = sec ? { sec, n, max, who, until: Date.now() + sec * 1000 } : null; render(); };
setInterval(() => { if (waitInfo) renderStory(); }, 1000);
let lastLogLen = -1;

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  ai.settings = { ...DEFAULT_SETTINGS, ...settings };
  game.firstTime = settings.firstTime !== 'no';
}

// ---------- 物語 ----------
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function renderStory() {
  const st = $('story');
  const s = game.s;
  if (!s) {
    st.replaceChildren(
      el('div', 'hd', '洋館人狼事件'),
      el('p', 'nar', '山奥の洋館で、命を懸けた人狼ゲームが始まろうとしている。あなたは「探偵」として招かれた観察者。議論には加われず、声も参加者には届かない。GMにだけ質問できる。'),
      el('p', 'nar', '人狼だと思う人を、最大2人まで指名できる。早く当てるほど得点が高い。'),
      el('p', 'nar', '初めに右上の「設定」で、AIの接続先を選んでください。ダミーのままでも、流れを試せます。'),
    );
    lastLogLen = -1;
    return;
  }
  const atBottom = st.scrollHeight - st.scrollTop - st.clientHeight < 80;
  const frag = document.createDocumentFragment();
  s.log.forEach(e => {
    if (e.type === 'system') frag.appendChild(el('div', 'hd', e.text));
    else if (e.type === 'narration') frag.appendChild(el('p', 'nar', e.text));
    else if (e.type === 'speech' || e.type === 'gm') {
      const p = el('p', 'line' + (e.type === 'gm' ? ' gm' : ''));
      if (e.gesture) p.appendChild(el('span', 'ges', `${NAME[e.who]}は${e.gesture}`));
      p.appendChild(el('span', 'who', e.type === 'gm' ? 'GM' : NAME[e.who] || e.who));
      p.appendChild(document.createTextNode(`「${e.text}」`));
      frag.appendChild(p);
    } else if (e.type === 'claim') {
      frag.appendChild(el('span', 'claim', `${NAME[e.who]}が「${ROLES[e.role]}」と名乗り出た`));
    } else if (e.type === 'detective') frag.appendChild(el('p', 'det', e.text));
  });
  if (game.busy) {
    const w = waitInfo ? `AI${waitInfo.who ? '（' + waitInfo.who + '）' : ''}が混んでいるので待っています…あと${Math.max(0, Math.ceil((waitInfo.until - Date.now()) / 1000))}秒（${waitInfo.n}/${waitInfo.max}回目）` : busyText();
    frag.appendChild(el('p', 'thinking', w));
  }
  st.replaceChildren(frag);
  if (atBottom || s.log.length !== lastLogLen) st.scrollTop = st.scrollHeight;
  lastLogLen = s.log.length;
}

function busyText() {
  const last = game.calls[game.calls.length - 1];
  const k = { speech: '誰かが口を開こうとしている…', vote: '全員が紙に名前を書いている…', night_wolves: '夜が更けていく…', night_seer: '夜が更けていく…', night_guard: '夜が更けていく…', gm: 'GMが考えている…', summary: 'GMが事件を振り返っている…', aftertalk: '出演者が話し出す…', director: '…' };
  return (last && k[last.kind]) || '…';
}

// ---------- 盤 ----------
function sec(title, children) {
  const d = el('div', 'sec');
  d.appendChild(el('h2', '', title));
  children.forEach(c => d.appendChild(c));
  return d;
}
function li(left, right, leftCls, rightCls) {
  const l = el('li');
  l.appendChild(el('span', leftCls || '', left));
  if (right != null) l.appendChild(el('span', 'tag ' + (rightCls || ''), right));
  return l;
}
function ul(items) { const u = el('ul'); items.forEach(i => u.appendChild(i)); return u; }

function renderBoard() {
  const b = $('board');
  const s = game.s;
  const parts = [];
  if (!s) { b.replaceChildren(sec('呼び出し', [el('p', 'note', providerLabel())])); return; }

  if (s.phase === 'ended') {
    const w = { village: '人間側の勝利', wolves: '人狼側の勝利', draw: '引き分け' }[s.winner];
    const kids = [el('p', '', w)];
    if (s.detective) {
      kids.push(el('p', '', `探偵：${s.detective.result}　${s.detective.total > 0 ? '+' : ''}${s.detective.total}点`));
      kids.push(ul(s.detective.list.map(n => li(`${NAME[n.target]}（${n.day}日目）`, `${n.correct ? '正解' : '誤り'} ${n.score > 0 ? '+' : ''}${n.score}`, '', n.correct ? 'ok' : 'bad'))));
    }
    if (s.revealed) kids.push(ul(PLAYERS.map(p => li(p.name, ROLES[s.roles[p.id]]))));
    parts.push(sec('結果', kids));
  }

  parts.push(sec('参加者', [ul(PLAYERS.map(p => {
    const st = s.status[p.id];
    const tag = st.state === 'alive' ? '生存' : st.state === 'exiled' ? `${st.day}日目 追放` : `${st.day}日目 死亡`;
    return li(p.name, tag, st.state === 'alive' ? '' : 'dead', st.state === 'alive' ? '' : 'bad');
  }))]));

  parts.push(sec('名乗り出', s.claims.length ? [ul(s.claims.map(c => {
    const res = (c.results || []).map(r => `${NAME[r.target]}${r.wolf ? '＝人狼' : '＝人間'}`).join('・');
    return li(`${NAME[c.who]}：${ROLES[c.role]}${res ? '　' + res : ''}`, `${c.day}日目`);
  }))] : [el('p', 'note', 'まだありません')]));

  if (s.votes.length) {
    const ld = s.votes[s.votes.length - 1];
    const vs = s.votes.filter(v => v.day === ld.day && v.round === ld.round);
    parts.push(sec(`直近の投票（${ld.day}日目${ld.round === 2 ? '・決選' : ''}）`, [ul(vs.map(v => li(`${NAME[v.voter]} → ${v.target ? NAME[v.target] : '棄権'}`, null)))]));
  }

  parts.push(nominationSection(s));

  const u = s.usage;
  const kinds = Object.entries(u.byKind).map(([k, n]) => `${KIND[k] || k} ${n}`).join('、');
  parts.push(sec('AIの呼び出し', [
    el('p', 'usage', `${u.calls}回（作り直し ${u.rejected || 0}）`),
    el('p', 'note usage', `入力 ${u.promptTokens.toLocaleString()}／出力 ${u.completionTokens.toLocaleString()} トークン${u.cost ? `　$${u.cost.toFixed(4)}` : ''}`),
    el('p', 'note', kinds || ''),
    el('p', 'note', providerLabel()),
  ]));

  if (settings.showSecrets) parts.push(secretSection(s));
  b.replaceChildren(...parts);
}
const KIND = { speech: '発言', vote: '投票', director: '進行役', night_wolves: '人狼', night_seer: '占い', night_guard: '護衛', gm: 'GM', summary: '総括', aftertalk: '感想戦' };

function providerLabel() {
  if (settings.provider === 'dummy') return '接続先：ダミー（AIは呼んでいません）';
  if (settings.provider === 'openrouter') return `接続先：OpenRouter ${loadKey() ? '' : '（未ログイン）'}　${settings.model || 'モデル未選択'}`;
  if (settings.provider === 'ollama') return `接続先：ローカル　${settings.ollamaModel}`;
  return `接続先：自分のキー　${settings.model || 'モデル未選択'}`;
}

let nomTarget = '';
function nominationSection(s) {
  const kids = [];
  if (s.nominations.length) kids.push(ul(s.nominations.map(n => li(NAME[n.target], `${n.day}日目・${n.points}点`))));
  const can = ['night0', 'day', 'vote', 'revote', 'night'].includes(s.phase) && s.nominations.length < 2;
  if (can) {
    kids.push(el('p', 'note', `人狼だと思う人を最大2人まで指名できます。取り消せません。今指名すると、正解 +${pointsFor(Math.max(1, s.day))}／誤り −${pointsFor(Math.max(1, s.day))}。`));
    const sel = el('select');
    sel.appendChild(Object.assign(el('option', '', '人物を選ぶ'), { value: '' }));
    PLAYERS.filter(p => !s.nominations.some(n => n.target === p.id)).forEach(p => {
      const o = el('option', '', p.name); o.value = p.id; if (p.id === nomTarget) o.selected = true; sel.appendChild(o);
    });
    sel.onchange = () => { nomTarget = sel.value; };
    const bt = el('button', '', '指名する');
    bt.type = 'button';
    bt.onclick = async () => {
      if (!nomTarget) return;
      const p = pointsFor(Math.max(1, s.day));
      if (await confirmBox(`${NAME[nomTarget]}を人狼として指名しますか？　正解なら +${p}、誤りなら −${p}。取り消せません。`)) {
        game.nominate(nomTarget); nomTarget = '';
      }
    };
    const row = el('div', 'row'); row.append(sel, bt);
    kids.push(row);
  } else if (s.nominations.length >= 2 && s.phase !== 'ended') kids.push(el('p', 'note', '2人の指名を終えました。'));
  return sec('探偵の指名', kids.length ? kids : [el('p', 'note', '事件が始まると指名できます。')]);
}

function secretSection(s) {
  const d = el('div', 'sec secret');
  d.appendChild(el('h2', '', '秘密（開発者向け・ネタバレ）'));
  d.appendChild(el('p', 'note', '配役：' + PLAYERS.map(p => `${p.name}=${ROLES[s.roles[p.id]]}`).join('、')));
  d.appendChild(el('p', 'note', 'メモ：'));
  d.appendChild(ul(PLAYERS.map(p => li(`${p.name}：${s.memos[p.id] || '—'}`, null))));
  const recent = game.calls.slice(-6).reverse();
  recent.forEach(c => {
    const det = el('details');
    det.appendChild(el('summary', '', `${KIND[c.kind] || c.kind}${c.attempt ? '（作り直し）' : ''}　${c.ms}ms`));
    det.appendChild(el('pre', '', c.messages.map(m => `[${m.role}]\n${m.content}`).join('\n\n') + '\n\n[応答]\n' + c.text));
    d.appendChild(det);
  });
  return d;
}

// ---------- 操作 ----------
const LABEL = { start: '事件を始める', night0: '初夜へ', morning: '朝を迎える', talk: '議論を続ける', vote: '投票へ', night: '夜へ', reveal: '結果を見る' };

function renderControls() {
  const c = $('controls');
  const s = game.s;
  const kids = [];
  const acts = game.actions();
  acts.forEach(a => {
    if (a === 'aftertalk') return;
    let label = LABEL[a];
    if (a === 'vote' && s && s.phase === 'revote') label = '決選投票へ';
    if (a === 'vote' && s && s.phase === 'vote') label = '投票をやり直す';
    if (a === 'talk' && s && s.talks) label += `（${s.talks}巡目まで済み）`;
    const b = el('button', a === 'vote' || a === 'start' ? '' : 'ghost', label);
    b.type = 'button';
    b.disabled = game.busy;
    b.onclick = () => act(a);
    kids.push(b);
  });
  if (s && s.phase === 'day' && s.talks >= 3) kids.push(el('span', 'note', 'GMが投票を促しています'));
  c.replaceChildren(...kids);

  const inp = $('ask-input');
  inp.placeholder = !s ? '事件が始まると、GMに質問できます' : s.revealed ? '出演者に質問する（例：レンさん、1日目の投票の理由は？）' : 'GMに質問する（ルールや公開された情報について）';
  inp.disabled = !s || game.busy;
  $('ask').querySelector('button').disabled = !s || game.busy;

  const er = $('error');
  er.hidden = !game.error;
  er.textContent = game.error ? `エラー：${game.error}　もう一度ボタンを押すと、同じ段階をやり直します。` : '';
}

async function act(a) {
  if (a === 'start') {
    if (settings.provider !== 'dummy' && !readyToCall()) { openSettings(); return; }
    game.start();
    return render();
  }
  await game[a]();
}

function readyToCall() {
  if (settings.provider === 'openrouter') return !!loadKey() && !!settings.model;
  if (settings.provider === 'custom') return !!settings.customUrl && !!settings.model;
  return true;
}

$('ask').onsubmit = e => {
  e.preventDefault();
  const v = $('ask-input').value.trim();
  if (!v) return;
  $('ask-input').value = '';
  game.ask(v);
};

function render() {
  const s = game.s;
  $('phase').textContent = s ? (s.day > 0 && s.phase !== 'ended' ? `${s.day}日目・` : '') + ({ prologue: 'プロローグ', night0: '初夜', day: '議論', vote: '投票', revote: '決選投票', night: '夜', ended: s.revealed ? '感想戦' : '事件終了' }[s.phase] || '') : '';
  renderStory();
  renderBoard();
  renderControls();
}

// ---------- 確認 ----------
function confirmBox(text) {
  const d = $('confirm');
  $('confirm-text').textContent = text;
  d.showModal();
  return new Promise(res => d.addEventListener('close', () => res(d.returnValue === 'yes'), { once: true }));
}

// ---------- 設定 ----------
const form = $('settings-form');
function openSettings() {
  const f = form.elements;
  form.querySelectorAll('input[name=provider]').forEach(r => { r.checked = r.value === settings.provider; });
  ['model', 'fallbackModels', 'customUrl', 'customKey', 'ollamaUrl', 'ollamaModel', 'keyStore', 'speakersPerRound', 'director', 'firstTime'].forEach(k => { if (f[k]) f[k].value = settings[k] ?? ''; });
  f.showSecrets.checked = !!settings.showSecrets;
  syncSettingsUI();
  $('settings').showModal();
}
function syncSettingsUI() {
  const p = form.querySelector('input[name=provider]:checked')?.value || settings.provider;
  form.querySelectorAll('fieldset[data-for]').forEach(fs => { fs.hidden = !fs.dataset.for.split(' ').includes(p); });
  const k = loadKey();
  $('or-status').textContent = k ? `ログイン済み（キー末尾 …${k.slice(-4)}）` : 'まだログインしていません';
  if (k) freeQuota().then(q => {
    if (q && typeof q.remaining === 'number') $('or-status').textContent += `　今日の無料モデルの残り：${q.remaining}／${q.limit}回（日本時間9時にリセット）`;
  });
  $('or-logout').hidden = !k;
}
form.addEventListener('change', () => {
  const f = form.elements;
  settings.provider = form.querySelector('input[name=provider]:checked')?.value || settings.provider;
  ['model', 'fallbackModels', 'customUrl', 'customKey', 'ollamaUrl', 'ollamaModel', 'keyStore', 'director', 'firstTime'].forEach(k => { if (f[k]) settings[k] = f[k].value; });
  settings.speakersPerRound = Math.max(2, Math.min(6, +f.speakersPerRound.value || 4));
  settings.showSecrets = f.showSecrets.checked;
  saveSettings();
  syncSettingsUI();
  render();
});
$('btn-settings').onclick = openSettings;
$('or-login').onclick = () => { saveSettings(); startLogin(); };
$('or-logout').onclick = () => { saveKey(''); syncSettingsUI(); render(); };
$('load-models').onclick = async () => {
  $('model-note').textContent = '取得中…';
  try {
    models = await listModels();
    fillModels();
    $('model-note').textContent = `${models.length}件。無料は1日50回・1分20回まで（10ドル以上購入すると1日1000回）。1ゲームはおよそ100回です。`;
  } catch (e) { $('model-note').textContent = e.message; }
};
$('free-only').onchange = fillModels;
function fillModels() {
  const only = $('free-only').checked;
  $('models').replaceChildren(...models.filter(m => !only || m.free).map(m => {
    const o = el('option'); o.value = m.id;
    o.label = m.free ? `${m.name}（無料）` : `${m.name}（入力 $${(m.prompt * 1e6).toFixed(2)}／出力 $${(m.completion * 1e6).toFixed(2)}／100万トークン）`;
    return o;
  }));
}
$('new-game').onclick = async () => {
  $('settings').close();
  if (!game.s || await confirmBox('今の事件を破棄して、新しい事件を始めますか？')) {
    game.clear();
    render();
  }
};

// ---------- 起動 ----------
(async () => {
  try {
    const k = await finishLogin(settings.keyStore);
    if (k) { settings.provider = 'openrouter'; saveSettings(); openSettings(); }
  } catch (e) { game.error = e.message; }
  render();
})();

// 開発用
window.__game = game;
window.__E = E;
