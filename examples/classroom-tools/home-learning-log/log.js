'use strict';

const field = id => document.getElementById(id);
const entries = [];
let rangeStart = '';
let rangeEnd = '';

function item(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function render() {
  const visible = entries.filter(entry =>
    (!rangeStart || entry.day >= rangeStart) && (!rangeEnd || entry.day <= rangeEnd)
  ).sort((a, b) => b.day.localeCompare(a.day));
  const totals = new Map();
  let minutes = 0;
  const list = field('entries');
  list.replaceChildren();
  for (const entry of visible) {
    totals.set(entry.subject, (totals.get(entry.subject) || 0) + entry.minutes);
    minutes += entry.minutes;
    const row = document.createElement('li');
    row.append(item('strong', entry.day + '　' + entry.subject + '　' + entry.minutes + '分'));
    if (entry.memo) row.append(item('p', entry.memo));
    const remove = item('button', '削除');
    remove.type = 'button';
    remove.className = 'no-print';
    remove.setAttribute('aria-label', entry.day + 'の' + entry.subject + '、' + entry.minutes + '分の記録を削除');
    remove.addEventListener('click', () => {
      const position = visible.indexOf(entry);
      entries.splice(entries.indexOf(entry), 1);
      render();
      const buttons = list.querySelectorAll('button');
      (buttons[Math.min(position, buttons.length - 1)] || field('day')).focus();
      field('notice').textContent = '記録を1件削除しました。';
    });
    row.append(remove);
    list.append(row);
  }
  const period = rangeStart || rangeEnd
    ? (rangeStart || '最初の記録') + ' 〜 ' + (rangeEnd || '最後の記録') : '全期間';
  field('summary').textContent = period + '　' + visible.length + '件・合計 ' + minutes + '分';
  field('subjects').replaceChildren(...Array.from(totals, ([subject, total]) =>
    item('li', subject + '　' + total + '分')
  ));
  field('empty').textContent = visible.length ? '' : 'この期間の記録はありません。';
  field('print').disabled = !visible.length;
}

const now = new Date();
field('day').value = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
field('subject').addEventListener('input', () => field('subject').setCustomValidity(''));
field('entry-form').addEventListener('submit', event => {
  event.preventDefault();
  const subject = field('subject').value.trim();
  if (!subject) {
    field('subject').setCustomValidity('教科を入力してください。');
    field('subject').reportValidity();
    return;
  }
  const day = field('day').value;
  entries.push({ day, subject, minutes: field('minutes').valueAsNumber, memo: field('memo').value.trim() });
  field('minutes').value = '';
  field('memo').value = '';
  render();
  const outside = (rangeStart && day < rangeStart) || (rangeEnd && day > rangeEnd);
  field('notice').textContent = outside ? '記録を追加しました。表示中の期間には含まれません。' : '記録を追加しました。';
  field('subject').focus();
});
field('range-form').addEventListener('input', () => field('end').setCustomValidity(''));
field('range-form').addEventListener('submit', event => {
  event.preventDefault();
  const start = field('start').value;
  const end = field('end').value;
  if (start && end && start > end) {
    field('end').setCustomValidity('終了日は開始日以降の日付を選んでください。');
    field('end').reportValidity();
    return;
  }
  rangeStart = start;
  rangeEnd = end;
  render();
  field('notice').textContent = '表示する期間を変更しました。';
});
field('all').addEventListener('click', () => {
  field('start').value = '';
  field('end').value = '';
  field('end').setCustomValidity('');
  rangeStart = '';
  rangeEnd = '';
  render();
  field('notice').textContent = '全期間の記録を表示しました。';
});
field('print').addEventListener('click', () => window.print());
render();
