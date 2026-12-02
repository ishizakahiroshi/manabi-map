function makePages() {
  const f=valueOf('frequency'),a=valueOf('amplitude'),t=valueOf('time');
  const wave=x=>a*sineCycles(f*x);
  return physicsResult([['周期',quantity(1/f,'s')],['指定時刻の変位',rounded(wave(t))]],'周期は振動数の逆数。振幅が変わっても周期は同じです。',
    curve('2周期分の波形','時刻 (s)','相対変位',0,2/f,-1,1,wave));
}
