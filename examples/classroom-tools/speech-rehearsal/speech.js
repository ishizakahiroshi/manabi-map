const field = id => document.getElementById(id);
const historyRows = [];
let phase = 'ready';
let startedAt = 0;
let elapsedMs = 0;
let goalSeconds = 180;
let timer;
let recorded = false;

function clock(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function difference(seconds, goal) {
  const delta = seconds - goal;
  if (delta === 0) return '目標どおり';
  return Math.abs(delta) + (delta > 0 ? '秒超過' : '秒短い');
}
function secondsNow() {
  const currentSegment = phase === 'running' ? performance.now() - startedAt : 0;
  return Math.floor((elapsedMs + currentSegment) / 1000);
}
function refreshTime() {
  const seconds = secondsNow();
  field('elapsed').textContent = clock(seconds);
  field('difference').textContent = phase === 'ready' ? '—' : difference(seconds, goalSeconds);
}
function controls(message) {
  field('status').textContent = message;
  field('start').disabled = phase === 'running' || phase === 'paused';
  field('start').textContent = phase === 'finished' ? '次の練習を開始' : '練習を開始';
  field('pause').disabled = phase !== 'running' && phase !== 'paused';
  field('pause').textContent = phase === 'paused' ? '再開' : '一時停止';
  field('stop').disabled = phase !== 'paused' && phase !== 'running';
  field('clear').disabled = phase === 'ready';
  field('goal').readOnly = phase === 'running' || phase === 'paused';
  field('script').readOnly = field('goal').readOnly;
  field('save').disabled = phase !== 'finished' || recorded;
  field('export').disabled = historyRows.length === 0;
  refreshTime();
}
function run() {
  phase = 'running';
  startedAt = performance.now();
  timer = setInterval(refreshTime, 250);
}
function endSegment() {
  if (phase === 'running') elapsedMs += performance.now() - startedAt;
  clearInterval(timer);
}
function showScript() {
  field('reading').textContent = field('script').value;
  field('manuscript').hidden = !field('script').value.trim();
}
field('script').addEventListener('input', showScript);
field('settings').addEventListener('submit', event => {
  event.preventDefault();
  if (phase === 'running' || phase === 'paused') return;
  goalSeconds = field('goal').valueAsNumber;
  elapsedMs = 0;
  recorded = false;
  showScript();
  run();
  controls('練習中です。');
});
field('pause').addEventListener('click', () => {
  if (phase === 'running') {
    endSegment();
    phase = 'paused';
    controls('一時停止中です。再開すると続きから計ります。');
  } else if (phase === 'paused') {
    run();
    controls('練習を再開しました。');
  }
});
field('stop').addEventListener('click', () => {
  endSegment();
  phase = 'finished';
  controls('終了しました。残すときは「この回を記録」を押してください。');
});
field('clear').addEventListener('click', () => {
  endSegment();
  phase = 'ready';
  elapsedMs = 0;
  controls('この回の計時をリセットしました。');
});
field('save').addEventListener('click', () => {
  if (recorded || phase !== 'finished') return;
  recorded = true;
  const elapsed = secondsNow();
  const record = { round: historyRows.length + 1, goalSeconds, elapsedSeconds: elapsed, differenceSeconds: elapsed - goalSeconds };
  historyRows.push(record);
  const row = field('records').tBodies[0].insertRow();
  for (const value of [record.round, clock(goalSeconds), clock(elapsed), difference(elapsed, goalSeconds)]) row.insertCell().textContent = value;
  field('empty').hidden = true;
  field('records').hidden = false;
  controls('練習' + record.round + '回目を記録しました。');
});
field('export').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(historyRows, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'speech-practice.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
field('print').addEventListener('click', () => window.print());
