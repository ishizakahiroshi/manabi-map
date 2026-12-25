function makePages() {
  const force=valueOf('force'),area=valueOf('area'),pressure=force/area;
  return physicsResult([['圧力',quantity(pressure,'Pa')],['キロパスカル換算',quantity(pressure/1000,'kPa')]],
    'P = F/A。力が同じなら、接触面積を2倍にすると圧力は半分になります。',
    comparison('同じ力を別の面積に加える',['接触面積 (m²)','力 (N)','圧力 (Pa)'],[.5,1,2].map(r=>[area*r,force,force/(area*r)])));
}
