const el = id => document.getElementById(id);
const grid = el('seats');
const form = document.querySelector('form');
let seats = [];
let selected = null;
let dirty = false;
function numberSet(id, limit, label) {
  const value = el(id).value.trim();
  if (!value) return new Set();
  const numbers = value.normalize('NFKC').split(/[\s,、]+/).map(token => /^\d+$/.test(token) ? Number(token) : NaN);
  if (numbers.some(n => !Number.isInteger(n) || n < 1 || n > limit) || new Set(numbers).size !== numbers.length) {
    throw Error(label + 'は範囲内の番号を重複せず入力してください。');
  }
  return new Set(numbers);
}
function render() {
  grid.replaceChildren();
  seats.forEach((seat, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seat';
    button.dataset.index = index;
    button.style.gridColumn = seat.column;
    button.style.gridRow = seat.row;
    button.textContent = seat.blocked ? '使用不可' : (seat.person || '空席');
    button.setAttribute('aria-label', (index + 1) + '番席、' + button.textContent);
    button.setAttribute('aria-pressed', String(selected === index));
    button.disabled = seat.blocked || dirty;
    grid.append(button);
  });
}
function createPlan() {
  try {
    const rows = el('rows').valueAsNumber;
    const cols = el('cols').valueAsNumber;
    const people = el('people').valueAsNumber;
    const capacity = rows * cols;
    if (capacity > 120) throw Error('座席は120席以内にしてください。');
    const absent = numberSet('absent', people, '欠席者');
    const blocked = numberSet('blocked', capacity, '使用しない席');
    const aisles = numberSet('aisles', cols - 1, '通路を置く列');
    if (people - absent.size > capacity - blocked.size) throw Error('出席者の人数が使用できる席数を超えています。');
    const names = el('names').value.trimEnd().split(/\r?\n/);
    if (names.length > people || names.some(s => Array.from(s.trim()).length > 30)) throw Error('名前は人数分以内、1人30文字までです。');
    const present = [];
    for (let id = 1; id <= people; id++) {
      if (!absent.has(id)) present.push(names[id-1]?.trim() ? id + ' ' + names[id-1].trim() : String(id));
    }
    const tracks = [];
    const columns = [];
    for (let col = 1; col <= cols; col++) {
      tracks.push('minmax(0, 1fr)');
      columns.push(tracks.length);
      if (aisles.has(col)) tracks.push('minmax(0, .25fr)');
    }
    let next = 0;
    seats = Array.from({ length: capacity }, (_, i) => ({
      column: columns[i % cols], row: Math.floor(i / cols) + 1, blocked: blocked.has(i + 1),
      person: blocked.has(i + 1) ? '' : present[next++] || ''
    }));
    grid.style.gridTemplateColumns = tracks.join(' ');
    grid.style.minWidth = (cols * 2.9 + aisles.size * .7) + 'rem';
    dirty = false;
    selected = null;
    el('print').disabled = false;
    render();
    el('status').textContent = '出席' + present.length + '人、使用可能' + (capacity - blocked.size) + '席。2席を選ぶと交換します。';
  } catch (error) {
    el('status').textContent = error.message;
  }
}
grid.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || button.disabled) return;
  const index = Number(button.dataset.index);
  if (selected === null) {
    selected = index;
    el('status').textContent = (index + 1) + '番席を選択しました。相手の席を選んでください。';
  } else if (selected === index) {
    selected = null;
    el('status').textContent = '選択を解除しました。';
  } else {
    [seats[selected].person, seats[index].person] = [seats[index].person, seats[selected].person];
    el('status').textContent = (selected + 1) + '番席と' + (index + 1) + '番席を交換しました。';
    selected = null;
  }
  render();
  grid.children[index].focus();
});
form.addEventListener('input', () => {
  dirty = true;
  selected = null;
  render();
  el('print').disabled = true;
  el('status').textContent = '「座席表を作成」で変更を反映してください。';
});
form.addEventListener('submit', event => { event.preventDefault(); createPlan(); });
form.addEventListener('reset', () => setTimeout(createPlan, 0));
el('print').addEventListener('click', () => window.print());
createPlan();
