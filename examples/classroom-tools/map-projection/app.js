const spec = {
  slug: 'map-projection',
  title: '地図投影の比較',
  fields: [
    amount('緯度（度）', -85, 85, '0.1'),
    amount('経度（度）', -180, 180, '0.1')
  ],
  defaults: [60, 30],
  render([lat, lon]) {
    const rad = (x) => (x * Math.PI) / 180,
      merc = (x) => Math.log(Math.tan(Math.PI / 4 + rad(x) / 2));
    const parts = [];
    for (const [title, proj] of [
      ['正距円筒図法', (x) => rad(x)],
      ['メルカトル図法', merc]
    ]) {
      const h = proj(85) * 100 + 26,
        w = Math.PI * 100 + 12;
      const plot = drawing('0 0 ' + w + ' ' + h, title + 'の経緯線と指定地点');
      const x = (l) => w / 2 + rad(l) * 50,
        y = (l) => h / 2 - proj(l) * 50;
      for (let l = -180; l <= 180; l += 30)
        plot.append(
          shape('line', {
            x1: x(l),
            y1: y(85),
            x2: x(l),
            y2: y(-85),
            stroke: '#afc9be'
          })
        );
      for (let l = -75; l <= 75; l += 15)
        plot.append(
          shape('line', {
            x1: x(-180),
            y1: y(l),
            x2: x(180),
            y2: y(l),
            stroke: l ? '#afc9be' : '#325a49'
          })
        );
      plot.append(
        shape('circle', { cx: x(lon), cy: y(lat), r: 4, fill: '#a84d17' })
      );
      parts.push(ui('h3', title), plot);
    }
    return [
      ui(
        'p',
        '緯度 ' +
          lat +
          '°・経度 ' +
          lon +
          '° ／ メルカトル図法の局所倍率 ' +
          Number((1 / Math.cos(rad(lat))).toPrecision(5)) +
          '倍（赤道が1倍の球面モデル）'
      ),
      ...parts
    ];
  }
};
