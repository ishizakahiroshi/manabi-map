setup(()=>{
  const a=value('a'), b=value('b'), c=value('c'), lo=value('lo'), hi=value('hi'), count=value('samples');
  if(lo>=hi) throw Error('x の最大値を最小値より大きくしてください。');
  const f=x=>(a*x+b)*x+c;
  const sample=n=>Array.from({length:n},(_,i)=>{const x=lo+(hi-lo)*i/(n-1);return [x,f(x)];});
  const rows=sample(count);
  const vertex=a ? -b/(2*a) : null;
  const markers=vertex!==null && vertex>=lo && vertex<=hi ? [{p:[vertex,f(vertex)],text:'頂点'}] : [];
  const name=a?'二次関数':b?'一次関数':'定数関数';
  return [node('h3',name+'　y = '+a+'x² + ('+b+')x + ('+c+')'),
    plot('指定した範囲の関数グラフ',[{points:sample(161)}],{markers}),
    node('p',a?'対称軸は x = '+format(vertex)+'。頂点の y = '+format(f(vertex))+'。':'x を1増やすと y は '+b+' 変化します。'),
    table(['x','y'],rows.map(p=>p.map(format)))];
});
