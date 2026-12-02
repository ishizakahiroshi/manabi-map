let state = 0, counts = [], initialSeed = null, total = 0;
function restart() {
  initialSeed = byId('seed').valueAsNumber;
  state = initialSeed;
  counts = Array(Number(byId('faces').value)).fill(0);
  total = 0;
}
const refresh = setupLab(() => {
  if (byId('seed').valueAsNumber !== initialSeed || counts.length !== Number(byId('faces').value)) restart();
  const table = make('table');
  const head = table.createTHead().insertRow();
  for(const title of ['結果','回数','出た割合','理論値']) head.append(make('th',title));
  const body = table.createTBody();
  counts.forEach((count,i) => {
    const row = body.insertRow();
    const label = counts.length === 2 ? ['表','裏'][i] : (i+1)+'の目';
    for(const text of [label,count,total ? rounded(count*100/total)+'%' : '—','1/'+counts.length]) row.insertCell().textContent = text;
  });
  return [make('p',total+'回の試行'),table,make('p','理論値は各回の出やすさを表します。実際の割合は試行ごとに変わります。')];
},restart);
byId('roll').addEventListener('click', () => {
  if (!form.reportValidity()) return;
  const n = byId('trials').valueAsNumber;
  if (total+n>10000000) { byId('status').textContent='試行は合計1000万回までです。初期値に戻すと再開できます。'; return; }
  for(let i=0;i<n;i++) {
    state=(Math.imul(1664525,state)+1013904223)>>>0;
    counts[Math.floor(state/4294967296*counts.length)]++;
  }
  total+=n;
  refresh();
});
