const el = id => document.getElementById(id);
const form = document.querySelector('form');
const board = el('display');
const full = el('fullscreen');
form.addEventListener('submit', event => {
  event.preventDefault();
  const title = el('title').value.trim();
  const instructions = el('instructions').value.trim();
  const steps = el('steps').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (!title || !instructions || !steps.length || steps.length > 12 || steps.some(s => Array.from(s).length > 160)) {
    el('status').textContent = '題名・指示を入力し、手順は各160文字以内、1〜12件にしてください。';
    return;
  }
  el('board-title').textContent = title;
  el('board-instructions').textContent = instructions;
  el('board-steps').replaceChildren(...steps.map(step => {
    const li = document.createElement('li');
    li.textContent = step;
    return li;
  }));
  el('status').textContent = '';
  el('notice').textContent = '';
  form.hidden = true;
  document.body.classList.add('presenting');
  board.hidden = false;
  el('board-title').focus();
});
form.addEventListener('reset', () => { el('status').textContent = ''; });
full.addEventListener('click', async () => {
  try {
    if (document.fullscreenElement === board) await document.exitFullscreen();
    else await board.requestFullscreen();
    el('notice').textContent = '';
  } catch {
    el('notice').textContent = '全画面に切り替えられませんでした。この画面で引き続き掲示できます。';
  }
});
document.addEventListener('fullscreenchange', () => {
  full.textContent = document.fullscreenElement === board ? '全画面を終了' : '全画面表示';
});
el('edit').addEventListener('click', async () => {
  if (document.fullscreenElement === board) {
    try { await document.exitFullscreen(); } catch { el('notice').textContent = 'Escで全画面を終了してください。'; return; }
  }
  document.body.classList.remove('presenting');
  board.hidden = true;
  form.hidden = false;
  el('title').focus();
});
el('print').addEventListener('click', () => window.print());
