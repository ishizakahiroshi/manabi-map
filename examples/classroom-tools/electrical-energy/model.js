function makePages() {
  const power=valueOf('power'),t=valueOf('hours'),wh=power*t;
  return physicsResult([['電力量',quantity(wh,'Wh')],['kWh換算',quantity(wh/1000,'kWh')]],'電力量 (Wh) = 電力 (W) × 時間 (h)。1000 Wh が1 kWhです。',
    comparison('時間と電力量の累計',['使用時間 (h)','電力量 (Wh)','電力量 (kWh)'],[0,.25,.5,.75,1].map(f=>[t*f,wh*f,wh*f/1000])));
}
