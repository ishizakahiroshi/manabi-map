const textField = (label, optional = false) => ({
  label,
  type: 'text',
  optional
});
const memo = (label, optional = false) => ({
  label,
  type: 'textarea',
  optional
});
const amount = (label, min, max, step = '1', optional = false) => ({
  label,
  type: 'number',
  min,
  max,
  step,
  optional
});
const choices = (label, options) => ({ label, type: 'select', options });
const day = (label, optional = false) => ({ label, type: 'date', optional });
function ui(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}
function table(headers, rows) {
  const t = ui('table');
  const head = t.createTHead().insertRow();
  for (const label of headers) {
    const th = ui('th', label);
    th.scope = 'col';
    head.append(th);
  }
  const body = t.createTBody();
  for (const values of rows) {
    const tr = body.insertRow();
    for (const value of values) tr.insertCell().textContent = value;
  }
  return t;
}
function blocks(items) {
  const section = ui('div');
  for (const [heading, body] of items)
    section.append(ui('h3', heading), ui('p', body || '（未記入）'));
  return section;
}
function drawing(viewBox, label) {
  return shape('svg', { viewBox, role: 'img', 'aria-label': label });
}
function shape(tag, attrs, text) {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}
function insist(condition, message) {
  if (!condition) throw Error(message);
}
function total(values) {
  return values.reduce((sum, n) => sum + n, 0);
}
const yen = (n) => n.toLocaleString('ja-JP') + '円';
function fraction(str) {
  const m = /^(\d{1,9})(?:\/(\d{1,9})|\.(\d{1,6}))?$/.exec(str);
  insist(
    m,
    '数量は正の整数、小数（6桁まで）、または 1/3 のような分数で入力してください。'
  );
  const denom = m[2] ? BigInt(m[2]) : 10n ** BigInt((m[3] || '').length);
  const num = m[3] ? BigInt(m[1] + m[3]) : BigInt(m[1]);
  insist(num > 0n && denom > 0n, '分子・分母は正の数にしてください。');
  return [num, denom];
}
function ratioText(n, d) {
  let a = n,
    b = d;
  while (b) {
    const next = a % b;
    a = b;
    b = next;
  }
  n /= a;
  d /= a;
  return d === 1n ? String(n) : n + '/' + d;
}
function downloadJson(name, value) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' })
  );
  const a = ui('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
