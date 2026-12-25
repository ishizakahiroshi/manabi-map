const editor = document.getElementById('rows');
const addButton = document.getElementById('add');
const initialRows = [['A', '2'], ['B', '3'], ['C', '5']];
const kinds = { bar: '棒グラフ', line: '折れ線グラフ', pie: '円グラフ' };

function markChanged() {
  editor.dispatchEvent(new Event('input', { bubbles: true }));
}

function refreshControls() {
  Array.from(editor.rows).forEach((row, index) => {
    const [name, value] = row.querySelectorAll('input');
    name.setAttribute('aria-label', (index + 1) + '行目の項目');
    value.setAttribute('aria-label', (index + 1) + '行目の数値');
    const button = row.querySelector('button');
    button.setAttribute('aria-label', (index + 1) + '行目を削除');
    button.disabled = editor.rows.length === 1;
  });
  addButton.disabled = editor.rows.length >= 50;
}

function addRow(name = '', value = '') {
  const row = editor.insertRow();
  for (const [text, limit] of [[name, 80], [value, 40]]) {
    const input = document.createElement('input');
    input.defaultValue = text;
    input.required = true;
    input.maxLength = limit;
    row.insertCell().append(input);
  }
  row.cells[1].firstChild.inputMode = 'decimal';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '削除';
  remove.addEventListener('click', () => {
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    refreshControls();
    next.querySelector('input').focus();
    markChanged();
  });
  row.insertCell().append(remove);
  return row;
}

function restoreEditor() {
  editor.replaceChildren();
  for (const [name, value] of initialRows) addRow(name, value);
  refreshControls();
}

restoreEditor();
addButton.addEventListener('click', () => {
  addRow().querySelector('input').focus();
  refreshControls();
  markChanged();
});
document.querySelector('form').addEventListener('reset', restoreEditor);

function svgPart(tag, attrs, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

function color(index) {
  return 'hsl(' + ((174 + index * 137.5) % 360) + ' 56% 37%)';
}

function plotPie(svg, fractions) {
  const cx = 220, cy = 116, radius = 98;
  let angle = -Math.PI / 2;
  for (const [i, fraction] of fractions.entries()) {
    if (!fraction) continue;
    const end = angle + fraction * Math.PI * 2;
    const point = a => [cx + radius * Math.cos(a), cy + radius * Math.sin(a)].join(' ');
    if (fraction === 1) {
      svg.append(svgPart('circle', { cx, cy, r: radius, fill: color(i) }));
    } else {
      const d = 'M' + cx + ' ' + cy + 'L' + point(angle) + 'A' + radius + ' ' + radius + ' 0 ' + Number(fraction > .5) + ' 1 ' + point(end) + 'Z';
      svg.append(svgPart('path', { d, fill: color(i), stroke: 'white' }));
    }
    if (fraction >= .055) {
      const middle = (angle + end) / 2;
      const label = svgPart('text', { x: cx + 67 * Math.cos(middle), y: cy + 67 * Math.sin(middle), 'text-anchor': 'middle' }, i + 1);
      label.style.fill = 'white';
      svg.append(label);
    }
    angle = end;
  }
}

function plotCartesian(svg, rows, scaled, magnitude, kind) {
  const left = 68, right = 431, top = 18, bottom = 203;
  const min = Math.min(0, ...scaled);
  const max = Math.max(0, ...scaled) || (min === 0 ? 1 : 0);
  const y = value => bottom - (value - min) / (max - min) * (bottom - top);
  const step = (right - left) / rows.length;
  const x = i => left + (i + .5) * step;
  for (const tick of new Set([min, 0, max])) {
    svg.append(svgPart('line', { x1: left, x2: right, y1: y(tick), y2: y(tick), stroke: tick === 0 ? '#233f39' : '#bdcfc7' }));
    const value = tick * magnitude;
    const label = Math.abs(value) >= 1e6 || (value !== 0 && Math.abs(value) < .001)
      ? value.toExponential(1) : Number(value.toPrecision(3));
    svg.append(svgPart('text', { x: left - 4, y: y(tick) + 4, 'text-anchor': 'end' }, label));
  }
  if (kind === 'line') {
    svg.append(svgPart('polyline', { points: scaled.map((v,i) => x(i) + ',' + y(v)).join(' '), fill: 'none', stroke: '#17655b', 'stroke-width': 2 }));
  }
  scaled.forEach((v,i) => {
    if (kind === 'line') svg.append(svgPart('circle', { cx: x(i), cy: y(v), r: 3, fill: '#17655b' }));
    else svg.append(svgPart('rect', { x: x(i) - step * .32, y: Math.min(y(v), y(0)), width: step * .64, height: Math.abs(y(v) - y(0)), fill: '#17655b' }));
    if (i % Math.ceil(rows.length / 10) === 0 || i === rows.length - 1) {
      svg.append(svgPart('text', { x: x(i), y: bottom + 21, 'text-anchor': 'middle' }, i + 1));
    }
  });
}

function makePages() {
  const kind = field('kind').value;
  const rows = Array.from(editor.rows, (row, i) => {
    const [name, text] = Array.from(row.querySelectorAll('input'), input => input.value.trim());
    if (!name) throw Error((i + 1) + '行目の項目名を入力してください。');
    const value = Number(text);
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(value)) {
      throw Error((i + 1) + '行目の数値を確認してください。');
    }
    return { name, value };
  });
  // Scaling before adding also supports finite values whose unscaled sum would overflow.
  const magnitude = Math.max(...rows.map(r => Math.abs(r.value))) || 1;
  const scaled = rows.map(r => r.value / magnitude);
  const total = scaled.reduce((sum, v) => sum + v, 0);
  const pie = kind === 'pie';
  if (pie && (rows.some(r => r.value < 0) || total <= 0)) {
    throw Error('円グラフには0以上の数値を入力し、合計を0より大きくしてください。');
  }
  const fractions = pie ? scaled.map(v => v / total) : [];
  const svg = svgPart('svg', { viewBox: '0 0 440 235', role: 'img', 'aria-label': kinds[kind] + '。番号に対応する項目と数値は下の表にあります。' });
  if (pie) plotPie(svg, fractions);
  else plotCartesian(svg, rows, scaled, magnitude, kind);

  const sheet = element('section');
  sheet.className = 'sheet';
  sheet.append(element('h2', kinds[kind]), svg);
  const table = element('table');
  table.append(element('caption', 'グラフの数値表'));
  const head = table.createTHead().insertRow();
  for (const title of pie ? ['番号','項目','数値','割合'] : ['番号','項目','数値']) {
    const th = element('th', title);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  rows.forEach((row,i) => {
    const tr = body.insertRow();
    tr.insertCell().textContent = i + 1;
    const nameCell = tr.insertCell();
    if (pie) {
      const swatch = element('span');
      swatch.className = 'swatch';
      swatch.style.background = color(i);
      nameCell.append(swatch);
    }
    nameCell.append(row.name);
    tr.insertCell().textContent = row.value;
    if (pie) tr.insertCell().textContent = Number((fractions[i] * 100).toFixed(2)) + '%';
  });
  sheet.append(table);
  return { pages: [sheet], description: rows.length + '項目の' + kinds[kind] + 'を作成しました。' };
}
