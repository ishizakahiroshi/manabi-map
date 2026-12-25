function parseRows(raw) {
  const rows=new Map(),lines=raw.split('\n').map(x=>x.trim()).filter(Boolean);
  if(lines.length>100) throw Error('各表は100行までです。');
  for (const line of lines) {
    const m=/^(\d+)\s+(.+)$/.exec(line);
    if(!m||m[2].length>80) throw Error('1行に番号と80文字以内の項目を入力してください。');
    const id=numeric(m[1],1,1000000);
    if(rows.has(id)) throw Error('同じ表で番号'+id+'が重複しています。');
    rows.set(id,m[2]);
  }
  return rows;
}
lab(()=>{
  const left=parseRows(val('left')),right=parseRows(val('right'));
  const joined=[];
  for(const [id,label] of left) {
    if(right.has(id)||val('kind')==='left') joined.push([id,label,right.get(id)??'対応なし（null）']);
  }
  const needle=val('filter').trim().toLocaleLowerCase();
  const visible=joined.filter(row=>row.some(s=>String(s).toLocaleLowerCase().includes(needle)));
  return [node('p','結合 '+joined.length+'行・表示 '+visible.length+'行','metric'),dataTable(['番号','左の項目','右の分類'],visible)];
});
