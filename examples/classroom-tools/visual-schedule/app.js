const spec = {
  slug: 'visual-schedule',
  title: '絵で見る予定表',
  rowName: '活動',
  columns: [
    textField('活動名'),
    choices('絵', ['読む', '書く', '移動', '休憩']),
    textField('時刻（HH:MM・任意）', true)
  ],
  rows: [
    ['図書室に行く', '移動', '09:00'],
    ['本を選ぶ', '読む', ''],
    ['ノートに書く', '書く', '09:40']
  ],
  render(_, rows) {
    const paths = {
      読む: 'M2 4 Q7 3 12 6 Q17 3 22 4 V18 Q17 17 12 20 Q7 17 2 18 Z M12 6 V20',
      書く: 'M3 20 L4 15 L16 3 L20 7 L8 19 Z M15 4 L19 8',
      移動: 'M2 12 H20 M13 5 L20 12 L13 19',
      休憩: 'M3 7 H16 V14 Q16 19 10 19 H9 Q3 19 3 14 Z M16 8 Q24 7 20 13 H16 M2 21 H20'
    };
    const list = ui('ol');
    for (const [name, pic, time] of rows) {
      insist(
        !time || /^([01]\d|2[0-3]):[0-5]\d$/.test(time),
        '時刻は00:00〜23:59で入力してください。'
      );
      const item = ui('li');
      const icon = drawing('0 0 24 24', pic);
      icon.style.cssText =
        'width:3em;height:3em;display:inline-block;vertical-align:middle;margin:.5em';
      icon.append(
        shape('path', {
          d: paths[pic],
          stroke: '#204d41',
          'stroke-width': 1.6,
          fill: 'none'
        })
      );
      item.append(
        icon,
        ui('strong', (time ? time + '　' : '') + name),
        ui('span', '　' + pic)
      );
      list.append(item);
    }
    return [list];
  }
};
