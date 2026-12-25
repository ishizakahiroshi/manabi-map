setup(()=>{
  const n=value('n'),k=value('k'),comb=get('mode').value==='comb';
  if(k>n) throw Error('選ぶ個数を全体の個数以下にしてください。');
  let combinations=1n,permutations=1n;
  for(let i=1;i<=k;i++){
    permutations*=BigInt(n-i+1);
    combinations=combinations*BigInt(n-i+1)/BigInt(i);
  }
  const result=[node('h3','組合せ '+combinations+'通り ／ 順列 '+permutations+'通り'),
    node('p',comb?'組合せでは、同じものを選んだ枝を重ねて数えないように、小さい番号から選びます。':'順列では、同じものを選んでも順番が異なれば別の枝になります。')];
  if(!k) return [...result,node('p','何も選ばない方法が1通りあります。')];
  if((comb?combinations:permutations)>60n || k>8 || n>20) return [...result,node('p','樹形図が大きくなるため個数を表示しています。全体や選ぶ個数を減らすと枝を確認できます。')];
  function tree(chosen) {
    const ul=node('ul',undefined,{class:'tree'});
    for(let i=1;i<=n;i++) {
      if(chosen.includes(i) || (comb && (i<(chosen.at(-1)||0) || n-i<k-chosen.length-1)))continue;
      const path=[...chosen,i];
      const li=node('li',path.length===k ? path.join(' → ') : i+' を選ぶ');
      if(path.length<k) li.append(tree(path));
      ul.append(li);
    }
    return ul;
  }
  return [...result,tree([])];
});
