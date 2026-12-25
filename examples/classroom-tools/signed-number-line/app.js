setup(()=>{
  const start=value('start'),amount=value('amount'),add=get('op').value==='add';
  const move=add?amount:-amount,end=start+move;
  const min=Math.min(start,end,0)-1,max=Math.max(start,end,0)+1;
  const x=n=>25+(n-min)/(max-min)*270;
  const drawing=diagram('数直線に開始点、向き、到着点を示した図','0 0 320 110');
  drawing.append(art('line',{x1:16,y1:59,x2:304,y2:59,stroke:'#526a5a'}));
  if(move) {
    const target=x(end),direction=Math.sign(move);
    drawing.append(art('line',{x1:x(start),y1:42,x2:target,y2:42,stroke:'#156b52','stroke-width':3}));
    drawing.append(art('polygon',{points:[[target,42],[target-7*direction,37],[target-7*direction,47]].map(p=>p.join(',')).join(' '),fill:'#156b52'}));
  }
  for(const n of new Set([start,end,0])) {
    drawing.append(art('line',{x1:x(n),y1:53,x2:x(n),y2:65,stroke:'#284e38'}));
    drawing.append(art('text',{x:x(n),y:n===end?97:79,'font-size':12,'text-anchor':'middle'},n));
  }
  return [node('h3',start+(add?' + ':' − ')+'('+amount+') = '+end),drawing,
    node('p',move?'開始点 '+start+' から'+(move>0?'右へ':'左へ')+Math.abs(move)+'進み、'+end+' に着きます。':'移動は0。開始点にとどまります。'),
    node('p','到着点から0までの距離（絶対値）は '+Math.abs(end)+' です。')];
});
