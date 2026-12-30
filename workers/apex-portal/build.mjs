import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { brandMark, favicon } from '../../web/apex-portal/portal.mjs'

// The portal itself holds no personal data, account or third-party assets. Visits are counted by cookieless
// Cloudflare Web Analytics, whose beacon Cloudflare injects at the edge (see PAGE_CSP in runtime.mjs).
const root = resolve(import.meta.dirname, '../..')
const template = await readFile(resolve(root, 'web/apex-portal/index.html'), 'utf8')
// 教科の色（D-K7）は subject-themes.json の 1 か所から CSS 変数として流す（案 A・2026-11-14 本人承認）
const themes = JSON.parse(await readFile(resolve(root, 'web/apex-portal/subject-themes.json'), 'utf8'))
const subjectCss = Object.entries(themes.subjects).map(([id, t]) =>
  `.cards article[data-subject="${id}"]{--s-accent:${t.accent};--s-soft:${t.soft};--s-text:${t.text};--s-on-accent:${themes.onAccent}}`).join('\n')
// 学校の種類の色（2026-11-14）。行き先の画面のボタンと同じ色にする。値は school-themes.json の 1 か所
const schoolThemes = JSON.parse(await readFile(resolve(root, 'web/apex-portal/school-themes.json'), 'utf8')).kinds
const kindCss = Object.entries(schoolThemes).map(([id, t]) => {
  if (![t.button, t.hover].every((v) => /^#[\da-f]{6}$/i.test(v ?? ''))) throw new Error(`Invalid school theme: ${id}`)
  // 都道府県の節（.pref-kinds）の学校の種類にも同じ色を当てる（2026-12-10）
  return `.kinds a[data-kind="${id}"]{--k-button:${t.button};--k-hover:${t.hover}}\n.pref-kinds a[data-kind="${id}"]{--k-button:${t.button};--k-hover:${t.hover}}`
}).join('\n')
const css = `${await readFile(resolve(root, 'web/apex-portal/portal.css'), 'utf8')}\n${subjectCss}\n${kindCss}\n`
// たねもじは 2026-11-04 に kanji.manabi-map.app で公開した（本人の「自走してデプロイまでやっていい」）
// たねワード（英語）は 2026-11-13 に english.manabi-map.app で公開した。印はアプリのアイコンと同じ絵（英語のノートの線と A）
// たねちず（社会）・たねさんすう（算数）・たねデジ（情報）は 2026-11-14 に shakai. / math. / joho.manabi-map.app で公開した（本人承認 2026-11-14 01:41 検討シート P7）。印は各アプリのアイコンと同じ絵
// たねにほん（社会・都道府県）は 2026-11-14 に nihon.manabi-map.app で公開した（本人承認 2026-11-14）。社会なので色はたねちずと同じ黄。印はアプリのアイコンと同じ絵（地図ピンと日本列島）
const badge = (id) => `<span class="badge" aria-hidden="true"><svg><use href="#pin-${id}"/></svg></span>`
// 2026-12-10: 各教材のカードに、検索で探されている一覧・表のページへの直接の入口を足す（アプリのトップだけだと、
// 「九九の表」「地図記号の一覧」を探している人がトップから探し直すことになる）。
// 行き先はどれも JavaScript なしで本文が読める静的ページ（2026-12-10 に本番で 200 と題名を確かめた）。
const learningApps = [
  { subject: 'kokugo', pin: 'kanji', name: 'たねもじ', text: '漢字を学ぶ教材。', url: 'https://kanji.manabi-map.app/',
    pages: [['小学3年生の送りがなの練習', 'https://kanji.manabi-map.app/grade-3/okurigana']] },
  // /words はたねワードの 2026-12-10 の変更（manabi-map-english の wt/word-list-pages）で足すページ。たねワードを先に出してから、この入口を出す
  { subject: 'english', pin: 'english', name: 'たねワード', text: '英単語を学ぶ教材。', url: 'https://english.manabi-map.app/',
    pages: [['テーマ別の英単語一覧', 'https://english.manabi-map.app/words']] },
  { subject: 'shakai', pin: 'shakai', name: 'たねちず', text: '都道府県・県庁所在地・地図記号・山と川を学ぶ教材。', url: 'https://shakai.manabi-map.app/',
    pages: [['47 都道府県の一覧', 'https://shakai.manabi-map.app/list/prefectures'], ['県庁所在地の一覧', 'https://shakai.manabi-map.app/list/capitals'],
      ['地図記号の一覧', 'https://shakai.manabi-map.app/list/symbols'], ['日本の主な山・川・平野', 'https://shakai.manabi-map.app/list/geography']] },
  { subject: 'math', pin: 'math', name: 'たねさんすう', text: '小学校の算数（数と計算）を学ぶ教材。', url: 'https://math.manabi-map.app/',
    pages: [['九九の表', 'https://math.manabi-map.app/table/kuku'], ['単位の表', 'https://math.manabi-map.app/table/units'], ['算数の単元（小1〜小6）', 'https://math.manabi-map.app/unit']] },
  { subject: 'joho', pin: 'joho', name: 'たねデジ', text: 'ローマ字・タイピング・プログラミングの考え方を学ぶ教材。', url: 'https://joho.manabi-map.app/',
    pages: [['ローマ字の表', 'https://joho.manabi-map.app/romaji'], ['タイピングの練習', 'https://joho.manabi-map.app/typing'], ['プログラミングの考え方', 'https://joho.manabi-map.app/program']] },
  { subject: 'shakai', pin: 'nihon', name: 'たねにほん', text: '47 都道府県の場所・形・県庁所在地を学ぶ教材。', url: 'https://nihon.manabi-map.app/',
    pages: [['都道府県と県庁所在地の一覧（地図つき）', 'https://nihon.manabi-map.app/list']] },
]
const pageList = (app) => app.pages.length === 0 ? ''
  : `<ul class="deep" aria-label="${app.name}のページ">${app.pages.map(([label, url]) => `<li><a href="${url}">${label}</a></li>`).join('')}</ul>`
const cards = learningApps.map((app) => `<article data-subject="${app.subject}">${badge(app.pin)}<h2>${app.name}</h2><p>${app.text}</p>${pageList(app)}<a class="primary" href="${app.url}">${app.name}を開く →</a></article>`).join('')
  + `<article>${badge('karuta')}<h2>郷土かるた</h2><p>地域のことばや文化に親しむ教材。</p><span class="state">準備中</span></article>`
  // あなたの母校、当てます（2026-12-30 本人決定でトップへ入口を追加）。高校・中学校を選んで、質問に答えると母校を当てる小さな実験
  + `<article><span class="badge manamee"><img src="https://atemasu.manabi-map.app/manamee-guide.jpg" alt="まなメェ" width="232" height="320" loading="lazy"></span><h2>あなたの母校、当てます</h2><p>質問に答えていくと、まなメェがあなたの高校・中学校を当てます。</p><a class="primary" href="https://atemasu.manabi-map.app/">あなたの母校、当てますを開く →</a></article>`
  // Muse! 風呂マップ（2026-12-31 本人決定でトップへ入口を追加）。群馬の日帰り風呂と温泉街の歴史。ホーム画面追加・オフライン対応
  + `<article><span class="badge manamee"><img src="https://furo.manabi-map.app/icons/icon-512.png" alt="" width="512" height="512" loading="lazy"></span><h2>♨️ Muse! 風呂マップ</h2><p>群馬の日帰り風呂30件を地図で調べながら、温泉街の歴史を学べます。ホーム画面に追加でき、オフラインでも見られます。</p><a class="primary" href="https://furo.manabi-map.app/">♨️ Muse! 風呂マップを開く →</a></article>`
// 学校の種類は、学校入口（school.manabi-map.app）を経由せず、ここから直接それぞれの行き先へ送る（2026-11-12 本人の案）。
// 種類と行き先は学校入口の一覧と同じにする。学校入口の種類が増減したら、ここも合わせる
const schoolKinds = [
  ['primary', '小学校', 'https://school.manabi-map.app/primary/'], ['middle', '中学校', 'https://school.manabi-map.app/middle/'],
  ['high-school', '高校・高専', 'https://high-school.manabi-map.app/'], ['university', '大学・短大', 'https://school.manabi-map.app/university/'],
  ['vocational', '専修学校（専門学校を含む）', 'https://school.manabi-map.app/vocational/'],
]
for (const [id] of schoolKinds) if (!schoolThemes[id]) throw new Error(`School theme missing: ${id}`)
// 都道府県から学校を探す（2026-12-10）。県を選ぶと、その県の学校の種類ごとの一覧へ直接行ける。
// 行き先は高校版の /pref/<県>/ と学校入口の /<種類>/pref/<県>/（2026-12-10 に 47 県 × 5 種類が本番で 200 を確かめた）。
// 県と地方の正本は web/data/prefectures.json。地方の呼び名は高校版の画面（i18n の regions）と同じにする
const prefData = JSON.parse(await readFile(resolve(root, 'web/data/prefectures.json'), 'utf8')).prefectures
const regionNames = { 'hokkaido-tohoku': '北海道・東北', kanto: '関東', chubu: '中部', kinki: '近畿', 'chugoku-shikoku': '中国・四国', 'kyushu-okinawa': '九州・沖縄' }
if (prefData.length !== 47 || prefData.some((p) => !regionNames[p.region] || !/^[a-z]{2,20}$/.test(p.slug))) throw new Error('Invalid prefectures.json')
const areaKinds = [
  ['primary', '小学校', (slug) => `https://school.manabi-map.app/primary/pref/${slug}/`],
  ['middle', '中学校', (slug) => `https://school.manabi-map.app/middle/pref/${slug}/`],
  ['high-school', '高校・高専', (slug) => `https://high-school.manabi-map.app/pref/${slug}/`],
  ['university', '大学・短大', (slug) => `https://school.manabi-map.app/university/pref/${slug}/`],
  ['vocational', '専修学校', (slug) => `https://school.manabi-map.app/vocational/pref/${slug}/`],
]
for (const [id] of areaKinds) if (!schoolThemes[id]) throw new Error(`School theme missing: ${id}`)
const areaSection = `<section id="area" class="area" aria-labelledby="area-title"><p class="eyebrow">住んでいる地域から</p><h2 id="area-title">都道府県から学校を探す</h2>`
  + '<p>地方を開いて、都道府県と学校の種類を選んでください。その県の学校の一覧が開き、一覧から地図でも見られます。</p><div class="regions">'
  + Object.entries(regionNames).map(([region, label]) => {
    const prefs = prefData.filter((p) => p.region === region)
    return `<details><summary>${label}<small>（${prefs.length}）</small></summary><ul class="prefs">`
      + prefs.map((p) => `<li><b>${p.name}</b><span class="pref-kinds">${areaKinds.map(([id, name, url]) => `<a data-kind="${id}" href="${url(p.slug)}" aria-label="${p.name}の${name}">${name}</a>`).join('')}</span></li>`).join('')
      + '</ul></details>'
  }).join('')
  + '</div></section>'
const values = {
  origin: 'https://manabi-map.app', brand: 'まなびマップ', brandMark: brandMark(), favicon: favicon(), schoolBrand: 'Manabi Map（まなびマップ）',
  schoolAction: `<ul class="kinds" aria-label="学校の種類">${schoolKinds.map(([id, name, url]) => `<li><a class="primary" data-kind="${id}" href="${url}">${name} →</a></li>`).join('')}</ul>`,
  homeAction: '<a class="primary" href="https://home.manabi-map.app/">地ファクトを開く →</a>',
  // 地ファクトのロゴは文字（chifact. と名前）。書体・色・点の色は地ファクトの画面と同じにする
  homeBrand: '<p class="service-brand chifact">chifact<span>.</span><small>｜地ファクト</small></p>',
  // 訪問を数えていること（Cookie を使わないアクセス解析）を確かめられるよう、プライバシーポリシーへつなぐ。
  // 総合入口のポリシーは総合入口が自分で配る（/legal/privacy/。2026-11-13 本人決定。以前は高校版のページへ飛ばしていた）。
  // 呼び名は高校版のフッター（web/data/site-footer-links.json）と同じにする
  // 公開データ（API）の案内（/data/）へもつなぐ（2026-11-13 本人決定）
  // 運営者とソースもフッターから見えるようにする（2026-11-14 本人決定）。利用規約はサービスごとにあるので、ポリシーのページから各サービスの規約へつなぐ
  footerLinks: '<a href="/data/">公開データ・API</a> <a href="/legal/privacy/">プライバシーポリシー・利用規約</a> <a href="https://high-school.manabi-map.app/legal/sponsorship/">スポンサー募集</a> <a href="https://ishizakahiroshi.com/">運営者</a> <a href="https://github.com/ishizakahiroshi/manabi-map">ソースコード（GitHub）</a>',
  learningCards: cards, recoveryLink: '', recoveryNotice: '',
}
// 2026-11-14 本人決定: 安心材料の 1 行・更新情報を足し、準備中のかるたを最初の案内から外す。
// 書くのは確かめた事実だけ（無料・登録なし・記録は端末の中は、たねもじ・たねワードの規約と高校版の構成で確認）
const promises = '<ul class="promises" aria-label="使う前に"><li>どれも無料</li><li>会員登録なし</li><li>お気に入りや学習の記録は、お使いの端末の中に保存</li></ul>'
// 更新情報。新しい順に足す。日付は公開した日（build.mjs のコメント・ops の証拠と同じ）
const news = [
  ['2026-12-31', '群馬の日帰り風呂と温泉街の歴史を調べられる「♨️ Muse! 風呂マップ」を公開しました。', 'https://furo.manabi-map.app/'],
  ['2026-12-30', '質問に答えると母校を当てる「あなたの母校、当てます」を公開しました。', 'https://atemasu.manabi-map.app/'],
  ['2026-11-14', '都道府県の場所・形・県庁所在地を学ぶ「たねにほん」を公開しました。', 'https://nihon.manabi-map.app/'],
  ['2026-11-14', '社会の「たねちず」・算数の「たねさんすう」・情報の「たねデジ」を公開しました。', '/#learn'],
  ['2026-11-13', '英単語を学ぶ「たねワード」を公開しました。', 'https://english.manabi-map.app/'],
  ['2026-11-13', '全部の学校の種類の公開データの一覧を公開しました。', '/data/'],
  ['2026-11-04', '漢字を学ぶ「たねもじ」を公開しました。', 'https://kanji.manabi-map.app/'],
]
const newsSection = `<section id="news" class="news" aria-labelledby="news-title"><h2 id="news-title">お知らせ</h2><ul>${news.map(([date, text, url]) => `<li><time datetime="${date}">${date.replaceAll('-', '.')}</time><a href="${url}">${text}</a></li>`).join('')}</ul></section>`
const replaceOnce = (source, from, to) => {
  if (!source.includes(from)) throw new Error(`template changed: ${from.slice(0, 40)}`)
  return source.replace(from, to)
}
let page = replaceOnce(template, '<p class="lead">学校を探す。漢字を学ぶ。かるたで地域を知る。<br>目的に合った入口を選んで、少し先の毎日へ。</p>',
  `<p class="lead">学校を探す。漢字や英単語を学ぶ。<br>目的に合った入口を選んで、少し先の毎日へ。</p>${promises}`)
// 家族や友だちに教える（2026-12-25 本人決定）。このページにはスクリプトを置かないので、押すとすぐ開くリンクだけにする。
// 送るのは名前とトップの URL だけ。LINE の書き方は https://developers.line.biz/en/docs/line-login/using-line-url-scheme/
const tellSection = '<section id="tell" class="tell" aria-labelledby="tell-title"><h2 id="tell-title">家族や友だちに教える</h2><p>'
  + `<a href="https://line.me/R/share?text=${encodeURIComponent(`${values.brand}\n${values.origin}/`)}" target="_blank" rel="noopener noreferrer">LINE で送る</a>`
  + `<a href="mailto:?subject=${encodeURIComponent(values.brand)}&amp;body=${encodeURIComponent(`${values.origin}/`)}">メールで送る</a></p></section>`
page = replaceOnce(page, '    <aside>', `    ${newsSection}\n    ${tellSection}\n    <aside>`)
// 検索結果に出る題と説明（2026-12-10）。「学ぶことも、通う場所も。」だけでは、何ができるサイトかが検索結果から分からない。
// 共有したときの文（OGP）は今のまま
page = replaceOnce(page, '<title>{{brand}} | 学ぶことも、通う場所も。</title><meta name="description" content="親子が学ぶことと通う場所を見つける総合入口。">',
  '<title>{{brand}}｜全国の学校を地図で探す・無料で学ぶ</title><meta name="description" content="全国の小学校・中学校・高校・高専・大学・短大・専修学校を、都道府県ごとの一覧と地図で探せます。漢字・英単語・都道府県・算数・ローマ字を学ぶ教材も。どれも無料・会員登録なしで使えます。">')
page = replaceOnce(page, '<nav aria-label="ページ内"><a href="#school">学校</a><a href="#learn">学ぶ</a><a href="#home">暮らし</a></nav>',
  '<nav aria-label="ページ内"><a href="#school">学校</a><a href="#area">地域</a><a href="#learn">学ぶ</a><a href="#home">暮らし</a></nav>')
page = replaceOnce(page, '    <section id="learn"', `    ${areaSection}\n    <section id="learn"`)
// サイト名と運営者の構造化データ（検索結果のサイト名の表示に使われる）。HTML の中のスクリプトはこの JSON-LD だけで、実行はされない
const jsonLd = JSON.stringify([
  { '@context': 'https://schema.org', '@type': 'WebSite', '@id': `${values.origin}/#website`, name: values.brand, url: `${values.origin}/`, inLanguage: 'ja' },
  { '@context': 'https://schema.org', '@type': 'Organization', '@id': `${values.origin}/#organization`, name: values.brand, url: `${values.origin}/`, sameAs: ['https://github.com/ishizakahiroshi/manabi-map'] },
]).replaceAll('<', '\\u003c')
page = replaceOnce(page, '</head>', `<script type="application/ld+json">${jsonLd}</script></head>`)
const html = page.replace(/<meta name="robots" content="noindex">/, '')
  .replace('<link rel="stylesheet" href="/portal.css">', `<style>${css}</style>`)
  .replace(/\s*<aside><h2>これまで学校サイトを使っていた方へ<\/h2>[\s\S]*?<\/aside>/, '')
  .replace('<p>移行候補のプレビューです。新しい行き先は公開確認後にご案内します。</p>', '')
  .replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!(key in values)) throw new Error(`Unknown template field: ${key}`)
    return values[key]
  })
if (html.includes('{{') || html.includes('noindex') || html.includes('旧URL')) throw new Error('Invalid public portal')
// /data/: 全部の学校の種類の公開データへの案内（人が読むページ）。件数・大きさ・SHA-256 は各サイトの /data/ と dataset.json が正本なので、
// ここには書かない（古くならないように、行き先だけを並べる）。機械が読む一覧は /api/catalog.json（runtime.mjs）
const dataKinds = [
  ['高校・高専', 'https://high-school.manabi-map.app/data/', 'https://high-school.manabi-map.app/api/v1/dataset.json', 'CC BY-SA 4.0'],
  // 4 種は国の資料（文部科学省の学校コード・国土数値情報）を結び付けたもので、元の資料に合わせて CC BY 4.0。
  // 高校・高専は学びマップが一次資料から集めたデータで CC BY-SA 4.0。正本は各 dataset.json の license
  ['小学校', 'https://school.manabi-map.app/data/', 'https://school.manabi-map.app/api/v1/primary/dataset.json', 'CC BY 4.0'],
  ['中学校', 'https://school.manabi-map.app/data/', 'https://school.manabi-map.app/api/v1/middle/dataset.json', 'CC BY 4.0'],
  ['大学・短大', 'https://school.manabi-map.app/data/', 'https://school.manabi-map.app/api/v1/university/dataset.json', 'CC BY 4.0'],
  ['専修学校（専門学校を含む）', 'https://school.manabi-map.app/data/', 'https://school.manabi-map.app/api/v1/vocational/dataset.json', 'CC BY 4.0'],
]
// 案内ページも、リンクが共有されたときに入口と同じ画像が出るようにする
const ogTags = (title, url) => `<meta property="og:type" content="website"><meta property="og:title" content="${title}"><meta property="og:url" content="${url}"><meta property="og:image" content="${values.origin}/og-image.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">`
const dataPage = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>公開データ・API | ${values.brand}</title>`
  + `<link rel="canonical" href="https://manabi-map.app/data/">${ogTags(`公開データ・API | ${values.brand}`, 'https://manabi-map.app/data/')}${values.favicon}`
  + '<style>body{font-family:system-ui,sans-serif;line-height:1.7;max-width:760px;margin:0 auto;padding:16px;color:#222}code{word-break:break-all}li{margin:6px 0}</style></head><body><main>'
  + `<h1>公開データ・API</h1><p>${values.brand}は、学校の種類ごとの基本情報を、固定 URL の JSON で配っています。認証は不要で、どのサイトからも読めます。</p>`
  + '<h2>全部の一覧（機械向け）</h2><p><a href="/api/catalog.json">/api/catalog.json</a> に、学校の種類ごとの件数・ライセンス・API の URL をまとめています。</p>'
  + '<h2>学校の種類ごと</h2><p>ファイルの大きさと SHA-256、保存用のリンクは、それぞれの説明のページにあります。</p><ul>'
  + dataKinds.map(([name, page, dataset, license]) => `<li><a href="${page}">${name}</a>（<a href="${dataset}">dataset.json</a>${license ? `・${license}` : ''}）</li>`).join('')
  + '</ul><p>ライセンスが種類で違うのは、データの元が違うためです。高校・高専は学びマップが学校・教育委員会などの一次資料から集めたデータで、CC BY-SA 4.0 です。小学校・中学校・大学短大・専修学校は、文部科学省の学校コードと国土数値情報（CC BY 4.0）の位置を結び付けたデータで、元の資料に合わせて CC BY 4.0 です。出典表記は各 dataset.json の attribution にあります。</p>'
  + '<p><a href="https://manabi-map.app/api/v1/dataset.json">https://manabi-map.app/api/v1/</a> は、高校版の /api/v1/ と同じファイルを返す互換の入口です。</p>'
  + '<p><a href="/">まなびマップの入口へ</a></p></main></body></html>\n'
// /legal/privacy/: 総合入口（manabi-map.app）だけのプライバシーポリシー。書くのは runtime.mjs と PAGE_CSP で実際にしていることだけ。
// 各サービスの中での扱いは、それぞれのサービスのポリシーが正本なので、ここには写さず行き先だけを並べる
const privacyPage = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>プライバシーポリシー | ${values.brand}</title>`
  + `<link rel="canonical" href="https://manabi-map.app/legal/privacy/">${ogTags(`プライバシーポリシー | ${values.brand}`, 'https://manabi-map.app/legal/privacy/')}${values.favicon}`
  + '<style>body{font-family:system-ui,sans-serif;line-height:1.7;max-width:760px;margin:0 auto;padding:16px;color:#222}li{margin:6px 0}</style></head><body><main>'
  + `<h1>${values.brand} プライバシーポリシー</h1>`
  + `<p>この文書は、${values.brand}の入口（https://manabi-map.app/）での情報の扱いを書いたものです。入口から開く各サービスでの扱いは、それぞれのサービスのプライバシーポリシーをご覧ください。</p>`
  + '<h2>1. 運営者・連絡先</h2><ul><li>運営者: <a href="https://ishizakahiroshi.com/">ishizakahiroshi</a>（個人による OSS プロジェクト）</li><li>連絡先: <a href="https://high-school.manabi-map.app/legal/privacy/">高校・高専のプライバシーポリシー</a>の「1. 運営者・連絡先」にあるメールアドレス</li></ul>'
  + '<h2>2. 入口で受け取る情報</h2><p>入口には、ログイン・入力欄・お気に入りなどの機能はありません。氏名・メールアドレスなどの個人情報は受け取りません。Cookie も使いません。「LINE で送る」「メールで送る」は、押したときだけ LINE やメールのアプリを開き、このサービスの名前とトップページの URL を渡します。</p>'
  + '<h2>3. アクセス解析</h2><p>訪問の数を知るために、Cloudflare Web Analytics を使っています。Cookie を使わない計測で、ページの表示や読み込みの速さなどが Cloudflare へ送られます。詳しくは <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare のプライバシーポリシー</a>をご覧ください。ほかの解析・広告のスクリプトは読み込みません。</p>'
  + '<h2>4. 配信の記録</h2><p>入口は Cloudflare のサービスで配信しています。配信のため、Cloudflare が IP アドレスなどの通信の情報を扱います。</p>'
  + '<h2>5. 各サービスのプライバシーポリシー</h2><ul>'
  + '<li><a href="https://high-school.manabi-map.app/legal/privacy/">高校・高専（Manabi Map）</a></li>'
  // たねもじ・たねワードはアプリの中に /privacy と /terms がある（各リポの routing.ts。2026-11-14 確認）。
  // 学校入口（school /privacy/）と地ファクト（home /privacy）は 2026-11-14 に作って公開した
  + '<li><a href="https://school.manabi-map.app/privacy/">小学校・中学校・大学短大・専修学校（学校入口）</a></li>'
  + '<li><a href="https://kanji.manabi-map.app/privacy">たねもじ</a></li><li><a href="https://english.manabi-map.app/privacy">たねワード</a></li>'
  + '<li><a href="https://shakai.manabi-map.app/privacy">たねちず</a></li><li><a href="https://math.manabi-map.app/privacy">たねさんすう</a></li><li><a href="https://joho.manabi-map.app/privacy">たねデジ</a></li><li><a href="https://nihon.manabi-map.app/privacy">たねにほん</a></li>'
  + '<li><a href="https://home.manabi-map.app/privacy">地ファクト</a></li></ul>'
  + '<h2 id="terms">6. 利用規約</h2><p>利用規約はサービスごとにあります。</p><ul>'
  + '<li><a href="https://high-school.manabi-map.app/legal/terms/">高校・高専（Manabi Map）</a></li><li><a href="https://kanji.manabi-map.app/terms">たねもじ</a></li><li><a href="https://english.manabi-map.app/terms">たねワード</a></li>'
  + '<li><a href="https://shakai.manabi-map.app/terms">たねちず</a></li><li><a href="https://math.manabi-map.app/terms">たねさんすう</a></li><li><a href="https://joho.manabi-map.app/terms">たねデジ</a></li><li><a href="https://nihon.manabi-map.app/terms">たねにほん</a></li></ul>'
  + '<h2>7. 改定</h2><p>2026-11-13 制定。2026-11-14 たねもじ・たねワード・学校入口・地ファクトのポリシーと、各サービスの利用規約へのリンクを追加。2026-11-14 たねちず・たねさんすう・たねデジのポリシーと利用規約へのリンクを追加。2026-11-14 たねにほんのポリシーと利用規約へのリンクを追加。2026-12-25 「LINE で送る」「メールで送る」の説明を追加。</p>'
  + '<p><a href="/">まなびマップの入口へ</a></p></main></body></html>\n'
// 共有カード用の画像（X・LINE などのリンクの絵）。scripts/make-og-image.py で作る 1200x630
const ogImage = (await readFile(resolve(root, 'web/apex-portal/og-image.png'))).toString('base64')
const files = {
  '/': ['text/html; charset=utf-8', html],
  '/og-image.png': ['image/png', ogImage, 'base64'],
  '/robots.txt': ['text/plain; charset=utf-8', '# 検索エンジンも AI のクローラーも、公開しているページはどれも読んでかまいません。\n# 全校のデータをまとめて使うときは https://manabi-map.app/api/catalog.json と https://manabi-map.app/data/ から。\n\nUser-agent: *\nAllow: /\nDisallow: /auth/\nDisallow: /mypage\nDisallow: /favorites\nDisallow: /compare\nDisallow: /family/\n\nSitemap: https://manabi-map.app/sitemap.xml\n'],
  '/sitemap.xml': ['application/xml; charset=utf-8', '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>https://manabi-map.app/</loc></url><url><loc>https://manabi-map.app/data/</loc></url><url><loc>https://manabi-map.app/legal/privacy/</loc></url></urlset>\n'],
  '/llms.txt': ['text/plain; charset=utf-8', '# まなびマップ\n\n学ぶことと通う場所を見つける入口です。\n\n学校の種類を選ぶ: https://school.manabi-map.app/\n高校・高専: https://high-school.manabi-map.app/\n地ファクト: https://home.manabi-map.app/\nたねもじ（漢字）: https://kanji.manabi-map.app/\nたねワード（英語）: https://english.manabi-map.app/\nたねちず（社会）: https://shakai.manabi-map.app/\nたねさんすう（算数）: https://math.manabi-map.app/\nたねデジ（情報）: https://joho.manabi-map.app/\nたねにほん（社会・都道府県）: https://nihon.manabi-map.app/\n\n## 都道府県ごとの学校の一覧\n\n高校・高専: https://high-school.manabi-map.app/pref/<県>/（例: https://high-school.manabi-map.app/pref/gunma/）\n小学校・中学校・大学短大・専修学校: https://school.manabi-map.app/<種類>/pref/<県>/（例: https://school.manabi-map.app/primary/pref/gunma/）\n\n## 教材の一覧・表のページ\n\n' + learningApps.flatMap((app) => app.pages.map(([label, url]) => `${app.name}・${label}: ${url}\n`)).join('') + '\n## 公開データ（API）\n\n全部の学校の種類の一覧: https://manabi-map.app/api/catalog.json\n説明: https://manabi-map.app/data/\n'],
  '/data/': ['text/html; charset=utf-8', dataPage],
  '/legal/privacy/': ['text/html; charset=utf-8', privacyPage],
}
// Worker の本体は runtime.mjs（/api/v1/* の高校版への中継を含む）。本文をそのまま先頭へ写す
const runtime = await readFile(resolve(import.meta.dirname, 'runtime.mjs'), 'utf8')
if (/^\s*(?:import|export)\b/m.test(runtime)) throw new Error('runtime.mjs must not import or export')
const code = `${runtime}\nconst files = ${JSON.stringify(files)};\nexport default { fetch: (request) => handleRequest(request, files, fetch) };\n`
const output = resolve(process.argv[2] ?? 'dist-apex-portal/worker.mjs')
await mkdir(dirname(output), { recursive: true })
await writeFile(output, code, { flag: 'wx' })
console.log(`生成済み: ${output}`)
