function isCalendarDate(year, month, day) {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}

function makePages() {
  const title = field('title').value.trim();
  if (!title) throw Error('年表の題名を入力してください。');
  const events = [];
  for (const [index, line] of field('events').value.split('\n').entries()) {
    if (!line.trim()) continue;
    const match = /^(\d{4})-(\d{2})-(\d{2})\s+(.+)$/.exec(line.trim());
    if (!match || !isCalendarDate(Number(match[1]), Number(match[2]), Number(match[3]))) {
      throw Error((index + 1) + '行目の日付と出来事を確認してください。例：2024-02-29 小さな芽を見つけた');
    }
    if (events.length === 100) throw Error('出来事は100件まで入力できます。');
    events.push({ date: match[1] + '-' + match[2] + '-' + match[3], text: match[4] });
  }
  if (!events.length) throw Error('日付と出来事を1件以上入力してください。');
  // Fixed-width ISO dates sort chronologically; stable sort preserves input order on ties.
  events.sort((a, b) => a.date.localeCompare(b.date));
  const sheet = element('article');
  sheet.className = 'sheet timeline';
  sheet.append(element('h2', title));
  const list = element('ol');
  for (const event of events) {
    const item = element('li');
    const date = element('time', event.date);
    date.dateTime = event.date;
    item.append(date, element('p', event.text));
    list.append(item);
  }
  sheet.append(list);
  return { pages: [sheet], description: events.length + '件の出来事を日付順に並べました。' };
}
