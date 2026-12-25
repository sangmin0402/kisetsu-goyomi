// 日付は 425（4月25日）のような「月×100＋日」で持つ。気象庁の累年値と同じ形。
const doy = v => (Date.UTC(2001, Math.floor(v / 100) - 1, v % 100) - Date.UTC(2001, 0, 1)) / 864e5;
const mod = n => ((n % 365) + 365) % 365;
const jp = v => `${Math.floor(v / 100)}月${v % 100}日`;
const NEAR = 45; // 授業の前後、何日までを一覧に出すか

/** 現象の日 d と授業の期間 [from, to] の前後関係。年をまたいでも近いほうで数える。 */
function relate(d, from, to) {
  const D = doy(d), F = doy(from), T = doy(to);
  if (mod(D - F) <= mod(T - F)) return { k: 'during', n: 0 };
  const before = mod(F - D), after = mod(D - T);
  return before <= after ? { k: 'started', n: before } : { k: 'later', n: after };
}

/** 観測所の記録を、授業の期間に対して3つに分ける。前後が空なら、いちばん近い1件を入れる。 */
function group(values, from, to) {
  const g = { started: [], during: [], later: [] };
  for (const [i, d, sd, sub] of values) {
    const r = relate(d, from, to);
    g[r.k].push({ i, d, sd, sub, n: r.n });
  }
  g.during.sort((a, b) => mod(doy(a.d) - doy(from)) - mod(doy(b.d) - doy(from)));
  for (const k of ['started', 'later']) {
    g[k].sort((a, b) => a.n - b.n);
    const near = g[k].filter(x => x.n <= NEAR);
    g[k] = near.length ? near : g[k].slice(0, 1);
  }
  return g;
}

/** 日付の並びがいちばん大きく空くところで1年を切り、グラフの始まりの日と長さを返す。 */
function arc(dates) {
  const s = [...new Set(dates.map(doy))].sort((a, b) => a - b);
  let gap = -1, start = s[0], end = s[0];
  s.forEach((d, i) => {
    const next = s[(i + 1) % s.length], g = mod(next - d) || 365;
    if (g > gap) { gap = g; start = next; end = d; }
  });
  return { start, length: mod(end - start) };
}

/** 授業の前後45日の中で、始まるものがいちばん多い2週間。同じ数の時期があれば2つまで（1つずつなら授業に近いほうだけ）を、日付の順に返す */
function best(values, from, to) {
  const F = doy(from), len = mod(doy(to) - F);
  const near = values.map(v => ({ d: v[1], a: mod(doy(v[1]) - F + NEAR) - NEAR })).filter(x => x.a <= len + NEAR).sort((x, y) => x.a - y.a);
  const runs = near.map(x => { const run = near.filter(y => y.a >= x.a && y.a < x.a + 14), z = run[run.length - 1]; return { n: run.length, a: x.a, from: x.d, to: z.d, far: Math.max(0, -z.a, x.a - len) }; });
  const most = Math.max(0, ...runs.map(r => r.n)), out = [];
  for (const r of runs.filter(r => r.n === most).sort((x, y) => x.far - y.far)) if (out.length < (most > 1 ? 2 : 1) && out.every(o => Math.abs(o.a - r.a) >= 14)) out.push(r);
  return out.sort((x, y) => x.a - y.a).map(({ a, ...r }) => ({ ...r, side: !r.far ? 'during' : a < 0 ? 'started' : 'later' }));
}

function km(a, b) {
  const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
const nearest = (p, list) => list.reduce((m, s) => { const d = km(p, s); return d < m.d ? { s, d } : m; }, { d: Infinity });

// 年ごとの記録。1年2文字（平年差+182 の36進数）を [年, 平年差] に戻す。
const FIRST = 1953;
const unpack = s => (s.match(/../g) || []).flatMap((c, k) => c === '..' ? [] : [[FIRST + k, parseInt(c, 36) - 182]]);
const addDays = (v, n) => { const t = new Date(Date.UTC(2001, 0, 1 + mod(doy(v) + Math.round(n)))); return (t.getUTCMonth() + 1) * 100 + t.getUTCDate(); };

/** 1990年までの平均と、最近10年ほどの平均の差。年ごとのゆれより大きいか（標準誤差の2倍）も返す。記録が足りなければ null。 */
function shift(rows) {
  const last = rows.length ? rows[rows.length - 1][0] : 0;
  const past = rows.filter(r => r[0] <= 1990), now = rows.filter(r => r[0] > last - 10);
  if (past.length < 10 || now.length < 7 || last < 2015) return null;
  const mean = a => a.reduce((t, r) => t + r[1], 0) / a.length;
  const se2 = (a, m) => a.reduce((t, r) => t + (r[1] - m) ** 2, 0) / (a.length - 1) / a.length;
  const a = mean(past), b = mean(now);
  return { a, b, last, n: Math.round(b) - Math.round(a), sure: Math.abs(b - a) >= 2 * Math.sqrt(se2(past, a) + se2(now, b)) };
}

/** 元号つきの年。おうちの人の子どものころを、覚えている言い方でさがせるように */
const era = y => { const [n, from] = y > 2018 ? ['令和', 2018] : y > 1988 ? ['平成', 1988] : ['昭和', 1925]; return `${n}${y - from === 1 ? '元' : y - from}年`; };

/** その日（日本時間の終わり）の太陽黄経から、七十二候の何番目か（立春の初候が0）を出す */
function kouAt(year, v) {
  const n = Date.UTC(year, Math.floor(v / 100) - 1, v % 100, 15) / 864e5 - 10957.5, r = Math.PI / 180, g = (357.528 + .9856003 * n) * r;
  const sun = 280.46 + .9856474 * n + 1.915 * Math.sin(g) + .02 * Math.sin(2 * g);
  return Math.floor((((sun - 315) % 360) + 360) % 360 / 5);
}

// {季節|きせつ} と書いたところに、ふりがなをつける
const ruby = t => t.replace(/\{(.+?)\|(.+?)\}/g, '<ruby>$1<rt>$2</rt></ruby>');
const plain = t => t.replace(/\{(.+?)\|.+?\}/g, '$1');
// データの中の言葉（単元の名前、見つけ方、本の件名）には、ここのよみでふりがなをつける。4年生から習う字と、小学校で習わない字
const YOMI = { 季節: 'きせつ', 平成: 'へいせい', 令和: 'れいわ', 種類: 'しゅるい', 満開: 'まんかい', 沖縄県: 'おきなわけん', 山吹色: 'やまぶきいろ', 芝生: 'しばふ', 百合: 'ゆり', 芽: 'め', 巣: 'す', 初: 'はじ', 群: 'む', 松: 'まつ', 梅: 'うめ', 椿: 'つばき', 桜: 'さくら', 蛙: 'かえる', 柿: 'かき', 栗: 'くり', 桑: 'くわ', 梨: 'なし', 桃: 'もも', 鷹: 'たか' };
const kana = t => t.replace(new RegExp(Object.keys(YOMI).join('|'), 'g'), w => `<ruby>${w}<rt>${YOMI[w]}</rt></ruby>`);

/** いつもの年の日 d より、何日早いか（−）おそいか（＋） */
const apart = (v, d) => { const n = mod(doy(v) - doy(d)); return n > 182 ? n - 365 : n; };

// 絵巻の高さ：0＝空（鳥・ちょう・とんぼ）、1＝地面（草花・かえる）、間＝木
const SKYWARD = /^(ひばり|うぐいす|つばめ|もず|かっこう|さしば|もんしろちょう|きあげは|あきあかね|しおからとんぼ)$/;
const GROUND = /がえる|とかげ|こおろぎ|ほたる|たんぽぽ|すみれ|しろつめくさ|チューリップ|すいせん|しば|すすき|ひがんばな|やまはぎ|ききょう|ゆり|くさぜみ/;
const height = c => SKYWARD.test(c) ? 0 : GROUND.test(c) ? 1 : .5;

/** 絵を日付の順に置く。空の生き物は上、地面のものは下へ。あきがなければ5日分まで先へずらし、それでもだめなら絵巻を長くする */
function lay(items, size) {
  for (let rows = 4; ; rows++) for (let wide = 2400; wide <= 4200; wide += 200) {
    const ends = Array(rows).fill(0), out = [];
    for (const it of items) {
      let x = Math.min(Math.max(it.at * wide - size / 2, 4), wide - size - 4);
      const near = r => Math.abs(r / (rows - 1) - it.high), free = ends.map((e, r) => r).filter(r => ends[r] <= x).sort((a, b) => near(a) - near(b));
      let row = free[0];
      if (row === undefined) {
        const e = Math.min(...ends); if (e - x > wide / 73 || e > wide - size) break;
        row = ends.indexOf(e); x = e;
      }
      ends[row] = x + size; out.push({ ...it, x, row });
    }
    if (out.length === items.length) return { wide, rows, spots: out };
  }
}

if (typeof document === 'undefined') selfCheck(); else start();

// ---- 画面 --------------------------------------------------------------
function start() {
  const $ = id => document.getElementById(id);
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const { phen, stations, places, plans } = DATA;
  const NORTH = ['北海道', '青森県', '秋田県', '岩手県', '宮城県', '山形県', '福島県'];
  const DOES = { 開花: '花がさく', 満開: '{満開|まんかい}になる', 発芽: '{芽|め}を出す', 黄葉: '葉が黄色くなる', 紅葉: '葉が色づく', 落葉: '葉が落ちる', 初見: 'すがたを見せる', 初鳴: '鳴き始める', 南下初見: '南へわたり始める' };
  const COS = 'https://w3id.org/jp-cos/', TB = 'https://w3id.org/jp-textbook/', DBP = 'http://ja.dbpedia.org/resource/';
  const JMA = 'https://www.data.jma.go.jp/sakura/data/download_ruinenchi.html';
  const MOON = [['睦月', 'むつき'], ['如月', 'きさらぎ'], ['弥生', 'やよい'], ['卯月', 'うづき'], ['皐月', 'さつき'], ['水無月', 'みなづき'], ['文月', 'ふみづき'], ['葉月', 'はづき'], ['長月', 'ながつき'], ['神無月', 'かんなづき'], ['霜月', 'しもつき'], ['師走', 'しわす']];
  const YEAR = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3];
  const phrase = p => p.c + (/^[花葉]/.test(DOES[p.e]) ? 'の' : 'が') + DOES[p.e];
  const say = p => plain(phrase(p));
  const arts = {}, art = p => arts[p.id] || (arts[p.id] = `<svg class="art" viewBox="-52 -52 104 104" aria-hidden="true">${ORIGAMI(p.c, p.e)}</svg>`);
  const name = s => `<ruby>${esc(s.n)}<rt>${s.k}</rt></ruby>`;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const go = el => el.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  const now = new Date(), TODAY = (now.getMonth() + 1) * 100 + now.getDate();
  const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // 見つけた記録は、この端末の中だけに残す
  let found = {};
  try { found = JSON.parse(localStorage.getItem('seasons-found')) || {}; } catch { /* 保存できない環境では、開いている間だけ覚える */ }
  for (const k in found) if (!/^\d{4}-\d\d-\d\d$/.test(found[k])) delete found[k]; // こわれた記録は使わない
  const keep = () => { try { localStorage.setItem('seasons-found', JSON.stringify(found)); } catch { /* 同上 */ } };

  // 選んだ状態は URL の # 以降に入れる。リンクを送れば同じ画面が開く。日付だけは残さず、いつ開いても「きょう」から始める（#date=401 と書いたリンクは、その日で開く）
  const hash = new URLSearchParams(location.hash.slice(1));
  const books = plans.filter(p => p.id !== 'keirin-north');
  const day = +hash.get('date');
  const st = { pref: Object.keys(places).includes(hash.get('pref')) ? hash.get('pref') : '東京都', place: hash.get('place') || '東京', book: books.some(b => b.id === hash.get('book')) ? hash.get('book') : 'tosho', months: {},
    day: day > 100 && jp(addDays(day, 0)) === jp(day) ? day : TODAY, tab: null, phen: null, view: ['sensei', 'ouchi'].includes(hash.get('for')) ? hash.get('for') : '' };
  for (const m of (hash.get('months') || '').matchAll(/(\d+)-(\d+)/g)) if (+m[2] >= 1 && +m[2] <= 12) st.months[m[1]] = +m[2];

  $('pref').innerHTML = Object.keys(places).map(p => `<option>${esc(p)}</option>`).join('');
  $('book').innerHTML = books.map(b => `<option value="${b.id}">${esc(b.publisher)}</option>`).join('');
  $('pref').value = st.pref; $('book').value = st.book;

  const plan = () => plans.find(p => p.id === (st.book === 'keirin' && NORTH.includes(st.pref) ? 'keirin-north' : st.book));
  const place = () => { const [n, lat, lon, alt, k] = places[st.pref].find(p => p[0] === st.place); return { n, lat, lon, alt, k }; };
  const month = m => ({ from: m * 100 + 1, to: m * 100 + new Date(2001, m, 0).getDate(), when: `${m}月` });
  const span = (u, k) => st.months[k] ? month(st.months[k]) : u;
  /** かるたに出す時期：単元をえらんでいれば授業の時期、そうでなければ、こよみの日の前後1週間 */
  const range = () => st.tab === null ? { from: addDays(st.day, -7), to: addDays(st.day, 7) } : span(plan().units[st.tab], st.tab);
  const normal = i => station.v.find(v => v[0] === i);
  /** その生き物をくらべる単元：えらんだ単元か、時期がいちばん近い単元 */
  const unitOf = i => st.tab ?? nearUnit(i);
  const nearUnit = i => plan().units.map((u, k) => { const w = span(u, k); return [relate(normal(i)[1], w.from, w.to).n, k]; }).sort((a, b) => a[0] - b[0])[0][1];

  function fillPlaces() {
    const list = places[st.pref];
    if (!list.some(p => p[0] === st.place)) st.place = (list.find(p => stations.some(s => s.p === st.pref && s.n === p[0])) || list[0])[0];
    $('place').innerHTML = list.map(p => `<option value="${esc(p[0])}">${esc(p[0])}（${esc(p[4])}）</option>`).join('');
    $('place').value = st.place;
  }

  /** こよみの日に、いちばん先に見せるもの：今ごろ始まるもの、2週間前までに始まったもの、次に始まるもの の順 */
  const lead = g => [...g.during].sort((a, b) => Math.abs(apart(a.d, st.day)) - Math.abs(apart(b.d, st.day)))[0] || (g.started[0] && g.started[0].n <= 7 ? g.started[0] : g.later[0] || g.started[0]);

  /** 中身がかわったときだけ、かきなおす。古いタブレットでも、おしたらすぐ動くように */
  const drawn = {}, put = (id, html) => { if (drawn[id] !== html) $(id).innerHTML = drawn[id] = html; };

  let station;
  function render() {
    view();
    const here = place(), near = nearest(here, stations), d = near.d;
    station = near.s;
    if (st.tab !== null && !plan().units[st.tab]) st.tab = null;
    if (st.phen === null || !normal(st.phen)) { const w = range(), g = group(station.v, w.from, w.to); st.phen = (st.tab === null ? lead(g) : g.during[0] || g.later[0] || g.started[0]).i; }
    if (st.view === 'ouchi' && !outing().some(x => x.i === st.phen)) st.phen = outing()[0].i;
    const up = here.alt - station.alt, high = Math.abs(up);
    $('station').innerHTML = ruby(`いちばん近い{観測所|かんそくじょ}「${name(station)}」の{記録|きろく}です<span>（${d < 1 ? '1kmより近く' : `ここから${Math.round(d)}km`}）。</span>`)
      + (high > 300 ? ruby(`町のほうが${Math.round(high)}m${up > 0 ? '高い' : 'ひくい'}ので、春は${up > 0 ? 'おそく' : '早く'}、{紅葉|こうよう}は${up > 0 ? '早く' : 'おそく'}なりそうです。`)
        : d > 50 ? 'はなれているので、町の季節とはずれることがあります。' : '');
    const q = new URLSearchParams({ pref: st.pref, place: st.place, book: st.book, phen: phen[st.phen].id });
    if (st.view) q.set('for', st.view);
    if (st.tab !== null) q.set('unit', st.tab);
    if (Object.keys(st.months).length) q.set('months', Object.entries(st.months).map(m => m.join('-')).join('.'));
    history.replaceState(null, '', '#' + q);
    calendar(); karuta(); detail(); book(); sheet(); scroll(); // 絵巻は、画面の幅をはかるので最後
    if (st.view === 'sensei') teacher();
  }

  // ---- 日めくり ----
  // 月と日をえらぶ欄。<input type="date"> は見る人の端末の言葉で出るので、いつも日本語になるように自分で作る
  const lastDay = m => new Date(now.getFullYear(), m, 0).getDate(), fill = (el, n, unit) => { if (el.length !== n) el.innerHTML = Array.from({ length: n }, (_, k) => `<option value="${k + 1}">${k + 1}${unit}</option>`).join(''); };
  const setDate = (id, v) => { const m = Math.floor(v / 100), a = $(id + '-m'), b = $(id + '-d'); fill(a, 12, '月'); a.value = m; fill(b, lastDay(m), '日'); b.value = v % 100; };
  const getDate = id => { const m = +$(id + '-m').value; return m * 100 + Math.min($(id + '-d').value, lastDay(m)); };
  document.addEventListener('change', e => { const id = /^(cal|found)-[md]$/.exec(e.target.id)?.[1]; if (!id) return; const v = getDate(id); if (id === 'cal') turn(v); else setDate(id, v); });
  function calendar() {
    const m = Math.floor(st.day / 100), y = now.getFullYear(), k = kouAt(y, st.day), [kou, yomi, mean] = DATA.kou[k], sekki = DATA.sekki[Math.floor(k / 3)];
    const week = new Date(y, m - 1, st.day % 100).getDay();
    const season = Math.floor(m % 12 / 3); document.documentElement.dataset.season = ['winter', 'spring', 'summer', 'autumn'][season];
    put('hills', cover(season)); setDate('cal', st.day);
    $('day').innerHTML = `<p class="moon"><b>${m}月</b>${ruby(`{${MOON[m - 1].join('|')}}`)}</p><p class="num w${week}">${st.day % 100}</p><p class="week w${week}">${'日月火水木金土'[week]}曜日</p>`
      + `<div class="kou"><p class="yomi">${esc(yomi)}</p><p class="kanji">${esc(kou)}</p></div><p class="mean">${ruby(`{${sekki.join('|')}}`)}のころ<br><b>${kana(mean)}</b></p>`;
    $('today').hidden = st.day === TODAY;
    for (const b of document.querySelectorAll('[data-jump]')) b.setAttribute('aria-pressed', b.dataset.jump === document.documentElement.dataset.season);

    const g = group(station.v, addDays(st.day, -7), addDays(st.day, 7)), x = lead(g), p = phen[x.i], n = apart(x.d, st.day), next = g.later.find(y => y !== x);
    $('hello').innerHTML = `<button type="button" data-phen="${x.i}" aria-label="${esc(say(p))}のかるたを見る">${art(p)}</button><p>${esc(st.day === TODAY ? 'きょう' : jp(st.day))}の${name(station)}では<br><strong>${ruby(phrase(p))}</strong>`
      + (g.during.includes(x) ? 'のは<br>ちょうど<em>今ごろ</em>' : n > 0 ? `まで<br>あと<em>${n}</em>日` : `ころを<br><em>${-n}</em>日すぎました<br>${n < -14 ? '今は、どうなっているかな？' : 'まだ見られるかな？'}`) + '</p>';
    $('start').textContent = g.during.includes(x) || n < 0 ? 'さがしに行こう' : '次に始まるものを見よう';
    $('soon').innerHTML = next ? `<button type="button" data-phen="${next.i}">${art(phen[next.i])}<span>次は、${ruby(phrase(phen[next.i]))}まで <b>あと${apart(next.d, st.day)}日</b></span></button>` : '';
  }

  // ---- 絵巻：1月から12月へ、左から右へ。季節ごとに、空と山と木をかきわける ----
  // 季節、始まりの日、空（上から下）、遠い山（上から下）、木の3色、地面（奥と手前）
  const SCENE = [
    ['冬', 101, ['#98b5de', '#f1f6fc'], ['#ffffff', '#ffffff', '#b4c9e5', '#c9d8ec', '#e4ecf6'], ['#ffffff', '#eff5fb', '#d9e5f3'], ['#e6eef8', '#ffffff']],
    ['春', 301, ['#f9b4c8', '#fff5ee'], ['#bcaadb', '#dfc9e4', '#fbe6ec'], ['#f9a6bf', '#fdc9d7', '#f18cab'], ['#c3e39c', '#93cd77']],
    ['夏', 601, ['#37a3de', '#dcf3fb'], ['#2f7fa6', '#6fb6c6', '#c2e7ea'], ['#2c9160', '#4dad72', '#1f7850'], ['#83cc80', '#4fae69']],
    ['秋', 901, ['#f1893a', '#ffecc4'], ['#a9637f', '#d79a93', '#f8dcb8'], ['#d8452d', '#ee8130', '#f6bd45'], ['#f0c965', '#dca042']],
  ];
  const f = n => +n.toFixed(1);
  /** すそのが広がる山。x：頂上の位置、a・b：左右のすその */
  const peak = (x, base, h, a, b) => `<path d="M${f(x - a)} ${base}C${f(x - a * .45)} ${f(base - h * .16)} ${f(x - a * .22)} ${f(base - h)} ${f(x)} ${f(base - h)}S${f(x + b * .45)} ${f(base - h * .16)} ${f(x + b)} ${base}Z"/>`;
  const rnd = n => { const x = Math.sin(n * 78.233) * 43758.5453; return x - Math.floor(x); }; // いつも同じならびになる、ばらつき
  function paint(wide, tall) {
    const list = n => Array.from({ length: n }, (_, i) => i), cut = [...SCENE.map(s => doy(s[1])), doy(1201), 365].map(d => f(d / 365 * wide));
    const fade = (id, colors) => `<linearGradient id="${id}" x2="0" y2="1">${colors.map((c, i) => `<stop offset="${f(i / (colors.length - 1))}" stop-color="${c}"/>`).join('')}</linearGradient>`;
    // 木は丸をかさねて森にし、季節ごとに1つかいて、大きさをかえて使う
    const forest = (colors, k) => `<g id="mori${k}">${list(4).flatMap(row => list(13 - row).map(i => { const x = (i - (12 - row) / 2) * 17 + 7 * rnd(i + row * 20 + k), y = (row * 17 - 66) * (1 - (x / 118) ** 2); return `<circle cx="${f(x)}" cy="${f(y)}" r="${f(11 + 6 * rnd(i * 3 + row + k * 9))}" fill="${colors[Math.floor(rnd(i * 5 + row * 7 + k) * 3)]}"/>`; })).join('')}</g>`;
    const scene = ([name, , , , , [back, front]], k, part) => {
      const lap = part ? 30 : 0, w = cut[part + 1] - cut[part] + lap + 30, seed = part * 37 + 5; // 前の季節に少しかさねて、とけこませる
      const peaks = (step, low, high, s) => list(Math.ceil(w / step) + 1).map(n => { const r = rnd(s + n), x = (n + r * .5 - .25) * step, h = low + (high - low) * rnd(s * 2 + n), a = h * (.7 + .35 * r), b = h * (1.05 - .35 * r); return peak(x, tall, h, a, b); }).join('');
      const trees = list(Math.ceil(w / 165) + 1).map(n => { const r = rnd(seed + n * 3), z = .85 + .5 * rnd(seed + n * 7); return `<use href="#mori${k}" transform="translate(${f((n + r * .5 - .1) * 165)} ${tall - 22})scale(${f(r > .5 ? z : -z)} ${f(z)})"/>`; }).join('');
      const fall = name === '夏' ? '' : list(Math.round(w / (name === '秋' ? 38 : 11))).map(n => { const x = f(rnd(seed + n) * w), y = f(66 + rnd(seed + n + 400) * (tall - 190));
        return name === '冬' ? `<circle cx="${x}" cy="${y}" r="${f(1.5 + 2.3 * rnd(n + 50))}" fill="#fff"/>` : `<path d="M0 0C3-5 10-4 10 2C6 6 1 5 0 0Z" fill="${name === '春' ? '#fff' : '#d8452d'}" opacity=".85" transform="translate(${x} ${y})rotate(${f(rnd(n + 800) * 360)})"/>`; }).join('');
      const own = name === '夏' ? `<g fill="#fff">${[[0, 0, 40], [48, -34, 52], [110, -52, 60], [172, -22, 48], [222, 6, 34], [-34, 16, 28]].map(([x, y, r]) => `<circle cx="${f(w * .64 + x)}" cy="${tall - 166 + y}" r="${r}"/>`).join('')}</g>` : name === '秋' ? `<circle cx="${f(w * .2)}" cy="${f(tall * .3)}" r="42" fill="#fff6d6"/>` : '';
      return `<svg x="${cut[part] - lap}" width="${w}" height="${tall}"><g${part ? ' mask="url(#toke)"' : ''}><rect width="100%" height="100%" fill="url(#sora${k})"/><text x="${f(w * (name === '秋' ? .56 : .5))}" y="${f(tall * .52)}">${name}</text>
        <g fill="url(#yama${k})"><g opacity=".6">${peaks(150, 190, 285, seed)}</g>${own}${peaks(125, 120, 205, seed + 9)}</g><rect y="${tall - 170}" width="100%" height="150" fill="url(#kasumi)"/>${trees}
        <path d="M0 ${tall - 38}Q${f(w * .25)} ${tall - 58} ${f(w * .5)} ${tall - 40}T${w} ${tall - 38}V${tall}H0Z" fill="${back}"/><path d="M0 ${tall - 10}Q${f(w * .3)} ${tall - 32} ${f(w * .6)} ${tall - 16}T${w} ${tall - 10}V${tall}H0Z" fill="${front}"/>${fall}</g></svg>`;
    };
    // 季節のさかいめは、絵巻と同じように、かすみで場面を分ける
    const mist = cut.slice(1, 5).map((x, k) => `<rect x="${x - 70}" width="140" height="${tall}" fill="url(#sakai)"/><g fill="#fff" opacity=".85">${[[-120, 84, 170], [-60, 102, 180], [-110, 236, 150], [-30, 254, 130]].map(([dx, y, w]) => `<rect x="${f(x + dx)}" y="${y + k % 2 * 34}" width="${w}" height="18" rx="9"/>`).join('')}</g>`).join('');
    return `<svg class="paint" width="${wide}" height="${tall}" aria-hidden="true"><defs>${SCENE.map((s, k) => fade('sora' + k, s[2]) + fade('yama' + k, s[3]) + forest(s[4], k)).join('')}
      <linearGradient id="kasumi" x2="0" y2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".7"/></linearGradient><linearGradient id="sakai">${[0, .06, .24, .5, .24, .06, 0].map((o, i) => `<stop offset="${i / 6}" stop-color="#fff" stop-opacity="${o}"/>`).join('')}</linearGradient>
      <linearGradient id="toke0" gradientUnits="userSpaceOnUse" x2="60"><stop/><stop offset="1" stop-color="#fff"/></linearGradient><mask id="toke" maskUnits="userSpaceOnUse" x="0" y="0" width="${wide}" height="${tall}"><rect width="${wide}" height="${tall}" fill="url(#toke0)"/></mask>
      <linearGradient id="kin" x2="0" y2="1"><stop stop-color="#fbeab8"/><stop offset="1" stop-color="#e2b04c"/></linearGradient></defs>
      ${list(5).map(part => scene(SCENE[part % 4], part % 4, part)).join('')}${mist}</svg>`;
  }
  /** 表紙の山と森。絵巻と同じ絵を、こよみの日の季節の色で使う */
  const cover = k => `<g fill="url(#yama${k})"><g opacity=".6">${peak(120, 420, 215, 190, 250)}${peak(1085, 420, 225, 210, 250)}</g>${peak(-10, 420, 150, 130, 150)}${peak(285, 420, 135, 130, 150)}${peak(905, 420, 130, 120, 150)}${peak(1290, 420, 170, 160, 190)}</g>`
    + [[30, 1.15], [215, -.95], [400, 1.1], [585, -1], [760, 1.2], [930, -1.05], [1110, 1.35], [1290, -1.1], [1440, 1.2]].map(([x, z]) => `<use href="#mori${k}" transform="translate(${x} 396)scale(${z} ${Math.abs(z)})"/>`).join('')
    + `<path d="M0 384Q360 360 720 380T1440 384V420H0Z" fill="${SCENE[k][5][0]}"/><path d="M0 406Q400 384 820 402T1440 406V420H0Z" fill="${SCENE[k][5][1]}"/>`;
  const SHORT = { 開花: '花がさく', 満開: 'まんかい', 発芽: 'めが出る', 黄葉: '黄色い葉', 紅葉: '赤い葉', 落葉: '落ち葉' };
  /** 絵の下の名前。長い名前は言葉の切れめで2行にし、同じ生き物が何度も出るときは何の日かをそえる */
  const label = (p, many) => (p.c.length > 5 ? p.c.replace(/^(しだれ|ひがん|えんま|にほん|チュー|.{4})/, '$1<br>') : p.c)
    + (many && SHORT[p.e] ? `${p.c.length > 5 ? ' ' : '<br>'}<small>${SHORT[p.e]}</small>` : '');
  /** 教科書の時期を示す、屏風絵のような金の雲（源氏雲）。幅に合わせて、だんだんに細くなる */
  const cloud = w => { const l = Math.max(w * .1, 23), r = Math.min(w * .87, w - 23), l2 = Math.max(w * .36, l + 20), r2 = Math.min(w * .72, r - 20);
    return `M1 0H${w - 1}V16a16 16 0 0 1-16 16H${r + 6}a6 6 0 0 0-6 6a12 12 0 0 1-12 12H${r2 + 6}a6 6 0 0 0-6 6a8 8 0 0 1-8 8H${l2 + 8}a8 8 0 0 1-8-8a6 6 0 0 0-6-6H${l + 12}a12 12 0 0 1-12-12a6 6 0 0 0-6-6H17A16 16 0 0 1 1 16Z`; };
  let shown; // 絵巻を自動で動かした日
  function scroll() {
    const size = 72, high = 86, at = v => doy(v) / 365, times = c => station.v.filter(v => phen[v[0]].c === c).length;
    const { wide, rows, spots } = lay(station.v.map(([i, d]) => ({ i, d, at: at(d), high: height(phen[i].c) })).sort((a, b) => a.at - b.at), size);
    const tall = rows * high + 122, here = at(st.day) * wide, box = $('emaki'), from = m => m > 12 ? wide : at(m * 100 + 1) * wide;
    put('emaki', `<div class="roll" style="width:${wide + 44}px;height:${tall + 34}px">${paint(wide, tall)}`
      + plan().units.map((u, k) => [span(u, k), k, u.name.match(/^(.*[①-⑨])?(.*)$/)]).sort((x, y) => x[0].from - y[0].from).map(([w, k, [, no, title]]) => { const a = at(w.from) * wide, b = (doy(w.to) - doy(w.from) + 1) / 365 * wide, c = Math.max(b, 140); return `<button type="button" class="kumo" data-tab="${k}" style="left:${a + (b - c) / 2}px;width:${c}px"><svg width="${c}" height="66" aria-hidden="true"><path d="${cloud(c)}"/></svg><b><small>教科書${no ? `　${kana(esc(no))}` : ''}</small>${kana(esc(title))}</b></button><i class="obi" style="left:${a}px;width:${b}px"></i>`; }).join('')
      + '<div class="now"><b></b></div>'
      + spots.map(s => `<button type="button" tabindex="-1" class="spot" data-phen="${s.i}" style="left:${s.x}px;top:${66 + s.row * high}px" title="${esc(say(phen[s.i]))}日　${jp(s.d)}ごろ">${art(phen[s.i])}<span>${label(phen[s.i], times(phen[s.i].c) > 1)}</span></button>`).join('')
      + `<ol>${Array.from({ length: 12 }, (_, k) => `<li class="${['winter', 'spring', 'summer', 'autumn'][Math.floor((k + 1) % 12 / 3)]}" style="left:${from(k + 1)}px;width:${from(k + 2) - from(k + 1)}px"><button type="button" data-month="${k + 1}">${k + 1}月</button></li>`).join('')}</ol></div>`);
    const line = box.querySelector('.now'), flag = line.firstChild; line.style.left = here + 'px'; flag.style.left = Math.min(Math.max(-41, -14 - here), wide - 66 - here) + 'px'; flag.textContent = st.day === TODAY ? 'きょう' : jp(st.day);
    for (const b of box.querySelectorAll('.kumo')) b.setAttribute('aria-pressed', +b.dataset.tab === st.tab && st.tab !== null);
    for (const b of box.querySelectorAll('.spot')) b.classList.toggle('on', +b.dataset.phen === st.phen);
    const key = st.day + st.place;
    if (shown !== key && box.clientWidth) { shown = key; box.scrollLeft = 22 + here - box.clientWidth / 2; }
    edge();
  }
  /** はしまで来たら、その向きの矢印を消す */
  const pages = document.querySelectorAll('[data-page]'), edge = () => { const e = $('emaki'); for (const b of pages) b.style.visibility = (b.dataset.page < 0 ? e.scrollLeft < 8 : e.scrollLeft + e.clientWidth > e.scrollWidth - 8) ? 'hidden' : ''; };
  for (const b of pages) b.onclick = () => $('emaki').scrollBy({ left: b.dataset.page * $('emaki').clientWidth * .7, behavior: calm ? 'auto' : 'smooth' });
  $('emaki').onscroll = edge; addEventListener('resize', edge);

  // ---- かるた ----
  const stamp = '<svg class="stamp" viewBox="-52 -52 104 104" aria-hidden="true"><path d="M0 -46C14 -52 26 -40 23 -27C36 -31 49 -20 46 -7C44 4 34 10 26 9C36 18 36 34 25 40C14 46 3 40 0 30C-3 40 -14 46 -25 40C-36 34 -36 18 -26 9C-34 10 -44 4 -46 -7C-49 -20 -36 -31 -23 -27C-26 -40 -14 -52 0 -46Z"/><text y="-3">見つけ</text><text y="17">ました</text></svg>';
  function karuta() {
    const w = range(), g = group(station.v, w.from, w.to), daily = st.tab === null;
    const heads = daily ? [['during', 'ちょうど今ごろ'], ['started', '少し前に始まった'], ['later', 'もうすぐ']] : [['started', '{授業|じゅぎょう}の前'], ['during', '{授業|じゅぎょう}のころ'], ['later', '{授業|じゅぎょう}のあと']];
    $('tabs').innerHTML = `<button type="button" data-tab="" aria-pressed="${daily}">${st.day === TODAY ? 'きょう' : jp(st.day)}のころ</button>`
      + plan().units.map((u, k) => `<button type="button" data-tab="${k}" aria-pressed="${st.tab === k}"><small>教科書 ${esc(span(u, k).when)}</small>${kana(esc(u.name))}</button>`).join('');
    const card = x => {
      const p = phen[x.i], n = apart(x.d, st.day);
      return `<li><button type="button" class="card" data-phen="${x.i}"><b class="kana">${p.c[0]}</b><span class="verse${p.c.length > 6 || plain(DOES[p.e]).length > 7 ? ' long' : ''}"><span>${p.c}${/^[花葉]/.test(DOES[p.e]) ? 'の' : 'が'}</span><span>${ruby(DOES[p.e])}</span></span>${art(p)}`
        + `<span class="date">${jp(x.d)}ごろ</span>${daily && x.n && n > 0 ? `<span class="left">あと${n}日</span>` : ''}${found[p.id] ? stamp : ''}</button></li>`;
    };
    put('cards', heads.filter(([k]) => g[k].length || !daily && k === 'during').map(([k, t]) => `<section class="${k}"><h3>${ruby(t)}</h3>${g[k].length ? `<ul>${g[k].map(card).join('')}</ul>` : '<p class="none">この町では、この時期に始まるものはありません。前とあとのかるたを見てみましょう。</p>'}</section>`).join(''));
    for (const b of $('cards').querySelectorAll('.card')) b.setAttribute('aria-pressed', +b.dataset.phen === st.phen);
    $('tab-note').innerHTML = daily ? '' : ruby(`${kana(esc(plan().units[st.tab].name))}は、教科書 ${esc(plan().units[st.tab].pages)}ページ。{授業|じゅぎょう}の時期は会社の計画の{例|れい}で、学校によってちがいます。`);
  }

  // ---- えらんだ1まい ----
  const relation = (d, u, w) => {
    const r = relate(d, w.from, w.to);
    return { during: `教科書で「${kana(esc(u.name))}」を学ぶ<mark>${w.when}</mark>に、ちょうど始まります。`, started: `教科書で「${kana(esc(u.name))}」を学ぶ<mark>${w.when}</mark>より、<b>${r.n}日</b>早く始まります。`, later: `教科書で「${kana(esc(u.name))}」を学ぶ<mark>${w.when}</mark>が終わって、<b>${r.n}日</b>たってから始まります。` }[r.k];
  };
  function detail() {
    const p = phen[st.phen], v = normal(st.phen), k = unitOf(st.phen), u = plan().units[k], w = span(u, k), f = found[p.id];
    $('pick').innerHTML = `<b class="kana">${p.c[0]}</b>${art(p)}${f ? stamp : ''}`;
    $('what').innerHTML = ruby(phrase(p));
    $('when').innerHTML = `${name(station)}では、いつもの年は<em>${jp(v[1])}ごろ</em>${v[2] ? `<small>年によって、前後${v[2]}日くらいちがいます。</small>` : ''}`;
    $('hint').innerHTML = kana(p.hint);
    $('relation').innerHTML = relation(v[1], u, w);
    let old = '';
    if (p.kou !== undefined) { // むかしのこよみの日と、町の日をくらべる
      const [kou, yomi] = DATA.kou[p.kou], y = now.getFullYear(); let d = 101; while (kouAt(y, d) !== p.kou || kouAt(y, addDays(d, -1)) === p.kou) d = addDays(d, 1);
      const n = apart(v[1], d);
      old = `むかしのこよみ「七十二{候|こう}」では「<ruby>${kou}<rt>${yomi.replaceAll(' ', '')}</rt></ruby>」が${jp(d)}ごろから。${name(station)}は${Math.abs(n) < 5 ? 'だいたい同じころです。' : `それより${Math.abs(n)}日${n > 0 ? 'おそい' : '早い'}です。`}`;
    }
    $('old').innerHTML = ruby(old); $('old').hidden = !old;
    $('found').innerHTML = f ? foundSaid(f, v[1]) + '<button type="button" id="undo" class="plain">とりけす</button>'
      : '<span class="ymd">見つけた日<select id="found-m" aria-label="見つけた月"></select><select id="found-d" aria-label="見つけた日"></select></span><button type="button" id="mark">見つけた！</button>';
    if (!f) setDate('found', TODAY);
    $('lib').innerHTML = p.book ? `<a href="https://ndlsearch.ndl.go.jp/search?cs=bib&f-ndla_sh=${p.book[0]}">「${kana(esc(p.book[1]))}」の本をさがす（国立国会図書館）</a>` : '';
    japan(); family();
  }
  const foundSaid = (f, d) => { const [y, m, dd] = f.split('-').map(Number), n = apart(m * 100 + dd, d); return `<p><b>${y}年${m}月${dd}日</b>に見つけました。${n ? `いつもの年の日より<b>${Math.abs(n)}日${n < 0 ? '早い' : 'あと'}</b>です。` : 'いつもの年と、ぴったり同じ日です。'}</p>`; };

  // ---- 日本地図：アメダスの地点をならべて、日本の形をつくる ----
  const K = 33, spot = s => s.lat < 29.9 ? [(s.lon - 122.8) * .88 * 21 + 14, (29.2 - s.lat) * 23 + 16] : [(s.lon - 128.4) * .8 * K + 14, (45.7 - s.lat) * K + 8];
  $('land').innerHTML = Object.values(places).flat().map(([, lat, lon]) => { const [x, y] = spot({ lat, lon }); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${lat < 29.9 ? 3 : 5}"/>`; }).join('');
  let front, timer, few, way, fresh; // fresh：まだ動かしていない（はじめの日から動かす）。 few：見ている所が少なくて、南からか北からかを言えない。way：地図の問いの答え
  function japan() {
    stop();
    const p = phen[st.phen], all = stations.map(s => ({ s, v: s.v.find(v => v[0] === st.phen) })).filter(a => a.v), same = all.filter(a => a.v.length < 4);
    const { start, length } = arc(all.map(a => a.v[1])), pos = v => mod(doy(v) - start);
    $('cur').innerHTML = ORIGAMI(p.c, p.e);
    $('marks').innerHTML = all.map(({ s, v }) => { const [x, y] = spot(s); return `<g class="${same.some(a => a.s === s) ? '' : 'sub'}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><title>${esc(s.n)} ${jp(v[1])}ごろ</title><circle r="3.5"/><use href="#cur" x="-13" y="-13" width="26" height="26"/></g>`; }).join('');
    const [mx, my] = spot(station), left = mx > 330;
    $('me').innerHTML = `<circle cx="${mx}" cy="${my}" r="16"/><text x="${mx + (left ? -21 : 21)}" y="${my + 5}" text-anchor="${left ? 'end' : 'start'}">${esc(station.n)}</text>`;
    front = { start, length, at: all.map(a => pos(a.v[1])) };
    $('slide').max = length; $('slide').value = pos(normal(st.phen)[1]); fresh = true;
    $('map-title').innerHTML = `${ruby(phrase(p))}のは、どこから？`;
    const mine = same.find(a => a.s === station), rank = mine && same.filter(a => pos(a.v[1]) < pos(mine.v[1])).length + 1;
    $('rank').innerHTML = mine && same.length > 1 ? `${name(station)}は、日本の${same.length}か所の中で<b>早いほうから${rank}番目</b>です。` : mine ? '' : ruby(`${name(station)}は、ほかの多くの所とちがう{種類|しゅるい}を見ています。`);
    // 北にある所ほどおそいか早いか（日付と緯度の相関）
    const n = same.length, avg = f => same.reduce((t, a) => t + f(a), 0) / n, la = avg(a => a.s.lat), da = avg(a => pos(a.v[1]));
    const r = avg(a => (a.s.lat - la) * (pos(a.v[1]) - da)) / Math.sqrt(avg(a => (a.s.lat - la) ** 2) * avg(a => (pos(a.v[1]) - da) ** 2));
    few = n < 8;
    way = few ? `見ている所が${n}か所と少ないので、進む向きはわかりません。` : r > .5 ? 'だいたい<b>南から北へ</b>進みます。あたたかい所ほど、早く始まっています。' : r < -.5 ? 'だいたい<b>北から南へ</b>進みます。早くすずしくなる所ほど、早く始まっています。' : '南北のはっきりした{順番|じゅんばん}はありません。ほかに何が{関係|かんけい}しているのでしょう。';
    $('answer').innerHTML = ruby(way);
    $('map-note').innerHTML = same.length < all.length ? ruby('うすい絵は、ちがう{種類|しゅるい}を見ている所です。') : '';
    $('quiz').open = false;
    tick();
  }
  function tick() {
    const t = +$('slide').value;
    [...$('marks').children].forEach((g, i) => g.classList.toggle('on', front.at[i] <= t));
    $('map-day').textContent = jp(addDays(101, front.start + t));
    $('map-count').textContent = `始まった所 ${front.at.filter(a => a <= t).length} / ${front.at.length}`;
  }
  function stop() { clearInterval(timer); timer = null; $('play').innerHTML = ruby('▶ {季節|きせつ}をすすめる'); }
  $('play').onclick = () => {
    if (timer) return stop();
    const s = $('slide'); if (fresh || +s.value >= +s.max) s.value = 0;
    fresh = false; tick();
    $('play').textContent = '■ とめる';
    timer = setInterval(() => { s.value = +s.value + Math.max(1, Math.round(front.length / 90)); tick(); if (+s.value >= +s.max) stop(); }, 70);
  };
  $('slide').oninput = () => { fresh = false; stop(); tick(); };

  // ---- むかしと今 ----
  const LAST = Math.max(...stations.flatMap(s => Object.values(s.y).map(y => FIRST + y.length / 2 - 1)));
  let past;
  function family() {
    const p = phen[st.phen], d = normal(st.phen)[1], sh = shift(past = unpack(station.y[st.phen])), k = unitOf(st.phen), w = span(plan().units[k], k), last = past[past.length - 1][0];
    const mean = (a, b) => { const r = past.filter(x => x[0] >= a && x[0] <= b); return r.length > 4 ? addDays(d, r.reduce((t, x) => t + x[1], 0) / r.length) : null; };
    $('ages').innerHTML = [['50年くらい前', 1971, 1980], ['30年くらい前', 1991, 2000], [last > 2023 ? 'さいきん' : `${last}年まで`, last - 9, last]].map(([t, a, b]) => { const v = mean(a, b); return `<li><p>${t}</p><b>${v ? `${Math.floor(v / 100)}<small>月</small>${v % 100}<small>日</small>` : '<small>{記録|きろく}が少ない</small>'}</b><span>${a}〜${b}年の{平均|へいきん}</span></li>`; }).map(ruby).join('');
    const was = sh && relate(addDays(d, sh.a), w.from, w.to).k, is = sh && relate(addDays(d, sh.b), w.from, w.to).k;
    const moved = was === is ? '' : was === 'during' ? `教科書の${w.when}のころに始まっていたのが、今は${is === 'started' ? '前' : 'あと'}になりました。` : is === 'during' ? `今は、教科書の${w.when}のころに始まります。` : '';
    $('then').innerHTML = ruby(!sh ? 'むかしとくらべるには、{記録|きろく}のある年が足りません。'
      : sh.sure ? `1990年までの{平均|へいきん}とくらべると、${sh.last - 9}〜${sh.last}年は<b>${Math.abs(sh.n)}日${sh.n > 0 ? 'おそく' : '早く'}</b>なっています。${moved}`
        : `1990年までと${sh.last - 9}〜${sh.last}年の{平均|へいきん}のちがいは${Math.abs(sh.n)}日。年によるちがいのほうが大きいので、はっきりかわったとはいえません。`);
    const old = +$('born').value || 1996; // はじめは30年前
    $('born').innerHTML = past.map(([y]) => `<option value="${y}">${era(y)}（${y}年）</option>`).reverse().join('');
    $('born').value = past.reduce((m, x) => Math.abs(x[0] - old) < Math.abs(m - old) ? x[0] : m, past[0][0]);
    draw($('years'), true); born();
  }
  function born() {
    const y = +$('born').value, x = past.find(a => a[0] === y), d = normal(st.phen)[1];
    $('born-said').innerHTML = x ? `${kana(era(y))}は<b>${jp(addDays(d, x[1]))}</b>。${ruby(`いつもの年（1991〜2020年の{平均|へいきん}）`)}${x[1] ? `より<b>${Math.abs(x[1])}日${x[1] < 0 ? '早い' : 'おそい'}</b>年でした。` : 'と同じ日でした。'}` : '';
    for (const c of $('years').querySelectorAll('[data-year]')) c.classList.toggle('hot', +c.dataset.year === y);
    if (st.view === 'ouchi') home();
  }
  $('born').onchange = born;

  // ---- 点のグラフ：横が日付。縦は「緯度（北が上）」か「年（古いほうが上）」 ----
  const W = 480, H = 330, L = 54, R = 14, T = 34, B = 28;
  function draw(svg, years) {
    const i = st.phen, k = unitOf(i), w = span(plan().units[k], k), my = normal(i), rows = unpack(station.y[i]), sh = shift(rows);
    const y = lat => T + (45.6 - lat) / (45.6 - 24) * (H - T - B), yy = a => T + 8 + (a - FIRST) / (LAST - FIRST) * (H - T - B - 16);
    const points = years ? rows.map(([a, n]) => ({ v: addDays(my[1], n), y: yy(a), year: a, text: `${era(a)}（${a}年）は ${jp(addDays(my[1], n))}` }))
      : stations.flatMap(s => { const v = s.v.find(v => v[0] === i); return v ? [{ v: v[1], y: y(s.lat), sub: v.length > 3, text: `${s.n}（${s.p}） ${jp(v[1])}ごろ${v.length > 3 ? `・${v[3] || '別の種'}` : ''}` }] : []; });
    const range = arc([w.from, w.to, ...points.map(q => q.v)]);
    // 月の始まりから月の終わりまでに広げる
    const day = new Date(Date.UTC(2001, 0, 1 + range.start)), lead = day.getUTCDate() - 1, x0 = mod(range.start - lead), ends = new Date(Date.UTC(2001, 0, 1 + range.start + range.length));
    const tail = new Date(Date.UTC(ends.getUTCFullYear(), ends.getUTCMonth() + 1, 0)).getUTCDate() - ends.getUTCDate(), days = Math.min(365, range.length + lead + tail + 1);
    const x = v => L + mod(doy(v) - x0) / days * (W - L - R);
    let s = '';
    for (let n = 0, m = day.getUTCMonth(); n < 12; n++) {
      const v = ((m + n) % 12 + 1) * 100 + 1, next = ((m + n + 1) % 12 + 1) * 100 + 1, from = mod(doy(v) - x0);
      if (n && (from === 0 || from >= days)) break;
      const x1 = x(v), x2 = mod(doy(next) - x0) === 0 || mod(doy(next) - x0) >= days ? W - R : x(next);
      s += `${n ? `<line x1="${x1}" x2="${x1}" y1="${T}" y2="${H - B}"/>` : ''}<text x="${(x1 + x2) / 2}" y="${H - 8}" text-anchor="middle">${Math.floor(v / 100)}月</text>`;
    }
    const bx = x(w.from), bw = Math.max(3, x(w.to) - bx + (W - L - R) / days);
    s = `<rect class="band" x="${bx}" y="${T}" width="${bw}" height="${H - T - B}"/><text class="band-label" x="${Math.min(W - R - 40, Math.max(L + 40, bx + bw / 2))}" y="${T - 12}" text-anchor="middle">教科書 ${w.when}</text>` + s;
    const level = (at, t) => `<line class="lat" x1="${L}" x2="${W - R}" y1="${at}" y2="${at}"/><text x="${L - 8}" y="${at + 4}" text-anchor="end">${t}</text>`;
    if (years) for (let a = 1960; a <= LAST; a += 20) s += level(yy(a), `${a}年`);
    else for (const n of ['札幌', '仙台', '東京', '鹿児島', '那覇']) s += level(y(stations.find(q => q.n === n).lat), n);
    const label = (v, ty, words) => { const tx = x(v), left = tx > W - 150; return `<text class="mine-label" x="${tx + (left ? -13 : 13)}" y="${ty}" text-anchor="${left ? 'end' : 'start'}">${words}</text>`; };
    s += points.map(q => `<circle class="dot${q.sub ? ' sub' : ''}" cx="${x(q.v).toFixed(1)}" cy="${q.y.toFixed(1)}" r="${years ? 3.8 : 4.6}"${q.year ? ` data-year="${q.year}"` : ''}/>`).join('');
    if (!years) s += `<circle class="mine" cx="${x(my[1])}" cy="${y(station.lat)}" r="8.5"/>${label(my[1], y(station.lat) + 5, `${station.n} ${jp(my[1])}`)}`;
    else if (sh) for (const [m, a, b] of [[sh.a, rows[0][0], rows.filter(q => q[0] <= 1990).pop()[0]], [sh.b, sh.last - 9, sh.last]]) s += `<line class="mean" x1="${x(addDays(my[1], m))}" x2="${x(addDays(my[1], m))}" y1="${yy(a) - 5}" y2="${yy(b) + 5}"/>${label(addDays(my[1], m), (yy(a) + yy(b)) / 2 + 5, `へいきん ${jp(addDays(my[1], m))}`)}`;
    svg.innerHTML = s;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('aria-label', `${station.n}で${say(phen[i])}日を、${years ? '1年ごと' : '全国の観測所ごと'}に点で示したグラフ`);
    const read = svg.nextElementSibling, idle = years ? '点にふれると、何月何日だったかが出ます。' : '点にふれると、その場所の日付が出ます。上が北、下が南です。白い点は別の種を見ている所です。', dots = svg.querySelectorAll('.dot');
    read.textContent = idle;
    svg.onpointermove = svg.onpointerdown = e => { // いちばん近い点の日付を、グラフの下に出す
      const b = svg.getBoundingClientRect(), z = W / b.width, px = (e.clientX - b.left) * z, py = (e.clientY - b.top) * z;
      let best = -1, near = 22 ** 2; points.forEach((q, n) => { const d = (x(q.v) - px) ** 2 + (q.y - py) ** 2; if (d < near) { near = d; best = n; } });
      dots.forEach((c, n) => c.classList.toggle('touch', n === best)); read.textContent = best < 0 ? idle : points[best].text;
    };
    svg.onpointerleave = () => { read.textContent = idle; dots.forEach(c => c.classList.remove('touch')); };
  }

  // ---- スタンプ帳 ----
  function book() {
    const list = [...station.v].sort((a, b) => a[1] - b[1]), n = list.filter(v => found[phen[v[0]].id]).length;
    $('book-count').innerHTML = `${name(station)}でさがせる${n ? `${list.length}このうち <b>${n}</b>こ見つけました。` : `のは${list.length}こ。さいしょの1こを、さがしに行きましょう。`}`;
    put('stamps', list.map(v => { const p = phen[v[0]], f = found[p.id]; return `<li><button type="button" data-phen="${v[0]}" class="${f ? 'got' : ''}" title="${esc(say(p))}"><i class="slot">${art(p)}</i>${f ? stamp : ''}<span>${esc(p.c)}</span><small>${f ? `${+f.slice(5, 7)}/${+f.slice(8)}に発見` : ruby(DOES[p.e])}</small></button></li>`; }).join(''));
  }

  // ---- おとなのページ ----
  const root = document.documentElement, TITLE = document.title, items = { town: document.querySelector('.town'), book: $('book-label'), born: document.querySelector('.born') };
  /** 町、教科書、年をえらぶ欄は1つだけ持ち、見ているページのほうへ動かす */
  const lend = (el, home, away, out) => { const to = $(out ? away : home); if (el.parentNode !== to) to.prepend(el); };
  function view() {
    if (st.view) root.dataset.view = st.view; else delete root.dataset.view;
    lend(items.town, 'kid-town', 'adult-town', st.view); lend(items.book, 'kid-book', 'adult-book', st.view === 'sensei'); lend(items.born, 'born-home', 'born-away', st.view === 'ouchi');
    const t = st.view === 'ouchi' ? 'おうちの方へ' : '先生へ';
    $('adult-title').textContent = t;
    $('adult-lead').textContent = st.view === 'ouchi' ? '4年生の理科で学ぶ「季節と生物」を、散歩の楽しみにするためのページです。' : '小学校4年理科「季節と生物」で、いつ外へ出ると何が見つかるかを調べ、そのまま授業で使えます。教科書は全国で同じでも、季節の進み方は町によってちがいます。';
    document.title = st.view ? `${t}｜${TITLE}` : TITLE;
    for (const b of document.querySelectorAll('.switch button')) b.setAttribute('aria-pressed', b.dataset.view === st.view);
  }
  const chip = x => `<li><button type="button" data-phen="${x.i}" aria-pressed="${x.i === st.phen}">${art(phen[x.i])}<span>${esc(say(phen[x.i]))}</span><small>${jp(x.d)}ごろ</small></button></li>`;

  function teacher() {
    const P = plan(), i = st.phen, p = phen[i], k = unitOf(i), u = P.units[k], w = span(u, k), g = group(station.v, w.from, w.to), top = best(station.v.filter(x => nearUnit(x[0]) === k), w.from, w.to), v = normal(i);
    $('plan').innerHTML = `${esc(station.n)}の観測所で、いつもの年に季節が始まる日を、半月ごとにならべました。絵1つが、始まるもの1つです。金色は、${esc(P.publisher)}の<a href="${P.source}">年間指導計画${P.variant ? `（${P.variant}）` : ''}</a>にある授業の時期です。${P.id === 'keirin-north' ? '雪が残る地域に向けて、春の単元を4月末から始める計画です。夏の単元は夏休みの前と後に分かれるので、そのあいだも授業の時期に入れています。' : ''}`;
    const axis = d => ((Math.floor(d / 100) + 8) % 12 + (d % 100 - 1) / 31) / .12, cols = Array.from({ length: 24 }, () => []);
    for (const x of [...station.v].sort((a, b) => axis(a[1]) - axis(b[1]))) cols[(Math.floor(x[1] / 100) + 8) % 12 * 2 + (x[1] % 100 > 15)].push(x);
    $('nen').innerHTML = P.units.map((q, n) => { const t = span(q, n), a = axis(t.from); return `<button type="button" class="term" data-tab="${n}" aria-pressed="${n === k}" aria-label="${esc(q.name)} ${esc(t.when)}" style="left:${a}%;width:${axis(t.to) + 1 / 3.72 - a}%"><b>${q.season}</b></button>`; }).join('')
      + `<div class="cols">${cols.map(c => `<div>${c.map(x => `<button type="button" data-phen="${x[0]}" aria-pressed="${x[0] === i}" title="${esc(say(phen[x[0]]))}日　${jp(x[1])}ごろ" aria-label="${esc(say(phen[x[0]]))}日 ${jp(x[1])}ごろ">${art(phen[x[0]])}</button>`).join('')}</div>`).join('')}</div><ol>${YEAR.map(m => `<li>${m}月</li>`).join('')}</ol>`;
    // せまい画面では、えらんだ単元が見える所まで表を動かす
    const band = $('nen').querySelector('[aria-pressed="true"]'), box = $('nen').parentNode;
    if (band.offsetLeft < box.scrollLeft || band.offsetLeft + band.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = band.offsetLeft - (box.clientWidth - band.offsetWidth) / 2;
    $('nen-said').innerHTML = `<b>${esc(say(p))}</b>のは、いつもの年は<b>${jp(v[1])}ごろ</b>${v[2] ? `（年によって前後${v[2]}日くらい）` : ''}`;

    $('unit-tabs').innerHTML = P.units.map((q, n) => `<button type="button" data-tab="${n}" aria-pressed="${n === k}"><small>${esc(span(q, n).when)}・教科書 ${esc(q.pages)}ページ</small>${esc(q.name)}</button>`).join('');
    const dates = t => `${jp(t.from)}${t.from === t.to ? '' : `〜${Math.floor(t.from / 100) === Math.floor(t.to / 100) ? `${t.to % 100}日` : jp(t.to)}`}ごろ`;
    $('advice').innerHTML = !top.length ? `${esc(station.n)}の記録では、${esc(w.when)}の授業のころに新しく始まるものはありません。前の季節に見た木や草が、どう変わったかを見る時期です。`
      : `${top[0].n > 1 ? '始まるものがいちばん多い' : '授業にいちばん近い'}のは` + top.map(t => `<span><em>${dates(t)}</em>${{ started: '授業の前', during: '授業のころ', later: '授業のあと' }[t.side]}に${t.n}つ</span>`).join('') + 'そのあとの1週間が、外へ出るめやすです。';
    $('lists').innerHTML = [['started', '授業の前に始まる'], ['during', '授業のころに始まる'], ['later', '授業のあとに始まる']].map(([key, t]) => { const l = g[key].filter(x => x.n <= NEAR); return `<section class="${key}"><h3>${t}</h3>${l.length ? `<ul>${l.map(chip).join('')}</ul>` : `<p>${key === 'during' ? '授業の時期に始まるものはありません。' : '前後45日の中にはありません。'}</p>`}</section>`; }).join('');
    const count = m => { const t = month(m); return station.v.filter(x => relate(x[1], t.from, t.to).k === 'during').length; };
    $('month').innerHTML = `<option value="">計画どおり（${esc(u.when)}）</option>${YEAR.map(m => `<option value="${m}"${st.months[k] === m ? ' selected' : ''}>${m}月（始まるもの ${count(m)}）</option>`).join('')}`;
    $('print-all').textContent = `1年分（${P.units.length}枚）をまとめて印刷`;

    // 授業のころに外で見られるもの：もう始まっているものと、授業のころに始まるもの
    const out = [...g.during, ...g.started.filter(x => x.n <= NEAR)].slice(0, 3), next = P.units[(k + 1) % P.units.length];
    $('flow').innerHTML = [['教室で', 10, few ? `かるたを見せて、<q>${esc(say(p))}のは、いつごろ？</q>と聞きます。予想を言ってから、いつもの年の日をたしかめます。<br><button type="button" class="link" data-view="" data-go="pick">こどものページのかるたを開く</button>`
      : `日本地図を見せて、<q>${esc(say(p))}のは、南から？　北から？</q>と聞きます。予想を言ってから「季節をすすめる」を押します。答え：${plain(way)}<br><button type="button" class="link" data-view="" data-go="map">こどものページの地図を開く</button>`],
      ['外で', 25, out.length ? `プリントを持って、${out.map(x => esc(phen[x.i].c)).filter((c, n, a) => a.indexOf(c) === n).join('、')}をさがします。${esc(phen[out[0].i].c)}の見つけ方は「${esc(phen[out[0].i].hint.replace(/。$/, ''))}」。見つからないときは「まだ」と書きます。それも大事な記録です。` : 'この時期に始まるものは少ないので、前の季節に見た木や草をもう一度見ます。葉、えだの先、根もとの3か所をくらべると、変わったことが見つかります。'],
      ['教室で', 10, `見つけた日を、いつもの年の日とくらべます。<q>早かったのは、どうしてだろう。おそかったのは、どうしてだろう。</q>さいきんの気温の記録と合わせて考えます。`],
      ['次の時間へ', 0, `木を1本きめて、同じ向きから絵や写真に残します。「${esc(next.name)}」でも同じ木を見ると、1年の変化がつながります。`]]
      .map(([t, min, text]) => `<li><b>${t}${min ? `<small>${min}分</small>` : ''}</b>${text}</li>`).join('');

    const news = [...g.during, ...[...g.started, ...g.later].filter(x => x.n <= NEAR).sort((a, b) => a.n - b.n)].slice(0, 3).sort((a, b) => axis(a.d) - axis(b.d));
    $('letter').value = `${w.when}の理科では「${u.name}」を学びます。${news.length ? `${station.n}では、いつもの年、次のころに季節が始まります。\n\n${news.map(x => `・${say(phen[x.i])}　${jp(x.d)}ごろ`).join('\n')}` : `${station.n}では新しく始まるものが少ない時期なので、木のえだの先や落ち葉のようすを、前の季節とくらべます。`}\n\nお休みの日に、お子さんといっしょにさがしてみてください。見つけた日は「${TITLE}」のスタンプ帳に残せます。\n${location.protocol === 'file:' ? '' : location.origin + location.pathname.replace(/index\.html$/, '') + '\n'}\n（日付は、気象庁の1991〜2020年の平均です。年によって前後します。）`;

    draw($('chart'), false);
    $('nation').textContent = nation(i, w);
    $('table').innerHTML = `<thead><tr><th>観測所<th>平年の日<th>年ごとのゆれ<th>別の種</thead><tbody>${stations.map(s => { const v = s.v.find(v => v[0] === i); return v ? `<tr${s === station ? ' class="me"' : ''}><td>${esc(s.n)}<td>${jp(v[1])}<td>${v[2] ? `±${v[2]}日` : ''}<td>${v.length > 3 ? esc(v[3] || '別の種') : ''}` : ''; }).join('')}</tbody>`;
    $('chart-title').textContent = `全国では：${say(p)}日`;
    $('chain').innerHTML = [[TB + u.uri, `単元「${u.name}」`, '教科書LOD'], [COS + (p.plant ? '8260243221200000' : '8260243221100000'), p.plant ? '植物の成長と季節' : '動物の活動と季節', '学習指導要領LOD'], [DBP + p.dbp, p.dbp.replace(/_.*/, ''), 'DBpedia Japanese'], [JMA, `${p.c} ${p.e}の記録`, '気象庁'],
      ...(p.kou === undefined ? [] : [['https://eco.mtk.nao.ac.jp/koyomi/wiki/B5A8C0E12FBCB7BDBDC6F3B8F5.html', `七十二候「${DATA.kou[p.kou][0]}」`, '国立天文台'], [COS + '82102C3131000000', '国語：文語調の言葉に親しむ', '学習指導要領LOD']]),
      ...(p.book ? [[`https://ndlsearch.ndl.go.jp/search?cs=bib&f-ndla_sh=${p.book[0]}`, `「${p.book[1]}」の本`, '国立国会図書館']] : [])]
      .map(([href, t, from]) => `<li><a href="${esc(encodeURI(href))}">${esc(t)}</a><small>${from}</small></li>`).join('');
  }
  const kidLink = () => { const q = new URLSearchParams(location.hash.slice(1)); q.delete('for'); return location.href.split('#')[0] + '#' + q; };

  /** おうちの方へ：こよみの日に、いっしょにさがせる3つ */
  const outing = () => { const g = group(station.v, addDays(st.day, -7), addDays(st.day, 7)); return [...new Map([lead(g), ...g.during, ...g.started.filter(x => x.n <= 7), ...g.later, ...g.started].map(x => [x.i, x])).values()].slice(0, 3); };
  function home() {
    const p = phen[st.phen], list = outing();
    $('outing-title').textContent = `${st.day === TODAY ? 'これから' : jp(st.day) + 'ごろから'}、いっしょにさがす${list.length}つ`;
    $('outing').innerHTML = list.map(x => { const p = phen[x.i], n = apart(x.d, st.day); return `<li><button type="button" data-phen="${x.i}" aria-pressed="${x.i === st.phen}">${art(p)}<b>${esc(say(p))}</b><em>${jp(x.d)}ごろ（${n > 0 ? `あと${n}日` : n ? `${-n}日すぎました` : `ちょうど${st.day === TODAY ? '今日' : 'この日'}`}）</em><span>${esc(p.hint)}</span></button></li>`; }).join('');
    const y = +$('born').value, x = past.find(a => a[0] === y);
    $('talk').innerHTML = [x && `<q>わたしが10さいだった${era(y)}は、${esc(say(p))}日が${jp(addDays(normal(st.phen)[1], x[1]))}だったんだって。今年はいつだと思う？</q>`,
      few ? `<q>${esc(say(p))}のは、いつごろだと思う？</q><br><button type="button" class="link" data-view="" data-go="pick">こたえはかるたで</button>`
        : `<q>${esc(say(p))}のは、南の町から？　北の町から？</q><br><button type="button" class="link" data-view="" data-go="map">こたえは日本地図で</button>`,
      '<q>先に見つけた人が、スタンプをおそう。</q><br>いつもの道の散歩が、さがしものの時間になります。',
      p.book && `<a href="https://ndlsearch.ndl.go.jp/search?cs=bib&f-ndla_sh=${p.book[0]}">「${esc(p.book[1])}」の本をさがす（国立国会図書館）</a><br>見つけたあとに、もっと知りたくなったら。`].filter(Boolean).map(t => `<li>${t}</li>`).join('');
  }

  /** 全国のようす：はっきりかわった観測所の数と、授業のころに始まる観測所の数の、むかしと今 */
  function nation(i, w) {
    const all = stations.filter(s => s.y[i]).map(s => ({ d: s.v.find(v => v[0] === i)[1], ...shift(unpack(s.y[i])) })).filter(s => s.last);
    if (all.length < 2) return '';
    const n = f => all.filter(f).length, during = k => n(s => relate(addDays(s.d, s[k]), w.from, w.to).k === 'during');
    const early = n(s => s.sure && s.n < 0), late = n(s => s.sure && s.n > 0), a = during('a'), b = during('b');
    const moved = [early && `${early}か所ではっきり早く`, late && `${late}か所ではっきり遅く`].filter(Boolean).join('、');
    return `1990年までと最近10年をくらべられる${all.length}か所のうち${moved ? `、${moved}なりました。` : 'はっきりかわった所はありません。'}`
      + (a + b ? `${w.when}の授業のころに始まるのは、${a}か所${a === b ? 'のまま、かわりません。' : `から${b}か所に${b < a ? 'へりました' : 'ふえました'}。`}` : '');
  }

  // ---- 観察プリント（印刷したときだけ出る） ----
  function sheet(units = [unitOf(st.phen)]) {
    const { tab, phen: keep } = st;
    $('sheet').innerHTML = '';
    for (const k of units) {
      const u = plan().units[k], w = span(u, k), g = group(station.v, w.from, w.to);
      const near = [...g.started, ...g.later].sort((a, b) => a.n - b.n);
      if (units.length > 1) { st.tab = k; st.phen = (g.during[0] || near[0]).i; }
      const key = x => mod(doy(x.d) - doy(w.from) + 120);
      const rows = [...g.during, ...near.filter(x => x.n <= NEAR)].slice(0, 8).sort((a, b) => key(a) - key(b)), kids = p => ruby(phrase(p));
      const blank = '<td class="day">　　月　　日<td>', page = document.createElement('div');
      page.className = 'a4';
      page.innerHTML = `<p class="name">4年<span></span>組　名前<span></span></p><h2>わたしたちの町の${ruby('{季節|きせつ}')}しらべ　${u.season}</h2>`
        + `<p>いつもの年に、${name(station)}で${ruby('{季節|きせつ}')}が始まる日です。わたしたちの町では、いつ見つかるでしょう。</p>`
        + `<table><thead><tr><th>生き物のようす<th>いつもの年<th>見つけた日<th>場所・気づいたこと</thead><tbody>`
        + rows.map(x => `<tr><td>${art(phen[x.i])}${kids(phen[x.i])}<td>${jp(x.d)}ごろ${blank}`).join('') + [...(rows.length < 3 ? ['木のえだの先のようす', '根もとの草や落ち葉のようす', '鳥や虫のようす'] : []), 'ほかに見つけた生き物', 'ほかに見つけた生き物'].map(t => `<tr><td>${t}<td>${blank}`).join('') + '</tbody></table>'
        + `<div class="think"><figure><svg class="chart"></svg><p hidden></p></figure><div><p>点は、日本の${stations.filter(s => s.v.some(v => v[0] === st.phen)).length}か所で${kids(phen[st.phen])}日です。上が北、下が南です。どんなきまりがあるでしょう。</p><div class="lines"><i></i><i></i><i></i><i></i></div></div></div><div class="sketch"><b>見つけた生き物の絵をかこう</b></div>`
        + `<p class="source">出典：気象庁「生物季節観測累年値」を加工して作成。日付は1991〜2020年の平均。${TITLE}</p>`;
      $('sheet').append(page);
      draw(page.querySelector('svg.chart'), false);
    }
    st.tab = tab; st.phen = keep;
  }

  // ---- 操作 ----
  const pick = (i, kept) => { if (st.view === 'sensei') st.tab = kept === 'lists' ? unitOf(st.phen) : nearUnit(i); st.phen = i; render(); if (st.view) $(kept)?.querySelector(`[data-phen="${i}"]`)?.focus({ preventScroll: true }); else go($('detail')); };
  const show = (v, to) => { st.view = v; history.pushState(null, '', location.href); render(); if (to) $(to).scrollIntoView({ block: 'center' }); else { scrollTo(0, 0); if (v) $('adult-title').focus({ preventScroll: true }); } };
  const tab = v => { const kept = document.activeElement.closest('[id]')?.id; st.tab = v === '' ? null : +v; st.phen = null; render(); $(kept)?.querySelector(`[data-tab="${v}"]`)?.focus({ preventScroll: true }); };
  const turn = v => { st.day = v; st.tab = null; st.phen = null; render(); if (!calm) $('day').animate([{ transform: 'rotateX(-70deg)', opacity: .2 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'ease-out' }); };
  $('pref').onchange = e => { st.pref = e.target.value; st.phen = null; fillPlaces(); render(); };
  $('place').onchange = e => { st.place = e.target.value; st.phen = null; render(); };
  $('book').onchange = e => { st.book = e.target.value; st.months = {}; if (st.tab !== null) st.phen = null; render(); };
  $('prev').onclick = () => turn(addDays(st.day, -1));
  $('next').onclick = () => turn(addDays(st.day, 1));
  $('today').onclick = () => turn(TODAY);
  $('start').onclick = () => go($('search'));
  document.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const { phen: i, tab: t, jump, month: m, view: to } = b.dataset;
    if (to !== undefined) show(to, b.dataset.go);
    else if (i !== undefined) pick(+i, b.closest('[id]').id);
    else if (t !== undefined) { tab(t); if (b.classList.contains('kumo')) go($('search')); }
    else if (jump) turn({ spring: 405, summer: 705, autumn: 1105, winter: 105 }[jump]);
    else if (m) turn(m * 100 + 15);
    else if (b.id === 'mark') { const v = getDate('found'); found[phen[st.phen].id] = iso(new Date(now.getFullYear() - (v > TODAY), Math.floor(v / 100) - 1, v % 100)); keep(); /* きょうより先の月日は、去年のこと */ render(); $('pick').querySelector('.stamp').classList.add('press'); $('undo').focus({ preventScroll: true }); }
    else if (b.id === 'undo') { delete found[phen[st.phen].id]; keep(); render(); $('mark').focus({ preventScroll: true }); }
  });
  $('month').onchange = e => { const k = unitOf(st.phen); st.tab = k; if (e.target.value) st.months[k] = +e.target.value; else delete st.months[k]; render(); };
  $('print-one').onclick = () => { sheet(); print(); };
  $('print-all').onclick = () => { sheet(plan().units.map((_, k) => k)); print(); };
  for (const b of document.querySelectorAll('[data-copy]')) { const idle = b.textContent; b.onclick = async () => {
    const letter = b.dataset.copy === 'letter', text = letter ? $('letter').value : kidLink();
    try { await navigator.clipboard.writeText(text); b.textContent = 'コピーしました'; }
    catch { if (letter) $('letter').select(); b.textContent = letter ? 'えらんだ文をコピーしてください' : 'アドレス欄からコピーしてください'; }
    setTimeout(() => { b.textContent = idle; }, 3000);
  }; }
  $('locate').onclick = () => {
    $('locate-msg').textContent = 'さがしています。';
    const fail = () => { $('locate-msg').textContent = '今いる場所がわかりませんでした。町をえらんでください。'; };
    if (!navigator.geolocation) return fail();
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const list = Object.entries(places).flatMap(([p, l]) => l.map(([n, lat, lon]) => ({ p, n, lat, lon })));
      const { s } = nearest({ lat: coords.latitude, lon: coords.longitude }, list);
      st.pref = s.p; st.place = s.n; st.phen = null; $('pref').value = s.p; fillPlaces(); render(); $('locate-msg').textContent = '';
    }, fail, { timeout: 10000 });
  };
  addEventListener('hashchange', () => location.reload());
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.view !== 'sensei' && iso(new Date()) !== iso(now)) location.reload(); }); // 開いたまま日がかわったら、きょうの日めくりにする（先生のページは、書きかけのお便りを消さないように、そのまま）

  fillPlaces();
  if (hash.get('unit') !== null && plan().units[hash.get('unit')]) st.tab = +hash.get('unit');
  const asked = phen.findIndex(p => p.id === hash.get('phen')); if (asked >= 0) st.phen = asked;
  render();
}

// ---- 検査：node app.js ---------------------------------------------------
function selfCheck() {
  const assert = require('assert'), D = new Function(require('fs').readFileSync(__dirname + '/data.js', 'utf8') + 'return DATA')();
  const eq = (a, b) => assert.deepStrictEqual(a, b);
  eq(relate(1128, 1001, 1031), { k: 'later', n: 28 });      // 東京のかえで × 東京書籍（10月）
  eq(relate(1128, 1101, 1114), { k: 'later', n: 14 });      // × 啓林館（11月第1〜2週）
  eq(relate(1128, 1101, 1130), { k: 'during', n: 0 });      // × 大日本図書（11月）
  eq(relate(1225, 101, 131), { k: 'started', n: 7 });       // 年をまたぐ：前
  eq(relate(105, 1201, 1231), { k: 'later', n: 5 });        // 年をまたぐ：後
  eq(relate(401, 401, 430).k, 'during'); eq(relate(430, 401, 430).k, 'during');
  const two = best([[0, 913], [1, 919], [2, 1123], [3, 1128]], 1001, 1031); // 東京の秋：授業の前と後に2つずつ
  eq(two.map(t => [t.n, t.from, t.to, t.side]), [[2, 913, 919, 'started'], [2, 1123, 1128, 'later']]);
  eq(best([[0, 1228], [1, 122]], 101, 131).map(t => [t.n, t.from, t.side]), [[1, 122, 'during']]); eq(best([[0, 701]], 101, 131), []);
  eq(arc([1201, 110, 1220]), { start: doy(1201), length: 40 });
  assert(Math.abs(km({ lat: 35.692, lon: 139.75 }, { lat: 34.682, lon: 135.518 }) - 401) < 5); // 東京〜大阪
  // 年ごとの記録：東京のさくらは1953年3月26日、2025年3月24日
  eq(unpack('5a..51'), [[1953, 8], [1955, -1]]); eq(addDays(1228, 10), 107); eq(addDays(105, -10), 1226);
  const tokyo = D.stations.find(s => s.n === '東京'), id = D.phen.findIndex(p => p.c === 'さくら' && p.e === '開花');
  const sakura = unpack(tokyo.y[id]), normal = tokyo.v.find(v => v[0] === id)[1];
  eq(addDays(normal, sakura[0][1]), 326); eq(addDays(normal, sakura.find(a => a[0] === 2025)[1]), 324);
  assert(shift(sakura).sure && shift(sakura).n < -5); eq(shift(sakura.slice(0, 12)), null);
  // 七十二候：国立天文台の2026年の二十四節気（冬至12月22日、夏至6月21日、立春2月4日、春分3月20日）
  for (const [d, k] of [[1222, 63], [621, 27], [204, 0], [320, 9]]) { eq(kouAt(2026, d), k); eq(kouAt(2026, addDays(d, -1)), (k + 71) % 72); }
  // 絵巻：どの観測所でも、絵が重ならず、本当の日から7日より大きくずれない（両はしは紙の内がわへ寄せる）
  for (const s of D.stations) {
    const items = s.v.map(([i, d]) => ({ at: doy(d) / 365, high: height(D.phen[i].c) })).sort((a, b) => a.at - b.at), { wide, rows, spots } = lay(items, 72);
    assert(rows <= 7, s.n + rows);
    spots.forEach((p, n) => { assert(Math.abs(p.x + 36 - p.at * wide) / wide * 365 < 7, s.n); assert(!spots.some((q, m) => m < n && q.row === p.row && p.x - q.x < 71.9), s.n); });
  }
  eq(era(1988), '昭和63年'); eq(era(1989), '平成元年'); eq(era(2025), '令和7年'); eq(apart(1228, 103), -6);
  const O = require('./origami.js'); for (const p of D.phen) { const a = O(p.c, p.e); assert(a.length > 200 && !/NaN|undefined/.test(a), p.c); assert(p.hint); }
  // どの観測所・どの単元でも、少なくとも1件は表示できる
  let least = 99;
  for (const s of D.stations) for (const p of D.plans) for (const u of p.units) {
    const g = group(s.v, u.from, u.to), n = g.started.length + g.during.length + g.later.length;
    least = Math.min(least, n); assert(n > 0, `${s.n} ${p.id} ${u.name}`);
  }
  for (const [pref, l] of Object.entries(D.places)) for (const [n, lat, lon] of l) assert(nearest({ lat, lon }, D.stations).d <= 201, pref + n);
  console.log(`OK（1画面の最少表示件数 ${least}）`);
}
