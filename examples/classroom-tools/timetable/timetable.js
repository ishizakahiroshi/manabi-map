const weekdays = Array.from('月火水木金土日');
const daysField = document.querySelector('#days');
const periodsField = document.querySelector('#periods');
const dayField = document.querySelector('#day');
const lessons = document.querySelector('#lessons');
const head = document.querySelector('thead');
const body = document.querySelector('tbody');
const slots = weekdays.map(() => Array(12).fill(''));

function setDefaults() {
  slots.forEach(day => day.fill(''));
  slots[0][0] = '国語';
  slots[0][1] = '算数';
}

for (let period = 1; period <= 12; period++) {
  periodsField.add(new Option(period + '時限', period, period === 6, period === 6));
}

function addCell(row, type, content, scope) {
  const cell = document.createElement(type);
  cell.textContent = content;
  if (scope) cell.scope = scope;
  row.append(cell);
}

function renderWeek() {
  const days = Number(daysField.value);
  const periods = Number(periodsField.value);
  const header = document.createElement('tr');
  addCell(header, 'th', '時限', 'col');
  weekdays.slice(0, days).forEach(day => addCell(header, 'th', day, 'col'));
  head.replaceChildren(header);
  body.replaceChildren();
  for (let period = 0; period < periods; period++) {
    const row = body.insertRow();
    addCell(row, 'th', period + 1, 'row');
    for (let day = 0; day < days; day++) addCell(row, 'td', slots[day][period]);
  }
}

function renderEditor() {
  const day = Math.min(Number(dayField.value), Number(daysField.value) - 1);
  dayField.replaceChildren(...weekdays.slice(0, Number(daysField.value)).map((name, i) => new Option(name + '曜日', i)));
  dayField.value = String(day);
  document.querySelector('#day-label').textContent = weekdays[day] + '曜日の授業';
  lessons.replaceChildren();
  for (let period = 0; period < Number(periodsField.value); period++) {
    const label = document.createElement('label');
    label.textContent = (period + 1) + '時限';
    const input = document.createElement('input');
    input.maxLength = 30;
    input.value = slots[day][period];
    input.addEventListener('input', () => {
      slots[day][period] = input.value;
      body.rows[period].cells[day + 1].textContent = input.value;
    });
    label.append(input);
    lessons.append(label);
  }
  renderWeek();
}

for (const select of [daysField, periodsField, dayField]) select.addEventListener('change', renderEditor);
document.querySelector('form').addEventListener('submit', event => event.preventDefault());
document.querySelector('form').addEventListener('reset', () => {
  setDefaults();
  setTimeout(renderEditor, 0);
});
document.querySelector('#print').addEventListener('click', () => window.print());
document.querySelector('#export').addEventListener('click', () => {
  const days = weekdays.slice(0, Number(daysField.value));
  const periods = Number(periodsField.value);
  const schedule = Object.fromEntries(days.map((name, i) => [name, slots[i].slice(0, periods)]));
  const url = URL.createObjectURL(new Blob([JSON.stringify(schedule, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'timetable.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
setDefaults();
renderEditor();
