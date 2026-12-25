function makePages() {
  const v=valueOf('volume'),object=valueOf('objectDensity'),liquid=valueOf('fluidDensity');
  const weight=object*v*gravity,buoyant=liquid*v*gravity,ratio=object/liquid;
  return physicsResult([['完全に沈めて放すと',ratio<1?'浮き上がる':ratio>1?'沈む':'中性浮力'],['浮いてつり合う体積割合',ratio<=1?quantity(100*ratio,'%'):'浮いてつり合う状態なし']],
    '浮力は押しのけた液体の重さです。完全浸水時と、浮いたまま静止する状態の浮力を区別します。',
    comparison('沈めた割合と力',['沈めた体積の割合','下向きの重力 (N)','上向きの浮力 (N)','上向きの合力 (N)'],[.25,.5,.75,1].map(f=>[quantity(100*f,'%'),weight,buoyant*f,buoyant*f-weight])));
}
