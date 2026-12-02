const get = id => document.getElementById(id);
const fields = [
  ['title', '題名'], ['question', '問い'], ['hypothesis', '予想'], ['method', '方法'],
  ['observation', '観察'], ['result', '結果'], ['discussion', '考察'], ['sources', '出典・参考資料'], ['nextQuestion', '次の問い']
];

function validate(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('研究ノートの内容を確認してください。');
  return Object.fromEntries(fields.map(([id]) => {
    const required = id === 'title';
    return [id, jsonFile.string(value[id] === undefined && !required ? '' : value[id], required ? 120 : 3000, required)];
  }));
}

function readNotebook() {
  return validate(Object.fromEntries(fields.map(([id]) => [id, get(id).value])));
}

function render(notebook) {
  const title = document.createElement('h2');
  title.textContent = notebook.title;
  const entries = document.createDocumentFragment();
  for (const [id, label] of fields.slice(1)) {
    const entry = document.createElement('section');
    entry.className = 'entry';
    const heading = document.createElement('h3');
    heading.textContent = label;
    const text = document.createElement('p');
    text.textContent = notebook[id];
    entry.append(heading, text);
    entries.append(entry);
  }
  get('preview').replaceChildren(title, entries);
  get('print').disabled = false;
}
function update() {
  try {
    render(readNotebook());
    get('status').textContent = '研究ノートの見本を更新しました。';
  } catch (error) {
    get('status').textContent = error.message;
    get('print').disabled = true;
  }
}
get('editor').addEventListener('input', () => {
  get('print').disabled = true;
  get('status').textContent = '「見本を更新」で印刷できます。';
});
get('editor').addEventListener('submit', event => { event.preventDefault(); update(); });
get('editor').addEventListener('reset', () => setTimeout(update, 0));
get('print').addEventListener('click', () => window.print());
jsonFile.setup({
  format: 'manabi-map-research-notebook',
  read: () => ({ notebook: readNotebook() }),
  load: data => {
    const notebook = validate(data.notebook);
    for (const [id] of fields) get(id).value = notebook[id];
    render(notebook);
  }
});
update();
