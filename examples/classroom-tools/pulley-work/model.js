function makePages() {
  const load=valueOf('load'),n=valueOf('segments'),lift=valueOf('lift');
  return physicsResult([['必要な力',quantity(load/n,'N')],['ロープを引く距離',quantity(lift*n,'m')],['必要な仕事',quantity(load*lift,'J')]],
    '力は本数に反比例し、引く距離は本数に比例します。理想的な仕組みでは、その積である仕事は変わりません。',
    comparison('同じ荷重と高さで比較',['支持本数','必要な力 (N)','引く距離 (m)','仕事 (J)'],
      [...new Set([1,2,n,4,8])].sort((a,b)=>a-b).map(k=>[k,load/k,lift*k,load*lift])));
}
