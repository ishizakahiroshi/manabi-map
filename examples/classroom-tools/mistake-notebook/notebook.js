'use strict';

const byId = id => document.getElementById(id);
const editor = byId('editor');
const filter = byId('filter');
const records = [];
const fields = ['subject', 'question', 'incorrect', 'correct', 'reason'];
let nextId = 1;
let editing = null;

function finishEditing() {
  editing = null;
  editor.reset();
  byId('edit-title').textContent = '問題を記録する';
  byId('save').textContent = 'ノートに追加';
  byId('cancel').hidden = true;
}

function showRecords() {
  const visible = records.filter(record => filter.value === 'all' || record.reviewed === (filter.value === 'done'));
  const list = byId('entries');
  list.replaceChildren();
  for (const record of visible) {
    const card = byId('entry').content.firstElementChild.cloneNode(true);
    card.dataset.id = record.id;
    const heading = card.querySelector('h3');
    heading.id = 'entry-' + record.id;
    heading.textContent = '記録' + record.id + '　' + record.subject + '（' + (record.reviewed ? '確認済み' : '未確認') + '）';
    card.setAttribute('aria-labelledby', heading.id);
    for (const cell of card.querySelectorAll('[data-value]')) {
      cell.textContent = record[cell.dataset.value] || '記入なし';
    }
    const review = card.querySelector('[data-action="review"]');
    review.textContent = record.reviewed ? '未確認に戻す' : '確認済みにする';
    review.addEventListener('click', () => {
      record.reviewed = !record.reviewed;
      showRecords();
      byId('status').textContent = '記録' + record.id + 'を' + (record.reviewed ? '確認済み' : '未確認') + 'にしました。';
      const nextFocus = list.querySelector('[data-id="' + record.id + '"] [data-action="review"]') || filter;
      nextFocus.focus();
    });
    card.querySelector('[data-action="edit"]').addEventListener('click', () => {
      editing = record;
      for (const key of fields) byId(key).value = record[key];
      byId('edit-title').textContent = '記録' + record.id + 'を編集';
      byId('save').textContent = '変更を反映';
      byId('cancel').hidden = false;
      byId('subject').focus();
    });
    list.append(card);
  }
  byId('count').textContent = records.length ? '全' + records.length + '件のうち' + visible.length + '件を表示' : 'まだ記録がありません。';
  byId('print').disabled = visible.length === 0;
}

editor.addEventListener('submit', event => {
  event.preventDefault();
  const values = {};
  for (const key of fields) {
    const input = byId(key);
    values[key] = input.value.trim();
    if (input.required && !values[key]) {
      input.setCustomValidity('空白以外の文字を入力してください。');
      input.reportValidity();
      input.setCustomValidity('');
      return;
    }
  }
  if (editing) {
    Object.assign(editing, values);
    byId('status').textContent = '記録' + editing.id + 'を更新しました。';
  } else {
    records.push({ ...values, id: nextId++, reviewed: false });
    if (filter.value === 'done') filter.value = 'all';
    byId('status').textContent = '記録' + records.at(-1).id + 'を追加しました。';
  }
  finishEditing();
  showRecords();
  byId('subject').focus();
});
byId('cancel').addEventListener('click', () => {
  finishEditing();
  byId('status').textContent = '編集を取り消しました。';
  byId('subject').focus();
});
filter.addEventListener('change', showRecords);
byId('print').addEventListener('click', () => window.print());
showRecords();
