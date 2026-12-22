const spec = {
  slug: 'education-cost',
  title: '進学費用の比較',
  rowName: '進路',
  max: 4,
  columns: [
    textField('進路名'),
    amount('年数', 1, 12),
    amount('初回費用（円）', 0, 1e9),
    amount('年あたりの費用（円）', 0, 1e9)
  ],
  rows: [
    ['進路A', 4, 200000, 300000],
    ['進路B', 2, 100000, 450000]
  ],
  render(_, rows) {
    return [
      ui('p', '毎年同じ費用がかかる想定です。'),
      table(
        ['進路', '初年度', '全期間'],
        rows.map(([n, y, f, a]) => [n, yen(f + a), yen(f + a * y)])
      )
    ];
  }
};
