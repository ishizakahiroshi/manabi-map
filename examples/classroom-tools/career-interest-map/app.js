const spec = {
  slug: 'career-interest-map',
  title: '進路の興味整理シート',
  rowName: '調べたいテーマ',
  columns: [
    textField('興味があること'),
    textField('得意だと思うこと', true),
    textField('大切にしたいこと', true),
    textField('関連しそうな活動', true),
    textField('確かめたいこと', true),
    textField('次に調べる方法', true)
  ],
  rows: [
    [
      '物語を読む',
      '文章を書く',
      '自分の工夫を生かす',
      '編集',
      'どんな作業がある？',
      '仕事内容を調べる'
    ]
  ],
  render(_, rows) {
    return rows.map(([n, ...v]) => {
      const box = ui('section');
      box.append(
        ui('h3', n),
        blocks(
          ['得意なこと', '価値観', '活動', '問い', '次の調査'].map((k, i) => [
            k,
            v[i]
          ])
        )
      );
      return box;
    });
  }
};
