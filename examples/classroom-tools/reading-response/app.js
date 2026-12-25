function makePages() {
  const book = field('book').value.trim();
  if (!book) throw Error('本の題を入力してください。');
  const materials = [
    ['facts', '本の中で起きたこと'], ['feelings', '自分の感想'],
    ['reason', 'そう思った理由'], ['experience', '自分の経験とのつながり']
  ];
  const sheet = element('article');
  sheet.className = 'sheet roster response';
  sheet.append(element('h2', book));
  const list = element('dl');
  let filled = 0;
  for (const [id, label] of materials) {
    const value = field(id).value;
    const hasText = Boolean(value.trim());
    const item = element('div');
    const content = element('dd', hasText ? value : '未記入');
    if (!hasText) content.className = 'blank';
    else filled++;
    item.append(element('dt', label), content);
    list.append(item);
  }
  sheet.append(list);
  return { pages: [sheet], description: '感想文の材料をまとめました（記入済み ' + filled + ' / 4項目）。' };
}
