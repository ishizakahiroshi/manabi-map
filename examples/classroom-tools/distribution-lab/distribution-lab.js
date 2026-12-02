byId('values').addEventListener('input', () => {
  if (!byId('values').value.trim()) view.replaceChildren(make('p','データがありません。'));
});
function displayValue(value) { return Number(value.toPrecision(10)); }
setupLab(() => {
  const parts = byId('values').value.trim().split(/\s+/);
  if (!parts[0] || parts.length>80) throw Error('値を1〜80個入力してください。');
  const numbers = parts.map(x=>{
    const value = Number(x);
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(x) || !Number.isFinite(value) || Math.abs(value)>1000000) throw Error('−100万〜100万の数を入力してください。');
    return value;
  }).sort((a,b)=>a-b);
  const n=numbers.length, lo=numbers[0], hi=numbers[n-1];
  const mean=numbers.reduce((a,b)=>a+b,0)/n;
  const mid=(numbers[Math.floor((n-1)/2)]+numbers[Math.floor(n/2)])/2;
  const position = value => hi===lo ? 180 : 25 + (value-lo)/(hi-lo)*310;
  const drawing = graphic('0 0 360 145','データと平均・中央値の数直線');
  drawing.append(svg('line',{x1:25,x2:335,y1:56,y2:56,stroke:'#365b50'}));
  for (const value of new Set([lo,hi])) {
    const anchor = hi === lo ? 'middle' : value === lo ? 'start' : 'end';
    drawing.append(svg('text',{x:position(value),y:28,'text-anchor':anchor,'font-size':14},value));
  }
  const counts = new Map();
  for (const v of numbers) counts.set(v,(counts.get(v)||0)+1);
  for (const [v,count] of counts) drawing.append(svg('circle',{cx:position(v),cy:50,r:Math.min(9,3+Math.log2(count)*1.5),fill:'#24735b'}));
  for (const [value,y,label] of [[mean,88,'平均'],[mid,117,'中央値']]) {
    const x=position(value);
    drawing.append(svg('line',{x1:x,x2:x,y1:58,y2:y-8,stroke:'#935215'}));
    drawing.append(svg('text',{x:Math.max(34,Math.min(326,x)),y:y+5,'text-anchor':'middle','font-size':13},label));
  }
  return [drawing,make('h3','平均 '+displayValue(mean)+' ／ 中央値 '+displayValue(mid)+' ／ 範囲 '+displayValue(hi-lo)),
    make('p','小さい順：'+numbers.join('、')),make('p','範囲は最大値と最小値の差です。端の値を変え、平均と中央値を比べてみましょう。')];
});
