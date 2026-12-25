function clockTime(seconds) {
  return Math.floor(seconds / 60) + '分' + String(seconds % 60).padStart(2,'0') + '秒';
}
function makePages() {
  const topic = field('topic').value.trim();
  const audience = field('audience').value.trim();
  if (!topic || !audience) throw Error('主題と聞き手を入力してください。');
  const chapters = namedAmounts('chapters', 40, 86400);
  let elapsed = 0;
  const rows = chapters.map(({ name, amount }) => {
    const start = elapsed;
    elapsed += amount;
    return [name, clockTime(start), clockTime(elapsed), amount + '秒'];
  });
  const diff = elapsed - numeric('target');
  const outcome = diff > 0 ? diff + '秒超過' : diff < 0 ? -diff + '秒の余裕' : '目標どおり';
  return planningSheet(topic, '聞き手：' + audience + ' ／ 合計 ' + clockTime(elapsed) + '（' + outcome + '）', ['章','開始','終了','配分'], rows);
}
