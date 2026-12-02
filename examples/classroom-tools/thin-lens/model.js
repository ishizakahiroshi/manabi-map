function makePages() {
  const f=valueOf('focal'),u=valueOf('object');
  if(Math.abs(f)<.001)throw Error('焦点距離の絶対値は0.001 m以上にしてください。');
  function image(distance) {
    if(Math.abs(distance-f)<=1e-12*Math.max(distance,Math.abs(f)))return {kind:'無限遠',v:'有限の像なし',m:'—'};
    const v=f*distance/(distance-f);
    return {kind:v>0?'実像・倒立':'虚像・正立',v,m:-v/distance};
  }
  const result=image(u);
  return physicsResult([['像の種類',result.kind],['像距離 v',typeof result.v==='number'?quantity(result.v,'m'):result.v],
    ['倍率',typeof result.m==='number'?quantity(result.m,'倍'):result.m]],
    '薄レンズの式は 1/f = 1/u + 1/v、倍率は −v/u です。物体が凸レンズの焦点にあると光は平行に進みます。',
    comparison('物体の距離による変化',['物体距離 (m)','像の種類','像距離 (m)','倍率'],[u/2,u,2*u].map(d=>{const r=image(d);return[d,r.kind,r.v,r.m];})));
}
