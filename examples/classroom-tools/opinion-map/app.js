const spec = {
  slug: 'opinion-map',
  title: '意見のつながり図',
  rowName: 'カード',
  max: 16,
  columns: [
    textField('カードID'),
    choices('種類', ['主張', '理由', '根拠', '反論']),
    textField('内容'),
    textField('支持するカードID（空白区切り）', true),
    textField('反対するカードID（空白区切り）', true)
  ],
  rows: [
    ['A', '主張', '図書室を長く開けたい', '', ''],
    ['B', '理由', '放課後に本を選びたい', 'A', ''],
    ['C', '反論', '当番の調整が必要', '', 'A']
  ],
  render(_, rows) {
    const ids = rows.map((r) => r[0]);
    insist(
      new Set(ids).size === ids.length &&
        ids.every((id) => /^\S{1,12}$/.test(id)),
      'IDは空白なしの12文字以内で重複しないようにしてください。'
    );
    const edges = [];
    for (const [id, , , supports, opposes] of rows) {
      const used = new Set();
      for (const [kind, targets] of [
        ['支持', supports],
        ['反対', opposes]
      ])
        for (const target of targets.split(/\s+/).filter(Boolean)) {
          insist(
            ids.includes(target) && target !== id && !used.has(target),
            'つなぎ先のID・自分への矢印・重複を確認してください。'
          );
          used.add(target);
          edges.push([id, target, kind]);
        }
    }
    return [
      nodeDiagram(ids, edges),
      table(
        ['図番号・ID', '役割', '内容'],
        rows.map(([id,role,body], i) => [(i + 1) + '　' + id, role, body])
      ),
      table(['始点', '終点', '関係'], edges)
    ];
  }
};
