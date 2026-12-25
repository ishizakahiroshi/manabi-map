const spec = {
  slug: 'reading-ruler',
  title: '行をたどる読書定規',
  fields: [
    memo('読む文章'),
    amount('文字サイズ（px）', 14, 52),
    amount('行間（倍）', 1, 3, '0.1'),
    amount('行幅（字）', 8, 60)
  ],
  defaults: [
    '風がやんだ。\n草の先に水滴が光った。\n少し先に虹が見えた。',
    22,
    1.8,
    24
  ],
  render([source, size, spacing, width]) {
    const lines = source.split('\n'),
      box = ui('div');
    box.className = 'reader';
    box.style.fontSize = size + 'px';
    box.style.lineHeight = spacing;
    box.style.maxWidth = width + 'em';
    const select = ui('select'),
      label = ui('label', '注目する行（改行単位）');
    label.className = 'no-print';
    lines.forEach((line, i) => {
      select.add(new Option(i + 1 + '行目', i));
      const p = ui('p', line);
      box.append(p);
    });
    const show = () =>
      Array.from(box.children).forEach((e, i) =>
        e.classList.toggle('marked', i === Number(select.value))
      );
    select.onchange = show;
    show();
    label.append(select);
    return [label, box];
  }
};
