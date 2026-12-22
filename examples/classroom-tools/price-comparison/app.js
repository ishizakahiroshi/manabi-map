const spec = {
  slug: 'price-comparison',
  title: '単価くらべ',
  rowName: '商品',
  columns: [
    textField('商品名'),
    amount('価格（円）', 0, 1e9),
    textField('数量'),
    choices('単位', ['g', 'kg', 'mL', 'L', '個'])
  ],
  rows: [
    ['小袋', 300, '500', 'g'],
    ['大袋', 500, '1', 'kg']
  ],
  render(_, rows) {
    const units = {
      g: ['kg', 1000n],
      kg: ['kg', 1n],
      mL: ['L', 1000n],
      L: ['L', 1n],
      個: ['個', 1n]
    };
    const prepared = rows.map(([name, price, qty, unit]) => {
      const [n, d] = fraction(qty);
      return {
        name,
        unit: units[unit][0],
        n: BigInt(price) * d * units[unit][1],
        d: n
      };
    });
    insist(
      prepared.every((r) => r.unit === prepared[0].unit),
      '質量・容量・個数は別々に比較してください。'
    );
    const best = prepared.reduce((a, b) => (a.n * b.d <= b.n * a.d ? a : b));
    return [
      ui(
        'p',
        '最も安い：' +
          prepared
            .filter((r) => r.n * best.d === best.n * r.d)
            .map((r) => r.name)
            .join('、')
      ),
      table(
        ['商品', '単位あたりの価格'],
        prepared.map((r) => [r.name, ratioText(r.n, r.d) + ' 円/' + r.unit])
      )
    ];
  }
};
