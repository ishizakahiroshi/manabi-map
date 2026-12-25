setup(()=>{
  const raw=get('values').value.trim();
  const tokens=raw?raw.split(/\s+/):[];
  if(tokens.length>200 || tokens.some(s=>!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(s) || !Number.isFinite(Number(s)) || Math.abs(Number(s))>1e6)) throw Error('−100万〜100万の数を空白で区切り、200個以内で入力してください。');
  const lower=value('lower'),width=value('width'),bins=value('bins'),upper=lower+width*bins;
  const counts=Array(bins).fill(0);
  let outside=0;
  for(const s of tokens) {
    const x=Number(s);
    if(x<lower || x>upper) outside++;
    else counts[Math.min(Math.floor((x-lower)/width),bins-1)]++;
  }
  const drawing=diagram('横軸は階級、縦軸は度数');
  const peak=Math.max(1,...counts),bar=260/bins;
  counts.forEach((count,i)=>{
    const h=125*count/peak;
    drawing.append(art('rect',{x:40+i*bar,y:160-h,width:bar,height:h,fill:'#75b39a',stroke:'#23634d'}));
  });
  drawing.append(art('path',{d:'M40 28V160H301',fill:'none',stroke:'#465f4d'}));
  for(const [x,y,label] of [[4,23,'度数'],[8,40,peak],[18,160,0],[40,183,lower],[276,183,upper]]) drawing.append(art('text',{x,y,'font-size':12},label));
  const rows=counts.map((n,i)=>[lower+i*width+'以上 '+(lower+(i+1)*width)+(i===bins-1?'以下':'未満'),n]);
  return [node('h3','範囲内 '+(tokens.length-outside)+'個 ／ 範囲外 '+outside+'個'),drawing,
    node('p','境界の値は右側の階級に入ります。最後の階級だけは上端も含みます。'),table(['階級','度数'],rows)];
});
