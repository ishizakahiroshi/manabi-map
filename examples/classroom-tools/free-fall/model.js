function makePages() {
  const h=valueOf('height'),time=valueOf('time'),impact=Math.sqrt(2*h/gravity);
  const at=t=>t>=impact?0:Math.max(0,h-gravity*t*t/2);
  const elapsed=Math.min(time,impact);
  return physicsResult([['地面からの高さ',quantity(at(time),'m')],['下向きの速さ',quantity(gravity*elapsed,'m/s')],['最初の接地時刻',quantity(impact,'s')]],
    time>=impact?'地面に到達しました。速さは接地直前の値です。':'落下中です。地面に着くまでは、高さ = 初めの高さ − g t²/2 です。',
    comparison('接地までの高さと速さ',['経過時間 (s)','高さ (m)','下向きの速さ (m/s)'],[0,.25,.5,.75,1].map(f=>{const t=impact*f;return[t,at(t),gravity*t];})));
}
