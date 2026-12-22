const gravity = 9.80665;
const radians = Math.PI / 180;
const valueOf = id => document.getElementById(id).valueAsNumber;
const choiceOf = id => document.getElementById(id).value;
function rounded(value) {
  return String(Number(value.toPrecision(7)));
}
// Reduce periodic inputs before converting to radians so whole cycles return exactly zero.
function sineCycles(cycles) {
  const phase = cycles % 1;
  if (phase === 0 || Math.abs(phase) === 0.5) return 0;
  return Math.sin(2 * Math.PI * phase);
}
function equalWithinRoundoff(a, b) {
  return Math.abs(a - b) <= 4 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
}
function quantity(value, unit) { return rounded(value) + (unit ? ' ' + unit : ''); }
function comparison(caption, columns, rows) {
  const table = element('table');
  table.append(element('caption', caption));
  const head = table.createTHead().insertRow();
  for (const title of columns) {
    const th = element('th', title);
    th.scope = 'col';
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    for (const item of row) tr.insertCell().textContent = typeof item === 'number' ? rounded(item) : item;
  }
  return table;
}
// All bounds are in model units. Sample two complete cycles for a periodic plot.
function curve(caption, xUnit, yUnit, xmin, xmax, ymin, ymax, getY) {
  const fig = element('figure');
  fig.append(element('figcaption', caption));
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 480 202');
  svg.setAttribute('role','img');
  svg.setAttribute('aria-label', caption + '。横軸 ' + xUnit + '、縦軸 ' + yUnit);
  function add(tag, attrs, content) {
    const node = document.createElementNS(svg.namespaceURI, tag);
    for (const [key,val] of Object.entries(attrs)) node.setAttribute(key,val);
    if (content!==undefined) node.textContent=content;
    svg.append(node);
  }
  const left=66, right=466, top=25, bottom=159;
  const yPixel=y=>bottom-(y-ymin)/(ymax-ymin)*(bottom-top);
  add('line',{x1:left,y1:top,x2:left,y2:bottom,stroke:'#668176'});
  add('line',{x1:left,y1:yPixel(0),x2:right,y2:yPixel(0),stroke:'#668176'});
  const samples=Array.from({length:241},(_,i)=>{
    const t=i/240, x=xmin+(xmax-xmin)*t;
    return (left+(right-left)*t)+','+yPixel(getY(x));
  });
  add('polyline',{points:samples.join(' '),fill:'none',stroke:'#17655b','stroke-width':2.5});
  for (const y of [ymax,0,ymin]) add('text',{x:left-3,y:yPixel(y)+4,'text-anchor':'end'},rounded(y));
  add('text',{x:left,y:181}, rounded(xmin));
  add('text',{x:right,y:181,'text-anchor':'end'}, rounded(xmax));
  add('text',{x:left,y:15},yUnit);
  add('text',{x:(left+right)/2,y:199,'text-anchor':'middle'},xUnit);
  fig.append(svg);
  return fig;
}
function physicsResult(metrics, explanation, illustration) {
  const sheet=element('section');
  sheet.className='sheet physics-sheet';
  sheet.append(element('h2',document.querySelector('h1').textContent));
  const inputSummary = Array.from(document.querySelectorAll('form input,form select'), node => {
    const value = node.tagName==='SELECT' ? node.selectedOptions[0].textContent : node.value;
    return node.labels[0].firstChild.textContent.trim()+' '+value;
  });
  sheet.append(element('p',inputSummary.join(' ／ ')));
  const metricsList=element('dl');
  for (const [name,display] of metrics) {
    const entry=element('div');
    entry.append(element('dt',name),element('dd',display));
    metricsList.append(entry);
  }
  sheet.append(metricsList,element('p',explanation),illustration,element('p',field('assumption').textContent));
  return { pages:[sheet],description:'入力した条件で計算しました。' };
}
