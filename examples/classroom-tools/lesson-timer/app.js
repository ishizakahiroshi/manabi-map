const el = id => document.getElementById(id);
const activities = el('activities');
const form = document.querySelector('form');
let plan = [];
let state = 'idle';
let elapsed = 0;
let startedAt = 0;
let currentIndex = 0;
let timer = null;
let audio;
function addActivity(name = '', seconds = 60) {
  const row = document.createElement('div');
  row.className = 'activity';
  const nameLabel = document.createElement('label');
  const caption = document.createElement('span');
  const input = document.createElement('input');
  input.type = 'text';
  input.required = true;
  input.maxLength = 60;
  input.value = name;
  nameLabel.append(caption, input);
  const durationLabel = document.createElement('label');
  const duration = document.createElement('input');
  duration.type = 'number';
  duration.min = '1';
  duration.max = '7200';
  duration.required = true;
  duration.value = seconds;
  durationLabel.append('時間（秒）', duration);
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '削除';
  remove.addEventListener('click', () => {
    const position = Array.from(activities.children).indexOf(row);
    row.remove();
    updateRows();
    (activities.children[Math.min(position, activities.children.length-1)]?.querySelector('input') || el('add')).focus();
  });
  row.append(nameLabel, durationLabel, remove);
  activities.append(row);
  updateRows();
  return input;
}
function updateRows() {
  [...activities.children].forEach((row, i) => {
    row.querySelector('span').textContent = '活動' + (i + 1);
    row.querySelector('button').disabled = activities.children.length === 1;
    row.querySelector('button').setAttribute('aria-label', '活動' + (i + 1) + 'を削除');
  });
  el('add').disabled = activities.children.length >= 20;
}
function format(ms) {
  const seconds = Math.ceil(ms / 1000);
  return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
function primeSound() {
  if (!el('sound').checked) return;
  try {
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
  } catch { /* The clock also works without audio support. */ }
}
function chime() {
  if (!el('sound').checked || audio?.state !== 'running') return;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const now = audio.currentTime;
  gain.gain.setValueAtTime(.12, now);
  gain.gain.exponentialRampToValueAtTime(.001, now + .22);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  oscillator.start(now);
  oscillator.stop(now + .22);
}
function position() {
  return state === 'running' ? elapsed + Math.max(0, performance.now() - startedAt) : elapsed;
}
function updateControls() {
  el('run').textContent = ({ idle:'開始', running:'一時停止', paused:'再開', done:'もう一度開始' })[state];
  const active = state === 'running' || state === 'paused';
  el('settings').disabled = active;
  el('skip').disabled = !active;
  el('stop').disabled = !active;
  clearInterval(timer);
  timer = state === 'running' ? setInterval(tick, 150) : null;
}
function tick() {
  if (state === 'idle' || state === 'done') return;
  const at = position();
  const index = plan.findIndex(activity => activity.end > at);
  if (index < 0) {
    state = 'done';
    currentIndex = plan.length;
    el('phase').textContent = '全' + plan.length + '活動が完了しました。';
    el('current').textContent = '終了';
    el('remaining').textContent = '00:00';
    el('next').textContent = '';
    updateControls();
    chime();
    return;
  }
  const phase = '活動' + (index + 1) + ' / ' + plan.length + (state === 'paused' ? '（一時停止中）' : '（進行中）');
  if (phase !== el('phase').textContent) el('phase').textContent = phase;
  el('current').textContent = plan[index].name;
  el('next').textContent = plan[index+1] ? '次の活動　' + plan[index+1].name : '最後の活動です。';
  el('remaining').textContent = format(plan[index].end - at);
  if (index !== currentIndex) chime();
  currentIndex = index;
}
function idle() {
  state = 'idle';
  plan = [];
  elapsed = 0;
  currentIndex = 0;
  el('current').textContent = '授業の進行';
  el('next').textContent = '';
  el('remaining').textContent = '00:00';
  el('phase').textContent = '開始前';
  el('status').textContent = '';
  updateControls();
}
form.addEventListener('submit', event => {
  event.preventDefault();
  if (state === 'running') {
    tick();
    if (state === 'done') return;
    elapsed = position();
    state = 'paused';
  } else if (state === 'paused') {
    primeSound();
    startedAt = performance.now();
    state = 'running';
  } else {
    const draft = [];
    let end = 0;
    for (const row of activities.children) {
      const name = row.querySelector('[type=text]').value.trim();
      if (!name) { el('status').textContent = '各活動の名前を入力してください。'; row.querySelector('input').focus(); return; }
      end += row.querySelector('[type=number]').valueAsNumber * 1000;
      draft.push({ name, end });
    }
    primeSound();
    plan = draft;
    elapsed = 0;
    startedAt = performance.now();
    currentIndex = 0;
    state = 'running';
    el('status').textContent = '';
  }
  updateControls();
  tick();
});
el('skip').addEventListener('click', () => {
  tick();
  if (state === 'done') return;
  elapsed = plan[currentIndex].end;
  startedAt = performance.now();
  tick();
});
el('stop').addEventListener('click', idle);
el('sound').addEventListener('change', primeSound);
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
el('add').addEventListener('click', () => addActivity().focus());
function reset() {
  activities.replaceChildren();
  addActivity('準備', 60);
  addActivity('ふり返り', 30);
  idle();
}
form.addEventListener('reset', () => setTimeout(reset, 0));
reset();
