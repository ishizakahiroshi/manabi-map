function makePages() {
  const start=valueOf('start'),v0=valueOf('speed'),a=valueOf('acceleration'),time=valueOf('time');
  const displacement=t=>v0*t+a*t*t/2, velocity=t=>v0+a*t;
  return physicsResult([['位置',quantity(start+displacement(time),'m')],['変位',quantity(displacement(time),'m')],['速度',quantity(velocity(time),'m/s')]],
    '変位 = 初速度×時間 + 加速度×時間²÷2。変位は向きをもつので、往復で進んだ道のりとは異なります。',
    comparison('時間ごとの台車の状態',['時刻 (s)','位置 (m)','速度 (m/s)'],[0,.25,.5,.75,1].map(f=>{const t=time*f;return[t,start+displacement(t),velocity(t)];})));
}
