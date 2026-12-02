function measurements() {
  const text = field('values').value.replace(/\r/g, '');
  const lines = text.split('\n');
  if (lines.length > 500) throw Error('測定値は500行以内で入力してください。');
  return lines.map((line,index) => {
    const value = line.trim();
    if (!value || value === '欠測') return null;
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) {
      throw Error((index+1) + '行目に数値または「欠測」を入力してください。');
    }
    return Number(value);
  });
}
let csvRows = [];
function makePages() {
  const name = field('quantity').value.trim();
  const unit = field('unit').value.trim();
  if (!name || !unit) throw Error('測定項目と単位を入力してください。');
  const values = measurements();
  const present = values.filter(value => value !== null);
  const scale = Math.max(...present.map(Math.abs),0);
  let sum = 0, correction = 0;
  // Scale before summing to avoid overflow, and retain the small term when
  // positive and negative measurements nearly cancel each other.
  if (scale) for (const value of present) {
    const term = value / scale;
    const next = sum + term;
    correction += Math.abs(sum) >= Math.abs(term) ? (sum-next)+term : (term-next)+sum;
    sum = next;
  }
  const mean = present.length ? ((sum+correction)/present.length)*scale : 0;
  const formatted = mean.toPrecision(10).replace(/(\.\d*?[1-9])0+(?=e|$)|\.0+(?=e|$)/, '$1');
  const summary = '測定 ' + present.length + '件 ／ 欠測 ' + (values.length-present.length) + '件 ／ 平均 ' + (present.length ? formatted + ' ' + unit : '—');
  csvRows = [['回','測定項目','単位','測定値'], ...values.map((v,i)=>[i+1,name,unit,v ?? ''])];
  return planningSheet(name, summary, ['回','測定値（' + unit + '）'], values.map((v,i)=>[i+1,v ?? '欠測']));
}
document.getElementById('csv').addEventListener('click', () => {
  if (document.getElementById('print').disabled) return;
  const escape = v => {
    if (typeof v === 'number') return String(v);
    const safe = /^[\s]*[=+\-@]/.test(v) ? "'" + v : v;
    return '"' + safe.replaceAll('"','""') + '"';
  };
  const data = csvRows.map(row => row.map(escape).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff',data], {type:'text/csv;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'measurements.csv';
  a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
});
new MutationObserver(() => {
  document.getElementById('csv').disabled = document.getElementById('print').disabled;
}).observe(document.getElementById('print'), {attributes:true,attributeFilter:['disabled']});
