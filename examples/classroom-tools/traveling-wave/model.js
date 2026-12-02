function makePages() {
  const a=valueOf('amplitude'),waveLength=valueOf('wavelength'),period=valueOf('period'),x=valueOf('position'),t=valueOf('time');
  const profile=where=>a*sineCycles(where/waveLength-t/period);
  const limit=Math.max(a,.01);
  return physicsResult([['波の速さ',quantity(waveLength/period,'m/s')],['観測点の変位',quantity(profile(x),'m')]],
    'y = A sin[2π(x/λ − t/T)]。時刻を1周期進めると同じ位置の変位に戻ります。',
    curve('観測点の前後1波長ずつの断面','位置 (m)','変位 (m)',x-waveLength,x+waveLength,-limit,limit,profile));
}
