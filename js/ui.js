import { AI, DEFAULT_SETTINGS, loadKey, saveKey, startLogin, finishLogin, listModels, freeQuota, claudeSample, readDaily } from './ai.js';
import { Game } from './game.js';
import { makeDummy } from './dummy.js';
import { NAME, ROLES, PLAYERS, pointsFor, HUMAN } from './data.js';
import * as E from './engine.js';
import { portraitURL, portraitDataURL } from './portraits.js';

// 顔の画像（用意された画像があればそれ、なければ似顔絵）
const avCache = new Map();
function avatar(id, face = 'normal') {
  const key = id + ':' + face + ':' + (id === HUMAN ? NAME[HUMAN] : '');
  if (!avCache.has(key)) avCache.set(key, portraitURL(id, face) || portraitDataURL(id, face, { label: NAME[id] }));
  return avCache.get(key);
}
function avImg(id, face, cls = 'av') { const i = el('img', cls); i.src = avatar(id, face); i.alt = ''; i.width = 48; i.height = 48; return i; }

const $ = id => document.getElementById(id);
const SETTINGS_KEY = 'jinro.settings.v1';

// Claude の中（サンドボックス）では保存領域が使えないことがある
const LS = (() => { try { const k = '__jinro_t'; localStorage.setItem(k, k); localStorage.removeItem(k); return localStorage; } catch { return null; } })();
const savedSettings = (() => { try { return JSON.parse((LS && LS.getItem(SETTINGS_KEY)) || '{}'); } catch { return {}; } })();
let settings = { ...DEFAULT_SETTINGS, firstTime: 'yes', ...savedSettings };
const ai = new AI(settings, { dummy: makeDummy(Date.now() % 100000) });
const game = new Game(ai, { onUpdate: render, storage: LS });
// Claude の中で開かれていたら、接続先「Claude」を出す（初めてなら既定にする）
let inClaude = false;
// Claude の中では外のページへのリンクが開けないので、「トップ」ボタンは出さない
if (typeof window !== 'undefined' && window.claude && typeof window.claude.use === 'function') $('btn-top').hidden = true;
// Claude の中で開かれているのに、AI を呼ぶ機能が使えない（プランや許可の都合）ときの目印
let claudeBlocked = false;
claudeSample().then(sm => {
  inClaude = !!sm;
  claudeBlocked = !sm && typeof window !== 'undefined' && !!window.claude && typeof window.claude.use === 'function';
  if (inClaude || claudeBlocked) $('btn-top').hidden = true;
  if (claudeBlocked) render();
  // Claude の中では紹介ページが同じ場所にないので、公開サイトを別のタブで開く
  if (inClaude && !savedSettings.provider) { settings.provider = 'claude'; saveSettings(); }
  try { syncSettingsUI(); } catch { /* */ }
  render();
});
game.firstTime = settings.firstTime !== 'no';
game.load();

let models = [];
let notice = ''; // エラーではないお知らせ（名前の重複など）
let waitInfo = null;
ai.onWait = (sec, n, max, who) => { waitInfo = sec ? { sec, n, max, who, until: Date.now() + sec * 1000 } : null; render(); };
setInterval(() => { if (waitInfo) renderStory(); }, 1000);
let lastLogLen = -1;

// 種明かしを聞いたら「初めて遊ぶ？」を自動で「いいえ」に（設定画面で「はい」に戻せる）
game.onExplained = () => { if (settings.firstTime !== 'no') { settings.firstTime = 'no'; saveSettings(); } };

function saveSettings() {
  try { LS && LS.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* */ }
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
    const name = el('input'); name.id = 'start-name'; name.maxLength = 8; name.placeholder = '例：ケン'; name.value = settings.playerName || '';
    const intro = el('input'); intro.id = 'start-intro'; intro.maxLength = 60; intro.placeholder = '例：ケンです。会社員をしています。'; intro.value = settings.playerIntro || '';
    const l1 = el('label', '', '名前 '); l1.appendChild(name);
    const l2 = el('label', '', '自己紹介の一言 '); l2.appendChild(intro);
    st.replaceChildren(
      el('div', 'hd', '洋館人狼事件'),
      el('p', 'nar', '山奥の洋館で、命を懸けた人狼ゲームが始まろうとしている。'),
      el('p', 'nar', '【探偵として観戦】あなたは招かれた観察者。議論には加われず、声も参加者には届かない。GMにだけ質問できる。人狼だと思う人を最大2人まで指名でき、早く当てるほど得点が高い。'),
      el('p', 'nar', '【参加者として遊ぶ】あなたも10人の一人として館に集められる。役職を告げられ、議論し、投票し、生き残りを目指す。皆からは「〇〇さん」と呼ばれる。'),
      el('div', 'startform', null),
      el('p', 'note', '初めに右上の「設定」で、AIの接続先を選んでください。ダミーのままでも、流れを試せます。'),
    );
    st.querySelector('.startform').append(l1, l2);
    lastLogLen = 0; // 始めたら、プロローグの先頭から読めるように
    return;
  }
  const atBottom = st.scrollHeight - st.scrollTop - st.clientHeight < 80;
  const frag = document.createDocumentFragment();
  // 発言の時点までに名乗った役職（顔の下に出す）。名乗った発言の直後に名乗りの記録が来るので、それも含める
  const claimedAt = {};
  {
    const got = {};
    const conf = {};
    s.log.forEach((e, i) => {
      if (e.type === 'gm' && e.confirm) conf[e.confirm.who + ':' + e.confirm.role] = e.confirm.on;
      if (e.type === 'claim' && !e.report) (got[e.who] = got[e.who] || new Set()).add(e.role);
      if (e.type === 'speech' && e.who) {
        const nx = s.log[i + 1];
        const set = new Set(got[e.who] || []);
        if (nx && nx.type === 'claim' && !nx.report && nx.who === e.who) set.add(nx.role);
        if (set.size) claimedAt[i] = [...set].map(r => ({ r, ok: !!conf[e.who + ':' + r] }));
      }
    });
  }
  s.log.forEach((e, i) => {
    const n0 = frag.childNodes.length;
    if (e.type === 'system') {
      // 舞台裏から見た夜の様子（退場したあと、またはゲームが終わったあと）。朝の見出しの直前に差し込む
      const mm = /^(\d+)日目・朝$/.exec(e.text);
      if (mm) { const card = nightCard(s, Number(mm[1]) - 1); if (card) frag.appendChild(card); }
      frag.appendChild(el('div', 'hd', e.text));
    }
    else if (e.type === 'narration') frag.appendChild(el('p', 'nar', e.text));
    else if (e.type === 'speech' || e.type === 'gm') {
      // 吹き出し：左に顔、右に名前と台詞（プレイヤーは右寄せ）
      const who = e.type === 'gm' ? 'gm' : e.who;
      const m = el('div', 'msg' + (who === 'gm' ? ' gm' : '') + (who === HUMAN ? ' me' : ''));
      const avb = el('div', 'avbox');
      avb.appendChild(avImg(who, e.face || 'normal'));
      (claimedAt[i] || []).forEach(({ r, ok }) => avb.appendChild(el('span', 'corole r-' + r + (ok ? ' ok' : ''), ROLES[r] + (ok ? '・確定' : ''))));
      m.appendChild(avb);
      const b = el('div', 'bub');
      const nm = el('div', 'nm', NAME[who] || who);
      if (e.gesture) nm.appendChild(el('span', 'ges', e.gesture));
      b.append(nm, el('div', 'tx', e.raw || e.text));
      if (e.raw) b.appendChild(el('div', 'polish', `皆にはこう伝わった：${e.text}`));
      m.appendChild(b);
      frag.appendChild(m);
    } else if (e.type === 'claim') {
      const fmt = list => (list || []).map(r => (e.role === 'guard' ? `${NAME[r.target]}を守って襲撃を防いだ` : `${NAME[r.target]}は${r.wolf ? '人狼だった' : '人狼ではなかった'}`)).join('、');
      if (e.report) {
        const res = fmt(e.fresh);
        if (res) frag.appendChild(el('span', 'claim report', `${NAME[e.who]}の${e.role === 'seer' ? '占い' : e.role === 'medium' ? '霊媒' : ROLES[e.role]}結果：${res}`));
      } else {
        const res = fmt(e.results);
        frag.appendChild(el('span', 'claim', `${NAME[e.who]}が「${ROLES[e.role]}」と名乗り出た${res ? '（' + res + '）' : ''}`));
      }
    } else if (e.type === 'backstage') {
      if (e.replay && s.bsHide) return;
      if (e.who === 'narr') frag.appendChild(el('p', 'nar bs', e.text));
      else {
        const m = el('div', 'msg bs' + (e.replay ? ' replay' : '') + (e.who === 'gm' ? ' gm' : '') + (e.who === HUMAN ? ' me' : ''));
        m.appendChild(avImg(e.who, e.face || 'normal'));
        const b = el('div', 'bub');
        const nm = el('div', 'nm', NAME[e.who] || 'GM');
        nm.appendChild(el('span', 'bstag', '舞台裏'));
        if (e.summary) { nm.appendChild(el('span', 'bstag sum', '状況整理')); m.classList.add('sum'); }
        b.append(nm, el('div', 'tx', e.text));
        m.appendChild(b);
        frag.appendChild(m);
      }
    } else if (e.type === 'rule') {
      const who = x => x.map(id => NAME[id]).join('・');
      frag.appendChild(el('span', 'claim rule' + (e.rejected ? ' off' : ''), e.fizzled
        ? `提案は立ち消え：「${e.text}」（賛成：${who(e.yes)}${e.no.length ? '／反対：' + who(e.no) : ''}）`
        : e.rejected
        ? `提案は見送り：「${e.text}」（反対：${who(e.no)}）`
        : `皆で決めた：「${e.text}」${e.lead ? `（まとめ役：${NAME[e.lead]}）` : ''}（${NAME[e.by]}の提案。賛成：${who(e.yes)}）`));
    } else if (e.type === 'review') {
      const d = el('div', 'review');
      d.appendChild(el('div', 'rv-h', e.title || '対戦レビュー'));
      (e.sections || []).forEach(x => {
        d.appendChild(el('div', 'rv-t', x.title));
        String(x.text || '').split(/\n+/).filter(Boolean).forEach(p => d.appendChild(el('p', 'rv-p', p)));
      });
      frag.appendChild(d);
    } else if (e.type === 'wolfchat') {
      // 人狼どうしの相談（あなたと仲間にしか見えない）
      const m = el('div', 'msg wolf' + (e.who === HUMAN ? ' me' : ''));
      m.appendChild(avImg(e.who, 'normal'));
      const b = el('div', 'bub');
      b.append(el('div', 'nm', `${NAME[e.who]}（ひそひそ）`), el('div', 'tx', e.text));
      m.appendChild(b);
      frag.appendChild(m);
    } else if (e.type === 'private') {
      const d = el('div', 'private');
      d.appendChild(el('div', 'pv-h', 'あなただけに見えています'));
      if (e.role) d.appendChild(el('div', 'pv-role', ROLES[e.role]));
      d.appendChild(el('div', 'pv-tx', e.text));
      frag.appendChild(d);
    } else if (e.type === 'detective') {
      const d = el('p', 'det', e.text);
      if (game.isPlayer) d.dataset.who = s.revealed ? NAME[HUMAN] : `${NAME[HUMAN]}（GMにこっそり）`;
      frag.appendChild(d);
    }
    if (frag.childNodes.length > n0) frag.childNodes[n0].dataset.i = i;
  });
  if (game.busy) {
    const w = waitInfo ? `AI${waitInfo.who ? '（' + waitInfo.who + '）' : ''}が混んでいるので待っています…あと${Math.max(0, Math.ceil((waitInfo.until - Date.now()) / 1000))}秒（${waitInfo.n}/${waitInfo.max}回目）` : busyText();
    frag.appendChild(el('p', 'thinking', w));
  }
  if (game.bsWaiting) frag.appendChild(el('p', 'thinking bs', '舞台裏で誰かが口を開く…'),);
  st.replaceChildren(frag);
  if (lastLogLen < 0) st.scrollTop = st.scrollHeight; // 再読み込み：続きから
  else if (s.log.length > lastLogLen) {
    // 増えた部分の先頭が見えるように。収まるなら一番下まで
    const first = [...st.querySelectorAll('[data-i]')].find(x => +x.dataset.i >= lastLogLen);
    if (first && st.scrollHeight - first.offsetTop > st.clientHeight) st.scrollTop = Math.max(0, first.offsetTop - 16);
    else st.scrollTop = st.scrollHeight;
  } else if (atBottom) st.scrollTop = st.scrollHeight;
  lastLogLen = s.log.length;
}

function busyText() {
  const last = game.calls[game.calls.length - 1];
  const k = { speech: '誰かが口を開こうとしている…', vote: '全員が紙に名前を書いている…', night_wolves: '夜が更けていく…', night_seer: '夜が更けていく…', night_guard: '夜が更けていく…', gm: 'GMが考えている…', summary: 'GMが事件を振り返っている…', backstage: '舞台裏で誰かが口を開く…', backstage_replay: '舞台裏の様子を思い出している…', aftertalk: '出演者が話し出す…', director: '…' };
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

// 参加者ごとの役職の見立て（2列）。自分だけのメモで、AI には渡らない
const GUESS = ['人間', '村人', '占い', '霊媒', '狩人', '人狼', '狂人'];
function guessCells(s, id) {
  const wrap = el('span', 'guess');
  if (game.isPlayer && id === HUMAN) { if (s.phase !== 'prologue') wrap.appendChild(el('span', 'tag', ROLES[s.roles[HUMAN]])); return wrap; }
  const cur = (s.guesses && s.guesses[id]) || ['', ''];
  [0, 1].forEach(col => {
    const sel = el('select', 'gsel');
    sel.title = col ? '見立て（もう一つ）' : '見立て';
    ['', ...GUESS].forEach(v => { const o = el('option', '', v || '—'); o.value = v; if (v === cur[col]) o.selected = true; sel.appendChild(o); });
    if (cur[col]) sel.classList.add('on', /人狼|狂人/.test(cur[col]) ? 'w' : 'h');
    sel.onchange = () => {
      game.setGuess(id, col, sel.value);
      sel.classList.remove('on', 'w', 'h');
      if (sel.value) sel.classList.add('on', /人狼|狂人/.test(sel.value) ? 'w' : 'h');
    };
    wrap.appendChild(sel);
  });
  return wrap;
}

function renderBoard() {
  const b = $('board');
  const s = game.s;
  const parts = [];
  if (!s) { b.replaceChildren(sec('呼び出し', [el('p', 'note', providerLabel())])); return; }

  if (s.phase === 'ended') {
    const w = { village: '人間側の勝利', wolves: '人狼側の勝利', draw: '引き分け' }[s.winner];
    const kids = [el('p', '', w)];
    if (game.isPlayer) {
      const side = ['wolf', 'madman'].includes(s.roles[HUMAN]) ? 'wolves' : 'village';
      kids.push(el('p', 'win', s.winner === 'draw' ? 'あなた：引き分け' : s.winner === side ? 'あなた：勝利' : 'あなた：敗北'));
    }
    if (s.detective && !game.isPlayer) {
      kids.push(el('p', '', `探偵：${s.detective.result}　${s.detective.total > 0 ? '+' : ''}${s.detective.total}点`));
      kids.push(ul(s.detective.list.map(n => li(`${NAME[n.target]}（${n.day}日目）`, `${n.correct ? '正解' : '誤り'} ${n.score > 0 ? '+' : ''}${n.score}`, '', n.correct ? 'ok' : 'bad'))));
    }
    if (s.revealed || game.bsLive()) kids.push(ul(s.ids.map(id => li(NAME[id], ROLES[s.roles[id]]))));
    parts.push(sec('結果', kids));
  }

  if (game.isPlayer) parts.push(mySection(s));
  const plist = ul(s.ids.map(id => {
    const st = s.status[id];
    let tag = st.state === 'alive' ? '生存' : st.state === 'exiled' ? `${st.day}日目 追放` : `${st.day}日目 死亡`;
    if (game.bsLive() && id !== HUMAN) tag = `${ROLES[s.roles[id]]}・${tag}`; // 舞台裏にいる間は配役が見える
    const row = li(NAME[id] + (id === HUMAN ? '（あなた）' : ''), tag, st.state === 'alive' ? '' : 'dead', st.state === 'alive' ? '' : 'bad');
    row.prepend(avImg(id, 'normal', 'av mini' + (st.state === 'alive' ? '' : ' gone')));
    row.insertBefore(guessCells(s, id), row.lastChild);
    row.classList.add('prow');
    return row;
  }));
  plist.classList.add('plist'); // 列をそろえる（顔・名前・見立て2列・状態）
  parts.push(sec('参加者', [plist, el('p', 'note', `プロローグで死亡：${NAME[s.leaver || 'hayakawa']}`)]));

  parts.push(sec('名乗り出', s.claims.length ? [ul(E.mergedClaims(s).map(c => {
    const res = c.results.map(r => (c.role === 'guard' ? `${NAME[r.target]}を守り切った` : `${NAME[r.target]}${r.wolf ? '＝人狼' : '＝人間'}`)).join('・');
    const ok = (s.confirmed || {})[c.role] === c.who;
    return li(`${NAME[c.who]}：${ROLES[c.role]}${ok ? '（確定）' : ''}${res ? '　' + res : ''}`, `${c.day}日目〜`);
  }))] : [el('p', 'note', 'まだありません')]));

  const rules = (s.rules || []).filter(r => r.day === s.day);
  const pend = s.pending && s.pending.day === s.day ? s.pending : null;
  if (rules.length || pend) parts.push(sec('今日の決まり', [
    ...(rules.length ? [ul(rules.map(r => li(`「${r.text}」`, `賛成${r.yes.length}`)))] : []),
    ...(pend ? [el('p', 'note', `相談中：${NAME[pend.who]}「${pend.text}」（賛成${pend.yes.length}・反対${pend.no.length}）`)] : []),
  ]));

  if (s.votes.length) {
    const ld = s.votes[s.votes.length - 1];
    const vs = s.votes.filter(v => v.day === ld.day && v.round === ld.round);
    parts.push(sec(`直近の投票（${ld.day}日目${ld.round === 2 ? '・決選' : ''}）`, [ul(vs.map(v => li(`${NAME[v.voter]} → ${v.target ? NAME[v.target] + (v.dice ? `（サイコロ・${v.dice}人から）` : '') : '棄権'}`, null)))]));
  }

  if (!game.isPlayer) parts.push(nominationSection(s));

  const u = s.usage;
  const kinds = Object.entries(u.byKind).map(([k, n]) => `${KIND[k] || k} ${n}`).join('、');
  parts.push(sec('AIの呼び出し', [
    el('p', 'usage', `${u.calls}回（作り直し ${u.rejected || 0}）`),
    el('p', 'note usage', `入力 ${u.promptTokens.toLocaleString()}（うちキャッシュ ${(u.cachedTokens || 0).toLocaleString()}）／出力 ${u.completionTokens.toLocaleString()}（うち考えた分 ${(u.reasoningTokens || 0).toLocaleString()}）トークン`),
    el('p', 'usage', u.cost ? `費用 $${u.cost.toFixed(3)}（1回平均 $${(u.cost / Math.max(1, u.calls)).toFixed(4)}）` : ''),
    el('p', 'note', kinds || ''),
    // 誰の発言かはゲームが終わるまで出さない（役職がらみの言い損じが多く、正体のヒントになる）
    ...(u.dropped && Object.keys(u.dropped).length ? [el('p', 'note', '採用できなかった発言：' + (s.phase === 'ended' ? Object.entries(u.dropped).map(([id, n]) => `${NAME[id]} ${n}`).join('、') : `${Object.values(u.dropped).reduce((a, b) => a + b, 0)}件`))] : []),
    el('p', 'note', providerLabel()),
    exportButton(s),
  ]));

  if (settings.showSecrets) parts.push(secretSection(s));
  b.replaceChildren(...parts);
}
// 舞台裏から見た夜：人狼の襲撃と相談、狩人の守り、占い師の占い
function nightCard(s, day) {
  const bs = s.backstage || {};
  const visible = (s.revealed || bs.joined != null) && !s.bsHide;
  if (!visible || !s.secret) return null;
  const n = (s.secret.nights || []).find(x => x.day === day);
  if (!n) return null;
  const roleOf = r => E.idsOf(s).filter(id => s.roles[id] === r);
  const names = ids => ids.map(id => NAME[id]).join('・');
  const lines = [];
  if (n.attack) lines.push(`人狼（${names(roleOf('wolf'))}）は${NAME[n.attack]}を襲った。${n.killed ? `${NAME[n.attack]}は命を落とした。` : '狩人に守られて、失敗に終わった。'}`);
  const chat = (s.secret.wolfChat || []).filter(c => c.day === day);
  if (chat.length) lines.push('人狼の相談：' + chat.map(c => `${NAME[c.who]}「${c.text}」`).join(' '));
  else if (n.talk) lines.push('人狼の相談：' + n.talk);
  if (n.guard) lines.push(`狩人（${names(roleOf('guard'))}）は${NAME[n.guard]}を守った。`);
  if (n.divine) { const w = s.roles[n.divine] === 'wolf'; lines.push(`占い師（${names(roleOf('seer'))}）は${NAME[n.divine]}を占った。結果は「${w ? '人狼' : '人狼ではない'}」。`); }
  if (!lines.length) return null;
  const box = el('div', 'nightcard');
  box.appendChild(el('div', 'nh', `${day === 0 ? '初夜' : day + '日目の夜'}の様子（舞台裏のモニターから）`));
  lines.forEach(t => box.appendChild(el('p', '', t)));
  return box;
}

function exportButton(s) {
  const b = el('button', 'ghost small', '記録を書き出す');
  b.type = 'button';
  b.title = '費用の内訳・呼び出しの記録・会話をファイルに保存します（キーは含みません）';
  b.onclick = async () => {
    if (s.phase !== 'ended' && !(await confirmBox('ゲームの途中です。書き出したファイルには全員の役職などのネタバレが入ります。書き出しますか？'))) return;
    const data = game.exportRecord({ version: document.documentElement.dataset.version || '' });
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const filename = `jinro-record-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
    const flash = t => { const o = '記録を書き出す'; b.textContent = t; setTimeout(() => { b.textContent = o; }, 5000); };
    // Claude の中ではページから直接ダウンロードできないので、Claude の保存機能を使う
    if (inClaude) {
      let dl = null;
      try { dl = window.claude && (await window.claude.use('downloads')); } catch { /* */ }
      if (dl) {
        try { await dl.save({ filename, data: blob }); flash('保存しました'); }
        catch (e) { flash(e && e.code === 'declined' ? '保存を取りやめました' : e && e.code === 'rate_limited' ? '少し待ってからもう一度' : '保存できませんでした'); }
        return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  return b;
}
const KIND = { wolfchat: '人狼の相談', speech: '発言', vote: '投票', director: '進行役', night_wolves: '人狼', night_seer: '占い', night_guard: '護衛', gm: 'GM', summary: '総括', backstage: '舞台裏', backstage_replay: '舞台裏（振り返り）', aftertalk: '舞台裏（事件後）' };

// 参加モード：自分だけが知っていること
function mySection(s) {
  const kids = [];
  const r = s.roles[HUMAN];
  const k = s.knowledge[HUMAN];
  const st = s.status[HUMAN];
  if (s.phase === 'prologue') kids.push(el('p', 'note', '役職は今夜、GMから告げられます。'));
  else {
    kids.push(el('p', 'win', `あなたの役職：${ROLES[r]}`));
    const goal = { villager: '人狼をすべて追放する。役職を偽らない。', seer: '毎夜1人が人狼かどうかを知る。いつ名乗り出るかは自由。', medium: '前日に追放された人が人狼だったかを知る。', guard: '毎夜1人を人狼から守る（自分は守れない）。', wolf: '人間のふりをして生き残り、人間側を減らす。', madman: '人間だが、人狼側の勝利を目指す。人狼が誰かは知らない。' }[r];
    kids.push(el('p', 'note', goal));
    if (r === 'wolf') kids.push(el('p', '', '仲間の人狼：' + (k.partners || []).map(x => NAME[x] + (s.status[x].state === 'alive' ? '' : '（不在）')).join('、')));
    const lines = [];
    (k.seer || []).forEach(x => lines.push(li(`${x.day === 0 ? '初夜' : x.day + '日目の夜'}に${NAME[x.target]}を占った`, x.wolf ? '人狼' : '人狼ではない', '', x.wolf ? 'bad' : 'ok')));
    (k.medium || []).forEach(x => lines.push(li(`${x.day}日目に追放された${NAME[x.target]}`, x.wolf ? '人狼' : '人狼ではない', '', x.wolf ? 'bad' : 'ok')));
    (k.guard || []).forEach(x => lines.push(li(`${x.day}日目の夜に${NAME[x.target]}を守った`, x.success ? '襲撃を防いだ' : '')));
    if (lines.length) kids.push(ul(lines));
    if (st.state !== 'alive') kids.push(el('p', 'warn', `あなたは${st.day}日目に${st.state === 'exiled' ? '追放されました' : '襲われました'}。ここからは観戦です。`));
  }
  return sec(`あなた（${NAME[HUMAN]}）`, kids);
}

function providerLabel() {
  if (settings.provider === 'dummy') return '接続先：ダミー（AIは呼んでいません）';
  if (settings.provider === 'claude') {
    const d = readDaily();
    const names = { opus: 'Opus 5.5', sonnet: 'Sonnet 5.5', haiku: 'Haiku 5.5', auto: 'おまかせ' };
    return `接続先：Claude（台詞 ${names[settings.claudeModel] || settings.claudeModel}／軽い用事 ${names[settings.claudeLight] || settings.claudeLight}）${inClaude ? '' : '　※Claude の中で開いていないため使えません'}。このブラウザで今日 ${d.calls} 回・${d.games} ゲーム${d.limitAt ? `。上限に達したのは ${d.limitAt.calls} 回目（${d.limitAt.games} ゲーム目、${d.limitAt.time}）` : ''}${Object.keys(d.models).length ? '。使われたモデル：' + Object.entries(d.models).map(([m, n]) => `${m} ${n}回`).join('、') : ''}`;
  }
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
  d.appendChild(el('p', 'note', '配役：' + s.ids.map(id => `${NAME[id]}=${ROLES[s.roles[id]]}`).join('、')));
  d.appendChild(el('p', 'note', 'メモ：'));
  d.appendChild(ul(s.ids.filter(id => id !== HUMAN).map(id => li(`${NAME[id]}：${s.memos[id] || '—'}`, null))));
  // 書き直しの理由は誰の発言かのヒントになるので、開発者向けの欄にだけ出す（記録ファイルには残る）
  const rd = s.usage.redo;
  if (rd && rd.count) d.appendChild(el('p', 'note', '書き直しの主な理由：' + Object.entries(rd.byReason).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${k}（${n}）`).join('、')));
  if (s.usage.droppedWhy && s.usage.droppedWhy.length) {
    d.appendChild(el('p', 'note', '採用できなかった理由（直近）：'));
    d.appendChild(ul(s.usage.droppedWhy.slice(-5).reverse().map(x => li(`${x.day}日目 ${NAME[x.who]}：${x.why}`, null))));
  }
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
  const acts = game.busy ? [] : game.actions();
  const button = (label, fn, cls = '') => { const b = el('button', cls, label); b.type = 'button'; b.disabled = game.busy; b.onclick = fn; kids.push(b); return b; };
  acts.forEach(a => {
    if (a === 'aftertalk') {
      if (!s.backstageReplay) button('舞台裏を見る（退場した人たちの様子）', async () => {
        await game.replayBackstage();
        const f = document.querySelector('#story .replay');
        if (f) f.scrollIntoView({ block: 'center' });
      }, 'ghost');
      else button(s.bsHide ? '舞台裏の様子を表示する' : '舞台裏の様子を隠す', () => game.toggleBackstage(), 'ghost');
      return;
    }
    if (a === 'start') {
      if (claudeBlocked && settings.provider !== 'claude') kids.push(el('p', 'note warn', 'この Claude の画面では、ゲームから Claude の AI を呼び出せませんでした。お使いのプランや設定によっては使えないことがあります。このまま遊ぶと、AI の代わりに決まった台詞の「ダミー」で動きます。Claude の有料プランでもう一度開くか、Web版（OpenRouter）でお楽しみください。'));
      button('探偵として観戦する', () => startGame('detective'), 'ghost');
      button('参加者として遊ぶ', () => startGame('player'));
      return;
    }
    if (a === 'human_vote') return kids.push(...humanVote(s));
    if (a === 'human_night') return kids.push(...humanNight(s));
    if (a === 'human_counter') {
      const w = s.await;
      kids.push(el('span', 'note', `${NAME[w.who]}が${ROLES[w.role]}を名乗りました。あなたも${ROLES[w.role]}だと名乗りますか？ 名乗るなら「役職を名乗る…」で${ROLES[w.role]}を選び、一言添えて送ってください。`));
      button('名乗る', () => { claimOpen = true; fillClaim(); render(); $('ask-input').focus(); });
      button('名乗らない', () => game.checkPass(), 'ghost');
      return;
    }
    if (a === 'human_last_words') {
      kids.push(el('span', 'note', 'あなたは追放されることになりました。最後の言葉を入力欄に書いて「送る」ボタンで送るか（Enter は改行になります）、'));
      button('何も言わずに去る', () => game.lastWords(''), 'ghost');
      return;
    }
    let label = LABEL[a];
    if (a === 'vote' && s && s.phase === 'revote') label = '決選投票へ';
    if (a === 'vote' && s && s.phase === 'vote') label = '投票をやり直す';
    if (a === 'talk' && s && s.talks) label += `（${s.talks}巡目まで済み）`;
    button(label, () => act(a), a === 'vote' ? '' : 'ghost');
  });
  if (s && s.phase === 'day' && game.shouldNudge()) kids.push(el('span', 'note', 'GMが投票を促しています'));
  if (s && s.named && game.canSpeak()) kids.push(el('span', 'warn', 'あなたが名指しされました。入力欄から答えられます。'));
  c.replaceChildren(...kids);

  // 入力欄
  const inp = $('ask-input');
  const mode = $('ask-mode');
  const speaking = game.isPlayer && game.canSpeak();
  mode.hidden = !speaking;
  $('claim-toggle').hidden = !speaking || $('ask-mode').value !== 'say';
  $('claim-panel').hidden = $('claim-toggle').hidden || !claimOpen;
  const lw = s && s.await && s.await.kind === 'last_words';
  const bsl = game.bsLive();
  inp.placeholder = !s ? '事件が始まると、GMに質問できます'
    : bsl && !lw ? '舞台裏で話す（広間には聞こえません）'
    : s.revealed ? '出演者に質問する（例：レンさん、1日目の投票の理由は？）'
    : lw ? '最後の言葉'
    : speaking && mode.value === 'say' ? (s.phase === 'revote' ? '弁明や意見を言う' : '議論で発言する（例：ユウトさん、さっきの投票の理由は？）')
    : speaking && mode.value === 'gmpub' ? 'GMに皆の前でルールを確認する（例：人狼は毎晩必ず誰かを襲うのですか？）。答えは全員が聞きます'
    : 'GMにこっそり質問する（ルールや公開された情報について）';
  inp.disabled = !s || (game.busy && !bsl);
  $('ask').querySelector('button[type=submit]').disabled = !s || (game.busy && !bsl);

  const er = $('error');
  er.hidden = !game.error && !notice;
  er.textContent = notice || (game.error ? `エラー：${game.error}　もう一度ボタンを押すと、同じ段階をやり直します。` : '');
}

function selectOf(ids, { none, pre } = {}) {
  const sel = el('select');
  if (none) sel.appendChild(Object.assign(el('option', '', none), { value: '' }));
  ids.forEach(id => { const o = el('option', '', NAME[id]); o.value = id; if (id === pre) o.selected = true; sel.appendChild(o); });
  return sel;
}

function humanVote(s) {
  const sel = selectOf(s.await.candidates, { none: '棄権する' });
  const gray = s.await.dice;
  const need = gray ? Math.min(3, gray.length) : 0;
  const box = el('span', 'dicebox');
  const checks = [];
  if (gray) {
    const o = el('option', '', '🎲 サイコロ'); o.value = '__dice'; sel.appendChild(o);
    gray.forEach(id => {
      const lab = el('label', 'dicepick');
      const c = el('input'); c.type = 'checkbox'; c.checked = true; c.value = id;
      lab.append(c, document.createTextNode(NAME[id]));
      checks.push(c); box.appendChild(lab);
    });
    box.appendChild(el('span', 'note', `候補を${need}人以上残してください。誰を外したかは誰にも伝わりません。`));
    box.style.display = 'none';
  }
  const b = el('button', '', s.runoff.length ? '決選投票に入れる' : '投票する');
  b.type = 'button'; b.disabled = game.busy;
  const refresh = () => {
    const d = sel.value === '__dice';
    box.style.display = d ? '' : 'none';
    b.disabled = game.busy || (d && checks.filter(c => c.checked).length < need);
  };
  if (gray) { sel.onchange = refresh; checks.forEach(c => { c.onchange = refresh; }); }
  b.onclick = async () => {
    if (sel.value === '__dice') {
      const picks = checks.filter(c => c.checked).map(c => c.value);
      if (picks.length < need) return;
      if (await confirmBox(`${picks.map(x => NAME[x]).join('・')}の${picks.length}人からサイコロで決めますか？`)) game.vote({ dice: picks });
      return;
    }
    const t = sel.value || null;
    if (await confirmBox(t ? `${NAME[t]}に投票しますか？` : '棄権しますか？')) game.vote(t);
  };
  const note = gray ? '追放したい人を1人選ぶか、今日だけは「サイコロ」も選べます（他の人の票は見えません）。' : '追放したい人を1人選んでください（他の人の票は見えません）。';
  return [el('span', 'note', note), sel, box, b];
}

function humanNight(s) {
  const w = s.await;
  const al = s.ids.filter(id => s.status[id].state === 'alive' && id !== HUMAN);
  let ids = al, text = '';
  if (w.act === 'meeting') {
    return [el('span', 'note', '初夜の顔合わせ。仲間の人狼と作戦を相談できます（襲撃はありません）。仲間に占い師や霊媒師を「偽って出て」「出ないで」「臨機応変に」と頼むと、昼はそのとおりに動きます。'), ...whisperBox(), (() => { const b = el('button', '', '相談を終える'); b.type = 'button'; b.disabled = game.busy; b.onclick = () => game.endMeeting(); return b; })()];
  }
  if (w.act === 'divine') {
    const seen = s.knowledge[HUMAN].seer.map(x => x.target);
    ids = al.filter(x => !seen.includes(x));
    text = '占い師として、人狼かどうかを知りたい1人を選んでください。';
  } else if (w.act === 'guard') text = '狩人として、今夜人狼から守る1人を選んでください。';
  else {
    ids = al.filter(x => s.roles[x] !== 'wolf');
    text = '人狼として、今夜襲う1人を選んでください。';
  }
  const out = [el('span', 'note', text)];
  const partner = (s.knowledge[HUMAN].partners || []).find(x => s.status[x].state === 'alive');
  if (w.act === 'attack' && partner) out.push(...whisperBox());
  const sel = selectOf(ids, { pre: w.suggestion });
  const b = el('button', '', '決める');
  b.type = 'button'; b.disabled = game.busy;
  b.onclick = () => game.submitNight(sel.value);
  out.push(sel, b);
  return out;
}

// 仲間にささやく入力欄
function whisperBox() {
  const inp = el('input'); inp.type = 'text'; inp.maxLength = 300; inp.placeholder = '仲間にささやく（例：占い師を名乗った黒田さんを狙おう）'; inp.className = 'whisper';
  const b = el('button', 'ghost', 'ささやく'); b.type = 'button'; b.disabled = game.busy;
  const send = () => { const v = inp.value.trim(); if (v) game.whisper(v); };
  b.onclick = send;
  inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); send(); } });
  return [inp, b];
}

async function act(a) {
  await game[a]();
}

function startGame(mode) {
  if (settings.provider !== 'dummy' && !readyToCall()) { openSettings(); return; }
  if (mode === 'player') {
    const name = ($('start-name').value || '').trim().replace(/(さん|君|くん|様|ちゃん)$/, '');
    if (!name) { $('start-name').focus(); return; }
    if (Object.entries(NAME).some(([id, n]) => id !== HUMAN && n === name)) { alertText(`「${name}」は登場人物と同じ名前です。別の名前にしてください。`); return; }
    settings.playerName = name; settings.playerIntro = ($('start-intro').value || '').trim(); saveSettings();
    // 初めて遊ぶ人は村人から（役職の能力や嘘の名乗りは、慣れてから）
    game.start(undefined, { mode: 'player', name, intro: settings.playerIntro, humanRole: settings.firstTime !== 'no' ? 'villager' : '' });
  } else game.start(undefined, { mode: 'detective' });
  render();
}
function alertText(t) { notice = t; render(); notice = ''; }

function readyToCall() {
  if (settings.provider === 'claude') return inClaude;
  if (settings.provider === 'openrouter') return !!loadKey() && !!String(settings.model || settings.lightModel || '').trim();
  if (settings.provider === 'custom') return !!settings.customUrl && !!String(settings.model || settings.lightModel || '').trim();
  return true;
}

$('ask').onsubmit = e => {
  e.preventDefault();
  const s = game.s;
  const v = $('ask-input').value.trim();
  if (s && s.await && s.await.kind === 'last_words') { $('ask-input').value = ''; game.lastWords(v); return; }
  if (game.bsLive()) { if (v && game.backstageSay(v)) $('ask-input').value = ''; return; }
  if (game.isPlayer && game.canSpeak() && $('ask-mode').value === 'say') {
    const claim = claimOpen ? readClaim() : null;
    if (!v && !claim) return;
    if (game.say(v, claim)) { $('ask-input').value = ''; claimOpen = false; render(); }
    return;
  }
  if (!v) return;
  $('ask-input').value = '';
  if (game.isPlayer && game.canSpeak() && $('ask-mode').value === 'gmpub') { game.askPublic(v); return; }
  game.ask(v);
};

// 名乗り出の入力
let claimOpen = false;
$('ask-mode').onchange = () => render();
$('claim-toggle').onclick = () => { claimOpen = !claimOpen; if (claimOpen) fillClaim(); render(); };
$('claim-role').onchange = () => fillClaim(true);
$('claim-add').onclick = () => addClaimRow();
function fillClaim(roleChanged) {
  const s = game.s;
  const role = $('claim-role').value;
  // 人間側は本当の役職しか名乗れない（村人は「村人です」だけ）。人狼・狂人は人狼・狂人以外を名乗れる
  [...$('claim-role').options].forEach(o => { o.hidden = o.disabled = !E.canClaim(s, HUMAN, o.value); });
  if (!roleChanged) $('claim-role').value = s.await && s.await.kind === 'counter' ? s.await.role : ['seer', 'medium', 'guard'].includes(s.roles[HUMAN]) ? s.roles[HUMAN] : 'villager';
  const r = $('claim-role').value;
  $('claim-rows').replaceChildren();
  $('claim-add').hidden = !['seer', 'medium', 'guard'].includes(r);
  $('claim-add').textContent = r === 'guard' ? '守り切った相手を追加' : '結果を追加';
  if (r === s.roles[HUMAN] && (r === 'seer' || r === 'medium')) s.knowledge[HUMAN][r].forEach(k => addClaimRow(k.target, k.wolf));
  if (r === 'guard' && s.roles[HUMAN] === 'guard') s.knowledge[HUMAN].guard.filter(k => k.success).forEach(k => addClaimRow(k.target));
  void role;
}
function addClaimRow(target, wolf) {
  const s = game.s;
  const row = el('div', 'row claimrow');
  const t = selectOf(s.ids.filter(x => x !== HUMAN), { pre: target });
  const w = el('select');
  if ($('claim-role').value === 'guard') { const o = el('option', '', 'を守って襲撃を防いだ'); o.value = 'guarded'; w.appendChild(o); }
  else [['false', '人狼ではなかった'], ['true', '人狼だった']].forEach(([v, l]) => { const o = el('option', '', l); o.value = v; if (String(!!wolf) === v) o.selected = true; w.appendChild(o); });
  const x = el('button', 'ghost', '×'); x.type = 'button'; x.onclick = () => row.remove();
  row.append(t, w, x);
  $('claim-rows').appendChild(row);
}
function readClaim() {
  const role = $('claim-role').value;
  const results = [...document.querySelectorAll('.claimrow')].map(r => {
    const [t, w] = r.querySelectorAll('select');
    return w.value === 'guarded' ? { target: t.value, guarded: true } : { target: t.value, wolf: w.value === 'true' };
  });
  return { role, results: ['seer', 'medium', 'guard'].includes(role) ? results : [] };
}

function render() {
  const s = game.s;
  $('phase').textContent = s ? (s.day > 0 && s.phase !== 'ended' ? `${s.day}日目・` : '') + ({ prologue: 'プロローグ', night0: '初夜', day: '議論', vote: '投票', revote: '決選投票', night: '夜', ended: s.revealed ? '舞台裏' : '事件終了' }[s.phase] || '') : '';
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
  ['model', 'fallbackModels', 'lightModel', 'reasoning', 'reasoningLight', 'customUrl', 'customKey', 'ollamaUrl', 'ollamaModel', 'keyStore', 'keyLimit', 'speakersPerRound', 'director', 'polish', 'firstTime', 'nudgeAfter', 'claudeModel', 'claudeLight', 'claudeEffort', 'claudeEffortLight'].forEach(k => { if (f[k]) f[k].value = settings[k] ?? DEFAULT_SETTINGS[k] ?? ''; });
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
  $('provider-claude').hidden = !inClaude && settings.provider !== 'claude';
  $('claude-daily').textContent = settings.provider === 'claude' ? providerLabel() : '';
}
form.addEventListener('change', () => {
  const f = form.elements;
  settings.provider = form.querySelector('input[name=provider]:checked')?.value || settings.provider;
  ['model', 'fallbackModels', 'lightModel', 'reasoning', 'reasoningLight', 'customUrl', 'customKey', 'ollamaUrl', 'ollamaModel', 'keyStore', 'keyLimit', 'director', 'polish', 'firstTime', 'nudgeAfter', 'claudeModel', 'claudeLight', 'claudeEffort', 'claudeEffortLight'].forEach(k => { if (f[k]) settings[k] = f[k].value; });
  settings.speakersPerRound = Math.max(2, Math.min(6, +f.speakersPerRound.value || 4));
  settings.showSecrets = f.showSecrets.checked;
  saveSettings();
  syncSettingsUI();
  render();
});
$('btn-settings').onclick = openSettings;
$('ver').textContent = document.documentElement.dataset.version || '—';
$('or-login').onclick = () => { saveSettings(); startLogin(settings.keyLimit || '5'); };
$('or-logout').onclick = () => { saveKey(''); syncSettingsUI(); render(); };
// ---------- モデルを選ぶ画面 ----------
// 実際に遊んで具合の良かったもの（一覧にあれば上に出す）
const RECOMMENDED = [
  [/^google\/gemini-3\.7-flash$/, 'おすすめ：安くて会話が崩れにくい'],
  [/^anthropic\/claude-sonnet-5\.5$/, '高品質（高め）'],
  [/^anthropic\/claude-haiku-5\.5$/, '軽い用事向け'],
];
const GAME_IN = 1.6e6, GAME_OUT = 6e4; // 1ゲームの目安（トークン）
let pickTarget = 'model';
const recOf = m => { const r = RECOMMENDED.find(([re]) => re.test(m.id)); return r ? r[1] : ''; };
const recIdx = m => { const i = RECOMMENDED.findIndex(([re]) => re.test(m.id)); return i < 0 ? 99 : i; };
const perGame = m => m.prompt * GAME_IN + m.completion * GAME_OUT;
async function openModelPicker(target) {
  pickTarget = target;
  $('mp-title').textContent = { model: 'メインのモデルを選ぶ', lightModel: '軽い用事のモデルを選ぶ', fallbackModels: '予備のモデルを追加する' }[target] || 'モデルを選ぶ';
  $('mp-search').value = '';
  $('model-picker').showModal();
  if (!models.length) {
    $('mp-list').replaceChildren(el('p', 'note', '一覧を取得しています…'));
    try { models = await listModels(); }
    catch (e) { $('mp-list').replaceChildren(el('p', 'note', e.message)); return; }
  }
  renderModelList();
  $('mp-search').focus();
}
function renderModelList() {
  const q = $('mp-search').value.trim().toLowerCase();
  const free = $('mp-free').checked;
  const sort = $('mp-sort').value;
  const cur = String($('settings-form')?.elements[pickTarget]?.value || '').split(',').map(x => x.trim());
  let list = models.filter(m => (!free || m.free) && (!q || (m.id + ' ' + m.name).toLowerCase().includes(q)));
  list.sort(sort === 'cheap' ? (a, b) => perGame(a) - perGame(b)
    : sort === 'name' ? (a, b) => a.name.localeCompare(b.name)
    : (a, b) => (recIdx(a) - recIdx(b)) || (b.free - a.free) || a.name.localeCompare(b.name));
  const items = list.slice(0, 300).map(m => {
    const b = el('button', 'mp-item' + (cur.includes(m.id) ? ' on' : ''));
    b.type = 'button';
    const top = el('div', 'mp-name', m.name);
    const rec = recOf(m);
    if (rec) top.appendChild(el('span', 'mp-rec', rec));
    if (m.free) top.appendChild(el('span', 'mp-rec free', '無料'));
    b.append(top, el('div', 'mp-id', m.id),
      el('div', 'mp-price', m.free ? '無料（1日の回数に上限あり）'
        : `1ゲーム約 $${perGame(m).toFixed(2)}（目安）　入力 $${(m.prompt * 1e6).toFixed(2)}／出力 $${(m.completion * 1e6).toFixed(2)}（100万トークンあたり）`));
    b.onclick = () => {
      const f = $('settings-form').elements[pickTarget];
      if (pickTarget === 'fallbackModels') {
        const now = String(f.value || '').split(',').map(x => x.trim()).filter(Boolean).filter(x => x !== m.id);
        f.value = [...now, m.id].slice(-2).join(', ');
      } else f.value = m.id;
      f.dispatchEvent(new Event('change', { bubbles: true })); // 設定の保存は change で行う
      $('model-picker').close();
    };
    return b;
  });
  $('mp-list').replaceChildren(...(items.length ? items : [el('p', 'note', '見つかりませんでした。')]));
  if (list.length > 300) $('mp-list').appendChild(el('p', 'note', `ほか${list.length - 300}件。名前で絞り込んでください。`));
}
document.querySelectorAll('.pick-model').forEach(b => { b.onclick = () => openModelPicker(b.dataset.target); });
$('mp-search').oninput = renderModelList;
$('mp-sort').onchange = renderModelList;
$('mp-free').onchange = renderModelList;
$('mp-close').onclick = () => $('model-picker').close();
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

// 発言欄：Enter で送る（Shift+Enter で改行。変換中の Enter は送らない）。内容に合わせて高さを広げる
{
  const ta = $('ask-input');
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, window.innerHeight * 0.4) + 'px'; };
  ta.addEventListener('input', fit);
  ta.addEventListener('keydown', e => {
    // 最後の言葉は取り消しがきかないので、Enter では送らない（改行になる。「送る」ボタンで送る）
    if (game.s && game.s.await && game.s.await.kind === 'last_words') return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); $('ask').requestSubmit(); }
  });
  $('ask').addEventListener('submit', () => setTimeout(fit, 0));
}
