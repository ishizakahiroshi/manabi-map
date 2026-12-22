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

function intersect(a, ra, b, rb) {
  const dx = b.x-a.x, dy = b.y-a.y, distance = Math.hypot(dx,dy);
  if (!distance) {
    if (ra !== rb) return { points:[], reason:'同心の円で半径が異なるため、交点はありません。' };
    if (ra === 0) return { points:[a], reason:'半径0の2つの円が同じ点で重なります。' };
    return { points:[], reason:'円は完全に重なるため、共通点は無数にあります。' };
  }
  const eps = 1e-9;
  if (distance > ra+rb+eps) return { points:[], reason:'2つの円が離れているため、交点はありません。' };
  if (distance < Math.abs(ra-rb)-eps) return { points:[], reason:'一方の円がもう一方の内側にあり、交点はありません。' };
  const along = (ra*ra-rb*rb+distance*distance)/(2*distance);
  const foot = { x:a.x+along*dx/distance, y:a.y+along*dy/distance };
  if (Math.abs(distance-ra-rb) <= eps || Math.abs(distance-Math.abs(ra-rb)) <= eps) {
    return { points:[foot], reason:'2つの円の共通点は1個です。' };
  }
  const h = Math.sqrt(Math.max(0,ra*ra-along*along));
  return { points:[{ x:foot.x-h*dy/distance, y:foot.y+h*dx/distance },{ x:foot.x+h*dy/distance, y:foot.y-h*dx/distance }],
    reason:'2つの円の交点が2個あります。' };
}

function makePages() {
  const a = { x:numeric('ax'),y:numeric('ay') }, b = { x:numeric('bx'),y:numeric('by') };
  const ra = numeric('ra'), rb = numeric('rb'), step = Number(field('step').value);
  const { points, reason } = intersect(a,ra,b,rb);
  const view = coordinateView([{x:a.x-ra,y:a.y-ra},{x:a.x+ra,y:a.y+ra},{x:b.x-rb,y:b.y-rb},{x:b.x+rb,y:b.y+rb}]);
  const sheet = element('section'); sheet.className='sheet diagram';
  sheet.append(element('h2','手順' + field('step').selectedOptions[0].textContent));
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 440 274');
  svg.setAttribute('role','img'); svg.setAttribute('aria-label','中心A・Bと選択した手順までの作図');
  function line(p,q,stroke) { drawPart(svg,'line',{x1:view.x(p.x),y1:view.y(p.y),x2:view.x(q.x),y2:view.y(q.y),stroke,'stroke-width':2}); }
  function dot(p,name,offset) {
    drawPart(svg,'circle',{cx:view.x(p.x),cy:view.y(p.y),r:3.5,fill:'#15382f'});
    drawPart(svg,'text',{x:view.x(p.x)+5,y:view.y(p.y)+offset},name);
  }
  line(a,b,'#657c71');
  if (step >= 2) drawPart(svg,'circle',{cx:view.x(a.x),cy:view.y(a.y),r:ra*view.scale,fill:'none',stroke:'#17655b','stroke-width':2});
  if (step >= 3) drawPart(svg,'circle',{cx:view.x(b.x),cy:view.y(b.y),r:rb*view.scale,fill:'none',stroke:'#a2501c','stroke-width':2,'stroke-dasharray':'6 3'});
  if (step === 4 && points.length === 2) line(points[0],points[1],'#1e50a2');
  dot(a,'A',-5); dot(b,'B',14);
  if (step >= 3) points.forEach((p,i)=>dot(p,i===0?'P':'Q',-5));
  sheet.append(svg,element('p','中心 A'+coord(a)+'、半径 '+ra+' ／ 中心 B'+coord(b)+'、半径 '+rb));
  if (step >= 3) {
    sheet.append(element('p',reason + ' ' + points.map((p,i)=>(i===0?'P':'Q')+coord(p)).join('、')));
    if (step === 4) sheet.append(element('p',points.length !== 2 ? '異なる2交点が必要なので、この条件では交点を結ぶ直線を引けません。' :
      ra === rb ? '定規でPとQを結びます。2つの半径が等しいので、直線PQは線分ABの垂直二等分線になります。' :
      '定規でPとQを結びます。直線PQは中心を結ぶ線分ABに垂直です。半径が異なるため、ABの中点は通りません。'));
  } else sheet.append(element('p',step===1?'定規で2つの中心AとBを結びます。':'コンパスを円Aの半径に開き、Aを中心に描きます。'));
  field('prev').disabled = step===1;
  field('next').disabled = step===4;
  return {pages:[sheet],description:'手順'+step+'を表示しています。'};
}

for (const [id,delta] of [['prev',-1],['next',1]]) {
  document.getElementById(id).addEventListener('click', () => {
    const form = document.querySelector('form');
    if (!form.reportValidity()) return;
    const step = document.getElementById('step');
    step.value = Math.max(1,Math.min(4,Number(step.value)+delta));
    form.requestSubmit();
  });
}
