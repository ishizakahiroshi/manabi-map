const spec = {
  slug: 'question-box',
  title: '問いの保管箱',
  fields: [choices('表示', ['すべて', '未解決だけ', '答えを記録済み'])],
  defaults: ['すべて'],
  exportable: true,
  rowName: '問い',
  columns: [textField('疑問'), memo('分かったこと（空欄なら未解決）', true)],
  rows: [
    ['雲の形はなぜ違う？', ''],
    ['方位磁針の印は何を示す？', '方位を示す。']
  ],
  render([filter], rows) {
    const missing = rows.filter((r) => !r[1].trim()).length;
    const chosen = rows.filter(
      (r) => filter === 'すべて' || (filter === '未解決だけ') === !r[1].trim()
    );
    return [
      ui(
        'p',
        '未解決 ' + missing + '件 ／ 記録済み ' + (rows.length - missing) + '件'
      ),
      table(
        ['疑問', '分かったこと'],
        chosen.map(([q, a]) => [q, a.trim() ? a : '未解決'])
      )
    ];
  }
};
