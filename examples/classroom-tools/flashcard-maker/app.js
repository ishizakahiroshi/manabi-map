const get = id => document.getElementById(id);
let cards = [
  { front: '春の次の季節は？', back: '夏' },
  { front: '三角形の辺はいくつ？', back: '3つ' },
  { front: '赤と白を混ぜると？', back: '桃色' }
];
let order = [];
let position = 0;
let flipped = false;
let dirty = false;

function validateCards(value) {
  if (!Array.isArray(value) || value.length > 200) throw Error('カードは200枚までです。');
  return value.map(card => ({
    front: jsonFile.string(card?.front, 300, true),
    back: jsonFile.string(card?.back, 300, true)
  }));
}

function selectCard() {
  const card = cards[get('pick').value];
  get('front').value = card?.front ?? '';
  get('back').value = card?.back ?? '';
  get('remove').disabled = !card;
  dirty = false;
}

function showCard() {
  const card = cards[order[position]];
  get('position').textContent = card ? (position + 1) + ' / ' + order.length + ' 枚・' + (flipped ? '裏' : '表') : '0枚';
  get('current').textContent = card ? card[flipped ? 'back' : 'front'] : '最初のカードを保存してください。';
  get('flip').textContent = flipped ? '表を見る' : '裏を見る';
  for (const id of ['flip','next','shuffle','ordered']) get(id).disabled = !card;
}

function resetOrder() {
  order = cards.map((_, index) => index);
  position = 0;
  flipped = false;
  showCard();
}

function render() {
  get('pick').replaceChildren(new Option('新しいカード', 'new'));
  cards.forEach((card, i) => get('pick').add(new Option((i + 1) + '・' + card.front.slice(0, 24), String(i))));
  selectCard();
  const preview = get('preview');
  const title = document.createElement('h2');
  title.textContent = '暗記カード・表と裏';
  preview.replaceChildren(title);
  for (const card of cards) {
    const pair = document.createElement('div');
    pair.className = 'card-pair';
    for (const side of [card.front, card.back]) {
      const text = document.createElement('p');
      text.textContent = side;
      pair.append(text);
    }
    preview.append(pair);
  }
  get('print').disabled = !cards.length;
  resetOrder();
}

get('pick').addEventListener('change', selectCard);
for (const id of ['front','back']) get(id).addEventListener('input', () => {
  dirty = true;
  get('status').textContent = '編集した内容は「カードを保存」で追加・更新できます。';
});
get('editor').addEventListener('submit', event => {
  event.preventDefault();
  try {
    const card = validateCards([{ front: get('front').value, back: get('back').value }])[0];
    const selected = get('pick').value;
    if (selected === 'new') {
      if (cards.length >= 200) throw Error('カードは200枚までです。');
      cards.push(card);
    } else {
      cards[Number(selected)] = card;
    }
    render();
    get('status').textContent = 'カードを保存しました（' + cards.length + '枚）。';
  } catch (error) { get('status').textContent = error.message; }
});
get('remove').addEventListener('click', () => {
  cards.splice(Number(get('pick').value), 1);
  render();
  get('status').textContent = 'カードを削除しました。';
});
get('flip').addEventListener('click', () => { flipped = !flipped; showCard(); });
get('next').addEventListener('click', () => {
  position = (position + 1) % order.length;
  flipped = false;
  showCard();
});
get('ordered').addEventListener('click', resetOrder);
get('shuffle').addEventListener('click', () => {
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  position = 0;
  flipped = false;
  showCard();
});
get('print').addEventListener('click', () => window.print());
jsonFile.setup({
  format: 'manabi-map-flashcards',
  read: () => {
    if (dirty) throw Error('編集したカードを先に保存してください。');
    return { cards };
  },
  load: data => { cards = validateCards(data.cards); render(); }
});
render();
