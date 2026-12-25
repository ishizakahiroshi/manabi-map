const publishedWorks = (rows) => rows.filter((row) => row[4] === '掲載する');
const spec = {
  slug: 'portfolio-notebook',
  title: '作品ポートフォリオ',
  rowName: '作品',
  exportable: true,
  exportRows: publishedWorks,
  columns: [
    day('作品の日付'),
    textField('作品名'),
    memo('説明'),
    memo('振り返り', true),
    choices('掲載', ['掲載する', '下書き'])
  ],
  rows: [
    [
      '2026-06-01',
      '風景のスケッチ',
      '校庭を題材に描いた。',
      '光の向きを意識した。',
      '掲載する'
    ]
  ],
  render(_, rows) {
    const shown = publishedWorks(rows);
    return [
      ui('p', '掲載 ' + shown.length + '作品'),
      ...shown.map(([d, n, text, reflection]) =>
        blocks([
          [d + '　' + n, text],
          ['振り返り', reflection]
        ])
      )
    ];
  }
};
