const spec = {
  slug: 'composition-outline',
  title: '作文の組み立てカード',
  rowName: '段落',
  columns: [
    choices('役割', ['導入', '本論', '結び']),
    textField('小見出し'),
    memo('書きたい内容')
  ],
  rows: [
    ['導入', 'きっかけ', '雨上がりの景色に気づいた。'],
    ['本論', '観察', '葉に残った水を見比べた。'],
    ['結び', '気づき', '場所によって違いがあった。']
  ],
  render(_, rows) {
    return [
      table(
        ['順番', '役割', '段落'],
        rows.map(([r, n, b], i) => [i + 1, r, n + '\n' + b])
      )
    ];
  }
};
