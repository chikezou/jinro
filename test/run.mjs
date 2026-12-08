// node test/run.mjs
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';
import { AI } from '../js/ai.js';
import { Game } from '../js/game.js';
import { makeDummy } from '../js/dummy.js';
import { PLAYERS, NAME } from '../js/data.js';

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('ok  ', name); }
  catch (e) { console.log('FAIL', name); console.log(e); process.exitCode = 1; }
};

// ---------- ロジック ----------
await test('配役：9人に役職が正しい数だけ配られる', () => {
  for (let seed = 1; seed < 50; seed++) {
    const s = E.newGame(seed);
    const c = {};
    Object.values(s.roles).forEach(r => { c[r] = (c[r] || 0) + 1; });
    assert.deepEqual(c, { villager: 3, seer: 1, medium: 1, guard: 1, wolf: 2, madman: 1 });
    const wolves = E.IDS.filter(id => s.roles[id] === 'wolf');
    wolves.forEach(w => assert.deepEqual(s.knowledge[w].partners, wolves.filter(x => x !== w)));
  }
});

await test('配役：初めて遊ぶ参加者は村人に固定され、配役の数は崩れない', () => {
  for (let seed = 1; seed < 50; seed++) {
    const s = E.newGame(seed, { mode: 'player', humanRole: 'villager' });
    assert.equal(s.roles.you, 'villager');
    const c = {};
    Object.values(s.roles).forEach(r => { c[r] = (c[r] || 0) + 1; });
    assert.deepEqual(c, { villager: 3, seer: 1, medium: 1, guard: 1, wolf: 2, madman: 1 });
    const wolves = s.ids.filter(id => s.roles[id] === 'wolf');
    wolves.forEach(w => assert.deepEqual(s.knowledge[w].partners, wolves.filter(x => x !== w)));
  }
  const seen = new Set();
  for (let seed = 1; seed < 80; seed++) seen.add(E.newGame(seed, { mode: 'player' }).roles.you);
  assert.ok(seen.size > 1, '固定しないときはランダム');
});

await test('あと何回外せるか：最悪の場合（狩人の守りなし・狂人も人狼側の票）', () => {
  assert.deepEqual([9, 7, 5, 3].map(n => E.worstMisses(n, 2)), [1, 0, -1, -1]);
  assert.deepEqual([9, 7, 5, 3].map(n => E.worstMisses(n, 1)), [2, 1, 0, -1]);
  assert.equal(E.worstMisses(8, 2), 0);
  const s = E.newGame(3); s.day = 1;
  assert.deepEqual(E.marginCases(s), { alive: 9, cases: [{ wolves: 2, misses: 1 }] });
  const ex = E.idsOf(s).find(id => s.roles[id] === 'villager');
  s.status[ex] = { state: 'exiled', day: 1 };
  assert.equal(E.marginCases(s).cases.length, 2);
});

await test('名乗りが1人：名乗りの後に黙っていなくなった人は「本物が名乗れなかった」候補にしない', async () => {
  const { publicFacts } = await import('../js/prompts.js');
  const s = E.newGame(4); s.day = 2; s.phase = 'day';
  const [a, b, c] = E.idsOf(s);
  E.recordClaim(s, a, { role: 'seer', results: [] }); s.claims[0].day = 1;
  s.status[b] = { state: 'exiled', day: 1 };
  assert.ok(!publicFacts(s).includes('確定ではない'), '同じ日の名乗りの後に追放された人は数えない');
  s.status[c] = { state: 'killed', day: 1 };
  assert.ok(publicFacts(s).includes('確定ではない'), '名乗りより前に襲われた人は数える');
});

await test('確定：名乗りが1人のまま対抗確認が済み、その前にいなくなった人がいなければ確定', () => {
  const s = E.newGame(6); s.day = 1;
  const [a, b, c] = E.idsOf(s);
  E.recordClaim(s, a, { role: 'seer', results: [] });
  assert.equal(E.confirmedClaims(s).seer, undefined, '対抗確認の前はまだ');
  s.claims.forEach(x => { x.checked = true; });
  assert.equal(E.confirmedClaims(s).seer, a);
  E.recordClaim(s, b, { role: 'seer', results: [] });
  assert.equal(E.confirmedClaims(s).seer, undefined, '対抗が出たら外れる');
  const t = E.newGame(6); t.day = 2;
  E.recordClaim(t, a, { role: 'seer', results: [] }); t.claims[0].checked = true;
  t.status[c] = { state: 'exiled', day: 1 };
  assert.equal(E.confirmedClaims(t).seer, undefined, '名乗りより前に追放された人がいれば確定しない');
});

await test('対抗確認：本物は必ず、狂人と人狼はくじで対抗する。並び順は混ざる', () => {
  let madFirst = 0, wolfFirst = 0, three = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const s = E.newGame(seed); s.day = 1;
    const seer = E.idsOf(s).find(x => s.roles[x] === 'seer');
    const starter = E.idsOf(s).find(x => s.roles[x] === 'villager');
    s.roles[starter] = 'madman'; // 偽者が先に名乗った形
    const realMad = E.idsOf(s).find(x => s.roles[x] === 'madman' && x !== starter); if (realMad) s.roles[realMad] = 'villager';
    E.recordClaim(s, starter, { role: 'seer', results: [] });
    const list = E.decideCounters(s, 'seer', E.makeRng(seed));
    assert.ok(list.some(x => x.id === seer && x.real), '本物が対抗していない');
    if (list.length >= 2) { if (s.roles[list[0].id] === 'wolf') wolfFirst++; else if (list[0].id !== seer) madFirst++; }
  }
  // 本物が先に名乗り、狂人と人狼の両方が対抗する形も起きる
  for (let seed = 1; seed <= 400; seed++) {
    const s = E.newGame(seed); s.day = 1;
    const seer = E.idsOf(s).find(x => s.roles[x] === 'seer');
    E.recordClaim(s, seer, { role: 'seer', results: [] });
    const list = E.decideCounters(s, 'seer', E.makeRng(seed));
    if (list.length === 2) three++;
  }
  assert.ok(three > 0, '本物が先で3人になる形が起きない');
  // 占い師が3人（人狼1・狂人1を含む）出たあとの霊媒師の対抗確認では、残りの人狼はまず出ない
  let medFake = 0, tries = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const s = E.newGame(seed); s.day = 1;
    const ids = E.idsOf(s);
    const seer = ids.find(x => s.roles[x] === 'seer'), mad = ids.find(x => s.roles[x] === 'madman'), w = ids.find(x => s.roles[x] === 'wolf');
    const med = ids.find(x => s.roles[x] === 'medium');
    [seer, mad, w].forEach(id => E.recordClaim(s, id, { role: 'seer', results: [] }));
    E.recordClaim(s, med, { role: 'medium', results: [] });
    tries++;
    if (E.decideCounters(s, 'medium', E.makeRng(seed)).some(x => x.fake)) medFake++;
  }
  assert.ok(medFake < tries * 0.12, '占い師3人のあとに霊媒師の偽者が出すぎる ' + medFake);
  assert.ok(wolfFirst > 0, '人狼が先頭に来ない（並び順が固定）');
});

await test('占い師が3人名乗ったら、本物の霊媒師（AI）はくじに関係なく次の巡で名乗る', async () => {
  let n = 0;
  for (let seed = 1; seed <= 40 && n < 10; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed);
    const s = g.s;
    s.secret.plan.mediumCO = 'result';
    await g.night0(); await g.morning();
    const ids = E.idsOf(s);
    const med = ids.find(x => s.roles[x] === 'medium');
    const three = ids.filter(x => x !== med).slice(0, 3);
    three.forEach(id => { E.recordClaim(s, id, { role: 'seer', results: [] }); });
    s.claims.forEach(c => { c.checked = true; });
    if (s.claims.some(c => c.who === med)) continue;
    const plan = await g.plan();
    assert.ok(plan.some(p => p.id === med && p.counter), `seed ${seed}: 霊媒師が名乗りの予定に入っていない`);
    n++;
  }
  assert.ok(n >= 5);
});

await test('偽って占い師を名乗るときは初夜の結果も出す（「まだ占っていない」は作り直し、だめならコードが付け足す）', async () => {
  for (let seed = 1; seed <= 10; seed++) {
    const base = makeDummy(seed);
    const lazy = async meta => (meta.kind === 'speech' && ['wolf', 'madman'].includes(meta.role) && meta.fake)
      ? { gesture: '', speech: '私も占い師です。まだ夜を迎えていないので、占ってはいません。', claim: { role: 'seer', results: [] }, memo: '' }
      : base(meta);
    const ai = new AI({ provider: 'dummy' }, { dummy: lazy });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed);
    const s = g.s;
    await g.night0(); await g.morning();
    const mad = E.idsOf(s).find(x => s.roles[x] === 'madman');
    const seer = E.idsOf(s).find(x => s.roles[x] === 'seer');
    s.secret.plan.seerFaker = mad; // 対抗確認で必ず名乗る
    E.recordClaim(s, seer, { role: 'seer', results: s.knowledge[seer].seer.map(k => ({ target: k.target, wolf: k.wolf })) });
    s.check = { role: 'seer', who: seer, tag: '1日目・議論' };
    await g.resolveCheck('1日目・議論');
    const c = s.claims.find(x => x.who === mad && x.role === 'seer');
    assert.ok(c, `seed ${seed}: 狂人が名乗っていない`);
    assert.ok(c.results.length >= 1, `seed ${seed}: 初夜の結果がない`);
    const line = s.log.filter(e => e.type === 'speech' && e.who === mad).pop();
    assert.ok(!/まだ夜を迎えていない/.test(line.text), line.text);
  }
});

await test('自白の検査：「私が人狼かどうか」などの否定・仮定は自白にしない', () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1);
  const w = E.idsOf(g.s).find(x => g.s.roles[x] === 'wolf');
  g.s.day = 2; g.s.phase = 'day';
  const conf = t => g.checkSpeech(w, { speech: t, claim: null }, { mode: 'discussion' }).problems.some(p => p.includes('自白'));
  assert.ok(conf('私は人狼です。'));
  assert.ok(!conf('私が人狼かどうかは別の話です。'));
  assert.ok(!conf('ユイさんが私を人狼とする根拠は何ですか。'));
  assert.ok(!conf('私は人狼だと疑われていますが、違います。'));
});

await test('採用できない発言：3回目に短い一言を頼み直す。それでもだめなら黙って飛ばし、物語に「口をつぐんだ」は出さない', async () => {
  let calls = 0;
  const base = makeDummy(3);
  const ai = new AI({ provider: 'dummy' }, { dummy: async meta => {
    if (meta.kind === 'speech' && meta.role === 'wolf') { calls++; return calls % 3 === 0 ? { speech: '今は様子を見ます。', claim: null, memo: '' } : { speech: '私は人狼です。', claim: null, memo: '' }; }
    return base(meta);
  } });
  const g = new Game(ai, { storage: null, rng: E.makeRng(3) });
  g.start(3);
  await g.night0(); await g.morning();
  const w = E.idsOf(g.s).find(x => g.s.roles[x] === 'wolf');
  const ok = await g.speak(w, { mode: 'discussion', topic: 'テスト' }, '1日目・議論');
  assert.equal(ok, true, '3回目で通るはず');
  assert.ok(g.s.log.some(e => e.who === w && e.text === '今は様子を見ます。'));
  // 3回とも自白なら飛ばす
  const ai2 = new AI({ provider: 'dummy' }, { dummy: async meta => (meta.kind === 'speech' && meta.role === 'wolf') ? { speech: '私は人狼です。', claim: null, memo: '' } : base(meta) });
  const g2 = new Game(ai2, { storage: null, rng: E.makeRng(3) });
  g2.start(3);
  await g2.night0(); await g2.morning();
  const ok2 = await g2.speak(w, { mode: 'discussion', topic: 'テスト' }, '1日目・議論');
  assert.equal(ok2, false);
  assert.ok(!g2.s.log.some(e => /口をつぐんだ/.test(e.text || '')));
  assert.ok(!g2.s.log.some(e => e.who === w && /人狼です/.test(e.text || '')));
});

await test('考えすぎて返事が切れたら、考える量を少なめにして1回だけ頼み直す', async () => {
  const ai = new AI({ provider: 'custom', customUrl: 'https://example.test/v1/chat/completions', customKey: 'x', model: 'm' });
  const bodies = [];
  ai.post = async (ep, body) => {
    bodies.push(JSON.parse(JSON.stringify(body)));
    const cut = bodies.length === 1;
    return { ok: true, status: 200, json: async () => ({ choices: [{ finish_reason: cut ? 'length' : 'stop', message: { content: cut ? '' : '{"speech":"こんばんは"}' } }], usage: { prompt_tokens: 10, completion_tokens: 3000 } }) };
  };
  const obj = await ai.json('speech', [{ role: 'user', content: 'x' }]);
  assert.equal(obj.speech, 'こんばんは');
  assert.equal(bodies.length, 2);
  assert.ok(bodies[1].max_tokens > bodies[0].max_tokens);
});

await test('自動の名乗り：名乗りに反対する台詞には付け足さず差し替え、一人称は人物に合わせる', () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1);
  const s = g.s; s.day = 1; s.phase = 'day';
  // ユウトを霊媒師にして、偽者が先に霊媒師を名乗った形
  const old = E.idsOf(s).find(x => s.roles[x] === 'medium');
  s.roles[old] = s.roles.yuto; s.roles.yuto = 'medium';
  const other = E.idsOf(s).find(x => x !== 'yuto' && s.roles[x] === 'wolf');
  E.recordClaim(s, other, { role: 'medium', results: [] });
  const v = g.checkSpeech('yuto', { speech: '霊媒師の名乗り出には反対です。結果がない段階で名乗っても意味がない。', claim: null }, { mode: 'discussion', counter: true });
  const f = g.autoFix('yuto', { speech: '霊媒師の名乗り出には反対です。' }, v);
  assert.ok(f.claim && f.claim.role === 'medium');
  assert.ok(!/反対/.test(f.speech), f.speech);
  assert.ok(/僕/.test(f.speech) && !/私/.test(f.speech), f.speech);
});

await test('プレイヤーへの問いかけだけで巡を止める（お礼や同意では止めない）', async () => {
  const { asksHuman } = await import('../js/game.js');
  const { setHumanName, NAME } = await import('../js/data.js');
  const was = NAME.you;
  setHumanName('ちけ');
  assert.ok(asksHuman('ちけさん、あなたはどう思いますか？'));
  assert.ok(asksHuman('ちけさんに聞きたい。なぜユイさんを疑ったのですか。'));
  assert.ok(!asksHuman('ちけさん、柔軟に受け止めてくださり感謝します。黒田さんはどうですか？'));
  assert.ok(!asksHuman('ちけさんの提案には賛成です。'));
  setHumanName(was);
});

await test('「自分は人間だから」は1回まで。2回目は作り直しを頼む', () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(2) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(2) });
  g.start(2);
  const s = g.s; s.day = 1; s.phase = 'day';
  const id = E.idsOf(s).find(x => x !== 'you');
  const t = '私は人間だから、石田さんの結果は嘘です。';
  assert.ok(!g.checkSpeech(id, { speech: t, claim: null }, { mode: 'discussion' }).problems.some(p => p.includes('自分は人間だから')));
  s.log.push({ day: 1, type: 'speech', who: id, text: t });
  assert.ok(g.checkSpeech(id, { speech: '僕は人間なので、あの結果は作り事です。', claim: null }, { mode: 'discussion' }).problems.some(p => p.includes('自分は人間だから')));
});

await test('「確定は言い過ぎ」のような言葉尻の指摘は作り直しを頼む', () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(2) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(2) });
  g.start(2);
  const s = g.s; s.day = 1; s.phase = 'day';
  const id = E.idsOf(s).find(x => x !== 'you');
  const bad = t => g.checkSpeech(id, { speech: t, claim: null }, { mode: 'discussion' }).problems.some(p => p.includes('言葉の選び方を正さない'));
  assert.ok(bad('確定は言い過ぎだと思います。'));
  assert.ok(bad('人間確定と言うのは早いでしょう。'));
  assert.ok(!bad('石田さんの結果は、まだ本物とは決まっていません。'));
});

await test('投票：不正・欠けた票・自分への票は棄権', () => {
  const s = E.newGame(1);
  const r = E.tally(s, [
    { voter: 'kuroda', target: 'ren' }, { voter: 'ren', target: 'ren' }, { voter: 'aya', target: 'nobody' },
    { voter: 'yui', target: 'ren' },
  ]);
  assert.equal(r.tally.ren, 2);
  assert.equal(r.ballots.filter(b => b.target === null).length, 7);
  assert.deepEqual(r.lead, ['ren']);
});

await test('投票：同数→決選→再び同数で追放なし', () => {
  const s = E.newGame(2); s.day = 1;
  const rest = E.IDS.filter(x => x !== 'kuroda' && x !== 'misaki');
  const tie = () => [{ voter: 'kuroda', target: 'misaki' }, { voter: 'misaki', target: 'kuroda' },
    ...rest.slice(0, 3).map(v => ({ voter: v, target: 'kuroda' })), ...rest.slice(3, 6).map(v => ({ voter: v, target: 'misaki' }))];
  const r1 = E.applyVote(s, tie());
  assert.equal(r1.kind, 'runoff');
  assert.deepEqual(r1.candidates.sort(), ['kuroda', 'misaki']);
  assert.equal(s.phase, 'revote');
  // 決選では候補以外への票は棄権
  const r2 = E.applyVote(s, [...tie(), { voter: rest[6], target: 'ren' }]);
  assert.equal(r2.kind, 'no_exile');
  assert.equal(r2.ballots.find(b => b.voter === rest[6]).target, null);
  assert.equal(s.phase, 'night');
});

await test('投票：全員棄権なら追放なし', () => {
  const s = E.newGame(3); s.day = 1;
  const r = E.applyVote(s, []);
  assert.equal(r.kind, 'no_exile');
  assert.ok(E.alive(s).length === 9);
});

await test('夜：護衛が襲撃と同じなら誰も死なない／霊媒は前日の追放者を知る', () => {
  const s = E.newGame(4); s.day = 1;
  const wolf = E.IDS.find(id => s.roles[id] === 'wolf');
  const human = E.IDS.find(id => s.roles[id] === 'villager');
  const guard = E.IDS.find(id => s.roles[id] === 'guard');
  const medium = E.IDS.find(id => s.roles[id] === 'medium');
  s.status[wolf] = { state: 'exiled', day: 1 };
  const acts = E.sanitizeNight(s, { attack: human, guard: human, divine: '' }, false, E.makeRng(1));
  const r = E.resolveNight(s, acts, false);
  assert.equal(r.killed, '');
  assert.equal(s.knowledge[guard].guard[0].success, true);
  assert.deepEqual(s.knowledge[medium].medium[0], { day: 1, target: wolf, wolf: true });
});

await test('夜：不正な襲撃先・占い先は正しい対象に置き換わる', () => {
  const s = E.newGame(5); s.day = 1;
  const wolf = E.IDS.find(id => s.roles[id] === 'wolf');
  const seer = E.IDS.find(id => s.roles[id] === 'seer');
  const a = E.sanitizeNight(s, { attack: wolf, divine: seer, guard: 'zzz' }, false, E.makeRng(9));
  assert.notEqual(s.roles[a.attack], 'wolf');
  assert.notEqual(a.divine, seer);
  assert.equal(a.guard, '');
  assert.deepEqual(a.fixed.sort(), ['attack', 'divine', 'guard']);
});

await test('名乗り出：人間側は本当の役職だけ、人狼・狂人は人間側の役職を偽れる', () => {
  const s = E.newGame(6);
  const by = r => E.IDS.find(id => s.roles[id] === r);
  assert.equal(E.canClaim(s, by('villager'), 'medium'), false);
  assert.equal(E.canClaim(s, by('villager'), 'villager'), true);
  assert.equal(E.canClaim(s, by('seer'), 'seer'), true);
  assert.equal(E.canClaim(s, by('seer'), 'medium'), false);
  assert.equal(E.canClaim(s, by('wolf'), 'seer'), true);
  assert.equal(E.canClaim(s, by('madman'), 'medium'), true);
  assert.equal(E.canClaim(s, by('wolf'), 'wolf'), false);
});

await test('探偵の得点：日ごとの点数、2人まで、重複不可', () => {
  const s = E.newGame(7);
  const wolves = E.IDS.filter(id => s.roles[id] === 'wolf');
  const human = E.IDS.find(id => s.roles[id] === 'villager');
  s.day = 1; assert.ok(E.nominate(s, wolves[0]));
  assert.equal(E.nominate(s, wolves[0]), null);
  s.day = 3; assert.ok(E.nominate(s, human));
  assert.equal(E.nominate(s, wolves[1]), null);
  const d = E.detectiveResult(s);
  assert.equal(d.total, 1000 - 600);
  assert.equal(d.result, '一部誤認');
});

// ---------- ダミーで全体を通す ----------
async function playOne(seed, settings = {}) {
  const ai = new AI({ provider: 'dummy', ...settings }, { dummy: makeDummy(seed) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(seed + 100) });
  g.start(seed);
  let guard = 0;
  while (guard++ < 200) {
    const a = g.actions();
    const s = g.s;
    if (a.includes('aftertalk')) break;
    if (a[0] === 'night0') await g.night0();
    else if (a[0] === 'morning') await g.morning();
    else if (a.includes('talk')) { if (s.talks < 3) await g.talk(); else await g.vote(); }
    else if (a[0] === 'vote') await g.vote();
    else if (a[0] === 'night') await g.night();
    else if (a[0] === 'reveal') await g.reveal();
    if (g.error) throw new Error(g.error);
    if (s.day === 1 && s.phase === 'day' && !s.nominations.length) g.nominate('kuroda');
  }
  await g.ask('レンさん、1日目の投票の理由は？');
  return g;
}

await test('ダミーで200ゲームを最後まで通せる（行き詰まらない）', async () => {
  const winners = {};
  let calls = 0, days = 0, maxCalls = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const g = await playOne(seed);
    assert.ok(g.s.revealed, `seed ${seed} が終わらない`);
    winners[g.s.winner] = (winners[g.s.winner] || 0) + 1;
    calls += g.s.usage.calls; days += g.s.day; maxCalls = Math.max(maxCalls, g.s.usage.calls);
  }
  console.log('     勝敗:', winners, ' 平均呼び出し:', (calls / 200).toFixed(1), ' 最大:', maxCalls, ' 平均日数:', (days / 200).toFixed(1));
});

await test('情報の分離：人物ごとの呼び出しに他人の秘密が入らない', async () => {
  for (let seed = 1; seed <= 30; seed++) {
    const g = await playOne(seed);
    const s = g.s;
    for (const c of g.calls) {
      const text = c.messages.map(m => m.content).join('\n');
      if (['summary', 'aftertalk', 'backstage', 'backstage_replay'].includes(c.kind)) continue;
      assert.ok(!text.includes('配役：'), `${c.kind} に配役が入っている`);
      if (c.kind === 'director' || c.kind === 'gm') {
        assert.ok(!text.includes('あなたの役職'), `${c.kind} に役職が入っている`);
        PLAYERS.filter(p => p.relations.includes('知らない')).forEach(p => assert.ok(!text.includes(p.relations), `${c.kind} に人間関係が入っている`));
        continue;
      }
      if (c.kind === 'night_wolves') continue;
      // 人物の呼び出し：本人を特定して、他人の人間関係・役職が入っていないか
      const me = PLAYERS.find(p => text.includes(`あなたは${p.name}（`));
      assert.ok(me, `${c.kind} の本人が分からない`);
      PLAYERS.filter(p => p.id !== me.id && p.relations.includes('知らない')).forEach(p => assert.ok(!text.includes(p.relations), `${me.name}の呼び出しに${p.name}の秘密の人間関係`));
      assert.equal(text.split('あなたの役職').length - 1, 1, '役職が複数入っている');
      if (s.roles[me.id] !== 'wolf') assert.ok(!text.includes('仲間の人狼は'), `${me.name}に人狼の仲間情報`);
      if (s.roles[me.id] !== 'seer') assert.ok(!text.includes('あなたの占い結果'), `${me.name}に占い結果`);
    }
  }
});

await test('ルール：村人は役職を名乗らない／本物の占い師は名乗ったら全結果を公表している', async () => {
  for (let seed = 1; seed <= 100; seed++) {
    const g = await playOne(seed);
    const s = g.s;
    s.claims.forEach(c => {
      const real = s.roles[c.who];
      if (real === 'villager') assert.equal(c.role, 'villager', `${NAME[c.who]}（村人）が${c.role}を名乗った`);
      if (['seer', 'medium', 'guard'].includes(real)) assert.equal(c.role, real);
    });
    const seer = E.IDS.find(id => s.roles[id] === 'seer');
    const claims = s.claims.filter(c => c.who === seer && c.role === 'seer');
    if (claims.length) {
      const last = claims[claims.length - 1];
      // 最後に名乗った時点で知っていた結果は全部入っている
      const knownThen = s.knowledge[seer].seer.filter(k => k.day < last.day);
      knownThen.forEach(k => assert.ok(last.results.some(r => r.target === k.target && r.wolf === k.wolf), `seed ${seed}: 占い結果 ${NAME[k.target]} が公表されていない`));
    }
  }
});

await test('台詞：禁止語と呼び方の誤りが公開ログに残らない', async () => {
  const { BANNED, BANNED_RE, addressOf } = await import('../js/data.js');
  for (let seed = 1; seed <= 100; seed++) {
    const g = await playOne(seed);
    g.s.log.filter(e => e.type === 'speech' && e.tag !== '感想戦' && e.tag !== 'GMの総括' && e.tag !== '種明かし' && e.tag !== 'プロローグ').forEach(e => {
      BANNED.forEach(w => assert.ok(!e.text.includes(w), `禁止語「${w}」: ${e.text}`));
      BANNED_RE.forEach(re => assert.ok(!re.test(e.text), `禁止語 ${re}: ${e.text}`));
      E.IDS.filter(x => x !== e.who && PLAYERS.some(p => p.id === e.who)).forEach(x => {
        ['さん', '君', 'ちゃん', '様'].forEach(suf => {
          const f = NAME[x] + suf;
          if (e.text.includes(f)) assert.equal(f, addressOf(e.who, x), `${NAME[e.who]}が「${f}」と呼んだ`);
        });
      });
    });
  }
});

await test('呼び出し回数：議論の進行役をAIにしたときの増分', async () => {
  let a = 0, b = 0;
  for (let seed = 1; seed <= 30; seed++) {
    a += (await playOne(seed, { director: 'code' })).s.usage.calls;
    b += (await playOne(seed, { director: 'ai' })).s.usage.calls;
  }
  console.log('     進行役=コード 平均', (a / 30).toFixed(1), '回 ／ 進行役=AI 平均', (b / 30).toFixed(1), '回');
});


await test('通信：ヘッダーに日本語などの非ASCII文字を入れない', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../js/ai.js', import.meta.url), 'utf8');
  const m = src.match(/h\['[^']+'\] = '[^']*'/g) || [];
  m.forEach(x => assert.ok(/^[\x20-\x7e]*$/.test(x), `非ASCIIのヘッダー: ${x}`));
});

await test('通信：エラーの種類を見分ける（1日の上限はやり直さない）', async () => {
  const { readError } = await import('../js/ai.js');
  const mk = o => new Response(JSON.stringify(o), { status: 429 });
  assert.equal((await readError(mk({ error: { message: 'Rate limit exceeded: free-models-per-day. Add 10 credits', code: 429 } }))).kind, 'per_day');
  assert.equal((await readError(mk({ error: { message: 'Rate limit exceeded: free-models-per-min.' } }))).kind, 'per_min');
  const p = await readError(mk({ error: { message: 'Provider returned error', metadata: { raw: 'google/gemma is temporarily rate-limited upstream', provider_name: 'Google AI Studio' } } }));
  assert.equal(p.kind, 'other'); assert.equal(p.provider, 'Google AI Studio');
  assert.equal((await readError(new Response('not json', { status: 503 }))).kind, 'other');
});

// ---------- 参加モード ----------
const { HUMAN, LEAVERS, NAME: NM } = await import('../js/data.js');

async function playHuman(seed, { leaver } = {}) {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(seed + 7) });
  const r = E.makeRng(seed + 99);
  g.start(seed, { mode: 'player', name: 'ケン', intro: 'ケンです。会社員です。', leaver });
  let guard = 0;
  const trace = [];
  while (guard++ < 300) {
    const a = g.actions();
    const s = g.s;
    trace.push(a.join('/') + '@' + s.phase);
    if (a.includes('aftertalk')) break;
    if (a[0] === 'human_vote') await g.vote(s.await.dice && r(3) === 0 ? { dice: s.await.dice.slice(0, 3) } : r(10) === 0 ? null : s.await.candidates[r(s.await.candidates.length)]);
    else if (a[0] === 'human_night') {
      const al = E.alive(s).filter(x => x !== HUMAN);
      g.submitNight(r(8) === 0 ? 'nobody' : s.await.suggestion || al[r(al.length)]);
    } else if (a[0] === 'human_last_words') g.lastWords(r(2) ? 'あとは頼んだ。' : '');
    else if (a[0] === 'human_counter') {
      if (r(3) === 0 && E.canClaim(s, HUMAN, s.await.role)) { g.say('私も' + (s.await.role === 'seer' ? '占い師' : '霊媒師') + 'です。', { role: s.await.role, results: [] }); await g.settle(); }
      else await g.checkPass();
    }
    else if (a[0] === 'night0') await g.night0();
    else if (a[0] === 'morning') await g.morning();
    else if (a.includes('talk')) {
      if (g.canSpeak() && r(2)) {
        const t = E.alive(s).filter(x => x !== HUMAN);
        const role = s.roles[HUMAN];
        let claim = null;
        if (role === 'seer' && s.day >= 1 && r(2)) claim = { role: 'seer', results: s.knowledge[HUMAN].seer.map(k => ({ target: k.target, wolf: k.wolf })) };
        g.say(`${NM[t[r(t.length)]]}さん、さっきの発言の根拠は？`, claim);
        await g.settle();
      }
      if (g.actions()[0] === 'human_counter') continue;
      if (s.talks < 2) await g.talk(); else await g.vote();
    } else if (a[0] === 'vote') await g.vote();
    else if (a[0] === 'night') await g.night();
    else if (a[0] === 'reveal') await g.reveal();
    else throw new Error('知らない操作: ' + a.join(','));
    if (g.error) throw new Error(g.error);
  }
  return { g, trace };
}

await test('参加モード：出ていく人は6人から選ばれ、藤堂・ユイ・アヤは必ず残る', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const s = E.newGame(seed, { mode: 'player', name: 'ケン' });
    assert.equal(s.ids.length, 9);
    assert.ok(LEAVERS.includes(s.leaver));
    assert.ok(!s.ids.includes(s.leaver));
    ['todo', 'yui', 'aya', HUMAN].forEach(x => assert.ok(s.ids.includes(x)));
    seen.add(s.leaver);
  }
  assert.equal(seen.size, 6);
});

await test('参加モード：プロローグに自分の自己紹介と出ていく人が入り、ハヤカワは出ない', async () => {
  const { prologueFor } = await import('../js/script.js');
  for (const lv of LEAVERS) {
    const s = E.newGame(1, { mode: 'player', name: 'ケン', intro: 'ケンです。', leaver: lv });
    const L = prologueFor(s);
    assert.ok(L.some(e => e.who === HUMAN && e.text === 'ケンです。'));
    assert.ok(L.some(e => e.who === lv && e.type === 'speech'));
    assert.ok(!L.some(e => e.who === 'hayakawa' || (e.text || '').includes('ハヤカワ')));
    assert.ok(L.some(e => e.who === 'aya' && e.text.includes('脈')));
    // 出ていった人は、確認した後の場面では話さない
    const found = L.findIndex(e => (e.text || '').includes('うつ伏せに倒れていた'));
    assert.ok(!L.slice(found).some(e => e.who === lv));
  }
});

await test('参加モード：人間を自動で動かして300ゲームを最後まで通せる', async () => {
  const roles = {};
  for (let seed = 1; seed <= 300; seed++) {
    const { g } = await playHuman(seed);
    assert.ok(g.s.revealed, `seed ${seed} が終わらない`);
    const r = g.s.roles[HUMAN]; roles[r] = (roles[r] || 0) + 1;
    assert.ok(g.s.log.some(e => e.tag === '舞台裏') && g.s.backstage && g.s.backstage.ended);
  }
  console.log('     人間の役職の内訳:', roles);
});

await test('参加モード：AI の呼び出しに人間の秘密が入らない', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const { g } = await playHuman(seed);
    const s = g.s;
    const hr = s.roles[HUMAN];
    for (const c of g.calls) {
      if (['summary', 'aftertalk', 'backstage', 'backstage_replay'].includes(c.kind)) continue;
      const text = c.messages.map(m => m.content).join('\n');
      assert.ok(!text.includes('配役：'));
      if (c.kind === 'night_wolves') continue; // 人狼の相談は仲間（人間）が人狼だと知ってよい
      if (c.kind === 'gm' || c.kind === 'director') { assert.ok(!text.includes('あなたの役職')); continue; }
      const me = PLAYERS.find(p => text.includes(`あなたは${p.name}（`));
      assert.ok(me, c.kind);
      if (hr === 'wolf' && s.roles[me.id] !== 'wolf') assert.ok(!text.includes('仲間の人狼は'), `${me.name}に人狼の仲間情報`);
      if (hr === 'seer') assert.ok(!text.includes('あなたの占い結果'), `${me.name}に占い結果`);
    }
  }
});

await test('参加モード：人間が名指しされたら巡が止まる', async () => {
  let stopped = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, { mode: 'player', name: 'ミサト' });
    await g.night0(); if (g.s.await) g.submitNight(E.alive(g.s).find(x => x !== HUMAN));
    await g.morning(); await g.talk(); await g.talk();
    if (g.s.named) {
      stopped++;
      const last = g.s.log.filter(e => e.type === 'speech').pop();
      assert.ok(last.text.includes('ミサト'));
    }
  }
  assert.ok(stopped > 0, '一度も名指しされなかった');
});


await test('感想戦：話し手が日本語名や「〇〇さん」で返っても正しい人物になる', async () => {
  const { resolveSpeaker } = await import('../js/game.js');
  const s = E.newGame(3, { mode: 'player', name: 'ケン', leaver: 'ishida' });
  assert.equal(resolveSpeaker('石田', s), 'ishida');
  assert.equal(resolveSpeaker('石田さん', s), 'ishida');
  assert.equal(resolveSpeaker('Ishida', s), 'ishida');
  assert.equal(resolveSpeaker('ユイ', s), 'yui');
  assert.equal(resolveSpeaker('GM', s), 'gm');
  assert.equal(resolveSpeaker('ケン', s), 'gm'); // プレイヤーの台詞は作らせない
  assert.equal(resolveSpeaker('ハヤカワ', E.newGame(1)), 'hayakawa');
});


await test('公開：index.html の版番号が今のファイルと合っている（node tools/stamp.mjs を忘れていない）', async () => {
  const { stamps, render } = await import('../tools/stamp.mjs');
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.equal(html, render(html, stamps()), 'node tools/stamp.mjs を実行してください');
});


await test('感想戦・総括：全員の役職がはっきり書かれた形で渡る', async () => {
  const P = await import('../js/prompts.js');
  const { ROLES } = await import('../js/data.js');
  for (const mode of ['player', 'detective']) {
    const { g } = mode === 'player' ? await playHuman(11) : { g: await playOne(11) };
    const s = g.s;
    for (const m of [P.aftertalkMessages(s, '役職は？', ''), P.summaryMessages(s)]) {
      const text = m.map(x => x.content).join('\n');
      s.ids.forEach(id => assert.ok(text.includes(`■ ${NM[id]}`) && text.includes(`役職は【${ROLES[s.roles[id]]}】`), `${NM[id]}の役職が書かれていない`));
    }
  }
});


await test('偽の占い師（人間の狂人）が名乗ると、GMの対抗確認で本物の占い師（AI）が必ず名乗り出る', async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const base = makeDummy(seed);
    // 本物の占い師が名乗りたがらない AI を想定（作り直しを頼まれても名乗らない）
    const stubborn = async meta => (meta.kind === 'speech' && meta.role === 'seer')
      ? { gesture: '', speech: 'もう少し様子を見たいと思います。', claim: null, memo: '' }
      : base(meta);
    const ai = new AI({ provider: 'dummy' }, { dummy: stubborn });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, { mode: 'player', name: 'ケン' });
    const s = g.s;
    const mad = s.ids.find(x => x !== HUMAN && s.roles[x] === 'madman');
    if (mad) { s.roles[mad] = s.roles[HUMAN]; s.roles[HUMAN] = 'madman'; }
    s.ids.forEach(id => { delete s.knowledge[id].partners; if (s.roles[id] === 'wolf') s.knowledge[id].partners = s.ids.filter(x => x !== id && s.roles[x] === 'wolf'); });
    const seer = s.ids.find(x => s.roles[x] === 'seer');
    await g.night0(); await g.morning();
    assert.ok(g.say('私が占い師です。初夜に黒田さんを占いました。', { role: 'seer', results: [{ target: s.ids.find(x => x !== HUMAN && x !== seer), wolf: true }] }));
    await g.settle();
    // GMの対抗確認で、本物はその場で名乗る
    assert.ok(s.log.some(e => e.type === 'gm' && e.check === 'seer'), 'GMが対抗を確認していない');
    const c = s.claims.find(x => x.who === seer && x.role === 'seer');
    assert.ok(c, `seed ${seed}: 本物の占い師が名乗り出ていない`);
    assert.deepEqual(c.results, s.knowledge[seer].seer.map(k => ({ target: k.target, wolf: k.wolf })));
    const line = s.log.filter(e => e.type === 'speech' && e.who === seer).pop();
    assert.ok(/本物の占い師は(私|僕|俺)/.test(line.text), line.text);
  }
});


await test('人狼・狂人の騙り：記録され、本物が対抗し、偽者の結果は前後で矛盾しない', async () => {
  const st = { games: 0, fakeSeer: 0, fakeMedium: 0, byWolf: 0, byMad: 0, realCounteredSeer: 0, realAliveWhenFakeSeer: 0, fakeReportsLater: 0 };
  for (let seed = 1; seed <= 300; seed++) {
    const g = await playOne(seed);
    const s = g.s; st.games++;
    const fakes = s.claims.filter(c => ['seer', 'medium'].includes(c.role) && s.roles[c.who] !== c.role);
    const fakers = [...new Set(fakes.map(c => c.who + ':' + c.role))];
    for (const key of fakers) {
      const [who, role] = key.split(':');
      st[role === 'seer' ? 'fakeSeer' : 'fakeMedium']++;
      st[s.roles[who] === 'wolf' ? 'byWolf' : 'byMad']++;
      const mine = s.claims.filter(c => c.who === who && c.role === role);
      // 同じ相手について、前後で結果が食い違わない
      const seen = {};
      mine.flatMap(c => c.results).forEach(r => { if (r.target in seen) assert.equal(seen[r.target], r.wolf, `seed ${seed}: ${NAME[who]}の結果が矛盾`); seen[r.target] = r.wolf; });
      if (mine.length > 1) st.fakeReportsLater++;
      if (role === 'seer') {
        const real = s.ids.find(x => s.roles[x] === 'seer');
        const fakeDay = mine[0].day;
        const realAliveNextRound = s.status[real].state === 'alive' || s.status[real].day > fakeDay;
        if (realAliveNextRound) {
          st.realAliveWhenFakeSeer++;
          if (s.claims.some(c => c.who === real && c.role === 'seer')) st.realCounteredSeer++;
        }
      }
    }
    // 村人・役職者が偽ることはない
    s.claims.forEach(c => { if (!['wolf', 'madman'].includes(s.roles[c.who])) assert.ok(c.role === s.roles[c.who]); });
  }
  console.log('     ', JSON.stringify(st));
  assert.ok(st.fakeSeer > 0 && st.fakeMedium > 0 && st.byWolf > 0 && st.fakeReportsLater > 0);
  assert.equal(st.realCounteredSeer, st.realAliveWhenFakeSeer, '偽の占い師に本物が対抗しなかった試合がある');
});


await test('名乗り出の整理：1人だけか、複数が名乗っているかが公開情報に出る', async () => {
  const P = await import('../js/prompts.js');
  const s = E.newGame(4);
  s.day = 1;
  E.recordClaim(s, 'kuroda', { role: 'seer', results: [] });
  assert.ok(P.publicFacts(s).includes('占い師を名乗っているのは黒田だけ'));
  E.recordClaim(s, 'ren', { role: 'seer', results: [] });
  assert.ok(P.publicFacts(s).includes('占い師を名乗ったのは黒田とレンの2人'));
  const m = P.speechMessages(s, 'aya', { topic: 'x' })[0].content;
  assert.ok(m.includes('名乗り出の受け止め方'));
});


await test('台詞の検査：占い・霊媒の結果に根拠を求める発言は作り直しになる', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null });
  g.start(1);
  const vill = g.s.ids.find(x => g.s.roles[x] === 'villager');
  const bad = ['黒田さんはユウトさんが人狼だと占ったと言っていますが、根拠が弱いですね。', '霊媒の結果に証拠はあるんですか？', '根拠のない占いの結果は信じられません。'];
  const ok = ['黒田さんが本物の占い師かどうか、まだ分かりません。同じ役職を名乗る人が出るか見ましょう。', 'ユウトさんの発言の根拠を聞きたいです。'];
  bad.forEach(t => assert.ok(!g.checkSpeech(vill, { speech: t }, {}).ok, t));
  ok.forEach(t => assert.ok(g.checkSpeech(vill, { speech: t }, {}).ok, t));
});


await test('名乗りたがらない占い師もくじのタイミングで、霊媒師は結果が出た日の1巡目に名乗り出る', async () => {
  let medChecked = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const base = makeDummy(seed);
    const shy = async meta => (meta.kind === 'speech' && ['seer', 'medium'].includes(meta.role) && !(meta.claimed || []).length)
      ? { gesture: '', speech: '私はもう少し様子を見ます。', claim: null, memo: '' } : base(meta);
    const ai = new AI({ provider: 'dummy' }, { dummy: shy });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed);
    const s = g.s;
    const seer = s.ids.find(x => s.roles[x] === 'seer');
    const med = s.ids.find(x => s.roles[x] === 'medium');
    await g.night0(); await g.morning(); await g.talk();
    const wolfFirst = s.knowledge[seer].seer.some(x => x.wolf);
    const co = s.secret.plan.seerCO;
    if (wolfFirst || co === 'first') assert.ok(s.claims.some(c => c.who === seer), `seed ${seed}: 占い師が1巡目で名乗らない（${co}）`);
    await g.talk(); await g.talk();
    if (co !== 'late' || wolfFirst) assert.ok(s.claims.some(c => c.who === seer && c.role === 'seer'), `seed ${seed}: 占い師が1日目の3巡目までに名乗らない（${co}）`);
    await g.vote(); if (s.phase === 'revote') await g.vote();
    if (s.phase !== 'night') continue;
    await g.night(); await g.morning();
    if (s.phase !== 'day' || s.status[med].state !== 'alive' || !s.knowledge[med].medium.length) continue;
    await g.talk();
    assert.ok(s.claims.some(c => c.who === med && c.role === 'medium'), `seed ${seed}: 霊媒師が結果の出た日の1巡目に名乗らない`);
    medChecked++;
  }
  assert.ok(medChecked > 5);
});


await test('セオリー：全員の発言の指示に入り、禁止語を含まない。人狼側の作戦は人狼・狂人だけ', async () => {
  const { THEORY, WOLF_THEORY, BANNED, BANNED_RE } = await import('../js/data.js');
  const P = await import('../js/prompts.js');
  [THEORY, WOLF_THEORY].forEach(t => {
    BANNED.forEach(w => assert.ok(!t.includes(w), `禁止語「${w}」`));
    BANNED_RE.forEach(re => assert.ok(!re.test(t), `禁止語 ${re}`));
  });
  const s = E.newGame(2); s.day = 1;
  s.ids.forEach(id => {
    const m = P.speechMessages(s, id, { topic: 'x' })[0].content;
    assert.ok(m.includes('考え方の手がかり'));
    assert.equal(m.includes('人狼側の作戦の手がかり') || m.includes('人狼側（あなた）の作戦'), ['wolf', 'madman'].includes(s.roles[id]), NAME[id]);
  });
});


await test('結果報告：名乗った後の報告では「私は占い師です」と名乗り直さず、表示も報告扱い', async () => {
  let reports = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const g = await playOne(seed);
    const s = g.s;
    const entries = s.log.filter(e => e.type === 'claim');
    entries.forEach((e, i) => {
      const before = entries.slice(0, i).some(x => x.who === e.who && x.role === e.role);
      assert.equal(!!e.report, before, `seed ${seed}: 報告の扱いが違う`);
      if (e.report) {
        reports++;
        const idx = s.log.indexOf(e);
        const line = s.log.slice(0, idx).reverse().find(x => x.type === 'speech' && x.who === e.who);
        assert.ok(!/^(私|俺|僕)(は|が)(占い師|霊媒師)です/.test(line.text), `seed ${seed}: 名乗り直している「${line.text}」`);
      }
    });
  }
  assert.ok(reports > 50);
});


await test('舞台裏：種明かしは初回プレイのときだけ1回。退場したらリアルタイムで話せ、本編のAIには漏れない', async () => {
  let died = 0, survived = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { g } = await playHuman(seed);
    if (g.bsRunning) await g.bsRunning;
    const s = g.s;
    const explain = s.log.filter(e => /種明かしをいたしましょう/.test(e.text || ''));
    assert.equal(explain.length, 1, `seed ${seed}`);
    if (s.backstage.joined) {
      died++;
      // 退場した時点で舞台裏に入り、そこで種明かし
      const j = s.log.findIndex(e => /種明かしをいたしましょう/.test(e.text || ''));
      assert.equal(s.log[j].type, 'backstage');
      assert.ok(s.log.some((e, i) => i > j && e.type === 'backstage' && e.who !== 'gm' && e.who !== 'narr'), '舞台裏の反応がない');
    } else survived++;
    // 舞台裏の台詞は本編の AI 呼び出しに入らない
    const bsTexts = s.log.filter(e => e.type === 'backstage' && e.who !== 'narr').map(e => e.text.slice(0, 20));
    for (const c of g.calls) {
      if (['summary', 'aftertalk', 'backstage', 'backstage_replay'].includes(c.kind)) continue;
      const text = c.messages.map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('\n');
      bsTexts.forEach(t => assert.ok(!text.includes(t), `${c.kind} に舞台裏の台詞`));
      assert.ok(!text.includes('俳優でございます'), `${c.kind} に種明かし`);
    }
  }
  assert.ok(died > 3 && survived > 3, `${died}/${survived}`);
});

await test('舞台裏：退場中にプレイヤーが話すと、退場した人が答える（本編の途中でも）', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, { mode: 'player', name: 'ケン', intro: 'ケンです。', leaver: 'ren' });
    await g.night0(); await g.morning();
    // プレイヤーを追放した形にして舞台裏へ
    g.s.status[HUMAN] = { state: 'exiled', day: 1 };
    g.enterBackstage();
    assert.ok(g.bsLive());
    assert.ok(g.backstageSay('レンさん、出番お疲れさま'));
    await g.bsRunning;
    const last = g.s.log.filter(e => e.type === 'backstage').slice(-3);
    assert.ok(last.some(e => e.who === 'ren'), '退場者が答えていない');
    assert.ok(g.s.log.filter(e => e.type === 'backstage').every(e => ['gm', 'narr', HUMAN, 'ren'].includes(e.who)));
    const c = g.calls.filter(x => x.kind === 'backstage').pop();
    assert.ok(c.messages[1].content.includes('ケンさん「レンさん、出番お疲れさま」'));
    // 次の発言の指示には入らない
    const m = (await import('../js/prompts.js')).speechMessages(g.s, E.alive(g.s).find(x => x !== HUMAN), { topic: 'x' }).map(x => x.content).join('');
    assert.ok(!m.includes('出番お疲れさま'));
    return;
  }
});

await test('舞台裏を見る：退場していた人だけが、その時点より後に差し込まれ、表示を切り替えられる', async () => {
  for (const mode of ['detective', 'player']) {
    for (let seed = 1; seed <= 15; seed++) {
      const { g } = mode === 'player' ? await playHuman(seed) : { g: await playOne(seed) };
      if (g.bsRunning) await g.bsRunning;
      const s = g.s;
      const before = s.log.length;
      await g.replayBackstage();
      const ins = s.log.map((e, i) => ({ e, i })).filter(x => x.e.replay);
      assert.ok(ins.length > 0, `${mode} ${seed}: 差し込みがない`);
      assert.equal(s.log.length, before + ins.length);
      ins.forEach(({ e, i }) => {
        assert.ok(!e.text.includes('範囲外'));
        if (e.who === (s.leaver || 'hayakawa')) return;
        const st = s.status[e.who];
        assert.ok(st.state !== 'alive', '生きている人が舞台裏で話している');
        // 追放された日なら、退場のあとに差し込まれている
        if (st.state === 'exiled' && st.day === e.day) assert.ok(s.log.slice(0, i).some(x => x.exit === e.who), '退場の前に話している');
        assert.ok(st.day <= e.day, '退場より前の日に話している');
        if (s.backstage && s.backstage.joinIndex != null) assert.ok(i < s.backstage.joinIndex, 'リアルタイムの舞台裏と重なっている');
      });
      g.toggleBackstage(); assert.equal(s.bsHide, true); g.toggleBackstage();
    }
  }
});

await test('舞台裏：初回プレイでなければ種明かしはしない', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(3) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(3) });
  g.firstTime = false;
  g.start(3, {});
  let guard = 0;
  while (guard++ < 200 && !g.s.revealed) { const a = g.actions(); if (a[0] === 'night0') await g.night0(); else if (a[0] === 'morning') await g.morning(); else if (a.includes('talk')) { if (g.s.talks < 2) await g.talk(); else await g.vote(); } else if (a[0] === 'vote') await g.vote(); else if (a[0] === 'night') await g.night(); else if (a[0] === 'reveal') await g.reveal(); else break; }
  assert.ok(g.s.revealed);
  assert.ok(!g.s.log.some(e => /種明かしをいたしましょう/.test(e.text || '')));
  assert.ok(g.s.log.some(e => /ご存じのとおり/.test(e.text || '')));
});

await test('表情：発言には必ず7種類のどれかが付き、仕草からも推測できる。全員の似顔絵が描ける', async () => {
  const { FACES, faceFromGesture, portraitSVG } = await import('../js/portraits.js');
  const { g } = await playHuman(4);
  g.s.log.filter(e => e.type === 'speech' && e.face).forEach(e => assert.ok(FACES.includes(e.face), e.face));
  assert.ok(g.s.log.filter(e => e.type === 'speech' && e.tag !== 'プロローグ' && e.who !== HUMAN).every(e => FACES.includes(e.face)));
  assert.equal(faceFromGesture('腕を組んで'), 'thinking');
  assert.equal(faceFromGesture('目を見開いて'), 'surprised');
  assert.equal(faceFromGesture('静かに'), 'normal');
  [...PLAYERS.map(p => p.id), 'hayakawa', 'gm', 'you'].forEach(id => FACES.forEach(f => {
    const svg = portraitSVG(id, f, { label: 'ケン' });
    assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>') && !svg.includes('undefined') && !svg.includes('NaN'), `${id} ${f}`);
  }));
});


await test('GMの投票の促し：生きている人数×1人あたりの回数に達してから', async () => {
  for (const [per, minSpeeches] of [['2', 18], ['3', 27]]) {
    const ai = new AI({ provider: 'dummy', nudgeAfter: per, speakersPerRound: 4 }, { dummy: makeDummy(3) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(3) });
    g.start(3); await g.night0(); await g.morning();
    let firstNudgeAt = null;
    for (let i = 0; i < 12 && firstNudgeAt == null; i++) {
      await g.talk();
      const today = g.s.log.filter(e => e.day === 1);
      const idx = today.findIndex(e => e.type === 'gm' && /投票に移られて|投票のお時間|紙とペン|投票へ進まれて/.test(e.text));
      if (idx >= 0) firstNudgeAt = today.slice(0, idx).filter(e => e.type === 'speech').length;
    }
    assert.ok(firstNudgeAt >= minSpeeches, `nudgeAfter=${per}: ${firstNudgeAt}発言で促した`);
  }
});


await test('ルールの誤解：人狼と狂人が互いを知っている前提の台詞は作り直し、訂正する台詞は通す', async () => {
  const { misreadsMadman } = await import('../js/game.js');
  const { RULE_POINTS } = await import('../js/data.js');
  const P = await import('../js/prompts.js');
  ['人狼と狂人が組んで、占い師を偽っているんでしょう。', '狂人は人狼を知っているから、かばったんですよ。', '人狼は狂人と口裏を合わせているはずです。', '狂人は人狼が誰かを知っているはずだ。']
    .forEach(t => assert.ok(misreadsMadman(t), t));
  ['人狼と狂人はお互いを知らないはずです。', '狂人は人狼が誰か知らないので、当てずっぽうですね。', 'レンさんは人狼だと思います。', '狂人が偽っているなら、追放しても人狼は減りません。']
    .forEach(t => assert.ok(!misreadsMadman(t), t));
  const s = E.newGame(1); s.day = 1;
  assert.ok(P.speechMessages(s, 'aya', { topic: 'x' })[0].content.includes(RULE_POINTS));
});


await test('人狼側の作戦：先に名乗る偽者のくじ（占い師30%、狂人と人狼が半々）', () => {
  const cnt = { mad: 0, wolf: 0, none: 0, med: 0 };
  for (let seed = 1; seed <= 1000; seed++) {
    const s = E.newGame(seed);
    const p = s.secret.plan;
    cnt[!p.seerFaker ? 'none' : s.roles[p.seerFaker] === 'madman' ? 'mad' : 'wolf']++;
    if (p.mediumFaker) { cnt.med++; assert.notEqual(p.mediumFaker, p.seerFaker); assert.ok(['wolf', 'madman'].includes(s.roles[p.mediumFaker])); }
  }
  console.log('      くじ（1000回）', cnt);
  assert.ok(cnt.none > 640 && cnt.none < 760 && cnt.mad > 100 && cnt.mad < 200 && cnt.wolf > 100 && cnt.wolf < 200 && cnt.med > 50 && cnt.med < 150);
});

await test('先に名乗る作戦：偽者が本物より先に名乗り、本物がすぐ対抗する', async () => {
  let n = 0, beforeReal = 0;
  for (let seed = 1; seed <= 400 && n < 30; seed++) {
    const s0 = E.newGame(seed);
    if (!s0.secret.plan.seerFaker || s0.secret.plan.seerTiming !== 'first') continue;
    const base = makeDummy(seed);
    // 本物の占い師も偽者も、自分からは名乗りたがらない AI を想定
    const shy = async meta => (meta.kind === 'speech' && ['seer', 'wolf', 'madman'].includes(meta.role) && !(meta.claimed || []).length) ? { speech: '様子を見ます。', claim: null, memo: '' } : base(meta);
    const ai = new AI({ provider: 'dummy' }, { dummy: shy });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed);
    const s = g.s, f = s.secret.plan.seerFaker, real = s.ids.find(x => s.roles[x] === 'seer');
    await g.night0(); await g.morning(); await g.talk();
    const fc = s.claims.find(c => c.who === f && c.role === 'seer');
    assert.ok(fc, `seed ${seed}: 先に名乗る担当が1巡目で名乗らない`);
    const rc0 = s.claims.find(c => c.who === real);
    const realHasWolf = s.knowledge[real].seer.some(x => x.wolf) || s.secret.plan.seerCO === 'first'; // 本物も1巡目で名乗る場合は除く
    if (realHasWolf || !rc0 || s.claims.indexOf(rc0) > s.claims.indexOf(fc)) beforeReal++;
    await g.talk();
    assert.ok(s.claims.some(c => c.who === real && c.role === 'seer'), `seed ${seed}: 本物が対抗しない`);
    n++;
  }
  assert.ok(n >= 20 && beforeReal === n, `${beforeReal}/${n}`);
});


await test('あなただけの表示：初夜に役職、毎朝の結果が物語に出て、AI の呼び出しには入らない', async () => {
  const { ROLES } = await import('../js/data.js');
  for (let seed = 1; seed <= 60; seed++) {
    const { g } = await playHuman(seed);
    const s = g.s;
    const priv = s.log.filter(e => e.type === 'private');
    assert.ok(priv[0] && priv[0].role === s.roles[HUMAN] && priv[0].tag === '初夜');
    if (s.roles[HUMAN] === 'seer') assert.ok(priv.some(e => e.text.startsWith('占いの結果')));
    for (const c of g.calls) {
      if (['summary', 'aftertalk', 'backstage', 'backstage_replay'].includes(c.kind)) continue;
      const text = c.messages.map(m => m.content).join('\n');
      priv.forEach(e => e.text.split('\n').forEach(line => assert.ok(!text.includes(line), `${c.kind} に「${line}」が入っている`)));
    }
  }
});


await test('結果の言い直し：名乗った本人以外が結果を繰り返すと作り直し、仮定の推理は通す', async () => {
  const { echoedResults } = await import('../js/game.js');
  const s = E.newGame(1); s.day = 2;
  E.recordClaim(s, 'kuroda', { role: 'seer', results: [{ target: 'ren', wolf: false }, { target: 'aya', wolf: true }] });
  ['レンさんは人狼ではなかったんですね。', 'アヤさんが人狼だったなんて……。', 'つまりレンさんは人狼じゃなかった、と。'].forEach(t => assert.ok(echoedResults(s, 'misaki', t).length, t));
  ['レンさんが人狼ではなかったなら、残りは誰でしょう。', 'もしアヤさんが人狼だったとすると、ユウトさんが怪しいです。', '黒田さんの結果を信じて、次はユウトさんを見ましょう。'].forEach(t => assert.ok(!echoedResults(s, 'misaki', t).length, t));
  assert.equal(echoedResults(s, 'kuroda', 'レンさんは人狼ではなかった。').length, 0, '名乗った本人は言ってよい');
  // 直らなければ、その一文だけ外す
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null }); g.s = s;
  const v = g.checkSpeech('misaki', { speech: 'レンさんは人狼ではなかったんですね。じゃあ次はユウトさんの話を聞きたいな。' }, {});
  assert.ok(!v.ok);
  const f = g.autoFix('misaki', {}, v);
  assert.equal(f.speech, 'じゃあ次はユウトさんの話を聞きたいな。');
});


await test('ルールから言えること：占い師2人の結果の組み合わせ、襲われた人、狩人の守りを公開情報に出す', async () => {
  const P = await import('../js/prompts.js');
  const s = E.newGame(1, { mode: 'player', name: 'ケン', leaver: 'ishida' });
  s.day = 3;
  E.recordClaim(s, 'kuroda', { role: 'seer', results: [{ target: 'ren', wolf: false }, { target: 'yuto', wolf: true }] });
  E.recordClaim(s, 'tachibana', { role: 'seer', results: [{ target: 'ren', wolf: false }, { target: 'yuto', wolf: false }] });
  E.recordClaim(s, HUMAN, { role: 'guard', results: [{ target: 'misaki', guarded: true }] });
  s.status.aya = { state: 'killed', day: 3 };
  const t = P.publicFacts(s);
  assert.ok(t.includes('レン：占い師を名乗る黒田と橘が、どちらも「人狼ではなかった」と言っている。どちらが本物でもレンは人狼ではない'));
  assert.ok(t.includes('ユウト：占い師を名乗る人の結果が割れている'));
  assert.ok(t.includes('3日目の朝に襲われたアヤは、人狼ではない'));
  assert.ok(t.includes('2日目の朝は誰も死ななかった。人狼は毎夜必ず誰かを襲う'));
  assert.ok(t.includes('狩人を名乗るケンは、ミサキを守って襲撃を防いだと言っている（実際に2日目の朝は誰も死んでいない）。その狩人が本物なら、ミサキは人狼に狙われた人なので人狼ではない'));
  assert.ok(t.includes('ミサキを守って襲撃を防いだ'));
  const m = P.speechMessages(s, 'ren', { topic: 'x' })[0].content;
  assert.ok(m.includes('人狼は仲間の人狼を襲えない') && m.includes('必ず1人を襲う') && m.includes('結果の組み合わせ') && m.includes('狩人の守り'));
  // 誰も死ななかった朝がないのに「守り切った」と言えば矛盾として出る
  const s2 = E.newGame(1, { mode: 'player', name: 'ケン', leaver: 'ishida' }); s2.day = 2; s2.status.aya = { state: 'killed', day: 2 };
  E.recordClaim(s2, HUMAN, { role: 'guard', results: [{ target: 'misaki', guarded: true }] });
  assert.ok(P.publicFacts(s2).includes('ケンの話には矛盾がある'));
});

await test('本物の狩人（AI）が名乗ると、守り切った記録が自動で付く', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null }); g.start(2);
  const s = g.s, gd = s.ids.find(x => s.roles[x] === 'guard');
  s.knowledge[gd].guard.push({ day: 1, target: 'misaki' === gd ? 'ren' : 'misaki', success: true });
  const v = g.checkSpeech(gd, { speech: '私が狩人です。', claim: { role: 'guard', results: [] } }, {});
  assert.deepEqual(v.claim.results, [{ target: 'misaki' === gd ? 'ren' : 'misaki', guarded: true }]);
});


await test('GMにみんなの前で確認：プレイヤーも AI も聞け、答えは公開の記録に入って AI に伝わる', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(2) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(2) });
  g.start(2, { mode: 'player', name: 'ケン' });
  await g.night0(); if (g.s.await) g.submitNight(E.alive(g.s).find(x => x !== HUMAN)); await g.morning();
  await g.askPublic('人狼は毎晩必ず誰かを襲うのですか？');
  const ans = g.s.log.filter(e => e.type === 'gm' && e.ruling);
  assert.equal(ans.length, 1);
  const other = E.alive(g.s).find(x => x !== HUMAN);
  const m = P.speechMessages(g.s, other, { topic: 'x' })[1].content;
  assert.ok(m.includes(ans[0].text), 'GMの答えが AI に伝わっていない');
  assert.ok(m.includes('GM、皆の前でルールを確認させてください'));
  // AI の人物が askGM を出すと GM が答える（1巡に1回まで）
  let asked = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { g: h } = await playHuman(seed);
    const per = {};
    h.s.log.filter(e => e.ruling).forEach(e => { per[e.day + '-' + e.tag] = (per[e.day + '-' + e.tag] || 0) + 1; asked++; });
  }
  assert.ok(asked > 0, 'AI が一度も GM に確認しなかった');
});


await test('提案への反応：プレイヤーが提案すると、次の巡の最初の2人がそれに賛否を答える論点になる', async () => {
  const { proposalKind, namesExileTarget } = await import('../js/game.js');
  const nm = ['石田', '藤堂', 'ちけ', 'ユウト'];
  ['ちけを追放して占い師の真偽と結果を確かめる', '今日はユウトさんに投票しよう', '私から見たら石田さん追放一択です', '追放先はユウトさんにしませんか'].forEach(x => assert.ok(namesExileTarget(x, nm), x));
  ['今日はサイコロで投票する', '占い師の藤堂さんと石田さんは残して、まだ何も分かっていない人から投票しよう', '今夜の占い先は藤堂さんに一任する', '石田さん以外から投票先を選ぼう'].forEach(x => assert.ok(!namesExileTarget(x, nm), x));
  ['占い師以外は、全員が投票先を先に言ってから議論しませんか？', '今日は黙っている人から順番に話すのはどうかな。', '作戦なんだけど、名乗っていない人の中から選ぼう。'].forEach(t => assert.equal(proposalKind(t), 'proposal', t));
  assert.equal(proposalKind('みんなはレンさんのことどう思う？'), 'question');
  assert.equal(proposalKind('レンさんが怪しいと思います。'), '');
  assert.equal(proposalKind('ユウトさん、私はグレーを対象とした投票を提案してたんですよ。つまり今日の投票対象ではない前提で占わせたい。'), '');
  assert.equal(proposalKind('さっきの提案は取り下げます。'), '');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1, { mode: 'player', name: 'ケン' });
  await g.night0(); if (g.s.await) g.submitNight(E.alive(g.s).find(x => x !== HUMAN)); await g.morning();
  await g.talk(); await g.talk();
  g.s.pending = null;
  g.say('提案なんだけど、今日は名乗っていない人の中から投票先を選びませんか？');
  const plan = g.codePlan(4, {}, false);
  assert.ok(plan[0].topic.includes('相談中の提案（ケンさん「') && plan[1].topic.includes('相談中の提案（ケンさん「'), JSON.stringify(plan.map(p => p.topic)));
  assert.ok(!plan[2].topic.includes('提案'));
});

await test('提案：決着まで上書きしない・6人で立ち消え・まとめ役は誰かも決まる', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1, {});
  const s = g.s; s.day = 1; s.phase = 'day';
  const [a, b, c, d, e2, f, h] = s.ids;
  g.trackProposal(a, { proposal: 'まとめ役を決めて進めよう' }, '', 't');
  g.trackProposal(b, { proposal: '今日はサイコロで投票する' }, '', 't');
  assert.equal(s.pending.text, 'まとめ役を決めて進めよう', '上書きされた');
  // 賛否を言っていない人に聞き続ける
  const plan = g.codePlan(4, {}, false);
  assert.ok(plan.filter(x => x.topic.includes('相談中の提案')).length >= 1);
  g.trackProposal(c, { agree: true }, '', 't');
  g.trackProposal(d, { agree: true }, '', 't');
  const r = s.rules.find(x => x.text === 'まとめ役を決めて進めよう');
  assert.ok(r && r.lead === a && s.lead.id === a);
  assert.ok(P.publicFacts(s).includes(`まとめ役：${NM[a]}`));
  // 候補を絞る頃にはまとめ役が整理する
  s.talks = 9;
  const p2 = g.codePlan(4, {}, false);
  if (g.talkProgress() >= 0.75) assert.equal(p2[0].id, a);
  // 立ち消え
  g.trackProposal(b, { proposal: '占い師を名乗る人の結果を比べてから決める' }, '', 't');
  [c, d, e2, f, h, a].forEach(x => g.trackProposal(x, {}, '', 't'));
  g.trackProposal(c, {}, '', 't');
  assert.ok(s.log.some(x => x.type === 'rule' && x.fizzled));
  assert.equal(s.pending, null);
});


await test('通信：返事の長さの上限を必ず付け、同時実行分の 402 を見分ける', async () => {
  const { maxTokens, readError } = await import('../js/ai.js');
  ['speech', 'vote', 'night_wolves', 'gm', 'summary', 'greetings', 'aftertalk', 'director'].forEach(k => assert.ok(maxTokens(k) >= 3000 && maxTokens(k) <= (k === 'summary' ? 9000 : 5000), k));
  const src = (await import('node:fs')).readFileSync(new URL('../js/ai.js', import.meta.url), 'utf8');
  assert.ok(src.includes('max_tokens: maxTokens(kind)'));
  const e = await readError(new Response(JSON.stringify({ error: { message: 'This request would exceed your available credits given your current in-flight requests.' } }), { status: 402 }));
  assert.equal(e.kind, 'inflight');
});


await test('費用：Claude では共通部分にキャッシュの目印が付き、全員・全種類で同じ文章になる。他のモデルでは目印を消す', async () => {
  const { prepareMessages, LIGHT_KINDS, AI: AIc } = await import('../js/ai.js');
  const P = await import('../js/prompts.js');
  const s = E.newGame(5, { mode: 'player', name: 'ケン' }); s.day = 1;
  const ids = s.ids.filter(x => x !== HUMAN);
  const wolves = ids.filter(x => s.roles[x] === 'wolf');
  const list = [P.speechMessages(s, ids[0], { topic: 'a' }), P.speechMessages(s, ids[1], { topic: 'b' }), P.voteMessages(s, ids[2]), P.wolfMessages(s, wolves, false)];
  const blocks = list.map(m => prepareMessages(m, 'anthropic/claude-sonnet-5.5')[0].content);
  blocks.forEach(b => { assert.ok(Array.isArray(b) && b[0].cache_control && !b[1].cache_control); assert.ok(b[0].text.length > 2000); });
  blocks.forEach(b => assert.equal(b[0].text, blocks[0][0].text, '共通部分が呼び出しごとに違う'));
  const plain = prepareMessages(list[0], 'google/gemini-2.5-flash')[0].content;
  assert.ok(typeof plain === 'string' && !plain.includes('<<<CACHE>>>'));
  // Gemini など：system は全員・全種類で同じ共通部分だけ。一人ずつの部分は最初の user の先頭へ
  const gem = list.map(m => prepareMessages(m, 'google/gemini-3.7-flash'));
  gem.forEach((g, i) => {
    assert.equal(g[0].role, 'system');
    assert.equal(g[0].content, gem[0][0].content, 'system が呼び出しごとに違う');
    assert.ok(!g.some(m => String(m.content).includes('<<<CACHE>>>')));
    assert.equal(g[1].role, 'user');
    const tail = list[i][0].content.split('<<<CACHE>>>')[1].trim();
    assert.ok(g[1].content.startsWith(tail.slice(0, 50)) && g[1].content.includes(list[i][1].content.slice(0, 50)));
  });
  assert.equal(gem[0][0].content, blocks[0][0].text.trimEnd());
  // 軽い用事は lightModel に回る
  const ai = new AIc({ provider: 'openrouter', model: 'anthropic/claude-sonnet-5.5', lightModel: 'anthropic/claude-haiku-5.5' });
  assert.equal(ai.endpoint('vote').model, 'anthropic/claude-haiku-5.5');
  assert.equal(ai.endpoint('speech').model, 'anthropic/claude-sonnet-5.5');
  assert.ok(LIGHT_KINDS.includes('night_wolves'));
});


await test('通信：モデル名の空白を取り除き、メインが空なら軽い用事のモデルを使い、両方空なら送らない', async () => {
  const { AI: AIc } = await import('../js/ai.js');
  assert.equal(new AIc({ provider: 'openrouter', model: ' deepseek/deepseek-v4-flash ' }).endpoint('speech').model, 'deepseek/deepseek-v4-flash');
  assert.equal(new AIc({ provider: 'openrouter', model: '', lightModel: 'anthropic/claude-haiku-5.5' }).endpoint('speech').model, 'anthropic/claude-haiku-5.5');
  const ai = new AIc({ provider: 'openrouter', model: '', lightModel: '' });
  await assert.rejects(() => ai.raw('speech', [{ role: 'user', content: 'x' }], {}), /モデルが選ばれていません/);
});


await test('名乗り出の一覧：報告のたびに増えた結果を重複なしでまとめる', async () => {
  const P = await import('../js/prompts.js');
  const s = E.newGame(1); s.day = 1;
  E.recordClaim(s, 'kuroda', { role: 'seer', results: [{ target: 'ren', wolf: false }] });
  s.day = 2; E.recordClaim(s, 'kuroda', { role: 'seer', results: [{ target: 'ren', wolf: false }, { target: 'aya', wolf: true }] });
  s.day = 3; E.recordClaim(s, 'kuroda', { role: 'seer', results: [{ target: 'ren', wolf: false }, { target: 'aya', wolf: true }, { target: 'yui', wolf: false }] });
  const m = E.mergedClaims(s);
  assert.equal(m.length, 1);
  assert.deepEqual(m[0].results.map(r => r.target), ['ren', 'aya', 'yui']);
  assert.equal(m[0].day, 1); assert.equal(m[0].lastDay, 3);
  const t = P.publicFacts(s);
  assert.equal(t.split('黒田が「占い師」だと名乗った').length - 1, 1);
  assert.equal(t.split('レンは人狼ではなかった').length - 1, 1, t);
});


await test('考える量：台詞と軽い用事で別々に効く', async () => {
  const { AI: AIc } = await import('../js/ai.js');
  const sent = [];
  globalThis.fetch = async (url, o) => { sent.push(JSON.parse(o.body)); return new Response(JSON.stringify({ choices: [{ message: { content: '{"target":"ren"}' } }], usage: {} }), { status: 200 }); };
  globalThis.location = { origin: 'http://x', pathname: '/' };
  const ai = new AIc({ provider: 'custom', customUrl: 'https://openrouter.ai/api/v1/chat/completions', customKey: 'k', model: 'm', reasoning: 'auto', reasoningLight: 'low' });
  await ai.raw('speech', [{ role: 'user', content: 'x' }], {});
  await ai.raw('vote', [{ role: 'user', content: 'x' }], {});
  assert.equal(sent[0].reasoning, undefined);
  assert.deepEqual(sent[1].reasoning, { effort: 'low' });
});


const _P2 = await import('../js/prompts.js');
function P2() { return _P2; }
function makeHumanWolf(g) {
  const s = g.s;
  const o = s.ids.find(x => x !== HUMAN && s.roles[x] === 'wolf');
  if (s.roles[HUMAN] !== 'wolf') { s.roles[o] = s.roles[HUMAN]; s.roles[HUMAN] = 'wolf'; }
  s.ids.forEach(id => { delete s.knowledge[id].partners; if (s.roles[id] === 'wolf') s.knowledge[id].partners = s.ids.filter(x => x !== id && s.roles[x] === 'wolf'); });
  s.secret.plan = E.fakePlan(E.makeRng(1), s.ids, s.roles);
  return s.ids.find(x => x !== HUMAN && s.roles[x] === 'wolf');
}

await test('人狼の相談：初夜の顔合わせで仲間と話し、作戦が仲間の担当に反映される', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(3) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(3) });
  g.start(3, { mode: 'player', name: 'ケン' });
  const partner = makeHumanWolf(g);
  const s = g.s;
  await g.night0();
  assert.equal(s.await && s.await.act, 'meeting');
  assert.ok(s.log.some(e => e.type === 'wolfchat' && e.who === partner), '仲間が話しかけてこない');
  assert.equal(s.secret.plan.seerFaker, partner, '仲間の「占い師を名乗ろうか」が作戦に入っていない');
  await g.whisper('いや、私が占い師を偽るよ。あなたは私を信じるふりをして。');
  assert.equal(s.secret.plan.seerFaker, '', '仲間が偽るのをやめていない');
  assert.ok(s.secret.wolfChat.length >= 3);
  g.endMeeting();
  assert.ok(s.pendingNight && !s.await);
  await g.morning();
  assert.equal(s.phase, 'day');
  // 昼の仲間の指示に相談の記録が入り、他の人の指示には入らない
  const pm = P2().speechMessages(s, partner, { topic: 'x' }).map(m => m.content).join('\n');
  assert.ok(pm.includes('私が占い師を偽るよ'));
  s.ids.filter(x => x !== HUMAN && x !== partner).forEach(x => {
    const m = P2().speechMessages(s, x, { topic: 'x' }).map(m => m.content).join('\n');
    assert.ok(!m.includes('私が占い師を偽るよ') && !m.includes('ひそひそ'), `${NAME[x]}に人狼の相談が漏れた`);
  });
});

await test('人狼の相談：夜にささやくと仲間が答えて提案を更新し、他の AI の呼び出しには一切入らない', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, { mode: 'player', name: 'ケン' });
    const partner = makeHumanWolf(g);
    const s = g.s;
    await g.night0(); if (s.await) g.endMeeting();
    await g.morning(); await g.talk();
    await g.vote(s.ids.find(x => x !== HUMAN && x !== partner && s.status[x].state === 'alive'));
    if (s.phase === 'revote') await g.vote(s.runoff.find(x => x !== HUMAN) || null);
    if (s.await && s.await.kind === 'last_words') g.lastWords('');
    if (s.phase !== 'night' || s.status[HUMAN].state !== 'alive' || s.status[partner].state !== 'alive') continue;
    await g.night();
    assert.equal(s.await.act, 'attack');
    const secret = `秘密の作戦${seed}：明日は黙っていよう`;
    await g.whisper(secret);
    assert.ok(s.await.suggestion, '提案がない');
    g.submitNight(s.await.suggestion);
    await g.morning();
    for (const c of g.calls) {
      if (['summary', 'aftertalk', 'backstage', 'backstage_replay'].includes(c.kind)) continue;
      const text = c.messages.map(m => m.content).join('\n');
      const me = PLAYERS.find(p => text.includes(`あなたは${p.name}（`));
      if (me && me.id === partner) continue;
      assert.ok(!text.includes(secret), `${c.kind}${me ? '（' + me.name + '）' : ''} に人狼の相談が漏れた`);
    }
  }
});


await test('あなた視点：本物・偽者・村人・人狼それぞれの立場から確実に言えることを本人だけに渡す', async () => {
  const P = await import('../js/prompts.js');
  const s = E.newGame(9);
  const by = r => s.ids.filter(x => s.roles[x] === r);
  const seer = by('seer')[0], mad = by('madman')[0], [w1, w2] = by('wolf'), v = by('villager')[0];
  s.day = 1;
  s.knowledge[seer].seer.push({ day: 0, target: v, wolf: false });
  E.recordClaim(s, seer, { role: 'seer', results: [{ target: v, wolf: false }] });
  E.recordClaim(s, mad, { role: 'seer', results: [{ target: v, wolf: true }, { target: w1, wolf: false }] });
  const real = P.viewpoint(s, seer).join('\n');
  assert.ok(real.includes(`${NAME[mad]}は占い師を名乗っているが、本物はあなたなので、あなた視点で${NAME[mad]}は偽者＝人狼か狂人`));
  assert.ok(real.includes(`${NAME[mad]}は${NAME[v]}を「人狼だった」と言ったが、あなたの占いでは逆なので、その結果は嘘`));
  assert.ok(real.includes('あなた視点の人狼の候補') && real.includes(`${NAME[mad]}（偽者）`) && !real.includes(`候補（生きている人から、あなたと、あなたが人間だと占った人を除く）：${NAME[v]}`));
  const fake = P.viewpoint(s, mad).join('\n');
  assert.ok(fake.includes(`あなたは占い師を偽っている。本物として振る舞うなら、${NAME[seer]}を「偽者＝人狼か狂人」だと言い張るのが筋`));
  const vil = P.viewpoint(s, v).join('\n');
  assert.ok(vil.includes(`${NAME[mad]}はあなたを「人狼だった」と言ったが、あなたは人狼ではないので、あなた視点で${NAME[mad]}は確実に偽者`));
  const wolf = P.viewpoint(s, w1).join('\n');
  assert.ok(wolf.includes(`${NAME[mad]}はあなたを「人狼ではない」と言った。あなたは人狼なので`));
  // 本人の指示にだけ入る
  assert.ok(P.speechMessages(s, seer, { topic: 'x' })[0].content.includes('あなた視点で確実に言えること'));
  assert.ok(!P.speechMessages(s, w2, { topic: 'x' })[0].content.includes('あなたの占いでは逆'));
});


await test('通信：キーの利用上限による 402 を見分ける', async () => {
  const { readError } = await import('../js/ai.js');
  const e = await readError(new Response(JSON.stringify({ error: { message: 'This request requires more credits, or fewer max_tokens. You requested up to 3000 tokens, but can only afford 801.' } }), { status: 402 }));
  assert.equal(e.kind, 'keylimit');
});


await test('人狼の手がかり：襲撃の失敗から狩人の守り先が分かり、占い師の状況と狩人を考える視点が夜の相談に入る', async () => {
  const P = await import('../js/prompts.js');
  const s = E.newGame(4); s.day = 2;
  const wolves = s.ids.filter(x => s.roles[x] === 'wolf');
  const [a, b] = s.ids.filter(x => s.roles[x] !== 'wolf');
  s.secret.nights.push({ day: 1, attack: a, guard: a, divine: '', killed: '' });
  E.recordClaim(s, a, { role: 'seer', results: [] });
  E.recordClaim(s, b, { role: 'seer', results: [] });
  const m = P.wolfMessages(s, wolves, false)[0].content;
  assert.ok(m.includes(`1日目の夜：${NAME[a]}を襲ったが、狩人に守られて失敗した。→その夜、狩人は${NAME[a]}を守っていた`));
  assert.ok(m.includes('片方を襲うと、襲われた方が本物、残った方が偽者だと人間側に分かってしまう'));
  assert.ok(m.includes('狩人の気持ちになって考える'));
  // 人狼以外の指示には入らない
  const v = s.ids.find(x => s.roles[x] === 'villager');
  assert.ok(!P.speechMessages(s, v, { topic: 'x' }).map(x => x.content).join('').includes('狩人に守られて失敗した'));
});


await test('ばらつき：気分・こだわり・最初に気になった人・最初の話題・占い師のタイミングがゲームごとに変わり、本人にだけ渡る', async () => {
  const P = await import('../js/prompts.js');
  const { THEORY, BANNED } = await import('../js/data.js');
  const co = {}, openers = new Set(), ideasPerGame = [];
  for (let seed = 1; seed <= 300; seed++) {
    const s = E.newGame(seed, seed % 2 ? { mode: 'player', name: 'ケン' } : {});
    co[s.secret.plan.seerCO] = (co[s.secret.plan.seerCO] || 0) + 1;
    openers.add(s.opener);
    const ai = s.ids.filter(x => x !== HUMAN);
    ai.forEach(id => { const f = s.flavor[id]; assert.ok(f.mood && f.idea && f.hook && f.suspect !== id && s.ids.includes(f.suspect)); });
    ideasPerGame.push(new Set(ai.map(id => s.flavor[id].idea)).size);
    assert.ok(!s.flavor[HUMAN]);
  }
  console.log('      占い師のタイミング', co, ' 最初の話題', openers.size, '種類');
  assert.ok(co.first > 60 && co.asked > 90 && co.late > 60);
  assert.ok(openers.size >= 5);
  assert.ok(Math.min(...ideasPerGame) >= 8, 'こだわりが重なりすぎ');
  // 本人の指示にだけ入る
  const s = E.newGame(7); s.day = 1;
  const [a, b] = s.ids;
  const ma = P.speechMessages(s, a, { topic: 'x' })[0].content;
  assert.ok(ma.includes(`進め方のこだわり：${s.flavor[a].idea}`));
  assert.ok(!ma.includes(`進め方のこだわり：${s.flavor[b].idea}`) || s.flavor[a].idea === s.flavor[b].idea);
  BANNED.forEach(w => assert.ok(!THEORY.includes(w), w));
});

await test('占い師のタイミング「促されてから」：誰かが名乗り出を求めた巡のあとで名乗る', async () => {
  let checked = 0;
  for (let seed = 1; seed <= 200 && checked < 15; seed++) {
    const s0 = E.newGame(seed, { mode: 'player', name: 'ケン' });
    const seer = s0.ids.find(x => s0.roles[x] === 'seer');
    if (s0.secret.plan.seerCO !== 'asked' || seer === HUMAN) continue;
    const base = makeDummy(seed);
    const shy = async meta => (meta.kind === 'speech' && meta.role === 'seer' && !(meta.claimed || []).length) ? { speech: '様子を見ます。', claim: null, memo: '' } : base(meta);
    const ai = new AI({ provider: 'dummy' }, { dummy: shy });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, { mode: 'player', name: 'ケン' });
    const s = g.s;
    if (s.knowledge[seer] && (await (async () => { await g.night0(); if (s.await) g.submitNight(E.alive(s).find(x => x !== HUMAN)); return s.knowledge[seer].seer.some(x => x.wolf); })())) continue;
    await g.morning();
    if (s.claims.some(c => c.role === 'seer')) continue;
    await g.talk();
    if (s.claims.some(c => c.role === 'seer')) continue; // 偽者が先に出た場合など
    assert.ok(!s.claims.some(c => c.who === seer), '促される前に名乗った');
    g.say('占い師の人は名乗り出てくれませんか？');
    await g.talk();
    // 巡の途中でプレイヤーが名指しされると巡が止まる。その場合は次の巡で名乗る
    if (!s.claims.some(c => c.who === seer) && s.named) await g.talk();
    assert.ok(s.claims.some(c => c.who === seer && c.role === 'seer'), `seed ${seed}: 促されても名乗らない`);
    checked++;
  }
  assert.ok(checked >= 5, `${checked}`);
});


await test('繰り返し：同じ人が前に言ったこととほとんど同じ文は作り直し、直らなければその文だけ外す', async () => {
  const { repeatedSentences } = await import('../js/game.js');
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null }); g.start(1);
  const s = g.s; s.day = 2;
  const v = s.ids.find(x => s.roles[x] === 'villager'), mad = s.ids.find(x => s.roles[x] === 'madman');
  E.recordClaim(s, mad, { role: 'seer', results: [{ target: v, wolf: true }] });
  const first = `${NAME[mad]}さんが私を人狼だと言いましたが、私は人間なので${NAME[mad]}さんは偽者です。`;
  s.log.push({ day: 2, type: 'speech', who: v, text: first });
  const again = `${NAME[mad]}さんは私を人狼だと言いましたけど、私は人間なので${NAME[mad]}さんは偽者ですよ。だから今日は${NAME[mad]}さんに投票しましょう。`;
  assert.equal(repeatedSentences(s, v, again).length, 1);
  assert.equal(repeatedSentences(s, v, 'ユウトさんの昨日の投票先が気になります。理由を聞かせてください。').length, 0);
  const c = g.checkSpeech(v, { speech: again }, { mode: 'discussion' });
  assert.ok(!c.ok && c.problems.some(p => p.includes('前にも言ったこと')));
  assert.equal(g.autoFix(v, {}, c).speech, `だから今日は${NAME[mad]}さんに投票しましょう。`);
  // 視点の結論に「もう伝えてある」の印が付く
  const m = P.speechMessages(s, v, { topic: 'x' })[0].content;
  assert.ok(m.includes('皆にはもう伝えてある。繰り返さず'));
});

await test('サイコロ：1日目だけ、グレーから3人以上、候補は公開されない', async () => {
  const P = await import('../js/prompts.js');
  const S = await import('../js/script.js');
  const s = E.newGame(5);
  s.day = 1; s.phase = 'vote';
  const ids = s.ids;
  const [a, b, c] = ids;
  E.recordClaim(s, a, { role: 'seer', results: [{ target: b, wolf: false }] });
  const gray = E.grayOf(s, c);
  assert.ok(!gray.includes(a) && !gray.includes(b) && !gray.includes(c) && gray.length === 6);
  // 3人に絞れる。2人だとグレー全体から
  for (let i = 0; i < 30; i++) {
    const r = E.rollDice(s, c, gray.slice(0, 3), E.makeRng(i));
    assert.ok(gray.slice(0, 3).includes(r.target) && r.dice === 3);
  }
  assert.equal(E.rollDice(s, c, gray.slice(0, 2), E.makeRng(1)).dice, 6);
  assert.equal(E.rollDice(s, c, [a, b, ...gray.slice(0, 1)], E.makeRng(1)).dice, 6);
  // 公開されるのは当たった人と人数だけ
  const ballots = s.ids.map(v => v === c ? { voter: v, ...E.rollDice(s, c, gray.slice(0, 3), E.makeRng(2)), reason: 'x' } : { voter: v, target: v === a ? b : a, reason: 'y' });
  const res = E.applyVote(s, ballots);
  const mine = s.votes.find(v => v.voter === c);
  assert.equal(mine.dice, 3);
  const line = S.ballotLines(res).map(x => x.text).join('');
  assert.ok(line.includes('（サイコロ・3人から）'));
  assert.ok(P.publicFacts(s).includes('（サイコロ・3人から。当たった先は運）'));
  // 案内は1日目の投票だけ
  const s2 = E.newGame(5); s2.day = 1;
  assert.ok(P.voteMessages(s2, s2.ids[0])[0].content.includes('"dice"'));
  s2.day = 2;
  assert.ok(!P.voteMessages(s2, s2.ids[0])[0].content.includes('"dice"'));
  assert.ok(S.morningLines(1, null, true).some(x => x.text.includes('サイコロ')));
});

await test('サイコロ：ダミーでAIもプレイヤーも使える', async () => {
  let used = 0, human = 0, later = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const { g } = await playHuman(seed);
    const v = g.s.votes;
    used += v.filter(x => x.day === 1 && x.dice && x.voter !== HUMAN).length;
    human += v.filter(x => x.day === 1 && x.dice && x.voter === HUMAN).length;
    later += v.filter(x => (x.day > 1 || x.round === 2) && x.dice).length;
  }
  assert.ok(used > 0, 'AIがサイコロを使っていない');
  assert.ok(human > 0, 'プレイヤーのサイコロ票がない');
  assert.equal(later, 0);
});

await test('見立てのメモは保存され、AI には渡らない', async () => {
  const P = await import('../js/prompts.js');
  const { g } = await playHuman(3);
  const t = g.s.ids.find(x => x !== HUMAN);
  g.setGuess(t, 0, '狂人'); g.setGuess(t, 1, '人狼');
  assert.deepEqual(g.s.guesses[t], ['狂人', '人狼']);
  g.s.phase = 'day';
  const other = g.s.ids.find(x => x !== HUMAN && x !== t);
  const all = [...P.speechMessages(g.s, other, { topic: 'x' }), ...P.voteMessages(g.s, other)].map(m => typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).join('');
  assert.ok(!all.includes('guesses'));
});

await test('今日の決まり：賛成3人以上で決まり、反対が多ければ見送り、翌日には消える', async () => {
  const P = await import('../js/prompts.js');
  const { Game: G2 } = await import('../js/game.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new G2(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1, {});
  const s = g.s; s.day = 1; s.phase = 'day';
  const [a, b, c, d, e2] = s.ids;
  g.trackProposal(a, { proposal: '今日はサイコロで投票する' }, '', 't');
  assert.equal(s.pending.text, '今日はサイコロで投票する');
  assert.ok(P.publicFacts(s).includes('まだ決まっていない提案'));
  g.trackProposal(b, { agree: true }, '', 't');
  g.trackProposal(b, { agree: true }, '', 't'); // 二重は数えない
  assert.equal(s.rules.length, 0);
  g.trackProposal(c, { agree: true }, '', 't');
  assert.equal(s.rules.length, 1);
  assert.equal(s.pending, null);
  assert.ok(s.log.some(x => x.type === 'rule' && !x.rejected));
  assert.ok(P.voteMessages(s, d)[0].content.includes('今日の決まり：「今日はサイコロで投票する」'));
  assert.ok(P.voteMessages(s, d)[0].content.includes('target は "dice"'));
  // 見送り
  g.trackProposal(d, { proposal: '占い師2人を順に追放する' }, '', 't');
  g.trackProposal(a, { agree: false }, '', 't');
  g.trackProposal(b, { agree: false }, '', 't');
  assert.equal(s.pending, null);
  assert.ok(s.log.some(x => x.type === 'rule' && x.rejected));
  // 翌日は投票に出ない
  s.day = 2;
  assert.ok(!P.voteMessages(s, d)[0].content.includes('今日の決まり：'));
  // プレイヤーの賛否の読み取り
  const { humanStance } = await import('../js/game.js');
  assert.equal(humanStance('それでいこう'), true);
  assert.equal(humanStance('それには反対です'), false);
  assert.equal(humanStance('ユウトさんが怪しい'), null);
});

await test('対戦レビュー：材料・決まった見出し・表示用の形', async () => {
  const P = await import('../js/prompts.js');
  const { toReview } = await import('../js/game.js');
  const { g } = await playHuman(4);
  const s = g.s;
  const mat = P.reviewMaterial(s);
  assert.ok(mat.includes('■ 日ごとの流れ') && mat.includes('■ 一人ずつの投票') && mat.includes(`■ ${NM[HUMAN]}様`));
  const m = P.summaryMessages(s);
  P.REVIEW_TITLES(s).forEach(t => assert.ok(m[0].content.includes(t), t));
  assert.ok(!s.log.some(e => e.type === 'review'), 'レビューは休止中');
  assert.ok(!g.calls.some(c => c.kind === 'summary'));
  const rv = toReview(s, await g.ai.json('summary', m, { kind: 'summary', state: s }));
  assert.ok(rv && rv.sections.length === 6 && rv.sections[5].title === `${NM[HUMAN]}様への寸評`);
  // 見出しが崩れていても決まった順にそろえる。古い形式も読む
  const r2 = toReview(s, { sections: [{ title: '勝敗の分かれ目', text: 'b' }, { title: '総評', text: 'a' }], closing: 'c' });
  assert.deepEqual(r2.sections.map(x => x.title), ['総評', '勝敗の分かれ目']);
  assert.equal(toReview(s, { lines: ['x', 'y'] }).sections[0].text, 'x\ny');
  assert.equal(toReview(s, {}), null);
});

await test('記録の書き出し：内訳つき、キーは含まない', async () => {
  const { g } = await playHuman(5);
  g.ai.settings.customKey = 'sk-secret-123';
  const r = g.exportRecord({ version: 'v' });
  const txt = JSON.stringify(r);
  assert.ok(!txt.includes('sk-secret-123'));
  assert.ok(r.usage.kindStats.speech.calls > 0 && r.calls.length > 0 && r.lastCallOfEachKind.speech.messages.length);
  assert.ok(r.state.log.length > 10);
});

await test('話す長さ：一人ずつの癖があり、一律の上限ではない', async () => {
  const P = await import('../js/prompts.js');
  PLAYERS.forEach(p => assert.ok(p.talk, p.id));
  const s = E.newGame(2); s.day = 1; s.phase = 'day';
  const msgs = P.speechMessages(s, 'todo', { topic: 'x' });
  const all = msgs.map(x => x.content).join('\n');
  assert.ok(all.includes('話す長さの癖：短く言い切る') && all.includes('今回の長さ：') && all.includes('字数稼ぎ') && !all.includes('160字まで。長さは'));
  PLAYERS.forEach(p => assert.ok(Array.isArray(p.len) && p.len[0] < p.len[1], p.id));
  // 人物ごとに目安が違い、弁明などでは長めを許す
  const short = P.lengthHint(s, 'yui', 'x').match(/多くても(\d+)字/)[1], long = P.lengthHint(s, 'yuto', 'x').match(/多くても(\d+)字/)[1];
  assert.ok(Number(short) < Number(long));
  assert.ok(P.lengthHint(s, 'yui', 'あなたへの疑いが集まっている').includes('多くても160字'));
});

await test('占いの結果を意見として責めない：読み方・投票した相手の占い・1人だけの票・乗っかり', async () => {
  const P = await import('../js/prompts.js');
  const { opinionSentences, pileOnSentences } = await import('../js/game.js');
  const s = E.newGame(3);
  s.day = 2; s.phase = 'day';
  const [seer, gray, x, y, z] = s.ids;
  // 1日目：皆が x に入れ、seer だけ gray に入れた
  s.ids.forEach(v => s.votes.push({ day: 1, round: 1, voter: v, target: v === seer ? gray : (v === x ? y : x) }));
  E.recordClaim(s, seer, { role: 'seer', results: [{ target: gray, wolf: false }] });
  s.claims[s.claims.length - 1].day = 2;
  const f = P.publicFacts(s);
  assert.ok(f.includes('結果の読み方') && f.includes('「意見」として読まない'));
  assert.ok(f.includes(`${NM[gray]}へ投票し、その後${NM[gray]}を占って`) && f.includes('矛盾ではない'));
  assert.ok(f.includes(`${NM[seer]}は1人だけ${NM[gray]}に入れた`) && f.includes('その目線'));
  assert.ok(opinionSentences('アヤさんはレンさんを疑って投票したのに、占ったら人間だなんて行動が矛盾しています。').length === 1);
  assert.equal(opinionSentences('疑った人を占うのは自然な流れで、矛盾ではありません。').length, 0);
  assert.equal(opinionSentences('レンさんが占いで人間と出たので、私は橘さんを疑います。').length, 0);
  const t = `昨日の投票で${NM[seer]}さんだけが${NM[gray]}さんに入れたのは怪しいと思います。`;
  s.log.push({ type: 'speech', day: 2, who: x, text: t }, { type: 'speech', day: 2, who: y, text: `${NM[seer]}さんだけ${NM[gray]}さんに投票していたのが、私も怪しいと思います。` });
  assert.equal(pileOnSentences(s, z, `${NM[seer]}さんが1人だけ${NM[gray]}さんに入れたのは、やはり怪しいです。`).length, 1);
  assert.equal(pileOnSentences(s, z, `${NM[x]}さんの昨日と今日の発言が食い違っていて、怪しいと思います。`).length, 0);
  assert.ok((await import('../js/data.js')).THEORY.includes('20. 票と占いの読み方'));
});

await test('プロローグの言動を疑いや投票の根拠にしない', async () => {
  const P = await import('../js/prompts.js');
  const { prologueSentences, Game: G2 } = await import('../js/game.js');
  const s = E.newGame(1); s.day = 1; s.phase = 'day';
  assert.equal(prologueSentences(s, 'ユウトさんは脱出に拘ってたのに、占われた瞬間態度が変わった。').length, 1);
  assert.equal(prologueSentences(s, '遺体が見つかったときのレンさんの反応が引っかかります。').length, 1);
  assert.equal(prologueSentences(s, '館から出る方法を探すより、まず投票先を決めませんか。').length, 0);
  assert.equal(prologueSentences(s, 'ミサキさん、自己紹介のときから気になってたけど、今日は落ち着いてるね。').length, 0);
  assert.ok(P.speechMessages(s, 'ren', { topic: 'x' })[0].content.includes('役職はプロローグのあと（初夜）に配られた'));
  assert.ok(P.voteMessages(s, 'ren')[0].content.includes('投票の根拠にしない（役職と関係がない）'));
  // 投票の理由がプロローグなら1回だけ選び直す
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new G2(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1, {});
  await g.night0(); await g.morning();
  const asked = {};
  const orig = ai.json.bind(ai);
  ai.json = async (kind, msgs, meta) => {
    if (kind !== 'vote') return orig(kind, msgs, meta);
    const id = meta.id; asked[id] = (asked[id] || 0) + 1;
    const other = g.s.ids.find(x => x !== id);
    return asked[id] === 1 ? { target: other, reason: `${NM[other]}は遺体が見つかったときの反応が怪しい` } : { target: other, reason: '発言が食い違っている' };
  };
  await g.vote();
  assert.ok(Object.values(asked).every(n => n === 2));
  assert.ok(g.s.secret.voteReasons.every(r => r.reason === '発言が食い違っている'));
});

await test('霊媒師の名乗り：くじで1日目か結果の朝か。一人だけの名乗りは確定ではないと添える', async () => {
  const P = await import('../js/prompts.js');
  let early = 0, res = 0, earlyD1 = 0, resD1 = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, {});
    await g.night0(); await g.morning();
    for (let i = 0; i < 4 && g.actions().includes('talk'); i++) await g.talk();
    const s = g.s, med = s.ids.find(x => s.roles[x] === 'medium');
    const d1 = s.claims.some(c => c.who === med && c.role === 'medium' && c.day === 1);
    // 占い師が3人名乗った日や、ほかの人が霊媒師を名乗った日は、くじに関係なく名乗るので数えない
    const crowd = new Set(s.claims.filter(c => c.role === 'seer' && c.day === 1).map(c => c.who)).size >= 3 || s.claims.some(c => c.role === 'medium' && c.who !== med && c.day === 1);
    if (s.secret.plan.mediumCO === 'early') { early++; if (d1) earlyD1++; } else if (!crowd) { res++; if (d1) resD1++; }
  }
  assert.ok(early >= 8 && res >= 5, `${early}/${res}`);
  assert.ok(earlyD1 >= early * 0.8, `early ${earlyD1}/${early}`);
  assert.equal(resD1, 0);
  // 一人だけの名乗り：誰かが何も名乗らずにいなくなっていれば「確定ではない」
  const s = E.newGame(2); s.day = 2;
  const [a, b] = s.ids;
  E.recordClaim(s, a, { role: 'medium', results: [] });
  assert.ok(!P.publicFacts(s).includes('確定ではない'));
  s.status[b] = { state: 'exiled', day: 1 };
  const f = P.publicFacts(s);
  assert.ok(f.includes('名乗れないだけ') && f.includes(`${NM[b]}は何も名乗らずにいなくなった`) && f.includes('確定ではない'));
});

await test('見立てと反論：見立ては根拠つきで残り、反論されたら疑っていた人に答える番が回る', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(2) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(2) });
  g.start(2, { mode: 'player', name: 'ケン' });
  await g.night0(); if (g.s.await) g.submitNight(E.alive(g.s).find(x => x !== HUMAN)); await g.morning();
  const s = g.s;
  const [a, b] = E.alive(s).filter(x => x !== HUMAN);
  g.updateImpressions(a, { impressions: [{ target: HUMAN, level: '強く疑う', why: '占い先の話が人狼目線' }, { target: b, level: 2, why: '結果が当たっていた' }] });
  assert.deepEqual([s.impressions[a][HUMAN].level, s.impressions[a][b].level], [-2, 2]);
  const sys = P.speechMessages(s, a, { topic: 'x' })[0].content;
  assert.ok(sys.includes('ケン：強く疑う（占い先の話が人狼目線') && sys.includes('根拠つきの仮説'));
  assert.ok(P.voteMessages(s, a)[0].content.includes('ケン：強く疑う'));
  // プレイヤーが反論 → 疑っていた a に答える番
  g.say(`${NM[a]}さん、それは誤解です。占い先を任せるのは、占い先を襲われないための策です。`);
  assert.ok(s.rebuttals.some(r => r.who === HUMAN && r.to.includes(a)));
  const plan = g.codePlan(4, {}, false);
  const it = plan.find(x => x.id === a);
  assert.ok(it && it.rebuttalOf === HUMAN && it.topic.includes('疑いに反論した') && it.topic.includes('納得した→はっきり認めて'), JSON.stringify(plan));
  g.markAnswered(HUMAN, a);
  assert.ok(!g.codePlan(4, {}, false).some(x => x.rebuttalOf === HUMAN && x.id === a));
  // 結果の報告は反論扱いしない
  s.rebuttals = [];
  g.trackRebuttal(b, '占いの結果、レンさんは人狼ではありませんでした。');
  assert.equal(s.rebuttals.length, 0);
  // 新しいセオリー
  const { THEORY } = await import('../js/data.js');
  ['22. 見立ての見直し', '23. 分からない話', '24. 人狼だけが知っていること', '25. 占い先を任せる', '26. 身内や親しい人'].forEach(t => assert.ok(THEORY.includes(t), t));
  assert.ok(sys.includes('考えの改め方'));
});

await test('費用：OpenRouter には1ゲームごとの session_id を付ける', async () => {
  const { AI: AIc } = await import('../js/ai.js');
  const ai = new AIc({ provider: 'openrouter', model: 'google/gemini-3.7-flash' });
  const g = new Game(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1, {});
  assert.ok(ai.sessionId && ai.sessionId === g.s.sessionId);
  let body = null;
  ai.post = async (ep, b) => { body = b; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{}' } }], usage: {} }) }; };
  ai.endpoint = () => ({ url: 'https://openrouter.ai/api/v1/chat/completions', key: 'sk-test', model: 'google/gemini-3.7-flash' });
  await ai.raw('vote', [{ role: 'system', content: 'a<<<CACHE>>>b' }, { role: 'user', content: 'c' }], {});
  assert.equal(body.session_id, g.s.sessionId);
  assert.deepEqual(body.messages.map(m => m.content), ['a', 'b\n\nc']);
});

await test('間柄：親子と親友だけ。親友はプロローグで再会し、皆が知っている', async () => {
  const P = await import('../js/prompts.js');
  const { prologueFor, PROLOGUE } = await import('../js/script.js');
  assert.ok(PLAYERS.filter(p => !['todo', 'yui', 'aya', 'tachibana'].includes(p.id)).every(p => p.relations === '全員と初対面。'));
  assert.ok(!PLAYERS.some(p => /元恋人|顧問|旧知/.test(p.relations + p.persona + p.actor)));
  const s = E.newGame(3); s.day = 1;
  assert.ok(P.publicFacts(s).includes('藤堂とユイは親子。アヤと橘は学生時代からの親友'));
  assert.ok(PROLOGUE.some(e => e.who === 'aya' && e.text.includes('橘さん？')));
  for (const lv of LEAVERS) {
    const L = prologueFor(E.newGame(1, { mode: 'player', name: 'ケン', leaver: lv }));
    assert.ok(L.some(e => e.who === 'tachibana' && e.text.includes('アヤさん。学生のとき')));
    if (lv === 'tachibana') assert.ok(L.some(e => e.who === 'aya' && e.text.includes('嘘でしょう')));
  }
  // 橘が館を出たら、親友のアヤの心に残る
  const s2 = E.newGame(1, { mode: 'player', name: 'ケン', leaver: 'tachibana' }); s2.day = 1;
  assert.ok(!P.publicFacts(s2).includes('アヤと橘'));
  assert.ok(P.speechMessages(s2, 'aya', { topic: 'x' }).map(m => m.content).join('').includes('その橘さんは、プロローグで館を出て死んでしまった'));
});

await test('書き直しの記録：理由・場面・結末・下書きが残り、書き出しに入る', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(1) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(1) });
  g.start(1, {});
  await g.night0(); await g.morning();
  let n = 0;
  const orig = ai.json.bind(ai);
  ai.json = async (kind, msgs, meta) => {
    if (kind !== 'speech') return orig(kind, msgs, meta);
    n++;
    return n === 1 ? { speech: 'これはCOです。', claim: null, memo: '' } : { speech: '黒田さんの発言が少し気になります。', claim: null, memo: '' };
  };
  const id = E.alive(g.s)[0];
  await g.speak(id, { mode: 'discussion', topic: 'x' }, 't');
  const r = g.s.usage.redo;
  assert.ok(r && r.count === 1 && r.outcome.fixedByRedo === 1, JSON.stringify(r));
  assert.ok(Object.keys(r.byReason).length >= 1 && r.byMode.discussion === 1);
  assert.ok(r.samples[0].draft.includes('CO') && r.samples[0].problems.length);
  assert.ok(g.exportRecord().usage.redo.count === 1);
});

await test('舞台裏の状況整理：論理派がいれば朝と追放のあとに整理する。残りの人狼も渡す', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(2) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(2) });
  g.start(2, { mode: 'player', name: 'ケン', intro: 'ケンです。', leaver: 'yuto' });
  await g.night0(); if (g.s.await) g.submitNight(E.alive(g.s).find(x => x !== HUMAN)); await g.morning();
  g.s.status[HUMAN] = { state: 'exiled', day: 1 };
  g.enterBackstage();
  await g.bsRunning;
  g.bsEvent('朝、誰も死んでいなかった', { summary: true });
  await g.bsRunning;
  const c = g.calls.filter(x => x.kind === 'backstage').pop();
  assert.ok(c.messages[0].content.includes('状況整理：論理派のユウト'));
  assert.ok(c.messages[1].content.includes('残っている人狼：'));
  const sum = g.s.log.filter(e => e.type === 'backstage' && e.summary);
  assert.ok(sum.length && sum[0].who === 'yuto');
  // 論理派がいなければ整理は頼まない
  const m2 = P.backstageLiveMessages(g.s, { speakers: ['ren'], event: 'x', summary: true });
  assert.ok(!m2[0].content.includes('状況整理：'));
});

await test('弁明の番：2人以上から疑われた本人に、次の巡で最初に答える番が回る', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(3) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(3) });
  g.start(3, {});
  await g.night0(); await g.morning();
  const s = g.s;
  const [x, a, b] = E.alive(s);
  s.log.push({ type: 'speech', day: s.day, who: a, text: `${NM[x]}さんの話の進め方は、少し怪しいと思います。` });
  s.log.push({ type: 'speech', day: s.day, who: b, text: `私も${NM[x]}さんに違和感があります。` });
  s.log.push({ type: 'speech', day: s.day, who: a, text: `占いの結果、${NM[b]}さんは人狼ではありませんでした。` });
  const d = g.needsDefense();
  assert.ok(d.length === 1 && d[0].id === x && d[0].by.length === 2, JSON.stringify(d));
  const plan = g.codePlan(4, {}, false);
  assert.equal(plan[0].id, x);
  assert.ok(plan[0].topic.includes('あなたへの疑いが集まっている') && plan[0].topic.includes('見下す言い方はしない'));
  // 本人が話したら、もう回さない
  s.log.push({ type: 'speech', day: s.day, who: x, text: 'その点は誤解です。' });
  assert.equal(g.needsDefense().length, 0);
  // プロローグに触れたこと自体は疑いの理由にならない
  const { RULE_POINTS } = await import('../js/data.js');
  assert.ok(RULE_POINTS.includes('プロローグの話題に触れたこと自体も、疑いの理由にはならない'));
});

await test('進め方の論点：巡ごとに1人へ、状況に合った進め方の論点が回る。同じ日に同じ種類は繰り返さない', async () => {
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(5) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(5) });
  g.start(5);
  await g.night0(); await g.morning();
  const s = g.s;
  s.talks = 2;
  const [a, b, x] = E.alive(s).filter(id => id !== 'player');
  E.recordClaim(s, a, { role: 'seer', results: [{ target: x, wolf: true }] });
  E.recordClaim(s, b, { role: 'seer', results: [{ target: x, wolf: false }] });
  const p1 = g.codePlan(4, {}, false).filter(p => /追放して確かめる/.test(p.topic) && /人狼だった/.test(p.topic));
  assert.equal(p1.length, 1, '人狼だと言われた人の扱い');
  const p2 = g.codePlan(4, {}, false).map(p => p.topic);
  assert.ok(p2.some(t => t.includes('占い師を名乗る人が2人いる')), p2.join('\n'));
  assert.ok(!p2.some(t => /人狼だった」と言われた.*追放して確かめる/.test(t)), '同じ種類を繰り返した');
  const { WOLF_THEORY } = await import('../js/data.js');
  assert.ok(WOLF_THEORY.includes('進め方の提案を味方につける'));
});

await test('プレイヤーの発言の清書：AIには整えた文、画面には元の文。オフならそのまま', async () => {
  for (const polish of ['on', 'off']) {
    const base = makeDummy(2);
    const ai = new AI({ provider: 'dummy' }, { dummy: async meta => meta.kind === 'polish' ? { text: '藤堂さんを占いましたが、人狼ではありませんでした。' } : base(meta) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(2) });
    g.start(2, { mode: 'player', name: 'テスト' });
    await g.night0(); await g.morning();
    g.ai.settings.provider = 'openrouter'; g.ai.settings.polish = polish; g.ai.raw = async (kind, m, meta) => JSON.stringify(await g.ai.dummy({ kind, ...meta }));
    g.s.phase = 'day'; g.s.await = null;
    assert.ok(g.say('藤堂占ったけど白'));
    if (g.polishing) await g.polishing;
    const e = g.s.log.filter(x => x.type === 'speech' && x.who === HUMAN).pop();
    if (polish === 'on') { assert.equal(e.raw, '藤堂占ったけど白'); assert.ok(e.text.startsWith('藤堂さんを占いましたが')); }
    else { assert.equal(e.raw, undefined); assert.equal(e.text, '藤堂占ったけど白'); }
  }
  const { polishMessages } = await import('../js/prompts.js');
  assert.ok(true, typeof polishMessages);
});

await test('プロローグの公開の事実：自己紹介の仕事や間柄がAIに渡り、知っていることを疑わない決まりがある', async () => {
  const P = await import('../js/prompts.js');
  const { RULE_POINTS } = await import('../js/data.js');
  for (const mode of ['player', 'detective']) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(4) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(4) });
    g.start(4, mode === 'player' ? { mode, name: 'ケン', intro: 'ケンです。漁師です。' } : { mode });
    const f = P.prologueFacts(g.s);
    assert.ok(f.includes('アヤ＝看護師') && f.includes('藤堂さんとユイさんは父と娘'), f);
    if (mode === 'player') assert.ok(f.includes('漁師'));
    const lv = g.s.leaver || 'hayakawa';
    assert.ok(f.includes('館の外へ出ていった'));
    const id = E.alive(g.s).find(x => x !== HUMAN);
    const msgs = P.speechMessages(g.s, id, { topic: 'テスト' });
    assert.ok(msgs.map(m => m.content).join('').includes('プロローグで全員が見聞きしたこと'));
  }
  assert.ok(RULE_POINTS.includes('「なぜ知っている？」と疑わない'));
});

await test('追放した占い師に霊媒で「人狼ではない」と出ても、狂人とは決めつけない。その人の「人狼だった」はまだ手がかり', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(7) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(7) });
  g.start(7);
  await g.night0(); await g.morning();
  const s = g.s;
  const [a, b, m, x] = E.alive(s).filter(id => id !== HUMAN);
  E.recordClaim(s, a, { role: 'seer', results: [{ target: x, wolf: true }] });
  E.recordClaim(s, b, { role: 'seer', results: [{ target: x, wolf: false }] });
  s.status[a] = { state: 'exiled', day: 1 };
  E.recordClaim(s, m, { role: 'medium', results: [{ target: a, wolf: false }] });
  s.day = 2;
  const f = P.publicFacts(s);
  assert.ok(f.includes('偽者（狂人）だったとは言えない'), f);
  assert.ok(f.includes(`${NAME[x]}を追放して霊媒で確かめれば`));
  assert.ok(g.stratTopics().some(o => o.key === 'black' && o.topic.includes(NAME[x])));
});

await test('内訳の数え方：占い師3人のうち2人が霊媒で人狼ではないと出たら、残る1人は人狼で確定', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(8) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(8) });
  g.start(8);
  await g.night0(); await g.morning();
  const s = g.s;
  const [a, b, c, m] = E.alive(s).filter(id => id !== HUMAN);
  s.claims = [];
  [a, b, c].forEach(x => E.recordClaim(s, x, { role: 'seer', results: [] }));
  s.status[a] = { state: 'exiled', day: 1 };
  E.recordClaim(s, m, { role: 'medium', results: [{ target: a, wolf: false }] });
  assert.equal(P.countDeduction(s).length, 0, '1人だけでは言えない');
  s.status[b] = { state: 'exiled', day: 2 };
  E.recordClaim(s, m, { role: 'medium', results: [{ target: a, wolf: false }, { target: b, wolf: false }] });
  const f = P.countDeduction(s).join('');
  assert.ok(f.includes(`${NAME[c]}は偽者でしかも狂人ではありえない＝人狼で確定`), f);
  assert.ok(P.publicFacts(s).includes('人狼で確定'));
});

await test('夜の相談で「偽らない」と決めた仲間は、対抗確認のくじでも名乗らない。予定は相談の文面に出る', async () => {
  const P = await import('../js/prompts.js');
  for (let seed = 1; seed <= 30; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed);
    const wolves = E.alive(g.s).filter(x => x !== HUMAN && g.s.roles[x] === 'wolf');
    if (!wolves.length) continue;
    const w = wolves[0];
    g.s.secret.plan = { seerFaker: w, mediumFaker: '', seerTiming: 'first', mediumTiming: 'after' };
    assert.ok(P.wolfChatMessages(g.s, w, true)[0].content.includes('占い師を偽って名乗る（本物より先に自分から）'));
    g.ai.raw = async () => JSON.stringify({ reply: '僕は出ないでおくよ。', fake: 'none', timing: '', memo: '潜伏' });
    await g.wolfReply(w, 'どうする？', true);
    assert.equal(g.s.secret.plan.seerFaker, '');
    assert.ok(g.s.secret.plan.noFake.includes(w));
    assert.ok(P.wolfChatMessages(g.s, w, true)[0].content.includes('偽って名乗らない（相談で決めた）'));
    for (let i = 0; i < 40; i++) assert.ok(!E.decideCounters(g.s, 'seer', E.makeRng(i)).some(c => c.id === w && c.fake));
    return;
  }
  assert.fail('人狼のAIがいる配役が見つからない');
});

await test('臨機応変を任された仲間：3人目は控えやすく、相方が単独の占い師に人狼と言われたら出ることがある。夜に理由を伝える', async () => {
  const P = await import('../js/prompts.js');
  for (let seed = 1; seed <= 60; seed++) {
    const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(seed) });
    const g = new Game(ai, { storage: null, rng: E.makeRng(seed) });
    g.start(seed, { mode: 'player', name: 'テスト', humanRole: 'wolf' });
    const w = E.alive(g.s).find(x => x !== HUMAN && g.s.roles[x] === 'wolf');
    if (!w) continue;
    g.s.secret.plan = { seerFaker: w, mediumFaker: '', seerTiming: 'first', mediumTiming: 'after' };
    g.ai.raw = async () => JSON.stringify({ reply: '状況を見て決めるね。', fake: 'flex', timing: '', memo: '臨機応変' });
    await g.wolfReply(w, '臨機応変でお願い', true);
    assert.equal(g.s.secret.plan.seerFaker, '');
    assert.ok(g.s.secret.plan.flex.includes(w));
    assert.ok(P.wolfChatMessages(g.s, w, true)[0].content.includes('臨機応変（相談で任された）'));
    // 3人目は控えやすい
    const others = E.alive(g.s).filter(x => x !== HUMAN && x !== w).slice(0, 2);
    others.forEach(x => E.recordClaim(g.s, x, { role: 'seer', results: [] }));
    let held = 0, out = 0;
    for (let i = 0; i < 200; i++) { const l = E.decideCounters(g.s, 'seer', E.makeRng(i)); if (l.some(c => c.id === w && c.heldBack)) held++; if (l.some(c => c.id === w && c.fake)) out++; }
    assert.ok(held > out * 3, `held ${held} out ${out}`);
    // 相方が単独の占い師に人狼と言われた
    g.s.claims = [];
    g.s.day = 1;
    E.recordClaim(g.s, others[0], { role: 'seer', results: [{ target: HUMAN, wolf: true }] });
    g.flexStep();
    const note = g.s.secret.flexNotes.pop();
    assert.ok(note && note.who === w && /人狼だと言った/.test(note.text));
    g.s.secret.flexNotes.push(note);
    assert.ok(P.wolfChatMessages(g.s, w, false)[0].content.includes('臨機応変の判断で動いた'));
    return;
  }
  assert.fail('人狼のプレイヤーと人狼のAIがいる配役が見つからない');
});

await test('人狼の夜の相談：仲間を人間と言った名乗り手は狂人と分かり、襲わない方針が渡る', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(9) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(9) });
  g.start(9);
  await g.night0(); await g.morning();
  const s = g.s;
  const wolves = E.idsOf(s).filter(x => s.roles[x] === 'wolf');
  const mad = E.idsOf(s).find(x => s.roles[x] === 'madman');
  s.claims = [];
  E.recordClaim(s, mad, { role: 'seer', results: [{ target: wolves[0], wolf: false }] });
  assert.deepEqual(P.madmenKnown(s), [mad]);
  const sys = P.wolfMessages(s, wolves, false)[0].content;
  assert.ok(sys.includes(`${NAME[mad]}は狂人（人狼の味方）。ふつうは襲わずに残し`), sys.slice(-800));
  assert.ok(!sys.includes(`占い師を名乗っているのは${NAME[mad]}だけ。本物の可能性が高く`));
});

await test('論理的に確定していること：全部の配役を調べ、全露出なら名乗っていない人は人間側で確定。占い師2人が人間なら残りは人狼', async () => {
  const P = await import('../js/prompts.js');
  const ai = new AI({ provider: 'dummy' }, { dummy: makeDummy(3) });
  const g = new Game(ai, { storage: null, rng: E.makeRng(3) });
  g.start(3);
  await g.night0(); await g.morning();
  const s = g.s;
  const ids = E.idsOf(s);
  s.claims = [];
  assert.equal(P.logicFacts(s).length, 0, '何もなければ何も言えない');
  // 占い師3人・霊媒師2人（全露出）
  const [a, b, c, d, e] = ids;
  [a, b, c].forEach(x => E.recordClaim(s, x, { role: 'seer', results: [] }));
  [d, e].forEach(x => E.recordClaim(s, x, { role: 'medium', results: [] }));
  const grey = ids.filter(x => ![a, b, c, d, e].includes(x));
  const f = P.logicFacts(s).join('\n');
  assert.ok(f.includes(`${grey.map(x => NAME[x]).join('・')}は人間側で確定`), f);
  // 占い師3人のうち2人が追放され、確定霊媒師が2人とも人狼ではないと言った
  s.claims = [];
  [a, b, c].forEach(x => E.recordClaim(s, x, { role: 'seer', results: [] }));
  E.recordClaim(s, d, { role: 'medium', results: [] });
  s.claims.forEach(x => { x.checked = true; });
  s.status[a] = { state: 'exiled', day: 1 }; s.status[b] = { state: 'exiled', day: 2 };
  E.recordClaim(s, d, { role: 'medium', results: [{ target: a, wolf: false }, { target: b, wolf: false }] });
  s.claims.forEach(x => { x.checked = true; });
  const f2 = P.logicFacts(s).join('\n');
  assert.ok(f2.includes(`${NAME[c]}は人狼で確定`), f2);
  assert.ok(P.publicFacts(s).includes('論理的に確定していること'));
});

console.log(`\n${passed} passed`);
