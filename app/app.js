/* からだログ — 今日やる動画を1本だけ出して、やったことを記録する
 *
 * 考え方
 *  - 部位は 下半身 → 上半身 → 全身 → 体幹 の4日サイクル(最後に記録した1本目の部位の次を出す)
 *  - 「まだできそう」が2回続いたら、その部位の動画を1段きつくする
 *  - 2本目は同じ部位からもう1本出す(同じ日ならボリュームが増えるだけで回復の妨げにならない)
 *  - 体重は扱わない。測る日を知らせるだけ(日付だけ持ち、数値は Health Planet に入れる)
 *  - データはこの端末の localStorage だけ。外には出さない
 */
'use strict';

const STORE_KEY = 'karadalog.v1';
/* 部位のまわし方: 下半身 → 上半身 → 全身 → 体幹 の4日サイクル。
 * 目標が「筋肉を増やす」なので、体で一番大きい下半身から始め、全身の日を挟んで
 * 下半身と上半身に当たる回数を増やす。厚労省ガイドも大きな筋群をまんべんなく鍛えることを勧めている。 */
/* 1本目のローテ。2026-11-05 に「全身」を外して「背中」を入れた。
 * 全身は1本で部位を広く扱うぶん1部位あたりが薄く、前後の日と中身がかぶっていた。
 * 背中は自重では負荷を作れず手薄だったので、チューブが入ったこの枠に独立させる。
 * 全身の動画は残してあり、設定の「今日の動画を変える」から選べる。 */
const PARTS = ['lower', 'upper', 'back', 'core'];
const PART_LABEL = { upper: '上半身', lower: '下半身', core: '体幹', back: '背中', full: '全身', warmup: 'ウォームアップ', stretch: 'ストレッチ' };
const LEVELS = ['easy', 'normal', 'hard'];
const LEVEL_LABEL = { easy: 'やさしい', normal: 'ふつう', hard: 'きつい' };
const SPARE_TO_LEVEL_UP = 2;   // 「できそう」がこの回数続いたらレベルを上げる
/* 1日にやる本数。1本目=部位のローテ、2本目=体幹(体幹の日は上半身の手薄なところ)。
 * 腹筋を増やしたいという本人の希望で、2026-10-21 に1本立てから変えた。 */
const PLAN_SLOTS = 2;   // ストレッチは別タブに移した(2026-10-31)。記録もしない
const ROLLER_SUB = 'ローラー';   // 腰を痛めやすいので2日に1回まで
/* 必要な道具。動画の概要欄は当てにならなかった(他の動画の宣伝文が混ざる)ので、
 * 確実なものだけ先に入れ、残りは使ったときに本人が覚えさせる。 */
const GEAR_CHOICES = ['なし', 'マット', 'タオル', '椅子', 'ペットボトル', 'ローラー', 'チューブ'];
const ROLLER_REST_DAYS = 1;
const BACKUP_REMIND_DAYS = 30;
const APP_VERSION = 'karadalog-cf-v61';   // sw.js の CACHE_VERSION と合わせる
/* 体組成を測る日の知らせ。アプリは数値を持たない(測った日付だけ)。
 * Web アプリは定時に自分で通知を出せないので、開いたときに画面へ出すだけにしている。 */
const MEASURE_GAP_WARN = 10;       // 前回からこの日数が空いたら、曜日に関係なく知らせる
const EVAL_DATE = '2027-01-18';    // 3か月後に筋肉量と筋肉スコアを見る日

/* 動画マスタ — YouTube「ザ・きんにくTV」再生リスト「自宅で筋トレ」全30本
 * len は動画の長さ(解説を含む総尺)。実際に動く時間はタイトルの「○分」のほう。
 * part / level はタイトルから分類したもの。中身を全部見てはいないので、設定画面で直せる。
 */
const DEFAULT_VIDEOS = [
  // 上半身 — sub で胸→背中→肩→腕と内部でまわす(胸が2本あるので、放っておくと偏る)
  { id: 'PquP1dO3uKg', name: '大胸筋 7種目3分半', len: '15:17', part: 'upper', sub: '胸', level: 'normal' , start: 553, items: [
      { t: 570, name: 'プッシュアップ' },
      { t: 600, name: 'インクラインプッシュアップ' },
      { t: 630, name: 'デクラインプッシュアップ' },
      { t: 660, name: 'フロアーバタフライ' },
      { t: 690, name: 'ワイパーバタフライ' },
      { t: 720, name: 'ツイストプッシュアップ' },
      { t: 750, name: 'レスラープッシュアップ' }
    ] },
  { id: 'RIqa_JtJ3jk', name: '胸＆腹筋 10種目5分', len: '11:05', part: 'upper', sub: '胸', level: 'easy' },
  { id: 'al3CoAGcrTE', name: '背筋 8種目4分（器具なし）', len: '14:45', part: 'back', sub: '背中', level: 'normal' , start: 569, items: [
      { t: 586, name: 'グッドモーニング' },
      { t: 616, name: 'ベントオーバーアームプルダウン' },
      { t: 646, name: 'ニースタンドバックエクステンション' },
      { t: 676, name: 'フロアーエルボープル' },
      { t: 706, name: 'フェイスアップエルボープル' },
      { t: 736, name: 'ライイングバックエクステンション' },
      { t: 766, name: 'ライイングアームサークル' },
      { t: 796, name: 'ライイングアームプルダウン' }
    ] },
  { id: 'DAI9IcAxfPA', name: '肩（三角筋）7種目4分', len: '16:27', part: 'upper', sub: '肩', level: 'normal' , start: 654, items: [
      { t: 641, name: 'サイドトゥーアップ' },
      { t: 671, name: 'リアレイズ' },
      { t: 701, name: 'オーバーヘッドサイドレイズ' },
      { t: 731, name: 'ベントオーバーアームサークル' },
      { t: 761, name: '高速サイドレイズ' },
      { t: 791, name: 'フロアーエルボープッシュ' },
      { t: 821, name: 'フロアーエルボープッシュ（反対側）' },
      { t: 851, name: 'マウンテンショルダープレス' }
    ] },
  { id: 'yjTD95S3TUc', name: '二の腕＆力こぶ 7種目4分半', len: '15:33', part: 'upper', sub: '腕', level: 'easy' , start: 603 , gear: ['ペットボトル'], items: [
      { t: 625, name: 'クローズスタンスプッシュアップ' },
      { t: 655, name: 'アームカール' },
      { t: 685, name: 'リバースプッシュアップ' },
      { t: 715, name: 'レッグプルアームカール' },
      { t: 745, name: 'キックバック' },
      { t: 775, name: 'レッグプルコンセントレーションカール' },
      { t: 805, name: 'レッグプルコンセントレーションカール（逆）' },
      { t: 835, name: 'カール＆プレス' }
    ] },
  { id: 'LARsdRVCvHU', name: '上半身6分（ペットボトルでも可）', len: '13:45', part: 'upper', sub: '上半身まとめて', level: 'normal' , gear: ['ペットボトル'] },

  // 背中と腕の補充(CALISLIFE自重トレ)。きんにくTV は背中1本・腕1本しか無く、
  // 器具なしで「引く」種目が作れないため。タオルは家にあるので追加購入は不要。
  { id: 'IgwjbjOAxQk', name: 'タオルで背中全体 6分', len: '6:04', part: 'back', sub: '背中', level: 'easy', on: false , gear: ['タオル'] },
  { id: 'Q-LGg-58_ZU', name: '背筋7種目 器具なし 6分', len: '6:18', part: 'back', sub: '背中', level: 'normal' },
  { id: 'fk1fw8ERt7E', name: '背筋100回 9種目 6分', len: '6:50', part: 'back', sub: '背中', level: 'hard' },
  { id: 'UHn8wAbY0L0', name: 'タオルで上腕二頭筋', len: '4:46', part: 'upper', sub: '腕', level: 'easy', on: false , gear: ['タオル'] },
  { id: 'DGdaX4PqoLg', name: '上腕三頭筋 4種目', len: '4:50', part: 'upper', sub: '腕', level: 'normal' },

  // チューブの「引く」種目(2026-11-01)。自重では背中に負荷を作れないので、
  // ここだけは道具に頼る。ドアアンカーで引く方向を作る。
  { id: '8ysfRSE_j6g', name: 'チューブで背筋（使い方から）', len: '4:28', part: 'back', sub: '背中', level: 'easy' , gear: ['チューブ'] },
  { id: '-9VBPdxQyTM', name: 'チューブで広い背中 4分', len: '4:32', part: 'back', sub: '背中', level: 'easy' , gear: ['チューブ'] },
  { id: 'KV14VKiSwUs', name: 'チューブで背筋 10種目', len: '5:28', part: 'back', sub: '背中', level: 'normal' , gear: ['チューブ'] },
  { id: 'MO80I4048yI', name: 'チューブで背中全体 5種目', len: '6:07', part: 'back', sub: '背中', level: 'hard' , gear: ['チューブ'] },
  // ドアアンカーで「引く方向」を作る種目(2026-11-05)。本人の持っているチューブ
  // (ハンドル・ドアアンカー・アンクルストラップ付き)に合わせて足した。
  { id: 'LERZe_yu3Ig', name: 'ドアアンカーで背中 3種目', len: '3:49', part: 'back', sub: '背中', level: 'easy' , gear: ['チューブ'] },
  { id: 'T1AXbpU1shM', name: 'チューブで広い背中（初心者向け）', len: '6:13', part: 'back', sub: '背中', level: 'easy' , gear: ['チューブ'] },
  { id: 'udmQr-ECP1M', name: 'チューブで広背筋 12分（初心者向け）', len: '12:49', part: 'back', sub: '背中', level: 'normal' , gear: ['チューブ'] },
  { id: 'gSg5scZMwGo', name: 'チューブで上半身 6種目（背中・腕・肩）', len: '7:12', part: 'upper', sub: '上半身まとめて', level: 'normal' , gear: ['チューブ'] },

  // 下半身 — 体で一番大きい筋群。ここが筋肉量に一番効く
  { id: 'BFitLouawaM', name: '脚 7種目3分半（初級）', len: '15:15', part: 'lower', sub: '太もも', level: 'easy' , start: 638, items: [
      { t: 638, name: 'ニーアップ' },
      { t: 668, name: 'サイドスクワット' },
      { t: 698, name: '前傾バックランジ' },
      { t: 728, name: 'ヒールタッチレッグカール' },
      { t: 758, name: 'ドンキーカーフレイズ' },
      { t: 788, name: 'エルボーインスクワット' },
      { t: 818, name: '四股スクワット' }
    ] },
  { id: 'OlGiInYmSiw', name: 'レッグランジ 4種目3分', len: '10:57', part: 'lower', sub: 'ランジ', level: 'easy' , start: 412, items: [
      { t: 442, name: 'フロントランジ' },
      { t: 472, name: 'バックランジ' },
      { t: 502, name: 'サイドランジ' },
      { t: 532, name: 'ブルガリアンスクワット' }
    ] },
  { id: 'eqZoAgF5Hkw', name: 'お尻 7種目4分半', len: '15:48', part: 'lower', sub: 'お尻', level: 'normal' },
  { id: 'tkRfK1dr15o', name: 'お尻＆内もも 10分', len: '15:52', part: 'lower', sub: 'お尻', level: 'normal' },
  { id: 'oalL5-xQeNg', name: '下半身 9種目6分（中級）', len: '14:24', part: 'lower', sub: '下半身まとめて', level: 'normal' },
  { id: 'GxDRXrpJjpI', name: '腹筋＆下半身 立ったまま9種目10分', len: '10:51', part: 'lower', sub: '立ったまま', level: 'normal' },
  { id: 'OY4JjthP99g', name: '脚 超高強度（企画動画・長い）', len: '28:35', part: 'lower', sub: '太もも', level: 'hard' },

  // 全身 — 下半身と上半身にもう一度当てるための日。在庫が一番多い
  { id: 'nhGh9N0baQA', name: 'スロートレーニング 基本6種目', len: '10:55', part: 'full', sub: 'スロトレ', level: 'easy' },
  { id: 'hge3fr50o0o', name: '全身10種目10分（世界一楽）', len: '11:40', part: 'full', sub: '全身', level: 'easy' },
  { id: 'hMSUxAJHwyc', name: '全身9種目（世界一楽）', len: '14:20', part: 'full', sub: '全身', level: 'easy' },
  { id: 'n5Sl3zSvIUQ', name: '続けられる筋トレ 2種目', len: '13:25', part: 'full', sub: '短い', level: 'easy' },
  { id: 'PqPnVMeYvo4', name: '世界一楽な筋トレ 第2弾', len: '12:43', part: 'full', sub: '短い', level: 'easy' },
  { id: 'SjmZGTU9tPM', name: '座ってできる全身 5分', len: '6:26', part: 'full', sub: '座ってできる', level: 'easy' },
  { id: '1nmW7eILIDA', name: '全身12種目（初心者向け解説つき）', len: '20:41', part: 'full', sub: '全身', level: 'normal' },
  { id: 'G0KSSXOmL-Y', name: '全身10種目10分（脂肪燃焼）', len: '12:04', part: 'full', sub: '全身', level: 'normal' },
  { id: 'dXQ7xgqqX44', name: '全身10種目10分（痩せたい部位）', len: '11:35', part: 'full', sub: '全身', level: 'normal' },
  { id: 'jzUlLi6JFVA', name: 'HIIT 全身9種目6分（飛ばない）', len: '13:25', part: 'full', sub: 'HIIT', level: 'hard' },
  { id: 'cQsupVhKcDg', name: 'HIIT 高強度 全身7分半', len: '11:52', part: 'full', sub: 'HIIT', level: 'hard' },

  // 体幹 — 筋肉量への寄与は小さいので4日に1回
  { id: 'u-wS8jABqQI', name: '腹筋 7種類3分半', len: '12:33', part: 'core', sub: '腹筋', level: 'easy' , start: 197, items: [
      { t: 204, name: 'クランチ' },
      { t: 244, name: 'ニートゥーチェスト' },
      { t: 274, name: 'ツイストレッグレイズ' },
      { t: 304, name: 'バイシクルクランチ' },
      { t: 334, name: 'プランク' },
      { t: 364, name: 'マウンテンクライマー' },
      { t: 436, name: 'シットアップ' }
    ] },
  { id: 'XpoJfzAMneY', name: '腹斜筋 7種目4分', len: '13:39', part: 'core', sub: '脇腹', level: 'easy' },
  { id: '590CWWrC4PM', name: 'プランク 7種目4分', len: '13:24', part: 'core', sub: 'プランク', level: 'normal' },
  { id: 'o5vb430_m38', name: '下腹部＆くびれ 10種目10分', len: '10:50', part: 'core', sub: '下腹', level: 'normal' },
  { id: '0HIaPspC7lQ', name: '腹筋・お尻・内腿 10種目10分', len: '17:01', part: 'core', sub: '腹とお尻', level: 'hard' },

  // 腹筋ローラー。持っているのに使う動画が無かったので足す。
  // sub が ROLLER_SUB のものは、腰を痛めないよう2日に1回までしか出さない。
  { id: 'Z-h6_7In8G0', name: 'ローラー 安全な使い方とフォーム', len: '4:41', part: 'core', sub: 'ローラー', level: 'easy', once: true , gear: ['ローラー'] },
  { id: 'q2p3JUSlwXo', name: 'ローラー 腹筋5種目（世界チャンプ直伝）', len: '5:58', part: 'core', sub: 'ローラー', level: 'normal' , gear: ['ローラー'] },
  { id: 'qhO8aBENLjk', name: 'ローラー 腹直筋と腹斜筋 8分', len: '8:32', part: 'core', sub: 'ローラー', level: 'hard' , gear: ['ローラー'] },

  { id: 'fZJO5hYB0Tc', name: 'ウォーミングアップ（動的ストレッチ）', len: '9:20', part: 'warmup', sub: '準備運動', level: 'easy' },

  // ストレッチ。3本目に毎日出す。長座で腰が曲がる(股関節まわりが硬い)ため。
  { id: '-Y5bOC_ecB0', name: '股関節が超硬い人向け 毎日9分', len: '9:35', part: 'stretch', sub: '股関節', level: 'easy' },
  { id: 'cJXY4ghyRyc', name: '長座が辛い・前屈で骨盤が立たない人へ', len: '15:55', part: 'stretch', sub: '長座・前屈', level: 'easy' },
  // 抱っこで腰・お尻が凝るという話から追加(意見 #15)
  { id: 'anHktHYc3cA', name: '寝ながら腰痛対策ストレッチ 9分', len: '9:34', part: 'stretch', sub: '腰', level: 'easy' },
  { id: 'KuSBg8UqGco', name: 'おしりのストレッチ 12分', len: '12:33', part: 'stretch', sub: 'お尻', level: 'easy' },
  { id: 'ZCIoX1QLQHg', name: '腰の疲労回復ストレッチ 10分', len: '11:24', part: 'stretch', sub: '腰・骨盤', level: 'easy' },
  // 本人のプレイリスト「ストレッチ」から(2026-10-31)
  { id: 'ZYTlwh_FhoU', name: '肩甲骨が超硬い人向け 12分', len: '12:49', part: 'stretch', sub: '肩甲骨', level: 'easy' },
  { id: '0HSnE1BRO-A', name: '腰痛持ちの方へおすすめ 10分', len: '11:37', part: 'stretch', sub: '腰痛', level: 'easy' },
  { id: '4zC3TO8DQms', name: 'ガチガチの肩こりを解消 6分', len: '6:58', part: 'stretch', sub: '肩こり', level: 'easy' },
  { id: 'KySYkJUpC0k', name: 'チューブで肩甲骨まわり 10分', len: '9:45', part: 'stretch', sub: 'チューブ', level: 'easy' , gear: ['チューブ'] },
  // 開脚前屈ができないという話から(2026-11-02)。まずは長座で骨盤を立てるほうが先
  { id: 'Re5FPU5_37g', name: '開脚できるようになるストレッチ 14分', len: '14:10', part: 'stretch', sub: '開脚', level: 'easy' },
];

/* ---------- 日付 ---------- */

function todayStr(d) {
  const t = d || new Date();
  const p = n => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

function addDays(str, n) {
  const [y, m, d] = str.split('-').map(Number);
  const t = new Date(y, m - 1, d + n);
  return todayStr(t);
}

function diffDays(a, b) {
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  const ta = new Date(pa[0], pa[1] - 1, pa[2]).getTime();
  const tb = new Date(pb[0], pb[1] - 1, pb[2]).getTime();
  return Math.round((ta - tb) / 86400000);
}

// 0=日曜 ... 6=土曜
function weekdayOf(str) {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d).getDay();
}

// 月曜はじまりの週の初日
function weekStart(str) {
  const [y, m, d] = str.split('-').map(Number);
  const t = new Date(y, m - 1, d);
  const shift = (t.getDay() + 6) % 7;
  return addDays(str, -shift);
}

function fmtDate(str) {
  const [, m, d] = str.split('-');
  return `${Number(m)}/${Number(d)}`;
}

/* ---------- 保存 ---------- */

const defaultState = () => ({
  v: 1,
  logs: [],                                           // {d, id, part, level, spare, slot}
  levels: { lower: 'easy', upper: 'easy', back: 'easy', full: 'easy', core: 'easy' },
  spareRun: { lower: 0, upper: 0, back: 0, full: 0, core: 0 },
  videos: null,                                       // 編集したときだけ配列が入る
  todayPick: null,                                    // {d, ids:{slot:id}} 手で選んだ今日の動画
  partPick: null,                                     // {d, part} 今日だけ手で選んだ部位
  owed: [],                                           // ずらして飛ばした部位。翌日ここへ戻る
  lastExport: null,
  measure: { weekday: 0, last: null },                // 測る曜日(既定は日曜)と、最後に測った日
  evalSeen: false,                                    // 評価日の知らせを確認したか
  starts: {},                                         // {動画ID: 秒} 運動が始まる位置。覚えさせた分
  gear: {},                                           // {動画ID: [道具]} 覚えさせた分
  goal: '',                                           // 目標の数値。端末内にだけ置く(公開コードに入れない)
  backMoved: false,                                   // 背中を上半身から付け替えたか(一度だけ)
  rollerCapped: false,                                // 立ちコロの処方を膝コロへ戻したか(一度だけ)
  rx: {},                                             // {種目キー: {load, reps, last, updated}} 処方
  measured: null,                                     // 実力を測った日。測っていなければ null
  rxMin: 15,                                          // メニューで最後に選んだ持ち時間(分)
  noTube: false,                                      // メニューにチューブの種目を出さない(手元に無いとき)。戻すまで続く
  rxBackup: null,                                     // 測り直す前の処方。{rx, measured}
  draft: null,                                        // {d, ex:{種目キー:[セットごとの数]}} 書きかけ
  vol: 100,                                           // 音の大きさ(0〜100)
  restSet: 30,                                        // セット間の休み(秒)。REST_SET と同じ値
  restEx: 30,                                         // 種目を変えるときの休み(秒)。REST_EX と同じ値
});

let state = defaultState();

function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    state = Object.assign(defaultState(), parsed);
    // 古い・壊れた値が入っていても落ちないように最低限ならす
    if (!Array.isArray(state.logs)) state.logs = [];
    PARTS.forEach(p => {
      if (!LEVELS.includes(state.levels[p])) state.levels[p] = 'easy';
      if (typeof state.spareRun[p] !== 'number') state.spareRun[p] = 0;
    });
    // measure は後から足した項目。古い保存データには無いので作り直す
    if (!state.measure || typeof state.measure !== 'object') state.measure = { weekday: 0, last: null };
    const wd = Number(state.measure.weekday);
    state.measure.weekday = (Number.isInteger(wd) && wd >= 0 && wd <= 6) ? wd : 0;
    if (typeof state.measure.last !== 'string') state.measure.last = null;
    if (!Array.isArray(state.owed)) state.owed = [];
    state.owed = state.owed.filter(p => PARTS.includes(p));
    if (!state.starts || typeof state.starts !== 'object') state.starts = {};
    if (!state.gear || typeof state.gear !== 'object') state.gear = {};
    mergeNewVideos();
    moveBackVideos();
    capRoller();
  } catch (e) {
    console.warn('保存データを読めなかったので初期状態で始めます', e);
    state = defaultState();
  }
}

function save() {
  // 同期しているときは、中身が変わった時刻を残す(両方の端末で変えたとき、設定は後の方を使うため)
  if (sync.code && !syncApplying) {
    const h = contentHash(state);
    if (h !== savedHash) { savedHash = h; state.savedAt = Date.now(); }
  }
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (e) {
    toast('保存できませんでした（ブラウザの設定を確認してください）');
    console.error(e);
  }
  if (!syncApplying) syncSchedule();
}

function videos() {
  return (state.videos && state.videos.length) ? state.videos : DEFAULT_VIDEOS.map(v => ({ ...v, on: v.on !== false }));
}

/* 動画リストを一度でも触ると、その時点の一覧が端末に保存される(state.videos)。
 * 以後はそちらが使われるので、あとから足した動画がその端末にだけ出てこない。
 * 保存ずみの一覧に無い動画を、読み込みのたびに後ろへ足して追いつかせる。
 * 既にある動画は触らない(オン・オフや部位の直しを上書きしないため)。 */
function mergeNewVideos() {
  if (!Array.isArray(state.videos) || !state.videos.length) return;
  const have = new Set(state.videos.map(v => v && v.id));
  const added = DEFAULT_VIDEOS.filter(v => !have.has(v.id));
  if (!added.length) return;
  state.videos = state.videos.concat(added.map(v => ({ ...v, on: v.on !== false })));
  save();
}

/* ---------- 今日やることを決める ---------- */

function logsOf(d) { return state.logs.filter(l => l.d === d); }

// 次にやる部位 = 最後に記録した1本目の部位の次。
// 2本目(追加の1本)はローテの基準にしない。基準にすると順番が飛ぶため。
function nextPart() {
  // 飛ばした部位があれば、まずそこへ戻る(チューブなしでできない部位は、戻せるようになるまで後回し)
  const owed = (Array.isArray(state.owed) ? state.owed : []).find(p => PARTS.includes(p) && !skipPart(p));
  if (owed) return owed;
  for (let i = state.logs.length - 1; i >= 0; i--) {
    const l = state.logs[i];
    // 順番を取り戻すために入れた日と、同じ日に足したおまけの部位(skip)は、まわしの数に入れない
    if (l.slot !== 1 || l.owed || l.skip) continue;
    const idx = PARTS.indexOf(l.part);
    if (idx < 0) continue;
    for (let k = 1; k <= PARTS.length; k++) {
      const p = PARTS[(idx + k) % PARTS.length];
      if (!skipPart(p)) return p;
    }
    return PARTS[(idx + 1) % PARTS.length];
  }
  return PARTS[0];
}

/* チューブなしの間、まわしから外す部位(チューブを使わない種目が1つも無い部位。いまは背中)。
 * 飛ばしたことは owed に残さないので、チューブありに戻せば順番どおりに背中が来る。 */
function skipPart(p) {
  return !!state.noTube && !EXERCISES.some(e => e.part === p && e.type !== 'tube');
}

/* 今日やる部位。手で入れ替えた日はそれを出す */
function todayPart() {
  const p = state.partPick;
  if (p && p.d === todayStr() && PARTS.includes(p.part)) return p.part;
  return nextPart();
}

/* 今日だけ部位を入れ替える。記録を始めた後に変えたときは「同じ日に別の部位も足す」意味になり、
 * まわしの扱いは記録したときに settleLater() が決める */
function setTodayPart(part) {
  if (!PARTS.includes(part)) return false;
  state.partPick = { d: todayStr(), part };
  save();
  return true;
}

/* 1日の1本目を記録したときに、まわしの順番の帳尻を合わせる。
 * 入れ替えで飛ばした部位は owed に覚えておき、翌日そこへ戻る。
 * 戻ってやった分は owed から外し、記録に印を付けて「次の部位」の計算から外す
 * (そうしないと、戻った部位の次から数え直してしまう)。 */
function settleOwed(part) {
  if (!Array.isArray(state.owed)) state.owed = [];
  if (!PARTS.includes(part)) return {};
  const wanted = nextPart();                     // owed を触る前に見る
  const i = state.owed.indexOf(part);
  if (i >= 0) state.owed.splice(i, 1);
  let push = null;
  if (wanted !== part && PARTS.includes(wanted) && !state.owed.includes(wanted)) {
    state.owed.push(wanted);
    push = wanted;
  }
  return { owed: i >= 0, push: push };
}

/* 今日2つ目以降の記録(メニューの種目)。まわしの数に入れるかどうかを決める。
 * - 同じ部位の続き: その部位の最初の記録に合わせる。ただし後から別の部位で順番が進んでいたら数えない
 *   (数えると、最後に記録した部位の次からまわしが戻ってしまう)
 * - 別の部位を足した: 飛ばしていた部位なら借りを返したことにする。次に来るはずの部位なら
 *   順番を1つ進める。それ以外はおまけとして数えない */
function settleLater(part) {
  const today = logsOf(todayStr()).filter(l => l.slot === 1);
  const same = today.filter(l => l.part === part);
  if (same.length) {
    const counted = today.filter(l => !l.owed && !l.skip);
    const last = counted[counted.length - 1];
    return { skip: !!(same[0].owed || same[0].skip) || !!(last && last.part !== part) };
  }
  if (!Array.isArray(state.owed)) state.owed = [];
  const i = state.owed.indexOf(part);
  if (i >= 0) { state.owed.splice(i, 1); return { owed: true }; }
  if (part === nextPart()) return {};
  return { skip: true };
}

/* 取り消したときに、ずらした順番も元へ戻す(消すのは今日の分だけなので、そのまま逆をやれる) */
function restoreOwed(l) {
  if (!Array.isArray(state.owed)) state.owed = [];
  if (l.owedPush && PARTS.includes(l.owedPush)) {
    const i = state.owed.indexOf(l.owedPush);
    if (i >= 0) state.owed.splice(i, 1);
  }
  if (l.owed && PARTS.includes(l.part) && !state.owed.includes(l.part)) state.owed.unshift(l.part);
}

/* 1本目をこれから記録するのか(今日まだ1本目が無いか) */
function firstOfToday() {
  return !logsOf(todayStr()).some(l => l.slot === 1);
}

// その部位で直近にやった細かい部位(胸・背中など)。偏りを避けるために使う
function recentSubs(part, n) {
  const subs = [];
  for (let i = state.logs.length - 1; i >= 0 && subs.length < n; i--) {
    if (state.logs[i].part !== part) continue;
    const v = findVideo(state.logs[i].id);
    if (v && v.sub) subs.push(v.sub);
  }
  return subs;
}

/* ローラーを今日出してよいか。直近 ROLLER_REST_DAYS 日に使っていたら出さない。
 * 腹筋ローラーは腰を痛めやすく、本人は始めたばかりのため。 */
function rollerOk(d) {
  const today = d || todayStr();
  for (let i = state.logs.length - 1; i >= 0; i--) {
    const l = state.logs[i];
    const gap = diffDays(today, l.d);
    if (gap > ROLLER_REST_DAYS) break;
    if (gap === 0 && l.d === today) {
      const v0 = findVideo(l.id);
      if (v0 && v0.sub === ROLLER_SUB) return false;
      continue;
    }
    const v = findVideo(l.id);
    if (v && v.sub === ROLLER_SUB) return false;
  }
  return true;
}

function pickVideo(part, level, excludeIds) {
  // once の動画(フォーム解説など)は、一度やったらもう出さない。
  // 解説だけで回数が無いので、繰り返し出ると練習にならないため。
  const didOnce = new Set(state.logs.map(l => l.id));
  let pool = videos().filter(v => v.on !== false && v.part === part && !(v.once && didOnce.has(v.id)));
  if (!rollerOk()) pool = pool.filter(v => v.sub !== ROLLER_SUB);
  // チューブなしのときはチューブの動画を勧めない(器具なしの動画が無い部位では外さない)
  if (state.noTube) {
    const free = pool.filter(v => !(v.gear || []).includes('チューブ'));
    if (free.length) pool = free;
  }
  if (!pool.length) pool = videos().filter(v => v.on !== false && v.part === part && !(v.once && didOnce.has(v.id)));
  if (!pool.length) pool = videos().filter(v => v.on !== false && v.part === part);
  if (!pool.length) return null;

  const recent = new Set(excludeIds || []);
  const recentSub = new Set(recentSubs(part, 2));              // 直近2回の細かい部位は避ける
  const order = [level, ...LEVELS.filter(l => l !== level)];   // まず希望のレベル、無ければ他

  const oneOf = list => list[Math.floor(Math.random() * list.length)];

  for (const lv of order) {
    const sameLv = pool.filter(v => v.level === lv);
    if (!sameLv.length) continue;
    // 1) 動画も細かい部位も新しい 2) 動画だけでも新しい
    const best = sameLv.filter(v => !recent.has(v.id) && !recentSub.has(v.sub));
    if (best.length) return oneOf(best);
    const second = sameLv.filter(v => !recent.has(v.id));
    if (second.length) return oneOf(second);
    // このレベルは全部やり尽くしている → 次のレベルを見る
  }
  // どのレベルにも新しいものが無い。それでも何か返す(画面を空にしない)
  const any = pool.filter(v => !recent.has(v.id));
  return oneOf(any.length ? any : pool);
}

function recentIds(n) {
  return state.logs.slice(-n).map(l => l.id);
}

function findVideo(id) {
  return videos().find(v => v.id === id) || null;
}

// 今日の1本目
/* 手で選んだ動画の取り出し。古い保存データ({d,id})にも対応する */
function pickedId(slot) {
  const p = state.todayPick;
  if (!p || p.d !== todayStr()) return null;
  if (p.ids) return p.ids[String(slot)] || null;
  return slot === 1 ? (p.id || null) : null;   // 1本立てだった頃のデータ
}

function setPicked(slot, id) {
  const d = todayStr();
  if (!state.todayPick || state.todayPick.d !== d || !state.todayPick.ids) {
    const old = (state.todayPick && state.todayPick.d === d && state.todayPick.id)
      ? { '1': state.todayPick.id } : {};
    state.todayPick = { d, ids: old };
  }
  state.todayPick.ids[String(slot)] = id;
  save();
}

/* リンクで今日の1本目を決める。?v=<動画ID> を付けて開くと、その動画が今日の分になる。
 * スマホを触っている最中に「今日はこれ」と決めたいとき用。記録ずみなら何もしない。 */
function applyLinkPick() {
  let id = '';
  try { id = new URLSearchParams(location.search).get('v') || ''; } catch (e) { return; }
  if (!id) return;
  // URL に残すと、次に開いたときも同じ動画になってしまうので消す
  try { history.replaceState(null, '', location.pathname); } catch (e) {}
  const v = findVideo(id);
  if (!v) { toast('その動画は見つかりません'); return; }
  if (logsOf(todayStr()).some(l => l.slot === 1)) { toast('今日はもう記録済みです'); return; }
  setPicked(1, id);
  toast('今日の動画にしました');
}

/* 背中を上半身から独立させた(2026-11-05)。保存ずみの一覧を持つ端末では
 * 部位が「上半身」のままなので、背中の日に出す動画が無くなってしまう。
 * 一度だけ付け替える。本人が後から部位を直したら、それはそのまま残る。 */
const BACK_IDS = ['al3CoAGcrTE', 'IgwjbjOAxQk', 'Q-LGg-58_ZU', 'fk1fw8ERt7E',
                  '8ysfRSE_j6g', '-9VBPdxQyTM', 'KV14VKiSwUs', 'MO80I4048yI'];

function moveBackVideos() {
  if (state.backMoved) return;
  state.backMoved = true;
  if (Array.isArray(state.videos) && state.videos.length) {
    state.videos.forEach(v => { if (v && BACK_IDS.includes(v.id) && v.part === 'upper') v.part = 'back'; });
  }
  save();
}

/* 測定で腹筋ローラーが「立ちコロ」になってしまった分を膝コロへ戻す。
 * 測り直すと他の種目の処方まで消えるので、ここだけ一度きりで直す。 */
function capRoller() {
  if (state.rollerCapped) return;
  state.rollerCapped = true;
  const r = state.rx && state.rx.roller;
  if (r && r.load > 1) { r.load = 1; r.reps = REP_MIN; }
  save();
}

function todaysPlan() {
  const d = todayStr();
  const picked = pickedId(1);
  if (picked) {
    const v = findVideo(picked);
    if (v) return { video: v, part: v.part, level: v.level };
  }
  const part = todayPart();
  const level = state.levels[part] || 'easy';
  const video = pickVideo(part, level, recentIds(6));
  return { video, part, level };
}

// 追加の1本(余力ありのとき)は同じ部位をもう1本。何本目でも同じ考え方で出す。
// 同じ日のうちなら回復の妨げにならず、その部位のボリュームが増えて筋肉を増やす方向に効く。
// 別の部位を足すと、その部位の回復日程がずれる。
// 動画は今日やったものと別になり、pickVideo が直近の細かい部位も避けるので、
// 胸をやった日の次は背中や肩が出る。
/* 今日の slot 番目にやる分を決める。
 *  slot 1 … 部位のローテ(下半身→上半身→全身→体幹)
 *  slot 2 … 体幹。1本目が体幹の日は、上半身の手薄なところ(背中・腕)
 * ストレッチはここでは出さない(別タブ)。
 * PLAN_SLOTS を超えた分は nextPlan()(余力があるときの追加)が決める。 */
function planFor(slot) {
  if (slot <= 1) return todaysPlan();
  const picked = pickedId(slot);
  if (picked) {
    const pv = findVideo(picked);
    if (pv) return { video: pv, part: pv.part, level: pv.level };
  }
  const d = todayStr();
  const done = logsOf(d).map(l => l.id);

  const mainPart = (logsOf(d).find(l => l.slot === 1) || {}).part || todayPart();
  const part = mainPart === 'core' ? 'upper' : 'core';
  const level = state.levels[part] || 'easy';
  const v = pickVideo(part, level, done);
  return v ? { video: v, part, level: v.level } : null;
}

function nextPlan() {
  const d = todayStr();
  const todayLogs = logsOf(d);
  const first = todayLogs.find(l => l.slot === 1);
  const done = todayLogs.map(l => l.id);
  const part = first ? first.part : todayPart();
  const level = first ? first.level : (state.levels[part] || 'easy');

  const v = pickVideo(part, level, done);
  if (v) return { video: v, part, level: v.level };

  // その部位に出せる動画が残っていなければ全身から
  const alt = pickVideo('full', 'easy', done.concat(recentIds(4)));
  return alt ? { video: alt, part: 'full', level: alt.level } : null;
}

/* ---------- 記録する ---------- */

function recordDone(video, part, level, slot) {
  const d = todayStr();
  // 2本目を「実際にやった」ことを、この日のレベル上げの条件にする。
  // 「できそう」と答えただけでやらなかった日に上がってしまうのを防ぐ。
  // 決められた本数(PLAN_SLOTS)を超えて、実際にやった日だけ数える。
  // 2本目は毎日やる前提になったので、「2本目をやった=余力あり」ではなくなった。
  const firstExtra = slot > PLAN_SLOTS && !logsOf(d).some(l => l.slot > PLAN_SLOTS);
  const st = (slot === 1 && firstOfToday()) ? settleOwed(part) : {};
  const log = { d, id: video.id, part, level, spare: null, slot };
  if (st.owed) log.owed = true;
  if (st.push) log.owedPush = st.push;
  state.logs.push(log);
  if (firstExtra) countSpareDay(part);
  save();
}

/* その部位の「余力のあった日」を1日ぶん数え、2日たまったらレベルを上げる */
function countSpareDay(part) {
  if (!PARTS.includes(part)) return;
  state.spareRun[part] = (state.spareRun[part] || 0) + 1;
  if (state.spareRun[part] < SPARE_TO_LEVEL_UP) return;
  const i = LEVELS.indexOf(state.levels[part] || 'easy');
  if (i < LEVELS.length - 1) {
    state.levels[part] = LEVELS[i + 1];
    toast(`${PART_LABEL[part]}を「${LEVEL_LABEL[state.levels[part]]}」に上げました`);
  }
  state.spareRun[part] = 0;
}

function setSpare(hasSpare) {
  const d = todayStr();
  // 今日の最後の記録に余力を書く
  let answered = null;
  for (let i = state.logs.length - 1; i >= 0; i--) {
    if (state.logs[i].d === d) { state.logs[i].spare = hasSpare; answered = state.logs[i]; break; }
  }
  if (!answered) return;

  // レベルを上げるのは「2本目を実際にやった日」だけ(recordDone で数える)。
  // ここでは「ここまで」と答えたときの据え置き(積み上がりを戻す)だけを見る。
  // 1本目の回答だけを見るのは、1日に何段も上がらないようにするため。
  if (answered.slot === PLAN_SLOTS && !hasSpare) {
    const part = PARTS.includes(answered.part) ? answered.part : null;
    if (part) state.spareRun[part] = 0;
  }
  save();
}

/* 記録を消すだけだと、上がった(下がった)目標が残ってしまう。控えまで戻す */
function restoreRx(l) {
  if (!l.ex || !state.rx || !state.rx[l.ex]) return;
  if (l.prev) {
    state.rx[l.ex] = { ...l.prev };
  } else {
    // 控えが無い古い記録。負荷だけは戻せる
    const n = Number(l.level);
    if (Number.isFinite(n)) state.rx[l.ex].load = n;
    state.rx[l.ex].last = null;
  }
}

function undoToday() {
  const d = todayStr();
  const before = state.logs.length;
  // 同じ種目が複数あれば、一番古いものの控えまで戻す
  state.logs.filter(l => l.d === d).reverse().forEach(l => { restoreRx(l); restoreOwed(l); });
  state.logs = state.logs.filter(l => l.d !== d);
  state.todayPick = null;
  state.partPick = null;
  save();
  return before - state.logs.length;
}

/* 押し間違えた1種目だけ取り消す */
function undoEx(key) {
  const d = todayStr();
  const hit = state.logs.filter(l => l.d === d && l.ex === key);
  if (!hit.length) return 0;
  hit.slice().reverse().forEach(l => { restoreRx(l); restoreOwed(l); });
  state.logs = state.logs.filter(l => !(l.d === d && l.ex === key));
  save();
  return hit.length;
}

/* ---------- 集計 ---------- */

function doneDays() {
  return [...new Set(state.logs.map(l => l.d))].sort();
}

// 連続日数。今日やっていなければ昨日までの連続を返す(まだ途切れていない扱い)
function streak() {
  const days = new Set(doneDays());
  const t = todayStr();
  let cur = days.has(t) ? t : addDays(t, -1);
  if (!days.has(cur)) return 0;
  let n = 0;
  while (days.has(cur)) { n++; cur = addDays(cur, -1); }
  return n;
}

function thisWeekDays() {
  const ws = weekStart(todayStr());
  return doneDays().filter(d => d >= ws).length;
}

function balance30() {
  const from = addDays(todayStr(), -29);
  const counts = { upper: 0, lower: 0, core: 0, back: 0 };
  state.logs.filter(l => l.d >= from).forEach(l => {
    if (counts[l.part] === undefined) counts[l.part] = 0;
    counts[l.part]++;
  });
  return counts;
}

/* ---------- 測る日の知らせ ---------- */

/* 出すものを決めて返す。何も出さないときは null。
 * 数値は持たない。「測った」を押した日付だけを残す。 */
function measureNotice(d) {
  const today = d || todayStr();
  const last = state.measure.last;
  if (last === today) return null;                       // 今日はもう測った

  if (last) {
    const gap = diffDays(today, last);
    if (gap >= MEASURE_GAP_WARN) {
      return { kind: 'gap', text: `前回の測定から${gap}日たっています。` };
    }
  }
  if (weekdayOf(today) !== state.measure.weekday) return null;
  return {
    kind: 'day',
    text: last ? `今日は測る日です（前回 ${fmtDate(last)}）` : '今日は測る日です。',
  };
}

function markMeasured() {
  state.measure.last = todayStr();
  save();
}

// 評価日(3か月後の見直し)。一度確認したら出さない
function evalNotice(d) {
  const today = d || todayStr();
  if (state.evalSeen) return null;
  if (diffDays(today, EVAL_DATE) < 0) return null;
  return { kind: 'eval', text: '見直しの日です。筋肉量と筋肉スコアを確認してください。' };
}

/* ---------- 画面 ---------- */

const $ = sel => document.querySelector(sel);

let shownPlan = null;   // 今この画面に出している「今日やること」

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, 2600);
}

/* 運動が始まる位置(秒)。覚えさせた分があればそれを使う。
 * 既定値は自動生成字幕から求めたもの(いちばん長い[音楽]だけの区間の先頭)。 */
function startOf(id) {
  const mine = state.starts && state.starts[id];
  if (typeof mine === 'number' && mine >= 0) return mine;
  const v = findVideo(id);
  return (v && typeof v.start === 'number') ? v.start : 0;
}

/* その動画でやる種目。{ t: 秒, name: '種目名' } の並び。
 * t があるとその位置へ飛べる。データが無い動画は空(画面には何も出さない)。
 * 種目名は動画のテロップから書き写したもので、概要欄や字幕からは取れなかった。 */
function itemsOf(id) {
  const v = findVideo(id);
  const raw = (v && Array.isArray(v.items)) ? v.items : [];
  return raw
    .map(x => (typeof x === 'string' ? { name: x } : x))
    .filter(x => x && x.name);
}

/* その動画に要る道具。覚えさせた分があればそれを使う */
function gearOf(id) {
  const mine = state.gear && state.gear[id];
  if (Array.isArray(mine)) return mine;
  const v = findVideo(id);
  return (v && Array.isArray(v.gear)) ? v.gear : [];
}

function setGear(id, name) {
  const now = gearOf(id).slice();
  if (name === 'なし') {
    state.gear[id] = [];
  } else {
    const i = now.indexOf(name);
    if (i >= 0) now.splice(i, 1); else now.push(name);
    state.gear[id] = now;
  }
  save();
}

function fmtSec(sec) {
  const m = Math.floor(sec / 60), r = Math.floor(sec % 60);
  return `${m}:${String(r).padStart(2, '0')}`;
}

function ytUrl(id) {
  const t = startOf(id);
  return `https://www.youtube.com/watch?v=${id}` + (t > 0 ? `&t=${t}s` : '');
}

// アプリの中で再生するための URL
function ytEmbed(id) {
  const t = startOf(id);
  return `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1&enablejsapi=1`
    + (t > 0 ? `&start=${t}` : '');
}

function cardHtml(plan, slot) {
  const v = plan.video;
  if (!v) {
    return `<div class="card"><p class="vtitle">動画がありません</p>
      <p class="note">設定の「動画リスト」で、この部位の動画を1つ以上オンにしてください。</p></div>`;
  }
  const items = itemsOf(v.id);
  const itemsHtml = items.length ? `
      <div class="items">
        <p class="items-head">やる種目（${items.length}つ）</p>
        <ol>
          ${items.map(it => `<li>${typeof it.t === 'number'
            ? `<button type="button" class="seek" data-seek="${it.t}" data-seek-id="${escapeHtml(v.id)}">${escapeHtml(fmtSec(it.t))}</button>`
            : ''}<span>${escapeHtml(it.name)}</span></li>`).join('')}
        </ol>
        <p class="note">時間を押すと、再生中の動画がその種目まで飛びます。</p>
      </div>` : '';
  return `
    <div class="card">
      <div class="part-row">
        <span class="part-badge">${escapeHtml(PART_LABEL[plan.part] || plan.part)}</span>
        ${v.sub ? `<span class="sub-badge">${escapeHtml(v.sub)}</span>` : ''}
        <span class="level-badge level-${v.level}">${LEVEL_LABEL[v.level]}</span>
      </div>
      <p class="vtitle">${escapeHtml(v.name)}</p>
      <p class="vmeta">動画 ${escapeHtml(v.len)}（解説を含む長さ）</p>
      ${gearOf(v.id).length
        ? `<p class="gear-line">要るもの：<strong>${escapeHtml(gearOf(v.id).join('・'))}</strong></p>`
        : ''}
      ${itemsHtml}
      <div class="gear-box" hidden data-gearbox="${escapeHtml(v.id)}">
        <p class="note">この動画に要るものを選んでください（複数可）。</p>
        <div class="chips">
          ${GEAR_CHOICES.map(g => `<button type="button" class="chip${gearOf(v.id).includes(g) ? ' on' : ''}" data-gear="${escapeHtml(v.id)}" data-gear-name="${escapeHtml(g)}">${escapeHtml(g)}</button>`).join('')}
        </div>
      </div>
      <div class="player" data-player="${escapeHtml(v.id)}">
        <button class="btn primary wide play" data-play="${escapeHtml(v.id)}">
          ${startOf(v.id) > 0 ? `${escapeHtml(fmtSec(startOf(v.id)))} から再生` : 'ここで再生'}
        </button>
      </div>
      <div class="btn-row">
        <a class="btn" href="${ytUrl(v.id)}" target="_blank" rel="noopener">YouTubeで開く</a>
        <button class="btn" data-done="${slot}" data-id="${escapeHtml(v.id)}" data-part="${plan.part}" data-level="${v.level}">やった</button>
      </div>
      <p class="note">${plan.part === 'stretch'
        ? '<strong>痛いところまで伸ばさない。</strong>気持ちよく伸びる手前で止めて、呼吸を止めないでください。'
        : (v.sub === ROLLER_SUB
          ? '<strong>膝をついたまま（膝コロ）で。</strong>腰が反ると痛めます。できる回数で止めてください。'
          : '動画の回数で止めず、<strong>できなくなるところまで</strong>。筋肉を増やすにはここが効きます。')}</p>
      <div class="btn-row sub-row">
        <button class="btn small" data-swap="${slot}" data-id="${escapeHtml(v.id)}">別のにする</button>
        <button class="btn small" data-mute="${slot}" data-id="${escapeHtml(v.id)}">もう出さない</button>
        <button class="btn small" data-gearopen="${escapeHtml(v.id)}">道具</button>
      </div>
    </div>`;
}

function doneCardHtml(log) {
  const v = findVideo(log.id);
  const name = v ? v.name : log.id;
  const spare = log.spare === true ? 'まだできそう' : (log.spare === false ? 'ここまで' : '');
  return `
    <div class="done-card">
      <p class="done-head">${escapeHtml(String(log.slot || 1))}本目 — やりました</p>
      <div class="part-row">
        <span class="part-badge">${escapeHtml(PART_LABEL[log.part] || log.part)}</span>
        ${v && v.sub ? `<span class="sub-badge">${escapeHtml(v.sub)}</span>` : ''}
      </div>
      <p class="vtitle">${escapeHtml(name)}</p>
      ${spare ? `<p class="vmeta">${spare}</p>` : ''}
      ${v ? `
      <div class="done-foot">
        <button class="btn small" data-mute-done="${escapeHtml(v.id)}">もう出さない</button>
      </div>` : ''}
    </div>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function render() {
  const d = todayStr();
  const today = logsOf(d);

  renderNotices();

  // 状況
  $('#stat-streak').textContent = streak();
  $('#stat-week').textContent = thisWeekDays();
  $('#stat-total').textContent = state.logs.length;

  // 今日やること = 決められた本数(PLAN_SLOTS)。やった分は記録カードに変わる
  const cards = [];
  shownPlan = null;
  // 記録は slot で突き合わせる。並び順で見ると、先に2本目をやったときに
  // 1本目の枠が消えてしまう(意見 #11)。
  const maxSlot = today.reduce((m, l) => Math.max(m, l.slot || 1), PLAN_SLOTS);
  for (let slot = 1; slot <= maxSlot; slot++) {
    const log = today.find(l => l.slot === slot);
    if (log) { cards.push(doneCardHtml(log)); continue; }
    const plan = planFor(slot);
    // 一度出した分はその日のあいだ固定する。固定しないと、画面を描き直すたびに
    // 選び直されて「今日やること」が入れ替わってしまう。
    if (plan && plan.video && !pickedId(slot)) setPicked(slot, plan.video.id);
    if (!shownPlan) shownPlan = plan;            // 意見に添える情報は「次にやる分」を使う
    cards.push(plan
      ? cardHtml(plan, slot)
      : '<div class="card"><p class="note">出せる動画がありません。設定の「動画リスト」を確認してください。</p></div>');
  }
  $('#today-card').innerHTML = cards.join('');

  // 余力の質問 → 決められた分をやり終えて、まだ答えていないとき
  const last = today[today.length - 1];
  const planDone = today.length >= PLAN_SLOTS;
  $('#spare-area').hidden = !(last && last.spare === null && planDone);

  // 追加の1本 → 決められた分を終えたあと「できそう」と答えたとき
  if (last && last.spare === true && planDone) {
    const n = today.reduce((m, l) => Math.max(m, l.slot || 1), 0) + 1;
    const plan = nextPlan();
    $('#second-area').hidden = false;
    $('#second-title').textContent = `追加の1本（${n}本目）`;
    $('#second-card').innerHTML = plan
      ? cardHtml(plan, n)
      : '<div class="card"><p class="note">今日はもう出せる動画がありません。</p></div>';
    const note = $('#second-note');
    note.hidden = n < PLAN_SLOTS + 1;
    if (n >= PLAN_SLOTS + 1) {
      note.textContent = '無理はしないでください。慣れないうちは筋肉痛が数日残って、かえって続かなくなります。';
    }
  } else {
    $('#second-area').hidden = true;
  }

  renderBalance();
  renderHistory();
  renderBackupNote();
  if (!$('#tab-stretch').hidden) renderStretch();
}

/* ストレッチのタブ。記録はしない(連続日数やのべ本数には入れない)。
 * 日によってほぐしたいところが違うので、自動で1本出さずに一覧から選ぶ。
 * オン・オフでは絞らない。自分で選ぶものなので、いつでも全部出す。 */
/* いま選んでいるストレッチ。端末には保存しない(開き直せば一覧に戻る) */
let stretchPick = null;

function renderStretch() {
  const el = $('#stretch-list');
  if (!el) return;
  const list = videos()
    .filter(v => v.part === 'stretch')
    .sort((a, b) => String(a.sub).localeCompare(String(b.sub), 'ja'));

  if (!list.length) {
    el.innerHTML = '<div class="card"><p class="note">ストレッチの動画がありません。</p></div>';
    return;
  }
  if (stretchPick && !list.some(v => v.id === stretchPick)) stretchPick = null;

  // 選んだ1本だけをカードにして上に出す。全部を縦に並べると選びにくいため
  const v = stretchPick ? list.find(x => x.id === stretchPick) : null;
  const card = v ? `
    <div class="card stretch-card">
      <div class="part-row">
        ${v.sub ? `<span class="sub-badge">${escapeHtml(v.sub)}</span>` : ''}
        <span class="vmeta">${escapeHtml(v.len)}</span>
      </div>
      <p class="vtitle">${escapeHtml(v.name)}</p>
      ${gearOf(v.id).length
        ? `<p class="gear-line">要るもの：<strong>${escapeHtml(gearOf(v.id).join('・'))}</strong></p>`
        : ''}
      <div class="player" data-player="${escapeHtml(v.id)}">
        <button class="btn primary wide play" data-play="${escapeHtml(v.id)}">ここで再生</button>
      </div>
      <div class="btn-row sub-row">
        <a class="btn small" href="${ytUrl(v.id)}" target="_blank" rel="noopener">YouTubeで開く</a>
        <button class="btn small" data-stretch-close="1">閉じる</button>
      </div>
    </div>` : '';

  // 一覧は部位だけのタイルにして、横に並べる
  const tiles = list.map(x => `
    <button type="button" class="stretch-tile${x.id === stretchPick ? ' on' : ''}" data-stretch="${escapeHtml(x.id)}">
      <span class="tile-sub">${escapeHtml(x.sub || 'ストレッチ')}</span>
      <span class="tile-len">${escapeHtml(x.len)}</span>
    </button>`).join('');

  el.innerHTML = card + `<div class="stretch-grid">${tiles}</div>`;
}

function showTab(name) {
  $('#tab-today').hidden = name !== 'today';
  $('#tab-menu').hidden = name !== 'menu';
  $('#tab-stretch').hidden = name !== 'stretch';
  document.querySelectorAll('.tab').forEach(b => {
    b.classList.toggle('on', b.dataset.tab === name);
  });
  if (name === 'stretch') renderStretch();
  if (name === 'menu') renderMenu();
}

function renderNotices() {
  const el = $('#notices');
  if (!el) return;
  const items = [];

  const m = measureNotice();
  if (m) {
    items.push(`<div class="notice">
      <p class="notice-text">${escapeHtml(m.text)}</p>
      <p class="note">数値は Health Planet のアプリに入れてください。ここには日付だけ残ります。</p>
      <div class="btn-row"><button class="btn primary" data-act="measured">測った</button></div>
    </div>`);
  }

  const e = evalNotice();
  if (e) {
    items.push(`<div class="notice">
      <p class="notice-text">${escapeHtml(e.text)}</p>
      <p class="note">増えていなければ、トレーニング量を増やすか食べる量を見直すかを決めます。</p>
      <div class="btn-row"><button class="btn" data-act="eval-seen">確認した</button></div>
    </div>`);
  }

  el.innerHTML = items.join('');
  el.hidden = !items.length;
}

function renderBalance() {
  const c = balance30();
  const max = Math.max(1, ...Object.values(c));
  const rows = PARTS.map(p => {
    const n = c[p] || 0;
    const w = Math.round((n / max) * 100);
    return `<div class="bal-row">
      <span>${PART_LABEL[p]}</span>
      <span class="bal-bar"><span class="bal-fill" style="width:${w}%"></span></span>
      <span class="bal-num">${n}</span>
    </div>`;
  }).join('');
  $('#balance').innerHTML = rows;
}

function renderHistory() {
  const ul = $('#history');
  if (!state.logs.length) {
    ul.innerHTML = '<li class="empty">まだ記録がありません。今日の1本から始めましょう。</li>';
    return;
  }
  const items = state.logs.slice(-20).reverse().map(l => {
    const v = findVideo(l.id);
    const name = v ? v.name : l.id;
    const spare = l.spare === true ? '／まだできそう' : (l.spare === false ? '／ここまで' : '');
    const label = (PART_LABEL[l.part] || l.part) + (v && v.sub ? '・' + v.sub : '');
    return `<li>
      <span class="h-date">${fmtDate(l.d)}</span>
      <span>
        <span class="h-title">${escapeHtml(name)}</span><br>
        <span class="h-spare">${escapeHtml(label)}${spare}</span>
      </span>
    </li>`;
  }).join('');
  ul.innerHTML = items;
}

function renderBackupNote() {
  // 最初の画面の催促: 記録があって、一度も書き出していないか、前回から30日以上
  const banner = $('#backup-banner');
  if (banner) {
    let msg = '';
    if (state.logs.length) {
      if (!state.lastExport) msg = 'まだ一度も記録を書き出していません';
      else {
        const d = diffDays(todayStr(), state.lastExport);
        if (d >= BACKUP_REMIND_DAYS) msg = `記録の書き出しから${d}日たちました`;
      }
    }
    banner.hidden = !msg;
    $('#backup-banner-text').textContent = msg;
  }
  renderPersist();
  const el = $('#backup-note');
  if (!el) return;
  if (!state.logs.length) { el.textContent = ''; return; }
  if (!state.lastExport) {
    el.textContent = 'まだ一度も書き出していません。';
    return;
  }
  const n = diffDays(todayStr(), state.lastExport);
  el.textContent = n >= BACKUP_REMIND_DAYS
    ? `前回の書き出しから${n}日たっています。書き出しをおすすめします。`
    : `前回の書き出し: ${state.lastExport}`;
}

// 記録を端末の外へ出す。スマホは共有シート(Google ドライブなどを選ぶ)、PC と共有できない端末はダウンロード。
// 共有は .json を受け付けないので .txt にする(中身は JSON のまま。読み込みはどちらも可)。
// 戻り値: 'shared' | 'downloaded' | 'cancelled'
async function saveOutside(text, baseName) {
  const file = new File([text], `${baseName}.txt`, { type: 'text/plain' });
  const mobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
  if (mobile && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: baseName });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'cancelled';
      // それ以外の失敗はダウンロードに切り替える
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return 'downloaded';
}

// 空き容量が減ったときにブラウザが記録を自動で消さないよう頼む(消えにくくなるだけで、故障・紛失には効かない)
async function askPersist() {
  if (!navigator.storage || !navigator.storage.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
async function renderPersist() {
  const el = $('#set-persist');
  if (!el) return;
  const ok = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null;
  el.textContent = `消えにくい設定: ${ok === null ? 'この端末では使えません' : ok ? '有効' : '無効'}`;
}

/* ---------- 設定画面 ---------- */

function renderSettings() {
  const g = $('#goal-memo');
  if (g) g.value = state.goal || '';
  const w = $('#sel-measure-day');
  if (w) w.value = String(state.measure.weekday);
  const ml = $('#measure-last');
  if (ml) {
    ml.textContent = state.measure.last
      ? `前回の測定: ${state.measure.last}`
      : 'まだ測った記録がありません。';
  }
  const sv = $('#set-vol');
  if (sv) { sv.value = String(volOf()); $('#set-vol-num').textContent = volOf() + '%'; }
  const rs = $('#set-rest-set');
  if (rs) rs.value = String(restSec('set'));
  const re = $('#set-rest-ex');
  if (re) re.value = String(restSec('ex'));
  renderPartSelect();
  renderLevels();
  renderVideoList();
  renderBackupNote();
  renderSync();
}

function renderPartSelect() {
  const part = $('#sel-part').value;
  const list = videos().filter(v => v.part === part);
  $('#sel-video').innerHTML = list.length
    ? list.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.name)}（${LEVEL_LABEL[v.level]}）</option>`).join('')
    : '<option value="">この部位の動画がありません</option>';
}

function renderLevels() {
  $('#levels').innerHTML = PARTS.map(p => `
    <div class="lv-row">
      <span>${PART_LABEL[p]}</span>
      <span class="lv-btns">
        ${LEVELS.map(lv => `<button data-lv-part="${p}" data-lv="${lv}"
          aria-pressed="${state.levels[p] === lv}">${LEVEL_LABEL[lv]}</button>`).join('')}
      </span>
    </div>`).join('');
}

function renderVideoList() {
  const list = videos();
  $('#vlist').innerHTML = list.map(v => `
    <li>
      <div class="v-head">
        <input type="checkbox" data-von="${escapeHtml(v.id)}" ${v.on === false ? '' : 'checked'} aria-label="使う">
        <span class="v-name">${escapeHtml(v.name)}<br><span class="h-spare">${escapeHtml(v.len)}</span></span>
      </div>
      <select data-vpart="${escapeHtml(v.id)}">
        ${Object.keys(PART_LABEL).map(p => `<option value="${p}" ${v.part === p ? 'selected' : ''}>${PART_LABEL[p]}</option>`).join('')}
      </select>
      <select data-vlevel="${escapeHtml(v.id)}">
        ${LEVELS.map(lv => `<option value="${lv}" ${v.level === lv ? 'selected' : ''}>${LEVEL_LABEL[lv]}</option>`).join('')}
      </select>
    </li>`).join('');
}

function ensureVideosCopy() {
  if (!state.videos || !state.videos.length) {
    state.videos = DEFAULT_VIDEOS.map(v => ({ ...v, on: v.on !== false }));
  }
  return state.videos;
}

/* ---------- 書き出し・読み込み ---------- */

async function exportJson() {
  const data = JSON.stringify(state, null, 2);
  const how = await saveOutside(data, `karadalog-${todayStr()}`);
  if (how === 'cancelled') return;
  state.lastExport = todayStr();
  save();
  renderBackupNote();
  toast(how === 'shared' ? '送りました。保存先で届いたか確かめてください' : 'ダウンロードに保存しました');
}

function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed || !Array.isArray(parsed.logs)) throw new Error('形式が違います');
      const n = parsed.logs.length;
      if (!confirm(`今のデータを、読み込んだデータ（記録${n}件）で置き換えます。よろしいですか。`)) return;
      state = Object.assign(defaultState(), parsed);
      save();
      render();
      renderSettings();
      toast('読み込みました');
    } catch (e) {
      toast('読み込めませんでした（ファイルの形式を確認してください）');
      console.error(e);
    }
  };
  reader.readAsText(file);
}

/* ---------- 別の端末と同期 ---------- */
/* 送り先は Cloudflare Pages Functions(/api/sync) 経由の D1。
 * 記録はこの端末の中で暗号化してから送る。鍵は同期コードから作り、サーバーには送らない。
 * サーバーが受け取るのは「同期コードのハッシュ(置き場所の名前)」と暗号文だけ。
 *
 * 取り合いの決まり:
 *  - サーバーの版がこちらより進んでいて、こちらに送っていない変更が無い → サーバーの中身に置き換える
 *  - 両方に変更がある → 記録(logs)は両方を残してまとめ、それ以外の設定は後から変えた側を使う
 *  - まとめた結果をもう一度送る */

const SYNC_API = '/api/sync';
const SYNC_KEY = 'karadalog.sync';   // 同期コードと、最後に合わせた版。これ自体は同期しない
// 端末ごとに持つ項目(送らない・上書きしない)。savedAt は送るが、中身の比べ合いからは外す
const SYNC_LOCAL = ['lastExport', 'vol', 'draft', 'savedAt'];
const SYNC_ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // I と O を外した32文字
const SYNC_CODE_LEN = 16;

let sync = { code: '', rev: 0, hash: '', last: null };
let syncBusy = false, syncAgain = false, syncTimer = null, syncApplying = false;
let savedHash = '';      // 今の中身のハッシュ。sync.hash(サーバーにある中身)と違えば未送信の変更あり
let syncShow = false;

function syncLoad() {
  try {
    const p = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
    if (p && typeof p.code === 'string' && p.code.length === SYNC_CODE_LEN) {
      sync = { code: p.code, rev: Number(p.rev) || 0, hash: String(p.hash || ''), last: p.last || null };
    }
  } catch (e) { /* 読めなければ同期していない扱い */ }
  savedHash = contentHash(state);
}

function syncSave() {
  try { localStorage.setItem(SYNC_KEY, JSON.stringify(sync)); } catch (e) { /* 次の同期で取り戻せる */ }
}

// キーの並びに左右されないように、キーを並べ替えてから文字列にする
function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined)
      .map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }
  return JSON.stringify(v === undefined ? null : v);
}

// 中身が変わったかを見るだけのハッシュ(FNV-1a を2通り)。暗号の役目は持たせない
function hashStr(str) {
  let a = 0x811c9dc5, b = 0x01000193 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b ^ c, 2246822519);
  }
  return (a >>> 0).toString(16) + (b >>> 0).toString(16);
}

function syncPayload(s) {
  const o = {};
  Object.keys(s).forEach(k => { if (!SYNC_LOCAL.includes(k)) o[k] = s[k]; });
  return o;
}

function contentHash(s) { return hashStr(stableStringify(syncPayload(s))); }

/* 両方に変更があったときのまとめ方。記録は両方残し、設定は後から変えた側を使う */
function mergeStates(local, remote) {
  // 同じ時刻なら同期先(サーバー)を使う
  const newer = (Number(remote.savedAt) || 0) >= (Number(local.savedAt) || 0) ? remote : local;
  const older = newer === local ? remote : local;
  const out = JSON.parse(JSON.stringify(newer));
  // 同じ記録かどうかは、あとから書き換わる項目(余力の答え spare など)を除いて比べる
  const keyOf = l => stableStringify([l.d, l.id, l.slot, l.ex || null, l.level, l.done ?? null, l.sets || null]);
  const seen = new Set();
  const logs = [];
  [newer, older].forEach(s => (Array.isArray(s.logs) ? s.logs : []).forEach(l => {
    const k = keyOf(l);
    if (seen.has(k)) return;
    seen.add(k);
    logs.push(JSON.parse(JSON.stringify(l)));
  }));
  // 日付順に並べ直す。同じ日の中は元の順のまま(sort は順番を崩さない)
  logs.sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
  out.logs = logs;
  SYNC_LOCAL.forEach(k => { if (k in local) out[k] = local[k]; else delete out[k]; });
  out.savedAt = Math.max(Number(local.savedAt) || 0, Number(remote.savedAt) || 0);
  return out;
}

function syncReady() {
  return Boolean(window.crypto && crypto.subtle && typeof CompressionStream === 'function'
    && typeof DecompressionStream === 'function');
}

function newSyncCode() {
  const r = crypto.getRandomValues(new Uint8Array(SYNC_CODE_LEN));
  return Array.from(r, n => SYNC_ALPHA[n & 31]).join('');
}

// 打ち込まれたコードをならす(小文字・区切り・空白を許す)。形が違えば空文字
function normSyncCode(s) {
  const c = String(s || '').toUpperCase().split('').filter(ch => SYNC_ALPHA.includes(ch)).join('');
  return c.length === SYNC_CODE_LEN ? c : '';
}

function fmtSyncCode(c) { return c.match(/.{1,4}/g).join('-'); }

function bytesToHex(buf) { return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join(''); }

function bytesToB64(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToBytes(str) {
  const s = atob(str);
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

async function syncKeys(code) {
  const enc = new TextEncoder();
  const idBuf = await crypto.subtle.digest('SHA-256', enc.encode('karadalog-id:' + code));
  const keyBuf = await crypto.subtle.digest('SHA-256', enc.encode('karadalog-key:' + code));
  const key = await crypto.subtle.importKey('raw', keyBuf, 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { id: bytesToHex(idBuf), key };
}

async function gzipBytes(u8, unzip) {
  const stream = new Blob([u8]).stream()
    .pipeThrough(unzip ? new DecompressionStream('gzip') : new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 暗号文の形: "v1." + base64(iv 12バイト + AES-GCM の暗号文)。中身は gzip した JSON
async function sealData(obj, key) {
  const plain = await gzipBytes(new TextEncoder().encode(JSON.stringify(obj)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const all = new Uint8Array(iv.length + ct.length);
  all.set(iv); all.set(ct, iv.length);
  return 'v1.' + bytesToB64(all);
}

async function openData(str, key) {
  if (typeof str !== 'string' || !str.startsWith('v1.')) throw new Error('形式が違います');
  const all = b64ToBytes(str.slice(3));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12) }, key, all.subarray(12));
  const obj = JSON.parse(new TextDecoder().decode(await gzipBytes(new Uint8Array(plain), true)));
  if (!obj || !Array.isArray(obj.logs)) throw new Error('形式が違います');
  return obj;
}

/* 受け取った中身を、この端末の項目(音量など)は残したまま入れる */
function applyState(obj) {
  const next = Object.assign({}, obj);
  SYNC_LOCAL.forEach(k => { if (k !== 'savedAt') { if (k in state) next[k] = state[k]; else delete next[k]; } });
  syncApplying = true;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next));
    load();
    save();
  } finally { syncApplying = false; }
  savedHash = contentHash(state);
  render();
  if (!$('#tab-menu').hidden) renderMenu();
  if (!$('#tab-stretch').hidden) renderStretch();
  if (!$('#settings').hidden) renderSettings();
}

/* 中身が変わったら、少し待ってから送る(続けて押したときに何度も送らないため) */
function syncSchedule(ms) {
  if (!sync.code || savedHash === sync.hash) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, ms || 2000);
}

class SyncError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

async function syncFetch(opts) {
  let r;
  try { r = await fetch(SYNC_API, Object.assign({ cache: 'no-store' }, opts)); } catch (e) {
    throw new SyncError(0, '通信できませんでした。次に開いたときにもう一度試します');
  }
  const res = await r.json().catch(() => ({}));
  if (r.ok || r.status === 409) return Object.assign({ status: r.status }, res);
  if (r.status === 401) {
    fbState.aikotoba = '';      // 合言葉が違えば入れ直してもらう
    fbSave();
  }
  throw new SyncError(r.status, res.error || `同期できませんでした(${r.status})`);
}

async function syncGet(id) {
  // 合言葉と ID は URL に載せない(通信記録やブラウザの履歴に残るため)。ヘッダーで送る
  return syncFetch({ headers: { 'X-Aikotoba': fbState.aikotoba, 'X-Sync-Id': id } });
}

/* サーバーの中身を取り込む。こちらに未送信の変更があればまとめる */
async function syncTakeIn(res, key) {
  if (!res.data) { sync.rev = Number(res.rev) || 0; sync.hash = ''; return; }   // サーバーに無い → こちらを送る
  const remote = await openData(res.data, key);
  const remoteHash = contentHash(remote);
  const dirty = savedHash !== sync.hash;
  sync.rev = Number(res.rev) || 0;
  sync.hash = remoteHash;
  if (remoteHash === savedHash) return;            // 中身は同じ。版番号だけ合わせる
  const mixed = dirty && state.logs.length > 0;   // この端末に記録があって両方を残した
  applyState(dirty ? mergeStates(state, remote) : remote);
  toast(mixed ? '別の端末の記録とまとめました' : '別の端末の記録を取り込みました');
}

async function syncNow() {
  if (!sync.code || !syncReady() || !fbState.aikotoba) return;
  if (syncBusy) { syncAgain = true; return; }
  clearTimeout(syncTimer);
  // 運動の途中で画面が入れ替わらないよう、終わるまで待つ
  if (!$('#run').hidden) { syncTimer = setTimeout(syncNow, 30000); return; }
  syncBusy = true;
  renderSync('同期しています…');
  let msg;          // 失敗したときだけ入れる。空なら「最後に同期」を出す
  try {
    const { id, key } = await syncKeys(sync.code);
    const res = await syncGet(id);
    if (Number(res.rev) !== sync.rev) await syncTakeIn(res, key);
    // こちらに送っていない変更があれば送る。途中で別の端末に先を越されたら、まとめ直してもう一度
    for (let i = 0; i < 3 && savedHash !== sync.hash; i++) {
      const sent = savedHash;
      const data = await sealData(Object.assign(syncPayload(state), { savedAt: state.savedAt || 0 }), key);
      const w = await syncFetch({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aikotoba: fbState.aikotoba, id, base: sync.rev, data }),
      });
      if (w.status === 409) { await syncTakeIn(w, key); continue; }
      sync.rev = Number(w.rev) || 0;
      sync.hash = sent;
    }
    sync.last = Date.now();
  } catch (e) {
    console.warn('同期できませんでした', e);
    msg = e instanceof SyncError ? e.message
      : 'この同期コードの記録を開けませんでした。コードが合っているか確かめてください';
  } finally {
    syncSave();
    syncBusy = false;
    renderSync(msg);
    if (syncAgain) { syncAgain = false; syncSchedule(500); }
  }
}

/* 合言葉の欄が出ていれば、そこから受け取る。無ければ false */
function syncTakeAikotoba() {
  if (fbState.aikotoba) return true;
  const word = $('#sync-aikotoba').value.trim();
  if (!word) {
    renderSync('合言葉を入れてください');
    $('#sync-aikotoba').focus();
    return false;
  }
  fbState.aikotoba = word;
  fbSave();
  return true;
}

/* 1台目: コードを作って、今の記録を送る */
async function syncStart() {
  if (!syncReady()) { renderSync('この端末のブラウザでは同期を使えません'); return; }
  if (!syncTakeAikotoba()) return;
  sync = { code: newSyncCode(), rev: 0, hash: '', last: null };
  state.savedAt = Date.now();          // 1台目の設定を、これから同期する設定の元にする
  save();
  savedHash = contentHash(state);
  syncShow = true;
  syncSave();
  await syncNow();
  if (!sync.last) syncStopQuiet();      // 1回目が通らなければ、始めなかったことにする
  renderSync($('#sync-msg').textContent);
}

/* 2台目以降: 1台目で出したコードでつなぐ。サーバーに記録が無いコードは受け付けない */
async function syncJoin() {
  if (!syncReady()) { renderSync('この端末のブラウザでは同期を使えません'); return; }
  const code = normSyncCode($('#sync-code-in').value);
  if (!code) { renderSync(`同期コードは英数字${SYNC_CODE_LEN}文字です。打ち間違いがないか確かめてください`); return; }
  if (!syncTakeAikotoba()) return;
  renderSync('つないでいます…');
  try {
    const { id } = await syncKeys(code);
    const res = await syncGet(id);
    if (!res.data) { renderSync('このコードの記録が見つかりません。打ち間違いがないか確かめてください'); return; }
  } catch (e) {
    renderSync(e.message);
    return;
  }
  const n = state.logs.length;
  if (n && !confirm(`この端末の記録(${n}件)は、同期先の記録とまとめます。設定(レベル・処方など)は同期先のものになります。よろしいですか。`)) {
    renderSync('');
    return;
  }
  // 設定は同期先を使うので、この端末の「最後に変えた時刻」を最も古くしておく
  state.savedAt = 0;
  save();
  sync = { code, rev: 0, hash: '', last: null };
  savedHash = contentHash(state);
  syncSave();
  $('#sync-code-in').value = '';
  await syncNow();
}

function syncStopQuiet() {
  clearTimeout(syncTimer);
  sync = { code: '', rev: 0, hash: '', last: null };
  syncShow = false;
  try { localStorage.removeItem(SYNC_KEY); } catch (e) { /* 消せなくても code が空なら同期しない */ }
}

function syncStop() {
  if (!confirm('この端末の同期をやめます。この端末の記録はそのまま残ります。ほかの端末の同期は続きます。よろしいですか。')) return;
  syncStopQuiet();
  renderSync('この端末の同期をやめました');
}

function renderSync(msg) {
  const area = $('#sync-area');
  if (!area) return;
  const on = Boolean(sync.code);
  $('#sync-off').hidden = on;
  $('#sync-on').hidden = !on;
  $('#sync-aikotoba-field').hidden = Boolean(fbState.aikotoba) || on;
  if (on) {
    $('#sync-code').textContent = syncShow ? fmtSyncCode(sync.code) : '••••-••••-••••-••••';
    $('#btn-sync-show').textContent = syncShow ? '隠す' : '表示';
  }
  const el = $('#sync-msg');
  if (msg !== undefined) el.textContent = msg;
  else if (!syncReady()) el.textContent = 'この端末のブラウザでは同期を使えません';
  else if (on && !fbState.aikotoba) el.textContent = '合言葉が消えています。いったん同期をやめて、つなぎ直してください';
  else if (on) el.textContent = sync.last ? `最後に同期: ${new Date(sync.last).toLocaleString('ja-JP')}` : 'まだ同期できていません';
  else el.textContent = '';
}

function bindSync() {
  $('#btn-sync-start').addEventListener('click', syncStart);
  $('#btn-sync-join').addEventListener('click', syncJoin);
  $('#btn-sync-now').addEventListener('click', syncNow);
  $('#btn-sync-stop').addEventListener('click', syncStop);
  $('#btn-sync-show').addEventListener('click', () => { syncShow = !syncShow; renderSync(); });
  $('#btn-sync-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(fmtSyncCode(sync.code)); toast('同期コードをコピーしました'); } catch (e) { toast('コピーできませんでした'); }
  });
  // 開き直したとき・電波が戻ったときに合わせる。閉じるときは送り残しを送る
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' || savedHash !== sync.hash) syncNow();
  });
  window.addEventListener('online', syncNow);
}

/* ---------- 意見(フィードバック) ---------- */
/* 送り先は Cloudflare Pages Functions(/api/feedback) 経由で GitHub の非公開リポジトリ。
 * 鍵はページに置かない。ここが持つのは利用者が打ち込む合言葉だけ。
 * 「どの画面の、どの状態から送ったか」を自動で添えるので、本文に書かなくても伝わる。 */

const FB_API = '/api/feedback';
const FB_KEY = 'karadalog.fb';     // 合言葉と、送った直後の控え
const FB_KINDS = ['不具合', '要望', 'その他'];

let fbState = { aikotoba: '', sent: [] };
let fbKind = '要望';
let fbScroll = 0;

function fbLoad() {
  try {
    const raw = localStorage.getItem(FB_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    fbState.aikotoba = typeof p.aikotoba === 'string' ? p.aikotoba : '';
    fbState.sent = Array.isArray(p.sent) ? p.sent : [];
  } catch (e) { fbState = { aikotoba: '', sent: [] }; }
}

function fbSave() {
  try { localStorage.setItem(FB_KEY, JSON.stringify(fbState)); } catch (e) { /* 入らなくても送信はできる */ }
}

/* 送信時に自動で添える情報。体重・体脂肪・目標メモは入れない(端末内に留める約束) */
function screenInfo() {
  const d = todayStr();
  const today = logsOf(d);
  const last = today[today.length - 1];
  const settingsOpen = !$('#settings').hidden;
  const v = today.length ? findVideo(last.id) : (shownPlan && shownPlan.video);
  const part = today.length ? last.part : (shownPlan && shownPlan.part);
  const notice = measureNotice() ? '測る日' : (evalNotice() ? '見直しの日' : '');
  return {
    tab: settingsOpen ? '設定' : '今日やること',
    path: location.pathname,
    video: v ? v.name : '',
    part: PART_LABEL[part] || part || '',
    level: v ? (LEVEL_LABEL[v.level] || v.level) : '',
    slot: today.length ? `${today.length}本目まで記録` : '記録前',
    doneToday: today.length > 0,
    noticeShown: notice,
    appVersion: APP_VERSION,
    width: window.innerWidth,
  };
}

function fbContextText(info) {
  const bits = [info.video, info.part].filter(Boolean).join('・');
  return `送り先の情報として「${info.tab}${bits ? '（' + bits + '）' : ''}」も一緒に保存します。`;
}

function fbOpen() {
  const info = screenInfo();
  $('#fb-context').textContent = fbContextText(info);
  $('#fb-aikotoba-field').hidden = Boolean(fbState.aikotoba);
  $('#fb-msg').hidden = true;
  fbRenderKinds();
  fbRenderList(fbState.sent);
  fbScroll = window.scrollY;
  document.body.classList.add('no-scroll');   // 背景をスクロールさせない
  $('#fb').hidden = false;
  $('.fb-sheet').scrollTop = 0;   // 必ず上から見せる
  // ここで内容欄にフォーカスしない。スマホはフォーカスした欄を見える位置まで
  // 中身をスクロールするので、上にある説明と合言葉欄が隠れてしまう
  fbFetchList();
}

function fbClose() {
  $('#fb').hidden = true;
  document.body.classList.remove('no-scroll');
  window.scrollTo(0, fbScroll);
}

function fbRenderKinds() {
  $('#fb-kinds').querySelectorAll('.chip').forEach(b => {
    b.classList.toggle('on', b.dataset.kind === fbKind);
    b.setAttribute('aria-pressed', String(b.dataset.kind === fbKind));
  });
}

function fbMsg(text) {
  const el = $('#fb-msg');
  el.textContent = text;
  el.hidden = false;
}

function fbItemHtml(it) {
  const when = String(it.createdAt || '').slice(0, 10);
  const scr = it.screen || {};
  const where = [scr.tab, scr.video].filter(Boolean).join('・');
  const reply = it.reply
    ? `<p class="fb-reply">${escapeHtml(it.reply)}</p>`
    : '';
  return `<li class="fb-item">
    <p class="fb-text">${escapeHtml(it.text || '')}</p>
    <p class="fb-meta">
      <span class="fb-kind">${escapeHtml(it.kind || '')}</span>
      ${where ? `<span>${escapeHtml(where)}</span>` : ''}
      <span>${escapeHtml(when)}</span>
      <span class="fb-status ${it.status === '対応済み' ? 'done' : ''}">${escapeHtml(it.status || '未対応')}</span>
    </p>
    ${reply}
  </li>`;
}

function fbRenderList(items) {
  const ul = $('#fb-list');
  if (!items || !items.length) {
    ul.innerHTML = '<li class="empty">まだ意見はありません。</li>';
    return;
  }
  ul.innerHTML = items.map(fbItemHtml).join('');
}

// 送った直後の1件は GitHub の一覧にすぐ出ない(数秒遅れる)。
// 控えを先頭に足して見せ、番号が一致したら取り直した側を優先する。
function fbMerge(server) {
  const nums = new Set(server.map(i => i.number));
  const pending = fbState.sent.filter(i => !nums.has(i.number));
  return pending.concat(server);
}

async function fbFetchList() {
  if (!fbState.aikotoba) return;
  try {
    // 合言葉は URL に載せない(通信記録やブラウザの履歴に残るため)。ヘッダーで送る
    const r = await fetch(FB_API, { cache: 'no-store', headers: { 'X-Aikotoba': fbState.aikotoba } });
    const data = await r.json();
    if (!data.ok) { fbMsg(data.error || '一覧を取れませんでした'); return; }
    fbState.sent = fbMerge(data.items).slice(0, 50);
    fbSave();
    fbRenderList(fbState.sent);
  } catch (e) {
    // 通信できないときは控えだけ見せる(送信前なので何も壊れない)
    fbRenderList(fbState.sent);
  }
}

async function fbSend() {
  const text = $('#fb-text').value.trim();
  if (!text) { fbMsg('内容を書いてください'); return; }

  if (!fbState.aikotoba) {
    const word = $('#fb-aikotoba').value.trim();
    if (!word) {
      fbMsg('合言葉を入れてください');
      $('#fb-aikotoba').scrollIntoView({ block: 'center' });
      $('#fb-aikotoba').focus();
      return;
    }
    fbState.aikotoba = word;
  }

  const btn = $('#fb-send');
  btn.disabled = true;
  try {
    const r = await fetch(FB_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ aikotoba: fbState.aikotoba, kind: fbKind, text, screen: screenInfo() }),
    });
    const data = await r.json();
    if (!data.ok) {
      if (r.status === 401) fbState.aikotoba = '';          // 合言葉が違えば入れ直してもらう
      $('#fb-aikotoba-field').hidden = Boolean(fbState.aikotoba);
      fbMsg(data.error || '送れませんでした。通信を確かめてもう一度押してください');
      return;
    }
    fbState.sent = [data.item].concat(fbState.sent).slice(0, 50);
    fbSave();
    $('#fb-text').value = '';
    $('#fb-aikotoba-field').hidden = true;
    fbRenderList(fbState.sent);
    fbMsg('送りました。チャットで「フィードバック見て」と送ると対応します');
  } catch (e) {
    fbMsg('送れませんでした。通信を確かめてもう一度押してください');
  } finally {
    btn.disabled = false;
  }
}

/* 今出ている動画を別のものに替える。mute なら、その動画を以後出さない(設定で戻せる)。 */
function swapVideo(slot, id, mute) {
  const cur = findVideo(id);
  if (!cur) return;

  if (mute) {
    const list = ensureVideosCopy();
    const target = list.find(v => v.id === id);
    if (target) target.on = false;
  }

  const used = logsOf(todayStr()).map(l => l.id).concat([id]);
  const level = state.levels[cur.part] || 'easy';
  const next = pickVideo(cur.part, level, used);

  if (!next || next.id === id) {
    if (mute) { save(); render(); toast('もう出しません。設定の「動画リスト」で戻せます'); }
    else toast('ほかに出せる動画がありません');
    return;
  }

  setPicked(slot, next.id);   // setPicked の中で保存する
  render();

  if (mute) {
    const left = videos().filter(v => v.on !== false && v.part === cur.part).length;
    toast(left <= 2
      ? `もう出しません。${PART_LABEL[cur.part]}の残りは${left}本です`
      : 'もう出しません。設定の「動画リスト」で戻せます');
  } else {
    toast('別の動画にしました');
  }
}

/* やり終えたあとに外す(意見 #13 の続き)。
 * 記録(logs)は動画の ID だけを持っているので、オフにしても記録は消えない。
 * すでにやり終えているので、別の動画への差し替えはしない。 */
function muteVideo(id) {
  const cur = findVideo(id);
  if (!cur) { toast('動画が見つかりません'); return; }

  const list = ensureVideosCopy();
  const target = list.find(v => v.id === id);
  if (target) target.on = false;
  save();
  render();

  const left = videos().filter(v => v.on !== false && v.part === cur.part).length;
  toast(left <= 2
    ? `もう出しません。${PART_LABEL[cur.part]}の残りは${left}本です`
    : 'もう出しません。記録は残ります(設定の「動画リスト」で戻せます)');
}

/* 再生位置の受け取り。
 * 埋め込みプレーヤーは enablejsapi=1 のとき、現在位置を postMessage で知らせてくる。
 * YouTube の API スクリプトは読み込まない(外部依存を増やさないため)。 */
const playerTime = {};
let playingId = null;

function watchPlayer(iframe, id) {
  playingId = id;
  const tell = () => {
    try {
      iframe.contentWindow.postMessage(JSON.stringify({ event: 'listening', id }), '*');
    } catch (e) { /* 準備前は届かない。次の呼び出しで届く */ }
  };
  iframe.addEventListener('load', tell);
  const timer = setInterval(tell, 1000);
  setTimeout(() => clearInterval(timer), 20000);
}

window.addEventListener('message', ev => {
  let host = '';
  try { host = new URL(ev.origin).hostname; } catch (e) { return; }
  if (!/(^|\.)youtube(-nocookie)?\.com$/.test(host)) return;   // YouTube 以外は無視
  let d;
  try { d = JSON.parse(ev.data); } catch (e) { return; }
  const t = d && d.info && d.info.currentTime;
  if (typeof t === 'number' && playingId) playerTime[playingId] = t;
});

/* 全画面になったら横向きに固定する(意見 #12)。
 * 向きの固定は「モバイル端末で全画面のときのみ有効」(MDN)。
 * 対応していない端末では何も起きないようにして、再生は続ける。 */
function watchFullscreen() {
  document.addEventListener('fullscreenchange', () => {
    const o = screen.orientation;
    if (!o) return;
    if (document.fullscreenElement) {
      if (o.lock) o.lock('landscape').catch(() => { /* 対応していなければそのまま */ });
    } else {
      if (o.unlock) { try { o.unlock(); } catch (e) { /* 失敗しても困らない */ } }
    }
  });
}

/* ---------- 画面の操作 ---------- */

function bind() {
  // 「やった」
  document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-done]');
    if (!btn) return;
    const slot = Number(btn.dataset.done);
    const v = findVideo(btn.dataset.id);
    if (!v) { toast('動画が見つかりません'); return; }
    recordDone(v, btn.dataset.part, btn.dataset.level, slot);
    render();
    toast('記録しました');
  });

  // 測る日の知らせ
  document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'measured') {
      markMeasured();
      render();
      toast('測定日を記録しました');
    } else if (btn.dataset.act === 'eval-seen') {
      state.evalSeen = true;
      save();
      render();
    }
  });

  // アプリの中で再生する。YouTube に飛ばずに済ませるため。
  document.addEventListener('click', ev => {
    const play = ev.target.closest('[data-play]');
    if (!play) return;
    const id = play.dataset.play;
    const box = play.closest('[data-player]');
    if (!box) return;
    box.innerHTML = `
      <div class="frame">
        <iframe src="${ytEmbed(id)}" title="動画" allow="autoplay; fullscreen; picture-in-picture"
          allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
      </div>
      <button class="btn small wide" data-mark="${escapeHtml(id)}">いまのところを開始位置にする</button>
      <p class="note">解説を飛ばして運動が始まったところで押すと、次から そこで始まります。</p>`;
    const frame = box.querySelector('iframe');
    if (frame) watchPlayer(frame, id);
  });

  // 「いまのところを開始位置にする」。再生位置はプレーヤーから受け取る
  document.addEventListener('click', ev => {
    const mark = ev.target.closest('[data-mark]');
    if (!mark) return;
    const id = mark.dataset.mark;
    const sec = Math.floor(playerTime[id] || 0);
    if (!sec) { toast('まだ再生位置を受け取れていません。少し再生してから押してください'); return; }
    state.starts[id] = sec;
    save();
    render();
    toast(`次から ${fmtSec(sec)} から始まります`);
  });

  // 種目の時間を押したら、再生中の動画をその位置へ飛ばす
  document.addEventListener('click', ev => {
    const s = ev.target.closest('[data-seek]');
    if (!s) return;
    const id = s.dataset.seekId;
    const t = Number(s.dataset.seek);
    const frame = document.querySelector(`[data-player="${id}"] iframe`);
    if (!frame) { toast('先に「再生」を押してください'); return; }
    try {
      frame.contentWindow.postMessage(
        JSON.stringify({ event: 'command', func: 'seekTo', args: [t, true] }), '*');
      toast(`${fmtSec(t)} へ飛びました`);
    } catch (e) {
      toast('いまは飛べません。少し再生してから押してください');
    }
  });

  // 必要な道具を覚えさせる(意見 #13)
  document.addEventListener('click', ev => {
    const open = ev.target.closest('[data-gearopen]');
    if (open) {
      const box = document.querySelector(`[data-gearbox="${open.dataset.gearopen}"]`);
      if (box) box.hidden = !box.hidden;
      return;
    }
    const chip = ev.target.closest('[data-gear]');
    if (!chip) return;
    setGear(chip.dataset.gear, chip.dataset.gearName);
    render();
    const g = gearOf(chip.dataset.gear);
    toast(g.length ? `要るもの：${g.join('・')}` : '道具なしにしました');
  });

  // タブの切り替え
  document.addEventListener('click', ev => {
    const t = ev.target.closest('.tab');
    if (t) showTab(t.dataset.tab);
  });

  // ストレッチは部位のタイルから選ぶ。選んだ1本だけが上にカードで出る
  document.addEventListener('click', ev => {
    const tile = ev.target.closest('[data-stretch]');
    if (tile) {
      stretchPick = tile.dataset.stretch === stretchPick ? null : tile.dataset.stretch;
      renderStretch();
      if (stretchPick) $('#stretch-list').scrollIntoView({ block: 'start' });
      return;
    }
    if (ev.target.closest('[data-stretch-close]')) {
      stretchPick = null;
      renderStretch();
    }
  });

  // 合わない動画をその場で外す(意見 #7)
  document.addEventListener('click', ev => {
    const swap = ev.target.closest('[data-swap]');
    if (swap) { swapVideo(Number(swap.dataset.swap), swap.dataset.id, false); return; }
    const mute = ev.target.closest('[data-mute]');
    if (mute) { swapVideo(Number(mute.dataset.mute), mute.dataset.id, true); return; }
    // やり終えたあとに外す。記録は残したまま、次回から出さないだけ
    const muteDone = ev.target.closest('[data-mute-done]');
    if (muteDone) { muteVideo(muteDone.dataset.muteDone); }
  });

  $('#btn-spare-yes').addEventListener('click', () => { setSpare(true); render(); });
  $('#btn-spare-no').addEventListener('click', () => { setSpare(false); render(); toast('おつかれさまでした'); });

  // 目標メモ(端末内にだけ残す)
  $('#goal-memo').addEventListener('input', ev => {
    state.goal = ev.target.value;
    save();
  });

  // 測る曜日
  $('#sel-measure-day').addEventListener('change', ev => {
    state.measure.weekday = Number(ev.target.value);
    save();
    renderSettings();
  });

  // 意見シート
  $('#btn-feedback').addEventListener('click', fbOpen);
  $('#fb-close').addEventListener('click', fbClose);
  $('#fb').addEventListener('click', ev => {           // 外側をタップ
    if (ev.target === $('#fb')) fbClose();
  });
  document.addEventListener('keydown', ev => {         // Esc
    if (ev.key === 'Escape' && !$('#fb').hidden) fbClose();
  });
  $('#fb-kinds').addEventListener('click', ev => {
    const b = ev.target.closest('.chip');
    if (!b) return;
    fbKind = FB_KINDS.includes(b.dataset.kind) ? b.dataset.kind : 'その他';
    fbRenderKinds();
  });
  $('#fb-send').addEventListener('click', fbSend);

  // 設定の開閉
  $('#btn-settings').addEventListener('click', () => {
    renderSettings();
    $('#settings').hidden = false;
  });
  $('#btn-close-settings').addEventListener('click', () => {
    $('#settings').hidden = true;
    render();
  });

  // 今日の動画を変える
  $('#sel-part').addEventListener('change', renderPartSelect);
  $('#btn-apply-video').addEventListener('click', () => {
    const id = $('#sel-video').value;
    if (!id) { toast('動画を選んでください'); return; }
    if (logsOf(todayStr()).some(l => l.slot === 1)) {
      toast('今日はもう記録済みです。消してから変えてください');
      return;
    }
    setPicked(1, id);
    save();
    toast('今日の動画を変えました');
    $('#settings').hidden = true;
    render();
  });

  // 音の大きさ。動かすたびに覚えて、その場で鳴らして確かめられる
  $('#set-vol').addEventListener('input', ev => {
    state.vol = Math.max(0, Math.min(100, Math.round(Number(ev.target.value) || 0)));
    $('#set-vol-num').textContent = state.vol + '%';
    save();
    if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) {} }
    beep(880, 90);
  });

  // 休みの長さ
  $('#btn-rest-save').addEventListener('click', () => {
    const a = Number($('#set-rest-set').value);
    const b = Number($('#set-rest-ex').value);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0) {
      toast('秒数を入れてください');
      return;
    }
    if (a > REST_MAX || b > REST_MAX) { toast('休みは' + REST_MAX + '秒まで'); return; }
    state.restSet = Math.min(REST_MAX, Math.round(a));
    state.restEx = Math.min(REST_MAX, Math.round(b));
    save();
    toast('休みの長さを変えました');
  });

  // 今日の記録を消す
  $('#btn-undo-today').addEventListener('click', () => {
    const n = logsOf(todayStr()).length;
    if (!n) { toast('今日の記録はありません'); return; }
    if (!confirm(`今日の記録（${n}件）を消します。よろしいですか。`)) return;
    undoToday();
    render();
    toast('今日の記録を消しました');
  });

  // 書き出し・読み込み
  $('#btn-export').addEventListener('click', exportJson);
  $('#backup-banner-go').addEventListener('click', exportJson);
  $('#file-import').addEventListener('change', ev => {
    const f = ev.target.files && ev.target.files[0];
    if (f) importJson(f);
    ev.target.value = '';
  });

  // レベルの手動変更
  $('#levels').addEventListener('click', ev => {
    const b = ev.target.closest('[data-lv]');
    if (!b) return;
    state.levels[b.dataset.lvPart] = b.dataset.lv;
    state.spareRun[b.dataset.lvPart] = 0;
    save();
    renderLevels();
    toast(`${PART_LABEL[b.dataset.lvPart]}を「${LEVEL_LABEL[b.dataset.lv]}」にしました`);
  });

  // 動画リストの編集
  $('#vlist').addEventListener('change', ev => {
    const t = ev.target;
    const list = ensureVideosCopy();
    const find = id => list.find(v => v.id === id);
    if (t.dataset.von) {
      const v = find(t.dataset.von); if (v) v.on = t.checked;
    } else if (t.dataset.vpart) {
      const v = find(t.dataset.vpart); if (v) v.part = t.value;
    } else if (t.dataset.vlevel) {
      const v = find(t.dataset.vlevel); if (v) v.level = t.value;
    } else return;
    save();
    renderPartSelect();
  });

  $('#btn-reset-videos').addEventListener('click', () => {
    if (!confirm('動画リストを初期状態に戻します。オン・オフや分類の変更は失われます。よろしいですか。')) return;
    state.videos = null;
    save();
    renderSettings();
    render();
    toast('初期状態に戻しました');
  });
}


/* ---------- 処方型メニュー ---------- */

/* チューブ5本の強さ。ゴム本体の印字どおり(ポンド)。
 * ハンドルに複数本を掛けると足し算になる。10/15/20/25/40 の組み合わせで
 * 10〜100ポンドが5ポンドきざみ、最後に110ポンド。全部で20段。 */
const BANDS = [
  { color: '黄', lb: 10 }, { color: '青', lb: 15 }, { color: '赤', lb: 20 },
  { color: '緑', lb: 25 }, { color: '黒', lb: 40 },
];

/* 同じ強さを作れる組が複数あるときは、本数の少ないほうを使う(付け替えが楽なため) */
function buildBandSteps() {
  const best = new Map();
  for (let bits = 1; bits < (1 << BANDS.length); bits++) {
    const colors = [];
    let lb = 0;
    BANDS.forEach((b, i) => { if (bits & (1 << i)) { colors.push(b.color); lb += b.lb; } });
    const cur = best.get(lb);
    if (!cur || cur.colors.length > colors.length) best.set(lb, { lb, colors });
  }
  return [...best.values()].sort((a, b) => a.lb - b.lb);
}
const BAND_STEPS = buildBandSteps();

const REP_MIN = 8;      // この回数に届かなければ負荷を下げる
const REP_MAX = 15;     // この回数に届いたら負荷を上げて回数を戻す
const SETS = 3;
const MIN_PER_EX = 5;   // 1種目にかかる目安(分)。3セット+休憩+準備
const TIME_CHOICES = [5, 10, 15, 20];

/* 秒で数える種目(プランクなど)の目標。回数と同じしくみで伸ばす */
const SEC_MIN = 20, SEC_MAX = 60, SEC_STEP = 5;

/* 種目。levels は自重の難易度(弱い順)。step はチューブの負荷段(BAND_STEPS の番号)。
 * how はやり方。動画の代わりに、読んで分かる長さにする。
 * ref はお手本の動画。種目1つだけを解説しているものを選んであるので、頭から見ればよい。 */
const EXERCISES = [
  // 下半身
  { key: 'squat', ref: 'Up9TBV6gnJ8', name: 'スクワット', target: 'お尻・もも', part: 'lower', type: 'bw',
    levels: ['椅子に座って立つ', 'スクワット', '片脚を椅子に乗せて'],
    how: '足は肩幅。お尻を後ろへ引きながら下ろす。ひざがつま先より前に出すぎないように。' },
  { key: 'hip', ref: 'URkCqPODZcE', name: 'ヒップリフト', target: 'お尻・もも裏', part: 'lower', type: 'bw',
    levels: ['両脚', '片脚', '片脚＋上で3秒止める'],
    how: '仰向けでひざを立て、お尻を持ち上げる。上で尻に力を入れてから下ろす。' },
  { key: 'calf', ref: 'oVbkeODJNSE', name: 'カーフレイズ', target: 'ふくらはぎ', part: 'lower', type: 'bw',
    levels: ['両脚', '片脚', '片脚＋段差に乗って'],
    how: 'かかとを上げてつま先立ち。上で止めて、ゆっくり下ろす。' },
  { key: 'tdead', ref: '3Ep1FkBS5FY', name: 'チューブ デッドリフト', target: 'お尻・もも裏・背中', part: 'lower', type: 'tube', step: 5,
    how: 'チューブを両足で踏み、ハンドルを持つ。背中を丸めずお尻を引いて下ろし、立ち上がる。' },

  // 上半身（押す）
  { key: 'push', ref: '5SBAn4WnHWI', name: '腕立て', target: '胸・二の腕', part: 'upper', type: 'bw',
    levels: ['壁に手をついて', 'ひざをついて', '腕立て', '足を台に乗せて'],
    how: '手は肩幅より少し外。体を一直線に保ったまま下ろす。肘は45度くらいに引く。' },
  { key: 'pike', ref: '7oIAgIANYr8', name: 'パイクプッシュアップ', target: '肩・二の腕', part: 'upper', type: 'bw',
    levels: ['ひざをついて', '腰を高く上げて', '足を台に乗せて'],
    how: 'お尻を高く上げた山の形から、頭を床へ下ろす。肩に効かせる種目。' },
  { key: 'tpress', ref: 'HbHkX8Ldwd4', name: 'チューブ チェストプレス', target: '胸・二の腕', part: 'upper', type: 'tube', step: 4,
    how: 'ドアアンカーを背中側、胸の高さに。両手を前へ押し出す。胸を張ったまま。' },
  { key: 'tshoulder', ref: '1UIwVYKGNjw', name: 'チューブ ショルダープレス', target: '肩', part: 'upper', type: 'tube', step: 2,
    how: 'チューブを足で踏み、ハンドルを肩の高さから真上へ。腰を反らせない。' },
  { key: 'ttriceps', ref: 'zznC3G507DQ', name: 'チューブ フレンチプレス', target: '二の腕', part: 'upper', type: 'tube', step: 1,
    how: 'ドアアンカーを上に。肘を固定したまま、前腕だけで下へ押す。二の腕の裏。' },
  // チューブなしのときだけ出す代わり(alt)。フレンチプレスの代わり
  { key: 'dips', ref: 'dVZcFgiqxj8', name: 'ベンチディップス', target: '二の腕', part: 'upper', type: 'bw', alt: true,
    levels: ['ひざを曲げて', '脚を伸ばして', '下で2秒止める'],
    how: '動かない椅子の端に後ろ手をつき、お尻を前へ出す。肘を真後ろへ曲げて体を下ろし、手のひらで押し上げる。肩をすくめない。' },

  // 背中（引く）
  { key: 'tlat', ref: '4sNVdIwGqfM', name: 'チューブ ラットプルダウン', target: '背中・わきの下', part: 'back', type: 'tube', step: 3,
    how: 'ドアアンカーを一番上に。両手を頭の上から胸の横へ引き下ろす。肩甲骨を下げる。' },
  { key: 'trow', ref: 'XfQd0QojYqU', name: 'チューブ シーテッドロウ', target: '背中・肩甲骨まわり', part: 'back', type: 'tube', step: 4,
    how: '長座でチューブを足裏に掛ける。肘をわき腹に沿わせて後ろへ引く。胸を張ったまま。' },
  { key: 'tbrow', ref: 'LXYWCQiLT8Q', name: 'チューブ ベントオーバーロウ', target: '背中', part: 'back', type: 'tube', step: 4,
    how: 'チューブを両足で踏み、上体を前に倒す。背中を丸めず、おへそへ引き上げる。' },
  { key: 'tapart', ref: 'PNM_OgNcwB8', name: 'チューブ プルアパート', target: '肩の後ろ・肩甲骨まわり', part: 'back', type: 'tube', step: 1,
    how: '両手でハンドルを持ち、胸の前で左右へ開く。肩甲骨を寄せる。アンカーは要らない。' },
  { key: 'tface', ref: 'Bx-cGh7ExzA', name: 'チューブ フェイスプル', target: '肩の後ろ・肩甲骨まわり', part: 'back', type: 'tube', step: 2,
    how: 'ドアアンカーを顔の高さに。両手を顔の横へ引き、肩甲骨を寄せる。抱っこの凝りに効く。' },
  { key: 'tpullover', ref: '_bYXuRTq8wQ', name: 'チューブ プルオーバー', target: '背中・胸', part: 'back', type: 'tube', step: 2,
    how: 'ドアアンカーを上に。肘を伸ばしたまま、腕を前へ下ろす。脇の下が働く。' },
  // チューブなしのときだけ出す代わり(alt)。器具はタオルだけ
  { key: 'towelpull', ref: 'uzQNy-iebvc', name: 'タオル ラットプルダウン', target: '背中・わきの下', part: 'back', type: 'bw', alt: true,
    levels: ['タオルを軽く張って', 'タオルを強く引き合って', '下で2秒止める'],
    how: 'ひざ立ちか立って、万歳でタオルをピンと張って持つ。左右へ引っ張ったまま、肘を肩の高さまで下ろして肩甲骨を寄せる。肩をすくめない。' },
  { key: 'towelrow', ref: '3GIuXzn3W0s', name: 'タオル ローイング', target: '背中・肩甲骨まわり', part: 'back', type: 'bw', alt: true,
    levels: ['タオルなしで', 'タオルをピンと張って', '胸の前で2秒止める'],
    how: 'うつ伏せでつま先を床につけ、肩幅でタオルを持って腕を前へ伸ばす。胸を浮かせながらタオルを胸の前へ引き、肩甲骨を寄せる。腰が痛ければやめる。' },
  { key: 'snowangel', ref: 'GMj-5ZOdQ4E', name: 'リバーススノーエンジェル', target: '肩の後ろ・肩甲骨まわり', part: 'back', type: 'bw', alt: true,
    levels: ['腕を横まで', '腕を頭の上まで', '頭の上で2秒止める'],
    how: 'うつ伏せで胸を少し浮かせ、手は腰の横。手を床から浮かせたまま、弧を描いて頭の上へ回し、同じ道で戻す。首を反らせない。' },
  { key: 'superman', ref: 'xiehNeCimMc', name: 'スーパーマン', target: '背中・お尻', part: 'back', type: 'bw', alt: true,
    levels: ['胸と腕だけ上げて', '手と脚を上げて', '上で3秒止める'],
    how: 'うつ伏せで両手を前へ伸ばす。手と脚を同時に少し浮かせ、ゆっくり下ろす。腰を反らせすぎない。あごは引いたまま。' },

  // 体幹
  { key: 'plank', ref: 'UgkU2S8VUX4', name: 'プランク', target: 'おなか', part: 'core', type: 'bw', unit: 'sec',
    levels: ['ひざをついて', 'プランク', '片脚を上げて'],
    how: '肘と足で体を支え、頭からかかとまで一直線。腰を反らせない。' },
  { key: 'splank', ref: 'AKUGmosS7fM', name: 'サイドプランク', target: 'わき腹', part: 'core', type: 'bw', unit: 'sec',
    levels: ['ひざをついて', 'サイドプランク'],
    how: '横向きで肘と足で支える。腰を落とさない。左右それぞれ。' },
  { key: 'crunch', ref: 'n15DzqPo4H4', name: 'クランチ', target: 'おなか', part: 'core', type: 'bw',
    levels: ['手を太ももに沿わせて', '手を胸の前で組んで', '手を頭の後ろに添えて'],
    how: '仰向けでひざを立て、おへそをのぞくように肩甲骨が浮くまで丸める。腰を反らせない。首を手で引っ張らない。' },
  { key: 'legraise', ref: 'y_sZA8ixCBw', name: 'レッグレイズ', target: '下腹', part: 'core', type: 'bw',
    levels: ['ひざを曲げて', '脚を伸ばして', '床すれすれで止める'],
    how: '仰向けで脚を上げ下げ。腰が浮かないよう、手をお尻の下に入れてもよい。' },
  { key: 'deadbug', ref: 'Wb7_mqepkfw', name: 'デッドバグ', target: 'おなかの奥', part: 'core', type: 'bw',
    levels: ['腕だけ', '腕と脚', '脚を伸ばして'],
    how: '仰向けで両手両ひざを上げ、対角の手と脚をゆっくり伸ばす。腰を床につけたまま。' },
  { key: 'roller', ref: '2qj-0vvKShY', name: '腹筋ローラー', target: 'おなか', part: 'core', type: 'bw', gear: ['ローラー'],
    levels: ['ひざをついて半分', 'ひざをついて', '立ちコロ'],
    how: 'ひざをついて前へ転がす。腰が反る手前で止めて戻す。' },
  { key: 'tchop', ref: 'l9bah5HOFjA', name: 'チューブ ウッドチョップ', target: 'わき腹・おなか', part: 'core', type: 'tube', step: 1,
    how: 'ドアアンカーを上に。斜め下へ振り下ろすようにひねる。左右それぞれ。' },
];

function exOf(key) { return EXERCISES.find(e => e.key === key) || null; }


function maxLoad(ex) {
  return ex.type === 'tube' ? BAND_STEPS.length - 1 : ex.levels.length - 1;
}
function clampLoad(ex, n) {
  return Math.max(0, Math.min(maxLoad(ex), Number(n) || 0));
}

/* 種目の目標。保存が無ければ既定から作る */
function rxOf(key) {
  const ex = exOf(key);
  if (!ex) return null;
  const saved = state.rx && state.rx[key];
  if (saved) return saved;
  return {
    load: ex.type === 'tube' ? (ex.step || 2) : 0,
    reps: ex.unit === 'sec' ? SEC_MIN : REP_MIN + 2,
    last: null,
    updated: null,
  };
}

/* 負荷の見せ方。チューブは色、自重は難易度の名前 */
function loadLabel(key) {
  const ex = exOf(key);
  const r = rxOf(key);
  if (!ex || !r) return '';
  if (ex.type === 'tube') {
    const st = BAND_STEPS[clampLoad(ex, r.load)];
    return st ? st.colors.join('＋') + '（' + st.lb + 'lb）' : '';
  }
  return ex.levels[clampLoad(ex, r.load)] || '';
}

/* やった回数を受け取り、次回の目標を決める(ダブルプログレッション)。
 * 目標の上限に届いたら負荷を1段上げて回数を下限に戻す。
 * 下限に届かなければ負荷を1段下げる。その間は目標を1つ増やす。 */
function applyResult(key, done) {
  const ex = exOf(key);
  if (!ex) return null;
  const n = Number(done);
  if (!Number.isFinite(n) || n < 0) return null;

  const r = { ...rxOf(key) };
  const sec = ex.unit === 'sec';
  const lo = sec ? SEC_MIN : REP_MIN;
  const hi = sec ? SEC_MAX : REP_MAX;
  const step = sec ? SEC_STEP : 1;

  r.last = n;
  if (n >= hi && r.load < maxLoad(ex)) {
    r.load = clampLoad(ex, r.load + 1);
    r.reps = lo;
  } else if (n < lo && r.load > 0) {
    r.load = clampLoad(ex, r.load - 1);
    r.reps = lo;
  } else if (n >= r.reps) {
    r.reps = Math.min(hi, r.reps + step);
  } else if (n <= r.reps - (sec ? 10 : 3)) {
    /* 大きく届かなかった目標は、そのままだと居座り続ける。
     * 負荷を下げるほどではないので、目標だけ実測に寄せる。 */
    r.reps = Math.max(lo, n);
  }
  r.updated = todayStr();
  if (!state.rx || typeof state.rx !== 'object') state.rx = {};
  state.rx[key] = r;
  save();
  return r;
}

/* 測った結果から、その部位の出発点をまとめて決める。
 * ここで完璧に当てる必要はない。2〜3回やれば applyResult が正しい位置へ寄せる。 */
function applyMeasure(m) {
  if (!state.rx || typeof state.rx !== 'object') state.rx = {};

  const put = (ex, load, target) => {
    const sec = ex.unit === 'sec';
    const lo = sec ? SEC_MIN : REP_MIN;
    const hi = sec ? SEC_MAX : REP_MAX;
    state.rx[ex.key] = {
      load: clampLoad(ex, load),
      reps: Math.min(hi, Math.max(lo, Math.round(target) || lo)),
      last: null,
      updated: todayStr(),
    };
  };

  // 回数から「その難易度が合っているか」を決める。少なすぎれば下げ、多すぎれば上げる
  const shift = n => (n < 5 ? -1 : n >= 13 ? 1 : 0);

  /* 難易度や色を動かしたときは、種目の重さ自体が変わる。
   * 測った回数をそのまま目標にすると無理が出るので、下限から始める。 */
  const target = (n, sh) => (sh === 0 ? n - 2 : REP_MIN);

  const sq = Number(m.squatReps) || 0;
  EXERCISES.filter(e => e.part === 'lower' && e.type === 'bw')
    .forEach(e => put(e, 1 + shift(sq), target(sq, shift(sq))));

  const pu = Number(m.pushReps) || 0;
  const puLv = Number(m.pushLevel) || 0;
  // チューブなしの代わり(alt)は段階の並びが腕立てやチューブと違うので、ここでは決めない(1段目から)
  EXERCISES.filter(e => e.part === 'upper' && e.type === 'bw' && !e.alt)
    .forEach(e => put(e, puLv + shift(pu), target(pu, shift(pu))));

  const rowReps = Number(m.rowReps) || 0;
  const rowStep = Number(m.rowStep) || 2;
  EXERCISES.filter(e => e.part === 'back' && e.type === 'tube')
    .forEach(e => put(e, rowStep + shift(rowReps), target(rowReps, shift(rowReps))));

  const sec = Number(m.plankSec) || 0;
  const coreLv = sec < 20 ? 0 : sec >= 60 ? 2 : 1;
  /* 腹筋ローラーだけは膝コロまで。プランクが長いことと立ちコロができることは別で、
   * 立ちコロは一度試して腰を痛めると取り返しがつかない。あとは達成度で上がる。 */
  EXERCISES.filter(e => e.part === 'core' && e.type === 'bw')
    .forEach(e => put(e, e.key === 'roller' ? Math.min(1, coreLv) : coreLv,
                      e.unit === 'sec' ? sec - 5 : 10));

  // 残り(チューブの上半身・体幹)は既定のまま。やれば自動で寄る
  EXERCISES.filter(e => e.type === 'tube' && !state.rx[e.key])
    .forEach(e => put(e, e.step || 2, 10));

  state.measured = todayStr();
  save();
}

/* 上体や脚を動かしておなかに負荷をかける体幹種目。体幹の日はこの中から1つを必ず出す */
const MOVING_ABS = ['crunch', 'legraise', 'roller'];

/* 種目の種類。1日のメニューは、なるべく別の種類から選ぶ。
 * 体幹は「動く(上体や脚を動かす)・止める(耐える)・わき腹」の3つ。 */
const KIND = {
  squat: 'もも', hip: 'お尻・もも裏', tdead: 'お尻・もも裏', calf: 'ふくらはぎ',
  push: '胸', tpress: '胸', pike: '肩', tshoulder: '肩', ttriceps: '二の腕',
  tlat: '縦に引く', tpullover: '縦に引く', trow: '横に引く', tbrow: '横に引く',
  tapart: '肩の後ろ', tface: '肩の後ろ',
  dips: '二の腕', towelpull: '縦に引く', towelrow: '横に引く', snowangel: '肩の後ろ', superman: '背骨',
  crunch: '動く', legraise: '動く', roller: '動く',
  plank: '止める', deadbug: '止める', splank: 'わき腹', tchop: 'わき腹',
};

/* 今日のメニュー。部位は1本目と同じローテ、種目数は選んだ時間で決まる */
function menuFor(minutes) {
  /* 今日手で選んだ部位があればそれ(記録の後に別の部位へ切り替えた場合も)。
   * 無ければ、今日すでに記録した部位のまま続ける。
   * nextPart() をそのまま使うと、1種目やった時点で残りが翌日の部位に変わってしまう。 */
  const pick = state.partPick;
  const first = logsOf(todayStr()).find(l => l.slot === 1);
  const part = pick && pick.d === todayStr() && PARTS.includes(pick.part) ? pick.part
    : first ? first.part : todayPart();
  const n = Math.max(1, Math.round((Number(minutes) || MIN_PER_EX) / MIN_PER_EX));
  // 今日やった分は上に残す。消すと何をやったか分からなくなる(チューブなしに切り替えた後も)
  const doneKeys = logsOf(todayStr()).filter(l => l.ex).map(l => l.ex);
  const done = doneKeys.map(exOf).filter(e => e && e.part === part);

  // チューブなしの間は、チューブを使う種目を出さない。背中は全部チューブなので空になる
  // チューブなしのときはチューブの種目を外し、代わり(alt)を入れる。ふだんは代わりを出さない
  const pool = EXERCISES.filter(e => e.part === part && (state.noTube ? e.type !== 'tube' : !e.alt));
  if (!pool.length) return { part, items: done };

  // ローラーは2日に1回まで(動画のときからの決まりを引き継ぐ)
  const usable = pool.filter(e => e.key !== 'roller' || rollerOk());
  const list = usable.length ? usable : pool;

  /* 最後にやったのが古い種目から出す。記録を全部さかのぼって見る。
   * 直近12件だけを見ていたころは、4日で一回りする間に体幹の記録が窓から落ち、
   * 20分の日は毎回同じ4種目、ウッドチョップは一度も出ない、ということが起きていた。 */
  const lastAt = {};
  (state.logs || []).forEach((l, i) => { if (l.ex) lastAt[l.ex] = i; });
  const age = e => (e.key in lastAt ? lastAt[e.key] : -1);

  let left = list
    .filter(e => !doneKeys.includes(e.key))
    .sort((a, b) => age(a) - age(b));
  const slots = Math.max(0, n - done.length);
  const items = [...done];
  const take = e => { items.push(e); left = left.filter(x => x !== e); };

  /* 体幹の日は「動く腹筋」を必ず1つ入れる。プランク系は止まって耐えるだけで、
   * 並び順に任せると5分・10分の日にプランク系だけになることがあるため。
   * 今日すでに1つやっていれば足さない。ローラーは上の usable で2日に1回に絞ってある。 */
  if (part === 'core' && slots > 0 && !done.some(e => MOVING_ABS.includes(e.key))) {
    const ab = left.find(e => MOVING_ABS.includes(e.key));
    if (ab) take(ab);
  }

  /* 残りは、今日まだ入っていない種類を優先する(胸→肩→二の腕のように散らす)。
   * 同じ種類どうしなら、やったのが古いほうから。 */
  const kindOf = e => KIND[e.key] || e.key;
  const used = k => items.filter(e => kindOf(e) === k).length;
  while (items.length < n && left.length) {
    take(left.reduce((best, e) => (used(kindOf(e)) < used(kindOf(best)) ? e : best)));
  }

  return { part, items };
}

/* メニューでやった分の記録。動画の記録(logs)と同じ箱に入れる。
 * 動画の記録と区別できるよう ex(種目キー)を持たせる。 */
function recordEx(key, done, sets) {
  const ex = exOf(key);
  if (!ex) return;
  const before = rxOf(key);
  const st = firstOfToday() ? settleOwed(ex.part) : settleLater(ex.part);
  const log = {
    d: todayStr(), id: 'ex:' + key, ex: key, part: ex.part,
    level: String(before.load), spare: null, slot: 1, done: Number(done),
    // 何セット目の、どちら側で、いくつできたか
    sets: Array.isArray(sets)
      ? sets.map(e => ({ set: e.set, side: e.side || null, v: Number(e.v) }))
      : null,
    // 消したときに戻せるよう、押す前の処方を控えておく
    prev: { load: before.load, reps: before.reps, last: before.last, updated: before.updated },
  };
  if (st.owed) log.owed = true;
  if (st.push) log.owedPush = st.push;
  if (st.skip) log.skip = true;
  state.logs.push(log);
  clearDraft(key);
  applyResult(key, done);
}

function doneExToday(key) {
  return logsOf(todayStr()).some(l => l.ex === key);
}



/* ---------- 一連の実行(タイマー) ---------- */

const TEMPO_SEC = 3;   // 回数の種目。1回にかける秒数(下ろす2秒・上げる1秒)
// 動きが大きくて3秒では速すぎる種目だけ、1回の秒数を延ばす
const TEMPO_BY = { roller: 5 };
const REST_SET = 30;   // セット間の休み(秒)
const REST_EX = 30;    // 種目を変えるときの休み(秒)
const REST_MAX = 30;   // 休みはここまで。これより長くは取らない
const REST_SIDE = 5;   // 右と左を入れ替える間(秒)
const LEAD_SEC = 5;    // 始まる前、構えるための時間(秒)

/* メニューを、頭から順に再生するだけの手順に展開する。
 * 画面はこの配列を上から流すだけなので、進行の判断を1か所に閉じられる。 */
/* 片脚・片腕でやる種目は、右と左を続けてやって1セット。
 * サイドプランクは段階に関係なく左右、ほかは「片」の付く段階のときだけ。 */
function sidesOf(ex) {
  if (ex.key === 'splank') return ['右', '左'];
  return /片/.test(loadLabel(ex.key)) ? ['右', '左'] : [null];
}

/* セット数と休みは種目ごとに決められる。決めていなければ全体の既定を使う */
function setsOf(key) {
  const n = Number((rxOf(key) || {}).sets);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? Math.round(n) : SETS;
}

function restOf(key) {
  const n = Number((rxOf(key) || {}).rest);
  if (!Number.isFinite(n) || n < 0) return restSec('set');
  return Math.min(REST_MAX, Math.round(n));
}

function restSec(which) {
  const n = Number(which === 'ex' ? state.restEx : state.restSet);
  if (Number.isFinite(n) && n >= 0) return Math.min(REST_MAX, Math.round(n));
  return which === 'ex' ? REST_EX : REST_SET;
}

/* 1回にかける秒数。「上で3秒止める」のような段階は、その秒数を足す */
function tempoOf(key) {
  const m = /(\d+)秒止める/.exec(loadLabel(key) || '');
  return (TEMPO_BY[key] || TEMPO_SEC) + (m ? Number(m[1]) : 0);
}

/* 何セット目のどちら側か、を順番に並べる。画面も手順もこれを元にする */
function setSlots(ex) {
  const sides = sidesOf(ex);
  const out = [];
  for (let set = 1; set <= setsOf(ex.key); set++) {
    sides.forEach(side => out.push({ set: set, side: side }));
  }
  return out;
}

/* 書きかけの数。日付が変わっていたら捨てる */
function draftOf(key) {
  if (!state.draft || state.draft.d !== todayStr()) state.draft = { d: todayStr(), ex: {} };
  if (!state.draft.ex[key]) state.draft.ex[key] = [];
  return state.draft.ex[key];
}

function setDraft(key, idx, v) {
  const a = draftOf(key);
  if (v === '' || v == null) a[idx] = null;
  else a[idx] = Math.max(0, Math.min(600, Math.round(Number(v) || 0)));
  save();
}

function clearDraft(key) {
  if (state.draft && state.draft.ex) delete state.draft.ex[key];
  save();
}

/* 「次は ◯◯」に出す名前。チューブの種目は、休んでいる間に持ち替えられるよう色も出す */
function nextLabel(key, name, side) {
  const ex = exOf(key);
  const s = side ? '　' + side : '';
  const lb = ex && ex.type === 'tube' ? loadLabel(key) : '';
  return name + s + (lb ? '　' + lb : '');
}

function buildSession(items) {
  const steps = [];
  if (!items || !items.length) return steps;

  const first = items[0];
  // 構えている間も、これから始める種目のお手本を出すので、その情報を持たせる
  steps.push({
    kind: 'lead', sec: LEAD_SEC,
    key: first.key,
    unit: first.unit === 'sec' ? 'sec' : 'rep',
    tempo: tempoOf(first.key),
    next: nextLabel(first.key, first.name),
  });

  items.forEach((ex, i) => {
    const r = rxOf(ex.key);
    const sec = ex.unit === 'sec';
    const last = i === items.length - 1;
    const sides = sidesOf(ex);
    const nSets = setsOf(ex.key);
    const tempo = tempoOf(ex.key);

    for (let set = 1; set <= nSets; set++) {
      sides.forEach((side, si) => {
        steps.push({
          kind: 'work',
          key: ex.key,
          name: ex.name,
          load: loadLabel(ex.key),
          set: set,
          side: side,                                 // '右' '左'、左右のない種目は null
          unit: sec ? 'sec' : 'rep',
          target: r.reps,                             // 秒なら秒数、回数なら回数
          tempo: tempo,                               // 1回にかける秒数
          sec: sec ? r.reps : r.reps * tempo,         // この手順にかかる秒数
        });
        // 右から左へ移る間。持ち替え・組み替えのぶんだけ空ける
        if (si < sides.length - 1) {
          steps.push({ kind: 'rest', sec: REST_SIDE, next: nextLabel(ex.key, ex.name, sides[si + 1]) });
        }
      });
      if (last && set === nSets) break;
      steps.push({
        kind: 'rest',
        sec: set === nSets ? restSec('ex') : restOf(ex.key),
        next: set === nSets
          ? nextLabel(items[i + 1].key, items[i + 1].name)
          : nextLabel(ex.key, ex.name),
      });
    }
  });
  return steps;
}

/* 経過秒から、実際にできた数を出す。回数の種目は鳴った回数で数える */
function doneFrom(step, elapsed) {
  const e = Math.max(0, Math.floor(elapsed));
  if (step.unit === 'sec') return Math.min(step.target, e);
  return Math.min(step.target, Math.floor(e / (step.tempo || TEMPO_SEC)));
}

/* ---------- メニューの画面 ---------- */

function ytSearch(q) {
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);
}

function ytWatch(id) {
  return 'https://www.youtube.com/watch?v=' + encodeURIComponent(id);
}

/* 測るための画面。4種目の結果を入れると、全種目の出発点が決まる */
function measureFormHtml() {
  const push = exOf('push');
  const pushOpts = push.levels
    .map((n, i) => `<option value="${i}"${i === 1 ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('');
  // 測るときは1本だけ使う。組み合わせは普段のメニューから
  const single = BAND_STEPS.filter(st => st.colors.length === 1);
  const bandOpts = single
    .map(st => `<option value="${BAND_STEPS.indexOf(st)}"${st.lb === 20 ? ' selected' : ''}>${st.colors[0]}（${st.lb}lb）</option>`).join('');

  return `
  <div class="card">
    <h2 class="sec-title">実力を測る</h2>
    <p class="note">4種目を、できなくなるまで1セットずつ。間に2分休む。所要20〜30分。</p>
    <p class="note warn">限界までやるので翌日に筋肉痛が出ます。予定のない日に。</p>

    <div class="mrow">
      <span class="mname">スクワット</span>
      <input id="m-squat" class="num" type="number" inputmode="numeric" min="0" max="200"> 回
    </div>

    <div class="mrow">
      <span class="mname">腕立て</span>
      <select id="m-push-lv">${pushOpts}</select>
      <input id="m-push" class="num" type="number" inputmode="numeric" min="0" max="200"> 回
    </div>

    <div class="mrow">
      <span class="mname">チューブ シーテッドロウ</span>
      <select id="m-row-step">${bandOpts}</select>
      <input id="m-row" class="num" type="number" inputmode="numeric" min="0" max="200"> 回
    </div>

    <div class="mrow">
      <span class="mname">プランク</span>
      <input id="m-plank" class="num" type="number" inputmode="numeric" min="0" max="600"> 秒
    </div>

    <button id="btn-measure-save" class="btn primary wide">決める</button>
    ${state.rxBackup ? '<div class="btn-row sub-row"><button id="btn-rx-restore" class="btn small">前の目標に戻す</button></div>' : ''}
  </div>`;
}

/* 「効くところ」の札。中黒で区切って並べる */
function tagsHtml(key) {
  const ex = exOf(key);
  if (!ex || !ex.target) return '';
  return '<span class="tags">'
    + ex.target.split('・').map(t => `<span class="tag">${escapeHtml(t)}</span>`).join('')
    + '</span>';
}

function exCardHtml(ex) {
  const r = rxOf(ex.key);
  const sec = ex.unit === 'sec';
  const unit = sec ? '秒' : '回';
  const done = logsOf(todayStr()).find(l => l.ex === ex.key);

  if (done) {
    const now = rxOf(ex.key);
    return `
    <div class="card ex-card done">
      <p class="vtitle">${escapeHtml(ex.name)}</p>
      <p class="ex-done">やりました　${done.done}${unit}</p>
      ${done.sets && done.sets.length
        ? `<p class="note">${done.sets.map(e => e.set + (e.side || '') + '　' + e.v + unit).join('／')}</p>`
        : ''}
      <p class="note">次は ${now.reps}${unit}／${escapeHtml(loadLabel(ex.key))}</p>
      <div class="btn-row sub-row">
        <button class="btn small" data-ex-undo="${escapeHtml(ex.key)}">取り消す</button>
      </div>
    </div>`;
  }

  return `
  <div class="card ex-card">
    <p class="vtitle">${escapeHtml(ex.name)}　${tagsHtml(ex.key)}</p>
    <p class="ex-target"><strong>${r.reps}${unit}</strong> × ${setsOf(ex.key)}セット</p>
    <p class="ex-load">${escapeHtml(loadLabel(ex.key))}</p>
    <p class="note">${escapeHtml(ex.how)}</p>
    ${r.last ? `<p class="note">前回 ${r.last}${unit}</p>` : ''}
    <div class="btn-row">
      <button class="btn primary wide" data-ex-run="${escapeHtml(ex.key)}">はじめる</button>
    </div>
    <div class="btn-row">
      <button class="btn wide" data-ex-done="${escapeHtml(ex.key)}">記録</button>
    </div>
    <div class="btn-row sub-row">
      <button class="btn small" data-ex-demo="${escapeHtml(ex.key)}">お手本</button>
      <button class="btn small" data-ex-cfg="${escapeHtml(ex.key)}">設定</button>
    </div>
    <div class="ex-cfg" data-cfg-for="${escapeHtml(ex.key)}" hidden>
      <div class="field">
        <label>目標</label>
        <input class="num" type="number" inputmode="numeric" min="1" max="600"
               data-cfg-reps="${escapeHtml(ex.key)}" value="${r.reps}"> ${unit}
      </div>
      <div class="field">
        <label>セット</label>
        <input class="num" type="number" inputmode="numeric" min="1" max="10"
               data-cfg-sets="${escapeHtml(ex.key)}" value="${setsOf(ex.key)}">
      </div>
      <div class="field">
        <label>休み</label>
        <input class="num" type="number" inputmode="numeric" min="0" max="30"
               data-cfg-rest="${escapeHtml(ex.key)}" value="${restOf(ex.key)}"> 秒
      </div>
      <button class="btn wide" data-cfg-save="${escapeHtml(ex.key)}">決める</button>
    </div>
  </div>`;
}

function renderMenu() {
  const el = $('#menu-area');
  if (!el) return;

  if (!state.measured) { el.innerHTML = measureFormHtml(); return; }

  const min = TIME_CHOICES.includes(state.rxMin) ? state.rxMin : 15;
  const menu = menuFor(min);
  const times = TIME_CHOICES
    .map(t => `<button type="button" class="time-tile${t === min ? ' on' : ''}" data-min="${t}">${t}分</button>`)
    .join('');

  const n = Math.round(min / MIN_PER_EX);
  const empty = state.noTube
    ? `${escapeHtml(PART_LABEL[menu.part] || '')}の種目はどれもチューブを使います。` +
      '上で部位を入れ替えるか、動画タブの器具なしの動画を使ってください。'
    : '出せる種目がありません。';
  const cards = menu.items.length
    ? menu.items.map(exCardHtml).join('') +
      (state.noTube && menu.items.length < n
        ? `<div class="card"><p class="note">チューブを使わない種目は、この部位ではここまでです。</p></div>`
        : '')
    : `<div class="card"><p class="note">${empty}</p></div>`;
  const tube = `<div class="time-grid two">` +
    [[false, 'チューブあり'], [true, 'チューブなし']].map(([v, label]) =>
      `<button type="button" class="time-tile${!!state.noTube === v ? ' on' : ''}" data-tube="${v ? 'off' : 'on'}">${label}</button>`).join('') +
    `</div>`;

  // 部位はいつでも入れ替えられる。記録の後に変えると、同じ日に別の部位を足すことになる。
  // 今日やった部位には ✓ を付ける
  const doneParts = new Set(logsOf(todayStr()).filter(l => l.ex).map(l => l.part));
  const head = `<div class="time-grid">` + PARTS.map(p =>
      `<button type="button" class="time-tile${p === menu.part ? ' on' : ''}" data-part="${p}">` +
      `${doneParts.has(p) ? '✓' : ''}${escapeHtml(PART_LABEL[p])}</button>`).join('') + `</div>` +
    (doneParts.size && !doneParts.has(menu.part)
      ? `<p class="note">${escapeHtml(PART_LABEL[menu.part] || '')}を今日の分に足します。</p>` : '');

  el.innerHTML = `
    <div class="time-grid">${times}</div>
    ${head}
    ${tube}
    ${menu.items.length ? '<button id="btn-run" class="btn primary wide">全部</button>' : ''}
    ${cards}
    <div class="btn-row">
      <button id="btn-remeasure" class="btn small">測り直す</button>
    </div>`;
}

function bindMenu() {
  document.addEventListener('click', ev => {
    const t = ev.target.closest('[data-min]');
    if (t) {
      state.rxMin = Number(t.dataset.min);
      save();
      renderMenu();
      return;
    }

    // 動画タブの「やった」にも data-part があるので、メニューの中のタイルだけを見る
    const pt = ev.target.closest('#menu-area [data-part]');
    if (pt) {
      if (setTodayPart(pt.dataset.part)) renderMenu();
      return;
    }

    const tb = ev.target.closest('[data-tube]');
    if (tb) {
      state.noTube = tb.dataset.tube === 'off';
      save();
      renderMenu();
      return;
    }

    if (ev.target.closest('#btn-run')) { startRun(); return; }

    const rn = ev.target.closest('[data-ex-run]');
    if (rn) { startRun(rn.dataset.exRun); return; }

    const cf = ev.target.closest('[data-ex-cfg]');
    if (cf) {
      const box = document.querySelector(`[data-cfg-for="${cf.dataset.exCfg}"]`);
      if (box) box.hidden = !box.hidden;
      return;
    }

    const cs = ev.target.closest('[data-cfg-save]');
    if (cs) {
      const key = cs.dataset.cfgSave;
      const ex = exOf(key);
      const num = sel => Number((document.querySelector(sel) || {}).value);
      const reps = num(`[data-cfg-reps="${key}"]`);
      const sets = num(`[data-cfg-sets="${key}"]`);
      const rest = num(`[data-cfg-rest="${key}"]`);
      if (![reps, sets, rest].every(Number.isFinite) || reps < 1 || sets < 1 || rest < 0) {
        toast('3つとも入れてください');
        return;
      }
      if (rest > REST_MAX) { toast('休みは' + REST_MAX + '秒まで'); return; }
      const r = { ...rxOf(key) };
      r.reps = Math.min(ex && ex.unit === 'sec' ? 600 : 100, Math.round(reps));
      r.sets = Math.min(10, Math.round(sets));
      r.rest = Math.min(REST_MAX, Math.round(rest));
      if (!state.rx || typeof state.rx !== 'object') state.rx = {};
      state.rx[key] = r;
      save();
      renderMenu();
      toast('決めました');
      return;
    }

    const un = ev.target.closest('[data-ex-undo]');
    if (un) {
      if (!undoEx(un.dataset.exUndo)) { toast('今日の記録はありません'); return; }
      renderMenu();
      render();
      toast('取り消しました');
      return;
    }

    const d = ev.target.closest('[data-ex-done]');
    if (d) {
      const key = d.dataset.exDone;
      if (doneExToday(key)) { toast('今日はもう記録しています'); return; }
      reviewEx(key);
      return;
    }

    if (ev.target.closest('#btn-measure-save')) {
      const num = id => Number(($(id) || {}).value);
      const m = {
        squatReps: num('#m-squat'),
        pushLevel: num('#m-push-lv'),
        pushReps: num('#m-push'),
        rowStep: num('#m-row-step'),
        rowReps: num('#m-row'),
        plankSec: num('#m-plank'),
      };
      if (![m.squatReps, m.pushReps, m.rowReps, m.plankSec].every(Number.isFinite)) {
        toast('4つとも入れてください');
        return;
      }
      applyMeasure(m);
      state.rxBackup = null;
      save();
      renderMenu();
      toast('メニューを作りました');
      return;
    }

    if (ev.target.closest('#btn-remeasure')) {
      if (!confirm('測り直します。いまの目標はすべて作り直されます。よろしいですか。')) return;
      // 押し間違えても戻せるよう、消す前の処方を控える
      state.rxBackup = { rx: state.rx, measured: state.measured };
      state.measured = null;
      state.rx = {};
      save();
      renderMenu();
      return;
    }

    if (ev.target.closest('#btn-rx-restore')) {
      const b = state.rxBackup;
      if (!b) { toast('戻せる目標がありません'); return; }
      state.rx = b.rx || {};
      state.measured = b.measured || todayStr();
      state.rxBackup = null;
      save();
      renderMenu();
      toast('前の目標に戻しました');
    }
  });
}


/* ---------- 実行中の画面 ---------- */

let run = null;        // 実行中の状態。終わったら null に戻す
let runTimer = null;
let audioCtx = null;
let wakeLock = null;

/* 音の大きさ。0 なら鳴らさない */
function volOf() {
  const n = Number(state.vol);
  if (!Number.isFinite(n) || n < 0) return 100;
  return Math.min(100, Math.round(n));
}

/* 音は端末に持たせる。ファイルを置くとオフラインで鳴らないことがある */
function beep(freq, ms) {
  if (!audioCtx || !volOf()) return;
  try {
    const t = audioCtx.currentTime;
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.frequency.value = freq;
    o.connect(g);
    g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25 * volOf() / 100, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
    o.start(t);
    o.stop(t + ms / 1000 + 0.02);
  } catch (e) {}
}

function buzz(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
}

/* 運動中は画面を消させない。対応していない端末では何も起きない */
function keepAwake(on) {
  try {
    if (on && navigator.wakeLock) {
      navigator.wakeLock.request('screen').then(w => { wakeLock = w; }).catch(() => {});
    } else if (!on && wakeLock) {
      wakeLock.release();
      wakeLock = null;
    }
  } catch (e) {}
}

/* 運動の間だけ横向きに固定する。全画面でないと固定できない端末があるので、
 * 断られたら全画面にしてもう一度だけ試す。できない端末(iPhone など)では
 * 何も起きず、手で横に倒したときだけ横の並びになる */
function lockLandscape() {
  const o = typeof screen !== 'undefined' && screen.orientation;
  if (!o || !o.lock) return;
  o.lock('landscape').catch(() => {
    const el = document.documentElement;
    if (!el.requestFullscreen) return;
    el.requestFullscreen().then(() => o.lock('landscape')).catch(() => {});
  });
}

function unlockOrientation() {
  try {
    const o = typeof screen !== 'undefined' && screen.orientation;
    if (o && o.unlock) o.unlock();
  } catch (e) {}
  try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
}

/* key を渡せばその種目だけ、渡さなければメニューを頭から流す */
/* カードの「記録」から、終わりの確認画面だけを開く。
 * タイマーを通したときと同じ画面で、同じように直してから記録する。 */
function reviewEx(key) {
  const ex = exOf(key);
  if (!ex) return;
  const a = draftOf(key);
  const r = rxOf(key);
  const got = {};
  // 入れていないセットは目標の数で出す(タイマーを通したときと同じ出かた)
  got[key] = setSlots(ex).map((sl, i) => ({
    set: sl.set, side: sl.side || null,
    v: Number(a[i]) > 0 ? Math.round(Number(a[i])) : r.reps,
  }));
  run = { steps: [], i: 0, got: got, endAt: 0, tick: -1, waiting: true, ask: null, card: key };
  $('#run').hidden = false;
  renderRun({ kind: 'end' }, 0);
}

function startRun(key) {
  const min = TIME_CHOICES.includes(state.rxMin) ? state.rxMin : 15;
  const pick = key ? menuFor(min).items.filter(e => e.key === key) : menuFor(min).items;
  const items = pick.filter(e => !doneExToday(e.key));
  if (!items.length) { toast(key ? '今日はもう記録しています' : '今日はもう終わっています'); return; }

  // 音は画面を触った流れでしか出せないので、ここで用意する
  try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }

  run = { steps: buildSession(items), i: 0, got: {}, endAt: 0, tick: -1 };
  keepAwake(true);
  lockLandscape();
  $('#run').hidden = false;
  openStep();
  runTimer = setInterval(runTick, 200);
  startRunAnim();
}

function openStep() {
  const st = run.steps[run.i];
  if (st.kind !== 'rest') run.ask = null;   // 直前のセットを直せるのは、次が始まるまで
  run.endAt = Date.now() + st.sec * 1000;
  run.tick = -1;
  renderRun(st, st.sec);   // 最初の1目盛りを待たずに出す
  if (st.kind !== 'lead') { beep(990, 120); buzz(80); }
}

/* 残り秒は時刻の差から出す。数え上げる作りだと、画面が消えた間にずれる */
function runTick() {
  if (!run || run.waiting || run.paused) return;
  const st = run.steps[run.i];
  const left = Math.ceil((run.endAt - Date.now()) / 1000);

  if (left !== run.tick) {
    run.tick = left;
    onSecond(st, left);
    renderRun(st, left);
  }
  if (left <= 0) nextStep(false);
}

function onSecond(st, left) {
  if (left <= 0) { beep(1320, 320); buzz(220); return; }
  if (left <= 3) { beep(880, 90); return; }
  // 回数の種目は、1回ぶんの間隔で鳴らす。その音に合わせて動く
  if (st.kind === 'work' && st.unit === 'rep') {
    const passed = st.sec - left;
    if (passed > 0 && passed % (st.tempo || TEMPO_SEC) === 0) beep(660, 70);
  }
}

function nextStep(early) {
  const st = run.steps[run.i];
  if (st.kind === 'work') {
    const passed = early ? st.sec - Math.max(0, Math.ceil((run.endAt - Date.now()) / 1000)) : st.sec;
    const arr = (run.got[st.key] = run.got[st.key] || []);
    // 何セット目の、どちら側で、いくつできたかを1件ずつ残す
    arr.push({ set: st.set, side: st.side || null, v: doneFrom(st, passed) });
    /* タイマーは鳴った数を数えているだけで、体が動いたかは見ていない。
     * 休んでいる間に、実際にできた数へ直せるようにする。 */
    run.ask = { key: st.key, idx: arr.length - 1, name: st.name, unit: st.unit };
  }
  run.i += 1;
  if (run.i >= run.steps.length) { waitLast(); return; }
  openStep();
}

/* 最後のセットには休みが無いので、数を直す間を置いてから終える */
function waitLast() {
  run.waiting = true;
  run.ask = null;             // 終わりは一覧で直す
  clearInterval(runTimer);
  runTimer = null;
  renderRun({ kind: 'end' }, 0);
}

/* 一時停止。残り時間を抱えておき、再開でその分だけ先に延ばす */
function togglePause() {
  if (!run || run.waiting) return;
  if (run.paused) {
    run.endAt = Date.now() + run.paused;
    run.paused = 0;
  } else {
    run.paused = Math.max(0, run.endAt - Date.now());
  }
  run.tick = -1;
  renderRun(run.steps[run.i], Math.ceil(runLeft() / 1000));
}

function runLeft() {
  if (!run) return 0;
  return run.paused ? run.paused : run.endAt - Date.now();
}

/* いまの休みだけ伸ばす・縮める。次のセットの休みは変えない */
function bumpRest(d) {
  if (!run || run.steps[run.i].kind !== 'rest') return;
  if (run.paused) run.paused = Math.max(0, run.paused + d * 1000);
  else run.endAt = Math.max(Date.now(), run.endAt + d * 1000);
  run.tick = -1;
  renderRun(run.steps[run.i], Math.ceil(runLeft() / 1000));
}

function bumpEntry(key, idx, d) {
  const e = run && run.got[key] && run.got[key][idx];
  if (!e) return;
  const ex = exOf(key);
  e.v = Math.max(0, e.v + d * (ex && ex.unit === 'sec' ? 5 : 1));
  // カードから開いたときは、直した数を書きかけにも戻す(やめても消えないように)
  if (run.card === key) setDraft(key, idx, e.v);
  renderAsk();
  // 一覧は作り直さず、その行の数字だけ書き換える(押すたびにボタンが入れ替わらないように)
  const cell = document.querySelector(`[data-run-val="${key}:${idx}"]`);
  if (cell) cell.textContent = e.v + (ex && ex.unit === 'sec' ? '秒' : '回');
  else renderList();
}

function bumpAsk(d) {
  if (run && run.ask) bumpEntry(run.ask.key, run.ask.idx, d);
}

function entryLabel(e) {
  return e.set + 'セット目' + (e.side ? '　' + e.side : '');
}

function renderAsk() {
  const ask = run && run.ask;
  $('#run-ask').hidden = !ask;
  if (!ask) return;
  const e = run.got[ask.key][ask.idx];
  $('#run-ask-name').textContent = ask.name + '　' + entryLabel(e);
  $('#run-ask-val').textContent = e.v + (ask.unit === 'sec' ? '秒' : '回');
}

/* 終わりに、全セットを並べて直せるようにする */
function renderList() {
  const el = $('#run-list');
  if (!el) return;
  if (!run || !run.waiting) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = Object.keys(run.got).map(key => {
    const ex = exOf(key);
    const unit = ex && ex.unit === 'sec' ? '秒' : '回';
    const rows = run.got[key].map((e, i) => `
      <div class="run-row">
        <span class="run-row-name">${escapeHtml(entryLabel(e))}</span>
        <button class="btn small" data-run-bump="${escapeHtml(key)}:${i}:-1">−</button>
        <span class="run-row-val" data-run-val="${escapeHtml(key)}:${i}">${e.v}${unit}</span>
        <button class="btn small" data-run-bump="${escapeHtml(key)}:${i}:1">＋</button>
      </div>`).join('');
    return `<p class="run-row-head">${escapeHtml(ex ? ex.name : key)}</p>${rows}`;
  }).join('');
}

function finishRun() { endRun(true); }
function stopRun() { endRun(false); }

/* keep が false なら何も記録せずに閉じる(「やめる」)。
 * 記録するときは、3セットのうち一番少なかった数を入れる。
 * 全セット目標に届いて初めて目標が上がる、という数え方にそろえるため。 */
function endRun(keep) {
  const got = keep && run ? run.got : {};
  stopRunAnim();
  clearInterval(runTimer);
  runTimer = null;
  keepAwake(false);
  unlockOrientation();
  try { if (audioCtx) audioCtx.close(); } catch (e) {}
  audioCtx = null;
  run = null;
  $('#run').hidden = true;

  let n = 0;
  Object.keys(got).forEach(key => {
    // 0 のセットは「飛ばした」とみなして数えない。記録すると負荷が下がってしまう
    const did = got[key].filter(e => e.v > 0);
    if (doneExToday(key) || !did.length) return;
    recordEx(key, Math.min.apply(null, did.map(e => e.v)), did);
    n += 1;
  });
  renderMenu();
  render();
  toast(n ? n + '種目を記録しました' : 'やめました');
}

/* タイマー画面のお手本。1回ぶんの長さにアニメの1周を合わせ、音と同じ瞬間に始める。
 * 秒で数える種目と、構える間・休みは、そのままの速さで流す */
let runFrame = null, runRaf = 0;
const runDefs = {};

function runDefOf(key) {
  if (!key || !window.Anime || !window.Anime.has(key)) return null;
  if (!(key in runDefs)) {
    const ex = exOf(key);
    runDefs[key] = ex ? window.Anime.make(key, clampLoad(ex, rxOf(key).load)) : null;
  }
  return runDefs[key];
}

function drawRunAnim() {
  if (!run) return;
  const st = run.steps[run.i];
  const show = st && (st.kind === 'work' || st.kind === 'lead');
  const def = show ? runDefOf(st.key) : null;
  const cv = $('#run-cv');
  cv.hidden = !def;
  // 横に倒したとき、お手本を左半分へ置くかどうか
  $('#run').classList.toggle('wide-anim', !!def);
  if (def) {
    const leftMs = Math.max(0, runLeft());
    const elapsed = (st.sec * 1000 - leftMs) / 1000;
    const per = st.unit === 'rep' ? (st.tempo || TEMPO_SEC) : 0;
    const sec = per ? (elapsed % per) / per * def.cycle : elapsed;
    runFrame.draw(def, window.Anime.reduce ? 0 : sec);
  }
  runRaf = requestAnimationFrame(drawRunAnim);
}

function startRunAnim() {
  cancelAnimationFrame(runRaf);
  if (!window.Anime || !window.Anime.Frame) return;
  runFrame = runFrame || new window.Anime.Frame($('#run-cv'));
  drawRunAnim();
}

function stopRunAnim() {
  cancelAnimationFrame(runRaf);
  runRaf = 0;
  $('#run-cv').hidden = true;
  $('#run').classList.remove('wide-anim');
}

function renderRun(st, left) {
  const sec = Math.max(0, left);
  const end = st.kind === 'end';
  $('#run-name').textContent = end ? 'おつかれさま'
    : st.kind === 'work' ? st.name + (st.side ? '　' + st.side : '')
    : st.kind === 'rest' ? '休み' : 'はじめます';
  $('#run-sub').textContent = st.kind === 'work'
    ? st.set + 'セット目　' + st.target + (st.unit === 'sec' ? '秒' : '回') + '　' + st.load
    : '';
  $('#run-num').textContent = end ? '' : sec;
  $('#run-count').textContent = st.kind === 'work' && st.unit === 'rep'
    ? doneFrom(st, st.sec - sec) + ' / ' + st.target + '回'
    : '';
  $('#run-tags').innerHTML = st.kind === 'work' ? tagsHtml(st.key) : '';
  $('#run-next').textContent = !end && st.next ? '次は ' + st.next : '';
  $('#run-skip').textContent = run && run.waiting ? 'おわり' : 'ここまで';
  // 終わりの一覧は縦に長いので、横に倒したときの二列組みから外す
  $('#run').classList.toggle('run-end', end);
  $('#run-rest').hidden = st.kind !== 'rest';
  $('#run-pause').hidden = end;
  $('#run-pause').textContent = run && run.paused ? '再開' : '一時停止';
  renderAsk();
  renderList();
}

function bindRun() {
  $('#run-skip').addEventListener('click', () => {
    if (!run) return;
    if (run.waiting) { finishRun(); return; }
    if (run.paused) { run.endAt = Date.now() + run.paused; run.paused = 0; }
    nextStep(true);
  });
  $('#run-stop').addEventListener('click', () => { if (run) stopRun(); });
  $('#run-ask-minus').addEventListener('click', () => bumpAsk(-1));
  $('#run-ask-plus').addEventListener('click', () => bumpAsk(1));
  $('#run-pause').addEventListener('click', togglePause);
  $('#run-list').addEventListener('click', ev => {
    const b = ev.target.closest('[data-run-bump]');
    if (!b) return;
    const [key, idx, d] = b.dataset.runBump.split(':');
    bumpEntry(key, Number(idx), Number(d));
  });
  $('#run-rest-minus').addEventListener('click', () => bumpRest(-15));
  $('#run-rest-plus').addEventListener('click', () => bumpRest(15));
}

/* ---------- お手本アニメ ---------- */

let demo = null;

function videoUrl(ex) {
  return ex.ref ? ytWatch(ex.ref) : ytSearch(ex.name + ' やり方');
}

/* お手本動画はアプリの中で再生する。YouTube アプリへ飛ばすと戻ってこられないため。
 * 動画が決まっていない種目だけ、YouTube の検索を別のタブで開く。 */
function playDemoVideo() {
  const ex = demo && exOf(demo.key);
  if (!ex) return;
  if (!ex.ref) { window.open(ytSearch(ex.name + ' やり方'), '_blank', 'noopener'); return; }
  $('#demo-video').hidden = true;
  $('#demo-frame').innerHTML = `
    <div class="frame">
      <iframe src="${ytEmbed(ex.ref)}" title="お手本" allow="autoplay; fullscreen; picture-in-picture"
        allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
    </div>`;
}

/* 今の段階の動きを出す。アニメが読めなければ(古いキャッシュなど)動画を開く */
function openDemo(key) {
  const ex = exOf(key);
  if (!ex) return;
  const def = window.Anime ? window.Anime.make(key, clampLoad(ex, rxOf(key).load)) : null;
  if (!def) { window.open(videoUrl(ex), '_blank', 'noopener'); return; }
  closeDemo();
  $('#demo-name').textContent = ex.name;
  $('#demo-load').textContent = loadLabel(key);
  $('#demo-tags').innerHTML = tagsHtml(key);
  $('#demo-video').hidden = false;
  $('#demo-frame').innerHTML = '';
  $('#demo-pts').innerHTML = def.cues.map(c => `<li>${escapeHtml(c.text)}</li>`).join('');
  $('#demo-slow').setAttribute('aria-pressed', 'false');
  $('#demo').hidden = false;
  const items = Array.from($('#demo-pts').children);
  const onFrame = f => {
    if ($('#demo-phase').textContent !== f.label) $('#demo-phase').textContent = f.label;
    items.forEach((li, i) => {
      const on = f.on.indexOf(i) >= 0;
      if (li.classList.contains('on') !== on) li.classList.toggle('on', on);
    });
  };
  // 3D で出せる種目は 3D の人形で。読み込めていない・作れないときは棒人間
  const a3 = window.Anime3D;
  let player = null;
  if (a3 && a3.can(key, clampLoad(ex, rxOf(key).load), def)) {
    try { player = new a3.Player($('#demo-3d'), def, onFrame, key); } catch (e) { player = null; $('#demo-3d').innerHTML = ''; }
  }
  $('#demo-3d').hidden = !player;
  $('#demo-hint').hidden = !player;
  $('#demo-cv').hidden = !!player;
  if (!player) player = new window.Anime.Player($('#demo-cv'), def, onFrame);
  player.key = key;
  demo = player;
  $('#demo-play').textContent = demo.playing ? '止める' : '動かす';
}

function closeDemo() {
  if (demo) demo.stop();
  demo = null;
  $('#demo-frame').innerHTML = '';   // 止めないと音が鳴り続ける
  $('#demo').hidden = true;
}

function bindDemo() {
  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-ex-demo]');
    if (b) openDemo(b.dataset.exDemo);
  });
  $('#demo-close').addEventListener('click', closeDemo);
  $('#demo-video').addEventListener('click', playDemoVideo);
  $('#demo-play').addEventListener('click', () => {
    if (!demo) return;
    demo.playing = !demo.playing;
    $('#demo-play').textContent = demo.playing ? '止める' : '動かす';
  });
  $('#demo-slow').addEventListener('click', () => {
    if (!demo) return;
    demo.speed = demo.speed === 1 ? 0.5 : 1;
    $('#demo-slow').setAttribute('aria-pressed', String(demo.speed !== 1));
  });
}

/* ---------- 起動 ---------- */

load();
fbLoad();
askPersist().then(renderPersist).catch(() => { });
syncLoad();
applyLinkPick();
bind();
bindSync();
bindMenu();
bindRun();
bindDemo();
watchFullscreen();
render();
showTab('menu');   // 開いたらメニューから
renderSync();
syncNow();         // 同期していれば、開いたときに合わせる

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(e => console.warn('SW 登録に失敗', e));
  });
}
