const spec = {
  slug: 'application-calendar',
  title: '出願日程カレンダー',
  fields: [day('基準日')],
  defaults: ['2027-01-18'],
  rowName: '予定',
  columns: [
    textField('予定名'),
    choices('種類', ['出願', '試験', '発表', 'その他']),
    day('開始日'),
    day('終了日'),
    choices('状態', ['未完了', '完了']),
    textField('備考', true)
  ],
  rows: [
    ['願書の受付', '出願', '2027-01-15', '2027-01-18', '未完了', ''],
    ['試験日', '試験', '2027-02-02', '2027-02-02', '未完了', '']
  ],
  render([today], rows) {
    for (const r of rows)
      insist(r[3] >= r[2], '終了日を開始日以降にしてください。');
    const list = rows.slice().sort((a, b) => a[2].localeCompare(b[2]));
    return [
      ui(
        'p',
        today +
          ' の予定：' +
          (list
            .filter((r) => r[2] <= today && today <= r[3] && r[4] !== '完了')
            .map((r) => r[0])
            .join('、') || 'なし')
      ),
      table(
        ['予定', '期間', '状態・備考'],
        list.map(([n, k, s, e, f, m]) => [
          k + '：' + n,
          s + '〜' + e,
          [f, m].filter(Boolean).join(' ／ ')
        ])
      )
    ];
  }
};
