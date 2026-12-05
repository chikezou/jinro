// 進行役。コードが段階を決め、必要なときだけ AI を呼ぶ。
import * as AIM from './ai.js';
import { NAME, ROLES, BANNED, BANNED_RE, PLAYERS, byId, addressOf, HUMAN, setHumanName } from './data.js';
import * as E from './engine.js';
import * as P from './prompts.js';
import * as S from './script.js';
import { FACES, faceFromGesture } from './portraits.js';

const SAVE = 'jinro.save.v1';
const SUFFIX = ['さん', '君', 'くん', '様', 'ちゃん'];

// 台詞がプレイヤーに問いかけているか：名前を含む文か、その次の文が問いかけの形
export function asksHuman(text) {
  const name = NAME[HUMAN];
  if (!text || !text.includes(name)) return false;
  const parts = text.split(/(?<=[。！？!?])/);
  const ask = t => /[？?]|ですか|ますか|でしょうか|ませんか|聞かせて|教えて|答えて|どう(思|見|考)/.test(t || '');
  // 次の文がほかの人あての問いかけなら、プレイヤーへの問いかけではない
  const other = t => Object.entries(NAME).some(([id, n]) => id !== HUMAN && n
    && new RegExp(`^\\s*${n}(さん|君|くん|ちゃん)?(、|は(どう|いかが))`).test(t || ''));
  return parts.some((t, i) => t.includes(name) && (ask(t) || (ask(parts[i + 1]) && !other(parts[i + 1]))));
}

export class Game {
  constructor(ai, { onUpdate, storage = globalThis.localStorage, rng } = {}) {
    this.ai = ai;
    this.onUpdate = onUpdate || (() => {});
    this.storage = storage;
    this.rng = rng || E.makeRng();
    this.busy = false;
    this.s = null;
    this.calls = []; // デバッグ用（保存しない）
    ai.onCall = c => this.recordCall(c);
  }

  // ---------- 保存 ----------
  load() {
    try { const t = this.storage && this.storage.getItem(SAVE); this.s = t ? JSON.parse(t) : null; } catch { this.s = null; }
    if (this.s && this.s.sessionId) this.ai.sessionId = this.s.sessionId;
    if (this.s && !this.s.ids) this.s = null; // 古い形式の保存は読まない
    if (this.s && this.s.human) setHumanName(this.s.human.name);
    return this.s;
  }
  save() { try { this.storage && this.storage.setItem(SAVE, JSON.stringify(this.s)); } catch { /* 容量超過など */ } }
  clear() { this.s = null; this.storage && this.storage.removeItem(SAVE); this.onUpdate(); }

  recordCall(c) {
    if (c.claude && this.s && !this.s.claudeCounted) { this.s.claudeCounted = true; AIM.bumpDaily(d => { d.games++; }); }
    this.calls.push({ ...c, day: this.s?.day, t: Date.now() });
    if (this.calls.length > 300) this.calls.shift();
    if (!this.s) return;
    const u = this.s.usage;
    u.calls++;
    u.byKind[c.kind] = (u.byKind[c.kind] || 0) + 1;
    u.promptTokens += c.usage?.prompt_tokens || 0;
    u.cachedTokens = (u.cachedTokens || 0) + (c.usage?.prompt_tokens_details?.cached_tokens || 0);
    u.reasoningTokens = (u.reasoningTokens || 0) + (c.usage?.completion_tokens_details?.reasoning_tokens || 0);
    u.completionTokens += c.usage?.completion_tokens || 0;
    u.cost += c.usage?.cost || 0;
    if (c.attempt) u.retries++;
    if (c.cut) u.cutRetries = (u.cutRetries || 0) + 1; // 考えすぎて返事が切れ、頼み直した回数
    u.perDay = u.perDay || {};
    u.perDay[this.s.day] = (u.perDay[this.s.day] || 0) + 1;
    // 呼び出しの種類ごとの内訳（書き出し用）
    const ks = (u.kindStats = u.kindStats || {});
    const k = (ks[c.kind] = ks[c.kind] || { calls: 0, prompt: 0, cached: 0, completion: 0, reasoning: 0, cost: 0, ms: 0, retries: 0, models: {} });
    k.calls++;
    k.prompt += c.usage?.prompt_tokens || 0;
    k.cached += c.usage?.prompt_tokens_details?.cached_tokens || 0;
    k.completion += c.usage?.completion_tokens || 0;
    k.reasoning += c.usage?.completion_tokens_details?.reasoning_tokens || 0;
    k.cost += c.usage?.cost || 0;
    k.ms += c.ms || 0;
    if (c.attempt) k.retries++;
    if (c.model) k.models[c.model] = (k.models[c.model] || 0) + 1;
  }

  // 記録の書き出し（分析用）。キーは含めない。ゲーム途中なら役職などのネタバレを含む
  exportRecord(meta = {}) {
    const st = { ...this.ai.settings };
    delete st.customKey;
    Object.keys(st).forEach(k => { if (/key/i.test(k) && !['keyStore', 'keyLimit'].includes(k)) delete st[k]; });
    const s = this.s;
    const sample = {};
    [...this.calls].reverse().forEach(c => { if (!sample[c.kind]) sample[c.kind] = { day: c.day, model: c.model, usage: c.usage, ms: c.ms, messages: c.messages, response: c.text }; });
    return {
      app: '洋館人狼事件', version: meta.version || '', exportedAt: new Date().toISOString(),
      settings: st,
      summary: s ? { mode: s.mode, day: s.day, phase: s.phase, winner: s.winner, human: s.human, logEntries: s.log.length } : null,
      usage: s ? s.usage : null,
      calls: this.calls.map(c => ({ kind: c.kind, day: c.day, t: c.t, ms: c.ms, attempt: c.attempt || 0, model: c.model || '', dummy: !!c.dummy, usage: c.usage })),
      lastCallOfEachKind: sample,
      state: s,
    };
  }

  push(entries, tag) {
    entries.forEach(e => this.s.log.push({ day: this.s.day, tag: tag || P.phaseLabel(this.s), ...e }));
    this.save();
    this.onUpdate();
    // プレイヤーが舞台裏にいる間：名乗り出や結果の報告に、舞台裏が反応する
    if (this.bsLive()) entries.filter(e => e.type === 'claim').forEach(e => {
      const res = (e.report ? e.fresh : e.results) || [];
      const real = this.s.roles[e.who] === e.role ? '本物' : `偽者（本当は${ROLES[this.s.roles[e.who]]}）`;
      const wolfHit = res.filter(r => r.wolf).map(r => NAME[r.target]);
      if (!e.report || wolfHit.length) this.bsEvent(`${NAME[e.who]}が${ROLES[e.role]}を${e.report ? '名乗って結果を報告' : '名乗り出た'}（${real}）${res.length ? '。結果：' + res.map(r => e.role === 'guard' ? NAME[r.target] + 'を守った' : `${NAME[r.target]}は${r.wolf ? '人狼' : '人狼ではない'}`).join('、') : ''}`);
    });
  }

  // ---------- 舞台裏 ----------
  // プレイヤーが退場していて、事件がまだ続いている
  bsLive() { const s = this.s; return !!(s && this.isPlayer && s.backstage && s.backstage.joined && !s.backstage.ended && s.winner === 'none'); }
  // 舞台裏にいる人（プロローグで出ていった人と、退場したAI）
  bsSpeakers() {
    const s = this.s;
    return [s.leaver || 'hayakawa', ...E.idsOf(s).filter(x => x !== HUMAN && s.status[x].state !== 'alive')];
  }
  enterBackstage() {
    const s = this.s;
    if (!this.isPlayer || (s.backstage && s.backstage.joined)) return;
    const firstTime = this.firstTime !== false;
    s.backstage = { joined: s.day, joinIndex: s.log.length, explained: true };
    this.header('舞台裏');
    if (firstTime && this.onExplained) this.onExplained();
    this.push(S.backstageIntro(s, { firstTime }).map(e => ({ type: 'backstage', who: e.type === 'gm' ? 'gm' : 'narr', text: e.text, face: e.face })), '舞台裏');
    this.bsEvent(`${NAME[HUMAN]}さん（本当は${ROLES[s.roles[HUMAN]]}）が退場して、舞台裏にやって来た。迎えてあげる`);
  }
  // 舞台裏でプレイヤーが話す（本編の進行中でも話せる）
  backstageSay(text) {
    const t = String(text || '').trim().slice(0, 300);
    if (!t || !this.bsLive()) return false;
    this.push([{ type: 'backstage', who: HUMAN, text: t }], '舞台裏');
    this.bsQueue(null, t);
    return true;
  }
  bsEvent(event, opt = {}) { if (this.bsLive()) this.bsQueue(event, null, opt.summary); }
  // 舞台裏の呼び出しは本編と並行して1つずつ。待っている出来事はまとめる
  bsQueue(event, said, summary = false) {
    this.bsPending = this.bsPending || [];
    this.bsPending.push({ event, said, summary });
    if (this.bsRunning) return;
    this.bsRunning = (async () => {
      while (this.bsPending.length && this.bsLive()) {
        const items = this.bsPending.splice(0);
        const saidItem = items.filter(x => x.said).pop();
        const events = items.filter(x => x.event).map(x => x.event);
        try { await this.bsCall(saidItem ? saidItem.said : null, events.join('／'), items.some(x => x.summary)); } catch (e) { console.warn('舞台裏', e); }
      }
      this.bsRunning = null;
      this.onUpdate();
    })();
  }
  async bsCall(said, event, summary = false) {
    const s = this.s;
    const speakers = this.bsSpeakers();
    // 朝と追放のあとは、論理派が舞台裏にいれば状況整理をしてもらう（プレイヤーに頼まれたときも）
    summary = (summary || /整理|まとめ|状況|今どう/.test(String(said || ''))) && speakers.some(x => P.LOGICAL.includes(x));
    const history = s.log.filter(e => e.type === 'backstage' && !e.replay && e.who !== 'narr').slice(-12)
      .map(e => `${e.who === HUMAN ? NAME[HUMAN] + 'さん' : NAME[e.who] || 'GM'}「${e.text}」`).join('\n');
    this.bsWaiting = true; this.onUpdate();
    const o = await this.ai.json('backstage', P.backstageLiveMessages(s, { speakers, event, said, history, summary }), { kind: 'backstage', speakers, said, event, summary });
    this.bsWaiting = false;
    if (!this.bsLive() && !(s.backstage && s.backstage.joined)) return;
    const lines = (o && Array.isArray(o.lines) ? o.lines : []).filter(l => l && l.text).slice(0, 3)
      .map(l => { const sm = l.kind === 'summary' && P.LOGICAL.includes(resolveSpeaker(l.who || l.name, s)); return { type: 'backstage', who: resolveSpeaker(l.who || l.name, s), text: cleanLine(l.text, sm ? 240 : 160), face: FACES.includes(l.face) ? l.face : 'normal', ...(sm ? { summary: true } : {}) }; })
      .filter(l => speakers.includes(l.who));
    if (lines.length) this.push(lines, '舞台裏');
  }

  // 事件後に「舞台裏を見る」：日ごとに、退場していた人たちの台詞を作って会話の間に差し込む
  replayBackstage() {
    return this.run(async () => {
      const s = this.s;
      if (s.backstageReplay) return;
      const stop = s.backstage && s.backstage.joinIndex != null ? s.backstage.joinIndex : s.log.length;
      const days = [...new Set(s.log.slice(0, stop).filter(e => e.day >= 1 && ['speech', 'gm', 'narration', 'claim', 'rule'].includes(e.type) && !['エピローグ', '対戦レビュー', '舞台裏', '事件終了'].includes(e.tag)).map(e => e.day))];
      const jobs = days.map(d => () => this.replayDay(d, stop));
      const inserts = (await this.pool(jobs)).flat();
      inserts.sort((a, b) => b.at - a.at || b.k - a.k).forEach(x => s.log.splice(x.at + 1, 0, x.entry));
      s.backstageReplay = true;
      s.bsHide = false;
      if (s.backstage && s.backstage.joinIndex != null) s.backstage.joinIndex += inserts.length;
    });
  }
  async replayDay(d, stop) {
    const s = this.s;
    const idx = [];
    s.log.forEach((e, i) => {
      if (i >= stop || e.day !== d || !['speech', 'gm', 'narration', 'claim', 'rule'].includes(e.type)) return;
      if (['エピローグ', '対戦レビュー', '舞台裏', '事件終了'].includes(e.tag)) return;
      idx.push(i);
    });
    if (!idx.length) return [];
    // その時点で退場している人
    const exitAt = {};
    E.idsOf(s).filter(x => x !== HUMAN).forEach(x => {
      const st = s.status[x];
      if (st.state === 'killed' && st.day <= d) exitAt[x] = 1;
      if (st.state === 'exiled' && st.day < d) exitAt[x] = 1;
      if (st.state === 'exiled' && st.day === d) {
        const k = idx.findIndex(i => s.log[i].exit === x);
        exitAt[x] = k >= 0 ? k + 2 : null;
      }
    });
    const fell = s.leaver || 'hayakawa';
    const speakers = [{ id: fell, from: 1 }, ...Object.entries(exitAt).filter(([, f]) => f).map(([id, from]) => ({ id, from }))];
    const lines = idx.map((i, k) => {
      const e = s.log[i];
      const star = isBigEvent(s, e) ? '★' : '';
      const body = e.type === 'speech' ? `${NAME[e.who]}「${e.text}」`
        : e.type === 'gm' ? `GM「${e.text}」`
        : e.type === 'narration' ? `（${e.text}）`
        : e.type === 'claim' ? `（${NAME[e.who]}が${ROLES[e.role]}を${e.report ? '名乗って結果を報告' : '名乗り出た'}${(e.report ? e.fresh : e.results || []).length ? '：' + (e.report ? e.fresh : e.results).map(r => e.role === 'guard' ? NAME[r.target] + 'を守った' : `${NAME[r.target]}は${r.wolf ? '人狼' : '人狼ではない'}`).join('、') : ''}）`
        : `（皆で決めた：「${e.text}」）`;
      return `${star}${k + 1}. ${String(body).replace(/\s+/g, ' ').slice(0, 160)}`;
    });
    const maxLines = Math.min(12, 3 + speakers.length * 3);
    const o = await this.ai.json('backstage_replay', P.backstageReplayMessages(s, d, lines.join('\n'), speakers, maxLines), { kind: 'backstage_replay', speakers, n: idx.length, stars: lines.map((l, k) => l.startsWith('★') ? k + 1 : 0).filter(Boolean) });
    const ok = new Map(speakers.map(x => [x.id, x.from]));
    return (o && Array.isArray(o.lines) ? o.lines : []).slice(0, maxLines + 2).map((l, k) => {
      const who = resolveSpeaker(l && (l.who || l.name), s);
      const after = Math.round(Number(l && l.after));
      if (!l || !l.text || !ok.has(who) || !(after >= ok.get(who) && after <= idx.length)) return null;
      const sm = l.kind === 'summary' && P.LOGICAL.includes(who);
      return { at: idx[after - 1], k, entry: { day: d, tag: '舞台裏', type: 'backstage', replay: true, who, text: cleanLine(l.text, sm ? 240 : 160), face: FACES.includes(l.face) ? l.face : 'normal', ...(sm ? { summary: true } : {}) } };
    }).filter(Boolean);
  }
  // 同時に呼ぶ数を守って、ジョブを順に走らせる
  async pool(jobs) {
    const out = new Array(jobs.length);
    let next = 0;
    const n = Math.max(1, Math.min(this.concurrency(), jobs.length));
    await Promise.all(Array.from({ length: n }, async () => { while (next < jobs.length) { const i = next++; out[i] = await jobs[i](); } }));
    return out;
  }
  toggleBackstage() { if (this.s) { this.s.bsHide = !this.s.bsHide; this.save(); this.onUpdate(); } }
  header(text) { this.push([{ type: 'system', text }]); }

  async run(fn) {
    if (this.busy) return;
    this.busy = true; this.error = null; this.onUpdate();
    try { if (this.polishing) await this.polishing; await fn(); } catch (e) { this.error = e.message || String(e); console.error(e); }
    this.busy = false; this.save(); this.onUpdate();
  }

  // プレイヤーの発言を、AIたちに渡す前に整える（設定でオフにできる）。
  // 清書は e.text に入れ、元の文は e.raw に残す（画面には元の文を出す）
  polishSpeech(entry) {
    if (!entry || !entry.text || entry.text === '……' || this.ai.settings.polish === 'off' || this.ai.settings.provider === 'dummy') return;
    const s = this.s, orig = entry.text;
    const job = (async () => {
      try {
        const obj = await this.ai.json('polish', P.polishMessages(s, orig), { text: orig });
        const t = String((obj && obj.text) || '').trim().replace(/^「|」$/g, '');
        if (t && t !== orig && t.length <= orig.length * 2 + 60) {
          entry.raw = orig; entry.text = t.slice(0, 400);
          // プレイヤーの提案として相談中なら、提案の文も清書に差し替える
          const pd = s.pending;
          if (pd && pd.who === HUMAN && pd.text === orig.replace(/\s+/g, ' ').slice(0, 200)) pd.text = entry.text.replace(/\s+/g, ' ').slice(0, 200);
        }
      } catch (e) { console.error(e); }
    })();
    const p = job.finally(() => { if (this.polishing === p) this.polishing = null; this.save(); this.onUpdate(); });
    this.polishing = p;
  }

  // ---------- 段階 ----------
  // opt: { mode: 'detective' | 'player', name, intro, leaver }
  start(seed, opt = {}) {
    this.s = E.newGame(seed, opt);
    this.s.sessionId = `jinro-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.ai.sessionId = this.s.sessionId;
    if (this.s.human) setHumanName(this.s.human.name);
    this.calls = [];
    this.header('プロローグ');
    this.push(S.prologueFor(this.s), 'プロローグ');
  }

  get isPlayer() { return !!(this.s && this.s.mode === 'player'); }
  humanAlive() { return this.isPlayer && this.s.status[HUMAN]?.state === 'alive'; }
  // 人間が今しゃべってよいか（議論中・決選投票の弁明中）
  // say() のあとに続けて走る処理（対抗確認）が終わるのを待つ
  settle() { return this.pending || Promise.resolve(); }
  canSpeak() { return !this.busy && this.humanAlive() && (!this.s.await || this.s.await.kind === 'counter') && ['day', 'revote'].includes(this.s.phase); }

  // 次に押せるボタン
  actions() {
    const s = this.s;
    if (!s) return ['start'];
    if (s.await) return ['human_' + s.await.kind];
    if (s.phase === 'prologue') return ['night0'];
    if (s.phase === 'night0') return [s.pendingNight ? 'morning' : 'night0'];
    if (s.phase === 'day') return ['talk', 'vote'];
    if (s.phase === 'vote' || s.phase === 'revote') return ['vote'];
    if (s.phase === 'night') return [s.pendingNight ? 'morning' : 'night'];
    if (s.phase === 'ended') return s.revealed ? ['aftertalk'] : ['reveal'];
    return [];
  }

  // 初夜：占い師だけが動く（襲撃・護衛なし）
  night0() {
    return this.run(async () => {
      const s = this.s;
      if (s.phase !== 'night0') {
        s.phase = 'night0'; this.header('初夜'); this.push(S.NIGHT0, '初夜');
        if (this.isPlayer) this.push([this.privateRole()], '初夜');
      }
      await this.runNight(true);
    });
  }

  morning() {
    return this.run(async () => {
      const s = this.s;
      const first = s.phase === 'night0';
      if (!s.pendingNight) { await this.runNight(first); if (!s.pendingNight) return; }
      const acts = s.pendingNight;
      const r = E.resolveNight(s, acts, first, { talk: acts.talk || '' });
      delete s.pendingNight;
      this.header(`${s.day}日目・朝`);
      this.push(S.morningLines(s.day, r.killed, first), `${s.day}日目・朝`);
      if (s.winner === 'none') this.push([S.marginLine(E.marginCases(s))], `${s.day}日目・朝`);
      if (s.winner === 'none') this.syncConfirmed(`${s.day}日目・朝`);
      const pr = this.privateMorning();
      if (pr) this.push([pr], `${s.day}日目・朝`);
      if (s.winner !== 'none') this.header('事件終了');
      else if (this.isPlayer && r.killed === HUMAN) this.enterBackstage();
      else if (!first) this.bsEvent(r.killed ? `朝、${NAME[r.killed]}（本当は${ROLES[s.roles[r.killed]]}）が襲われて死んでいた` : '朝、誰も死んでいなかった（狩人が襲撃を防いだ）', { summary: true });
    });
  }

  // 議論を1巡進める
  talk() {
    return this.run(async () => {
      const s = this.s;
      if (s.phase !== 'day') return;
      s.talks++;
      s.rounds = (s.rounds || 0) + 1;
      (s.roundDays = s.roundDays || {})[s.rounds] = s.day;
      const tag = `${s.day}日目・議論`;
      if (s.talks === 1) this.header(tag);
      const plan = await this.plan();
      s.named = false;
      let spokeAny = false;
      for (const sp of plan) {
        if (s.status[sp.id]?.state !== 'alive' || sp.id === HUMAN) continue;
        // 対抗確認で、もう名乗り終えた人は飛ばす
        if ((sp.counter || sp.fake) && s.claims.some(c => c.who === sp.id && c.role === (sp.fake || s.roles[sp.id]))) continue;
        const before = s.claims.length;
        if (await this.speak(sp.id, { topic: sp.topic, mode: 'discussion', counter: sp.counter, report: sp.report, fake: sp.fake, rebuttalOf: sp.rebuttalOf }, tag)) spokeAny = true;
        this.syncConfirmed(tag, false);
        // 占い師・霊媒師の最初の名乗りがあったら、GMが対抗を確認する
        const role = this.newClaimRole(before);
        if (role) {
          if (this.startCheck(role, sp.id, tag)) break; // プレイヤーの返事を待つ
          await this.resolveCheck(tag);
        }
        // 人間が名指しされたら巡を止めて、返事を待つ
        const last = s.log[s.log.length - 1];
        // プレイヤーに問いかけたときだけ巡を止めて返事を待つ（名前を出してお礼や同意を言っただけなら止めない）
        if (this.humanAlive() && last && last.type === 'speech' && last.who !== HUMAN && asksHuman(last.text)) { s.named = true; break; }
      }
      // 巡の全員が話せなかったときだけ、名前を出さずに沈黙を伝える（議論を進めても何も起きない戸惑いを防ぐ）
      if (!spokeAny && !s.await) this.push([{ type: 'narration', text: 'しばらく沈黙が続いた。' }], tag);
      // 最後まで回った巡を記録（対抗する人がいれば、その巡のうちに出てきている）
      if (!s.named) { (s.fullRounds = s.fullRounds || []).push(s.rounds); this.syncConfirmed(tag); }
      if (this.shouldNudge()) this.push([S.voteNudge(s.talks + s.day)], tag);
    });
  }

  // 今日の議論がどこまで進んだか（1 で GM が投票を促す）。生きている人数 × 1人あたりの回数が目安
  talkProgress() {
    const s = this.s;
    if (!s || s.phase !== 'day') return 0;
    const per = Math.max(1, Math.min(4, parseFloat(this.ai.settings.nudgeAfter) || 2));
    const n = s.log.filter(e => e.day === s.day && e.type === 'speech' && e.tag !== 'プロローグ').length;
    return n / Math.max(1, E.alive(s).length * per);
  }
  shouldNudge() { return this.talkProgress() >= 1; }

  // 次の発言者と論点
  // 臨機応変を任された仲間の人狼：名乗っている占い師が1人だけで、その人があなた（人狼）を「人狼だった」と言ったら、
  // 対抗して占い師に出ることがある（その日に一度だけくじ）。出たら作戦に入れ、夜に理由を伝える
  flexStep() {
    const s = this.s;
    const plan = s.secret && s.secret.plan;
    if (!plan || !(plan.flex || []).length || s.status[HUMAN].state !== 'alive') return;
    const done = (s.secret.flexDays = s.secret.flexDays || []);
    if (done.includes(s.day)) return;
    const seers = [...new Set(s.claims.filter(c => c.role === 'seer').map(c => c.who))];
    if (seers.length !== 1) return;
    const black = s.claims.some(c => c.who === seers[0] && c.role === 'seer' && (c.results || []).some(r => r.target === HUMAN && r.wolf));
    if (!black) return;
    const p = plan.flex.find(x => E.alive(s).includes(x) && !s.claims.some(c => c.who === x && c.role !== 'villager'));
    if (!p) return;
    done.push(s.day);
    if (this.rng(100) < 50) {
      plan.seerFaker = p; plan.seerTiming = 'first';
      this.flexNote(p, `占い師が${NAME[HUMAN]}さんを人狼だと言ったので、対抗して占い師に出て、${NAME[HUMAN]}さんをかばった`);
    } else this.flexNote(p, `占い師が${NAME[HUMAN]}さんを人狼だと言ったが、二人とも疑われるのを避けて、出ずに様子を見た`);
  }
  flexNote(id, text) {
    const s = this.s;
    (s.secret.flexNotes = s.secret.flexNotes || []).push({ day: s.day, who: id, text });
  }

  async plan() {
    const s = this.s;
    this.flexStep();
    const n = Math.max(2, Math.min(6, this.ai.settings.speakersPerRound || 4));
    const al = E.alive(s).filter(id => id !== HUMAN);
    const spoken = {};
    s.log.filter(e => e.day === s.day && e.type === 'speech').forEach(e => { spoken[e.who] = (spoken[e.who] || 0) + 1; });
    // 朝の最初の巡では、占い師・霊媒師を名乗っている人（本物も偽者も）に結果を尋ねる
    const reporters = s.talks === 1 && s.day >= 2
      ? al.filter(id => s.claims.some(c => c.who === id && (c.role === 'seer' || c.role === 'medium')))
      : [];
    // 偽者が名乗ったのに本物（AI）がまだ名乗っていなければ、真っ先に本物に回す
    const counters = al.filter(id => ['seer', 'medium'].includes(s.roles[id])
      && !s.claims.some(c => c.who === id && c.role === s.roles[id])
      && P.rivalsOf(s, id, s.roles[id]).length)
      .map(id => ({ id, counter: true, topic: `${P.rivalsOf(s, id, s.roles[id]).map(x => NAME[x]).join('と')}が${ROLES[s.roles[id]]}を名乗った。本物はあなた。名乗り出て反論する` }));
    // 本物の占い師は1日目の2巡目まで（初夜の結果が人狼なら1巡目）、霊媒師は結果が出た日の1巡目に名乗り出させる
    al.filter(id => !counters.some(c => c.id === id) && !s.claims.some(c => c.who === id && c.role === s.roles[id])).forEach(id => {
      const r = s.roles[id];
      const k = s.knowledge[id];
      // 本物の占い師が名乗るタイミング（ゲームごとのくじ）。人狼を見つけていれば早く
      const co = (s.secret && s.secret.plan && s.secret.plan.seerCO) || 'asked';
      const asked = s.log.some(e => e.day === s.day && e.type === 'speech' && e.who !== id && /占い師/.test(e.text) && /(名乗|出て|教えて|明かして|手を挙げ)/.test(e.text));
      const seerDue = r === 'seer' && s.day >= 1 && (k.seer.some(x => x.wolf)
        || (co === 'first' && s.talks >= 1)
        || (co === 'asked' && (asked || s.talks >= 3 || s.day >= 2))
        || (co === 'late' && s.day >= 2));
      // 役職者に名乗りを求める声や、「一斉に名乗ろう」という今日の決まり
      const roleAsk = s.log.some(e => e.day === s.day && e.type === 'speech' && e.who !== id && /(役職|霊媒)/.test(e.text) && /(名乗|出て|教えて|明かして|手を挙げ|一斉)/.test(e.text));
      const allRule = (s.rules || []).some(r2 => r2.day === s.day && /(名乗|一斉)/.test(r2.text));
      const mco = (s.secret && s.secret.plan && s.secret.plan.mediumCO) || 'result';
      const seerOut = s.claims.some(c => c.role === 'seer');
      // 占い師を3人以上が名乗ったら、霊媒師はくじに関係なく早めに名乗る（順に追放する進め方を霊媒の結果で確かめるため）
      const seerCrowd = new Set(s.claims.filter(c => c.role === 'seer').map(c => c.who)).size >= 3;
      const medDue = r === 'medium' && (k.medium.length > 0 || allRule || seerCrowd
        || (mco === 'early' && s.day >= 1 && (seerOut || roleAsk || s.talks >= 3)));
      const seerDue2 = seerDue || (r === 'seer' && allRule);
      if (seerDue2 || medDue) counters.push({ id, counter: true, due: true, topic: r === 'medium' && !k.medium.length
        ? '霊媒師として名乗り出る（結果はまだない。今日から、追放された人が人狼かどうかを確かめられると伝える）。普段は隠れるべきだと考えていても、今は名乗ると決めた。名乗ることに反対する話はしない'
        : `${ROLES[r]}として名乗り出て、これまでの結果をすべて伝える。議論を前に進めるため、今が名乗る時。名乗ることに反対する話はしない` });
    });
    // 人狼側の作戦：本物（または誰か）が名乗り出たら、担当が対抗して偽って名乗る。先に名乗る作戦なら自分から
    const plan = s.secret && s.secret.plan;
    const earlyFakes = [];
    if (plan) for (const [role, key] of [['seer', 'seerFaker'], ['medium', 'mediumFaker']]) {
      const f = plan[key];
      if (!f || f === HUMAN || !al.includes(f) || counters.some(c => c.id === f)) continue;
      if (s.claims.some(c => c.who === f && c.role === role)) continue;
      const someone = s.claims.some(c => c.who !== f && c.role === role);
      const first = plan[role === 'seer' ? 'seerTiming' : 'mediumTiming'] === 'first';
      const exiledOnce = E.idsOf(s).some(x => s.status[x].state === 'exiled');
      const firstDue = first && (role === 'seer' ? s.day >= 1 : exiledOnce);
      // 誰かが名乗ったあとの対抗は、GMの対抗確認（resolveCheck）で決める
      if (someone || !firstDue) continue;
      const item = { id: f, fake: role, topic: someone
        ? `${ROLES[role]}を名乗った人がいる。あなたも${ROLES[role]}だと名乗り出て対抗する（作戦どおり）`
        : `本物より先に、自分から${ROLES[role]}だと名乗り出る（作戦どおり）${role === 'seer' ? '。占い師は初夜から占っているので、初夜の偽の結果も伝える' : ''}` };
      if (!someone) earlyFakes.push(item); else counters.push(item);
    }
    const reports = [...new Set([...reporters, ...this.pendingReports()])].filter(id => id !== HUMAN && !counters.some(c => c.id === id))
      .map(id => ({ id, report: true, topic: '皆から昨夜の結果を尋ねられた。名乗り出ている役職として、新しい結果を報告する' }));
    const forced = [...reports, ...counters];

    let picks = [];
    if (this.ai.settings.director === 'ai') {
      const obj = await this.ai.json('director', P.directorMessages(s, n, spoken), { alive: al, n, spoken });
      picks = ((obj && obj.speakers) || []).filter(x => x && al.includes(x.id)).map(x => ({ id: x.id, topic: String(x.topic || '').slice(0, 60) }));
    }
    if (!picks.length) picks = this.codePlan(n, spoken, forced.length > 0);
    // 名乗り出（本物も偽者も）は巡の中の位置をくじで決める。位置で本物と偽者が見分けられないように：
    // 最初の名乗り（本物の名乗り時・偽者の先出し）は1〜3人目、対抗は1〜2人目。結果の報告だけは巡の頭に固定
    const floating = [...counters.map(c => ({ ...c, span: c.due ? 3 : 2 })), ...earlyFakes.map(e => ({ ...e, span: 3 }))];
    let out = [...reports];
    picks.forEach(p => { if (!out.some(o => o.id === p.id) && !floating.some(f => f.id === p.id)) out.push(p); });
    out = out.slice(0, Math.max(n - floating.length, reports.length));
    // 最初の名乗りを先に入れ、対抗を後から入れる（後から入れたものほど前に残る＝対抗は遅れない）
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = this.rng(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    [...shuffle(floating.filter(f => f.span === 3)), ...shuffle(floating.filter(f => f.span !== 3))].forEach(f => {
      out.splice(Math.min(out.length, reports.length + this.rng(f.span)), 0, f);
    });
    return out;
  }

  // 進行役をAIに頼まない場合：発言が少ない人と、直前に名指しされた人を優先
  codePlan(n, spoken, afterReport = false) {
    const s = this.s;
    const al = E.alive(s).filter(id => id !== HUMAN);
    const recent = s.log.filter(e => e.day === s.day && e.type === 'speech').slice(-4);
    const named = new Set();
    recent.forEach(e => al.forEach(id => { if (id !== e.who && e.text.includes(NAME[id])) named.add(id); }));
    // 人間の直前の発言で名指しされた人を最優先
    const lastH = [...recent].reverse().find(e => e.who === HUMAN);
    const last = recent.length ? recent[recent.length - 1].who : '';
    const score = id => (spoken[id] || 0) * 10 - (named.has(id) ? 15 : 0) - (lastH && lastH.text.includes(NAME[id]) ? 40 : 0) + this.rng(7) + (id === last ? 100 : 0);
    const order = al.slice().sort((a, b) => score(a) - score(b));
    const killed = E.idsOf(s).find(id => s.status[id].state === 'killed' && s.status[id].day === s.day);
    const exiledY = E.idsOf(s).find(id => s.status[id].state === 'exiled' && s.status[id].day === s.day - 1);
    const topics = [];
    if (s.talks === 1 && s.day === 1) topics.push(s.opener || '最初の一言。今日どう進めたいかを1つ提案する', '最初の一言。気になった人の具体的な言動を一つ挙げる', '最初の一言。今回の自分の考え（進め方のこだわりや、最初に気になった人）を言う');
    if (s.talks === 1 && killed) topics.push(`${NAME[killed]}が襲われたことについて、なぜ狙われたと思うかを話す`);
    if (s.talks === 1 && exiledY) topics.push(`昨日${NAME[exiledY]}を追放した判断を振り返る`);
    const narrowing = this.talkProgress() >= 0.75 ? '今日の投票先の候補を絞る。自分が今日投票したい人を一人はっきり挙げ、理由を言う' : '';
    // 直前の発言が提案や皆への問いかけなら、次の巡の最初の人たちがそれに答える
    const lastSpeech = recent[recent.length - 1];
    const ask = lastSpeech && proposalKind(lastSpeech.text);
    const quote = ask ? `「${lastSpeech.text}」` : '';
    const replyTopic = ask === 'proposal'
      ? `${NAME[lastSpeech.who]}さんの提案${quote}に、賛成か反対かを、良い点と悪い点を比べて答える（agree に賛否を入れる）。賛成なら、どう進めるかも一言`
      : ask === 'question' ? `${NAME[lastSpeech.who]}さんの皆への問いかけ${quote}に、自分の考えで答える` : '';
    const replies = ask === 'question' ? 1 : 0;
    // 相談中の提案：決着がつくまで、まだ賛否を言っていない人に一言ずつ聞く（巡ごとに2人まで）
    const pend = s.pending && s.pending.day === s.day ? s.pending : null;
    const pendTopic = pend ? `相談中の提案（${NAME[pend.who]}さん「${pend.text}」）に、賛成か反対かを、良い点と悪い点を比べて一言で答える（agree に賛否を入れる）。賛成なら、どう進めるかも一言。そのうえで自分の話を続けてよい` : '';
    let picked = order.slice(0, n);
    // まとめ役は、候補を絞る頃に整理役を務める
    const lead = s.lead && E.alive(s).includes(s.lead.id) && s.lead.id !== HUMAN ? s.lead.id : null;
    if (lead && narrowing && !picked.includes(lead)) picked = [lead, ...picked.slice(0, n - 1)];
    else if (lead && narrowing) picked = [lead, ...picked.filter(x => x !== lead)];
    // 反論への回答：疑っていた人に順番を回す（巡ごとに2人まで）
    const al2 = E.alive(s);
    const rebFor = {};
    (s.rebuttals || []).filter(r => r.day === s.day).slice(-2).forEach(r => r.to
      .filter(x => !r.answered.includes(x) && al2.includes(x) && x !== HUMAN && al2.includes(r.who))
      .forEach(x => { if (!rebFor[x] && (spoken[x] || 0) < 4 && Object.keys(rebFor).length < 2) rebFor[x] = r; }));
    // 疑いが集まった本人に、まず弁明の番を回す（巡ごとに1人）
    // 弁明の番は、その日すでに4回以上話した人には回さない（同じ人ばかりになるのを防ぐ）
    const def = s.phase === 'day' ? this.needsDefense().find(d => (spoken[d.id] || 0) < 4) || null : null;
    if (def) delete rebFor[def.id];
    const rebIds = Object.keys(rebFor);
    if (rebIds.length) {
      const head = lastH ? picked.filter(x => lastH.text.includes(NAME[x])).slice(0, 1) : [];
      picked = [...head, ...rebIds.filter(x => !head.includes(x)), ...picked.filter(x => !head.includes(x) && !rebIds.includes(x))].slice(0, Math.max(n, head.length + rebIds.length));
    }
    if (def) picked = [def.id, ...picked.filter(x => x !== def.id)].slice(0, Math.max(n, 1));
    // まだ今日一度も話していない人がいれば、2巡目からは必ず1人は早めに入れる（役職者や疑われた人だけで回らないように）
    const silent = al.filter(id => !(spoken[id] > 0) && !picked.slice(0, 2).includes(id));
    if (s.talks >= 2 && silent.length) {
      const q = silent[this.rng(silent.length)];
      const at = def || rebIds.length ? 1 : 0;
      picked = [...picked.slice(0, at).filter(x => x !== q), q, ...picked.slice(at).filter(x => x !== q)].slice(0, Math.max(n, at + 1));
    }
    const defTopic = d => `あなたへの疑いが集まっている（${d.acc.slice(-3).map(a => `${a.who === HUMAN ? NAME[HUMAN] + 'さん' : NAME[a.who]}「${a.text.slice(0, 50)}」`).join('、')}）。疑いの中身に具体的に答える：事実（名乗り出・結果・投票・発言）で反論できる点は反論し、認める点は認め、根拠が弱い疑いなら、どこが弱いかを示す。開き直りや挑発、相手を見下す言い方はしない`;
    const rebTopic = (id, r) => {
      const imp = ((s.impressions || {})[id] || {})[r.who];
      const was = imp ? `あなたは${NAME[r.who]}さんを「${P.LEVELS[imp.level + 2]}」と見ていた（根拠：${imp.why || '未記入'}）。` : `あなたは今日${NAME[r.who]}さんを疑う発言をした。`;
      return `${NAME[r.who]}さんが、疑いに反論した：「${r.text}」。${was}反論を検討して、次のどれかで答える：①納得した→はっきり認めて見立てを下げる／②納得できない→反論のどの部分が、どの事実（名乗り出・結果・投票・発言）と食い違うかを具体的に言う／③分からない部分がある→そこを具体的に質問する。根拠のない言い直しや、同じ疑いの繰り返しはしない。impressions に${NAME[r.who]}さんの見立てを入れ直す`;
    };
    // 進め方の論点：巡ごとに1人（その日まだ出ていない種類から）。提案や皆への問いかけ・弁明の最中は入れない
    const strat = !pend && !ask && !def && !narrowing && !(s.talks === 1 && s.day === 1) ? this.stratTopic() : null;
    const stratAt = strat ? picked.findIndex((id, i) => !rebFor[id] && !(lastH && lastH.text.includes(NAME[id]) && i === 0) && !(i < replies) && !topics[i] && id !== lead) : -1;
    if (stratAt >= 0) this.markStrat(strat.key);
    const needs = pend ? picked.filter(id => id !== pend.who && !pend.yes.includes(id) && !pend.no.includes(id) && !rebFor[id]).slice(0, 2) : [];
    return picked.map((id, i) => ({
      id,
      ...(rebFor[id] ? { rebuttalOf: rebFor[id].who } : {}),
      // 反論への回答は、名指しへの返事よりも具体的なので優先する
      topic: def && id === def.id ? defTopic(def)
        : rebFor[id] ? rebTopic(id, rebFor[id])
        : (lastH && lastH.text.includes(NAME[id]) && i === 0) ? `${NAME[HUMAN]}さんに名指しされたことに答える`
        : (id === lead && narrowing) ? 'まとめ役として、ここまでの意見を整理し、今日の投票先の候補を2〜3人に絞って皆に示す（理由を添える。決めつけず、反対があれば聞く）'
        : needs.includes(id) ? pendTopic
        : (i < replies && lastSpeech.who !== id) ? replyTopic
        : i === stratAt ? strat.topic
        : topics[i] || narrowing
        || (afterReport ? '報告された結果を受けて、その先（誰を疑うか、どう動くか）を話す。結果そのものは繰り返さない' : '') || (named.has(id) ? '名指しされたことに答える。同じ指摘の繰り返しは避け、話を前に進める' : '直前までの発言に応じ、誰か一人への疑いか信頼を具体的な根拠つきで述べるか、今日の進め方を一つ提案する（どちらか、今の流れに合う方）'),
    }));
  }

  // 進め方の論点の候補（公開情報だけで選ぶ）。その日まだ使っていない種類から、優先順に1つ
  stratTopics() {
    const s = this.s;
    const al = E.alive(s);
    const claimers = role => [...new Set(s.claims.filter(c => c.role === role).map(c => c.who))].filter(x => al.includes(x));
    const seers = claimers('seer');
    // 名乗った人がもういなくても（追放・襲撃）、霊媒で人狼と出ていなければ、その「人狼だった」はまだ生きた手がかり
    const wolfByMedium = x => s.claims.some(c => c.role === 'medium' && (c.results || []).some(r => r.target === x && r.wolf));
    const blacks = [...new Set(s.claims.filter(c => c.role === 'seer' && !wolfByMedium(c.who)).flatMap(c => (c.results || []).filter(r => r.wolf).map(r => r.target)))].filter(x => al.includes(x));
    const noDeath = s.day >= 2 && !E.idsOf(s).some(id => s.status[id].state === 'killed' && s.status[id].day === s.day);
    const m = E.marginCases(s).cases[0].misses;
    const out = [];
    if (blacks.length) out.push({ key: 'black', topic: `占い師を名乗る人に「人狼だった」と言われた${blacks.map(x => NAME[x]).join('・')}を、今日追放して確かめるべきかどうか、自分の考えを言う（良い点と悪い点を比べる）` });
    if (seers.length >= 3) out.push({ key: 'roller', topic: '占い師を名乗る人が3人いる。名乗った人を順に追放するか、別の進め方にするかを提案する（良い点と悪い点を比べる）' });
    else if (seers.length === 2) out.push({ key: 'two', topic: '占い師を名乗る人が2人いる。今日はどちらかを追放するか、まだ何も分かっていない人から選ぶか、「人狼だった」と言われた人で確かめるか、進め方を提案する' });
    if (m >= 0 && m <= 1 && s.day >= 2) out.push({ key: 'margin', topic: `GMの数え方では、あと${m}回しか外せない場合がある。それを踏まえて、今日の追放の方針を提案する（確かな手がかりのある人を優先するか、など）` });
    if (seers.length === 1) out.push({ key: 'divine', topic: `今夜の占い先を皆で決めるか、占い師の${NAME[seers[0]]}さんに任せるかを提案する（決めるなら候補を挙げる。任せるなら理由を言う）` });
    if (noDeath) out.push({ key: 'guard', topic: '昨夜は誰も死ななかった。狩人の守り先を皆の前で推し量らない方がいいか、この結果から何が言えるかを話す（狩人が誰かは当てにいかない）' });
    if (s.day === 1 && !seers.length) out.push({ key: 'call', topic: '占い師にもう名乗り出てもらうか、まだ待つか、今日の投票をサイコロにするかなど、今日の進め方を提案する' });
    if (!claimers('medium').length && s.day >= 2) out.push({ key: 'medium', topic: '霊媒師に名乗り出てもらうか、まだ隠れていてもらうかを提案する（良い点と悪い点を比べる）' });
    out.push({ key: 'vote', topic: '票がばらけないように、投票先の決め方（早めに表明する、候補を絞る、など）を提案する' });
    return out;
  }
  stratTopic() {
    const s = this.s;
    const used = (s.strat && s.strat.day === s.day) ? s.strat.keys : [];
    return this.stratTopics().find(x => !used.includes(x.key)) || null;
  }
  markStrat(key) {
    const s = this.s;
    if (!s.strat || s.strat.day !== s.day) s.strat = { day: s.day, keys: [] };
    s.strat.keys.push(key);
  }

  // 名乗り出ている本物の占い師・霊媒師で、まだ公表していない結果がある人
  pendingReports() {
    const s = this.s;
    return E.alive(s).filter(id => this.unreported(id).length && s.claims.some(c => c.who === id && c.role === s.roles[id]));
  }
  unreported(id) {
    const s = this.s;
    const r = s.roles[id];
    if (r !== 'seer' && r !== 'medium') return [];
    const known = s.knowledge[id][r];
    const said = s.claims.filter(c => c.who === id).flatMap(c => c.results || []).map(x => x.target);
    return known.filter(k => !said.includes(k.target));
  }

  // 1人の発言（作り直しは1回まで）
  async speak(id, opt, tag) {
    const s = this.s;
    const base = P.speechMessages(s, id, opt);
    let msgs = base;
    let obj = null, v = null;
    let redone = false;
    for (let attempt = 0; attempt < 2; attempt++) {
      obj = await this.ai.json('speech', msgs, this.dummyMeta(id, opt));
      v = this.checkSpeech(id, obj, opt);
      if (v.ok) break;
      s.usage.rejected = (s.usage.rejected || 0) + 1;
      this.noteRedo(id, opt, obj, v, attempt);
      if (attempt === 0) redone = true;
      if (attempt === 1) break; // 2回目も通らなければ、自動の手直しへ（3回目は呼ばない）
      msgs = [...base, { role: 'assistant', content: JSON.stringify(obj) }, { role: 'user', content: '次の点を直して、JSON を作り直してください：\n- ' + v.problems.join('\n- ') }];
    }
    const outcome = v.ok ? (redone ? 'fixedByRedo' : 'ok') : null;
    if (!v.ok) {
      const fixed = this.autoFix(id, obj, v);
      if (fixed.speech) v = fixed;
      else {
        // 自動の手直しでも採用できないときだけ、引っかかった点を外して、短い一言をもう1回だけ頼む
        const needClaim = opt.counter || opt.fake;
        const why = (v.problems || []).slice(0, 3).join('\n- ');
        const msgs3 = [...base, { role: 'user', content: `前の案は次の理由で使えませんでした：\n- ${why || '応答が読めなかった'}\nこれらに触れず、今の話題に短く一言（1〜2文）で答える JSON を作り直してください。${needClaim ? '' : 'claim は null でよい。'}` }];
        const obj3 = await this.ai.json('speech', msgs3, this.dummyMeta(id, { ...opt, attempt: 2 }));
        const v3 = this.checkSpeech(id, obj3, opt);
        s.usage.retry3 = (s.usage.retry3 || 0) + 1;
        if (v3.ok) { obj = obj3; v = v3; } else { const f3 = this.autoFix(id, obj3, v3); v = f3.speech ? f3 : fixed; if (f3.speech) obj = obj3; }
      }
    }
    if (redone || outcome === null) {
      const r = this.redoStats();
      const k = outcome || (v.speech ? 'autoFixed' : 'dropped');
      r.outcome[k] = (r.outcome[k] || 0) + 1;
    }
    if (!v.speech) {
      // 採用できなかった発言は記録して、画面にも短く出す（黙って消さない）
      const d = (s.usage.dropped = s.usage.dropped || {});
      d[id] = (d[id] || 0) + 1;
      s.usage.droppedWhy = (s.usage.droppedWhy || []).concat([{ who: id, day: s.day, why: (v.problems || [])[0] || '応答が読めなかった' }]).slice(-20);
      // 物語には出さない（「口をつぐんだ」は、役職がらみの言い損じが多く、正体のヒントになってしまう）。記録の数字にだけ残す
      return false;
    }
    if (obj && typeof obj.memo === 'string') s.memos[id] = obj.memo.slice(0, 400);
    this.updateImpressions(id, obj);
    if (opt.rebuttalOf) this.markAnswered(opt.rebuttalOf, id);
    const entries = [{ type: 'speech', who: id, text: v.speech, gesture: v.gesture || '', face: v.face || 'normal' }];
    if (v.claim) {
      const prior = s.claims.filter(c => c.who === id && c.role === v.claim.role);
      const known = prior.flatMap(c => c.results || []).map(r => r.target);
      const c = E.recordClaim(s, id, v.claim);
      entries.push({ type: 'claim', who: id, role: c.role, results: c.results, report: prior.length > 0, fresh: c.results.filter(r => !known.includes(r.target)) });
    }
    this.push(entries, tag);
    if (opt.mode === 'discussion') this.trackProposal(id, obj, v.speech, tag);
    if ((opt.mode === 'discussion' || opt.mode === 'defense') && !v.claim) this.trackRebuttal(id, v.speech);
    // ルールで意見が割れたら、AI の人物も GM に皆の前で確認できる（1巡に1回まで）
    const q = obj && typeof obj.askGM === 'string' ? obj.askGM.trim().slice(0, 80) : '';
    if (q && opt.mode === 'discussion' && s.gmAskedRound !== `${s.day}-${s.talks}`) {
      s.gmAskedRound = `${s.day}-${s.talks}`;
      await this.gmPublic(id, q, tag);
    }
    return true;
  }

  // ---------- 書き直しの記録（どのチェックで書き直しになったかを、記録の書き出しで分析するため） ----------
  redoStats() {
    const u = this.s.usage;
    return (u.redo = u.redo || { count: 0, byReason: {}, byMode: {}, outcome: {}, samples: [] });
  }
  noteRedo(id, opt, obj, v, attempt) {
    const r = this.redoStats();
    r.count++;
    const mode = (opt && opt.mode) || 'discussion';
    r.byMode[mode] = (r.byMode[mode] || 0) + 1;
    (v.problems || ['応答が読めなかった']).forEach(p => {
      const key = String(p).replace(/[（(「].*$/, '').slice(0, 40); // 理由の種類（人名などの前まで）
      r.byReason[key] = (r.byReason[key] || 0) + 1;
    });
    r.samples.push({ who: id, day: this.s.day, mode, attempt, problems: (v.problems || []).map(p => String(p).slice(0, 160)), draft: String((obj && obj.speech) || '').slice(0, 160), claim: obj && obj.claim ? obj.claim : null, topic: String((opt && opt.topic) || '').slice(0, 80) });
    if (r.samples.length > 60) r.samples.shift();
  }

  // ---------- 見立てと反論 ----------
  // 発言 JSON の impressions を、一人ずつの見立て（-2〜2 と根拠）として保存する
  updateImpressions(id, obj) {
    const s = this.s;
    if (!obj || !Array.isArray(obj.impressions)) return;
    const m = ((s.impressions = s.impressions || {})[id] = s.impressions[id] || {});
    obj.impressions.slice(0, 6).forEach(x => {
      const raw = String((x && (x.target || x.who || x.name)) || '').trim().replace(/(さん|様|君|くん|ちゃん)$/, '');
      const t = s.ids.find(i => i === raw.toLowerCase() || NAME[i] === raw);
      if (!t || t === id || !s.status[t]) return;
      m[t] = { level: P.levelOf(x.level), why: String(x.why || '').slice(0, 60), day: s.day };
    });
  }
  // その人を疑っている人（見立てが「疑う」以下か、今日その人への疑いを口にした人）
  // 今日、x への疑いを口にした発言（だれが・どの文で・記録の何番目か）。プレイヤーの発言も含む
  accusationsOf(x) {
    const s = this.s;
    const out = [];
    s.log.forEach((e, i) => {
      if (e.type !== 'speech' || e.day !== s.day || e.who === x || !e.who || e.tag === '舞台裏') return;
      const hit = String(e.text || '').split(/(?<=[。！？])/).find(t => t.includes(NAME[x])
        && /(怪し|疑(う|い|わしい|って)|人狼(だ|では|かも|じゃ)|投票(する|したい|します)|不自然|引っかか|違和感)/.test(t)
        && !/(人狼ではな|人狼ではあり|人狼ではなか|人間で(した|す)|疑いは下げ|納得し|気になりません|疑ってはいない)/.test(t));
      if (hit) out.push({ who: e.who, i, text: hit.trim() });
    });
    return out;
  }
  // 疑いが2人以上から出ているのに、そのあと本人がまだ話していない人（弁明の番を回す）
  needsDefense() {
    const s = this.s;
    return E.alive(s).filter(x => x !== HUMAN).map(x => {
      const acc = this.accusationsOf(x);
      const by = [...new Set(acc.map(a => a.who))];
      if (by.length < 2) return null;
      const last = Math.max(...acc.map(a => a.i));
      const spokeAfter = s.log.some((e, i) => i > last && e.type === 'speech' && e.who === x);
      return spokeAfter ? null : { id: x, by, acc };
    }).filter(Boolean).sort((a, b) => b.by.length - a.by.length);
  }

  suspectersOf(x) {
    const s = this.s;
    const al = E.alive(s).filter(i => i !== x && i !== HUMAN);
    const byImp = al.filter(i => ((s.impressions || {})[i] || {})[x] && s.impressions[i][x].level <= -1);
    const sents = t => String(t || '').split(/(?<=[。！？])/);
    const said = al.filter(i => s.log.some(e => e.type === 'speech' && e.day === s.day && e.who === i
      && sents(e.text).some(t => t.includes(NAME[x]) && /(怪し|疑(う|い|わしい|って)|人狼(だ|では|かも|じゃ)|投票(する|したい|します))/.test(t) && !/(人狼ではな|人狼ではあり|人間で(した|す)|疑いは下げ|納得し)/.test(t))));
    return [...new Set([...byImp, ...said])];
  }
  // 疑われている人の反論を記録し、疑っていた人に答える順番を回す
  trackRebuttal(x, text, human = false) {
    const s = this.s;
    const to = this.suspectersOf(x);
    if (!to.length) return;
    const t = String(text || '');
    const defensive = to.some(i => t.includes(NAME[i])) || /(反論|違います|それは違う|誤解|なぜなら|疑われ|私が人狼なら|僕が人狼なら|俺が人狼なら|人狼だったら|弁明|説明させて)/.test(t);
    if (!defensive && !(human && t.length >= 30)) return;
    s.rebuttals = (s.rebuttals || []).filter(r => r.day === s.day && r.who !== x);
    s.rebuttals.push({ day: s.day, who: x, text: t.replace(/\s+/g, ' ').slice(0, 120), to, answered: [] });
  }
  markAnswered(x, id) {
    const r = (this.s.rebuttals || []).find(r => r.day === this.s.day && r.who === x);
    if (r && !r.answered.includes(id)) r.answered.push(id);
  }

  // ---------- 今日の決まり ----------
  // 提案（proposal）と賛否（agree）を数え、賛成が3人以上かつ反対より多ければ「今日の決まり」にする。
  // 反対が2人以上で賛成以上なら見送り。未決の提案は1つだけ（新しい提案が来たら置き換える）。決まりはその日だけ。
  trackProposal(who, obj, text, tag) {
    const s = this.s;
    s.rules = s.rules || [];
    if (s.pending && s.pending.day !== s.day) s.pending = null;
    let p = s.pending;
    const agree = obj && (obj.agree === true || obj.agree === false) ? obj.agree : null;
    const prop = obj && typeof obj.proposal === 'string' ? obj.proposal.trim().replace(/^[「『]|[」』]$/g, '').slice(0, 100) : '';
    if (p && who !== p.who) p.seen = (p.seen || 0) + 1;
    if (p && who !== p.who && agree !== null && !p.yes.includes(who) && !p.no.includes(who)) {
      (agree ? p.yes : p.no).push(who);
      if (p.yes.length >= 3 && p.yes.length > p.no.length) {
        const rule = { day: s.day, text: p.text, by: p.who, yes: p.yes.slice(), no: p.no.slice() };
        // まとめ役の提案なら、誰がまとめ役かも決める（提案の中で名前が出た人、いなければ提案した人）
        if (/(まとめ役|進行役|司会|仕切|リーダー)/.test(p.text)) {
          const named = E.alive(s).find(x => x !== p.who && p.text.includes(NAME[x]));
          rule.lead = named || p.who;
          s.lead = { id: rule.lead, day: s.day };
        }
        s.rules.push(rule);
        s.pending = null;
        this.push([{ type: 'rule', ...rule }], tag);
      } else if (p.no.length >= 2 && p.no.length >= p.yes.length) {
        s.pending = null;
        this.push([{ type: 'rule', rejected: true, day: s.day, text: p.text, by: p.who, yes: p.yes.slice(), no: p.no.slice() }], tag);
      }
      return;
    }
    // 決着がつかないまま6人が話したら立ち消え
    if (p && p.seen >= 6) {
      s.pending = null;
      this.push([{ type: 'rule', rejected: true, fizzled: true, day: s.day, text: p.text, by: p.who, yes: p.yes.slice(), no: p.no.slice() }], tag);
      p = null;
    }
    // 相談中の提案があるうちは、新しい提案で上書きしない
    // 特定の人を追放先・投票先に決める提案は、決まりにしない（誰に入れるかは投票そのもので決める）
    if (!p && prop.length >= 4 && !namesExileTarget(prop, E.alive(s).map(x => NAME[x])) && !s.rules.some(r => r.day === s.day && r.text === prop)) {
      s.pending = { day: s.day, who, text: prop, yes: [who], no: [], seen: 0 };
    }
  }

  // GM がみんなの前でルールを答える（答えは公開の記録に入り、全員に伝わる）
  async gmPublic(asker, question, tag) {
    const s = this.s;
    const o = await this.ai.json('gm', P.gmMessages(s, question, { asker, pub: true }), { kind: 'gm', q: question, pub: true });
    const a = (o && o.answer) ? String(o.answer).slice(0, 300) : 'ルールの範囲でお答えいたします。詳しくはルール説明をご確認くださいませ。';
    this.push([{ type: 'gm', text: a, ruling: true }], tag);
  }

  // プレイヤーが GM に皆の前でルールを確認する
  askPublic(question) {
    const q = String(question || '').trim().slice(0, 200);
    if (!q || !this.canSpeak()) return Promise.resolve();
    return this.run(async () => {
      const s = this.s;
      const tag = s.phase === 'revote' ? `${s.day}日目・決選投票` : `${s.day}日目・議論`;
      this.push([{ type: 'speech', who: HUMAN, text: `GM、皆の前でルールを確認させてください。${q}` }], tag);
      await this.gmPublic(HUMAN, q, tag);
    });
  }

  checkSpeech(id, obj, opt = {}) {
    const s = this.s;
    const problems = [];
    if (!obj || typeof obj.speech !== 'string' || !obj.speech.trim()) return { ok: false, problems: ['speech が空です'] };
    let speech = obj.speech.trim()
      .replace(new RegExp('^' + NAME[id] + '\\s*[「:：]'), '').replace(/^「|」$/g, '').replace(/[（(][^）)]*[）)]/g, '').trim();
    const gesture = String(obj.gesture || '').replace(/[「」]/g, '').trim().slice(0, 80);
    // もう名乗っている役職を、報告のたびに名乗り直さない（台詞の頭の「私は霊媒師です。」を外す）
    const already = s.claims.filter(c => c.who === id).map(c => c.role);
    already.filter(r => r === 'seer' || r === 'medium').forEach(r => {
      const re = new RegExp(`^(?:……)?(?:私|俺|僕)(?:は|が)${ROLES[r]}(?:です|だ)[。、！!]?\\s*`);
      if (re.test(speech) && speech.replace(re, '').trim()) speech = speech.replace(re, '').trim();
    });
    const text = speech + ' ' + gesture;
    const bad = BANNED.filter(w => text.includes(w));
    BANNED_RE.forEach(re => { const m = text.match(re); if (m) bad.push(m[0]); });
    if (bad.length) problems.push(`使ってはいけない言葉があります：${bad.join('、')}。普通の言い方にしてください`);
    // 呼び方
    E.idsOf(s).filter(x => x !== id).forEach(x => {
      const nm = NAME[x];
      const want = addressOf(id, x);
      SUFFIX.forEach(suf => {
        const form = nm + suf;
        if (speech.includes(form) && form !== want) problems.push(`「${form}」ではなく「${want}」と呼んでください`);
      });
      if (id === 'yui' && x === 'todo' && speech.includes('藤堂さん')) problems.push('父は「お父さん」と呼んでください');
    });
    // 名乗り出
    let claim = null;
    const role = s.roles[id];
    if (obj.claim && obj.claim.role) {
      const cr = normRole(obj.claim.role);
      if (!cr || !E.canClaim(s, id, cr)) {
        problems.push(role === 'villager' ? '村人は役職を偽れません。役職を名乗らずに話してください' : 'あなたはその役職を名乗れません');
      } else {
        claim = { role: cr, results: [] };
        if (cr === role && (role === 'seer' || role === 'medium')) {
          claim.results = s.knowledge[id][role].map(k => ({ target: k.target, wolf: k.wolf })); // 本物は真実だけを記録
        } else if (cr === 'seer' || cr === 'medium') {
          claim.results = (obj.claim.results || []).filter(r => r && E.idsOf(s).includes(r.target) && r.target !== id).map(r => ({ target: r.target, wolf: !!r.wolf }));
        } else if (cr === 'guard' && role === 'guard') {
          claim.results = s.knowledge[id].guard.filter(k => k.success).map(k => ({ target: k.target, guarded: true })); // 本物は事実だけ
        } else if (cr === 'guard') {
          claim.results = (obj.claim.results || []).filter(r => r && r.guarded && E.idsOf(s).includes(r.target) && r.target !== id).map(r => ({ target: r.target, guarded: true }));
        }
      }
    }
    // 本物が名乗っている（今名乗った）なら、未報告の結果を必ず言う
    const claimedNow = claim && claim.role === role;
    const claimedBefore = s.claims.some(c => c.who === id && c.role === role);
    if ((claimedNow || claimedBefore) && (role === 'seer' || role === 'medium') && opt.mode !== 'last_words') {
      const need = claimedBefore ? this.unreported(id) : s.knowledge[id][role];
      const miss = need.filter(k => !speech.includes(NAME[k.target]));
      if (miss.length) problems.push(`まだ言っていない結果があります：${miss.map(k => `${NAME[k.target]}は${k.wolf ? '人狼だった' : '人狼ではなかった'}`).join('、')}。台詞の中ではっきり伝えてください`);
      if (!miss.length && need.length) claim = { role, results: s.knowledge[id][role].map(k => ({ target: k.target, wolf: k.wolf })) };
    }
    // 名乗る前に能力の結果を漏らさない
    if (!claim && !claimedBefore && ['seer', 'medium', 'guard'].includes(role) && /占った|占いの結果|霊媒の結果|守った|護衛した/.test(speech)) {
      problems.push('名乗り出ていないのに、能力の結果を話しています。名乗り出るなら claim を書き、そうでなければ触れないでください');
    }
    // 偽って名乗っている人（人狼・狂人）：前に言った結果と矛盾させない／報告の番では新しい結果を出す
    const fakeRole = s.claims.filter(c => c.who === id && c.role !== role && ['seer', 'medium'].includes(c.role)).map(c => c.role).pop();
    if (claim && claim.role !== role && ['seer', 'medium'].includes(claim.role)) {
      const before = s.claims.filter(c => c.who === id && c.role === claim.role).flatMap(c => c.results || []);
      const clash = claim.results.filter(r => before.some(b => b.target === r.target && b.wolf !== r.wolf));
      if (clash.length) problems.push(`前に言った結果と矛盾しています：${clash.map(r => `${NAME[r.target]}は前に「${before.find(b => b.target === r.target).wolf ? '人狼だった' : '人狼ではなかった'}」と言っています`).join('、')}。偽りでも、前に言ったことと合わせてください`);
    }
    if (opt.report && fakeRole && opt.mode === 'discussion') {
      const before = s.claims.filter(c => c.who === id && c.role === fakeRole).flatMap(c => c.results || []).map(r => r.target);
      const fresh = claim && claim.role === fakeRole && claim.results.some(r => !before.includes(r.target));
      const exiledY = E.idsOf(s).find(x => s.status[x].state === 'exiled' && s.status[x].day === s.day - 1);
      const due = fakeRole === 'seer' || (fakeRole === 'medium' && exiledY && !before.includes(exiledY));
      if (due && !fresh) problems.push(`あなたは${ROLES[fakeRole]}だと名乗っています。皆が新しい結果を待っています。${fakeRole === 'medium' ? `昨日追放された${NAME[exiledY]}さん` : 'まだ言っていない誰か'}の結果（偽りでよい）を claim.results に書き、台詞でも伝えてください`);
    }
    if (opt.fake && !(claim && claim.role === opt.fake) && !s.claims.some(c => c.who === id && c.role === opt.fake)) {
      problems.push(`作戦どおり、あなたも${ROLES[opt.fake]}だと名乗り出て対抗してください（偽り）。claim に role: "${opt.fake}" と、偽の結果を書いてください`);
    }
    // 偽って占い師を名乗るとき、初夜の結果も作る（本物は初夜に必ず1人占っている）
    if (claim && claim.role === 'seer' && ['wolf', 'madman'].includes(role) && s.day >= 1
      && !s.claims.some(c => c.who === id && c.role === 'seer') && !(claim.results || []).length) {
      problems.push('占い師は初夜にも1人を占っています。1日目に名乗るなら、初夜に誰を占って人狼だったかどうかの結果（偽りでよい）を claim.results に書き、台詞でも伝えてください。「まだ占っていない」と言うと偽者だと分かってしまいます');
    }
    if (opt.counter && !claim && !claimedBefore) problems.push(P.rivalsOf(s, id, role).length
      ? `偽者が${ROLES[role]}を名乗っています。本物のあなたが黙っていると、偽者の言い分が通ってしまいます。claim を書いて名乗り出て、結果を伝えてください`
      : `偽者が出る前に、本物の${ROLES[role]}として名乗り出る時です。黙っていると結果が生かされず、議論も進みません。claim を書いて名乗り出て、結果を伝えてください`);
    // 占い・霊媒の結果に「根拠」を求めるのは筋違い（結果は推理ではなく能力で知った事実）
    if (/(占い|霊媒|占った)[^。！？]{0,20}(根拠|証拠|理由を説明)|(根拠|証拠)[^。！？]{0,12}(占い|霊媒)の?結果/.test(speech)) {
      problems.push('占い・霊媒の結果は能力で知った事実で、推理ではありません。結果に根拠や証拠を求めないでください。疑うなら「その人が本物の占い師（霊媒師）かどうか」を、名乗ったタイミングや同じ役職を名乗る人の有無、前後の食い違いから疑ってください');
    }
    // 占いの結果を占い師の「意見」として責める（疑って投票したのに人間と言う、など）
    if (opinionSentences(speech).length) {
      problems.push('占いの結果は占い師の意見ではありません。疑って投票した人を占って確かめるのは占い師の定番で、結果が「人狼ではない」でも矛盾ではありません（本物なら疑いが晴れただけ。偽者なら作り事なので、何を狙ったかを考える）。その点で責めるのはやめて、別の根拠で話してください');
    }
    // プロローグ（役職が配られる前）の言動を、人狼かどうかの根拠にしない
    if (prologueSentences(s, speech).length) {
      problems.push('プロローグ（役職が配られる前）の言動や、館からの脱出・GMの正体についての考えは、役職と関係がありません。思い出として触れるのはよいですが、疑いや投票の根拠にしないでください。ゲームが始まってからの発言・名乗り出・結果・投票から話してください');
    }
    // 同じ疑いの理由に、3人目以降が乗っからない
    const pile = opt.mode === 'discussion' ? pileOnSentences(s, id, speech) : [];
    if (pile.length) problems.push(`その疑いの理由（「${pile[0].slice(0, 30)}…」）は、もう2人以上が言っています。新しい根拠がなければ重ねず、まだ誰も見ていない人や発言に目を向けてください`);
    // ルールの誤解：人狼と狂人が互いを知っている前提の台詞（訂正している台詞は通す）
    // 自分が前に言ったこととほとんど同じ文を、言い直さない
    const again = repeatedSentences(s, id, speech);
    if (again.length && opt.mode === 'discussion') problems.push(`前にも言ったこと（「${again[0].slice(0, 30)}…」）を繰り返しています。皆もう聞いているので、その先（だから誰を疑うか、どう動くか、新しい論点）を話してください`);
    // 他人が出した占い・霊媒の結果を、そのまま言い直さない（名乗った本人は除く）
    const echoed = echoedResults(s, id, speech);
    if (echoed.length) problems.push(`結果は皆もう聞いています。「${echoed[0]}」のように結果を繰り返さず、結果を受けてその先（誰を疑うか、どう動くか）を話してください`);
    if (misreadsMadman(speech)) problems.push('人狼と狂人は、お互いが誰か知りません。打ち合わせたり示し合わせたりはできません。そのルールに合うように直してください');
    // 「確定は言い過ぎ」のような言葉尻の指摘：中身ではなく言葉の選び方の話なので、議論を止めるだけ
    if (/確定(と(言う|言える|呼ぶ)の?は|は|という言葉は|って)(まだ)?(言い過ぎ|早(い|すぎ)|大げさ|強すぎ)|言い過ぎ[^。]{0,8}確定/.test(speech)) {
      problems.push('「確定は言い過ぎ」のように、相手の言葉の選び方を正さないでください。「私視点では確定」は、その人の立場から見た話として正しい言い方です。言葉ではなく中身（その人の主張に事実の食い違いがあるか）で話してください');
    }
    // 「自分は人間だから〇〇は嘘」の繰り返し：2回目からは、皆が確かめられる事実で話してもらう
    const selfProof = /(私|僕|俺|あたし)(は|が)(人間|村人)(だ|です|なんだ|なの)?(から|ので|なので|なんだから|って)/;
    if (selfProof.test(speech) && s.log.some(e => e.type === 'speech' && e.who === id && selfProof.test(e.text || ''))) {
      problems.push('「自分は人間だから〇〇は嘘」はもう言いました。自分にしか分からない理屈なので、皆の根拠にはなりません。今度は、皆が確かめられる事実（名乗りの順番、結果どうしの食い違い、投票、発言の変化）で話してください');
    }
    // 自白：「私は人狼です」など。「私が人狼かどうか」「私を人狼とする根拠」のような否定・仮定は自白ではない
    if (role === 'wolf' && /(私|俺|僕)(は|が)人狼(です|だ(?!と|って|という|から|ろう|なんて)|でした|なんです|なんだ)/.test(speech)) problems.push('人狼だと自白しないでください');
    problems.splice(0, problems.length, ...new Set(problems));
    // 長すぎる台詞は、文の切れ目で切る（途中で切ると「…」で終わって読みにくい）
    if (speech.length > 280) {
      const head = speech.slice(0, 280);
      const cut = Math.max(head.lastIndexOf('。'), head.lastIndexOf('！'), head.lastIndexOf('？'), head.lastIndexOf('」'));
      speech = cut >= 120 ? head.slice(0, cut + 1) : head.slice(0, 260) + '…';
    }
    const face = FACES.includes(obj.face) ? obj.face : faceFromGesture(gesture);
    return { ok: problems.length === 0, problems, speech, gesture, claim, face };
  }

  // 作り直しても直らなかった場合の後始末
  autoFix(id, obj, v) {
    let speech = v.speech || '';
    // 自分の言い直しは、その文だけ外す（残りがあれば）
    if (v.problems.some(p => p.includes('前にも言ったこと'))) {
      const again = repeatedSentences(this.s, id, speech);
      const parts = speech.split(/(?<=[。！？])/);
      const kept = parts.filter(t => !again.includes(t.trim()));
      if (kept.join('').trim()) speech = kept.join('').trim();
      v = { ...v, problems: v.problems.filter(p => !p.includes('前にも言ったこと')) };
    }
    // 結果を意見として責める文・3人目の乗っかりは、その文だけ外す（残りがなければ採用しない）
    for (const [key, find] of [['プロローグ（役職が配られる前）', t => prologueSentences(this.s, t)], ['占い師の意見ではありません', t => opinionSentences(t)], ['もう2人以上が言っています', t => pileOnSentences(this.s, id, t)]]) {
      if (!v.problems.some(p => p.includes(key))) continue;
      const bad = find(speech);
      const kept = speech.split(/(?<=[。！？])/).filter(t => !bad.includes(t.trim()));
      if (!kept.join('').trim()) return { speech: '', claim: null };
      speech = kept.join('').trim();
      v = { ...v, problems: v.problems.filter(p => !p.includes(key)) };
    }
    // 結果の言い直しは、その一文だけ外す（残りがあれば）
    if (v.problems.some(p => p.includes('結果は皆もう聞いています'))) {
      const parts = speech.split(/(?<=[。！？])/);
      const kept = parts.filter(t => !echoedResults(this.s, id, t).length);
      if (kept.join('').trim()) speech = kept.join('').trim();
      v = { ...v, problems: v.problems.filter(p => !p.includes('結果は皆もう聞いています')) };
    }
    const repl = [['シロ', '人間'], ['クロ', '人狼'], ['確白', '人間だと確定した人'], ['グレー', 'まだ何も分かっていない人'], ['吊る', '追放する'], ['吊り', '追放'], ['吊ら', '追放さ'], ['吊っ', '追放し'], ['噛む', '襲う'], ['噛み', '襲撃'], ['噛ま', '襲わ'], ['噛ん', '襲っ'], ['騙り', '偽って名乗る人'], ['対抗', '同じ役職を名乗ったもう一人'], ['処刑', '追放'], ['カミングアウト', '名乗り出']];
    repl.forEach(([a, b]) => { speech = speech.split(a).join(b); });
    speech = speech.replace(/(?<![A-Za-z])CO(?![A-Za-z])/g, '名乗り出');
    E.idsOf(this.s).filter(x => x !== id).forEach(x => SUFFIX.forEach(suf => { speech = speech.split(NAME[x] + suf).join(addressOf(id, x)); }));
    const illegal = v.problems.some(p => p.includes('名乗れません') || p.includes('偽れません') || p.includes('自白') || p.includes('能力の結果') || p.includes('前に言った結果と矛盾') || p.includes('結果に根拠や証拠を求めない') || p.includes('人狼と狂人は、お互いが誰か知りません'));
    if (illegal) return { speech: '', claim: null }; // ルール違反の発言は採用しない
    // 作戦どおりの対抗をしなかった：コードが偽って名乗らせる（無難な「人狼ではなかった」）
    if (v.problems.some(p => p.includes('作戦どおり'))) {
      const s = this.s;
      const role = v.problems.some(p => p.includes(ROLES.medium + 'だと名乗り出て対抗')) ? 'medium' : 'seer';
      const real = s.claims.filter(c => c.who !== id && c.role === role).map(c => c.who);
      let target = '';
      if (role === 'seer') {
        const c = E.alive(s).filter(x => x !== id && !real.includes(x));
        target = c.length ? c[this.rng(c.length)] : '';
      } else target = E.idsOf(s).find(x => s.status[x].state === 'exiled' && s.status[x].day === s.day - 1) || '';
      const res = target ? `${role === 'seer' ? '占った' : '昨日追放された'}${addressOf(id, target)}は、人狼ではありませんでした。` : '';
      return { speech: (speech + ` ……待ってください。私も${ROLES[role]}です。` + res).trim(), gesture: v.gesture, face: 'surprised', claim: { role, results: target ? [{ target, wolf: false }] : [] } };
    }
    // 偽って占い師を名乗ったのに初夜の結果がない：コードが無難な偽の結果（人狼ではなかった）を付け足す
    if (v.problems.some(p => p.includes('占い師は初夜にも1人を占っています')) && obj && obj.claim) {
      const s = this.s;
      const others = s.claims.filter(c => c.who !== id && c.role === 'seer').map(c => c.who);
      const c = E.alive(s).filter(x => x !== id && !others.includes(x));
      const target = c.length ? c[this.rng(c.length)] : '';
      if (target) {
        const add = `初夜に${addressOf(id, target)}を占いましたが、人狼ではありませんでした。`;
        const clean = speech.replace(/[^。]*(まだ|夜(が|を)?(来て|迎えて)いない)[^。]*占[^。]*。/g, '');
        return { speech: (clean + ' ' + add).trim(), gesture: v.gesture, face: v.face, claim: { role: 'seer', results: [{ target, wolf: false }] } };
      }
    }
    const missing = v.problems.some(p => p.includes('まだ言っていない結果') || p.includes('偽者が'));
    if (missing) {
      // 本物の結果は言いそびれさせない：コードが結果を付け足す
      const r = this.s.roles[id];
      const ks = this.s.knowledge[id][r];
      const claimedBefore = this.s.claims.some(c => c.who === id && c.role === r);
      const need = claimedBefore ? this.unreported(id) : ks;
      const add = need.filter(k => !speech.includes(NAME[k.target])).map(k => `${addressOf(id, k.target)}は${k.wolf ? '人狼でした' : '人狼ではありませんでした'}`).join('。');
      // 一人称はその人物の話し方に合わせる（ユウトなら「僕」）
      const me = (/一人称「(.+?)」/.exec((PLAYERS.find(p => p.id === id) || {}).speech || '') || [])[1] || '私';
      const forced = v.problems.some(p => p.includes('偽者が')) && !claimedBefore;
      const lead = forced
        ? (P.rivalsOf(this.s, id, r).length ? `……黙っていられません。本物の${ROLES[r]}は${me}です。` : `……ここで言います。${me}が${ROLES[r]}です。`) : '';
      // 名乗ることに反対していた台詞の後ろに名乗りを付けると支離滅裂になるので、その場合は台詞を名乗りだけに差し替える
      const against = forced && /(反対|名乗(っても|る必要は?ない|らない方が|るべきでない|るのは早)|隠れ(て|る)|伏せ)/.test(speech);
      const body = against ? '' : speech;
      speech = (body + ' ' + lead + (add ? (r === 'seer' ? '占いの結果です。' : '霊媒の結果です。') + add + '。' : '')).trim();
      return { speech, gesture: v.gesture, face: v.face, claim: { role: r, results: ks.map(k => ({ target: k.target, wolf: k.wolf })) } };
    }
    return { speech, gesture: v.gesture, face: v.face, claim: v.claim };
  }

  // 投票（決選投票を含む）
  vote(humanTarget) {
    return this.run(async () => {
      const s = this.s;
      const tag = `${s.day}日目・${s.phase === 'revote' ? '決選投票' : '投票'}`;
      if (s.phase === 'day') { s.phase = 'vote'; this.header(`${s.day}日目・投票`); this.push(S.voteCall(s.day), tag); }
      if (this.humanAlive() && humanTarget === undefined) {
        s.await = { kind: 'vote', candidates: (s.runoff.length ? s.runoff : E.alive(s)).filter(x => x !== HUMAN), dice: E.diceDay(s) ? E.grayOf(s, HUMAN) : null };
        return;
      }
      s.await = null;
      const dice = E.diceDay(s);
      const voters = E.alive(s).filter(id => id !== HUMAN);
      const ballots = await pool(voters, this.concurrency(), async id => {
        const msgs = P.voteMessages(s, id);
        let obj = await this.ai.json('vote', msgs, this.dummyMeta(id, { mode: 'vote', gray: dice ? E.grayOf(s, id) : null }));
        // プロローグの言動を理由にした票は、1回だけ選び直してもらう
        if (obj && prologueSentences(s, String(obj.reason || '')).length) {
          const again = await this.ai.json('vote', [...msgs, { role: 'assistant', content: JSON.stringify(obj) }, { role: 'user', content: 'その理由はプロローグ（役職が配られる前）の言動や、館・GMについての考えに基づいています。それは役職と関係がないので、投票の根拠にできません。ゲームが始まってからの発言・名乗り出・結果・投票の記録から、選び直してください（同じ人でも、別の根拠があればよい）。返答は同じ形の JSON だけ。' }], this.dummyMeta(id, { mode: 'vote', gray: dice ? E.grayOf(s, id) : null }));
          if (again && again.target) obj = again;
        }
        if (obj && typeof obj.memo === 'string') s.memos[id] = obj.memo.slice(0, 400);
        const reason = obj && String(obj.reason || '').slice(0, 200);
        if (dice && obj && obj.target === 'dice') return { voter: id, ...E.rollDice(s, id, obj.dice, this.rng), reason };
        return { voter: id, target: obj && obj.target, reason };
      });
      if (this.humanAlive()) {
        const h = humanTarget && typeof humanTarget === 'object' && dice ? E.rollDice(s, HUMAN, humanTarget.dice, this.rng) : { target: typeof humanTarget === 'string' ? humanTarget : null };
        ballots.push({ voter: HUMAN, ...h, reason: '（プレイヤーの票）' });
      }
      const r = E.applyVote(s, ballots);
      this.push(S.ballotLines(r), tag);
      if (r.kind === 'exile' && r.target === HUMAN) {
        s.await = { kind: 'last_words' };
      } else if (r.kind === 'exile') {
        // 追放者は status 上もう生存していないが、最後の言葉だけは言わせる
        await this.speak(r.target, { mode: 'last_words' }, tag);
        this.push(S.exitLine(r.target).map(e => ({ ...e, exit: r.target })), tag);
        this.bsEvent(`${NAME[r.target]}（本当は${ROLES[s.roles[r.target]]}）が投票で追放された`, { summary: true });
        if (s.winner !== 'none') this.header('事件終了');
      } else if (r.kind === 'runoff') {
        this.header(`${s.day}日目・決選投票`);
        for (const c of r.candidates) {
          if (c === HUMAN) this.push([{ type: 'gm', text: `${NAME[HUMAN]}様、弁明がございましたらどうぞ。` }], `${s.day}日目・決選投票`);
          else await this.speak(c, { mode: 'defense', candidates: r.candidates }, `${s.day}日目・決選投票`);
        }
      }
    });
  }

  // 同時に呼ぶ数：無料モデルは混みやすいので2、それ以外は4
  concurrency() {
    const st = this.ai.settings;
    if (st.provider === 'dummy') return 3;
    if (st.provider === 'claude') return 2; // 遊ぶ人の Claude の利用枠を一度に使い込まない
    const m = st.provider === 'ollama' ? '' : String(st.model || '');
    if (st.provider === 'ollama') return 1;
    return m.endsWith(':free') ? 2 : 4;
  }

  // 参加モード：あなただけに見える表示（AI に渡す会話の記録には入らない）
  privateRole() {
    const s = this.s;
    const r = s.roles[HUMAN];
    const k = s.knowledge[HUMAN];
    const lines = [`GMはあなたを個室に招き入れ、静かに告げた。「${NAME[HUMAN]}様、あなたの役職は――${ROLES[r]}でございます」`];
    if (r === 'wolf') lines.push(`仲間の人狼は${(k.partners || []).map(x => NAME[x]).join('、')}。狂人が誰かは分からない。`);
    if (r === 'madman') lines.push('あなたは人間だが、人狼側の勝利を願う。人狼が誰かは分からない。');
    if (r === 'seer') lines.push('今夜から毎晩、1人が人狼かどうかを知ることができる。');
    if (r === 'medium') lines.push('追放された人が人狼だったかどうかを、翌朝知ることができる。');
    if (r === 'guard') lines.push('2日目の夜から毎晩、自分以外の1人を人狼から守ることができる。');
    if (r === 'villager') lines.push('特別な力はない。議論と投票で人狼を探す。');
    return { type: 'private', role: r, text: lines.join('\n') };
  }
  privateMorning() {
    const s = this.s;
    if (!this.isPlayer || s.status[HUMAN].state !== 'alive') return null;
    const k = s.knowledge[HUMAN];
    const night = s.day - 1;
    const out = [];
    k.seer.filter(x => x.day === night).forEach(x => out.push(`占いの結果：${NAME[x.target]}は${x.wolf ? '人狼だった' : '人狼ではなかった'}。`));
    k.medium.filter(x => x.day === night).forEach(x => out.push(`霊媒の結果：昨日追放された${NAME[x.target]}は${x.wolf ? '人狼だった' : '人狼ではなかった'}。`));
    k.guard.filter(x => x.day === night).forEach(x => out.push(`昨夜は${NAME[x.target]}を守った。${x.success ? '人狼の襲撃を防いだ。' : ''}`));
    return out.length ? { type: 'private', text: out.join('\n') } : null;
  }

  // 人間の発言（名乗り出を伴うこともある）
  say(text, claim) {
    const s = this.s;
    if (!this.canSpeak()) return false;
    const t = String(text || '').trim().replace(/^「|」$/g, '').slice(0, 300);
    if (!t && !claim) return false;
    const tag = s.phase === 'revote' ? `${s.day}日目・決選投票` : `${s.day}日目・議論`;
    if (s.phase === 'day' && !s.log.some(e => e.type === 'system' && e.text === tag)) this.header(tag);
    const entries = [{ type: 'speech', who: HUMAN, text: t || '……' }];
    if (claim && claim.role && E.canClaim(s, HUMAN, claim.role)) {
      const prior = s.claims.filter(c => c.who === HUMAN && c.role === claim.role);
      const known = prior.flatMap(c => c.results || []).map(r => r.target);
      const c = E.recordClaim(s, HUMAN, { role: claim.role, results: (claim.results || []).filter(r => r && E.idsOf(s).includes(r.target) && r.target !== HUMAN)
        .map(r => (claim.role === 'guard' ? { target: r.target, guarded: true } : { target: r.target, wolf: !!r.wolf })) });
      entries.push({ type: 'claim', who: HUMAN, role: c.role, results: c.results, report: prior.length > 0, fresh: c.results.filter(r => !known.includes(r.target)) });
    }
    s.named = false;
    const before = s.claims.length - (entries.some(e => e.type === 'claim') ? 1 : 0);
    this.push(entries, tag);
    this.polishSpeech(s.log.slice().reverse().find(e => e.type === 'speech' && e.who === HUMAN));
    this.syncConfirmed(tag, false);
    if (s.await && s.await.kind === 'counter') {
      // 対抗確認の返事：名乗っても名乗らなくても、AI の対抗へ進む
      s.await = null;
      this.pending = this.run(async () => { await this.resolveCheck(); });
    } else {
      const role = this.newClaimRole(before);
      if (role && !this.startCheck(role, HUMAN, tag)) this.pending = this.run(async () => { await this.resolveCheck(tag); });
    }
    if (s.phase === 'day' && t) this.trackRebuttal(HUMAN, t, true);
    if (s.phase === 'day' && t) {
      const isProp = proposalKind(t) === 'proposal' && !(s.pending && s.pending.day === s.day && humanStance(t) !== null);
      this.trackProposal(HUMAN, isProp ? { proposal: t.replace(/\s+/g, ' ').slice(0, 200) } : { agree: humanStance(t) }, t, tag);
    }
    return true;
  }

  // ---------- 対抗確認 ----------
  // s.claims の before 以降に、まだ対抗確認をしていない役職の「最初の名乗り」があれば、その役職を返す
  newClaimRole(before) {
    const s = this.s;
    for (const c of s.claims.slice(before)) {
      if (!['seer', 'medium'].includes(c.role)) continue;
      const all = s.claims.filter(x => x.role === c.role);
      if (all.some(x => x.checked || x.inCheck)) continue;
      if (new Set(all.map(x => x.who)).size === 1) return c.role;
    }
    return '';
  }
  // GMが対抗を確認する。プレイヤーに名乗る資格があれば返事を待つ（true を返す）
  startCheck(role, who, tag) {
    const s = this.s;
    s.claims.filter(c => c.role === role).forEach(c => { c.inCheck = true; });
    this.push([{ type: 'gm', check: role, text: S.checkLine(role, who) }], tag);
    s.check = { role, who, tag };
    const can = this.humanAlive() && E.canClaim(s, HUMAN, role) && !s.claims.some(c => c.who === HUMAN && ['seer', 'medium'].includes(c.role));
    if (can) { s.await = { kind: 'counter', role, who }; return true; }
    return false;
  }
  // 対抗する AI を決めて名乗らせ、確定の印を付け外しする
  async resolveCheck(tag) {
    const s = this.s;
    const ck = s.check;
    if (!ck) return;
    tag = tag || ck.tag;
    const all = E.decideCounters(s, ck.role, this.rng);
    all.filter(c => c.heldBack).forEach(c => this.flexNote(c.id, `${ROLES[ck.role]}を名乗る人がもう${new Set(s.claims.filter(x => x.role === ck.role).map(x => x.who)).size}人いたので、3人目になるのは控えた`));
    const list = all.filter(c => !c.heldBack);
    ck.fakers = list.filter(c => c.fake).map(c => c.id);
    for (const c of list) {
      if (s.status[c.id]?.state !== 'alive') continue;
      await this.speak(c.id, c.real
        ? { mode: 'discussion', counter: true, topic: `${NAME[ck.who]}が${ROLES[ck.role]}を名乗り、GMがほかに名乗る人はいないか確かめた。本物の${ROLES[ck.role]}はあなた。名乗り出て反論し、これまでの結果を伝える` }
        : { mode: 'discussion', fake: ck.role, topic: `${NAME[ck.who]}が${ROLES[ck.role]}を名乗り、GMがほかに名乗る人はいないか確かめた。あなたも${ROLES[ck.role]}だと偽って名乗り出る（作戦）。${ck.role === 'seer' ? '占い師は初夜から占っているので、これまでの夜の数だけ偽の結果を作って伝える' : '霊媒師は追放があった翌朝から結果が出る'}` }, tag);
    }
    if (!s.claims.some(c => c.role === ck.role && c.who !== ck.who)) this.push([{ type: 'gm', text: S.noCounterLine(ck.role) }], tag);
    s.claims.filter(c => c.role === ck.role).forEach(c => { c.checked = true; delete c.inCheck; });
    s.check = null;
    this.syncConfirmed(tag);
  }
  // プレイヤーが「名乗らない」を選んだ
  checkPass() {
    const s = this.s;
    if (!s || !s.await || s.await.kind !== 'counter') return Promise.resolve();
    s.await = null;
    return this.run(async () => { await this.resolveCheck(); });
  }

  // 「確定」の印の付け外しを、GMの一言として記録する（AIにも会話として伝わる）
  // allowOn=false のときは外すだけ（巡の途中では付けない：対抗する人がまだ話していないことがある）
  syncConfirmed(tag, allowOn = true) {
    const s = this.s;
    const now = E.confirmedClaims(s);
    if (!allowOn) for (const r of ['seer', 'medium']) if (now[r] && (s.confirmed || {})[r] !== now[r]) delete now[r];
    const prev = s.confirmed || {};
    const lines = [];
    for (const role of ['seer', 'medium']) {
      if (prev[role] && prev[role] !== now[role]) lines.push(S.confirmLine(role, prev[role], false));
      if (now[role] && prev[role] !== now[role]) lines.push(S.confirmLine(role, now[role], true));
    }
    s.confirmed = now;
    if (lines.length) this.push(lines, tag || `${s.day}日目・議論`);
  }

  // 人間が追放されたときの最後の言葉
  lastWords(text) {
    const s = this.s;
    if (!s || !s.await || s.await.kind !== 'last_words') return;
    const tag = `${s.day}日目・投票`;
    const t = String(text || '').trim().slice(0, 300);
    if (t) { this.push([{ type: 'speech', who: HUMAN, text: t }], tag); this.polishSpeech(s.log[s.log.length - 1]); }
    s.await = null;
    this.push(S.exitLine(HUMAN).map(e => ({ ...e, exit: HUMAN })), tag);
    if (s.winner !== 'none') this.header('事件終了');
    else this.enterBackstage();
  }

  // 夜
  night() {
    return this.run(async () => {
      const s = this.s;
      if (!s.log.some(e => e.type === 'system' && e.text === `${s.day}日目・夜`)) {
        this.header(`${s.day}日目・夜`);
        this.push(S.NIGHT, `${s.day}日目・夜`);
      }
      await this.runNight(false);
    });
  }

  // AI の夜の行動を集め、人間の行動が要るなら待つ。揃ったら pendingNight に入れる。
  async runNight(first) {
    const s = this.s;
    const { acts, need } = await this.nightActions(first);
    if (need) {
      s.partialNight = acts;
      s.await = { kind: 'night', first, ...need };
      return;
    }
    this.finishNight(acts, first);
  }
  finishNight(acts, first) {
    const s = this.s;
    const clean = E.sanitizeNight(s, acts, first, this.rng);
    s.pendingNight = { ...clean, talk: acts.talk || '' };
    delete s.partialNight;
    s.await = null;
  }
  // 人間の夜の行動
  // 人狼どうしの夜の相談。記録は secret に置き、人狼（あなたと仲間）にだけ見せる
  addWolfChat(who, text) {
    const s = this.s;
    const e = { day: s.day, who, text: String(text).slice(0, 300) };
    (s.secret.wolfChat = s.secret.wolfChat || []).push(e);
    this.push([{ type: 'wolfchat', who, text: e.text }], s.day === 0 ? '初夜' : `${s.day}日目・夜`);
  }
  // あなたが仲間にささやく → 仲間が答える（襲撃先の提案や作戦も更新する）
  whisper(text) {
    const t = String(text || '').trim().slice(0, 300);
    const s = this.s;
    if (!t || !s || !s.await || s.await.kind !== 'night' || !['attack', 'meeting'].includes(s.await.act)) return Promise.resolve();
    const partner = (s.knowledge[HUMAN].partners || []).find(x => s.status[x].state === 'alive');
    if (!partner) return Promise.resolve();
    return this.run(async () => {
      this.addWolfChat(HUMAN, t);
      await this.wolfReply(partner, t, s.await.act === 'meeting');
    });
  }
  async wolfReply(partner, said, meeting) {
    const s = this.s;
    const o = await this.ai.json('wolfchat', P.wolfChatMessages(s, partner, meeting), { kind: 'wolfchat', id: partner, said, meeting, alive: E.alive(s), roles: s.roles });
    if (!o) return;
    if (typeof o.reply === 'string' && o.reply.trim()) this.addWolfChat(partner, o.reply.trim().replace(/^「|」$/g, ''));
    if (typeof o.memo === 'string') s.memos[partner] = o.memo.slice(0, 400);
    if (!meeting && s.await && s.await.act === 'attack' && E.alive(s).includes(o.attack) && !E.isWolf(s, o.attack)) s.await.suggestion = o.attack;
    // 作戦の変更：仲間が偽って名乗るか、やめるか
    const plan = s.secret.plan || (s.secret.plan = { seerFaker: '', mediumFaker: '', seerTiming: 'after', mediumTiming: 'after' });
    for (const role of ['seer', 'medium']) {
      const key = role === 'seer' ? 'seerFaker' : 'mediumFaker', tk = role === 'seer' ? 'seerTiming' : 'mediumTiming';
      if (o.fake === role) { plan[key] = partner; if (o.timing === 'first' || o.timing === 'after') plan[tk] = o.timing; }
      else if ((o.fake === 'none' || (o.fake && o.fake !== role)) && plan[key] === partner) plan[key] = '';
    }
    // 「偽らない」と決めたら、対抗確認のくじでも名乗らせない（相談と昼の動きを食い違わせない）。
    // 「臨機応変」なら、状況を見て出るか控えるかを決める
    plan.noFake = (plan.noFake || []).filter(x => x !== partner);
    plan.flex = (plan.flex || []).filter(x => x !== partner);
    if (o.fake === 'none') plan.noFake.push(partner);
    if (o.fake === 'flex') { plan.flex.push(partner); for (const k of ['seerFaker', 'mediumFaker']) if (plan[k] === partner) plan[k] = ''; }
    s.secret.planNotes = (s.secret.planNotes || []).concat(o.fake ? [{ day: s.day, who: partner, fake: o.fake, timing: o.timing || '' }] : []);
  }
  // 顔合わせを終える
  endMeeting() {
    const s = this.s;
    if (!s || !s.await || s.await.act !== 'meeting') return;
    this.finishNight(s.partialNight || { attack: '', guard: '', divine: '', talk: '' }, true);
    this.save(); this.onUpdate();
  }

  submitNight(target) {
    const s = this.s;
    if (!s || !s.await || s.await.kind !== 'night') return;
    if (s.await.act === 'meeting') return this.endMeeting();
    const acts = { ...(s.partialNight || { attack: '', guard: '', divine: '', talk: '' }) };
    acts[s.await.act] = target || '';
    if (s.await.act === 'attack') {
      const chat = (s.secret.wolfChat || []).filter(c => c.day === s.day).map(c => `${NAME[c.who]}「${c.text}」`).join(' ');
      acts.talk = `${chat || s.await.talk || ''}（${NAME[HUMAN]}が${NAME[target] || '—'}に決めた）`.slice(0, 600);
    }
    this.finishNight(acts, s.await.first);
    this.save(); this.onUpdate();
  }

  async nightActions(first) {
    const s = this.s;
    const wolves = E.aliveWith(s, 'wolf');
    const seer = E.aliveWith(s, 'seer')[0];
    const guard = E.aliveWith(s, 'guard')[0];
    const jobs = [];
    const acts = { attack: '', guard: '', divine: '', talk: '' };
    let need = null;
    const humanWolf = wolves.includes(HUMAN);
    if (humanWolf && !first) {
      need = { act: 'attack', suggestion: '', talk: '' };
      if (wolves.length > 1) jobs.push((async () => {
        const o = await this.ai.json('night_wolves', P.wolfMessages(s, wolves, first), { wolves: wolves.filter(w => w !== HUMAN), first, alive: E.alive(s), roles: s.roles });
        if (o) {
          need.suggestion = E.alive(s).includes(o.attack) && !E.isWolf(s, o.attack) ? o.attack : '';
          need.talk = String(o.talk || '').slice(0, 300);
          if (o.memos) wolves.forEach(w => { if (w !== HUMAN && typeof o.memos[w] === 'string') s.memos[w] = o.memos[w].slice(0, 400); });
          const partner = wolves.find(w => w !== HUMAN);
          if (need.talk && partner) this.addWolfChat(partner, need.talk);
        }
      })());
    } else if (humanWolf && first && wolves.length > 1) {
      // 初夜の顔合わせ：仲間が先に話しかけ、あなたと作戦を相談する（襲撃はない）
      need = { act: 'meeting' };
      const partner = wolves.find(w => w !== HUMAN);
      jobs.push((async () => { await this.wolfReply(partner, '', true); })());
    } else if (wolves.length && !first) jobs.push((async () => {
      const o = await this.ai.json('night_wolves', P.wolfMessages(s, wolves, first), { wolves, first, alive: E.alive(s), roles: s.roles });
      if (o) {
        acts.attack = o.attack || ''; acts.talk = String(o.talk || '').slice(0, 300);
        if (o.memos) wolves.forEach(w => { if (typeof o.memos[w] === 'string') s.memos[w] = o.memos[w].slice(0, 400); });
      }
    })());
    if (seer === HUMAN) need = { act: 'divine' };
    else if (seer) jobs.push((async () => {
      const o = await this.ai.json('night_seer', P.seerMessages(s, seer), this.dummyMeta(seer, { mode: 'divine' }));
      if (o) { acts.divine = o.divine || ''; if (typeof o.memo === 'string') s.memos[seer] = o.memo.slice(0, 400); }
    })());
    if (guard === HUMAN && !first) need = { act: 'guard' };
    else if (guard && !first) jobs.push((async () => {
      const o = await this.ai.json('night_guard', P.guardMessages(s, guard), this.dummyMeta(guard, { mode: 'guard' }));
      if (o) { acts.guard = o.guard || ''; if (typeof o.memo === 'string') s.memos[guard] = o.memo.slice(0, 400); }
    })());
    await Promise.all(jobs);
    return { acts, need };
  }

  // 終幕
  reveal() {
    return this.run(async () => {
      const s = this.s;
      const det = E.detectiveResult(s);
      s.detective = det;
      this.header('エピローグ');
      this.push(this.isPlayer ? S.endingLinesPlayer(s) : S.endingLines(s, det), 'エピローグ');
      // 対戦レビュー（summaryMessages／toReview）は休止中：安いモデルだと的外れになりやすいため
      // 種明かしは舞台裏の入口で（初回プレイのときだけ、まだ聞いていなければ）
      const bs = s.backstage || {};
      this.header('舞台裏');
      this.push(S.backstageIntro(s, { firstTime: this.firstTime !== false, ended: true, explained: !!bs.explained, already: !!bs.joined }), '舞台裏');
      // 種明かしを一度聞いたら、次からは「初めて遊ぶ？」を「いいえ」にする（設定で戻せる）
      if (this.firstTime !== false && !bs.explained && this.onExplained) this.onExplained();
      s.backstage = { ...bs, explained: true, ended: true };
      s.revealed = true;
    });
  }

  // 探偵 → GM（本編中）／出演者（感想戦）
  ask(question) {
    return this.run(async () => {
      const s = this.s;
      const q = String(question || '').trim().slice(0, 300);
      if (!q) return;
      if (s.revealed) {
        const hist = s.log.filter(e => ['感想戦', '舞台裏'].includes(e.tag) && ['speech', 'detective', 'backstage'].includes(e.type) && e.who !== 'narr').slice(-12)
          .map(e => e.type === 'detective' || e.who === HUMAN ? `${this.isPlayer ? NAME[HUMAN] : '探偵'}「${e.text}」` : `${NAME[e.who] || e.who}「${e.text}」`).join('\n');
        this.push([{ type: 'detective', text: q }], '舞台裏');
        const o = await this.ai.json('aftertalk', P.aftertalkMessages(s, q, hist), { kind: 'aftertalk', q, state: s });
        const lines = (o && Array.isArray(o.lines) ? o.lines : []).filter(l => l && l.text).slice(0, 5)
          .map(l => {
            const who = resolveSpeaker(l.who || l.name || l.speaker, s);
            const text = String(l.text).replace(/^[^「」]{1,8}「/, '').replace(/」$/, '');
            const face = FACES.includes(l.face) ? l.face : 'smile';
            return who === 'gm' ? { type: 'gm', text, face } : { type: 'speech', who, text, face };
          });
        this.push(lines.length ? lines : [{ type: 'gm', text: '……少々、言葉に詰まってしまいましたな。もう一度お尋ねいただけますか。' }], '舞台裏');
      } else {
        this.push([{ type: 'detective', text: q }], 'GMへの質問');
        const o = await this.ai.json('gm', P.gmMessages(s, q), { kind: 'gm', q });
        this.push([{ type: 'gm', text: (o && o.answer) || '申し訳ございません、今はお答えしかねます。' }], 'GMへの質問');
      }
    });
  }

  nominate(target) {
    const n = E.nominate(this.s, target);
    if (n) { this.save(); this.onUpdate(); }
    return n;
  }

  // ダミー応答のための情報（実際の AI には渡らない）
  // プレイヤーのメモ（役職の見立て）。AI には渡さない
  setGuess(id, col, value) {
    const g = (this.s.guesses = this.s.guesses || {});
    const row = (g[id] = g[id] || ['', '']);
    row[col] = value || '';
    this.save();
  }

  dummyMeta(id, opt) {
    const s = this.s;
    return {
      id, mode: opt.mode, topic: opt.topic, gray: opt.gray, pending: s.pending && s.pending.day === s.day ? s.pending : null, rules: (s.rules || []).filter(r => r.day === s.day), role: s.roles[id], day: s.day, alive: E.alive(s), runoff: s.runoff,
      knowledge: s.knowledge[id], claimed: s.claims.filter(c => c.who === id).map(c => c.role),
      unreported: this.unreported(id), candidates: opt.candidates, roles: s.roles,
      published: s.claims.filter(c => c.who === id).flatMap(c => c.results || []),
      exiledYesterday: E.idsOf(s).find(x => s.status[x].state === 'exiled' && s.status[x].day === s.day - 1) || '',
    };
  }
}

// 舞台裏の台詞の整形
function cleanLine(t, max = 160) { return String(t || '').replace(/^[^「」]{1,8}「/, '').replace(/」$/, '').slice(0, max); }

// 舞台裏が反応したくなる大きな出来事（名乗り出、人狼の結果、追放、朝の死者・死者なし、決まり）
export function isBigEvent(s, e) {
  if (e.type === 'claim') return !e.report || (e.fresh || []).some(r => r.wolf);
  if (e.exit) return true;
  if (e.type === 'rule' && !e.rejected) return true;
  if (e.type === 'gm' && /朝/.test(e.tag || '') && /(亡くな|お亡くな|襲われ|どなたも)/.test(e.text)) return true;
  return false;
}

// 感想戦などで AI が返した話し手を id にする（id・日本語名・「〇〇さん」のどれでも）
export function resolveSpeaker(v, s) {
  const k = String(v || '').trim().replace(/(さん|様|君|くん|ちゃん)$/, '');
  if (!k) return 'gm';
  const lower = k.toLowerCase();
  if (lower === 'gm' || k === 'ＧＭ') return 'gm';
  const cast = [...(s && s.ids ? s.ids : []), ...PLAYERS.map(p => p.id), s && s.leaver, 'hayakawa'].filter(x => x && x !== HUMAN);
  const hit = cast.find(id => id === lower || NAME[id] === k);
  return hit || 'gm';
}

// その人が前に言った文とほとんど同じ文を探す（文字の2文字組の重なりで比べる）
// 占いの結果を占い師の意見として責める文（「疑って投票したのに人間と言う」「投票と占いが矛盾」など）
export function opinionSentences(speech) {
  return String(speech || '').split(/(?<=[。！？])/).map(x => x.trim()).filter(t =>
    /(投票|票を|入れ(た|て)|疑って|疑い|怪しんで|怪しいと)/.test(t)
    && /(占|人間|人狼ではな|白)/.test(t)
    && /(のに|くせに|にもかかわらず|矛盾|辻褄|つじつま|おかしい|不自然|ちぐはぐ|一貫(し|性))/.test(t)
    && !/(矛盾ではな|矛盾しな|おかしくな|不自然ではな|自然な)/.test(t));
}

// プロローグの言動（役職が配られる前）や館・GMの話を、生きている人への疑いの根拠にしている文
const PROLOGUE_RE = /(プロローグ|脱出|館から出|館を出|外に出(よう|たい|る|た)|出ていこう|出て行こう|帰ろう|帰りた|止めなかった|止めようとしな|遺体|亡骸|倒れていた|見つかったとき|自己紹介|最初に集められ|GMの正体|ゲームに乗る|茶番)/;
const DOUBT_RE = /(怪し|疑|人狼|投票|票を|入れ(る|た|よう)|追放|おかしい|不自然|引っかか|態度が変わ|矛盾)/;
export function prologueSentences(s, text) {
  const alive = E.alive(s).map(x => NAME[x]);
  return String(text || '').split(/(?<=[。！？])/).map(x => x.trim()).filter(t =>
    PROLOGUE_RE.test(t) && DOUBT_RE.test(t) && alive.some(n => t.includes(n)) && !/(関係(が)?な|根拠にしな|根拠にはならな|役職とは別)/.test(t));
}

// 今日すでに2人以上が言った疑いの理由と、ほとんど同じ文
const SUSPECT_RE = /(怪し|疑|おかしい|不自然|矛盾|引っかか|気になる)/;
const EVENT_RE = [['vote', /(投票|票|入れ(た|て|る))/], ['result', /(占|霊媒|結果)/], ['claim', /名乗/], ['silent', /(黙|口数|発言が少な)/], ['attitude', /(態度|様子|表情|焦|目をそら)/], ['words', /(発言|言って|言い方|話|言葉)/]];
// 疑いの「中身」の目印：誰の名前が出ているか＋何の出来事か（言い回しが違っても同じ指摘を見分ける）
function suspicionKey(t, ids) {
  const names = ids.filter(x => t.includes(NAME[x])).sort();
  const ev = (EVENT_RE.find(([, re]) => re.test(t)) || ['other'])[0];
  return names.length ? names.join('+') + '/' + ev : '';
}
export function pileOnSentences(s, id, speech) {
  const ids = E.idsOf(s);
  const split = t => String(t || '').split(/(?<=[。！？])/).map(x => x.trim()).filter(x => x.length >= 12 && SUSPECT_RE.test(x));
  const grams = t => { const g = new Set(); const x = t.replace(/[、。！？「」\s]/g, ''); for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2)); return g; };
  const sim = (a, b) => { let n = 0; a.forEach(x => { if (b.has(x)) n++; }); return n / Math.max(1, Math.min(a.size, b.size)); };
  const others = {};
  s.log.filter(e => e.type === 'speech' && e.day === s.day && e.who !== id).forEach(e => {
    (others[e.who] = others[e.who] || []).push(...split(e.text).map(t => ({ g: grams(t), k: suspicionKey(t, ids) })));
  });
  return split(speech).filter(t => {
    const g = grams(t), k = suspicionKey(t, ids);
    return Object.values(others).filter(list => list.some(b => (k && b.k === k) || sim(g, b.g) >= 0.6)).length >= 2;
  });
}

export function repeatedSentences(s, id, speech) {
  const split = t => String(t || '').split(/(?<=[。！？])/).map(x => x.trim()).filter(x => x.length >= 12);
  const grams = t => { const g = new Set(); const x = t.replace(/[、。！？「」\s]/g, ''); for (let i = 0; i < x.length - 1; i++) g.add(x.slice(i, i + 2)); return g; };
  const sim = (a, b) => { let n = 0; a.forEach(x => { if (b.has(x)) n++; }); return n / Math.max(1, Math.min(a.size, b.size)); };
  const before = s.log.filter(e => e.type === 'speech' && e.who === id).slice(-12).flatMap(e => split(e.text)).map(grams);
  if (!before.length) return [];
  return split(speech).filter(t => { const g = grams(t); return before.some(b => sim(g, b) >= 0.7); });
}

// 他人（名乗った占い師・霊媒師）が出した結果を、そのまま言い直している文を探す
export function echoedResults(s, id, speech) {
  const t = String(speech || '');
  const out = [];
  s.claims.filter(c => c.who !== id && ['seer', 'medium'].includes(c.role)).flatMap(c => c.results || []).forEach(r => {
    const nm = NAME[r.target];
    if (!nm || r.target === id) return;
    const re = new RegExp(`${nm}(?:さん|君|くん|ちゃん)?(?:は|が)、?(人狼(?:では|じゃ)なかった|人狼じゃなかった|人狼だった|人間だった)(?!(?:なら|とすれば|とすると|としたら|とすれ|場合))`);
    const m = t.match(re);
    if (m && !/(なら|としたら|とすると|とすれば|もし|仮に)/.test(t.slice(Math.max(0, m.index - 6), m.index + m[0].length + 6))) out.push(m[0]);
  });
  return out;
}

// GM の返答を対戦レビューの形にそろえる（見出しは決まった順。古い形式 lines にも対応）
export function toReview(s, o) {
  if (!o) return null;
  const titles = P.REVIEW_TITLES(s);
  const clean = t => String(t || '').replace(/^GM[「:：]?|」$/g, '').trim().slice(0, 900);
  if (Array.isArray(o.sections)) {
    const got = o.sections.filter(x => x && x.text);
    const sections = titles.map((t, i) => {
      const m = got.find(x => String(x.title || '').replace(/\s/g, '') === t.replace(/\s/g, '')) || got.find(x => String(x.title || '').includes(t.slice(0, 4))) || (got.length === titles.length ? got[i] : null);
      return m ? { title: t, text: clean(m.text) } : null;
    }).filter(Boolean);
    if (!sections.length && got.length) got.slice(0, 8).forEach(x => sections.push({ title: String(x.title || '寸評').slice(0, 30), text: clean(x.text) }));
    return sections.length ? { sections, closing: clean(o.closing).slice(0, 200) } : null;
  }
  if (Array.isArray(o.lines) && o.lines.length) return { sections: [{ title: '総評', text: o.lines.slice(0, 8).map(clean).join('\n') }], closing: '' };
  return null;
}

// プレイヤーの発言が、未決の提案への賛成か反対か（どちらでもなければ null）
export function humanStance(t) {
  const x = String(t || '');
  if (/(反対|やめ(よう|ません|ておき)|賛成できない|賛成しない|乗れない|気が進まない)/.test(x)) return false;
  if (/(賛成|いいと思|良いと思|乗ります|乗る|それでいこう|それで行こう|そうしよう|異議なし|同意)/.test(x)) return true;
  return null;
}

// 発言が「進め方・作戦の提案」か「皆への問いかけ」かを見分ける
// 提案が「〇〇さんを追放する／〇〇さんに投票する」のように、特定の人を追放先・投票先に決めるものか。
// 「〇〇さん以外から」「〇〇さんは残して」のように外す人を言うだけなら、進め方の提案として扱う
export function namesExileTarget(t, names) {
  const x = String(t || '');
  return names.some(n => {
    const nm = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const hon = '(さん|君|くん|ちゃん|様|氏)?';
    const near = new RegExp(`${nm}${hon}(を|に|へ|で)?[^。、]{0,4}(追放|吊|投票|入れ|票を|票が)|(追放|吊る|吊り|投票)(先|する(の|人)?|相手)?(は|を|に|として|も)?[^。、]{0,3}${nm}`);
    const spared = new RegExp(`${nm}${hon}[^。]{0,8}(以外|を除|は除|は残|を残|を外|は外|は対象外)`);
    return near.test(x) && !spared.test(x);
  });
}

export function proposalKind(t) {
  const x = String(t || '');
  // 前の提案の説明や振り返り（「提案してたんですよ」「さっきの提案は」）は、新しい提案ではない
  const past = /(提案|作戦|方針)(して(た|い|まし)|した|しました|の件|について|を(覚え|撤回|取り下げ))|(さっき|前|先ほど|昨日)の(提案|作戦|方針)/.test(x);
  if (past && !/(しませんか|しましょう|しようよ|しよう[。！!？?]|してみない|してみません|ことにしない|ことにしませんか|改めて提案|新しく提案|もう一度提案)/.test(x)) return /(みんな|皆さん|皆|全員|誰か)[^。]{0,20}(どう思|意見|考え|教えて)/.test(x) ? 'question' : '';
  if (/(提案|作戦|方針|しませんか|しましょう|しようよ|しよう[。！!？?]|してみない|してみません|どうかな|どうでしょう|はどう[？?]|べきだと思|っていうのは|ことにしない|ことにしませんか|順番に|全員で)/.test(x)) return 'proposal';
  if (/(みんな|皆さん|皆|全員|誰か)[^。]{0,20}(どう思|意見|考え|教えて)/.test(x)) return 'question';
  return '';
}

export function misreadsMadman(t) {
  const s = String(t || '');
  if (/(知らない|知りません|知らず|知らん|分からない|わからない|できない|できません|無理)/.test(s)) return false;
  return /人狼(と|が|は)狂人[^。！？]{0,14}(組ん|組む|協力|連携|知って|知り合|打ち合わせ|口裏|示し合わせ|仲間)/.test(s)
    || /狂人(と|が|は)人狼[^。！？]{0,14}(組ん|組む|協力|連携|知って|知り合|打ち合わせ|口裏|示し合わせ|仲間)/.test(s)
    || /狂人[^。！？]{0,8}人狼(が誰か|の正体)を[^。！？]{0,4}知って/.test(s)
    || /人狼[^。！？]{0,8}狂人(が誰か|の正体)を[^。！？]{0,4}知って/.test(s);
}

function normRole(r) {
  r = String(r || '').trim().toLowerCase();
  const m = { '占い師': 'seer', '霊媒師': 'medium', '狩人': 'guard', '村人': 'villager', '人狼': 'wolf', '狂人': 'madman' };
  if (m[r]) return m[r];
  if (/seer|fortune|diviner/.test(r)) return 'seer';
  if (/medium/.test(r)) return 'medium';
  if (/guard|hunter|knight/.test(r)) return 'guard';
  if (/villager/.test(r)) return 'villager';
  if (/wolf/.test(r)) return 'wolf';
  if (/mad/.test(r)) return 'madman';
  return '';
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

export { NAME, ROLES, PLAYERS, byId };
