function shuffled(people, seed) {
  const result = [...people];
  let state = seed;
  for (let i = result.length - 1; i > 0; i--) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const other = Math.floor((state / 4294967296) * (i + 1));
    [result[i], result[other]] = [result[other], result[i]];
  }
  return result;
}

function makePages(tool) {
  const names = field('names').value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!names.length || names.length > 120) throw Error('参加者を1〜120人入力してください。');
  if (names.some(name => name.length > 40)) throw Error('参加者の名前は1人40文字までです。');
  const people = names.map((name, index) => ({
    id: index + 1,
    text: names.indexOf(name) !== names.lastIndexOf(name) ? name + '（名簿' + (index + 1) + '）' : name
  }));
  const sheet = element('section');
  sheet.className = 'sheet roster';
  sheet.append(element('h2', document.querySelector('h1').textContent));
  function addRow(label, members) {
    const row = element('div');
    row.className = 'roster-row';
    row.append(element('h3', label));
    const list = element('ul');
    for (const person of members) {
      const item = element('li', person.text);
      item.dataset.id = person.id;
      list.append(item);
    }
    row.append(list);
    sheet.append(row);
  }
  if (tool === 'group-maker') {
    const count = numeric('groups');
    if (count > people.length) throw Error('班数を参加者数以下にしてください。');
    const ordered = field('order').value === 'shuffle' ? shuffled(people, numeric('seed')) : people;
    let offset = 0;
    for (let i = 0; i < count; i++) {
      const size = Math.floor(people.length / count) + Number(i < people.length % count);
      addRow((i + 1) + '班（' + size + '人）', ordered.slice(offset, offset + size));
      offset += size;
    }
  } else {
    const size = numeric('size');
    const start = numeric('start') - 1;
    if (size > people.length || start >= people.length) throw Error('担当人数と開始位置を名簿の人数以内にしてください。');
    for (let i = 0; i < numeric('rounds'); i++) {
      addRow('第' + (i + 1) + '回', Array.from({ length: size }, (_, j) => people[(start + i * size + j) % people.length]));
    }
  }
  return { pages: [sheet], description: people.length + '人の割り当てを作成しました。' };
}
