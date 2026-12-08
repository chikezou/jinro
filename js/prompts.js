// 呼び出しごとのプロンプト組み立て。
// 原則：その呼び出しの「本人」が知ってよい情報だけを入れる。
//  - 進行役・GM：公開情報だけ
//  - 人物：本人の設定・役職・知識・メモ ＋ 公開情報
//  - 人狼の相談：人狼2人の知識・メモ ＋ 公開情報
//  - 舞台裏（事件後）：すべて。舞台裏（プレイヤー退場後）：配役と済んだ夜だけ

import { PLAYERS, EXTRAS, NAME, ROLES, RULES, RULE_POINTS, TERMS, THEORY, WOLF_THEORY, byId, publicProfile, addressOf } from './data.js';
import { idsOf, alive, mergedClaims, diceDay, grayOf, marginCases, confirmedClaims, solveRoles } from './engine.js';
import { marginText } from './script.js';
import { HUMAN } from './data.js';

const roleName = r => ROLES[r] || r;
const yesno = w => (w ? '人狼だった' : '人狼ではなかった');
// ここより前は全員・全ゲーム中で同じ文章。Claude ではこの位置でプロンプトキャッシュを使う（ai.js が処理する）
export const CACHE_MARK = '<<<CACHE>>>';
// 名乗り出の結果1件を文にする（狩人は「守って襲撃を防いだ」）
export const claimResult = (role, r) => (role === 'guard' ? `${NAME[r.target]}を守って襲撃を防いだ` : `${NAME[r.target]}は${yesno(r.wolf)}`);

// ---------- 公開情報 ----------

// 人狼だけが分かること：名乗った人のうち人狼でない人と、その結果を、人狼の知っている事実と照らし合わせる
// 人狼から見て狂人と分かる人（名乗った結果が、人狼だけが知る事実と食い違う人）
export function madmenKnown(s) {
  const wolf = id => s.roles[id] === 'wolf';
  return [...new Set(s.claims.filter(c => ['seer', 'medium'].includes(c.role) && !wolf(c.who)).map(c => c.who))]
    .filter(id => s.claims.filter(c => c.who === id && ['seer', 'medium'].includes(c.role)).flatMap(c => c.results || []).some(r => s.roles[r.target] && r.wolf !== wolf(r.target)));
}

export function wolfReadout(s) {
  const out = [];
  const wolf = id => s.roles[id] === 'wolf';
  for (const role of ['seer', 'medium']) {
    const who = [...new Set(s.claims.filter(c => c.role === role).map(c => c.who))].filter(x => !wolf(x));
    if (who.length < 2) continue;
    const name = roleName(role);
    const verdict = {};
    who.forEach(id => {
      const res = s.claims.filter(c => c.who === id && c.role === role).flatMap(c => c.results || []);
      if (res.some(r => s.roles[r.target] && (r.wolf !== wolf(r.target)))) verdict[id] = 'fake';
      else if (res.some(r => r.wolf && wolf(r.target))) verdict[id] = 'real';
    });
    const fake = who.find(id => verdict[id] === 'fake');
    const real = who.find(id => verdict[id] === 'real');
    if (fake && who.length === 2) out.push(`人狼のあなたから見ると、${name}を名乗る${NAME[fake]}は結果が事実と食い違うので偽者、つまり狂人。もう一人の${NAME[who.find(x => x !== fake)]}が本物。`);
    else if (real && who.length === 2) out.push(`人狼のあなたから見ると、${name}を名乗る${NAME[real]}は人狼を正しく当てているので本物。もう一人の${NAME[who.find(x => x !== real)]}は狂人。`);
    else out.push(`人狼のあなたから見ると、${name}を名乗る${who.map(x => NAME[x]).join('と')}は人狼ではない。この中の一人が本物で、残りは狂人（どちらが狂人かは、結果が事実と食い違うまで分からない）。狂人は人狼の味方だが、あなたが誰かは知らない。`);
  }
  return out;
}

export function publicFacts(s) {
  const lines = [];
  lines.push(`現在：${s.day}日目（${phaseLabel(s)}）`);
  // 全員が知っている間柄（それ以外は全員初対面）
  const known = [['todo', 'yui', '親子'], ['aya', 'tachibana', '学生時代からの親友']].filter(([a, b]) => s.status[a] && s.status[b])
    .map(([a, b, r]) => `${NAME[a]}と${NAME[b]}は${r}`);
  if (known.length) lines.push(`全員が知っている間柄：${known.join('。')}（ほかは全員初対面）。親しい間柄は、かばい合っていないかを見られることもあるが、それだけでは手がかりにならない`);
  lines.push('参加者：' + idsOf(s).map(id => {
    const st = s.status[id];
    const tag = st.state === 'alive' ? '生存' : st.state === 'exiled' ? `${st.day}日目に追放` : `${st.day}日目の朝に死亡`;
    return `${NAME[id]}(${id})=${tag}`;
  }).join('、'));
  if (s.day >= 1 && s.winner === 'none') lines.push(`GMの今朝の数え（最悪の場合。狂人の票が本当に人狼に合うかは分からない）：${marginText(marginCases(s))}`);
  lines.push(`プロローグでGMの警告を振り切って館の外へ出た${NAME[s.leaver || 'hayakawa']}は、門の近くで死亡しているのが見つかった（配役の対象外）。`);
  if (s.claims.length) {
    lines.push('公開された名乗り出：');
    mergedClaims(s).forEach(c => {
      const res = c.results.map(r => claimResult(c.role, r)).join('、');
      lines.push(`- ${c.day}日目 ${NAME[c.who]}が「${roleName(c.role)}」だと名乗った${res ? `。これまでに公表した結果（${c.lastDay}日目まで）：` + res : ''}`);
      if (res && (c.role === 'seer' || c.role === 'medium'))
        lines.push(`  └ 結果の読み方：${NAME[c.who]}が本物なら、結果はすべて能力で知った事実（${NAME[c.who]}が誰を疑っていたか・誰に投票したかとは関係ない）。偽者なら、結果は${NAME[c.who]}が選んだ作り事（仲間をかばう、人間に濡れ衣を着せる、狂人が当てずっぽうで言う）。結果を${NAME[c.who]}の「意見」として読まない`);
    });
  }
  // 名乗り出の整理（誰が何を名乗っているか、同じ役職を名乗る人がいるか）
  const byRole = {};
  s.claims.forEach(c => { if (s.status[c.who]) (byRole[c.role] = byRole[c.role] || new Set()).add(c.who); });
  const sum = Object.entries(byRole).filter(([r]) => r !== 'villager').map(([r, set]) => {
    const who = [...set];
    const al = who.filter(x => s.status[x].state === 'alive');
    const tag = x => NAME[x] + (s.status[x].state === 'alive' ? '' : '（もういない）');
    // 名乗りより前にいなくなった人だけが「本物が名乗れなかった」候補。名乗りの後も広間にいて黙っていた人は、本物なら黙っていないので数えない
    const claimDay = Math.min(...s.claims.filter(c => c.role === r && set.has(c.who)).map(c => c.day));
    const goneBefore = x => { const st = s.status[x]; return st.state === 'killed' ? st.day <= claimDay : st.state === 'exiled' ? st.day < claimDay : false; };
    const gone = idsOf(s).filter(x => s.status[x].state !== 'alive' && goneBefore(x) && !s.claims.some(c => c.who === x && c.role !== 'villager'));
    if (who.length === 1 && confirmedClaims(s)[r] === who[0]) return `- ${roleName(r)}を名乗っているのは${tag(who[0])}だけ【確定】。同じ役職を名乗る人が出ないまま次の巡が過ぎ、名乗りより前にいなくなった人もいないので、公開された情報から本物とみなしてよい（GMも確定の印を付けた）。人間側は「確定と言えるか」の議論はせず、その結果を推理の土台にする。`;
    return who.length === 1
      ? `- ${roleName(r)}を名乗っているのは${tag(who[0])}だけ（同じ役職を名乗った人はいない）${gone.length ? `。ただし、本物がすでに追放されたり襲われたりして名乗れないだけ、という可能性は残る（${gone.map(x => NAME[x]).join('・')}は何も名乗らずにいなくなった。いなくなった人の役職は明かされない）。本物の可能性は高めだが、確定ではない` : ''}`
      : `- ${roleName(r)}を名乗ったのは${who.map(tag).join('と')}の${who.length}人（本物は1人だけ。${al.length < who.length ? '一部はもういない' : 'どちらかは偽者'}）`;
  });
  if (sum.length) lines.push('名乗り出の整理：\n' + sum.join('\n'));
  const derived = derivedFacts(s);
  if (derived.length) lines.push('ルールから言えること（推理の材料。名乗り出が本当かどうかは別に考える）：\n' + derived.join('\n'));
  const logic = logicFacts(s);
  if (logic.length) lines.push('公開の事実から論理的に確定していること（ありうる配役を全部調べて、どの組み合わせでも同じになること。GMが確定の印を付けた名乗りは本物とみなしたうえでの結論。推測ではなく事実として推理の土台にする。人間側は「本当に確定か」を議論しない）：\n' + logic.join('\n'));
  const rules = (s.rules || []);
  if (rules.length) lines.push('皆で決めたこと（その日の決まり）：\n' + rules.map(r => `- ${r.day}日目：「${r.text}」${r.lead ? `（まとめ役：${NAME[r.lead]}）` : ''}（${NAME[r.by]}の提案。賛成：${r.yes.map(x => NAME[x]).join('・')}${r.no.length ? '／反対：' + r.no.map(x => NAME[x]).join('・') : ''}）`).join('\n'));
  if (s.lead && s.status[s.lead.id] && s.status[s.lead.id].state === 'alive') lines.push(`まとめ役：${NAME[s.lead.id]}（${s.lead.day}日目に皆で決めた。議論を整理し、投票先の候補を示す役。まとめ役も人狼かもしれないので、言うことをうのみにはしない）`);
  if (s.pending && s.pending.day === s.day) lines.push(`【まだ決まっていない提案】${NAME[s.pending.who]}「${s.pending.text}」（賛成：${s.pending.yes.map(x => NAME[x]).join('・')}${s.pending.no.length ? '／反対：' + s.pending.no.map(x => NAME[x]).join('・') : ''}）。賛成が3人以上で反対より多ければ、今日の決まりになる。この提案に決着がつくまで、新しい提案は受け付けられない。`);
  const days = [...new Set(s.votes.map(v => v.day))];
  days.forEach(d => {
    [1, 2].forEach(round => {
      const vs = s.votes.filter(v => v.day === d && v.round === round);
      if (!vs.length) return;
      lines.push(`${d}日目の${round === 2 ? '決選投票' : '投票'}：` + vs.map(v => `${NAME[v.voter]}→${v.target ? NAME[v.target] + (v.dice ? `（サイコロ・${v.dice}人から。当たった先は運）` : '') : '棄権'}`).join('、'));
    });
  });
  return lines.join('\n');
}

// 内訳の数え方：同じ役職を名乗った人のうち、本物は1人。偽者は人狼か狂人で、狂人は1人だけ。
// 人狼ではないと分かった名乗り手（霊媒で人狼ではない・夜に襲われた）が2人以上いれば、1人が本物、1人が狂人。
// 残りの名乗り手は偽者で、狂人はもう数に入っているので人狼。霊媒師が1人だけ（対抗なし）のときに限る
export function countDeduction(s) {
  const out = [];
  const meds = [...new Set(s.claims.filter(c => c.role === 'medium').map(c => c.who))];
  const medOk = meds.length === 1;
  const notWolf = x => (s.status[x] && s.status[x].state === 'killed') || (medOk && s.claims.some(c => c.who === meds[0] && c.role === 'medium' && (c.results || []).some(r => r.target === x && !r.wolf)));
  const isWolfKnown = x => medOk && s.claims.some(c => c.who === meds[0] && c.role === 'medium' && (c.results || []).some(r => r.target === x && r.wolf));
  for (const role of ['seer', 'medium']) {
    const cl = [...new Set(s.claims.filter(c => c.role === role).map(c => c.who))];
    if (cl.length < 2) continue;
    const H = cl.filter(notWolf);
    if (H.length < 2) continue;
    const rest = cl.filter(x => !H.includes(x) && !isWolfKnown(x));
    const why = H.map(x => NAME[x] + (s.status[x].state === 'killed' ? '（襲われた）' : '（霊媒で人狼ではない）')).join('・');
    if (rest.length) out.push(`- 内訳の数え方：${roleName(role)}を名乗ったのは${cl.map(x => NAME[x]).join('・')}の${cl.length}人。本物は1人だけで、残りは人狼か狂人の偽者。人狼ではないと分かっている${why}の${H.length}人のうち、本物は多くても1人なので、少なくとも1人は狂人（人間側は役職を偽らない）。狂人は1人しかいないので、まだ分かっていない${rest.map(x => NAME[x]).join('・')}は偽者でしかも狂人ではありえない＝人狼で確定（村人が偽って名乗った、という筋はこのゲームでは成り立たない）`);
    else out.push(`- 内訳の数え方：${roleName(role)}を名乗った${why}のうち、本物は1人、狂人が1人。狂人はもう数に入っているので、ほかの役職を偽って名乗る人がいれば、それは人狼`);
  }
  return out;
}

// ありうる配役を全部調べて、どの組み合わせでも同じになること（solveRoles）を、生きている人と名乗りについて言葉にする
export function logicFacts(s) {
  const { count, possible, claims } = solveRoles(s);
  if (!count) return [];
  const out = [];
  const al = alive(s);
  const has = (x, r) => possible[x].has(r);
  const wolves = al.filter(x => [...possible[x]].every(r => r === 'wolf'));
  if (wolves.length) out.push(`- ${wolves.map(x => NAME[x]).join('・')}は人狼で確定`);
  const confIds = Object.values(confirmedClaims(s));
  const human = al.filter(x => !has(x, 'wolf') && !has(x, 'madman') && !confIds.includes(x));
  const notWolf = al.filter(x => !has(x, 'wolf') && has(x, 'madman'));
  if (human.length) out.push(`- ${human.map(x => NAME[x]).join('・')}は人間側で確定（人狼でも狂人でもない）`);
  if (notWolf.length) out.push(`- ${notWolf.map(x => NAME[x]).join('・')}は人狼ではないと確定（狂人の可能性は残る）`);
  const wolfCands = al.filter(x => has(x, 'wolf'));
  if (!wolves.length && wolfCands.length && wolfCands.length < al.length && wolfCands.length <= 4) out.push(`- 生きている人狼は、${wolfCands.map(x => NAME[x]).join('・')}の中にいる`);
  const seen = new Set();
  for (const c of claims) {
    const k = c.who + c.role;
    if (seen.has(k)) continue; seen.add(k);
    const gone = s.status[c.who].state !== 'alive' ? '（もういない）' : '';
    if (confirmedClaims(s)[c.role] === c.who || wolves.includes(c.who)) continue; // 確定の印・人狼で確定はすでに伝えてある
    if ([...possible[c.who]].every(r => r === c.role)) out.push(`- ${roleName(c.role)}を名乗った${NAME[c.who]}${gone}は本物で確定`);
    else if (!has(c.who, c.role)) out.push(`- ${roleName(c.role)}を名乗った${NAME[c.who]}${gone}は偽者で確定（人狼か狂人）`);
  }
  return out;
}

// 公開情報とルールから、コードが計算して言える結論（AI の推理力に頼らない）
export function derivedFacts(s) {
  const out = [];
  idsOf(s).filter(id => s.status[id].state === 'killed').forEach(id => out.push(`- ${s.status[id].day}日目の朝に襲われた${NAME[id]}は、人狼ではない（人狼は人狼を襲えない）`));
  // 2日目以降で誰も死ななかった朝（人狼は毎夜必ず襲うので、狩人が守り切った）
  const quiet = [];
  for (let d = 2; d <= s.day; d++) if (!idsOf(s).some(id => s.status[id].state === 'killed' && s.status[id].day === d)) quiet.push(d);
  quiet.forEach(d => out.push(`- ${d}日目の朝は誰も死ななかった。人狼は毎夜必ず誰かを襲うので、狩人がその相手を守り切ったということ。狩人が守っていた相手は、人狼に狙われた人＝人狼ではない`));
  out.push(...countDeduction(s));
  for (const role of ['seer', 'medium']) {
    const claimers = [...new Set(s.claims.filter(c => c.role === role).map(c => c.who))];
    if (claimers.length < 2) continue;
    const by = {};
    s.claims.filter(c => c.role === role).forEach(c => (c.results || []).forEach(r => { (by[r.target] = by[r.target] || {})[c.who] = !!r.wolf; }));
    Object.entries(by).forEach(([t, m]) => {
      const ws = Object.entries(m);
      if (ws.length < 2) return;
      const names = ws.map(([x]) => NAME[x]).join('と');
      const vals = new Set(ws.map(([, w]) => w));
      if (vals.size === 1) {
        const w = [...vals][0];
        out.push(`- ${NAME[t]}：${roleName(role)}を名乗る${names}が、どちらも「${yesno(w)}」と言っている。どちらが本物でも${NAME[t]}は${w ? '人狼' : '人狼ではない（狂人の可能性だけ残る）'}。名乗った全員が偽者という例外を除く`);
      } else {
        // 名乗った人が追放され、霊媒で「人狼ではない」と出ても、本物か狂人かは決まらない
        const gone = ws.filter(([x]) => s.status[x].state === 'exiled' && s.claims.some(c => c.role === 'medium' && (c.results || []).some(r => r.target === x && !r.wolf))).map(([x]) => NAME[x]);
        out.push(`- ${NAME[t]}：${roleName(role)}を名乗る人の結果が割れている（${ws.map(([x, w]) => `${NAME[x]}は「${w ? '人狼' : '人狼ではない'}」`).join('、')}）。どちらかが嘘をついている。${s.status[t] && s.status[t].state === 'alive' ? `${NAME[t]}を追放して霊媒で確かめれば、どちらが嘘かがはっきりする。` : ''}${gone.length ? `${gone.join('・')}は追放されて霊媒で「人狼ではない」と出たが、本物の占い師でも狂人でも同じ結果になるので、これだけでは${gone.join('・')}が偽者（狂人）だったとは言えない。` : ''}`);
      }
    });
  }
  // 投票した相手を占った：疑った人を確かめるのは自然な流れ（矛盾ではない）
  const seen = new Set();
  s.claims.filter(c => c.role === 'seer').forEach(c => (c.results || []).forEach(r => {
    const k = c.who + r.target;
    if (seen.has(k)) return;
    const v = s.votes.find(v => v.voter === c.who && v.target === r.target && v.day <= c.day);
    if (!v) return;
    seen.add(k);
    out.push(`- 占い師を名乗る${NAME[c.who]}は、${v.day}日目に${NAME[r.target]}へ投票し、その後${NAME[r.target]}を占って「${r.wolf ? '人狼' : '人狼ではない'}」と報告した。疑った人を占って確かめるのは占い師の定番で、${r.wolf ? '疑いが当たっただけ' : '結果が「人狼ではない」でも矛盾ではない（本物なら疑いが晴れただけ）'}。この組み合わせを${NAME[c.who]}を疑う理由にしない`);
  }));
  // 最新の投票で1人だけ別の人に入れた人：投票は同時なので弱い手がかり
  const lastD = Math.max(0, ...s.votes.filter(v => v.round === 1).map(v => v.day));
  if (lastD) {
    const vs = s.votes.filter(v => v.day === lastD && v.round === 1 && v.target);
    const cnt = {};
    vs.forEach(v => { cnt[v.target] = (cnt[v.target] || 0) + 1; });
    const top = Math.max(0, ...Object.values(cnt));
    if (top >= 3) vs.filter(v => cnt[v.target] === 1 && !v.dice).forEach(v => {
      const claimed = s.claims.filter(c => c.who === v.voter && c.role !== 'villager').map(c => roleName(c.role));
      out.push(`- ${lastD}日目、${NAME[v.voter]}は1人だけ${NAME[v.target]}に入れた。投票は同時で、他の人の票は見えないまま書くので、票が1人だけ違うのは弱い手がかりにすぎない${claimed.length ? `。${NAME[v.voter]}は${[...new Set(claimed)].join('・')}を名乗っているので、その目線（自分の結果、同じ役職を名乗る相手、誰を確かめたいか）で筋が通る票かを先に考える` : ''}`);
    });
  }
  s.claims.filter(c => c.role === 'guard').forEach(c => (c.results || []).filter(r => r.guarded).forEach(r => {
    out.push(`- 狩人を名乗る${NAME[c.who]}は、${NAME[r.target]}を守って襲撃を防いだと言っている${quiet.length ? `（実際に${quiet.join('・')}日目の朝は誰も死んでいない）` : '（ただし、2日目以降に誰も死ななかった朝はまだない。言っていることと事実が合わない）'}。${quiet.length ? `その狩人が本物なら、${NAME[r.target]}は人狼に狙われた人なので人狼ではない。疑うなら${NAME[r.target]}ではなく、${NAME[c.who]}が本物の狩人かどうか` : `${NAME[c.who]}の話には矛盾がある`}`);
  }));
  return [...new Set(out)];
}

export function phaseLabel(s) {
  return { prologue: 'プロローグ', night0: '初夜', day: '議論', vote: '投票', revote: '決選投票', night: '夜', ended: '終了' }[s.phase] || s.phase;
}

// 公開ログを文章にする。今日の分は全部、前日分は直近の発言だけ（トークン節約）。
export function publicLog(s, { prevLines = 24, todayLines = 80 } = {}) {
  const fmt = e => {
    if (e.type === 'speech') return (e.gesture ? `（${NAME[e.who]}は${e.gesture}）\n` : '') + `${NAME[e.who]}「${e.text}」`;
    if (e.type === 'gm') return `GM「${e.text}」`;
    if (e.type === 'narration') return `（${e.text}）`;
    return '';
  };
  const today = s.log.filter(e => e.day === s.day && e.type !== 'system').map(fmt).filter(Boolean);
  const prev = s.log.filter(e => e.day === s.day - 1 && e.day > 0 && e.type !== 'system').map(fmt).filter(Boolean);
  const out = [];
  if (prev.length) {
    out.push(`--- ${s.day - 1}日目の会話（後半） ---`);
    out.push(...prev.slice(-prevLines));
  }
  out.push(`--- ${s.day}日目の会話 ---`);
  out.push(...(today.length ? today.slice(-todayLines) : ['（まだ誰も話していない）']));
  return out.join('\n');
}

// ---------- 人物 ----------

function addressBook(s, id) {
  return idsOf(s).filter(x => x !== id).map(x => `${NAME[x]}→「${addressOf(id, x)}」`).join('、') + '、GM→「GM」';
}

// このゲームだけの「今回のあなた」（気分・進め方のこだわり・最初に気になった人）
function flavorText(s, id) {
  const f = s.flavor && s.flavor[id];
  if (!f) return '';
  const sus = f.suspect && s.status[f.suspect] ? `\n- 最初に気になった人：${NAME[f.suspect]}（${f.hook}が引っかかった。役職が配られる前のことなので、話しかけるきっかけにはしても、人狼かどうかや投票の根拠にはしない）` : '';
  return `\n今回のあなた（このゲームだけの気分と考え。人柄と口調はそのまま。1日目はこれを自分の意見として話してよい。説得されたら変えてよい）：\n- 気分：${f.mood}\n- 進め方のこだわり：${f.idea}${sus}`;
}

// ---------- 見立て（一人ずつの印象を、根拠つきの仮説として持つ） ----------
export const LEVELS = ['強く疑う', '疑う', '分からない', '信用寄り', '信用']; // -2..2
export function levelOf(v) {
  if (typeof v === 'number' && isFinite(v)) return Math.max(-2, Math.min(2, Math.round(v)));
  const t = String(v || '');
  const i = LEVELS.findIndex(l => t === l);
  if (i >= 0) return i - 2;
  if (/強く疑|かなり疑|黒/.test(t)) return -2;
  if (/疑/.test(t)) return -1;
  if (/信用寄|やや信|少し信/.test(t)) return 1;
  if (/信用|信頼|白/.test(t)) return 2;
  return 0;
}
function impressionText(s, id) {
  const m = (s.impressions && s.impressions[id]) || {};
  const rows = Object.entries(m).filter(([t]) => s.status[t] && s.status[t].state === 'alive' && t !== id)
    .sort((a, b) => a[1].level - b[1].level)
    .map(([t, v]) => `- ${NAME[t]}：${LEVELS[v.level + 2]}（${v.why}${v.day ? `／${v.day}日目` : ''}）`);
  return `あなたの今の見立て（結論ではなく、根拠つきの仮説。新しい事実や反論で根拠が崩れたら見直し、impressions で更新する）：
${rows.length ? rows.join('\n') : '（まだない）'}`;
}

function selfSheet(s, id) {
  const p = byId(id);
  const lv = s.leaver && s.leaver !== 'hayakawa' ? s.leaver : '';
  const lost = lv && p.relations.includes(NAME[lv]) ? `\n（その${NAME[lv]}さんは、プロローグで館を出て死んでしまった。そのことはあなたの心に重くのしかかっている）` : '';
  const human = s.human ? `\n${NAME[HUMAN]}さんは今夜初めて会った人。あなたは何も知らない。` : '';
  return `あなたは${p.name}（${p.age}歳・${p.job}）。
人柄：${p.persona}
人間関係：${p.relations}${lost}${human}${flavorText(s, id)}
口調：${p.speech}
話す長さの癖：${p.talk || 'ふつう'}
考えの改め方：${p.flex || '根拠に納得すれば改める'}
呼び方（必ずこの形）：${addressBook(s, id)}
外見：${p.look}`;
}

// 本物の占い師・霊媒師に、偽者が同じ役職を名乗っていることを伝える
export function rivalsOf(s, id, role) {
  return [...new Set(s.claims.filter(c => c.who !== id && c.role === role).map(c => c.who))];
}
function rivalNote(s, id, role) {
  const rv = rivalsOf(s, id, role);
  if (!rv.length) return [];
  const me = s.claims.some(c => c.who === id && c.role === role);
  const names = rv.map(x => NAME[x]).join('と');
  const res = role === 'seer' ? '占い結果' : '霊媒結果';
  return [me
    ? `${names}も「${roleName(role)}」だと名乗っているが、本物はあなた。${names}は人狼か狂人が偽っている。自分の名乗りを引っ込めたり撤回したりせず、本物だと言い張り、${names}の言い分や結果のおかしな点を具体的に指摘する。`
    : `【重要】${names}が「${roleName(role)}」だと名乗った。本物はあなたなので、${names}は人狼か狂人が偽っている。黙っていると偽者の${res}が信じられ、人間側が負けに近づく。今すぐ自分も${roleName(role)}だと名乗り出て（claim を書く）、これまでの${res}をすべて伝え、${names}が偽者だと訴える。`];
}

// 人狼側の作戦で、偽って名乗る担当になっている人への指示
function fakeOrder(s, id) {
  const plan = s.secret && s.secret.plan;
  if (!plan) return [];
  const out = [];
  const mad = s.roles[id] === 'madman';
  for (const role of ['seer', 'medium']) {
    const done = s.claims.some(c => c.who === id && c.role === role);
    // 作戦の担当、対抗確認で偽って名乗った人、または今まさに対抗確認で名乗るよう指示された人
    const nowFake = !!(s.check && s.check.role === role && (s.check.fakers || []).includes(id));
    if (plan[role === 'seer' ? 'seerFaker' : 'mediumFaker'] !== id && !done && !nowFake) continue;
    const name = roleName(role);
    if (done) { out.push(`【あなたの作戦】あなたは${name}を偽って名乗っている。本物だと言い張り、毎朝、前と矛盾しない偽の結果を報告する。`); continue; }
    const first = plan[role === 'seer' ? 'seerTiming' : 'mediumTiming'] === 'first';
    if (nowFake) out.push(`【あなたの作戦】今、${name}を名乗った人がいて、GMがほかに名乗る人を確かめている。あなたも${name}だと偽って名乗り出る（claim を書く）。本物だと言い張る。${role === 'seer' ? '占い師は初夜から毎夜占っているので、これまでの夜の数だけ偽の結果を作って伝える（「まだ占っていない」はありえない）。' : '霊媒師は追放があった翌朝から結果が出る。'}`);
    else out.push(first
      ? `【あなたの作戦】本物より先に、自分から${name}だと名乗り出る（偽り。claim を書く）。${role === 'seer' ? '1日目の最初のうちに、初夜の偽の結果を添えて' : '最初の追放の翌朝に'}、堂々と名乗る。後から本物が名乗り出たら、そちらが偽者だと言い張る。`
      : `【あなたの作戦】本物の${name}が名乗り出たら、あなたも${name}だと名乗り出て対抗する（偽り。claim を書く）。誰かが名乗り出るまでは、${name}だとは言わない。`);
    if (role === 'seer') out.push(mad
      ? '偽の占い結果の出し方：あなたは人狼が誰か知らない。「人狼だった」と言った相手が本物の人狼だと、味方を追放させてしまうので慎重に。最初は「人狼ではなかった」を出すのが無難。本物の占い師が「人狼ではない」と言った人に「人狼だった」と言って食い違いを作るのも手。'
      : '偽の占い結果の出し方：仲間の人狼に「人狼ではなかった」と出してかばう手と、人間に「人狼だった」と言って追放させる手がある。かばいすぎると仲間ごと疑われるので、状況で選ぶ。');
    else out.push('偽の霊媒結果の出し方：追放された人について、本物と違う結果を言うと、どちらが本物かで人間側が迷う。');
  }
  if (!out.length && !s.claims.some(c => c.who === id && ['seer', 'medium'].includes(c.role)))
    out.push('【あなたの作戦】今は占い師も霊媒師も偽らない。誰かが名乗るとGMがほかに名乗る人を確かめるので、偽って名乗るかはそのときに決まる（指示があれば名乗る）。それ以外のときに、自分から役職を名乗らない。');
  return out;
}

export function roleSheet(s, id) {
  const r = s.roles[id];
  const k = s.knowledge[id];
  const myClaims = s.claims.filter(c => c.who === id);
  const claimed = myClaims.length ? myClaims[myClaims.length - 1].role : null;
  const L = [];
  L.push(`あなたの役職：${roleName(r)}（これはあなただけが知っている）`);
  if (r === 'villager') {
    L.push('村人は役職を偽らない。占い師・霊媒師・狩人・人狼・狂人のどれも名乗らない（「私は村人です」と言うのはよい）。疑いや投票理由について迷うのは自由。');
  }
  if (r === 'seer') {
    const res = k.seer.map(x => `${x.day === 0 ? '初夜' : x.day + '日目の夜'}に${NAME[x.target]}を占った→${yesno(x.wolf)}`);
    L.push('あなたの占い結果（本物）：' + (res.length ? res.join('、') : 'まだない'));
    if (!s.claims.some(c => c.who === id && c.role === 'seer')) {
      const co = (s.secret && s.secret.plan && s.secret.plan.seerCO) || 'asked';
      L.push(k.seer.some(x => x.wolf)
        ? '【大事】あなたは人狼を見つけている。人狼を見つけたなら、早く名乗り出て伝える。'
        : co === 'first' ? 'あなたは、1日目のはじめのうちに自分から名乗り出るつもりでいる（結果が生かされ、偽者も出にくくなる）。'
        : co === 'asked' ? 'あなたは、誰かが「占い師は名乗り出て」と求めたら名乗り出るつもりでいる。それまでは様子を見て、普通に議論に加わる。'
        : 'あなたは、今回は少し様子を見て、2日目の朝に名乗り出るつもりでいる（すぐ名乗ると狙われるから）。ただし人狼を見つけたり、誰かが占い師を名乗ったりしたら、すぐ名乗り出る。');
    }
    L.push('名乗り出る前は結果を口にしない。名乗り出たら、それまでの結果をすべて正直に言う。名乗り出た後は、毎朝新しい結果を必ず報告する（言いそびれない）。人狼だった結果は特に重要なので必ず伝える。');
    L.push(...rivalNote(s, id, 'seer'));
  }
  if (r === 'medium') {
    const res = k.medium.map(x => `${x.day}日目に追放された${NAME[x.target]}→${yesno(x.wolf)}`);
    L.push('あなたの霊媒結果（本物）：' + (res.length ? res.join('、') : 'まだない'));
    if (!s.claims.some(c => c.who === id && c.role === 'medium')) {
      const mco = (s.secret && s.secret.plan && s.secret.plan.mediumCO) || 'result';
      if (k.medium.length) L.push('霊媒師は、遅くとも最初の結果が出た朝（追放があった翌朝）には名乗り出る。今日のうちに名乗り出て結果を伝える。');
      else L.push(mco === 'early'
        ? 'あなたは、今回は1日目のうちに名乗り出るつもりでいる（名乗る前に追放されてしまう事故を防ぎ、偽者も早く見つけられるから）。占い師が名乗り出たあとや、誰かが役職の人に名乗りを求めたら、名乗り出る。結果はまだないので、名乗るだけでよい。'
        : 'あなたは、最初の結果が出る朝（追放があった翌朝）まで名乗らないつもりでいる（結果のないうちに名乗ると狙われるだけだから）。ただし、自分が追放されそうになったら名乗り出て止める。');
    }
    L.push('名乗り出る前は結果を口にしない。名乗り出たら結果をすべて正直に言い、その後も毎朝必ず報告する。');
    k.medium.filter(x => !x.wolf && s.claims.some(c => c.who === x.target && c.role === 'seer')).forEach(x => L.push(`${NAME[x.target]}は占い師を名乗っていたが、あなたの結果は「人狼ではない」。これは本物の占い師でも狂人でも同じ結果なので、${NAME[x.target]}が本物だったか狂人だったかは、あなたにも分からない。結果を伝えるときに「狂人だった」「偽者だった」と言い切らない。${NAME[x.target]}が「人狼だった」と言った相手がいれば、その人を追放すれば真偽が分かる。`));
    L.push(...rivalNote(s, id, 'medium'));
  }
  if (r === 'guard') {
    const res = k.guard.map(x => `${x.day === 0 ? '初夜' : x.day + '日目の夜'}に${NAME[x.target]}を守った${x.success ? '（襲撃を防いだ）' : ''}`);
    L.push('あなたの護衛の記録：' + (res.length ? res.join('、') : 'まだない'));
    L.push('狩人だと知られると狙われやすい。名乗るのは必要なときだけ。名乗り出る前は護衛のことを口にしない。名乗るときは、守って襲撃を防いだ相手がいればそれも伝える（その人は人狼ではない証拠になる）。');
  }
  if (r === 'wolf') {
    L.push(`あなたは人狼。仲間の人狼は${(k.partners || []).map(x => NAME[x] + (s.status[x].state === 'alive' ? '' : '（もういない）')).join('、')}。狂人が誰かは知らない。`);
    L.push('人間のふりをして生き残り、人間側を減らすのが目的。嘘をついてよい。占い師や霊媒師を偽って名乗るかは、下の【あなたの作戦】に従う（偽るなら結果も作り、前に言ったことと矛盾させない）。仲間をかばいすぎて怪しまれないように。自分が人狼だとは絶対に言わない。');
    const rd = wolfReadout(s);
    rd.forEach(x => L.push(x));
    madmenKnown(s).filter(x => !rd.some(l => l.includes(NAME[x]) && l.includes('狂人'))).forEach(x => L.push(`人狼のあなたから見ると、${NAME[x]}の名乗りの結果は事実と食い違うので偽者、つまり狂人（人狼の味方。ただし向こうはあなたが誰かを知らない）。`));
    const n = s.secret.nights.filter(x => x.attack).map(x => `${x.day}日目の夜に${NAME[x.attack]}を襲った`);
    if (n.length) L.push('これまでの襲撃：' + n.join('、'));
    L.push(WOLF_THEORY);
    L.push(...fakeOrder(s, id));
    const chat = (s.secret && s.secret.wolfChat || []).slice(-12);
    if (chat.length) L.push('仲間との夜の相談（ほかの人は知らない。決めた作戦は昼もそれに沿って動く）：\n' + chat.map(c => `${c.day === 0 ? '初夜' : c.day + '日目の夜'} ${NAME[c.who]}「${c.text}」`).join('\n'));
  }
  if (r === 'madman') {
    L.push('あなたは狂人。占われても人間と出る人間だが、人狼側の勝利を望んでいる。人狼が誰かは知らない。夜の能力はない。');
    L.push('人間側を混乱させるのが目的。占い師や霊媒師を偽って名乗るかは、下の【あなたの作戦】に従う（偽るなら結果も作り、矛盾させない）。自分が狂人だとは絶対に言わない。');
    L.push(WOLF_THEORY.replace('人狼側の作戦の手がかり', '人狼側（あなた）の作戦の手がかり。あなたは人狼が誰か知らないので、仲間・襲撃の項は当てはまらない'));
    L.push(...fakeOrder(s, id));
  }
  if (claimed) {
    const mine = myClaims.flatMap(c => c.results || []).map(x => `${NAME[x.target]}→${yesno(x.wolf)}`);
    L.push(`あなたは皆の前で「${roleName(claimed)}」だと名乗っている${mine.length ? '。公表した結果：' + mine.join('、') : ''}。言ったことと矛盾させない。`);
    if (['seer', 'medium'].includes(claimed)) L.push(`もう名乗っているので、結果を報告するときに「私は${roleName(claimed)}です」と名乗り直さない（新しく誰かが名乗り出たように聞こえてしまう）。「${claimed === 'seer' ? '昨夜の占いの結果ですが' : '昨日の霊媒の結果ですが'}、〇〇さんは…」のように結果から話す。claim には名乗っている役職と結果を書く。`);
  } else {
    L.push('あなたはまだ役職を名乗っていない。');
  }
  // 人間側は、人の言葉を好意的に読む（言葉尻をとらえるのは人狼側の手）
  if (!['wolf', 'madman'].includes(r)) L.push('【人の話の読み方】あなたは人間側。人間同士なら言葉が足りなくても意図を汲み合う。相手の言い回しに小さな食い違いがあっても、まず一番自然な意図に読む（例：「やや本物寄り」と言いつつその占い師が人間と出した人を候補に残すのは、「決め手がないので外しきれない」という意味で、筋は通っている）。言葉尻や言い方の細かいずれを、人狼の手がかりとして責めない。気になるなら一度だけ軽く確かめ、説明を受けたら受け入れる。ほかの人が言葉尻を責めていても、すぐには乗らない（言葉尻を突いて流れを作るのは、人狼がよく使う手）。');
  else L.push('【人の話の読み方】言葉の小さな食い違い（「本物寄りと言いながら、その占い師が人間と出した人を疑う」など）を突いて疑いの流れを作るのは、人狼側の有効な手。使える場面では使ってよい。ただし、やりすぎると「言葉尻ばかり責める人」として目立つ。');
  const view = viewpoint(s, id);
  if (view.length) {
    // 本人がもう皆の前で言った結論には印を付け、繰り返させない
    const mine = s.log.filter(e => e.type === 'speech' && e.who === id).map(e => e.text).join('\n');
    const said = line => (line.match(/[^\s、。（）「」：＝]{1,6}?(?=は|が|を|も)/g) || []).filter(n => idsOf(s).some(x => NAME[x] === n)).some(n => mine.includes(n) && /(偽|嘘|人狼ではない|人狼じゃない|人間)/.test(mine));
    L.push('あなた視点で確実に言えること（あなたしか知らない事実から導いた結論。推理の土台にする。ただし投票先はその日の状況で選ぶ：偽者と分かっている相手でも、すぐ追放するのが最善とは限らない。皆の前で言うのは1回で十分）：\n' + view.map(x => '- ' + x + (said(x) ? '（皆にはもう伝えてある。繰り返さず、その先を話す）' : '')).join('\n'));
  }
  return L.join('\n');
}

// その人の立場（自分の役職・自分の結果・自分の名乗り）から確実に言えることを、コードが導く
export function viewpoint(s, id) {
  const out = [];
  const r = s.roles[id];
  const k = s.knowledge[id] || {};
  const al = alive(s);
  const claimersOf = role => [...new Set(s.claims.filter(c => c.role === role && c.who !== id).map(c => c.who))];
  const myRoleClaims = [...new Set(s.claims.filter(c => c.who === id).map(c => c.role))];
  // 1) 同じ役職を名乗った人
  for (const role of ['seer', 'medium', 'guard']) {
    const others = claimersOf(role);
    if (!others.length) continue;
    const names = others.map(x => NAME[x]).join('と');
    if (r === role) out.push(`${names}は${roleName(role)}を名乗っているが、本物はあなたなので、あなた視点で${names}は偽者＝人狼か狂人。`);
    else if (myRoleClaims.includes(role)) out.push(`あなたは${roleName(role)}を偽っている。本物として振る舞うなら、${names}を「偽者＝人狼か狂人」だと言い張るのが筋。${r === 'wolf' ? `（本当は、${names}は本物か、狂人か、仲間の人狼）` : ''}`);
  }
  // 2) 自分についての結果
  s.claims.filter(c => c.who !== id && (c.role === 'seer' || c.role === 'medium')).forEach(c => (c.results || []).filter(x => x.target === id).forEach(x => {
    if (x.wolf && r !== 'wolf') out.push(`${NAME[c.who]}はあなたを「人狼だった」と言ったが、あなたは人狼ではないので、あなた視点で${NAME[c.who]}は確実に偽者（人狼か狂人）。`);
    if (!x.wolf && r === 'wolf') out.push(`${NAME[c.who]}はあなたを「人狼ではない」と言った。あなたは人狼なので、${NAME[c.who]}は偽者（狂人か仲間）。ただしそれを口にしてはいけない。`);
  }));
  // 3) 自分の能力の結果から
  if (r === 'seer' && k.seer && k.seer.length) {
    const human = k.seer.filter(x => !x.wolf).map(x => x.target), wolf = k.seer.filter(x => x.wolf).map(x => x.target);
    if (wolf.length) out.push(`あなたの占いで人狼だと分かったのは${wolf.map(x => NAME[x]).join('、')}。あなた視点では確実に人狼。`);
    // 同じ役職を名乗る偽者の結果があなたの結果と食い違っていれば、それも嘘
    s.claims.filter(c => c.role === 'seer' && c.who !== id).forEach(c => (c.results || []).forEach(x => {
      const mine = k.seer.find(y => y.target === x.target);
      if (mine && mine.wolf !== x.wolf) out.push(`${NAME[c.who]}は${NAME[x.target]}を「${yesno(x.wolf)}」と言ったが、あなたの占いでは逆なので、その結果は嘘。`);
    }));
    const fakes = claimersOf('seer');
    const left = al.filter(x => x !== id && !human.includes(x));
    if (left.length) out.push(`あなた視点の人狼の候補（生きている人から、あなたと、あなたが人間だと占った人を除く）：${left.map(x => NAME[x] + (fakes.includes(x) ? '（偽者）' : '')).join('、')}。`);
  }
  if (r === 'medium' && k.medium && k.medium.length) {
    s.claims.filter(c => c.role === 'medium' && c.who !== id).forEach(c => (c.results || []).forEach(x => {
      const mine = k.medium.find(y => y.target === x.target);
      if (mine && mine.wolf !== x.wolf) out.push(`${NAME[c.who]}は${NAME[x.target]}を「${yesno(x.wolf)}」と言ったが、あなたの霊媒では逆なので、その結果は嘘。`);
    }));
    const wolvesOut = k.medium.filter(x => x.wolf).length;
    out.push(`あなたの霊媒では、これまでに追放された人のうち人狼は${wolvesOut}人。残る人狼はあと${Math.max(0, 2 - wolvesOut)}人（襲われた人は人狼ではない）。`);
  }
  if (r === 'guard' && k.guard) k.guard.filter(x => x.success).forEach(x => out.push(`${x.day}日目の夜、あなたが守った${NAME[x.target]}は人狼に狙われていた＝あなた視点で確実に人狼ではない。`));
  return [...new Set(out)];
}

// プロローグで全員が見聞きしたこと（公開の事実）。AIたちはプロローグの会話そのものを見ないので、要点を渡す
export function prologueFacts(s) {
  const lv = s.leaver || 'hayakawa';
  const intros = PLAYERS.filter(p => s.ids.includes(p.id) || p.id === lv).map(p => `${p.name}＝${p.job}`);
  if (s.human) intros.push(`${NAME[HUMAN]}＝自己紹介「${String(s.human.intro || NAME[HUMAN] + 'です。よろしくお願いします。').slice(0, 80)}」`);
  if (lv === 'hayakawa') intros.push('ハヤカワ＝カメラマン');
  return `プロローグで全員が見聞きしたこと（公開の事実。誰が知っていても、話に出してもおかしくない）：
- 自己紹介：${intros.join('、')}。
- 藤堂さんとユイさんは父と娘。アヤさんと橘さんは学生時代からの親友で、ここで思いがけず再会した。
- ${NAME[lv]}はGMの忠告を振り切って館の外へ出ていった。物音のあと、藤堂さんたちが見に行くと門の近くで倒れていて、看護師のアヤさんが脈と呼吸がないことを確かめた（外傷はなかった）。`;
}

const common = s => `舞台は現代の山奥の洋館。正体不明のGM（老紳士）に集められた10人が、命を懸けた人狼ゲームを強いられている。
${prologueFacts(s)}
ルール：
${RULES}

${RULE_POINTS}

${TERMS}

話し合いの進め方：
- 1日目に「占い師は名乗り出てほしい」と求めるのは、よくある普通の提案。それだけで怪しまない。
- 言葉尻や言い間違いをとらえた揚げ足取りは、同じ相手に1回まで。相手が答えたら、その件は終わりにして次へ進む。
- 提案への反応：誰かが進め方や作戦を提案したら、無視しない。賛成か反対かを、良い点と悪い点を比べて表明する。賛成が多ければ、その日は皆でその進め方に従う。皆への問いかけにも、自分の考えで答える。
- ルールの確認：GMが皆の前でルールについて答えたことは、正しいルールとして受け入れる。誰かがルールを説明したら、話し手の立場（疑われているか、弁明か）と切り離して、上の「ルールの要点」と照らして正しいか確かめる。正しいルール説明を、それだけで怪しまない。疑うのは、その人の主張の中身（名乗った役職や結果が本当か）。ルールで意見が割れたら、GMに確認する（askGM）。
- 繰り返さない：自分が前に言ったことや、皆がもう分かっている明白なこと（「ルールから言えること」や、自分視点の結論。たとえば「〇〇さんが私を人狼だと言ったが、私は人間なので〇〇さんは偽者」）は、皆の前で1回言えば十分。2回目からは言い直さず、その先（だから誰を疑うか、どう動くか、新しい論点）を話す。
- 話し方の癖：言葉が短い、主語が抜けている、言い回しが崩れている、くだけている、といった話し方は、人柄や緊張のせいで誰にでもある。それだけを疑いの理由にしない（話し方ではなく、言っている中身で判断する）。前後の流れから一番自然な意味に取り、どうしても意味が取れないときは「〇〇さんのことですか？」のように具体的に聞き返す。
- 乗っかりすぎない：同じ疑いの理由（同じ出来事・同じ発言）がもう2人以上から出ているなら、新しい根拠がない限り重ねない。まだ誰も見ていない人や発言に目を向ける
- 占い・霊媒の結果は、言った本人以外が繰り返さない（皆もう聞いている）。「〇〇さんは人狼ではなかったんですね」と言い直す代わりに、「それなら次はこうしよう」「だとすると〇〇さんが気になる」のように、結果を受けたその先を話す。
- 話が同じところを回っていると感じたら、名乗り出を求める、投票先の候補を絞る、自分の投票先を表明する、などで前に進める。
${THEORY}
名乗り出の受け止め方：
- 占い・霊媒の結果は、能力で知った事実であって、推理ではない。だから結果そのものに「根拠が弱い」「証拠がない」「理由を説明して」と言うのは筋違い。疑うなら「その人が本物の占い師（霊媒師）かどうか」を疑う（例：「同じ役職をもう一人が名乗っている」「名乗るタイミングが不自然」「前に言ったことと食い違う」）。
- ある役職を名乗ったのが1人だけで、同じ役職を名乗る人が出ていないなら、本物の可能性が高い（偽者なら本物が黙っていないはずだから）。はっきりした矛盾がない限り、ひとまず信じて、その結果を推理の土台にする。「偽者かもしれない」という一般論だけで疑ったり、投票したりしない。
- 本物の占い師・霊媒師を追放すると、人間側は大きく不利になる。名乗り出た人に投票するのは、同じ役職を2人以上が名乗っていてどちらかを選ぶ必要があるときや、言っていることにはっきりした矛盾があるときに限る。
- 同じ役職を2人以上が名乗ったら、本物は1人だけで、残りは人狼か狂人が偽っている。どちらが本物かを、結果の中身や名乗ったタイミング、それまでの言動から考える。
- 1人だけ名乗っている占い師が「人狼ではなかった」と言った人は、ひとまず人間側として扱う（狂人の可能性は残る）。「人狼だった」と言われた人は、追放の有力な候補になる。
議論の質：一般論（「怪しい人を探そう」など）だけで終わらせない。必ず誰かの具体的な発言・投票・態度を挙げて、自分の考えを言う。推理ミスや感情的な反論はあってよい。
他人の役職・夜の行動・本人だけの結果を知っているかのように話さない。名乗っていない人を役職者だと決めつけない。
${s.human ? `参加者の一人、${NAME[HUMAN]}さんは今夜初めて会った人。ほかの参加者と同じように扱い、疑ったり信じたり、質問したりしてよい。` : '探偵という観察者がいるが、その声は聞こえず、議論には関わらない。'}`;

// 台詞の長さの目安：人物ごとの幅から、その番ごとに少しずつ変える（毎回同じ長さにしない）。
// 弁明・偽者への反論・推理の組み立て・結果の報告のときだけ長めを許す
export function lengthHint(s, id, topic = '') {
  const p = byId(id) || {};
  const [lo, hi] = p.len || [40, 110];
  const big = /疑いが集まって|反論|名乗り出|結果|弁明|整理|候補を2〜3人/.test(topic);
  const seed = (s.log.length * 7 + id.length * 13 + s.day * 31) % 100;
  const target = big ? Math.min(160, Math.round(hi * 1.3)) : Math.round(lo + (hi - lo) * seed / 100);
  return `今回の長さ：${target}字くらい（多くても${big ? 160 : hi}字。字数稼ぎはしない）。`;
}

export function speechMessages(s, id, { topic = '', mode = 'discussion', candidates = [] } = {}) {
  const p = byId(id);
  const modeText = {
    discussion: `今は${s.day}日目の議論。進行役からの論点：「${topic || '直前の発言に応じる'}」。この論点に沿って、あなたの番の発言を1回だけする。${lengthHint(s, id, topic)}`,
    defense: `今は${s.day}日目の決選投票の前。あなた（${p.name}）は${candidates.map(x => NAME[x]).join('と')}の同数で決選投票の候補になった。追放されないように1回だけ弁明する（大事な場面なので、長めに筋道立てて話してよい。ただし220字まで。要点を2〜3つに絞る）。`,
    last_words: `あなたは投票で洋館から追放されることになった。最後の言葉を1回だけ言う（嘘や告白も可。反論や抵抗はもうしない。150字まで）。`,
  }[mode];
  const system = `${common(s)}
${CACHE_MARK}

${selfSheet(s, id)}

${roleSheet(s, id)}

あなたのメモ（自分しか読めない。前回までのあなたの考え）：
${s.memos[id] || '（まだない）'}

${impressionText(s, id)}

返答は次の JSON だけ。説明や前置きは書かない。
{
  "gesture": "発言の前の表情・仕草（短く。外から見えることだけ。心の声は書かない。なければ空文字）",
  "face": "顔の表情を1つ：normal（ふつう）/ smile（笑顔）/ angry（怒り）/ sad（悲しみ）/ surprised（驚き）/ thinking（考え中）/ worried（不安）",
  "speech": "台詞の中身だけ（かぎかっこや名前は付けない。長さは下の「今回の長さ」どおり。字数を埋めるための前置き・言い換え・同じことの繰り返しはしない。言いたいことが短く済むなら、短いままでよい。基本は自分の意見＝誰への疑い・信頼・提案を入れる。中身のない相づちや仲裁の言葉だけで終わらせない）",
  "claim": null または {"role": "seer|medium|guard|villager", "results": [{"target": "人物id", "wolf": true/false}]}（狩人なら results は [{"target": "守って襲撃を防いだ人物id", "guarded": true}]）,
  "proposal": "今日の進め方や投票について、この発言で新しく皆に提案するときだけ、その中身を一行で（30字まで。決めるのは進め方だけ。「〇〇さんを追放する」のように特定の人を追放先に決める提案は出せない（誰に入れるかは投票で決める。疑いはふつうに発言で言えばよい）。例：今日はサイコロで投票する／占い師を名乗る2人の結果を比べてから決める）。普段は空文字",
  "agree": "【まだ決まっていない提案】に、この発言で賛成するなら true、反対するなら false。触れないなら null",
  "askGM": "ルールについて意見が割れていて、GMに皆の前で確認したいときだけ、その質問（40字まで）。普段は空文字",
  "impressions": [{"target": "人物id", "level": "強く疑う / 疑う / 分からない / 信用寄り / 信用", "why": "その根拠（40字まで）"}]（この発言で見立てが変わった人、新しく持った人だけ。変わらなければ []）,
  "memo": "自分用メモの更新版（知っていること・次の方針。誰をどう見ているかは impressions に書く。200字まで）"
}
claim はこの発言ではっきり「私は〇〇です」と名乗るときだけ書く（結果を報告するときも、名乗っている役職と結果を書く）。それ以外は null。
人物id：${idsOf(s).map(x => `${NAME[x]}=${x}`).join('、')}`;

  const user = `【公開情報】
${publicFacts(s)}

【これまでの会話】
${publicLog(s)}

${modeText}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

function ruleNote(s) {
  const today = (s.rules || []).filter(r => r.day === s.day);
  if (!today.length) return '';
  const dice = today.some(r => /サイコロ/.test(r.text)) && diceDay(s);
  return `今日の決まり：${today.map(r => `「${r.text}」`).join('、')}。皆で決めたことなので、投票はこれに沿うのが基本${dice ? '（サイコロの決まりなら target は "dice"）' : ''}。破るのは、決まった後に新しい事実が出たなど、皆が納得する強い理由があるときだけ（破った票は目立ち、疑われる手がかりになる）。破るなら reason にその理由を書く。
`;
}

function diceNote(s, id) {
  const gray = grayOf(s, id);
  return `今日（1日目）に限り、target を "dice"（サイコロ）にできる。次の人の中から3人以上を "dice" に入れると、その中からGMがランダムに1人を選んで投票される（誰に当たるかは選べない）：${gray.map(x => `${NAME[x]}=${x}`).join('、')}。
誰を候補に入れたかは皆には伝わらず、「サイコロで〇〇に当たった（何人から）」だけが公開される。疑う相手がはっきりしていればその人に入れ、決めかねるならサイコロもよい（どちらを選ぶかは人柄と状況しだい）。候補から外したい人（信用している人、${s.roles[id] === 'wolf' ? '人狼なら仲間など' : '外したい理由のある人'}）は外してよい。サイコロにした理由も reason に書く。
`;
}

export function voteMessages(s, id) {
  const cands = (s.runoff.length ? s.runoff : alive(s)).filter(x => x !== id);
  const system = `${common(s)}
${CACHE_MARK}

${selfSheet(s, id)}

${roleSheet(s, id)}

あなたのメモ：
${s.memos[id] || '（まだない）'}

${impressionText(s, id)}

今は${s.day}日目の${s.runoff.length ? '決選投票' : '投票'}。追放したい1人に投票する。投票先は：${cands.map(x => `${NAME[x]}=${x}`).join('、')}。
理由は「なんとなく」ではなく、根拠を少なくとも1つ挙げる：名乗り出や結果の真偽、発言の中身や変化、かばい方・攻め方のつながり、投票の記録、結果への反応など（本当の理由。人狼なら本音でよい。これは本人しか見ない）。
プロローグ（役職が配られる前）の言動や、館からの脱出・GMの正体についての考えは、投票の根拠にしない（役職と関係がない）。
${diceDay(s) ? diceNote(s, id) : ''}${ruleNote(s)}返答は JSON だけ：{"target": "人物id"${diceDay(s) ? '（サイコロなら "dice"）, "dice": ["サイコロの候補id（3人以上。サイコロのときだけ）"]' : ''}, "reason": "本当の理由（80字まで）", "memo": "メモの更新版（200字まで）"}`;
  const user = `【公開情報】
${publicFacts(s)}

【これまでの会話】
${publicLog(s)}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// ---------- 夜 ----------

// 人狼だけが知っている夜の手がかり（襲撃の結果から分かる狩人の守り先など）
export function wolfIntel(s) {
  const out = [];
  (s.secret.nights || []).filter(n => n.attack).forEach(n => {
    out.push(n.killed
      ? `${n.day}日目の夜：${NAME[n.attack]}を襲って成功した。`
      : `${n.day}日目の夜：${NAME[n.attack]}を襲ったが、狩人に守られて失敗した。→その夜、狩人は${NAME[n.attack]}を守っていた（狩人は同じ人を続けて守ることもできる）。`);
  });
  // 狂人の見分け：名乗り手の結果が、人狼だけが知る事実と食い違えば偽者＝狂人
  const read = wolfReadout(s);
  read.forEach(x => out.push(x));
  const mads = madmenKnown(s);
  mads.filter(x => s.status[x] && s.status[x].state === 'alive').forEach(x => out.push(`${NAME[x]}は狂人（人狼の味方）。ふつうは襲わずに残し、昼の票や偽の結果を味方に使う。ただし、あえて襲う手もある：襲われた${NAME[x]}は人間側から本物に見えるので、${NAME[x]}が「人間」と言った仲間は信用され、${NAME[x]}が占おうとしていた相手や「人狼」と言った相手は疑われる（結果を恐れた人狼の襲撃に見せかけられる）。味方の1票を失う損と比べて決める。`));
  const seers = [...new Set(s.claims.filter(c => c.role === 'seer').map(c => c.who))].filter(x => s.status[x] && s.status[x].state === 'alive');
  if (seers.length === 1 && !mads.includes(seers[0])) out.push(`占い師を名乗っているのは${NAME[seers[0]]}だけ。本物の可能性が高く、人間側にとって大事なので、狩人が守っている可能性も高い。`);
  if (seers.length >= 2) out.push(`占い師を${seers.map(x => NAME[x]).join('と')}の${seers.length}人が名乗っている。片方を襲うと、襲われた方が本物、残った方が偽者だと人間側に分かってしまう（偽者が仲間や狂人なら不利）。`);
  const mediums = [...new Set(s.claims.filter(c => c.role === 'medium').map(c => c.who))].filter(x => s.status[x] && s.status[x].state === 'alive');
  if (mediums.length === 1) out.push(`霊媒師を名乗っている${NAME[mediums[0]]}も、狩人に守られている可能性がある。`);
  const guards = [...new Set(s.claims.filter(c => c.role === 'guard').map(c => c.who))].filter(x => s.status[x] && s.status[x].state === 'alive');
  guards.forEach(x => out.push(`${NAME[x]}が狩人を名乗っている。本物なら自分は守れないので、襲えば確実に成功し、以後の守りがなくなる。`));
  out.push('狩人の気持ちになって考える：狩人が今夜守りそうなのは誰か。その人を避けて確実に襲うか、あえて狙うか、狩人らしい人を探して先に襲うかを、良い点と悪い点を比べて決める。');
  return out;
}

export function wolfMessages(s, wolves, first) {
  const others = alive(s).filter(x => !wolves.includes(x));
  const ai = wolves.filter(w => w !== HUMAN);
  const sheets = ai.map(w => `■ ${NAME[w]}（${w}）\n${byId(w).persona}\nメモ：${s.memos[w] || '（なし）'}`).join('\n\n')
    + (wolves.includes(HUMAN) ? `\n\n■ ${NAME[HUMAN]}（${HUMAN}）は人間のプレイヤー。あなたの提案を聞いて、最後は${NAME[HUMAN]}さんが襲う相手を決める。` : '');
  const system = `${common(s)}
${CACHE_MARK}

これは夜の人狼の相談。生きている人狼は ${wolves.map(w => NAME[w]).join('と')}。狂人が誰かは知らない。
${sheets}

${first ? '今夜は初夜なので襲撃はできない。今後の方針だけ相談する。' : `今夜襲う1人を決める。対象：${others.map(x => `${NAME[x]}=${x}`).join('、')}。

人狼だけが知っている手がかり：
${wolfIntel(s).map(x => '- ' + x).join('\n')}`}
返答は JSON だけ：
{"attack": ${first ? '""' : '"人物id"'}, "talk": "${wolves.includes(HUMAN) ? `${NAME[HUMAN]}さんへの提案（誰を、なぜ襲うか。${NAME[HUMAN]}さんに話しかける口調で。120字まで）` : '2人の相談の要約（誰が何を言ったか。150字まで）'}", "memos": {${ai.map(w => `"${w}": "${NAME[w]}のメモの更新版"`).join(', ')}}}`;
  const user = `【公開情報】
${publicFacts(s)}

【これまでの会話】
${publicLog(s, { prevLines: 0, todayLines: 40 })}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

export function seerMessages(s, id) {
  const seen = s.knowledge[id].seer.map(x => x.target);
  const cands = alive(s).filter(x => x !== id && !seen.includes(x));
  const system = `${common(s)}
${CACHE_MARK}

${selfSheet(s, id)}

${roleSheet(s, id)}

あなたのメモ：
${s.memos[id] || '（まだない）'}

今は夜。占い師として、人狼かどうかを知りたい1人を選ぶ。候補：${cands.map(x => `${NAME[x]}=${x}`).join('、')}。
返答は JSON だけ：{"divine": "人物id", "memo": "メモの更新版（200字まで）"}`;
  const user = `【公開情報】
${publicFacts(s)}

【これまでの会話】
${publicLog(s, { prevLines: 0, todayLines: 40 })}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

export function guardMessages(s, id) {
  const cands = alive(s).filter(x => x !== id);
  const system = `${common(s)}
${CACHE_MARK}

${selfSheet(s, id)}

${roleSheet(s, id)}

あなたのメモ：
${s.memos[id] || '（まだない）'}

今は夜。狩人として、今夜人狼から守る1人を選ぶ（自分は守れない）。候補：${cands.map(x => `${NAME[x]}=${x}`).join('、')}。
返答は JSON だけ：{"guard": "人物id", "memo": "メモの更新版（200字まで）"}`;
  const user = `【公開情報】
${publicFacts(s)}

【これまでの会話】
${publicLog(s, { prevLines: 0, todayLines: 40 })}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// ---------- プレイヤーの発言の清書 ----------
// 言いたいことはそのまま、文だけを整える。AIたちにはこの清書が渡る（画面には元の文も残る）
export function polishMessages(s, text) {
  const names = alive(s).map(x => NAME[x]).join('、');
  const system = `あなたは人狼ゲームの記録係。参加者の${NAME[HUMAN]}さんの発言を、ほかの参加者に意味がまっすぐ伝わる自然な話し言葉に整える。
決まり：
- 言いたい中身は変えない。疑い・信頼・名乗り・占いや霊媒の結果・提案・賛否など、本人が言っていないことは足さない。強さも変えない（「ちょっと気になる」を「怪しい」にしない）。
- 主語や相手（誰が・誰を）は、前後の会話から確実に分かるときだけ補う。迷うなら補わない。
- 人狼用語（白・黒・CO・ローラー・グレー・縄など）は、普通の言葉に言い換える（白→人狼ではなかった、黒→人狼だった、CO→名乗る、グレー→まだ何も分かっていない人）。
- 名前の呼び捨てや略し方は、${NAME[HUMAN]}さんの言い方のまま（「さん」を足す程度はよい）。口調は丁寧すぎにしない。本人の雰囲気を残す。
- 誤字・変換ミスは、明らかなものだけ直す。
- もともと伝わる文なら、そのまま返す。意味が取れない部分は、手を加えずに残す。
- 生きている参加者：${names}
返答は JSON だけ：{"text": "整えた発言"}`;
  const user = `【直前の会話】
${publicLog(s, { prevLines: 0, todayLines: 12 })}

【${NAME[HUMAN]}さんの発言（これを整える）】
${text}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// ---------- 進行役 ----------

export function directorMessages(s, n, spokenToday) {
  const al = alive(s);
  const counts = al.map(x => `${NAME[x]}(${x})=${spokenToday[x] || 0}回`).join('、');
  const system = `あなたは議論の進行役（見えない編集者）。公開情報だけを見て、次に話す人と論点を決める。誰の役職も知らない。
${TERMS}

決め方：
- 発言が少ない人を優先し、偏らせない。直前に名指しで質問された人がいれば、その人を先に。
- 同じ論点を繰り返さない。2回話して結論が出ない論点は、別の論点に切り替えるか、多数決や代案で決着させる。
- 論点は具体的に（誰の、どの発言・投票・名乗り出について話すか）。一般論にしない。
- 名乗り出た占い師・霊媒師がいて、その日まだ結果を言っていなければ、最初にその人に結果を尋ねる流れにする。
- 「誰が怪しいか」ばかりにしない。巡ごとに1人は、今の状況に合った進め方（占い先をどう決めるか、名乗った人を順に追放するか、人狼だと言われた人を今日追放するか、投票先の決め方など）を提案してもらう論点にする。
- 名乗っていない人に「あなたが〇〇ですか」と役職を当てにいく論点は作らない。
返答は JSON だけ：{"speakers": [{"id": "人物id", "topic": "その人に話してほしい論点（40字まで）"}]}  （${n}人。生存者から選ぶ）`;
  const user = `【公開情報】
${publicFacts(s)}

今日の発言回数：${counts}

【これまでの会話】
${publicLog(s)}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// ---------- GM ----------

// asker: 質問した人の id（省略時はプレイヤー／探偵）。pub: みんなの前での確認（答えは全員が聞く）
export function gmMessages(s, question, { asker: who, pub = false } = {}) {
  const asker = who && who !== HUMAN ? `${NAME[who]}様` : s.human ? `参加者の${NAME[HUMAN]}様` : '探偵様';
  const where = pub
    ? `\n今、${asker}が皆の前でルールの確認を求めている。答えは全員が聞く。ルールの審判として、正しいルールだけを簡潔にはっきり答える。ルール以外（誰が怪しいか、誰の主張が本当か）には「それは皆様がお考えになることです」と答えない。`
    : s.human ? `\n今、${asker}がこっそり質問している（ほかの参加者には聞こえない）。${NAME[HUMAN]}様の役職も知らない立場で、ルールと公開情報だけ答える。` : '';
  const system = `あなたはGM（老紳士）。${EXTRAS.gm.speech}${where}
あなたは配役も夜の行動も知らない立場として答える。ルールと公開された情報だけを語り、隠された情報を示唆しない。誰が怪しいか・どちらが有利かは言わない。
${s.human || pub ? '' : '探偵様の声は参加者には届かない。参加者への伝言を頼まれたら「探偵様のお声は皆様には届きません」と穏やかに伝える。'}
${RULES}
${RULE_POINTS}
${TERMS}
返答は JSON だけ：{"answer": "GMの返事（2〜4文）"}`;
  const user = `【公開情報】
${publicFacts(s)}

${asker}の質問：${question}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// ---------- 終幕（全情報） ----------

export function fullTruth(s) {
  const L = [];
  L.push('配役：' + idsOf(s).map(id => `${NAME[id]}=${roleName(s.roles[id])}`).join('、'));
  const plan = s.secret && s.secret.plan;
  const wc = (s.secret && s.secret.wolfChat) || [];
  if (wc.length) L.push('人狼どうしの夜の相談：' + wc.slice(-16).map(c => `${c.day === 0 ? '初夜' : c.day + '日目の夜'} ${NAME[c.who]}「${c.text}」`).join(' '));
  if (s.flavor) L.push('今回の各自の気分とこだわり：' + Object.entries(s.flavor).map(([id, f]) => `${NAME[id]}=${f.mood}・${f.idea}`).join('／'));
  if (plan) L.push(`人狼側の作戦（ゲーム開始時に決まっていた。夜の相談で変わることがある）：占い師を偽る担当=${plan.seerFaker ? NAME[plan.seerFaker] : 'なし'}、霊媒師を偽る担当=${plan.mediumFaker ? NAME[plan.mediumFaker] : 'なし'}（名乗るタイミング：占い師=${plan.seerTiming === 'first' ? '先に名乗る' : '本物の後に対抗'}、霊媒師=${plan.mediumTiming === 'first' ? '先に名乗る' : '本物の後に対抗'}）`);
  s.secret.nights.forEach(n => {
    L.push(`${n.day === 0 ? '初夜' : n.day + '日目の夜'}：襲撃=${n.attack ? NAME[n.attack] : 'なし'}／護衛=${n.guard ? NAME[n.guard] : 'なし'}／占い=${n.divine ? NAME[n.divine] : 'なし'}／死者=${n.killed ? NAME[n.killed] : 'なし'}${n.talk ? '／人狼の相談：' + n.talk : ''}`);
  });
  s.secret.voteReasons.forEach(v => L.push(`${v.day}日目${v.round === 2 ? '決選' : ''} ${NAME[v.voter]}→${v.target ? NAME[v.target] : '棄権'}：${v.reason || '（理由なし）'}`));
  idsOf(s).filter(id => id !== HUMAN).forEach(id => {
    L.push(`${NAME[id]}の最後のメモ：${s.memos[id] || '（なし）'}`);
    const m = (s.impressions || {})[id];
    if (m && Object.keys(m).length) L.push(`${NAME[id]}の最後の見立て：${Object.entries(m).map(([t, v]) => `${NAME[t]}=${LEVELS[v.level + 2]}（${v.why}）`).join('、')}`);
  });
  return L.join('\n');
}

// ---------- 対戦レビューの材料（コードが整理する） ----------
export const REVIEW_TITLES = s => ['総評', '勝敗の分かれ目', '人狼側の好手と悪手', '人間側の好手と悪手', '光った人・惜しかった人', s.human ? `${NAME[HUMAN]}様への寸評` : '探偵様への寸評'];

export function reviewMaterial(s) {
  const R = id => roleName(s.roles[id]);
  const NR = id => `${NAME[id]}（${R(id)}）`;
  const isW = id => s.roles[id] === 'wolf';
  const L = [];
  const nights = s.secret.nights || [];
  const claimsOf = d => s.claims.filter(c => c.day === d);
  // 日ごとの流れ
  L.push('■ 日ごとの流れ');
  const lastDay = Math.max(s.day, ...idsOf(s).map(id => s.status[id].day || 0));
  for (let d = 1; d <= lastDay; d++) {
    const x = [];
    const killed = idsOf(s).find(id => s.status[id].state === 'killed' && s.status[id].day === d);
    const prevN = nights.find(n => n.day === d - 1);
    if (d === 1) x.push('朝：初夜は襲撃なし');
    else if (killed) x.push(`朝：${NR(killed)}が襲われて死亡`);
    else x.push(`朝：死者なし${prevN && prevN.attack ? `（${NAME[prevN.attack]}への襲撃を狩人が防いだ）` : ''}`);
    const seen = new Set();
    claimsOf(d).forEach(c => {
      const k = c.who + c.role;
      const first = !s.claims.some(o => o.who === c.who && o.role === c.role && o.day < d);
      const res = (c.results || []).map(r => c.role === 'guard' ? `${NAME[r.target]}を守った` : `${NAME[r.target]}${r.wolf ? '＝人狼' : '＝人間'}`).join('・');
      if (seen.has(k)) return; seen.add(k);
      const real = s.roles[c.who] === c.role;
      x.push(`${first ? '名乗り' : '報告'}：${NAME[c.who]}が${roleName(c.role)}${first ? 'を名乗る' : 'の結果'}${res ? '（' + res + '）' : ''}${first && !real ? `【本当は${R(c.who)}】` : ''}`);
    });
    (s.rules || []).filter(r => r.day === d).forEach(r => x.push(`決まり：「${r.text}」（${NAME[r.by]}の提案、賛成${r.yes.length}）`));
    [1, 2].forEach(round => {
      const vs = s.votes.filter(v => v.day === d && v.round === round);
      if (!vs.length) return;
      const t = {};
      vs.forEach(v => { if (v.target) t[v.target] = (t[v.target] || 0) + 1; });
      const ranked = Object.entries(t).sort((p, q) => q[1] - p[1]);
      const ex = idsOf(s).find(id => s.status[id].state === 'exiled' && s.status[id].day === d);
      const dice = vs.filter(v => v.dice).length;
      const wolfVotes = vs.filter(v => isW(v.voter)).map(v => `${NAME[v.voter]}→${v.target ? NAME[v.target] : '棄権'}`).join('、');
      const end = round === 2 || !s.votes.some(v => v.day === d && v.round === 2) ? (ex ? `${NR(ex)}を追放${isW(ex) ? '【的中】' : '【外れ】'}` : '追放なし') : '同数で決選へ';
      x.push(`${round === 2 ? '決選投票' : '投票'}：${ranked.map(([id, n]) => `${NAME[id]}${n}票`).join('、') || '有効票なし'}${dice ? `（うちサイコロ${dice}票）` : ''}。人狼の票：${wolfVotes || 'なし'}。結果：${end}`);
    });
    const n = nights.find(n => n.day === d);
    if (n) x.push(`夜：人狼は${n.attack ? NAME[n.attack] : 'なし'}を襲撃／狩人は${n.guard ? NAME[n.guard] : 'なし'}を護衛／占い師は${n.divine ? NAME[n.divine] : 'なし'}を占う${n.attack ? (n.killed ? '→襲撃成功' : '→狩人が守り切った') : ''}`);
    L.push(`${d}日目：\n  ` + x.join('\n  '));
  }
  // 一人ずつの投票の的中率
  L.push('■ 一人ずつの投票（追放したかった相手が人狼だった割合）');
  idsOf(s).forEach(id => {
    const vs = s.votes.filter(v => v.voter === id && v.round === 1);
    if (!vs.length) return;
    const valid = vs.filter(v => v.target);
    const hit = valid.filter(v => isW(v.target)).length;
    const dice = vs.filter(v => v.dice).length;
    L.push(`- ${NR(id)}：${valid.length}票中、${isW(id) ? '仲間の人狼へ' : '人狼へ'}${hit}票${dice ? `（うちサイコロ${dice}）` : ''}${vs.length - valid.length ? `、棄権${vs.length - valid.length}` : ''}`);
  });
  // 勝敗を分けたかもしれない場面の候補
  L.push('■ 分かれ目の候補（このまま使わず、選んで語る）');
  const cand = [];
  idsOf(s).filter(id => s.status[id].state === 'exiled').forEach(id => {
    const d = s.status[id].day;
    const fin = s.votes.some(v => v.day === d && v.round === 2) ? 2 : 1;
    const vs = s.votes.filter(v => v.day === d && v.round === fin && v.target === id);
    if (!isW(id)) cand.push(`${d}日目に人間の${NR(id)}を追放した（投票した人：${vs.map(v => NAME[v.voter] + (isW(v.voter) ? '【狼】' : '')).join('・')}）`);
    else cand.push(`${d}日目に人狼の${NAME[id]}を追放した（投票した人：${vs.map(v => NAME[v.voter]).join('・')}）`);
  });
  nights.filter(n => n.attack && !n.killed && n.day > 0).forEach(n => cand.push(`${n.day}日目の夜、狩人が${NR(n.attack)}を守り切った`));
  nights.filter(n => n.killed && ['seer', 'medium', 'guard'].includes(s.roles[n.killed])).forEach(n => cand.push(`${n.day}日目の夜、人狼が${NR(n.killed)}を襲った`));
  const fakes = [];
  s.claims.filter(c => s.roles[c.who] !== c.role && ['seer', 'medium', 'guard'].includes(c.role))
    .forEach(c => { if (!fakes.some(f => f.who === c.who && f.role === c.role)) fakes.push(c); });
  fakes.forEach(c => cand.push(`${c.day}日目、${NR(c.who)}が${roleName(c.role)}を偽って名乗った（${s.status[c.who].state === 'alive' ? '最後まで生き残った' : s.status[c.who].state === 'exiled' ? s.status[c.who].day + '日目に追放' : s.status[c.who].day + '日目に襲撃'}）`));
  s.votes.filter(v => v.round === 1).map(v => v.day).filter((d, i, a) => a.indexOf(d) === i).forEach(d => {
    const t = {};
    s.votes.filter(v => v.day === d && v.round === 1 && v.target).forEach(v => { t[v.target] = (t[v.target] || 0) + 1; });
    const r = Object.values(t).sort((a, b) => b - a);
    if (r.length >= 2 && r[0] >= 3 && r[0] - r[1] <= 1) cand.push(`${d}日目の投票は${r[0]}対${r[1]}の僅差だった`);
  });
  (s.rules || []).filter(r => /サイコロ/.test(r.text)).forEach(r => {
    const br = s.votes.filter(v => v.day === r.day && v.round === 1 && v.target && !v.dice).map(v => NAME[v.voter] + (isW(v.voter) ? '【狼】' : ''));
    if (br.length) cand.push(`${r.day}日目は「サイコロ」に決めたのに、名指しで投票した人：${br.join('・')}`);
  });
  L.push(cand.length ? cand.map(c => '- ' + c).join('\n') : '- （特になし）');
  // プレイヤー／探偵
  if (s.human) {
    const vs = s.votes.filter(v => v.voter === HUMAN);
    const st = s.status[HUMAN];
    L.push(`■ ${NAME[HUMAN]}様（本物の参加者）：役職は${R(HUMAN)}。${st.state === 'alive' ? '最後まで生き残った' : st.state === 'exiled' ? st.day + '日目に追放された' : st.day + '日目の朝に襲われた'}。`
      + `投票：${vs.map(v => `${v.day}日目${v.round === 2 ? '決選' : ''}→${v.target ? NR(v.target) + (v.dice ? '（サイコロ）' : '') : '棄権'}`).join('、') || 'なし'}。`
      + `名乗り：${[...new Set(s.claims.filter(c => c.who === HUMAN).map(c => roleName(c.role)))].join('・') || 'なし'}。`
      + `提案：${(s.rules || []).filter(r => r.by === HUMAN).map(r => '「' + r.text + '」（決まりになった）').join('、') || 'なし（または決まりにならなかった）'}。`
      + `発言${s.log.filter(e => e.type === 'speech' && e.who === HUMAN).length}回。`);
  } else {
    const det = s.detective || {};
    L.push(`■ 探偵様の指名：${(det.list || []).map(n => `${n.day}日目に${NR(n.target)}（${n.correct ? '正解' : '誤り'}）`).join('、') || 'なし'}。得点${det.total || 0}。`);
  }
  return L.join('\n');
}

// 終幕用：全日の公開の会話（長い台詞は詰める）
export function fullPublicLog(s, max = 260) {
  const out = [];
  let day = -1;
  s.log.forEach(e => {
    if (!['speech', 'gm'].includes(e.type) || e.day < 1 || ['感想戦', '舞台裏', 'エピローグ', '対戦レビュー', '種明かし'].includes(e.tag)) return;
    if (e.day !== day) { day = e.day; out.push(`--- ${day}日目 ---`); }
    const t = String(e.text).replace(/\s+/g, ' ');
    out.push(`${e.type === 'gm' ? 'GM' : NAME[e.who]}「${t.length > 110 ? t.slice(0, 110) + '…' : t}」`);
  });
  return out.slice(-max).join('\n');
}

export function summaryMessages(s) {
  const titles = REVIEW_TITLES(s);
  const who = s.human ? `${NAME[HUMAN]}様` : '探偵様';
  const system = `あなたはGM（老紳士）であり、数え切れない人狼の卓を見てきた玄人。${EXTRAS.gm.speech}
事件が終わった。${who}に向けて「対戦レビュー」を書く。観戦記の解説者のように、具体的に、公平に、少し辛口に。
書き方：
- 必ず【材料】の事実（何日目・誰・何票・誰の役職）に基づいて書く。材料にないことを作らない。
- 抽象的な褒め言葉（「見事でした」「よく頑張りました」）だけで終わらせない。どの場面の、どの判断が、なぜ良かった／悪かったかを書く。
- 「勝敗の分かれ目」では、流れを変えた場面を1〜2つ選び、「もしその日に〇〇していれば、〜だったかもしれない」という別の選択も示す。
- 好手と悪手は、両陣営それぞれ1〜3個。人狼側は作戦（偽の名乗り、襲撃先、票の動かし方、夜の相談）を、人間側は名乗り出・推理・投票・狩人の守りを見る。投票の本当の理由（本人しか知らなかったもの）や夜の相談も明かしてよい。
- 「光った人・惜しかった人」は名前を挙げて、それぞれ一言の理由。
- 「${titles[5]}」は、${s.human ? `${who}の役職・投票・発言・名乗り（または名乗らなかったこと）を見て、良かった点と、次に活かせる点を1つずつ` : `探偵様の指名の早さと正しさを見て、どこで気づけたか、次にどこを見るとよいか`}。敬意を払いつつ、率直に。
- 各項目は2〜5文。見出しの名前はそのまま使う。箇条書きにしたいときは、行頭に「・」を付けて改行で区切る。
${TERMS}（ただし今は終幕なので、配役を明かしてよい）
返答は JSON だけ：{"sections": [${titles.map(t => `{"title": "${t}", "text": "…"}`).join(', ')}], "closing": "最後にGMが${who}に掛ける一言（1〜2文）"}`;
  const user = `【結果】勝者：${{ village: '人間側', wolves: '人狼側', draw: '引き分け' }[s.winner]}

【材料：コードが整理した事実】
${reviewMaterial(s)}

【全員の役職と、ゲーム中に知っていたこと・したこと】
${roleCards(s)}

【本人しか知らなかったこと（投票の本当の理由、夜の相談、最後のメモ）】
${fullTruth(s)}

【公開の会話（全日。長い台詞は詰めてある）】
${fullPublicLog(s)}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// 出演者ごとの「役職カード」：役職・その人がゲーム中に知っていたこと・行動・結末
export function roleCards(s) {
  const yn = w => (w ? '人狼' : '人狼ではない');
  const fate = id => {
    const st = s.status[id];
    return st.state === 'alive' ? '最後まで生き残った' : st.state === 'exiled' ? `${st.day}日目に投票で追放された` : `${st.day}日目の朝に人狼に襲われて死んだ`;
  };
  return idsOf(s).map(id => {
    const r = s.roles[id];
    const k = s.knowledge[id];
    const L = [`■ ${NAME[id]}${id === HUMAN ? '（本物の参加者）' : `(${id})`}：役職は【${roleName(r)}】。${fate(id)}。`];
    if (r === 'wolf') L.push(`  仲間の人狼は${(k.partners || []).map(x => NAME[x]).join('、')}。襲撃：${s.secret.nights.filter(n => n.attack).map(n => `${n.day}日目の夜に${NAME[n.attack]}${n.killed ? '' : '（狩人に守られて失敗）'}`).join('、') || 'なし'}`);
    if (r === 'seer') L.push(`  占い結果：${k.seer.map(x => `${x.day === 0 ? '初夜' : x.day + '日目の夜'}に${NAME[x.target]}＝${yn(x.wolf)}`).join('、') || 'なし'}`);
    if (r === 'medium') L.push(`  霊媒結果：${k.medium.map(x => `${NAME[x.target]}＝${yn(x.wolf)}`).join('、') || 'なし'}`);
    if (r === 'guard') L.push(`  護衛：${k.guard.map(x => `${x.day}日目の夜に${NAME[x.target]}${x.success ? '（襲撃を防いだ）' : ''}`).join('、') || 'なし'}`);
    if (r === 'madman') L.push('  人狼側の勝利を願う人間。人狼が誰かは知らなかった。');
    const cl = s.claims.filter(c => c.who === id);
    if (cl.length) L.push(`  名乗り出：${cl.map(c => `${c.day}日目に「${roleName(c.role)}」と名乗った${c.role === r ? '（本当）' : '（偽り）'}`).join('、')}`);
    const vs = s.secret.voteReasons.filter(v => v.voter === id);
    if (vs.length) L.push(`  投票：${vs.map(v => `${v.day}日目${v.round === 2 ? '決選' : ''}→${v.target ? NAME[v.target] : '棄権'}（${v.reason || '理由なし'}）`).join('、')}`);
    if (id !== HUMAN && s.memos[id]) L.push(`  最後のメモ：${s.memos[id]}`);
    return L.join('\n');
  }).join('\n');
}

export function aftertalkMessages(s, question, history) {
  const who = s.human ? `${NAME[HUMAN]}様` : '探偵様';
  const cast = [...PLAYERS.map(p => `${p.name}(${p.id})：${p.actor} 役の口調：${p.speech}${p.id === s.leaver ? '（プロローグで館を出て倒れる役だった。配役はなし）' : ''}`),
    ...(s.human ? [] : [`ハヤカワ(hayakawa)：${EXTRAS.hayakawa.actor}（プロローグで館を出て倒れる役だった。配役はなし）`]), `GM(gm)：${EXTRAS.gm.actor} ${s.human ? `${NAME[HUMAN]}を「${NAME[HUMAN]}様」` : '探偵を「探偵様」'}と呼ぶ。`].join('\n');
  const setting = s.human
    ? `人狼ゲームは、${NAME[HUMAN]}様（ただ一人の本物の参加者）がどう振る舞うかを見るためにGMが用意した舞台で、ほかの参加者は全員俳優、誰も死んでいない。俳優たちは${NAME[HUMAN]}さんと呼ぶ。`
    : '人狼ゲームは、探偵様の観察眼を見定めるためにGMが用意した舞台で、参加者は全員俳優、誰も死んでいない。';
  const winner = { village: '人間側の勝利', wolves: '人狼側の勝利', draw: '引き分け' }[s.winner] || '';
  const system = `今は事件が終わったあとの舞台裏。${setting}全員が役を降りて集まっている。結果は${winner}。
${who}の質問に、名指しされた人（いなければ関係の深い1〜3人）が俳優として答える。役柄の感情は少し残してよいが、本当の恐怖や恨みは持ち越さない。口調は役と同じ一人称と呼び方で、全体に柔らかく。

【全員の役職と、ゲーム中にしたこと（これが正しい事実。全員がもう知っている）】
${roleCards(s)}

大事なこと：
- 全員、自分と他の人の役職を上の通りに知っている。自分の役職を聞かれたら、上の通りにはっきり答える。間違えない、ぼかさない。
- 夜の行動・投票の理由・名乗り出が本当か偽りかも、上の通りに正直に明かす。
- 上に書いていないことは作らない。分からないことは「覚えていない」と言ってよい。

出演者（素顔と口調）：
${cast}

who には人物id（半角英字：${[...PLAYERS.map(p => p.id), ...(s.human ? [] : ['hayakawa']), 'gm'].join('、')}）を書く。日本語の名前は書かない。text には台詞の中身だけを書き、名前やかぎかっこは付けない。
返答は JSON だけ：{"lines": [{"who": "人物id", "text": "台詞", "face": "smile など表情（normal/smile/angry/sad/surprised/thinking/worried）"}]}（1〜4行）`;
  const user = `【公開情報（ゲーム中に皆が見ていたこと）】
${publicFacts(s)}

【舞台裏のこれまで】
${history || '（まだない）'}

${who}の質問：${question}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// ---------- 舞台裏 ----------
// 退場した俳優たちが、モニターで広間のゲームを見ている。全員の配役を知っているが、その時点より後のことは知らない。
function backstageCast(s, ids) {
  const fell = s.leaver || 'hayakawa';
  return ids.map(id => {
    const p = byId(id) || EXTRAS[id];
    return `${NAME[id]}(${id})：素顔は「${p.actor}」。口調は${p.speech}${id === fell ? '（プロローグで館を出て倒れる役。配役はなし）' : `。役職は【${roleName(s.roles[id])}】だった`}`;
  }).join('\n');
}

// その時点までの真相（配役と、済んだ夜の出来事）
// 舞台裏で状況整理を任せる論理派
export const LOGICAL = ['tachibana', 'yuto', 'kuroda'];

function truthSoFar(s, nightsBefore, live = false) {
  const roles = idsOf(s).map(id => `${NAME[id]}=${roleName(s.roles[id])}`).join('、');
  // その時点で広間に残っている人（live：今の状態／振り返り：その日の朝の時点）
  const d = nightsBefore;
  const here = idsOf(s).filter(id => {
    const st = s.status[id];
    if (live) return st.state === 'alive';
    return st.state === 'alive' || (st.state === 'killed' && st.day > d) || (st.state === 'exiled' && st.day >= d);
  });
  const wolvesLeft = here.filter(id => s.roles[id] === 'wolf');
  const realLeft = here.filter(id => ['seer', 'medium', 'guard'].includes(s.roles[id]));
  const standing = `広間に残っている人：${here.map(x => NAME[x]).join('・')}。残っている人狼：${wolvesLeft.map(x => NAME[x]).join('・') || 'なし'}（${wolvesLeft.length}人）。残っている本物の役職者：${realLeft.map(x => `${NAME[x]}（${roleName(s.roles[x])}）`).join('・') || 'なし'}`;
  const nights = (s.secret.nights || []).filter(n => n.day < nightsBefore).map(n =>
    `${n.day === 0 ? '初夜' : n.day + '日目の夜'}：人狼は${n.attack ? NAME[n.attack] + 'を襲撃' + (n.killed ? '' : '（狩人が守って失敗）') : '襲撃なし'}、狩人は${n.guard ? NAME[n.guard] + 'を護衛' : '護衛なし'}、占い師は${n.divine ? NAME[n.divine] + 'を占った' : '占いなし'}`);
  const fakes = [];
  s.claims.filter(c => s.roles[c.who] !== c.role && c.role !== 'villager' && c.day < nightsBefore + 1)
    .forEach(c => { if (!fakes.some(f => f.who === c.who && f.role === c.role)) fakes.push(c); });
  return `配役（全員が知っている）：${roles}
${standing}
${fakes.length ? '偽りの名乗り：' + fakes.map(c => `${NAME[c.who]}が${roleName(c.role)}を偽っている（本当は${roleName(s.roles[c.who])}）`).join('、') + '\n' : ''}${nights.length ? '済んだ夜の出来事：\n' + nights.join('\n') : ''}`;
}

const BACKSTAGE_RULES = (s) => `ここは洋館の舞台裏。退場した俳優たちが、モニターで広間の人狼ゲームを見ている。全員が配役表を知っていて、誰が本物で誰が偽者かも分かっている。広間には声が届かない。
役を降りた素顔だが、口調は役と同じ一人称・呼び方でよい。全体に軽く、観客のように反応する：
- 本当の役職を知っているからこその反応：「当たってる！」「それ偽者だから！」「そっちじゃない……」「守った、やるじゃん」など。じれったさ、応援、ツッコミ、感心。
- 大きな出来事（★の印）には驚きや感想を。それ以外は、たまに一言。
- 1つの台詞は1〜2文、60字まで（状況整理だけは別。下に指示があるときだけ）。人狼ゲームの専門用語・略語は使わない（「人狼判定」「人間判定」はよい）。
- この先の展開（誰が勝つか、次に誰が襲われるか、まだ起きていない夜の結果）は知らない。予想するのはよい。
- 上の真相と食い違うことを言わない。書いていないことは作らない。
- ${s.human ? `${NAME[HUMAN]}さんは本物の参加者（俳優ではない）。呼ぶときは「${NAME[HUMAN]}さん」` : '探偵さん（観客）はここにはいない'}。`;

// 事件後に「舞台裏を見る」：その日の会話に番号を付けて渡し、どこで誰が何を言ったかを返してもらう
const SUMMARY_RULE = who => `状況整理：論理派の${who}が、答えを知った立場で状況を整理する台詞を1つ言う（kind に "summary" を入れる）。中身は、①本物の役職者と偽者、残っている人狼、②広間の皆が今、何を正しく見ていて何を勘違いしているか、③次に注目すべき点。2〜4文、140字まで。勝敗や、まだ起きていないことの予言はしない。`;

export function backstageReplayMessages(s, day, numbered, speakers, maxLines) {
  const ids = [...new Set(speakers.map(x => x.id))];
  const logic = ids.filter(x => LOGICAL.includes(x));
  const system = `${BACKSTAGE_RULES(s)}

出演者（舞台裏にいる人）：
${backstageCast(s, ids)}

これから${day}日目の広間の会話を、番号付きで渡す。舞台裏の台詞を、どの番号の直後に言ったかを付けて書く。
- 話せるのは、その時点で退場している人だけ：${speakers.map(x => `${NAME[x.id]}(${x.id})は${x.from}番から`).join('、')}。
- 全部で${maxLines}言まで。★の付いた番号の直後には、必ず誰か1人以上が反応する。それ以外は少なめに。
- after は台詞を差し込む番号（その発言を見た直後）。小さい順に並べる。
${logic.length ? `- ${SUMMARY_RULE(logic.map(x => NAME[x]).join('か'))}その日の投票の結果が出た直後（なければ最後の番号）に置く。その時点で話せる人だけが言える。
` : ''}返答は JSON だけ：{"lines": [{"after": 番号, "who": "人物id", "text": "台詞", "face": "normal/smile/angry/sad/surprised/thinking/worried", "kind": "summary か空"}]}`;
  const user = `【この時点までの真相】
${truthSoFar(s, day)}

【${day}日目の広間（番号付き。★は大きな出来事）】
${numbered}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// プレイヤーが退場したあと：舞台裏でリアルタイムに話す
export function backstageLiveMessages(s, { speakers, event, said, history, summary }) {
  const logic = summary ? speakers.filter(x => LOGICAL.includes(x)) : [];
  const system = `${BACKSTAGE_RULES(s)}

出演者（舞台裏にいる人）：
${backstageCast(s, speakers)}
${NAME[HUMAN]}さんも退場して舞台裏に来ている。

${said ? `${NAME[HUMAN]}さんが舞台裏で話しかけた。名指しされた人（いなければ1〜2人）が答える。` : '広間で出来事があった。舞台裏の1〜2人が反応する。'}
${logic.length ? SUMMARY_RULE(logic.map(x => NAME[x]).join('か')) + 'ほかの人は、それに一言反応してよい。\n' : ''}話せるのは上の出演者だけ。返答は JSON だけ：{"lines": [{"who": "人物id", "text": "台詞", "face": "normal/smile/angry/sad/surprised/thinking/worried", "kind": "summary か空"}]}（1〜3行）`;
  const user = `【今までの真相】
${truthSoFar(s, s.day + 1, true)}

【広間の会話（最近）】
${publicLog(s, { prevLines: 10, todayLines: 30 })}

【舞台裏のこれまで】
${history || '（まだない）'}

${said ? `${NAME[HUMAN]}さん「${said}」` : `★広間の出来事：${event}`}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

// 人狼の仲間（AI）の、今の偽りの予定（相談で決めたこと）
function myFakePlan(s, id) {
  const plan = (s.secret && s.secret.plan) || {};
  const done = s.claims.filter(c => c.who === id && ['seer', 'medium'].includes(c.role)).map(c => roleName(c.role));
  if (done.length) return `もう${done[0]}を偽って名乗っている。`;
  for (const role of ['seer', 'medium']) if (plan[role === 'seer' ? 'seerFaker' : 'mediumFaker'] === id)
    return `${roleName(role)}を偽って名乗る（${plan[role === 'seer' ? 'seerTiming' : 'mediumTiming'] === 'first' ? '本物より先に自分から' : '本物が名乗ったら対抗して'}）。`;
  if ((plan.flex || []).includes(id)) return '臨機応変（相談で任された）。同じ役職を名乗る人の数や、仲間が疑われ具合を見て、出るか控えるかをその場で決める。';
  return (plan.noFake || []).includes(id) ? '偽って名乗らない（相談で決めた）。' : 'まだ決めていない（決めなければ、偽って名乗らないものとして扱う）。';
}

// 臨機応変で動いた（または控えた）ことを、その夜の相談で仲間に伝える
function flexReport(s, id) {
  const notes = ((s.secret && s.secret.flexNotes) || []).filter(n => n.who === id && n.day === s.day);
  return notes.length ? `\n今日、あなたは臨機応変の判断で動いた：${notes.map(n => n.text).join('。')}。${NAME[HUMAN]}さんに、最初にそのことと理由を短く伝える。` : '';
}

// 人狼の仲間（AI）が、人狼のプレイヤーと夜にひそひそ相談する
export function wolfChatMessages(s, id, meeting) {
  const others = alive(s).filter(x => !(s.roles[x] === 'wolf'));
  const system = `${common(s)}
${CACHE_MARK}

${selfSheet(s, id)}

${roleSheet(s, id)}

あなたのメモ：
${s.memos[id] || '（まだない）'}

今は${meeting ? '初夜。GMから役職を告げられたあと、仲間の人狼' : '夜。仲間の人狼'}の${NAME[HUMAN]}さんと、ほかの人には聞こえないようにひそひそ相談している。
${meeting ? '今夜は襲撃はない。顔合わせとして、これからの作戦（どちらかが占い師や霊媒師を偽って名乗るか、名乗るなら先か後か、昼はお互いどう振る舞うか、誰を疑う流れにするか）を話す。' : `今夜襲う1人を一緒に決める。候補：${others.map(x => `${NAME[x]}=${x}`).join('、')}。

人狼だけが知っている手がかり：
${wolfIntel(s).map(x => '- ' + x).join('\n')}`}
${NAME[HUMAN]}さんの言うことに耳を傾け、賛成でも反対でも、理由を添えて短く答える。最後に決めるのは${NAME[HUMAN]}さん。
今のあなたの予定：${myFakePlan(s, id)}
相談で決めたことは、昼にそのまま実行される。fake には、この相談を踏まえた「あなた自身の」今の予定を必ず書く（占い師を偽るなら seer、霊媒師なら medium、偽らないなら none、${NAME[HUMAN]}さんに「状況を見て決めて」「臨機応変に」と任されたら flex）。reply で言ったことと fake を食い違わせない（「出ない」と言ったなら none、「出る」と言ったならその役職、「様子を見て決める」なら flex）。${flexReport(s, id)}${NAME[HUMAN]}さんが偽ると言った役職は、あなたは偽らないのが普通。
返答は JSON だけ：{"reply": "${NAME[HUMAN]}さんへのひそひそ声（1〜3文、120字まで。口調は自分の人柄のまま）", ${meeting ? '' : '"attack": "今の時点で襲うのがよいと思う人物id", '}"fake": "seer / medium / none / flex", "timing": "first（本物より先に自分から名乗る）/ after（本物が名乗ったら対抗して名乗る）。偽らないなら空文字", "memo": "メモの更新版（決めた作戦を必ず書く。200字まで）"}`;
  const user = `【公開情報】
${publicFacts(s)}

【これまでの会話（昼）】
${publicLog(s, { prevLines: 0, todayLines: 40 })}

${(s.secret.wolfChat || []).filter(c => c.day === s.day).length ? '【今夜の相談】\n' + (s.secret.wolfChat || []).filter(c => c.day === s.day).map(c => `${NAME[c.who]}「${c.text}」`).join('\n') : `【今夜の相談】まだ始まっていない。あなたから${NAME[HUMAN]}さんに話しかける。`}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}
