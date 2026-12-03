// AI を使わない固定の場面（プロローグ・朝・投票結果・舞台裏の入口）。
// 呼び出し回数を減らし、秘密の漏れや設定のずれを防ぐ。

import { NAME, PLAYERS, EXTRAS, ROLES, HUMAN, addressOf } from './data.js';

// e: {type:'gm'|'speech'|'narration', who?, text}
const g = text => ({ type: 'gm', text });
const n = text => ({ type: 'narration', text });
const sp = (who, text, face) => (face ? { type: 'speech', who, text, face } : { type: 'speech', who, text });

export const PROLOGUE = [
  n('山奥の洋館。暖炉の火がはぜる広間に、十人の男女が集められている。重い扉が開き、燕尾服の老紳士が静かに入ってきた。'),
  g('ようこそお越しくださいました、皆様。私のことはGMとお呼びください。今宵から皆様には、ひとつのゲームをしていただきます。'),
  g('皆様の中に、人の姿をした人狼が二体、紛れております。人狼は夜ごとに一人を襲います。皆様は昼に話し合い、投票で一人に館から出ていっていただく。人狼をすべて追い出せば皆様の勝ち、人狼の数が人間に並べば人狼の勝ちでございます。'),
  g('ほかに、占い師、霊媒師、狩人、そして人狼の勝利を願う狂人がおります。役職は今夜、お一人ずつにお伝えいたします。なお、この館から出ることは、お勧めいたしません。'),
  sp('todo', '冗談じゃない。……まあいい、まずは顔と名前だ。俺は藤堂、建設会社をやっている。こっちは娘のユイだ。'),
  sp('yui', 'ユイです。高校生。……お父さん、勝手に紹介しないで。', 'angry'),
  sp('kuroda', '黒田です。税理士をしています。状況が理解できませんが、冷静にいきましょう。'),
  sp('misaki', 'ミサキです。カフェで働いてます。えっと……よろしくお願いします。'),
  sp('ren', 'レンです。中古車を売ってます。こういうときこそ、仲良くやれたらいいよね。'),
  sp('aya', 'アヤです。看護師をしています。具合の悪い方がいたら、遠慮なく言ってくださいね。'),
  sp('yuto', 'ユウトです。大学院生です。ルール自体は単純ですよね。合理的に考えれば何とかなるはずです。'),
  sp('tachibana', '橘です。弁護士をしています。事実と推測を分けて話していきましょう。'),
  sp('aya', 'え……橘さん？　まさか、こんなところで会うなんて。', 'surprised'),
  sp('tachibana', 'アヤさん。学生のとき以来の再会が、こんな場所だなんて……。', 'worried'),
  sp('ishida', '石田と申します。もう引退しましたが、役所に勤めておりました。皆さん、どうか落ち着いて。'),
  sp('hayakawa', 'ハヤカワ。カメラマン。……で、あんたらこんな茶番に付き合う気？　俺は帰るわ。'),
  g('ハヤカワ様。お勧めはいたしません、と申し上げましたが。'),
  sp('hayakawa', '知るか。じゃあな。', 'angry'),
  n('ハヤカワは振り返りもせず玄関の扉を押し開け、夜の庭へ出ていった。扉が閉まる重い音が広間に響く。'),
  sp('ren', '本当に出ていっちゃったね。度胸あるなあ。'),
  sp('yuto', 'ある意味では合理的ですよね。付き合う義務はないわけですから。'),
  sp('misaki', '外、真っ暗だったよね……大丈夫かな。', 'worried'),
  n('しばらくして、外から短い物音がした。それきり、何も聞こえない。'),
  sp('todo', '……おかしいな。見てくる。レン君、アヤさん、一緒に来てくれ。'),
  n('三人が玄関の外へ出ると、門の近くの石畳に、ハヤカワがうつ伏せに倒れていた。'),
  sp('aya', 'ハヤカワさん！　聞こえますか、ハヤカワさん！'),
  n('アヤが膝をつき、首筋に指を当て、口元に顔を寄せる。長い沈黙のあと、彼女はゆっくりと首を横に振った。'),
  sp('aya', '……脈も、呼吸もありません。外傷は見当たらないのに……。', 'sad'),
  sp('ren', 'うそでしょ……ついさっきまで、そこで話してたじゃない。', 'surprised'),
  sp('todo', 'くそっ……！　なんなんだ、これは。', 'angry'),
  n('三人が戻ると、広間に残っていた者たちは、その顔色だけで何が起きたかを悟った。'),
  sp('ishida', 'なんということだ……。', 'sad'),
  sp('tachibana', '本当に、命が懸かっている、ということですね。', 'thinking'),
  sp('yui', 'お父さん……。', 'worried'),
  sp('todo', '大丈夫だ、ユイ。俺がついてる。'),
  g('ご理解いただけたようで何よりです。では今夜、皆様お一人ずつに役職をお伝えいたします。どうぞ、良い夜を。'),
];

export const NIGHT0 = [
  n('夜。参加者は一人ずつ個室へ呼ばれ、GMから役職を告げられた。館は静まり返り、それぞれの扉が閉ざされたまま夜が更けていく。'),
];

export function morningLines(day, killed, first) {
  if (first) return [
    n('朝。広間に全員が集まった。誰一人欠けていない。'),
    g('皆様、おはようございます。初夜は人狼も動かぬ決まりでございます。本日から、話し合いと投票を始めていただきます。'),
    g('ひとつ、本日だけの決まりを申し上げます。まだ手がかりの少ない一日目ですので、投票の紙には「サイコロ」と書くこともできます。名乗り出ておらず、占いの結果にも名前の出ていない方の中から、三人以上を選んでお書きくだされば、わたくしがその中からサイコロでお一人を決めます。誰を候補に入れたかは、わたくししか知りません。'),
  ];
  if (killed) return [
    n(`朝。広間に集まった顔ぶれの中に、${NAME[killed]}の姿がない。`),
    g(`残念なお知らせでございます。${NAME[killed]}様が、今朝お部屋で亡くなっておられるのが見つかりました。`),
  ];
  return [
    n('朝。広間に集まった顔ぶれは、昨日と同じだった。'),
    g('皆様、おはようございます。昨夜は、どなたも亡くなられませんでした。'),
  ];
}

// 毎朝の「あと何回外せるか」（用心のための数え：狩人の守りなし、狂人も人狼に票を合わせる）
// 実際にはそこまで悪くならないことが多いので、脅かしすぎない言い方にする
export function marginText({ alive, cases }) {
  const say = k => (k < 0 ? '人狼と狂人の票が、皆様の票に並ぶ恐れがございます' : k === 0 ? '今日の投票で、できれば人狼を当てたいところでございます' : `あと${k}回は外しても持ちこたえられます`);
  const [two, one] = cases;
  const body = one
    ? `人狼が二体とも残っていれば、${say(two.misses)}。一体だけなら、${say(one.misses)}。`
    : `${say(two.misses)}。`;
  const ease = cases.some(c => c.misses <= 0) ? 'もっとも、狩人が守り切ったり、狂人の票がそろわなかったりすれば、もう少し余裕はございます。' : '';
  return `残りは${alive}名様でございます。用心のため、いちばん悪い場合で数えますと、${body}${ease}`;
}
export function marginLine(m) { return g(marginText(m)); }

// 対抗確認のGMの一言
export function checkLine(role, who) {
  return `${NAME[who]}様が${ROLES[role]}を名乗られました。ほかに${ROLES[role]}だとおっしゃる方は、いらっしゃいますか？`;
}
export function noCounterLine(role) {
  return `……ほかに${ROLES[role]}を名乗る方は、いらっしゃらないようですね。`;
}

// 「確定」の印を付ける／外すときのGMの一言
export function confirmLine(role, who, on) {
  const r = ROLES[role];
  return on
    ? { type: 'gm', confirm: { role, who, on: true }, text: `${NAME[who]}様のほかに、${r}を名乗る方はいらっしゃいませんでした。ほかに名乗りうる方が先にいなくなったわけでもございません。${NAME[who]}様を、本物の${r}とみなしてよろしいかと存じます。お名前の下に「確定」の印をお付けいたします。` }
    : { type: 'gm', confirm: { role, who, on: false }, text: `${r}を名乗る方が、ほかにも現れました。${NAME[who]}様の「確定」の印は、外させていただきます。` };
}

export function voteCall(day) {
  if (day === 1) return [g('では、投票に移りましょう。皆様、同時にお一人の名前をお書きください。本日に限り、「サイコロ」と書いても構いません。')];
  return [g('では、投票に移りましょう。皆様、同時にお一人の名前をお書きください。')];
}

const VOTE_NUDGES = [
  'そろそろ投票に移られてはいかがでしょう。',
  '話し合いも煮詰まってまいりましたな。投票のお時間かと存じます。',
  '夜は待ってくれません。そろそろ紙とペンをお配りしましょうか。',
  'お考えはまとまりましたかな。投票へ進まれても構いませんよ。',
];
export function voteNudge(i) { return g(VOTE_NUDGES[i % VOTE_NUDGES.length]); }

export function ballotLines(result) {
  const L = [];
  L.push(n('全員が同時に紙に名前を書き、GMがそれを一枚ずつ開いていく。'));
  const read = result.ballots.map(b => `${NAME[b.voter]}様→${b.target ? NAME[b.target] + '様' + (b.dice ? `（サイコロ・${b.dice}人から）` : '') : '白紙（棄権）'}`).join('\n');
  L.push(g(`読み上げます。\n${read}`));
  const counts = Object.entries(result.tally).sort((a, b) => b[1] - a[1]).map(([id, c]) => `${NAME[id]}様${c}票`).join('、');
  L.push(g(`得票は、${counts || 'なし'}。`));
  if (result.kind === 'exile') L.push(g(`よって、${NAME[result.target]}様に館を去っていただきます。最後に、何かおっしゃりたいことは？`));
  if (result.kind === 'runoff') L.push(g(`${result.candidates.map(x => NAME[x] + '様').join('と')}が同数でございます。お一人ずつ弁明をいただき、もう一度投票いたしましょう。`));
  if (result.kind === 'no_exile') L.push(g(result.lead.length ? '再び同数でございます。本日は、どなたにも去っていただきません。' : '有効な票がございません。本日は、どなたにも去っていただきません。'));
  return L;
}

export function exitLine(target) {
  return [n(`GMが穏やかに玄関を示す。${NAME[target]}は一度だけ振り返り、自らの足で洋館を出ていった。`)];
}

export const NIGHT = [n('夜が更けた。館の灯りがひとつ、またひとつと消えていく。')];

export function endingLines(s, det) {
  const w = { village: '人間側の勝利でございます。人狼は、すべて館を去りました。', wolves: '人狼側の勝利でございます。人狼の数が、人間に並びました。', draw: '三日続けて誰も去らず、誰も亡くならなかった。引き分けでございます。' }[s.winner];
  const roles = PLAYERS.map(p => `${p.name}様は${ROLES[s.roles[p.id]]}`).join('、');
  return [
    n('事件は終わった。広間に残った者たちの前に、GMが進み出る。'),
    g(w),
    g(`皆様の役職を申し上げます。${roles}。`),
    g(`探偵様の指名は${det.list.length ? det.list.map(x => `${x.day}日目に${NAME[x.target]}様（${x.correct ? '正解' : '誤り'}、${x.score > 0 ? '+' : ''}${x.score}点）`).join('、') : 'ございませんでした'}。結果は「${det.result}」、合計${det.total}点でございます。`),
  ];
}


export const EXTRA_SPEAKERS = ['hayakawa', 'gm'];
export { EXTRAS };

// ---------- 参加モード ----------

// 自己紹介（ハヤカワ版と同じ台詞を使う）
const INTRO = {
  todo: '冗談じゃない。……まあいい、まずは顔と名前だ。俺は藤堂、建設会社をやっている。こっちは娘のユイだ。',
  yui: 'ユイです。高校生。……お父さん、勝手に紹介しないで。',
  kuroda: '黒田です。税理士をしています。状況が理解できませんが、冷静にいきましょう。',
  misaki: 'ミサキです。カフェで働いてます。えっと……よろしくお願いします。',
  ren: 'レンです。中古車を売ってます。こういうときこそ、仲良くやれたらいいよね。',
  aya: 'アヤです。看護師をしています。具合の悪い方がいたら、遠慮なく言ってくださいね。',
  yuto: 'ユウトです。大学院生です。ルール自体は単純ですよね。合理的に考えれば何とかなるはずです。',
  tachibana: '橘です。弁護士をしています。事実と推測を分けて話していきましょう。',
  ishida: '石田と申します。もう引退しましたが、役所に勤めておりました。皆さん、どうか落ち着いて。',
};

// 出ていく人ごとの台詞（人柄に合わせた理由）
const EXIT = {
  kuroda: ['……失礼ですが、私は付き合いきれません。根拠のない脅しに従う理由はない。外に出て、警察に連絡します。', '勧められる筋合いもありません。'],
  misaki: ['ご、ごめんなさい。私、こういうの無理です……帰ります！', 'だって、こんなの……おかしいよ。'],
  ren: ['まあまあ。こういうのはさ、外で話をつけたほうが早いんじゃない？　車も置いてあるし、ちょっと様子を見てくるよ。', '大丈夫、すぐ戻るから。'],
  yuto: ['非合理的ですよね。命を懸けたゲームなんて、成立する根拠がない。ハッタリに付き合う必要はありません。僕は帰ります。', '確率的に考えて、ここに残るほうがリスクです。'],
  tachibana: ['これは監禁にあたる行為です。私にここにいる義務はありません。外に出て、助けを呼んできます。', '私を止める法的な根拠は、ありませんね。'],
  ishida: ['……私は年寄りです。若い人たちの代わりに、外の様子を見てまいりましょう。何もなければ、すぐ戻ります。', 'ご心配なく。'],
};
const SEEOFF = {
  kuroda: '本当に出ていきましたね。……軽率な。',
  misaki: '外、真っ暗だったよね……大丈夫かな。',
  ren: '本当に出ていっちゃったね。度胸あるなあ。',
  yuto: 'ある意味では合理的ですよね。付き合う義務はないわけですから。',
  tachibana: '……戻ってくればいいのですが。',
  ishida: '無事だとよいのですがな。',
};
const SHOCK = {
  ren: 'うそでしょ……ついさっきまで、そこで話してたじゃない。',
  ishida: 'なんということだ……。',
  kuroda: '馬鹿な。ついさっきまで、そこで話していたんですよ。',
  yuto: '……冗談、ですよね。',
};
const AFTER = {
  ishida: 'なんということだ……。',
  tachibana: '本当に、命が懸かっている、ということですね。',
  misaki: 'そんな……。',
  yuto: '……前提を、修正する必要がありますね。',
  kuroda: '……信じられない。',
  ren: '……マジかよ、って言いたいところだけど。',
};

export function prologueFor(s) {
  if (s.mode !== 'player') return PROLOGUE;
  const lv = s.leaver;
  const here = s.ids.filter(id => id !== HUMAN);
  const pick = (list, n, not = []) => list.filter(x => here.includes(x) && !not.includes(x)).slice(0, n);
  const L = [
    n('山奥の洋館。暖炉の火がはぜる広間に、十人の男女が集められている。あなたもその一人だ。重い扉が開き、燕尾服の老紳士が静かに入ってきた。'),
    ...PROLOGUE.slice(1, 4),
  ];
  ['todo', 'yui', 'kuroda', 'misaki', 'ren', 'aya', 'yuto', 'tachibana', 'ishida'].forEach(id => {
    L.push(sp(id, INTRO[id]));
    // アヤと橘は学生時代からの親友。ここで思いがけず再会する
    if (id === 'tachibana') {
      L.push(sp('aya', 'え……橘さん？　まさか、こんなところで会うなんて。', 'surprised'));
      L.push(sp('tachibana', 'アヤさん。学生のとき以来の再会が、こんな場所だなんて……。', 'worried'));
    }
  });
  const intro = (s.human && s.human.intro) || `${NAME[HUMAN]}です。よろしくお願いします。`;
  L.push(sp(HUMAN, intro));
  L.push(sp(lv, EXIT[lv][0]));
  L.push(g(`${NAME[lv]}様。お勧めはいたしません、と申し上げましたが。`));
  L.push(sp(lv, EXIT[lv][1]));
  L.push(n(`${NAME[lv]}は振り返りもせず玄関の扉を押し開け、夜の庭へ出ていった。扉が閉まる重い音が広間に響く。`));
  pick(['ren', 'yuto', 'misaki', 'kuroda', 'ishida', 'tachibana'], 2).forEach(id => L.push(sp(id, SEEOFF[id])));
  L.push(n('しばらくして、外から短い物音がした。それきり、何も聞こえない。'));
  const buddy = pick(['ren', 'ishida', 'kuroda', 'yuto'], 1)[0];
  L.push(sp('todo', `……おかしいな。見てくる。${addressOf('todo', buddy)}、アヤさん、一緒に来てくれ。`));
  L.push(n(`三人が玄関の外へ出ると、門の近くの石畳に、${NAME[lv]}がうつ伏せに倒れていた。`));
  if (lv === 'tachibana') {
    // 倒れていたのは、再会したばかりの親友
    L.push(sp('aya', '……嘘でしょう。橘さん、ねえ、橘さん！', 'surprised'));
    L.push(n('アヤが膝をつき、震える指を首筋に当て、口元に顔を寄せる。長い沈黙のあと、彼女は唇を噛んで、ゆっくりと首を横に振った。'));
    L.push(sp('aya', '……脈も、呼吸もありません。外傷は見当たらないのに……どうして。', 'sad'));
  } else {
    L.push(sp('aya', `${addressOf('aya', lv)}！　聞こえますか、${addressOf('aya', lv)}！`));
    L.push(n('アヤが膝をつき、首筋に指を当て、口元に顔を寄せる。長い沈黙のあと、彼女はゆっくりと首を横に振った。'));
    L.push(sp('aya', '……脈も、呼吸もありません。外傷は見当たらないのに……。', 'sad'));
  }
  L.push(sp(buddy, SHOCK[buddy]));
  L.push(sp('todo', 'くそっ……！　なんなんだ、これは。', 'angry'));
  L.push(n('三人が戻ると、広間に残っていた者たちは、その顔色だけで何が起きたかを悟った。'));
  pick(['ishida', 'tachibana', 'misaki', 'yuto', 'kuroda', 'ren'], 2, [buddy]).forEach(id => L.push(sp(id, AFTER[id])));
  L.push(sp('yui', 'お父さん……。', 'worried'));
  L.push(sp('todo', '大丈夫だ、ユイ。俺がついてる。'));
  L.push(PROLOGUE[PROLOGUE.length - 1]);
  return L;
}

export function endingLinesPlayer(s) {
  const side = r => (r === 'wolf' || r === 'madman' ? 'wolves' : 'village');
  const mine = side(s.roles[HUMAN]);
  const w = { village: '人間側の勝利でございます。人狼は、すべて館を去りました。', wolves: '人狼側の勝利でございます。人狼の数が、人間に並びました。', draw: '三日続けて誰も去らず、誰も亡くならなかった。引き分けでございます。' }[s.winner];
  const roles = s.ids.map(id => `${NAME[id]}様は${ROLES[s.roles[id]]}`).join('、');
  const res = s.winner === 'draw' ? '引き分け' : s.winner === mine ? '勝利' : '敗北';
  return [
    n('事件は終わった。広間に残った者たちの前に、GMが進み出る。'),
    g(w),
    g(`皆様の役職を申し上げます。${roles}。`),
    g(`${NAME[HUMAN]}様は${ROLES[s.roles[HUMAN]]}。${mine === 'wolves' ? '人狼側' : '人間側'}として、${res}でございます。`),
  ];
}


// 舞台裏の入口。初回プレイなら、GMが「皆さん俳優でした」と種明かしをする（一度だけ）。
// ended：事件が終わってから舞台裏に来た／already：プレイヤーは先に舞台裏にいた
export function backstageIntro(s, { firstTime = true, ended = false, explained = false, already = false } = {}) {
  const you = s.human ? `${NAME[HUMAN]}様` : '探偵様';
  const lv = s.leaver || 'hayakawa';
  const L = [];
  if (already) {
    L.push(n('モニターの中で照明が一斉に明るくなり、広間に残っていた人々も、笑いながら舞台裏へ入ってきた。'));
  } else if (ended) {
    L.push(n(`GMがぱん、と手を叩いた。広間の照明が一斉に明るくなる。${s.human ? 'あなた' : '探偵'}は館の奥の扉へと案内された。その先は、照明と機材の並ぶ舞台裏だった。門の前で倒れていたはずの${NAME[lv]}も、館を去った人々も、笑顔でそこにいる。`));
  } else {
    L.push(n(`あなたは広間を出され、館の奥の扉の先へ案内された。そこは、照明と機材の並ぶ舞台裏だった。モニターには広間が映り、門の前で倒れていたはずの${NAME[lv]}と、先に退場した人たちが、くつろいだ様子で画面を見ている。`));
  }
  if (!explained) {
    if (firstTime) {
      L.push(g(`${you}、驚かせてしまい申し訳ございません。種明かしをいたしましょう。`));
      L.push(g(s.human ? `まず、${NAME[HUMAN]}様以外の参加者は全員、私が集めた俳優でございます。` : 'まず、ここにいる参加者は全員、私が集めた俳優でございます。'));
      L.push(g(`次に、${NAME[lv]}様も、夜に襲われた方も、館を去った方も、どなたも亡くなってはおりません。`));
      L.push(g(s.human ? `この館の人狼ゲームは、${NAME[HUMAN]}様がこの極限の場でどう考え、どう振る舞われるかを拝見するために、私が用意した舞台でございました。` : 'この館の人狼ゲームは、探偵様の観察眼を見定めるために、私が用意した舞台でございました。'));
    } else {
      L.push(g(`${you}、ご存じのとおり、皆様は俳優で、どなたも亡くなってはおりません。`));
    }
  }
  if (ended) L.push(g(`ここからは舞台裏でございます。${you}、誰に何をお尋ねになっても構いません。`));
  else L.push(g('ここでは、退場された皆様と一緒に、残りのゲームをご覧いただけます。皆様の役職もお見せいたします。こちらの声は広間には届きませんので、どうぞご自由にお話しください。'));
  return L;
}
