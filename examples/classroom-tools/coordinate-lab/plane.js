/* Cartesian plot for the classroom geometry tools. Coordinates run from -10 to 10. */
function setupPlane({ initial, drawGeometry }) {
  const form = document.querySelector('form');
  const plot = document.getElementById('plot');
  const results = document.getElementById('results');
  const status = document.getElementById('status');
  const print = document.getElementById('print');
  const namespace = 'http://www.w3.org/2000/svg';
  const pointNames = Object.keys(initial);
  const fmt = value => Number(value.toFixed(2)).toString();
  const pos = ([x, y]) => [130 + 10 * x, 130 - 10 * y];
  let drag = null;

  function shape(parent, tag, attributes, text) {
    const child = document.createElementNS(namespace, tag);
    for (const [name, value] of Object.entries(attributes)) child.setAttribute(name, value);
    if (text !== undefined) child.textContent = text;
    parent.append(child);
    return child;
  }
  function line(parent, from, to, className) {
    const [x1, y1] = pos(from);
    const [x2, y2] = pos(to);
    shape(parent, 'line', { x1, y1, x2, y2, class: className });
  }

  const background = shape(plot, 'g', { 'aria-hidden': true });
  for (let i = -10; i <= 10; i++) {
    line(background, [i,-10], [i,10], i ? 'gridline' : 'axis');
    line(background, [-10,i], [10,i], i ? 'gridline' : 'axis');
    if (i % 5 === 0 && i !== 0) {
      shape(background, 'text', { x:pos([i,0])[0], y:145, class:'tick', 'text-anchor':'middle' }, i);
      shape(background, 'text', { x:125, y:pos([0,i])[1]-3, class:'tick', 'text-anchor':'end' }, i);
    }
  }
  shape(background, 'text', { x:123, y:142, class:'tick' }, '0');
  shape(background, 'text', { x:244, y:133, class:'axis-name' }, 'x');
  shape(background, 'text', { x:127, y:19, class:'axis-name' }, 'y');
  const figure = shape(plot, 'g', {});
  const handles = shape(plot, 'g', {});
  const fields = Object.fromEntries(pointNames.map(name => [name, ['x','y'].map(axis => document.getElementById(name.toLowerCase()+axis))]));
  const dots = pointNames.map(name => {
    const marker = shape(handles, 'g', { 'data-vertex':name, class:'vertex' });
    shape(marker, 'circle', { r:9.5, class:'hit' });
    shape(marker, 'circle', { r:3.5, class:'dot' });
    shape(marker, 'text', { x:6, y:-6 }, name);
    return marker;
  });
  function update() {
    const points = {};
    for (const name of pointNames) {
      const inputs = fields[name];
      if (inputs.some(input => !input.validity.valid || !Number.isFinite(input.valueAsNumber))) {
        status.textContent = '各座標は−10から10まで、0.1刻みで入力してください。図には直前の値が表示されています。';
        print.disabled = true;
        return;
      }
      points[name] = inputs.map(input => input.valueAsNumber);
    }
    figure.replaceChildren();
    const metrics = drawGeometry({ points, figure, shape, line, pos, fmt });
    const rows = metrics.map(([label, value]) => {
      const row = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = value;
      row.append(dt, dd);
      return row;
    });
    results.replaceChildren(...rows);
    pointNames.forEach((name, i) => {
      const point = points[name];
      dots[i].setAttribute('transform', 'translate(' + pos(point).join(' ') + ')');
      dots[i].setAttribute('aria-label', name + ' (' + point.join(', ') + ')');
    });
    status.textContent = '';
    print.disabled = false;
  }
  plot.addEventListener('pointerdown', event => {
    const vertex = event.target.closest('[data-vertex]');
    if (!vertex || drag || event.button !== 0) return;
    plot.setPointerCapture(event.pointerId);
    drag = { id:event.pointerId, name:vertex.dataset.vertex };
    event.preventDefault();
  });
  plot.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    const matrix = plot.getScreenCTM();
    if (!matrix) return;
    const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const snap = n => Math.max(-10, Math.min(10, Math.round(n*10)/10));
    const inputs = fields[drag.name];
    inputs[0].value = snap((local.x-130)/10);
    inputs[1].value = snap((130-local.y)/10);
    update();
  });
  plot.addEventListener('lostpointercapture', event => { if (drag?.id === event.pointerId) drag = null; });
  form.addEventListener('input', update);
  form.addEventListener('submit', event => { event.preventDefault(); update(); });
  form.addEventListener('reset', () => setTimeout(update, 0));
  print.addEventListener('click', () => window.print());
  update();
}
