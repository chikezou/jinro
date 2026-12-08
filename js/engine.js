// 進行・判定のロジック。AI を一切使わない純粋な関数だけを置く。
// WorldOS 版 hidden-role-case-board のロジックを移植し、行き詰まらないように
// 「不正・欠けた票は棄権」「夜の不正な行動は代わりの対象」にしている。

import { PLAYERS, DECK, pointsFor, HUMAN, LEAVERS, MOODS, IDEAS, HOOKS, OPENERS } from './data.js';

// 探偵モードの参加者（9人の人物）
export const IDS = PLAYERS.map(p => p.id);

export function makeRng(seed) {
  if (seed == null) {
    return n => {
      const a = new Uint32Array(1);
      globalThis.crypto.getRandomValues(a);
      return a[0] % n;
    };
  }
  let s = seed >>> 0 || 1;
  return n => {
    s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return s % n;
  };
}

export function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function deal(rng, ids = IDS) {
  const deck = [];
  DECK.forEach(([r, n]) => { for (let i = 0; i < n; i++) deck.push(r); });
  if (deck.length !== ids.length) throw new Error('配役の数が人数と合いません');
  const d = shuffle(deck, rng);
  return Object.fromEntries(ids.map((id, i) => [id, d[i]]));
}

// opt.mode: 'detective'（観戦）| 'player'（参加）。参加モードでは6人から1人がプロローグで館を出ていき、
// 残る8人と人間で9人になる。opt.leaver で出ていく人を固定できる（テスト用）。opt.humanRole で参加者の役職を固定できる。
export function newGame(seed, opt = {}) {
  const rng = makeRng(seed);
  const mode = opt.mode === 'player' ? 'player' : 'detective';
  let ids = IDS.slice();
  let leaver = 'hayakawa';
  if (mode === 'player') {
    leaver = LEAVERS.includes(opt.leaver) ? opt.leaver : LEAVERS[rng(LEAVERS.length)];
    ids = [...IDS.filter(x => x !== leaver), HUMAN];
  }
  const roles = deal(rng, ids);
  // opt.humanRole：参加者の役職を固定する（初めて遊ぶ人は村人）。その役職を持っていた人と入れ替える
  if (mode === 'player' && opt.humanRole && roles[HUMAN] !== opt.humanRole) {
    const other = ids.find(id => id !== HUMAN && roles[id] === opt.humanRole);
    if (other) [roles[HUMAN], roles[other]] = [roles[other], roles[HUMAN]];
  }
  const plan = fakePlan(rng, ids, roles);
  // 本物の占い師が名乗るタイミング：first（すぐ）30%／asked（促されてから）40%／late（2日目の朝まで様子を見る）30%
  const cr = rng(100);
  plan.seerCO = cr < 30 ? 'first' : cr < 70 ? 'asked' : 'late';
  // 本物の霊媒師が名乗るタイミング：early（1日目、占い師の名乗りや促しのあと）50%／result（最初の結果が出た朝）50%
  plan.mediumCO = rng(2) ? 'early' : 'result';
  const flavor = dealFlavor(rng, ids);
  const opener = OPENERS[rng(OPENERS.length)];
  const knowledge = {};
  ids.forEach(id => {
    knowledge[id] = { seer: [], medium: [], guard: [] };
    if (roles[id] === 'wolf') knowledge[id].partners = ids.filter(x => x !== id && roles[x] === 'wolf');
  });
  return {
    version: 2,
    mode,
    ids,
    leaver,
    human: mode === 'player' ? { name: opt.name || 'あなた', intro: opt.intro || '' } : null,
    phase: 'prologue',
    day: 0,
    roles,
    status: Object.fromEntries(ids.map(id => [id, { state: 'alive', day: 0 }])),
    log: [],          // 公開ログ（探偵にも見える）
    claims: [],       // 公開された名乗り出
    votes: [],        // 公開された投票（棄権を含む）
    knowledge,        // 本人だけの知識（コードが保存して毎回渡す）
    memos: Object.fromEntries(ids.map(id => [id, ''])),
    secret: { nights: [], voteReasons: [], plan }, // 感想戦まで誰にも見せない
    flavor, // 人物ごとの「今回の気分・こだわり・最初に気になった人」（本人にだけ渡す）
    opener, // 1日目の最初の話題
    quietDays: 0,
    talks: 0,
    runoff: [],
    winner: 'none',
    nominations: [],
    usage: { calls: 0, byKind: {}, promptTokens: 0, completionTokens: 0, cost: 0, retries: 0 },
  };
}

// 人狼側の作戦（ゲーム開始時にくじで決める。AI の人物だけが担当する）
// ここで決めるのは「本物より先に、自分から偽って名乗る」担当だけ。誰かが名乗ったあとの対抗は、
// GMの対抗確認のときにその場で決める（resolveCheck）。先に名乗る偽者は、狂人と人狼が同じくらいの確率になるようにする
// （「先に名乗った偽者＝人狼」と分からないように）。占い師：30%、霊媒師：10%
export function fakePlan(rng, ids, roles) {
  const ai = ids.filter(id => id !== HUMAN);
  const mad = ai.filter(id => roles[id] === 'madman');
  const wolves = ai.filter(id => roles[id] === 'wolf');
  const pick = () => {
    const useMad = mad.length && (!wolves.length || rng(2) === 0);
    return useMad ? mad[0] : wolves.length ? wolves[rng(wolves.length)] : '';
  };
  const seerFaker = rng(100) < 30 ? pick() : '';
  let mediumFaker = rng(100) < 10 ? pick() : '';
  if (mediumFaker === seerFaker) mediumFaker = '';
  return { seerFaker, mediumFaker, seerTiming: 'first', mediumTiming: 'first' };
}

// GMの対抗確認で、誰が対抗して名乗るか（AI の人物だけ。本物は必ず、偽者はくじ）。
// 狂人が先に決め、人狼はそれを見て決める（狂人が出たら潜みやすい。出なければ自分が出やすい）。
// 並び順はくじで混ぜるので、出てきた順番から正体は分からない。
export const COUNTER_ODDS = { madman: { seer: 70, medium: 25 }, wolfAlone: { seer: 50, medium: 25 }, wolfWithMad: { seer: 20, medium: 10 }, wolfPartnerOut: { seer: 5, medium: 5 } };
export function decideCounters(s, role, rng) {
  const al = alive(s).filter(id => id !== HUMAN);
  const claimedRole = id => s.claims.some(c => c.who === id && c.role === role);
  const fakingOther = id => s.claims.some(c => c.who === id && c.role !== role && c.role !== 'villager');
  const out = [];
  al.filter(id => s.roles[id] === role && !claimedRole(id)).forEach(id => out.push({ id, real: true }));
  // 作戦で担当が決まっていれば（夜の相談でプレイヤーの人狼が頼んだ場合など）、その人が名乗る
  const planned = s.secret && s.secret.plan && s.secret.plan[role === 'seer' ? 'seerFaker' : 'mediumFaker'];
  if (planned && ['wolf', 'madman'].includes(s.roles[planned]) && al.includes(planned) && !claimedRole(planned) && !fakingOther(planned) && !s.claims.some(c => c.who === planned)) {
    out.push({ id: planned, fake: true });
    for (let i = out.length - 1; i > 0; i--) { const k = rng(i + 1); [out[i], out[k]] = [out[k], out[i]]; }
    return out;
  }
  const mad = al.find(id => s.roles[id] === 'madman' && !claimedRole(id) && !fakingOther(id));
  const madOut = !!mad && rng(100) < COUNTER_ODDS.madman[role];
  if (madOut) out.push({ id: mad, fake: true });
  const wolfIn = idsOf(s).some(id => isWolf(s, id) && claimedRole(id));
  const noFake = (s.secret && s.secret.plan && s.secret.plan.noFake) || [];
  const wolves = al.filter(id => isWolf(s, id) && !claimedRole(id) && !fakingOther(id) && !noFake.includes(id));
  // 臨機応変を任された仲間：同じ役職がもう2人以上名乗っていたら、3人目になるのは控えやすい
  const flex = (s.secret && s.secret.plan && s.secret.plan.flex) || [];
  const already = new Set(s.claims.filter(c => c.role === role).map(c => c.who)).size;
  // 仲間がもう別の役職を偽っているなら、2人そろって名乗り出るのはまれ（両方とも偽者だと見られ、まとめて追放されかねない）
  const wolfFakingOther = idsOf(s).some(id => isWolf(s, id) && fakingOther(id));
  const odds = wolfFakingOther ? COUNTER_ODDS.wolfPartnerOut : (madOut ? COUNTER_ODDS.wolfWithMad : COUNTER_ODDS.wolfAlone);
  if (!wolfIn && wolves.length) {
    const w = wolves[rng(wolves.length)];
    const o = flex.includes(w) && already >= 2 ? Math.min(odds[role], 10) : odds[role];
    if (rng(100) < o) out.push({ id: w, fake: true });
    else if (flex.includes(w) && already >= 2) out.push({ id: w, heldBack: true });
  }
  for (let i = out.length - 1; i > 0; i--) { const k = rng(i + 1); [out[i], out[k]] = [out[k], out[i]]; }
  return out;
}

export function dealFlavor(rng, ids) {
  const ai = ids.filter(id => id !== HUMAN);
  const ideas = shuffle(IDEAS, rng);
  const out = {};
  ai.forEach((id, i) => {
    const others = ids.filter(x => x !== id);
    out[id] = { mood: MOODS[rng(MOODS.length)], idea: ideas[i % ideas.length], suspect: others[rng(others.length)], hook: HOOKS[rng(HOOKS.length)] };
  });
  return out;
}

export const idsOf = s => s.ids || IDS;
export const alive = s => idsOf(s).filter(id => s.status[id].state === 'alive');
export const aliveWith = (s, role) => alive(s).filter(id => s.roles[id] === role);
export const isWolf = (s, id) => s.roles[id] === 'wolf';

export function winnerOf(s) {
  const al = alive(s);
  const w = al.filter(id => isWolf(s, id)).length;
  if (w === 0) return 'village';
  if (w >= al.length - w) return 'wolves';
  return 'none';
}

// ---------- あと何回外せるか（最悪の場合） ----------
// 狩人の守りがなく毎晩1人が死に、狂人も人狼に票を合わせるとしたとき、人狼でない人をあと何回追放しても、
// まだ投票で人狼を追い出せる日が残るか。-1 は、すでに人狼側の票が人間側の票に並んでいる。
export function worstMisses(n, w, m = 1) {
  const outvoted = c => w + m >= c - w - m;
  if (outvoted(n)) return -1;
  let k = 0, cur = n;
  for (;;) {
    const next = cur - 2;
    if (w >= cur - 1 - w || w >= next - w || outvoted(next)) return k;
    k++; cur = next;
  }
}
// GMが公開情報だけで言える場合分け：人狼2人（いつでもありうる）と、1人（誰かが追放された後）
export function marginCases(s) {
  const n = alive(s).length;
  const exiled = idsOf(s).filter(id => s.status[id].state === 'exiled').length;
  const cases = [{ wolves: 2, misses: worstMisses(n, 2) }];
  if (exiled >= 1) cases.push({ wolves: 1, misses: worstMisses(n, 1) });
  return { alive: n, cases };
}

// ---------- サイコロ（1日目の投票だけ） ----------
// グレー（名乗り出ておらず、占い師を名乗る人の結果にも出ていない人）からランダムに1人へ投票する。
// 候補は本人が3人以上に絞れる（誰を外したかは本人しか知らない）。
export const DICE_MIN = 3;
export function diceDay(s) { return s.day === 1 && !s.runoff.length; }
export function grayOf(s, voter) {
  const al = alive(s).filter(x => x !== voter);
  const claimed = new Set(s.claims.map(c => c.who));
  const judged = new Set(s.claims.filter(c => c.role === 'seer').flatMap(c => (c.results || []).map(r => r.target)));
  const g = al.filter(x => !claimed.has(x) && !judged.has(x));
  return g.length ? g : al;
}
export function rollDice(s, voter, picks, rng = makeRng()) {
  const gray = grayOf(s, voter);
  let pool = [...new Set((Array.isArray(picks) ? picks : []).filter(x => gray.includes(x)))];
  if (pool.length < Math.min(DICE_MIN, gray.length)) pool = gray;
  return { target: pool[rng(pool.length)], dice: pool.length };
}

// 投票を集計する。不正な票・欠けた票は棄権として扱う。
export function tally(s, ballots, candidates = null) {
  const al = alive(s);
  const seen = new Set();
  const counted = [];
  const map = new Map((ballots || []).map(b => [b && b.voter, b]));
  for (const voter of al) {
    const b = map.get(voter);
    let target = b && b.target;
    let ok = !!target && target !== voter && al.includes(target);
    if (ok && candidates && candidates.length) ok = candidates.includes(target);
    if (seen.has(voter)) ok = false;
    seen.add(voter);
    counted.push({ voter, target: ok ? target : null, reason: (b && b.reason) || '', ...(ok && b.dice ? { dice: b.dice } : {}) });
  }
  const t = {};
  counted.forEach(b => { if (b.target) t[b.target] = (t[b.target] || 0) + 1; });
  const max = Math.max(0, ...Object.values(t));
  const lead = max > 0 ? Object.keys(t).filter(k => t[k] === max) : [];
  return { ballots: counted, tally: t, lead };
}

// 投票結果を反映する。戻り値で次に何が起きるかを返す。
export function applyVote(s, ballots) {
  const round = s.runoff.length ? 2 : 1;
  const r = tally(s, ballots, s.runoff.length ? s.runoff : null);
  r.ballots.forEach(b => {
    s.votes.push({ day: s.day, round, voter: b.voter, target: b.target, ...(b.dice ? { dice: b.dice } : {}) });
    s.secret.voteReasons.push({ day: s.day, round, voter: b.voter, target: b.target, reason: b.reason, ...(b.dice ? { dice: b.dice } : {}) });
  });
  if (r.lead.length === 1) {
    const target = r.lead[0];
    s.status[target] = { state: 'exiled', day: s.day };
    s.runoff = [];
    s.winner = winnerOf(s);
    s.phase = s.winner === 'none' ? 'night' : 'ended';
    return { kind: 'exile', target, ...r, round };
  }
  if (round === 1 && r.lead.length > 1) {
    s.runoff = r.lead;
    s.phase = 'revote';
    return { kind: 'runoff', candidates: r.lead, ...r, round };
  }
  // 決選でも同数、または全員棄権
  s.runoff = [];
  s.phase = 'night';
  return { kind: 'no_exile', ...r, round };
}

// 夜の行動の検証。不正な対象は、占い・襲撃はランダムな正しい対象に置き換え、護衛は無効にする。
export function sanitizeNight(s, acts, first, rng = makeRng()) {
  const al = alive(s);
  const out = { attack: '', guard: '', divine: '', fixed: [] };
  const seer = aliveWith(s, 'seer')[0];
  const guard = aliveWith(s, 'guard')[0];
  const wolves = aliveWith(s, 'wolf');
  if (seer) {
    const seen = s.knowledge[seer].seer.map(x => x.target);
    const okD = t => t && al.includes(t) && t !== seer && !seen.includes(t);
    if (okD(acts.divine)) out.divine = acts.divine;
    else {
      const c = al.filter(okD);
      out.divine = c.length ? c[rng(c.length)] : '';
      out.fixed.push('divine');
    }
  }
  if (!first) {
    if (wolves.length) {
      const okA = t => t && al.includes(t) && !isWolf(s, t);
      if (okA(acts.attack)) out.attack = acts.attack;
      else {
        const c = al.filter(okA);
        out.attack = c.length ? c[rng(c.length)] : '';
        out.fixed.push('attack');
      }
    }
    if (guard) {
      if (acts.guard && al.includes(acts.guard) && acts.guard !== guard) out.guard = acts.guard;
      else out.fixed.push('guard');
    }
  }
  return out;
}

// 夜を解決して朝にする。本人だけの結果は knowledge に保存する。
export function resolveNight(s, acts, first, extra = {}) {
  const day = s.day + 1;
  const seer = aliveWith(s, 'seer')[0];
  const guard = aliveWith(s, 'guard')[0];
  const medium = aliveWith(s, 'medium')[0];
  let killed = '';
  if (!first) {
    const guarded = !!guard && !!acts.guard && acts.guard === acts.attack;
    if (guard && acts.guard) s.knowledge[guard].guard.push({ day: s.day, target: acts.guard, success: guarded });
    if (acts.attack && !guarded) {
      killed = acts.attack;
      s.status[killed] = { state: 'killed', day };
    }
  }
  if (seer && acts.divine) s.knowledge[seer].seer.push({ day: s.day, target: acts.divine, wolf: isWolf(s, acts.divine) });
  const ex = idsOf(s).find(id => s.status[id].state === 'exiled' && s.status[id].day === s.day);
  if (medium && ex && !first) s.knowledge[medium].medium.push({ day: s.day, target: ex, wolf: isWolf(s, ex) });
  s.secret.nights.push({ day: s.day, ...acts, killed, ...extra });
  s.quietDays = first ? 0 : (killed || ex ? 0 : s.quietDays + 1);
  s.day = day;
  s.talks = 0;
  s.runoff = [];
  let w = first ? 'none' : winnerOf(s);
  if (w === 'none' && s.quietDays >= 3) w = 'draw';
  s.winner = w;
  s.phase = w === 'none' ? 'day' : 'ended';
  return { day, killed, winner: w };
}

// 名乗り出を記録する。村人・役職者が自分以外の役職を名乗るのはルール違反として拒否する。
export function canClaim(s, who, role) {
  const real = s.roles[who];
  if (real === 'wolf' || real === 'madman') return role !== 'wolf' && role !== 'madman';
  return role === real; // 人間側は本当の役職しか名乗れない（村人が「村人です」と言うのは可）
}

export function recordClaim(s, who, claim) {
  const entry = { day: s.day, round: s.rounds || 0, who, role: claim.role, results: (claim.results || []).slice(0, 10) };
  s.claims.push(entry);
  return entry;
}

// 「確定」：公開情報だけで本物とみなしてよい占い師・霊媒師。
// 本物のAIは偽者が名乗ると次の巡で必ず対抗し、偽者も本物が名乗ると次の巡で対抗するので、
// 名乗りが1人のままGMの対抗確認が済み、名乗りより前にいなくなった人もおらず、確かな食い違いもなければ確定とする。
export function confirmedClaims(s) {
  const out = {};
  for (const role of ['seer', 'medium']) {
    const cs = s.claims.filter(c => c.role === role);
    const who = [...new Set(cs.map(c => c.who))];
    if (who.length !== 1) continue;
    const id = who[0];
    const first = cs.reduce((a, c) => ((c.round ?? 0) < (a.round ?? 0) ? c : a), cs[0]);
    // GMの対抗確認が済んでいること（対抗する人がいれば、そこで出てくる）
    if (!cs.some(c => c.checked)) continue;
    // 名乗りより前にいなくなった人がいれば、その人が本物だった可能性が残る
    const goneBefore = idsOf(s).some(x => {
      if (x === id) return false;
      const st = s.status[x];
      return st.state === 'killed' ? st.day <= first.day : st.state === 'exiled' ? st.day < first.day : false;
    });
    if (goneBefore) continue;
    // 確かな食い違い：「人狼だった」と言った相手が夜に襲われた（人狼は仲間を襲えない）
    if (role === 'seer' && cs.some(c => (c.results || []).some(r => r.wolf && s.status[r.target] && s.status[r.target].state === 'killed'))) continue;
    out[role] = id;
  }
  return out;
}

// 名乗り出を「人×役職」ごとにまとめる。結果は相手ごとに最新のものを1つだけ（報告のたびに増えた重複を除く）
export function mergedClaims(s) {
  const map = new Map();
  for (const c of s.claims) {
    const key = c.who + ':' + c.role;
    if (!map.has(key)) map.set(key, { who: c.who, role: c.role, day: c.day, lastDay: c.day, results: [] });
    const m = map.get(key);
    m.lastDay = c.day;
    for (const r of c.results || []) {
      const i = m.results.findIndex(x => x.target === r.target);
      if (i >= 0) m.results[i] = r; else m.results.push(r);
    }
  }
  return [...map.values()];
}

// 探偵の指名
export function nominate(s, target) {
  const day = Math.max(1, s.day);
  if (s.nominations.length >= 2) return null;
  if (s.nominations.some(n => n.target === target)) return null;
  if (!idsOf(s).includes(target)) return null;
  const n = { day, target, points: pointsFor(day) };
  s.nominations.push(n);
  return n;
}

export function detectiveResult(s) {
  const list = s.nominations.map(n => {
    const ok = isWolf(s, n.target);
    return { ...n, correct: ok, score: ok ? n.points : -n.points };
  });
  const c = list.filter(x => x.correct).length;
  const w = list.length - c;
  const total = list.reduce((a, x) => a + x.score, 0);
  const result = c === 2 ? '完全解決' : c === 1 && w === 0 ? '部分解決' : c === 1 && w === 1 ? '一部誤認'
    : c === 0 && w === 0 ? '未解決' : w === 1 ? '誤認' : '完全誤認';
  return { list, total, result };
}

// ---------- 公開情報から論理的に言えること ----------
// ありうる配役を全部並べ、公開の事実と矛盾しないものだけを残す。残った全部で同じになることが「確定」。
// 前提：人間側（村人・占い師・霊媒師・狩人）は役職を偽らない。偽って名乗るのは人狼と狂人だけ。
// 本物の占い師・霊媒師の結果は正しい（占いも霊媒も、狂人は「人狼ではない」と出る）。夜に襲われた人は人狼ではない。
// ゲームが続いている＝人狼はまだ生きていて、生きている人狼は残りの人数より少ない。
const solveMemo = new Map();
export function solveRoles(s) {
  // 同じ状態なら計算し直さない（発言のたびに公開情報を作るので）
  const key = JSON.stringify([idsOf(s), s.phase, s.winner || '', s.claims.map(c => [c.who, c.role, c.results, c.checked, c.round, c.day]), idsOf(s).map(x => [s.status[x].state, s.status[x].day])]);
  if (solveMemo.has(key)) return solveMemo.get(key);
  const res = solveRolesRaw(s);
  if (solveMemo.size > 50) solveMemo.clear();
  solveMemo.set(key, res);
  return res;
}
function solveRolesRaw(s) {
  const ids = idsOf(s);
  const n = ids.length;
  const ix = Object.fromEntries(ids.map((x, i) => [x, i]));
  const R = { villager: 0, wolf: 1, madman: 2, seer: 3, medium: 4, guard: 5 };
  const NAMES = ['villager', 'wolf', 'madman', 'seer', 'medium', 'guard'];
  const claimed = {};
  for (const c of s.claims) {
    if (!['seer', 'medium', 'guard'].includes(c.role) || !(c.who in ix)) continue;
    const k = c.who + ':' + c.role;
    const e = claimed[k] || (claimed[k] = { who: c.who, role: c.role, results: new Map() });
    for (const r of (c.results || [])) if (r && (r.target in ix) && typeof r.wolf === 'boolean') e.results.set(r.target, r.wolf);
  }
  const claims = Object.values(claimed);
  const cl = claims.map(c => ({ w: ix[c.who], r: R[c.role], res: c.role === 'guard' ? [] : [...c.results].map(([t, w]) => [ix[t], w]) }));
  const killed = ids.filter(x => s.status[x].state === 'killed').map(x => ix[x]);
  const alive = ids.filter(x => s.status[x].state === 'alive').map(x => ix[x]);
  const ended = s.phase === 'ended' || !!s.winner;
  // GMが確定の印を付けた名乗りは本物とみなす（このゲームの約束。対抗確認を経て、ほかに名乗る人が出なかった）
  const conf = Object.entries(confirmedClaims(s)).filter(([, id]) => id in ix).map(([r, id]) => [R[r], ix[id]]);
  const poss = Array.from({ length: n }, () => new Uint8Array(6));
  const role = new Uint8Array(n);
  let count = 0;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    if (killed.includes(a) || killed.includes(b)) continue;
    if (!ended) {
      const aw = (alive.includes(a) ? 1 : 0) + (alive.includes(b) ? 1 : 0);
      if (aw === 0 || aw >= alive.length - aw) continue;
    }
    for (let m = 0; m < n; m++) {
      if (m === a || m === b) continue;
      role.fill(0); role[a] = 1; role[b] = 1; role[m] = 2;
      // 人狼・狂人でない名乗り手は本物：その役職に固定される
      let bad = false;
      const fixed = [-1, -1, -1, -1, -1, -1];
      for (const c of cl) {
        if (role[c.w] === 1 || role[c.w] === 2) continue;
        if (fixed[c.r] !== -1 && fixed[c.r] !== c.w) { bad = true; break; }
        fixed[c.r] = c.w;
      }
      if (bad) continue;
      // 同じ人が別々の役職の本物に固定されていないか
      if (fixed[3] !== -1 && (fixed[3] === fixed[4] || fixed[3] === fixed[5])) continue;
      if (fixed[4] !== -1 && fixed[4] === fixed[5]) continue;
      for (let se = 0; se < n; se++) {
        if (role[se] !== 0 || (fixed[3] !== -1 && fixed[3] !== se)) continue;
        for (let me = 0; me < n; me++) {
          if (role[me] !== 0 || me === se || (fixed[4] !== -1 && fixed[4] !== me)) continue;
          for (let g = 0; g < n; g++) {
            if (role[g] !== 0 || g === se || g === me || (fixed[5] !== -1 && fixed[5] !== g)) continue;
            role[se] = 3; role[me] = 4; role[g] = 5;
            let ok = true;
            for (const [r, id] of conf) if (role[id] !== r) { ok = false; break; }
            if (ok) for (const c of cl) {
              const r = role[c.w];
              if (r !== c.r && r !== 1 && r !== 2) { ok = false; break; }
              if (r === c.r) for (const [t, w] of c.res) if ((role[t] === 1) !== w) { ok = false; break; }
              if (!ok) break;
            }
            if (ok) { count++; for (let i = 0; i < n; i++) poss[i][role[i]] = 1; }
            role[se] = 0; role[me] = 0; role[g] = 0;
          }
        }
      }
    }
  }
  const possible = Object.fromEntries(ids.map((x, i) => [x, new Set(NAMES.filter((_, k) => poss[i][k]))]));
  return { count, possible, claims: claims.map(c => ({ who: c.who, role: c.role })) };
}
