let upper = 0;
let removed = new Set(), divisor = 2, previous = 0;
function restart() { upper = byId('bound').valueAsNumber; removed = new Set(); divisor = 2; previous = 0; }
function step() {
  previous = divisor;
  for (let n=divisor*divisor; n<=upper; n+=divisor) removed.add(n);
  do { divisor++; } while (removed.has(divisor));
}
const refresh = setupLab(() => {
  if (upper !== byId('bound').valueAsNumber) restart();
  const done = divisor*divisor > upper;
  byId('next').disabled = done;
  byId('last').disabled = done;
  const grid = make('div'); grid.className = 'numbers';
  for (let n=2;n<=upper;n++) {
    const chip = make('span',n);
    if (removed.has(n)) chip.className = 'multiple';
    grid.append(chip);
  }
  const remaining = upper-1-removed.size;
  const info = done ? '完了：残った素数は'+remaining+'個です。' : '候補は'+remaining+'個。次は'+divisor+'の倍数を消します。';
  return [make('p',info),make('p',previous ? previous+'自身を残し、'+previous+'の2乗から順に倍数を消しました。' : '1は素数ではないので、2から調べます。'),grid];
},restart);
byId('next').addEventListener('click', () => { if(form.checkValidity() && divisor*divisor<=upper) step(); refresh(); });
byId('last').addEventListener('click', () => { if(form.checkValidity()) while(divisor*divisor<=upper) step(); refresh(); });
