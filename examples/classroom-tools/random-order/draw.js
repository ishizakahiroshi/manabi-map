const form = document.querySelector('form');
const names = document.getElementById('names');
const statusLine = document.getElementById('status');
const preview = document.getElementById('preview');
const historyList = document.getElementById('history');
const start = document.getElementById('start');
const draw = document.getElementById('draw');
const reveal = document.getElementById('reveal');
const print = document.getElementById('print');
let order = [];
let drawn = 0;
let changed = false;

function updateButtons() {
  draw.disabled = changed || drawn >= order.length;
  reveal.disabled = draw.disabled;
  print.disabled = changed || drawn === 0;
}

function render(message) {
  historyList.replaceChildren();
  for (const candidate of order.slice(0, drawn)) {
    const li = document.createElement('li');
    li.textContent = candidate.label;
    li.dataset.id = candidate.id;
    historyList.append(li);
  }
  document.getElementById('counts').textContent = '抽選済み ' + drawn + '件 ／ 残り ' + (order.length - drawn) + '件';
  preview.hidden = order.length === 0;
  start.textContent = order.length ? '再抽選する（順番を作り直す）' : '抽選を始める';
  updateButtons();
  statusLine.textContent = message;
}

names.addEventListener('input', () => {
  changed = true;
  names.setCustomValidity('');
  updateButtons();
  statusLine.textContent = order.length ? '候補を変更しました。「再抽選する」で新しい順番を作ります。' : '候補を確認して抽選を始めてください。';
});

form.addEventListener('submit', event => {
  event.preventDefault();
  const lines = names.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!lines.length || lines.length > 120 || lines.some(s => Array.from(s).length > 40)) {
    names.setCustomValidity('空行を除いて1〜120件、各40文字以内にしてください。');
    names.reportValidity();
    return;
  }
  const counts = new Map();
  for (const name of lines) counts.set(name, (counts.get(name) || 0) + 1);
  order = lines.map((name, index) => ({
    id: index + 1,
    label: counts.get(name) > 1 ? name + '（候補' + (index + 1) + '）' : name
  }));
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  drawn = 0;
  changed = false;
  render(order.length + '件の順番が決まりました。');
  draw.focus();
});

draw.addEventListener('click', () => {
  if (draw.disabled) return;
  drawn++;
  render(drawn + '番目は「' + order[drawn - 1].label + '」。残り' + (order.length - drawn) + '件です。');
  if (drawn === order.length) print.focus();
});
reveal.addEventListener('click', () => {
  drawn = order.length;
  render('すべての順番を表示しました。');
  print.focus();
});
form.addEventListener('reset', () => {
  names.setCustomValidity('');
  order = [];
  drawn = 0;
  changed = false;
  render('候補を初期値に戻しました。');
});
print.addEventListener('click', () => window.print());
