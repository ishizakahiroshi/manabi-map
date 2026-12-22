function makePages() {
  const k=valueOf('stiffness'),x=valueOf('displacement');
  const force=d=>-k*d,energy=d=>k*d*d/2;
  return physicsResult([['復元力',quantity(force(x),'N')],['弾性エネルギー',quantity(energy(x),'J')]],'復元力 F = −kx は変位と逆向き。エネルギー kx²/2 は、同じ大きさの伸びと縮みで一致します。',
    comparison('同じ距離で伸縮を比較',['状態','変位 (m)','復元力 (N)','エネルギー (J)'],[['縮み',-Math.abs(x)],['自然長',0],['伸び',Math.abs(x)]].map(([label,d])=>[label,d,force(d),energy(d)])));
}
