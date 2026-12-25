const bits = [];
for (let i = 7; i >= 0; i--) {
  const weight = 2 ** i;
  const btn = action('', () => {
    const current = Number(val('decimal'));
    byId('decimal').value = ((Number.isInteger(current) && current >= 0 && current <= 255 ? current : 0) ^ weight);
    run();
  });
  bits.push({ btn, weight }); byId('bits').append(btn);
}
const run = lab(() => {
  const value = numeric(val('decimal'), 0, 255);
  const active = [];
  for (const { btn, weight } of bits) {
    const on = Boolean(value & weight);
    btn.textContent = weight + '：' + Number(on);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', '重み' + weight + 'のビット ' + Number(on));
    if (on) active.push(weight);
  }
  return [node('p', '2進数 ' + value.toString(2).padStart(8, '0'), 'metric'),
    node('p', '10進数 ' + value), node('p', '点灯した桁を足すと ' + (active.join(' + ') || '0') + ' = ' + value)];
});
byId('decimal').addEventListener('input', event => { event.stopPropagation(); if (byId('decimal').validity.valid) run(); else byId('print').disabled = true; });
