function makePages() {
  const a=valueOf('incident'), n1=valueOf('n1'), n2=valueOf('n2');
  const angleAt=degrees=>{
    const s=n1/n2*Math.sin(degrees*radians);
    return s>1+1e-12?null:Math.asin(Math.min(1,s))/radians;
  };
  const ref=angleAt(a);
  const critical=n1>n2?quantity(Math.asin(n2/n1)/radians,'°'):'全反射は起こらない';
  return physicsResult([['反射角',quantity(a,'°')],['屈折角',ref===null?'全反射':quantity(ref,'°')],['臨界角',critical]],
    'スネルの法則　n₁ sin(入射角) = n₂ sin(屈折角)。入射角と反射角は等しくなります。',
    comparison('同じ媒質での角度の比較',['入射角 (°)','反射角 (°)','屈折角 (°)'],[0,30,45,60,75].map(v=>[v,v,angleAt(v)??'全反射'])));
}
