const byId = id => document.getElementById(id);
const val = id => byId(id).value;
function node(tag, value, className) {
  const el = document.createElement(tag);
  if (value !== undefined) el.textContent = value;
  if (className) el.className = className;
  return el;
}
function numeric(value, min, max) {
  const s = String(value).trim();
  if (!s || !/^-?\d+$/.test(s) || !Number.isSafeInteger(Number(s)) || Number(s) < min || Number(s) > max) throw Error(min + '〜' + max + ' の整数を入力してください。');
  return Number(s);
}
function words(raw) { return raw.trim() ? raw.trim().split(/[\s,、]+/) : []; }
function integers(raw, maxCount, min, max) {
  const values = words(raw);
  if (values.length > maxCount) throw Error('入力は' + maxCount + '個までです。');
  return values.map(s => numeric(s, min, max));
}
function dataTable(headings, rows) {
  const table = node('table');
  const head = table.createTHead().insertRow();
  for (const name of headings) { const th = node('th', name); th.scope = 'col'; head.append(th); }
  const body = table.createTBody();
  for (const row of rows) { const tr = body.insertRow(); for (const value of row) tr.append(node('td', value)); }
  return table;
}
function action(label, callback) {
  const btn = node('button', label);
  btn.type = 'button';
  btn.addEventListener('click', callback);
  return btn;
}
function sequencePlayer(length, describe) {
  const section = node('section');
  const controls = node('div', undefined, 'actions no-print');
  const content = node('div');
  content.setAttribute('aria-live', 'polite');
  let position = 0;
  function show(i) {
    position = i;
    const display = describe(i);
    content.replaceChildren(node('p', (i + 1) + ' / ' + length + ' 手'), ...display);
    prev.disabled = i === 0;
    next.disabled = i === length - 1;
  }
  const prev = action('前の手', () => show(position - 1));
  const next = action('次の手', () => show(position + 1));
  controls.append(prev, next, action('最初の手', () => show(0)), action('最後の手', () => show(length - 1)));
  section.append(controls, content);
  show(0);
  return section;
}
function lab(render, reset = () => {}) {
  const form = document.querySelector('form');
  const result = byId('result');
  const status = byId('status');
  function run() {
    if (!form.reportValidity()) { byId('print').disabled = true; return; }
    try {
      result.replaceChildren(...render());
      byId('print').disabled = false;
      status.textContent = '実験結果を更新しました。';
    } catch (e) {
      status.textContent = e.message;
      byId('print').disabled = true;
    }
  }
  form.addEventListener('submit', event => { event.preventDefault(); run(); });
  form.addEventListener('input', () => {
    byId('print').disabled = true;
    status.textContent = '「実行」で結果を更新できます。';
  });
  form.addEventListener('reset', () => setTimeout(() => { reset(); run(); }, 0));
  byId('print').addEventListener('click', () => window.print());
  reset(); run();
  return run;
}
