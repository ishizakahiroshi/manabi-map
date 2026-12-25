function nodeDiagram(ids, edges) {
  const svg = drawing(
    '0 0 360 330',
    '番号の関係図。矢印は関係の向き、破線は反対。対応するIDは表に示します。'
  );
  const positions = new Map(
    ids.map((id, i) => {
      const a = (2 * Math.PI * i) / ids.length - Math.PI / 2;
      return [id, [180 + 136 * Math.cos(a), 165 + 133 * Math.sin(a)]];
    })
  );
  const defs = shape('defs', {}),
    marker = shape('marker', {
      id: 'arrow',
      viewBox: '0 0 10 10',
      refX: 9,
      refY: 5,
      markerWidth: 6,
      markerHeight: 6,
      orient: 'auto'
    });
  marker.append(shape('path', { d: 'M0 0 L10 5 L0 10 Z', fill: '#516259' }));
  defs.append(marker);
  svg.append(defs);
  for (const [a, b, kind] of edges) {
    const [x, y] = positions.get(a),
      [u, v] = positions.get(b),
      d = Math.hypot(u - x, v - y);
    const dx = (u - x) / d,
      dy = (v - y) / d;
    svg.append(
      shape('line', {
        x1: x + 16 * dx,
        y1: y + 16 * dy,
        x2: u - 17 * dx,
        y2: v - 17 * dy,
        stroke: kind === '反対' ? '#944c22' : '#46665a',
        'stroke-dasharray': kind === '反対' ? '4 2' : 'none',
        'marker-end': 'url(#arrow)'
      })
    );
  }
  for (const [index, id] of ids.entries()) {
    const [x,y] = positions.get(id);
    svg.append(
      shape('circle', {
        cx: x,
        cy: y,
        r: 16,
        fill: '#e4f2eb',
        stroke: '#5a806a'
      }),
      shape(
        'text',
        { x, y: y + 4, 'text-anchor': 'middle', 'font-size': 12 },
        String(index + 1)
      )
    );
  }
  return svg;
}
