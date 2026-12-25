const get = id => document.getElementById(id);
let records = [
  { title: '森の観察ノート', date: '2025-05-01', pages: 20, comment: '葉の形を見比べた。', completed: false },
  { title: '森の観察ノート', date: '2025-05-01', pages: 30, comment: 'さいごまで読めた。', completed: true }
];
let from = '';
let to = '';
let dirty = false;

function dateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) throw Error('実在する日付を入力してください。');
  const stamp = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(stamp.valueOf()) || stamp.toISOString().slice(0, 10) !== value) throw Error('実在する日付を入力してください。');
  return value;
}

function validateRecords(value) {
  if (!Array.isArray(value) || value.length > 200) throw Error('読書記録は200件までです。');
  return value.map(row => {
    if (!Number.isInteger(row?.pages) || row.pages < 0 || row.pages > 100000) throw Error('ページ数は0〜100000の整数で入力してください。');
    if (typeof row.completed !== 'boolean') throw Error('読了の指定を確認してください。');
    return {
      title: jsonFile.string(row.title, 200, true), date: dateString(row.date), pages: row.pages,
      comment: jsonFile.string(row.comment === undefined ? '' : row.comment, 1000), completed: row.completed
    };
  });
}

function selectRecord() {
  const row = records[get('pick').value];
  const today = new Date();
  const localDate = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  get('title').value = row?.title ?? '';
  get('date').value = row?.date ?? localDate;
  get('pages').value = row?.pages ?? 0;
  get('comment').value = row?.comment ?? '';
  get('completed').checked = row?.completed ?? false;
  get('remove').disabled = !row;
  dirty = false;
}

function textElement(tag, value) {
  const el = document.createElement(tag);
  el.textContent = value;
  return el;
}

function summary() {
  const rows = records.filter(row => (!from || from <= row.date) && (!to || row.date <= to));
  const total = rows.reduce((sum, row) => sum + row.pages, 0);
  const completed = rows.filter(row => row.completed).length;
  const view = get('preview');
  view.replaceChildren(textElement('h2', '読書記録'));
  if (from || to) view.append(textElement('p', (from || '最初') + ' 〜 ' + (to || '最新')));
  view.append(textElement('p', rows.length + '件・合計' + total + 'ページ・読了' + completed + '冊'));
  for (const row of rows) {
    const entry = document.createElement('section');
    entry.className = 'reading-entry';
    entry.append(textElement('h3', row.title), textElement('p', row.date + ' ／ ' + row.pages + 'ページ' + (row.completed ? ' ／ 読了' : '')));
    if (row.comment) entry.append(textElement('p', row.comment));
    view.append(entry);
  }
}

function render() {
  get('pick').replaceChildren(new Option('新しい記録', 'new'));
  records.forEach((row, i) => get('pick').add(new Option((i + 1) + '・' + row.date + ' ' + row.title.slice(0, 20), String(i))));
  selectRecord();
  summary();
}

get('pick').addEventListener('change', selectRecord);
get('editor').addEventListener('input', event => {
  if (event.target.id !== 'pick') {
    dirty = true;
    get('status').textContent = '編集した内容は「記録を保存」で追加・更新できます。';
  }
});
get('editor').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const row = validateRecords([{
      title: get('title').value, date: get('date').value, pages: get('pages').valueAsNumber,
      comment: get('comment').value, completed: get('completed').checked
    }])[0];
    if (get('pick').value === 'new') {
      if (records.length >= 200) throw Error('読書記録は200件までです。');
      records.push(row);
    } else {
      records[Number(get('pick').value)] = row;
    }
    render();
    get('status').textContent = '読書記録を保存しました。';
  } catch (error) { get('status').textContent = error.message; }
});
get('remove').addEventListener('click', () => {
  records.splice(Number(get('pick').value), 1);
  render();
  get('status').textContent = '読書記録を削除しました。';
});
get('range').addEventListener('submit', event => {
  event.preventDefault();
  const start = get('from').value;
  const end = get('to').value;
  if (start && end && start > end) {
    get('status').textContent = '終了日を開始日以降にしてください。';
    return;
  }
  from = start;
  to = end;
  summary();
  get('status').textContent = '指定した期間で集計しました。';
});
get('range').addEventListener('reset', () => {
  from = '';
  to = '';
  summary();
  get('status').textContent = '全期間を表示しています。';
});
get('print').addEventListener('click', () => window.print());
jsonFile.setup({
  format: 'manabi-map-reading-log',
  read: () => {
    if (dirty) throw Error('編集中の記録を先に保存してください。');
    return { records };
  },
  load: data => {
    const imported = validateRecords(data.records);
    records = imported;
    get('range').reset();
    render();
  }
});
render();
