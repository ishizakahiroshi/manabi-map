function makePages() {
  const m=valueOf('mass'),start=valueOf('startHeight'),h=valueOf('height');
  if(h>start) throw Error('調べる高さを初めの高さ以下にしてください。');
  const total=m*gravity*start, potential=m*gravity*h,kinetic=m*gravity*(start-h);
  return physicsResult([['位置エネルギー',quantity(potential,'J')],['運動エネルギー',quantity(kinetic,'J')],['合計',quantity(total,'J')],['速さ',quantity(Math.sqrt(2*gravity*(start-h)),'m/s')]],
    '位置エネルギー mgh と運動エネルギー mv²/2 の和が一定です。高さが下がった分だけ、運動エネルギーが増えます。',
    comparison('高さごとのエネルギー',['高さ (m)','位置 (J)','運動 (J)','合計 (J)'],[1,.75,.5,.25,0].map(f=>[start*f,total*f,total*(1-f),total])));
}
