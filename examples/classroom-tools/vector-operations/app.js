setup(()=>{
  const a=[value('ax'),value('ay')],b=[value('bx'),value('by')],k=value('k');
  const sum=a.map((v,i)=>v+b[i]),difference=a.map((v,i)=>v-b[i]),multiple=a.map(v=>k*v);
  const dot=a[0]*b[0]+a[1]*b[1];
  const op=get('op').value;
  const result={sum,difference,multiple}[op],label={sum:'a + b',difference:'a − b',multiple:'k a'}[op];
  const origin=[0,0],component=p=>'('+p.map(format).join(', ')+')';
  const series=[{points:[origin,a],color:'#176d58'},{points:[origin,b],color:'#4163a2'}];
  if(op!=='multiple') series.push({points:[a,result],dash:'3 3',color:'#515d66'});
  series.push({points:[origin,result],color:'#b75528'});
  const markers=[{p:a,text:'a',color:'#176d58'},{p:b,text:'b',color:'#4163a2'},{p:result,text:'R',color:'#b75528'}];
  const drawing=plot('原点から各ベクトルの先端へ。Rが結果',series,{equal:true,markers});
  return [node('h3',label+' = '+component(result)),drawing,
    node('p','a は緑、b は青、結果 R は橙。点はベクトルの先端です。'),
    table(['計算','結果'],[['和 a + b',component(sum)],['差 a − b',component(difference)],['実数倍 k a',component(multiple)],['内積 a · b',format(dot)]]),
    node('p',!a.some(Boolean)||!b.some(Boolean)?'零ベクトルとの内積は0です。':dot===0?'2本のベクトルが直交するので、内積は0です。':'内積は対応する成分の積を足して求めます。')];
});
