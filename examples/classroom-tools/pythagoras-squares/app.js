setup(()=>{
  const a=value('a'), b=value('b'), c=Math.hypot(a,b);
  // Outward-facing squares share the same scale as triangle vertices O, A and B.
  const O=[0,0],A=[a,0],B=[0,b];
  const squares=[
    {p:[O,A,[a,-a],[0,-a]], area:a*a, color:'#bee0c9',label:'a²'},
    {p:[B,O,[-b,0],[-b,b]], area:b*b, color:'#b4d4ea',label:'b²'},
    {p:[A,B,[b,b+a],[a+b,a]], area:c*c, color:'#f4d1a7',label:'c²'}
  ];
  const points=squares.flatMap(s=>s.p);
  const loX=Math.min(...points.map(p=>p[0])),loY=Math.min(...points.map(p=>p[1]));
  const hiX=Math.max(...points.map(p=>p[0])),hiY=Math.max(...points.map(p=>p[1]));
  const size=Math.min(264/(hiX-loX),170/(hiY-loY));
  const screen=([x,y])=>[160+(x-(loX+hiX)/2)*size,100-(y-(loY+hiY)/2)*size];
  const drawing=diagram('直角三角形と各辺に作った正方形');
  for(const square of squares) {
    drawing.append(art('polygon',{points:square.p.map(p=>screen(p).join(',')).join(' '),fill:square.color,stroke:'#375646'}));
    // Keep text outside very small squares by using the accompanying area table.
    if(size*Math.sqrt(square.area)>16) {
      const center=screen([0,1].map(i=>square.p.reduce((s,p)=>s+p[i],0)/4));
      drawing.append(art('text',{x:center[0],y:center[1]+4,'text-anchor':'middle','font-size':13},square.label));
    }
  }
  drawing.append(art('polygon',{points:[O,A,B].map(p=>screen(p).join(',')).join(' '),fill:'white',stroke:'#274c3f'}));
  return [node('h3',format(a*a)+' + '+format(b*b)+' = '+format(a*a+b*b)),drawing,
    table(['辺','辺の長さ','正方形の面積'],[['a',a,format(a*a)],['b',b,format(b*b)],['斜辺 c',format(c),format(a*a+b*b)]]),
    node('p','斜辺の正方形の面積は、直角をはさむ2辺の正方形の面積の和です。')];
});
