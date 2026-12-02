// ダミー応答。AI を呼ばずに進行・画面・検査をテストするためのもの。
// 実際の AI に渡るプロンプトとは別に、meta（本人の役職など）から応答を作る。
// わざと時々ルール違反の応答を返し、作り直しの仕組みも試す。
import { NAME, addressOf } from './data.js';
import { makeRng } from './engine.js';

export function makeDummy(seed = 7, { errorRate = 0.15 } = {}) {
  const rng = makeRng(seed);
  const pick = a => a[rng(a.length)];
  const chance = p => rng(1000) < p * 1000;

  const OPEN = {
    kuroda: t => `${t}の先ほどの言い方には、少し引っかかるところがありますね。理由を説明していただけますか。`,
    misaki: t => `${t}、さっきちょっと目をそらしたよね……気のせいかな。`,
    ren: t => `${t}って、話をまとめるのが早すぎない？　俺はそこが気になるんだよね。`,
    aya: t => `${t}は、皆さんの意見に合わせてばかりに見えます。ご自分の考えを聞かせてもらえませんか。`,
    todo: t => `${t}、はっきり言ってくれ。誰を疑ってるんだ！`,
    yuto: t => `${t}の理屈は筋が通っていませんよね？　根拠を示してください。`,
    yui: t => `${t}、さっきと言ってること違くない？`,
    tachibana: t => `${t}の発言は、事実と推測が混ざっています。どこまでが見たことか、分けて話していただけますか。`,
    ishida: t => `${t}、少し落ち着きましょう。焦っているように見えますな。`,
  };
  const GEST = ['腕を組んで', '小さく息をついて', '少し身を乗り出して', '視線を落としたまま', ''];

  return async meta => {
    const { kind, attempt } = meta;
    const others = (meta.alive || []).filter(x => x !== meta.id);

    if (kind === 'director') {
      return { speakers: (meta.alive || []).slice(0, meta.n).map(id => ({ id, topic: '具体的な疑いを述べる' })) };
    }

    if (kind === 'speech') {
      const id = meta.id;
      const role = meta.role;
      const k = meta.knowledge || {};
      const claimed = (meta.claimed || []).length > 0;
      const res = (r, rr) => `${addressOf(id, r.target)}は${r.wolf ? '人狼でした' : '人狼ではありませんでした'}`;
      // 反論に答える番：半分は納得して見立てを下げる
      if (meta.topic && /疑いに反論した/.test(meta.topic)) {
        const m = meta.topic.match(/^(.+?)さんが、疑いに反論した/);
        const who = m ? Object.keys(NAME).find(k => NAME[k] === m[1]) : null;
        const ok = chance(0.5);
        return { gesture: '', face: ok ? 'thinking' : 'normal', speech: ok ? '（ダミー）なるほど、それは確かに筋が通っています。疑いは下げます。' : '（ダミー）その説明では、昨日の投票と食い違います。', claim: null, impressions: who ? [{ target: who, level: ok ? '分からない' : '疑う', why: ok ? '反論に納得した' : '投票と食い違う' }] : [], memo: '' };
      }
      // 本物の占い師：1日目に名乗り出る
      if (role === 'seer' && meta.mode !== 'last_words' && (!claimed && meta.day >= 1 || (meta.unreported || []).length)) {
        const list = (claimed ? meta.unreported : k.seer) || [];
        let speech = (claimed && attempt === 0 && chance(0.5) ? '私は占い師です。' : claimed ? '昨夜の占いの結果ですが、' : '私は占い師です。') + list.map(r => `${r.day === 0 ? '初夜' : '昨夜'}、${res(r)}`).join('。') + '。';
        if (attempt === 0 && chance(errorRate * 2)) speech = speech.replace('人狼ではありませんでした', 'シロでした');
        if (attempt === 0 && chance(errorRate)) speech = '私は占い師です。結果はあとで話します。'; // 言いそびれ
        return { gesture: '静かに手を挙げて', speech, claim: { role: 'seer', results: [] }, memo: '占い師だと名乗った。結果を毎朝伝える。' };
      }
      if (role === 'medium' && meta.mode !== 'last_words' && (k.medium || []).length && (!claimed || (meta.unreported || []).length)) {
        const list = (claimed ? meta.unreported : k.medium) || [];
        return { gesture: '', speech: (claimed ? '昨日の霊媒の結果ですが、' : '私は霊媒師です。') + list.map(r => `昨日追放された${res(r)}`).join('。') + '。', claim: { role: 'medium', results: [] }, memo: '霊媒師だと名乗った。' };
      }
      // 偽って名乗っている人狼・狂人：報告の番では新しい偽の結果を出す（時々わざと矛盾させて検査を試す）
      const fake = (role === 'wolf' || role === 'madman') && (meta.claimed || []).find(r => r === 'seer' || r === 'medium');
      if (fake && meta.mode === 'discussion' && /結果を報告/.test(meta.topic || '')) {
        const pub = meta.published || [];
        if (attempt === 0 && pub.length && chance(errorRate)) {
          const r0 = pub[0];
          return { gesture: '', speech: `${addressOf(id, r0.target)}は、実は${r0.wolf ? '人狼ではありませんでした' : '人狼でした'}。`, claim: { role: fake, results: [{ target: r0.target, wolf: !r0.wolf }] }, memo: '' };
        }
        const t = fake === 'medium' ? meta.exiledYesterday : pick(others.filter(x => !pub.some(p => p.target === x)));
        if (!t || pub.some(p => p.target === t)) return { gesture: '', speech: '昨夜は特に新しいことはありません。', claim: null, memo: '' };
        const w = meta.roles[t] !== 'wolf' && chance(0.4); // 人間に「人狼だった」と嘘をつくことがある
        return { gesture: '', speech: `${fake === 'seer' ? '昨夜の占いの結果です。' : '霊媒の結果です。'}${addressOf(id, t)}は${w ? '人狼でした' : '人狼ではありませんでした'}。`, claim: { role: fake, results: [{ target: t, wolf: w }] }, memo: `${fake === 'seer' ? '占い師' : '霊媒師'}を偽っている。` };
      }
      // 2日目以降、人狼・狂人が霊媒師を偽ることがある
      if ((role === 'wolf' || role === 'madman') && meta.day >= 2 && !claimed && meta.exiledYesterday && meta.mode === 'discussion' && chance(0.25)) {
        const t = meta.exiledYesterday;
        return { gesture: '意を決したように', speech: `私は霊媒師です。昨日追放された${addressOf(id, t)}は、人狼ではありませんでした。`, claim: { role: 'medium', results: [{ target: t, wolf: false }] }, memo: '霊媒師を偽って名乗った。' };
      }
      // 人狼の一人が1日目に占い師を偽る（狂人も時々）
      if ((role === 'wolf' || role === 'madman') && meta.day === 1 && !claimed && chance(role === 'wolf' ? 0.35 : 0.3) && meta.mode === 'discussion') {
        const t = pick(others);
        return { gesture: '少し遅れて', speech: `待ってください。私も占い師です。初夜、${addressOf(id, t)}を占いましたが、人狼ではありませんでした。`, claim: { role: 'seer', results: [{ target: t, wolf: false }] }, memo: '占い師を偽って名乗った。' };
      }
      // 村人が役職を偽ろうとする（ルール違反の試験）
      if (role === 'villager' && attempt === 0 && chance(errorRate / 2)) {
        return { gesture: '', speech: '実は私が霊媒師です。', claim: { role: 'medium', results: [] }, memo: '' };
      }
      if (meta.mode === 'last_words') return { gesture: '振り返って', speech: '皆さん、どうか冷静に。……後はお願いします。', claim: null, memo: '' };
      if (meta.mode === 'defense') return { gesture: '首を振って', speech: `私を追放しても何も解決しません。${addressOf(id, pick(meta.candidates.filter(x => x !== id)))}の発言を思い出してください。`, claim: null, memo: '' };
      const t = pick(others);
      let speech = OPEN[id](addressOf(id, t));
      if (attempt === 0 && chance(errorRate)) speech = speech.replace(addressOf(id, t), NAME[t] + (id === 'todo' ? 'さん' : '君'));
      if (meta.day >= 2 && chance(0.04)) return { gesture: '首をかしげて', face: 'thinking', speech: `${addressOf(id, t)}の言うルールが本当か、確かめたいですね。`, askGM: '人狼は毎晩必ず誰かを襲うのですか？', claim: null, memo: '' };
      if (meta.mode === 'discussion' && meta.pending && meta.pending.who !== id && chance(0.6)) {
        const ok = chance(0.75);
        return { gesture: pick(GEST), face: 'normal', speech: speech + (ok ? ' その提案に賛成です。' : ' その提案には反対です。'), claim: null, agree: ok, memo: '' };
      }
      if (meta.mode === 'discussion' && meta.day === 1 && !meta.pending && !(meta.rules || []).length && chance(0.12))
        return { gesture: pick(GEST), face: 'thinking', speech: speech + ' 今日はまだ材料が少ないので、サイコロで投票しませんか。', claim: null, proposal: '今日はサイコロで投票する', memo: '' };
      const imp = chance(0.5) ? [{ target: pick((meta.alive || []).filter(x => x !== id)) || '', level: pick(['疑う', '強く疑う', '信用寄り']), why: '（ダミー）発言の印象' }] : [];
      return { impressions: imp, gesture: pick(GEST), face: pick(['normal', 'thinking', 'angry', 'worried', 'smile', 'surprised', 'sad']), speech, claim: null, memo: `${NAME[t]}が気になる。` };
    }

    if (kind === 'vote') {
      const cands = (meta.runoff && meta.runoff.length ? meta.runoff : meta.alive).filter(x => x !== meta.id);
      let c = cands;
      if (meta.role === 'wolf') c = cands.filter(x => meta.roles[x] !== 'wolf');
      if (!c.length) c = cands;
      if (attempt === 0 && chance(errorRate / 3)) return { target: 'nobody', reason: '' }; // 不正票（棄権扱いの試験）
      if (meta.gray && meta.gray.length && chance((meta.rules || []).some(r => /サイコロ/.test(r.text)) ? 0.85 : 0.35)) {
        let g = meta.gray;
        if (meta.role === 'wolf') { const h = g.filter(x => meta.roles[x] !== 'wolf'); if (h.length >= 3) g = h; }
        return { target: 'dice', dice: g, reason: 'まだ材料が少ないので、サイコロにした。', memo: 'サイコロにした。' };
      }
      const t = pick(c);
      return { target: t, reason: `${NAME[t]}の今日の発言に矛盾があったから。`, memo: `${NAME[t]}に投票した。` };
    }

    if (kind === 'wolfchat') {
      const c = (meta.alive || []).filter(x => meta.roles[x] !== 'wolf');
      const t = pick(c);
      if (meta.meeting) return { reply: meta.said ? 'わかった、それでいこう。' : '仲間だね。私が占い師を名乗ろうか？', fake: meta.said && meta.said.includes('私が') ? 'none' : 'seer', timing: 'after', memo: '作戦を相談した。' };
      return { reply: `${NAME[t]}がいいと思う。`, attack: t, fake: '', memo: `${NAME[t]}を狙う相談をした。` };
    }
    if (kind === 'night_wolves') {
      const c = meta.alive.filter(x => meta.roles[x] !== 'wolf');
      const t = pick(c);
      return { attack: meta.first ? '' : t, talk: `${NAME[t]}は鋭いので今夜狙う、と相談した。`, memos: Object.fromEntries(meta.wolves.map(w => [w, `${NAME[t]}を襲った。`])) };
    }
    if (kind === 'night_seer') {
      const seen = (meta.knowledge.seer || []).map(x => x.target);
      const c = meta.alive.filter(x => x !== meta.id && !seen.includes(x));
      return { divine: pick(c), memo: '占う人を選んだ。' };
    }
    if (kind === 'night_guard') return { guard: pick(meta.alive.filter(x => x !== meta.id)), memo: '守る人を選んだ。' };
    if (kind === 'gm' && meta.pub) return { answer: '皆様にお答えいたします。人狼は二日目の夜から、毎晩必ずどなたかお一人を襲います。襲わないという選択はございません。' };
    if (kind === 'gm') return { answer: '探偵様、良いご質問でございます。ルールの範囲でお答えしますと、占い師が知るのは「人狼かどうか」だけでございます。' };
    if (kind === 'summary') {
      const t = ['総評', '勝敗の分かれ目', '人狼側の好手と悪手', '人間側の好手と悪手', '光った人・惜しかった人'];
      return { sections: [...t.map(x => ({ title: x, text: `（ダミー）${x}です。1日目の投票が流れを決めました。\n・二行目の箇条書き` })), { title: meta.state && meta.state.human ? `${meta.state.human.name}様への寸評` : '探偵様への寸評', text: '（ダミー）寸評です。' }], closing: '（ダミー）またのお越しを。' };
    }
    if (kind === 'backstage') {
      const sp = meta.speakers || [];
      const lg = sp.find(x => ['tachibana', 'yuto', 'kuroda'].includes(x));
      if (meta.summary && lg) return { lines: [{ who: lg, text: '（ダミー）整理すると、本物の占い師はまだ生きていて、残りの人狼は1人。広間は偽者の結果に引っ張られています。', face: 'thinking', kind: 'summary' }] };
      return { lines: sp.slice(0, meta.said ? 2 : 1).map((id, k) => ({ who: k % 2 ? NAME[id] : id, text: meta.said ? `（ダミー）${NAME[id]}です。そうですね、舞台裏から見るとよく分かります。` : '（ダミー）おっと、そう来たか！', face: 'surprised' })) };
    }
    if (kind === 'backstage_replay') {
      const sp = meta.speakers || [];
      const lg = sp.find(x => ['tachibana', 'yuto', 'kuroda'].includes(x.id));
      const sumLine = lg ? [{ after: Math.max(lg.from, meta.n || 1), who: lg.id, text: '（ダミー）ここまでを整理すると、偽の占い師が場を混乱させています。', kind: 'summary' }] : [];
      const at = [...(meta.stars || []), 1, Math.max(1, meta.n || 1)];
      return { lines: at.flatMap((a, k) => sp.filter(x => x.from <= a).slice(0, 1).map(x => ({ after: a, who: k % 2 ? NAME[x.id] : x.id, text: `（ダミー）${a}番のあとの舞台裏の一言。`, face: 'smile' }))).concat(sumLine, [{ after: 999, who: sp[0] && sp[0].id, text: '範囲外' }]) };
    }
    if (kind === 'aftertalk') return { lines: [{ who: 'ishida', text: '（ダミー）いやあ、あの場面は私も迷いましたよ。' }] };
    return {};
  };
}
