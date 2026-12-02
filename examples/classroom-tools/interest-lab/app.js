const spec = {
  slug: 'interest-lab',
  title: '単利と複利の実験室',
  fields: [
    amount('架空の元金（円）', 1, 1e8),
    amount('年利（%）', 0, 30, '0.01'),
    amount('年数', 1, 40)
  ],
  defaults: [1000, 10, 2],
  render([p, r, y]) {
    const principal = BigInt(p);
    const basisPoints = BigInt(Math.round(r * 100));
    const denominator = 10000n;
    const nearestYen = (n, d) => Number((2n * n + d) / (2n * d));
    const rows = Array.from({ length: y + 1 }, (_, i) => {
      const years = BigInt(i);
      return [
        i,
        nearestYen(principal * (denominator + years * basisPoints), denominator),
        nearestYen(principal * (denominator + basisPoints) ** years, denominator ** years)
      ];
    });
    const plot = drawing('0 0 400 150', '単利と複利の年別推移');
    const max = rows.at(-1)[2];
    for (const [k, color, dash] of [
      [1, '#8a4c21', '5 3'],
      [2, '#126955', 'none']
    ])
      plot.append(
        shape('polyline', {
          points: rows
            .map(
              ([i, ...v]) =>
                12 + (376 * i) / y + ',' + (135 - (120 * v[k - 1]) / max)
            )
            .join(' '),
          fill: 'none',
          stroke: color,
          'stroke-width': 3,
          'stroke-dasharray': dash
        })
      );
    return [
      ui(
        'p',
        '破線は単利、実線は複利。年末の表示は円単位に四捨五入します。税・手数料を含まない学習モデルです。'
      ),
      plot,
      table(
        ['年末', '単利', '複利'],
        rows.map(([i, a, b]) => [i + '年', yen(a), yen(b)])
      )
    ];
  }
};
