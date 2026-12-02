const form = document.querySelector('form');
const settings = document.querySelector('#settings');
const entries = document.querySelector('#entries');
const result = document.querySelector('#result');
const statusLine = document.querySelector('#status');
const printButton = document.querySelector('#print');
let saved = null;
function control(spec, value) {
  const label = ui('label', spec.label);
  const input = ui(
    spec.type === 'textarea'
      ? 'textarea'
      : spec.type === 'select'
        ? 'select'
        : 'input'
  );
  if (spec.type === 'select')
    for (const option of spec.options) input.add(new Option(option, option));
  else if (spec.type !== 'textarea') input.type = spec.type;
  if (spec.type === 'text' || spec.type === 'textarea')
    input.maxLength = spec.type === 'text' ? 180 : 12000;
  if (spec.type === 'textarea') input.rows = 4;
  if (spec.type === 'date') {
    input.min = '0001-01-01';
    input.max = '9999-12-31';
  }
  if (spec.type === 'number') {
    input.min = spec.min;
    input.max = spec.max;
    input.step = spec.step;
  }
  input.required = !spec.optional;
  input.value = value ?? (spec.type === 'select' ? spec.options[0] : '');
  label.append(input);
  return label;
}
const inputsOf = (node) =>
  Array.from(node.querySelectorAll('input,select,textarea'));
function read(node) {
  return inputsOf(node).map((input) => {
    if (input.type === 'number')
      return input.value === '' ? null : input.valueAsNumber;
    if (input.required && !input.value.trim())
      throw Error('空白だけの入力を確認してください。');
    return input.tagName === 'TEXTAREA' ? input.value : input.value.trim();
  });
}
function invalidate() {
  printButton.disabled = true;
  if (spec.exportable) document.querySelector('#save').disabled = true;
  statusLine.textContent =
    '入力を変更しました。「更新」で結果を確認してください。';
}
function renumber() {
  Array.from(entries.children).forEach((node, i) => {
    node.querySelector('legend').textContent = spec.rowName + ' ' + (i + 1);
    node.querySelector('[data-up]').disabled = i === 0;
    node.querySelector('[data-down]').disabled =
      i === entries.childElementCount - 1;
    node.querySelector('[data-remove]').disabled =
      entries.childElementCount <= 1;
  });
  document.querySelector('#add').disabled =
    entries.childElementCount >= (spec.max || 40);
}
function add(values = []) {
  const row = ui('fieldset');
  row.className = 'entry';
  row.append(ui('legend'));
  const fields = ui('div');
  fields.className = 'fields';
  spec.columns.forEach((f, i) => fields.append(control(f, values[i])));
  row.append(fields);
  const buttons = ui('div');
  buttons.className = 'actions';
  for (const [action, caption] of [
    ['up', '上へ'],
    ['down', '下へ'],
    ['remove', 'この行を削除']
  ]) {
    const b = ui('button', caption);
    b.type = 'button';
    b.dataset[action] = '';
    b.addEventListener('click', () => {
      if (action === 'up')
        entries.insertBefore(row, row.previousElementSibling);
      if (action === 'down') entries.insertBefore(row.nextElementSibling, row);
      if (action === 'remove') row.remove();
      renumber();
      invalidate();
      (row.isConnected
        ? row.querySelector('input, select, textarea')
        : entries.querySelector('input, select, textarea')
      )?.focus();
    });
    buttons.append(b);
  }
  row.append(buttons);
  entries.append(row);
  renumber();
  return row;
}
function generate() {
  if (!form.reportValidity()) return;
  try {
    const params = read(settings),
      rows = Array.from(entries.children, read);
    const output = spec.render(params, rows);
    result.replaceChildren(ui('h2', spec.title), ...output);
    saved = { version: 1, tool: spec.slug, params, rows: spec.exportRows ? spec.exportRows(rows) : rows };
    statusLine.textContent = '更新しました。';
    printButton.disabled = false;
    if (spec.exportable) document.querySelector('#save').disabled = false;
  } catch (e) {
    invalidate();
    statusLine.textContent = e.message;
  }
}
function reset() {
  settings.replaceChildren();
  entries.replaceChildren();
  (spec.fields || []).forEach((s, i) =>
    settings.append(control(s, spec.defaults?.[i]))
  );
  for (const row of spec.rows || []) add(row);
  generate();
}
document.querySelector('#row-tools').hidden = !spec.columns;
document.querySelector('#add').addEventListener('click', () => {
  const row = add();
  invalidate();
  row.querySelector('input,select,textarea').focus();
});
form.addEventListener('input', invalidate);
form.addEventListener('submit', (e) => {
  e.preventDefault();
  generate();
});
form.addEventListener('reset', (e) => {
  e.preventDefault();
  reset();
});
printButton.addEventListener('click', () => window.print());
document.querySelector('#save').hidden = !spec.exportable;
document.querySelector('#save').addEventListener('click', () => {
  if (saved) downloadJson(spec.slug + '.json', saved);
});
reset();
