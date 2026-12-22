function expand(runs) {
  const out=[];
  for (const [value,count] of runs) {
    if (out.length+count>4096) throw Error('展開は4096個までです。');
    for (let i=0;i<count;i++) out.push(value);
  }
  return out;
}
lab(()=>{
  let values,runs=[];
  if (val('mode')==='encode') {
    values=integers(val('values'),4096,0,255);
    for(const value of values) {
      const last=runs.at(-1);
      if(last && last[0]===value) last[1]++;
      else runs.push([value,1]);
    }
  } else {
    const raw=words(val('runs'));
    if(raw.length>4096) throw Error('符号は4096組までです。');
    runs=raw.map(token=>{
      const m=/^(\d+)[×x*](\d+)$/i.exec(token);
      if (!m) throw Error('符号は「値×個数」として空白で区切ります。');
      return [numeric(m[1],0,255),numeric(m[2],1,4096)];
    });
    values=expand(runs);
  }
  const restored=expand(runs);
  return [node('p','元 '+values.length+' B → 符号 '+(runs.length*3)+' B','metric'),
    node('p','符号：'+(runs.map(([v,n])=>v+'×'+n).join(' ')||'空')),
    node('p','復元：'+(restored.join(' ')||'空')),node('p','この教材では1個の値を1 B、繰り返し回数を2 Bとして数えます。連続する値が少ないと符号の方が大きくなります。')];
});
