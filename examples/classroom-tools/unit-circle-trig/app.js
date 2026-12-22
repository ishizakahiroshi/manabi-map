setup(()=>{
  const angle=value('angle'), r=angle*Math.PI/180;
  const clean=n=>Math.abs(n)<1e-12?0:n;
  const sin=clean(Math.sin(r)),cos=clean(Math.cos(r));
  const x=159+78*cos,y=103-78*sin;
  const drawing=diagram('半径1の円。Pのx座標がcos、y座標がsin');
  drawing.append(art('circle',{cx:159,cy:103,r:78,fill:'#f5f9f6',stroke:'#5f7b6a'}));
  drawing.append(art('path',{d:'M55 103H266 M159 12V194',stroke:'#66786c',fill:'none'}));
  drawing.append(art('polygon',{points:'159,103 '+x+',103 '+x+','+y,fill:'#badfcf',stroke:'#247052'}));
  drawing.append(art('circle',{cx:x,cy:y,r:4,fill:'#9e4527'}));
  for(const [tx,ty,t] of [[268,106,'x'],[165,15,'y'],[235,119,'1'],[166,28,'1'],[x+6,y-5,'P']]) drawing.append(art('text',{x:tx,y:ty,'font-size':11},t));
  return [node('h3',angle+'° の三角比'),drawing,
    table(['比','値'],[['sin θ',format(sin)],['cos θ',format(cos)],['tan θ',cos===0?'未定義':format(sin/cos)]]),
    node('p','点 P は ('+format(cos)+', '+format(sin)+')。tan θ は sin θ を cos θ で割った値です。')];
});
