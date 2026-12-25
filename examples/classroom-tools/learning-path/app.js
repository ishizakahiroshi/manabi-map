const spec = {
  slug: 'learning-path',
  title: '学習の前提マップ',
  rowName: '単元',
  max: 20,
  columns: [
    textField('単元ID'),
    textField('単元名'),
    textField('前提にするID（空白区切り）', true),
    choices('自己記録', ['未記録', '完了'])
  ],
  rows: [
    ['A', '観察の準備', '', '完了'],
    ['B', '観察の記録', 'A', '未記録'],
    ['C', '記録から発表する', 'B', '未記録']
  ],
  render(_, rows) {
    const ids = rows.map((r) => r[0]);
    insist(
      new Set(ids).size === ids.length &&
        ids.every((id) => /^\S{1,12}$/.test(id)),
      'IDは空白なしの12文字以内で重複を避けてください。'
    );
    const prereq = new Map(
      rows.map(([id, , needs]) => [id, needs.split(/\s+/).filter(Boolean)])
    );
    const done = new Set(rows.filter((r) => r[3] === '完了').map((r) => r[0]));
    const checking = new Set(),
      seen = new Set(),
      edges = [];
    function visit(id) {
      insist(!checking.has(id), '前提が循環しています。');
      if (seen.has(id)) return;
      checking.add(id);
      for (const need of prereq.get(id)) {
        insist(prereq.has(need), '存在しない前提ID：' + need);
        visit(need);
        edges.push([need, id, '前提']);
      }
      checking.delete(id);
      seen.add(id);
    }
    ids.forEach(visit);
    const ready = rows.filter(
      (r) => !done.has(r[0]) && prereq.get(r[0]).every((id) => done.has(id))
    );
    return [
      ui(
        'p',
        '次に確認できる単元：' + (ready.map((r) => r[1]).join('、') || 'なし')
      ),
      nodeDiagram(ids, edges),
      table(
        ['図番号・単元', '前提', '自己記録'],
        rows.map(([id, n, p, d], i) => [(i + 1) + '　' + id + ' ' + n, p || 'なし', d])
      )
    ];
  }
};
