const spec = {
  slug: 'scale-of-world',
  title: '長さの対数ものさし',
  rowName: '長さ',
  columns: [textField('名前'), amount('長さ（m）', 1e-12, 1e12, 'any')],
  rows: [
    ['長さA', 0.001],
    ['長さB', 1000]
  ],
  render(_, rows) {
    const plot = drawing(
      '0 0 420 ' + (50 + rows.length * 28),
      '長さの比較。横軸はメートルの常用対数'
    );
    const logs = rows.map((r) => Math.log10(r[1]));
    const min = Math.floor(Math.min(...logs)),
      max = Math.max(min + 1, Math.ceil(Math.max(...logs)));
    const pos = (x) => 26 + ((x - min) * 365) / (max - min);
    plot.append(
      shape('line', { x1: 26, y1: 26, x2: 391, y2: 26, stroke: '#495e57' })
    );
    for (let k = min; k <= max; k++)
      plot.append(
        shape(
          'text',
          { x: pos(k), y: 18, 'text-anchor': 'middle', 'font-size': 10 },
          k
        )
      );
    rows.forEach((r, i) => {
      plot.append(
        shape('circle', {
          cx: pos(logs[i]),
          cy: 48 + i * 28,
          r: 6,
          fill: '#126955'
        }),
        shape('text', { x: 4, y: 50 + i * 28, 'font-size': 10 }, i + 1)
      );
    });
    return [
      plot,
      table(
        ['番号・名前', '長さ（m）', 'log₁₀'],
        rows.map(([n, v], i) => [
          i + 1 + ' ' + n,
          v,
          Number(logs[i].toPrecision(8))
        ])
      )
    ];
  }
};
