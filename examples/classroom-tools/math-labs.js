const form = document.querySelector('form');
const byId = id => document.getElementById(id);
const view = byId('view');
const make = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
function svg(tag, attrs, label) {
  const node = document.createElementNS('http://www.w3.org/2000/svg',tag);
  for (const [name,value] of Object.entries(attrs)) node.setAttribute(name,value);
  if (label !== undefined) node.textContent = label;
  return node;
}
function graphic(box,label) { return svg('svg',{viewBox:box,role:'img','aria-label':label}); }
function setupLab(render, reset) {
  function update() {
    byId('print').disabled = true;
    try {
      if (!form.checkValidity()) throw Error('入力範囲を確認してください。');
      const output = render();
      view.replaceChildren(make('h2',document.querySelector('h1').textContent),...output);
      byId('status').textContent = '';
      byId('print').disabled = false;
    } catch (e) { byId('status').textContent = e.message; }
  }
  form.addEventListener('submit', event => { event.preventDefault(); update(); });
  form.addEventListener('input', update);
  form.addEventListener('reset', () => setTimeout(() => { if (reset) reset(); update(); }, 0));
  byId('print').addEventListener('click', () => window.print());
  update();
  return update;
}
const rounded = value => Number(value.toFixed(3));
