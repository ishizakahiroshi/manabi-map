function isoDay(date) { return date.toISOString().slice(0, 10); }
function readDay(text) {
  if (!/^\d{4}-\d\d-\d\d$/.test(text) || text.startsWith('0000')) throw Error('日付は YYYY-MM-DD で入力してください。');
  const ms = Date.parse(text + 'T00:00:00Z');
  if (!Number.isFinite(ms) || isoDay(new Date(ms)) !== text) throw Error('実在する日付を入力してください。');
  return ms;
}
const dayMs = 86400000;
const now = new Date();
const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
document.getElementById('start').defaultValue = isoDay(new Date(todayMs));
document.getElementById('end').defaultValue = isoDay(new Date(todayMs + dayMs));

function makePages() {
  const start = readDay(field('start').value);
  const end = readDay(field('end').value);
  if (end < start || end - start >= 366 * dayMs) throw Error('開始日から366日以内の最終日を選んでください。');
  const off = new Set(field('holidays').value.split(/\s+/).filter(Boolean).map(readDay));
  const subjects = namedAmounts('subjects', 30, 100000);
  if (new Set(subjects.map(item => item.name)).size !== subjects.length) throw Error('同じ科目の目標は1行にまとめてください。');
  const remaining = subjects.map(item => item.amount);
  let total = remaining.reduce((a,b) => a+b, 0);
  let next = 0;
  let assigned = 0;
  const rows = [];
  for (let day = start; day <= end; day += dayMs) {
    const bySubject = new Map();
    let available = off.has(day) ? 0 : numeric('limit');
    let daily = 0;
    while (available && total) {
      const index = next;
      next = (next + 1) % subjects.length;
      const minutes = Math.min(15, available, remaining[index]);
      if (!minutes) continue;
      bySubject.set(index, (bySubject.get(index) || 0) + minutes);
      remaining[index] -= minutes;
      total -= minutes;
      available -= minutes;
      daily += minutes;
    }
    assigned += daily;
    const tasks = Array.from(bySubject, ([index, minutes]) => subjects[index].name + ' ' + minutes + '分');
    rows.push([isoDay(new Date(day)), off.has(day) ? '休み' : tasks.join('、') || '空き', daily + '分']);
  }
  const result = planningSheet('学習計画表', '割当 ' + assigned + '分 ／ 未割当 ' + total + '分', ['日付','科目','合計'], rows);
  for (const [i, minutes] of remaining.entries()) if (minutes) result.pages[0].append(element('p', subjects[i].name + 'の残り：' + minutes + '分'));
  return result;
}
