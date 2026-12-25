const spec = {
  slug: 'school-visit-checklist',
  title: '学校見学の質問票',
  fields: [
    textField('見学先'),
    choices('用紙', ['持参する質問票', '見学後の記録'])
  ],
  defaults: ['見学先A', '持参する質問票'],
  rowName: '質問',
  columns: [
    textField('尋ねたいこと'),
    memo('聞いた回答', true),
    choices('再確認', ['不要', '必要'])
  ],
  rows: [
    ['授業の進め方は？', '', '必要'],
    ['放課後の活動は？', '', '不要']
  ],
  render([school, mode], rows) {
    return [
      ui('h3', school + ' ／ ' + mode),
      mode === '持参する質問票'
        ? table(
            ['質問', '回答メモ'],
            rows.map(([q]) => [q, '　　　　　　　　　'])
          )
        : table(
            ['質問', '回答', '再確認'],
            rows.map(([q, a, f]) => [q, a || '未記録', f])
          ),
      ...(mode === '見学後の記録'
        ? [
            ui(
              'p',
              '再確認する質問：' +
                (rows
                  .filter((r) => r[2] === '必要')
                  .map((r) => r[0])
                  .join('、') || 'なし')
            )
          ]
        : [])
    ];
  }
};
