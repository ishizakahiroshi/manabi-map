function svgNode(tag, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function learningPaper() {
  const landscape = field('orientation').value === 'landscape';
  const width = landscape ? 273 : 186;
  const height = landscape ? 186 : 273;
  const cell = numeric('spacing');
  const cols = Math.floor(width / cell);
  const rows = Math.floor(height / cell);
  const kind = field('kind').value;
  const svg = svgNode('svg', { viewBox: '0 0 ' + width + ' ' + height, 'aria-hidden': true });
  const w = cols * cell;
  const h = rows * cell;
  let lines = '';
  if (kind === 'writing') {
    // Vertical manuscript columns with a narrow gap for notes.
    for (let x = 0; x < w; x += cell) {
      const right = x + cell * 0.82;
      lines += 'M' + x + ' 0V' + h + 'M' + right + ' 0V' + h;
      for (let y = 0; y <= h; y += cell) lines += 'M' + x + ' ' + y + 'H' + right;
    }
  } else {
    for (let y = 0; y <= h; y += cell) lines += 'M0 ' + y + 'H' + w;
    if (kind === 'grid') for (let x = 0; x <= w; x += cell) lines += 'M' + x + ' 0V' + h;
  }
  svg.append(svgNode('path', { d: lines, transform: 'translate(' + (width-w)/2 + ' ' + (height-h)/2 + ')', stroke: '#596673', 'stroke-width': 0.22, fill: 'none' }));
  const pages = Array.from({ length: numeric('pages') }, () => {
    const sheet = element('div');
    sheet.className = 'sheet paper';
    sheet.append(svg.cloneNode(true));
    return sheet;
  });
  const dimensions = kind === 'ruled' ? rows + '段' : cols + '列 × ' + rows + '行';
  return { pages, landscape, description: dimensions + '・' + pages.length + 'ページ' };
}

function labelSheets() {
  const first = numeric('first');
  const last = numeric('last');
  const count = last - first + 1;
  if (count < 1 || count > 200) throw Error('終了番号を開始番号以上にし、札の枚数を200枚以内にしてください。');
  const rows = numeric('rows');
  const cols = numeric('cols');
  const capacity = rows * cols;
  const prefix = field('prefix').value;
  const pages = [];
  for (let start = first; start <= last; start += capacity) {
    const sheet = element('div');
    sheet.className = 'sheet labels';
    sheet.style.setProperty('--cols', cols);
    sheet.style.setProperty('--rows', rows);
    for (let number = start; number < start + capacity && number <= last; number++) {
      const label = element('div');
      label.className = 'label';
      if (prefix) label.append(element('span', prefix));
      label.append(element('strong', number));
      sheet.append(label);
    }
    pages.push(sheet);
  }
  return { pages, description: count + '枚・' + pages.length + 'ページ' };
}

function makePages(tool) {
  return tool === 'learning-paper' ? learningPaper() : labelSheets();
}
