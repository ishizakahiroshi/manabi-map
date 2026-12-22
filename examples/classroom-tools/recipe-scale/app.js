const spec = {
  slug: 'recipe-scale',
  title: '人数に合わせる材料表',
  fields: [amount('元の人数', 1, 100), amount('変更後の人数', 1, 100)],
  defaults: [2, 3],
  rowName: '材料',
  columns: [
    textField('材料'),
    textField('量（整数・小数・分数）'),
    textField('単位')
  ],
  rows: [
    ['米', '1/3', 'カップ'],
    ['水', '100', 'mL']
  ],
  render([from, to], rows) {
    return [
      ui(
        'p',
        from +
          '人分 → ' +
          to +
          '人分。換算対象は材料の量です。加熱時間は比例換算できません。'
      ),
      table(
        ['材料', '元の量', '変更後'],
        rows.map(([m, q, u]) => {
          const [n, d] = fraction(q);
          return [
            m,
            q + ' ' + u,
            ratioText(n * BigInt(to), d * BigInt(from)) + ' ' + u
          ];
        })
      )
    ];
  }
};
