const initial = ['0,1','1,0','1,1','2,1','3,1','1,2'];
const selected = new Set(initial);
const key=(x,y)=>[x,y].join(',');
const buttons=new Map();
for(let y=0;y<6;y++) for(let x=0;x<6;x++) {
  const id=key(x,y);
  const button=node('button','',{type:'button','aria-label':(y+1)+'行'+(x+1)+'列'});
  button.addEventListener('click',()=>{
    if(selected.has(id)) selected.delete(id); else selected.add(id);
    update();
  });
  get('tiles').append(button);
  buttons.set(id,button);
}
// Signed basis axes track the right/down/normal directions of each folded face.
function foldCube(cells) {
  if(cells.size!==6) return {reason:'現在'+cells.size+'マス。ちょうど6マスを選んでください。'};
  const origin=cells.values().next().value;
  const queue=[origin], frames=new Map([[origin,[1,2,3]]]);
  for(let i=0;i<queue.length;i++) {
    const id=queue[i], [x,y]=id.split(',').map(Number);
    const [r,d,n]=frames.get(id);
    const moves=[[x+1,y,[-n,d,r]],[x-1,y,[n,d,-r]],[x,y+1,[r,-n,d]],[x,y-1,[r,n,-d]]];
    for (const [nx,ny,frame] of moves) {
      const neighbor=key(nx,ny);
      if (!cells.has(neighbor)) continue;
      if (frames.has(neighbor)) {
        if(frames.get(neighbor).join()!==frame.join()) return {reason:'展開図になりません。つながった辺に沿って折る向きが矛盾します。'};
      } else {
        frames.set(neighbor,frame);
        queue.push(neighbor);
      }
    }
  }
  if(frames.size!==6) return {reason:'展開図になりません。6マスを辺でつないでください。'};
  if(new Set([...frames.values()].map(frame=>frame[2])).size!==6) return {reason:'展開図になりません。折ると2枚以上の面が同じ位置に重なります。'};
  return {reason:'立方体の展開図です。6枚がそれぞれ別の面になります。',frames};
}
const names={'1':'右','-1':'左','2':'下','-2':'上','3':'前','-3':'後'};
const update=setup(()=>{
  const result=foldCube(selected);
  const drawing=diagram('選んだマスと折った面の対応','0 0 210 210');
  for (const [id,button] of buttons) {
    const active=selected.has(id);
    button.setAttribute('aria-pressed',String(active));
    button.textContent=active?'●':'·';
    if(!active) continue;
    const [x,y]=id.split(',').map(s=>10+Number(s)*32);
    drawing.append(art('rect',{x,y,width:32,height:32,fill:'#d8eee2',stroke:'#195c46'}));
    if(result.frames) drawing.append(art('text',{x:x+16,y:y+21,'text-anchor':'middle'},names[result.frames.get(id)[2]]));
  }
  return [node('h3',result.reason),drawing];
},()=>{selected.clear();for(const id of initial) selected.add(id);});
