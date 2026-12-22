const initialItems = ['ノート', '筆箱', '連絡帳'];
const form = document.querySelector('form');
const title = document.getElementById('title');
const newItems = document.getElementById('new-items');
const list = document.getElementById('items');
const print = document.getElementById('print');
const printMarks = document.getElementById('print-marks');
const statusLine = document.getElementById('status');
let entries = [];
let nextId = 0;

function append(text) {
  entries.push({ id: ++nextId, text, checked: false });
}

function updateHeading() {
  const heading = title.value.trim();
  document.getElementById('sheet-title').textContent = heading || 'チェックリスト';
  title.setCustomValidity(heading ? '' : '表題を入力してください。');
  print.disabled = !heading || entries.length === 0 || newItems.value.trim() !== '';
}

function render(focusId, action) {
  list.replaceChildren();
  entries.forEach((entry, index) => {
    const li = document.createElement('li');
    li.dataset.id = entry.id;
    const label = document.createElement('label');
    label.className = 'item-label';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = entry.checked;
    const mark = document.createElement('span');
    mark.className = 'paper-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = entry.checked && printMarks.checked ? '☑' : '□';
    const text = document.createElement('span');
    text.className = 'item-text';
    text.textContent = entry.text;
    label.append(checkbox, mark, text);
    const controls = document.createElement('div');
    controls.className = 'item-controls no-print';
    for (const [operation, caption] of [['up', '上へ'], ['down', '下へ'], ['remove', '削除']]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = operation;
      button.textContent = caption;
      button.setAttribute('aria-label', (index + 1) + '番目の「' + entry.text + '」を' + caption);
      button.disabled = (operation === 'up' && index === 0) || (operation === 'down' && index === entries.length - 1);
      controls.append(button);
    }
    li.append(label, controls);
    list.append(li);
  });
  updateHeading();
  document.getElementById('counts').textContent = 'チェック済み ' + entries.filter(e => e.checked).length + ' / ' + entries.length + '件';
  if (focusId !== undefined) {
    const row = list.querySelector('[data-id="' + focusId + '"]');
    const button = row?.querySelector('button[data-action="' + action + '"]:enabled');
    (button || row?.querySelector('input') || newItems).focus();
  }
}

list.addEventListener('change', event => {
  if (!event.target.matches('input[type="checkbox"]')) return;
  const id = Number(event.target.closest('li').dataset.id);
  const entry = entries.find(item => item.id === id);
  entry.checked = event.target.checked;
  render(id);
});

list.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const id = Number(button.closest('li').dataset.id);
  const index = entries.findIndex(item => item.id === id);
  const action = button.dataset.action;
  if (action === 'remove') {
    entries.splice(index, 1);
    newItems.setCustomValidity('');
    render(entries[Math.min(index, entries.length - 1)]?.id ?? 0, action);
    statusLine.textContent = '項目を削除しました。';
  } else {
    const to = action === 'up' ? index - 1 : index + 1;
    if (to < 0 || to >= entries.length) return;
    [entries[index], entries[to]] = [entries[to], entries[index]];
    render(id, action);
    statusLine.textContent = (to + 1) + '番目に移しました。';
  }
});
newItems.addEventListener('input', () => {
  newItems.setCustomValidity('');
  statusLine.textContent = newItems.value.trim() ? '「項目を追加」でリストに反映します。' : '';
  updateHeading();
});
title.addEventListener('input', updateHeading);
printMarks.addEventListener('change', () => render());
form.addEventListener('submit', event => {
  event.preventDefault();
  const texts = newItems.value.split(/\r?\n/).map(text => text.trim()).filter(Boolean);
  if (!texts.length || texts.length + entries.length > 100 || texts.some(text => Array.from(text).length > 120)) {
    const message = !texts.length ? '追加する項目を入力してください。' : '各項目は120文字まで、全体で100件までです。';
    newItems.setCustomValidity(message);
    newItems.reportValidity();
    statusLine.textContent = message;
    return;
  }
  texts.forEach(append);
  newItems.value = '';
  render();
  statusLine.textContent = texts.length + '件を追加しました。';
  newItems.focus();
});
function resetList() {
  entries = [];
  nextId = 0;
  initialItems.forEach(append);
  newItems.setCustomValidity('');
  statusLine.textContent = '';
  render();
}
form.addEventListener('reset', () => setTimeout(resetList, 0));
print.addEventListener('click', () => window.print());
resetList();
