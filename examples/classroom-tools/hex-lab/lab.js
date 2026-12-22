lab(() => {
  const source = val('hex').trim();
  if (!/^[0-9a-f]{1,2}$/i.test(source)) throw Error('16進数を0〜9・A〜Fの1桁か2桁で入力してください。');
  const value = parseInt(source, 16);
  const parts = ['r','g','b'].map(id => numeric(val(id), 0, 255));
  const hex = n => n.toString(16).toUpperCase().padStart(2, '0');
  const code = '#' + parts.map(hex).join('');
  const swatch = node('span', undefined, 'swatch');
  swatch.style.backgroundColor = code;
  swatch.setAttribute('aria-hidden', 'true');
  return [node('p', hex(value) + '（16進）= ' + value + '（10進）', 'metric'),
    node('p', Math.floor(value / 16) + ' × 16 + ' + (value % 16) + ' = ' + value),
    node('p', 'RGB(' + parts.join(', ') + ') → ' + code), swatch,
    dataTable(['成分','10進','16進'], parts.map((v,i) => [['赤','緑','青'][i],v,hex(v)]))];
});
