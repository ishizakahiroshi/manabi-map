function namedAmounts(id, maximumRows, maximumValue) {
  const lines = field(id).value.split(/\r?\n/).filter(line => line.trim());
  if (!lines.length || lines.length > maximumRows) throw Error('項目を1〜' + maximumRows + '件入力してください。');
  return lines.map((line, index) => {
    const match = /^(.{1,80}?)\s+(\d{1,7})$/.exec(line.trim());
    if (!match || Number(match[2]) < 1 || Number(match[2]) > maximumValue) {
      throw Error((index + 1) + '件目は、名前に続けて1〜' + maximumValue + 'の整数を入力してください。');
    }
    return { name: match[1].trim(), amount: Number(match[2]) };
  });
}

function planningSheet(title, summary, columns, rows) {
  const sheet = element('section');
  sheet.className = 'sheet plan-sheet';
  sheet.append(element('h2', title), element('p', summary));
  const table = element('table');
  const head = table.createTHead().insertRow();
  for (const column of columns) {
    const cell = element('th', column);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const value of row) tr.insertCell().textContent = value;
  }
  sheet.append(table);
  return { pages: [sheet], description: summary };
}
