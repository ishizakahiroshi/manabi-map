function makePages() {
  const volts=valueOf('volts'), series=choiceOf('mode')==='series';
  const tokens=choiceOf('resistors').trim().split(/\s+/);
  const resistors=tokens.map(Number);
  if (tokens.length>8 || tokens.some((t,i)=>!/^\d+(?:\.\d+)?$/.test(t) || resistors[i]<1 || resistors[i]>10000))
    throw Error('抵抗は1〜10000 Ωの数を、空白で区切って1〜8個入力してください。');
  const equivalent=series?resistors.reduce((a,b)=>a+b,0):1/resistors.reduce((sum,r)=>sum+1/r,0);
  const amps=volts/equivalent;
  return physicsResult([['合成抵抗',quantity(equivalent,'Ω')],['全電流',quantity(amps,'A')]],
    series?'直列では同じ電流が流れ、各抵抗の電圧の和は電源電圧に等しくなります。':'並列では電圧が等しく、各枝の電流の和が全電流になります。',
    comparison('各抵抗の内訳',['番号','抵抗 (Ω)','電圧 (V)','電流 (A)'],resistors.map((r,i)=>[i+1,r,series?amps*r:volts,series?amps:volts/r])));
}
