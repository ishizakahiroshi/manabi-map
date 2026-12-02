const spec = {
  slug: 'budget-planner',
  title: '予算と実績の比較表',
  rowName: '費目',
  columns: [
    choices('区分', ['支出', '収入']),
    textField('費目'),
    amount('予定額（円）', 0, 1e9),
    amount('実際の額（円、未入力可）', 0, 1e9, '1', true)
  ],
  rows: [
    ['収入', '活動資金', 3000, 3000],
    ['支出', '交通費', 800, 700],
    ['支出', '材料費', 1000, '']
  ],
  render(_, rows) {
    const sums = (kind, index) => total(rows.filter((r) => r[0] === kind).map((r) => r[index] ?? 0));
    const planned = sums('収入', 2) - sums('支出', 2);
    const income = sums('収入', 3), expense = sums('支出', 3);
    const missing = rows.filter((r) => r[3] === null).length;
    return [
      ui(
        'p',
        '予定残額 ' + yen(planned) + ' ／ 入力済みの実収入 ' + yen(income) + ' ／ 入力済みの実支出 ' + yen(expense)
      ),
      ui(
        'p',
        missing
          ? '実績の未入力 ' + missing + '件（残額未確定）'
          : '実績残額 ' + yen(income - expense)
      ),
      table(
        ['費目・区分', '予定', '実績', '実績－予定'],
        rows.map(([kind, n, p, a]) => [
          n + '（' + kind + '）',
          yen(p),
          a === null ? '未入力' : yen(a),
          a === null ? '—' : yen(a - p)
        ])
      )
    ];
  }
};
