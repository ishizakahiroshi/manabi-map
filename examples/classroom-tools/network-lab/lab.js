lab(()=>{
  const nodes=words(val('nodes'));
  if(!nodes.length || nodes.length>20 || new Set(nodes).size!==nodes.length || nodes.some(id=>!/^[\p{L}\p{N}_-]{1,8}$/u.test(id))) throw Error('異なる地点名を1〜20個、1個8文字以内で入力してください。');
  const graph=new Map(nodes.map(id=>[id,[]]));
  const lines=val('links').split('\n').map(x=>x.trim()).filter(Boolean);
  if(lines.length>100) throw Error('道は100本までです。');
  for(const line of lines) {
    const [a,b,weight,...rest]=words(line);
    if(rest.length || !graph.has(a)||!graph.has(b)||a===b) throw Error('道には異なる2地点と待ち時間を指定してください。');
    const cost=numeric(weight,1,10000);
    graph.get(a).push([b,cost]);graph.get(b).push([a,cost]);
  }
  const start=val('start').trim(),target=val('target').trim();
  if(!graph.has(start)||!graph.has(target)) throw Error('出発地点と目的地点を登録した地点名から選んでください。');
  const dist=new Map(nodes.map(id=>[id,Infinity])), previous=new Map(), open=new Set(nodes), visited=[];
  dist.set(start,0);
  while(open.size) {
    const u=[...open].sort((a,b)=>dist.get(a)-dist.get(b))[0];
    if(!Number.isFinite(dist.get(u))) break;
    open.delete(u);visited.push([u,dist.get(u)+' ms']);
    if(u===target) break;
    for(const [v,cost] of graph.get(u)) {
      const next=dist.get(u)+cost;
      if(next<dist.get(v)){dist.set(v,next);previous.set(v,u);}
    }
  }
  const path=[];
  if(Number.isFinite(dist.get(target))) for(let u=target;u!==undefined;u=previous.get(u)) path.unshift(u);
  return [node('p',path.length?path.join(' → ')+'：'+dist.get(target)+' ms':'目的地点へ届く経路はありません。','metric'),
    node('p','出発からの合計が小さい地点から順に確定します。'),dataTable(['確定した地点','合計の待ち時間'],visited)];
});
