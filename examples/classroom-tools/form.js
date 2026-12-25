const form = document.querySelector('form');
const preview = document.querySelector('#preview');
const statusLine = document.querySelector('#status');
const printButton = document.querySelector('#print');
const tool = document.body.dataset.tool;
const field = id => document.getElementById(id);
const numeric = id => field(id).valueAsNumber;

function element(tag, content) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  return node;
}

function generate() {
  if (!form.reportValidity()) return;
  try {
    const result = makePages(tool);
    preview.replaceChildren(...result.pages);
    document.body.classList.toggle('landscape', result.landscape === true);
    statusLine.textContent = result.description;
    printButton.disabled = false;
  } catch (error) {
    statusLine.textContent = error.message;
    printButton.disabled = true;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  generate();
});
form.addEventListener('input', () => {
  printButton.disabled = true;
  statusLine.textContent = '入力を変更しました。「作成」で見本を更新してください。';
});
// Native reset restores the default values after the reset event completes.
form.addEventListener('reset', () => setTimeout(generate, 0));
printButton.addEventListener('click', () => window.print());
generate();
