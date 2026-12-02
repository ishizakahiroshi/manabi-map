const titleInput = document.querySelector('#title');
const dueInput = document.querySelector('#due');
const printButton = document.querySelector('#print');
const statusLine = document.querySelector('#status');
const board = document.querySelector('#board');
const summary = document.querySelector('#summary');
const tasks = [];
let nextId = 1;
let renderedDay = '';
let midnightTimer;

const headings = {
  overdue: '期限を過ぎた宿題',
  today: '今日が期限',
  upcoming: 'これからの宿題',
  undated: '期限なし',
  done: '完了'
};

function localDay(now) {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return now.getFullYear() + '-' + month + '-' + day;
}

function classify(task, today) {
  if (task.done) return 'done';
  if (!task.due) return 'undated';
  if (task.due < today) return 'overdue';
  if (task.due === today) return 'today';
  return 'upcoming';
}

function textElement(tag, value) {
  const element = document.createElement(tag);
  element.textContent = value;
  return element;
}

function taskRow(task) {
  const row = document.createElement('li');
  row.className = 'task';
  row.append(textElement('strong', task.title));
  if (task.due) {
    const date = textElement('time', '提出日 ' + task.due);
    date.dateTime = task.due;
    row.append(date);
  }
  const actions = document.createElement('div');
  actions.className = 'actions no-print';
  const toggle = textElement('button', task.done ? '未完了に戻す' : '完了にする');
  toggle.setAttribute('aria-label', task.title + 'を' + toggle.textContent);
  toggle.id = 'toggle-' + task.id;
  toggle.addEventListener('click', () => {
    task.done = !task.done;
    render();
    document.getElementById(toggle.id).focus();
    statusLine.textContent = task.title + (task.done ? 'を完了にしました。' : 'を未完了に戻しました。');
  });
  const remove = textElement('button', '削除');
  remove.setAttribute('aria-label', task.title + 'を削除');
  remove.addEventListener('click', () => {
    tasks.splice(tasks.indexOf(task), 1);
    render();
    titleInput.focus();
    statusLine.textContent = task.title + 'を削除しました。';
  });
  actions.append(toggle, remove);
  row.append(actions);
  return row;
}

function render() {
  renderedDay = localDay(new Date());
  const groups = Object.fromEntries(Object.keys(headings).map(key => [key, []]));
  for (const task of tasks) groups[classify(task, renderedDay)].push(task);
  const sections = [];
  for (const [key, entries] of Object.entries(groups)) {
    if (!entries.length) continue;
    entries.sort((a, b) => a.due.localeCompare(b.due) || a.id - b.id);
    const section = document.createElement('section');
    section.className = 'group';
    const list = document.createElement('ul');
    for (const task of entries) list.append(taskRow(task));
    section.append(textElement('h2', headings[key] + '（' + entries.length + '件）'), list);
    sections.push(section);
  }
  board.replaceChildren(...sections);
  summary.textContent = renderedDay + ' 現在　未完了 ' + (tasks.length - groups.done.length) + '件・完了 ' + groups.done.length + '件';
  printButton.disabled = !tasks.length;
}

function refreshDate() {
  clearTimeout(midnightTimer);
  const now = new Date();
  if (localDay(now) !== renderedDay) render();
  // Reclassify even if this page remains open past local midnight.
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  midnightTimer = setTimeout(refreshDate, midnight - now);
}

titleInput.addEventListener('input', () => titleInput.setCustomValidity(''));
document.querySelector('form').addEventListener('submit', event => {
  event.preventDefault();
  const title = titleInput.value.trim();
  if (!title) {
    titleInput.setCustomValidity('宿題名を入力してください。');
    titleInput.reportValidity();
    return;
  }
  tasks.push({ id: nextId++, title, due: dueInput.value, done: false });
  event.currentTarget.reset();
  render();
  titleInput.focus();
  statusLine.textContent = title + 'を追加しました。';
});
printButton.addEventListener('click', () => window.print());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshDate();
});
window.addEventListener('beforeprint', refreshDate);
refreshDate();
