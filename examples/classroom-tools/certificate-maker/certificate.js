// Use today's local calendar date as the form default, including after reset.
const today = new Date();
document.getElementById('issued').defaultValue = [
  today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')
].join('-');

function makePages() {
  const title = field('title').value.trim();
  const recipient = field('recipient').value.trim();
  const message = field('message').value.trim();
  if (!title || !recipient || !message) throw Error('題名・宛名・本文を入力してください。');
  const landscape = field('orientation').value === 'landscape';
  const sheet = element('article');
  sheet.className = 'sheet certificate measure' + (landscape ? ' wide-certificate' : '');
  const frame = element('div');
  frame.className = 'certificate-frame';
  const name = element('p', recipient);
  name.className = 'recipient';
  const body = element('p', message);
  body.className = 'message';
  const credit = element('div');
  credit.className = 'credit';
  const [year, month, day] = field('issued').value.split('-').map(Number);
  credit.append(element('p', year + '年' + month + '月' + day + '日'));
  const issuer = field('issuer').value.trim();
  if (issuer) credit.append(element('p', issuer));
  frame.append(element('h2', title), name, body, credit);
  sheet.append(frame);
  // Measure in the paper's proportions, independent of the screen width.
  document.body.append(sheet);
  try {
    let size = landscape ? 3.5 : 5;
    sheet.style.setProperty('--type-size', size + 'cqw');
    while (frame.scrollHeight > frame.clientHeight && size > 1.8) {
      size -= 0.2;
      sheet.style.setProperty('--type-size', size + 'cqw');
    }
    if (frame.scrollHeight > frame.clientHeight) throw Error('1枚に収まるよう、本文の文字や改行を減らしてください。');
  } finally {
    sheet.remove();
    sheet.classList.remove('measure');
  }
  return { pages: [sheet], landscape, description: 'A4' + (landscape ? '横' : '縦') + 'の賞状を作成しました。' };
}
