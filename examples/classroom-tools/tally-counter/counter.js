const form = document.querySelector('form');
const names = document.querySelector('#names');
const results = document.querySelector('#results');
const totalCell = document.querySelector('#total');
const statusLine = document.querySelector('#status');
const undo = document.querySelector('#undo');
const printButton = document.querySelector('#print');
const exportButton = document.querySelector('#export');
let items = [];
let lastEdit = null;
let dirty = false;

function percentage(count, total) {
  return total ? Number((count / total * 100).toFixed(2)) : null;
}

function updateNumbers() {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  totalCell.textContent = total;
  items.forEach((item, index) => {
    const row = results.rows[index];
    row.cells[1].textContent = item.count;
    const ratio = percentage(item.count, total);
    row.cells[2].textContent = ratio === null ? '' : ratio + '%';
    const [plus, minus] = row.querySelectorAll('button');
    plus.disabled = dirty || total >= Number.MAX_SAFE_INTEGER;
    minus.disabled = dirty || item.count === 0;
  });
  undo.disabled = dirty || lastEdit === null;
  exportButton.disabled = dirty;
  printButton.disabled = dirty;
}

function change(item, delta) {
  if (dirty || item.count + delta < 0) return;
  lastEdit = { item, before: item.count };
  item.count += delta;
  updateNumbers();
  statusLine.textContent = item.name + ' ' + item.count + '件、合計 ' + totalCell.textContent + '件。';
}

function showItems() {
  results.replaceChildren();
  for (const item of items) {
    const row = results.insertRow();
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = item.name;
    row.append(heading);
    row.insertCell();
    row.insertCell();
    const cell = row.insertCell();
    cell.className = 'no-print';
    const controls = document.createElement('div');
    controls.className = 'adjust';
    cell.append(controls);
    for (const delta of [1, -1]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = delta === 1 ? '＋1' : '−1';
      button.setAttribute('aria-label', item.name + (delta === 1 ? 'を1件増やす' : 'を1件減らす'));
      button.addEventListener('click', () => change(item, delta));
      controls.append(button);
    }
  }
  updateNumbers();
}

function applyNames() {
  const labels = names.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!labels.length || labels.length > 20) {
    statusLine.textContent = '項目を1〜20件入力してください。';
    return;
  }
  if (new Set(labels).size !== labels.length || labels.some(label => label.length > 80)) {
    statusLine.textContent = '項目は異なる名前で、1件80文字以内にしてください。';
    return;
  }
  const previous = new Map(items.map(item => [item.name, item.count]));
  items = labels.map(name => ({ name, count: previous.get(name) ?? 0 }));
  lastEdit = null;
  dirty = false;
  showItems();
  statusLine.textContent = labels.length + '項目を集計できます。';
}

names.addEventListener('input', () => {
  dirty = true;
  updateNumbers();
  statusLine.textContent = '項目名を変更しました。「項目を反映」で更新してください。';
});
form.addEventListener('submit', event => {
  event.preventDefault();
  applyNames();
});
form.addEventListener('reset', () => setTimeout(() => {
  items = [];
  applyNames();
}, 0));
undo.addEventListener('click', () => {
  if (!lastEdit) return;
  const { item, before } = lastEdit;
  item.count = before;
  lastEdit = null;
  updateNumbers();
  statusLine.textContent = '取り消しました。' + item.name + 'は' + item.count + '件です。';
});
printButton.addEventListener('click', () => window.print());
exportButton.addEventListener('click', () => {
  const total = items.reduce((sum, item) => sum + item.count, 0);
  const data = { total, categories: items.map(({name,count}) => ({ name, count, percentage: percentage(count, total) })) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tally-results.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
applyNames();
