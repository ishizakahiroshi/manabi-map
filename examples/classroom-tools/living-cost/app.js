const spec = {
  slug: 'living-cost',
  title: 'ひとり暮らし収支表',
  fields: [
    amount('月の収入・仕送り（円）', 0, 1e9),
    amount('引越し等の初期費用（円）', 0, 1e9)
  ],
  defaults: [80000, 150000],
  rowName: '生活費',
  columns: [textField('費目'), amount('月額（円）', 0, 1e9)],
  rows: [
    ['家賃', 45000],
    ['食費', 25000]
  ],
  render([income, first], rows) {
    const cost = total(rows.map((r) => r[1])),
      balance = income - cost;
    return [
      ui(
        'p',
        '月の収支 ' +
          yen(balance) +
          ' ／ 初年度の収支 ' +
          yen(balance * 12 - first)
      ),
      table(
        ['費目', '月額', '12か月分'],
        rows.map(([n, v]) => [n, yen(v), yen(v * 12)])
      ),
      ui('p', '初年度は月収支の12か月分から初期費用を引いた額です。')
    ];
  }
};
