function makePages() {
  const m=valueOf('mass'),c=valueOf('capacity'),q=valueOf('heat'),initial=valueOf('initial'),delta=q/(m*c);
  const final=initial+delta;
  const note=final<0||final>100?' 結果は0〜100°Cの教材表示範囲を外れています。実物の温度や状態の予測には使えません。':'';
  return physicsResult([['温度変化',quantity(delta,'°C')],['模型での最終温度',quantity(final,'°C')]],
    '温度変化 ΔT = Q/(mc)。加えた熱量が同じでも、質量や比熱が大きいほど変化は小さくなります。'+note,
    comparison('熱の出入りに伴う変化',['熱量 (J)','温度変化 (°C)','模型の温度 (°C)'],[0,.25,.5,.75,1].map(f=>[q*f,delta*f,initial+delta*f])));
}
