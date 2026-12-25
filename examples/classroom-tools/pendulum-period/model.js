function makePages() {
  const length=valueOf('length'), initial=valueOf('angle'), time=valueOf('time');
  const period=2*Math.PI*Math.sqrt(length/gravity);
  const angleAt=t=>initial*sineCycles(t/period+0.25);
  const axis=Math.max(1,Math.abs(initial));
  return physicsResult([['周期',quantity(period,'s')],['指定時刻の角度',quantity(angleAt(time),'°')]],
    '周期は 2π√(長さ÷重力加速度)。長さを4倍にすると周期は2倍になります。',
    curve('静かに放してから2周期の角度','経過時間 (s)','角度 (°)',0,2*period,-axis,axis,angleAt));
}
