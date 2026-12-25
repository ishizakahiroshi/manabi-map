const answerKind = document.getElementById('kind');
const choicesField = document.getElementById('choices');
function configureChoices() {
  choicesField.disabled = answerKind.value !== 'choice';
}
answerKind.addEventListener('change', configureChoices);
document.querySelector('form').addEventListener('reset', () => setTimeout(configureChoices, 0));

function makePages() {
  const count = numeric('count');
  const kind = answerKind.value;
  const perPage = { choice: 24, short: 14, long: 4 }[kind];
  const pages = [];
  for (let start = 1; start <= count; start += perPage) {
    const sheet = element('section');
    sheet.className = 'sheet answer-sheet';
    const header = element('header');
    header.append(element('h2', '解答用紙'), element('span', '名前　　　　　　　　　'));
    const list = element('ol');
    list.className = kind;
    list.start = start;
    for (let number = start; number <= Math.min(start + perPage - 1, count); number++) {
      const item = element('li');
      item.append(element('b', String(number)));
      const response = element('div');
      response.className = 'response';
      if (kind === 'choice') {
        for (let i = 0; i < Number(choicesField.value); i++) {
          response.append(element('span', String.fromCharCode(65 + i)));
        }
      }
      item.append(response);
      list.append(item);
    }
    sheet.append(header, list, element('footer', (pages.length + 1) + ' / ' + Math.ceil(count / perPage)));
    pages.push(sheet);
  }
  return { pages, description: count + '問・全' + pages.length + 'ページ' };
}
