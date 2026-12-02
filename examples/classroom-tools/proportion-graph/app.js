setup(()=>{
  const k=value('k'),target=value('x'),inverse=get('mode').value==='inverse';
  if(target!==0 && Math.abs(target)<0.01) throw Error('x は0、または絶対値が0.01以上の数を入力してください。');
  const f=x=>inverse?(x===0?null:k/x):k*x;
  const extent=Math.max(4,Math.ceil(Math.abs(target)));
  // The two arms never share a polyline. The nearest plotted point stays away from x=0.
  const near=Math.min(1,target===0?1:Math.abs(target));
  const range=(a,b)=>Array.from({length:81},(_,i)=>{const x=a+(b-a)*i/80;return [x,f(x)];});
  const branches=inverse?[range(-extent,-near),range(near,extent)]:[range(-extent,extent)];
  const y=f(target);
  const xs=[...new Set([-extent,-1,0,1,extent,target])].sort((a,b)=>a-b);
  return [node('h3',(inverse?'y = '+k+' / x':'y = '+k+'x')+'　x = '+target+' のとき '+(y===null?'y は未定義':'y = '+format(y))),
    plot('比例または反比例のグラフ',branches.map(points=>({points})),{markers:y===null?[]:[{p:[target,y],text:'P'}]}),
    node('p',inverse?'x = 0 では割れないため未定義です。図は左右の範囲を分けて描いています。':'x = 0 のとき y = 0。点は原点を通る直線に並びます。'),
    table(['x','y'],xs.map(x=>[x,f(x)===null?'未定義':format(f(x))]))];
});
