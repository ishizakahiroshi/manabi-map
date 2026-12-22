const sourceList = document.getElementById('sources');
const maxSources = 50;

function appendRow() {
  const row = document.getElementById('source-template').content.firstElementChild.cloneNode(true);
  sourceList.append(row);
  updateRows();
  return row;
}

function updateRows() {
  [...sourceList.children].forEach((row, index) => {
    row.querySelector('legend').textContent = '資料 ' + (index + 1);
    const remove = row.querySelector('.remove');
    remove.disabled = sourceList.children.length === 1;
    remove.setAttribute('aria-label', '資料 ' + (index + 1) + ' を外す');
  });
  document.getElementById('add').disabled = sourceList.children.length >= maxSources;
}

function resetRows() {
  sourceList.replaceChildren();
  const row = appendRow();
  const today = new Date();
  const localDay = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
  const initial = { title: '教室の植物観察メモ', author: '観察チーム', accessed: localDay, note: '葉の形を比べるときに使う。' };
  for (const [key, value] of Object.entries(initial)) row.elements.namedItem(key).defaultValue = value;
}

resetRows();
document.querySelector('form').addEventListener('reset', resetRows);
document.getElementById('add').addEventListener('click', () => {
  const row = appendRow();
  row.elements.namedItem('title').focus();
  row.dispatchEvent(new Event('input', { bubbles: true }));
});
sourceList.addEventListener('click', event => {
  const remove = event.target.closest('.remove');
  if (!remove) return;
  const row = remove.closest('fieldset');
  const next = row.nextElementSibling || row.previousElementSibling;
  row.remove();
  updateRows();
  next.elements.namedItem('title').focus();
  sourceList.dispatchEvent(new Event('input', { bubbles: true }));
});

function checkedUrl(raw, index) {
  if (!raw) return '';
  const error = Error('資料 ' + index + ' のURLには、利用者名・パスワードを含まない http または https の絶対URLを入力してください。');
  if (!/^https?:\/\/[^/\\?#\s]+/i.test(raw) || /[\\\s]/.test(raw)) throw error;
  let url;
  try { url = new URL(raw); } catch { throw error; }
  const authority = raw.slice(raw.indexOf('//') + 2).split(/[/?#]/)[0];
  if (authority.includes('@') || url.username || url.password || !url.hostname) throw error;
  return raw;
}

function makePages() {
  const sheet = element('article');
  sheet.className = 'sheet roster source-list';
  sheet.append(element('h2', '出典一覧'));
  for (const [index, row] of [...sourceList.children].entries()) {
    const value = name => row.elements.namedItem(name).value.trim();
    const number = index + 1;
    if (!value('title')) throw Error('資料 ' + number + ' の資料名を入力してください。');
    const url = checkedUrl(value('url'), number);
    const item = element('section');
    item.append(element('h3', number + '. ' + value('title')));
    item.append(element('p', '著者：' + (value('author') || '不明')));
    item.append(element('p', '公開日：' + (value('published') || '不明') + '　閲覧日：' + value('accessed')));
    if (url) item.append(element('p', 'URL：' + url));
    if (value('quote')) item.append(element('p', '引用'), element('blockquote', value('quote')));
    if (value('note')) item.append(element('p', '自分のメモ：' + value('note')));
    sheet.append(item);
  }
  return { pages: [sheet], description: sourceList.children.length + '件の出典をまとめました。' };
}
