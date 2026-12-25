function makePages() {
  const depth=valueOf('depth'),rho=valueOf('density'),gradient=rho*gravity;
  return physicsResult([['液面との圧力差',quantity(gradient*depth,'Pa')],['1 m深くなるごとの増加',quantity(gradient,'Pa')]],
    '圧力差 Δp = ρgh。同じ液体では深さに比例し、液面で0になります。',
    comparison('液面から指定深度まで',['深さ (m)','液面との圧力差 (Pa)'],[0,.25,.5,.75,1].map(f=>[f*depth,f*depth*gradient])));
}
