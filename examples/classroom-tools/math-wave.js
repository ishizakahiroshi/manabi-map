const get = id => document.getElementById(id);
const value = id => get(id).valueAsNumber;
const format = n => Number(n.toPrecision(7)).toString();
function node(tag, text, attrs = {}) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  for (const [k,v] of Object.entries(attrs)) item.setAttribute(k,v);
  return item;
}
function art(tag, attrs, text) {
  const n = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [k,v] of Object.entries(attrs)) n.setAttribute(k,v);
  if (text !== undefined) n.textContent = text;
  return n;
}
function diagram(label, box='0 0 320 210') {
  return art('svg',{ viewBox:box,role:'img','aria-label':label });
}
function table(headers,rows) {
  const t = node('table');
  const head = t.createTHead().insertRow();
  for (const header of headers) head.append(node('th',header,{scope:'col'}));
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const item of row) tr.insertCell().textContent = item;
  }
  return t;
}
function plot(label,series,{equal=false,markers=[]}={}) {
  const drawing = diagram(label);
  const points = [...series.flatMap(s=>s.points),...markers.map(m=>m.p)];
  const xs=points.map(p=>p[0]), ys=points.map(p=>p[1]);
  let loX=Math.min(0,...xs), hiX=Math.max(0,...xs), loY=Math.min(0,...ys), hiY=Math.max(0,...ys);
  if (hiX===loX) {hiX++;loX--;}
  if (hiY===loY) {hiY++;loY--;}
  if (equal) {
    const unit=Math.max((hiX-loX)/248,(hiY-loY)/140);
    const cx=(hiX+loX)/2, cy=(hiY+loY)/2;
    loX=cx-124*unit;hiX=cx+124*unit;loY=cy-70*unit;hiY=cy+70*unit;
  }
  const x=n=>47+248*(n-loX)/(hiX-loX), y=n=>173-140*(n-loY)/(hiY-loY);
  const append=(tag,attrs,text)=>drawing.append(art(tag,attrs,text));
  append('rect',{x:47,y:33,width:248,height:140,fill:'#f8faf7',stroke:'#b8c8bb'});
  append('line',{x1:47,y1:y(0),x2:295,y2:y(0),stroke:'#61746a'});
  append('line',{x1:x(0),y1:33,x2:x(0),y2:173,stroke:'#61746a'});
  for (const [tx,ty,str,align] of [[47,193,format(loX),'start'],[295,193,format(hiX),'end'],[43,42,format(hiY),'end'],[43,172,format(loY),'end'],[307,y(0)+3,'x','middle'],[x(0),20,'y','middle']]) append('text',{x:tx,y:ty,'text-anchor':align,'font-size':10},str);
  for (const s of series) {
    append('polyline',{points:s.points.map(([a,b])=>x(a)+','+y(b)).join(' '), fill:'none', stroke:s.color||'#136e5d','stroke-width':2.3,'stroke-dasharray':s.dash||'none'});
  }
  for (const {p,text,color} of markers) {
    append('circle',{cx:x(p[0]),cy:y(p[1]),r:3.5,fill:color||'#a04924'});
    if(text) append('text',{x:x(p[0])+4,y:y(p[1])-6,'font-size':10},text);
  }
  return drawing;
}
function setup(render,reset) {
  const form=document.querySelector('form');
  function update() {
    const view=get('output');
    view.replaceChildren();
    try {
      if (!form.checkValidity()) throw Error('入力範囲と刻みを確認してください。');
      view.append(...render());
      get('status').textContent='';
      get('print').disabled=false;
    } catch(e) {
      get('status').textContent=e.message;
      get('print').disabled=true;
    }
  }
  form.addEventListener('input',update);
  form.addEventListener('submit',e=>{e.preventDefault();update();});
  form.addEventListener('reset',()=>setTimeout(()=>{reset?.();update();},0));
  get('print').addEventListener('click',()=>window.print());
  update();
  return update;
}
