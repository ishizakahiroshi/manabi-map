function drawPart(svg, tag, attrs, content) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  svg.append(node);
  return node;
}

function coordinateView(points) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min(376 / Math.max(maxX-minX, 2), 202 / Math.max(maxY-minY, 2));
  const centerX = (minX+maxX)/2, centerY = (minY+maxY)/2;
  return { scale, x: val => 220+(val-centerX)*scale, y: val => 137-(val-centerY)*scale,
    worldX: px => (px-220)/scale+centerX, worldY: py => (137-py)/scale+centerY };
}

function coord(p) {
  return '(' + Number(p.x.toFixed(3)) + ', ' + Number(p.y.toFixed(3)) + ')';
}

function reflect(p, a, b, line) {
  if (!line) return { x:2*a.x-p.x, y:2*a.y-p.y };
  const dx=b.x-a.x, dy=b.y-a.y, length2=dx*dx+dy*dy;
  if (!length2) throw Error('軸を決める2点には異なる座標を入力してください。');
  const along=((p.x-a.x)*dx+(p.y-a.y)*dy)/length2;
  return { x:2*(a.x+along*dx)-p.x,y:2*(a.y+along*dy)-p.y };
}

let lastDrawing;
let drag;
function configureMode() {
  const line = document.getElementById('kind').value==='line';
  const group = document.getElementById('bFields');
  group.hidden = !line;
  group.disabled = !line;
  document.getElementById('aLabel').textContent = line?'軸を通る点A':'対称の中心C';
}
document.getElementById('kind').addEventListener('change',configureMode);
document.querySelector('form').addEventListener('reset',()=>setTimeout(configureMode,0));

function makePages() {
  const line=field('kind').value==='line';
  const a={x:numeric('ax'),y:numeric('ay')}, b={x:numeric('bx'),y:numeric('by')};
  const p={x:numeric('px'),y:numeric('py')};
  const q=reflect(p,a,b,line);
  const view=drag ? drag.view : coordinateView(line?[a,b,p,q]:[a,p,q]);
  const sheet=element('section');
  sheet.className='sheet diagram';
  sheet.append(element('h2',line?'軸対称':'点対称'));
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 440 274');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label','点Pと対応する点Qの位置。座標は図の下にあります。');
  if (line) {
    const dx=b.x-a.x, dy=b.y-a.y, len=Math.hypot(dx,dy);
    drawPart(svg,'line',{x1:view.x(a.x)-600*dx/len,y1:view.y(a.y)+600*dy/len,x2:view.x(a.x)+600*dx/len,y2:view.y(a.y)-600*dy/len,stroke:'#385a85','stroke-width':2});
  }
  drawPart(svg,'line',{x1:view.x(p.x),y1:view.y(p.y),x2:view.x(q.x),y2:view.y(q.y),stroke:'#777','stroke-dasharray':'5 3'});
  function dot(point,name,color,offset,move=false) {
    const group=drawPart(svg,'g',move?{'data-drag':name}:{});
    drawPart(group,'circle',{cx:view.x(point.x),cy:view.y(point.y),r:move?13:4,fill:move?'transparent':color});
    if (move) drawPart(group,'circle',{cx:view.x(point.x),cy:view.y(point.y),r:5,fill:color});
    drawPart(group,'text',{x:view.x(point.x)+6,y:view.y(point.y)+offset},name);
  }
  dot(a,line?'A':'C','#385a85',14);
  if (line) dot(b,'B','#385a85',14);
  dot(p,'P','#17655b',-6,true); dot(q,'Q','#a14a22',14,true);
  sheet.append(svg,element('p',line?'対称軸は A'+coord(a)+' と B'+coord(b)+' を通る直線です。':'対称の中心 C'+coord(a)));
  sheet.append(element('p','1回目　P'+coord(p)+' → Q'+coord(q)));
  if (field('rounds').value==='2') {
    const again=reflect(q,a,b,line);
    sheet.append(element('p','2回目　Q'+coord(q)+' → '+coord(again)+'。元の点Pに戻ります。'));
  }
  lastDrawing={view,a,b,line};
  return {pages:[sheet],description:'図と座標を更新しました。'};
}

const region=document.getElementById('preview');
region.addEventListener('pointerdown',event=>{
  const point=event.target.closest('[data-drag]');
  const svg=point?.closest('svg');
  if (!svg || !event.isPrimary || field('print').disabled || !document.querySelector('form').reportValidity()) return;
  // A fixed transform during a gesture keeps the point beneath the pointer.
  const inverse=svg.getScreenCTM().inverse();
  drag={...lastDrawing,which:point.dataset.drag,inverse,id:event.pointerId};
  region.setPointerCapture(event.pointerId);
  event.preventDefault();
});
region.addEventListener('pointermove',event=>{
  if (!drag || event.pointerId!==drag.id) return;
  const at=new DOMPoint(event.clientX,event.clientY).matrixTransform(drag.inverse);
  const world={x:drag.view.worldX(at.x),y:drag.view.worldY(at.y)};
  const p=drag.which==='P'?world:reflect(world,drag.a,drag.b,drag.line);
  for (const key of ['x','y']) field('p'+key).value=Math.min(1000,Math.max(-1000,p[key])).toFixed(1);
  generate();
});
function finishDrag(event) {
  if (!drag || event.pointerId!==drag.id) return;
  drag=null;
  generate();
}
region.addEventListener('pointerup',finishDrag);
region.addEventListener('pointercancel',finishDrag);
region.addEventListener('lostpointercapture',finishDrag);
