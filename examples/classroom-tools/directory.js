const search = document.querySelector('#query');
const sections = [...document.querySelectorAll('nav section')];
function normalize(text) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96));
}
function filter() {
  const words = normalize(search.value).trim().split(/\s+/);
  let count = 0;
  for (const section of sections) {
    const category = section.querySelector('h2').textContent;
    let groupCount = 0;
    for (const item of section.querySelectorAll('li')) {
      const text = normalize(category + ' ' + item.textContent);
      item.hidden = !words.every((word) => text.includes(word));
      if (!item.hidden) groupCount++;
    }
    section.hidden = groupCount === 0;
    count += groupCount;
  }
  document.querySelector('#matches').textContent = count
    ? count + '件の道具'
    : '該当する道具はありません。別の言葉でお試しください。';
}
search.addEventListener('input', filter);
document.querySelector('#directory-filter').hidden = false;
filter();
