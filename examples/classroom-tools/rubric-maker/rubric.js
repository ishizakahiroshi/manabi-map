const criterionSelect = document.querySelector('#criterion');
const criterionName = document.querySelector('#criterionName');
const levelEditor = document.querySelector('#levels');
const addCriterion = document.querySelector('#addCriterion');
const removeCriterion = document.querySelector('#removeCriterion');
const addLevel = document.querySelector('#addLevel');
let criteria;
let levelNames;
let current = 0;

function changed() {
  levelEditor.dispatchEvent(new Event('input', { bubbles: true }));
}

function showEditor() {
  criterionSelect.replaceChildren(...criteria.map((c, i) => new Option((i + 1) + '. ' + c.name, i)));
  criterionSelect.value = current;
  criterionName.value = criteria[current].name;
  removeCriterion.textContent = '観点「' + criteria[current].name + '」を削除';
  removeCriterion.disabled = criteria.length <= 1;
  addCriterion.disabled = criteria.length >= 12;
  addLevel.disabled = levelNames.length >= 5;
  levelEditor.replaceChildren();
  levelNames.forEach((name, i) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'level-editor';
    const nameLabel = document.createElement('label');
    nameLabel.textContent = '段階' + (i + 1) + 'の名前';
    const input = document.createElement('input');
    input.maxLength = 80;
    input.required = true;
    input.value = name;
    nameLabel.append(input);
    const textLabel = document.createElement('label');
    textLabel.textContent = '段階' + (i + 1) + 'の目安（任意）';
    const area = document.createElement('textarea');
    area.rows = 2;
    area.maxLength = 500;
    area.value = criteria[current].cells[i];
    area.addEventListener('input', () => { criteria[current].cells[i] = area.value; });
    textLabel.append(area);
    const remove = document.createElement('button');
    remove.type = 'button';
    const removeLabel = () => { remove.textContent = '段階' + (i + 1) + '「' + levelNames[i] + '」を全観点から削除'; };
    removeLabel();
    remove.disabled = levelNames.length <= 2;
    input.addEventListener('input', () => { levelNames[i] = input.value; removeLabel(); });
    remove.addEventListener('click', () => {
      levelNames.splice(i, 1);
      for (const c of criteria) c.cells.splice(i, 1);
      showEditor();
      levelEditor.querySelectorAll('input')[Math.min(i, levelNames.length - 1)].focus();
      changed();
    });
    wrapper.append(nameLabel, textLabel, remove);
    levelEditor.append(wrapper);
  });
}

function restoreRubric() {
  current = 0;
  levelNames = ['はじめの一歩','練習中','できた','応用できた'];
  criteria = ['内容','構成','伝え方'].map(name => ({ name, cells: ['', '', '', ''] }));
  criteria[0].cells[2] = '伝えたいことを具体例と一緒に説明できた。';
  showEditor();
}

criterionSelect.addEventListener('change', () => {
  current = Number(criterionSelect.value);
  showEditor();
});
criterionName.addEventListener('input', () => {
  criteria[current].name = criterionName.value;
  criterionSelect.selectedOptions[0].textContent = (current + 1) + '. ' + criterionName.value;
  removeCriterion.textContent = '観点「' + criterionName.value + '」を削除';
});
addCriterion.addEventListener('click', () => {
  criteria.push({ name: '新しい観点', cells: levelNames.map(() => '') });
  current = criteria.length - 1;
  showEditor();
  criterionName.focus();
  criterionName.select();
  changed();
});
removeCriterion.addEventListener('click', () => {
  criteria.splice(current, 1);
  current = Math.min(current, criteria.length - 1);
  showEditor();
  criterionSelect.focus();
  changed();
});
addLevel.addEventListener('click', () => {
  levelNames.push('新しい段階');
  criteria.forEach(c => c.cells.push(''));
  showEditor();
  const input = levelEditor.lastElementChild.querySelector('input');
  input.focus();
  input.select();
  changed();
});
document.querySelector('form').addEventListener('reset', () => setTimeout(restoreRubric, 0));
restoreRubric();

function makePages() {
  const missing = criteria.findIndex(c => !c.name.trim());
  if (missing >= 0) throw Error((missing + 1) + '番目の観点名を入力してください。');
  if (levelNames.some(name => !name.trim())) throw Error('すべての段階に名前を入力してください。');
  const sheet = element('section');
  sheet.className = 'sheet rubric-sheet';
  sheet.tabIndex = 0;
  sheet.setAttribute('aria-label', '評価表。幅が狭い画面では左右にスクロールできます。');
  const table = element('table');
  table.append(element('caption','ルーブリック'));
  const head = table.createTHead().insertRow();
  for (const name of ['観点', ...levelNames]) {
    const cell = element('th', name);
    cell.scope = 'col';
    head.append(cell);
  }
  const body = table.createTBody();
  for (const criterion of criteria) {
    const row = body.insertRow();
    const cell = element('th', criterion.name);
    cell.scope = 'row';
    row.append(cell);
    for (const content of criterion.cells) row.insertCell().textContent = content;
  }
  sheet.append(table);
  return { pages:[sheet], description: criteria.length + '観点 × ' + levelNames.length + '段階の評価表です。' };
}
