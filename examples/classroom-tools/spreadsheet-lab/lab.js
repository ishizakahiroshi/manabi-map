const columns='ABCDEF';
const table=node('table');
const header=table.createTHead().insertRow();
header.append(node('th','行'));
for (const c of columns) header.append(node('th',c));
const tbody=table.createTBody();
for (let r=1;r<=6;r++) {
  const tr=tbody.insertRow();tr.append(node('th',r));
  for(const c of columns) {
    const input=node('input');input.type='text';input.inputMode='decimal';input.id=c+r;
    input.maxLength=20;input.setAttribute('aria-label',c+r);
    if(c==='A' && r<=2) input.defaultValue=String(r*2);
    const cell=tr.insertCell();cell.append(input);
  }
}
byId('sheet').append(table);
function readCell(ref) {
  const raw=val(ref).trim();
  if(!raw) throw Error(ref+' は未入力です。');
  const number=Number(raw);
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)||!Number.isFinite(number)||Math.abs(number)>1e9) throw Error(ref+' に範囲内の数値（絶対値10億以下）を入力してください。');
  return number;
}
lab(()=>{
  const formula=val('formula').toUpperCase().replace(/\s+/g,'');
  const pair=/^=([A-F][1-6])([+*/-])([A-F][1-6])$/.exec(formula);
  const refs=[];
  let answer;
  if(pair) {
    const [a,b]=[readCell(pair[1]),readCell(pair[3])];
    refs.push([pair[1],a],[pair[3],b]);
    switch(pair[2]){
      case '+':answer=a+b;break;
      case '-':answer=a-b;break;
      case '*':answer=a*b;break;
      case '/':if(b===0) throw Error('0で割ることはできません。');answer=a/b;break;
    }
  } else {
    const range=/^=(SUM|AVERAGE)\(([A-F])([1-6]):([A-F])([1-6])\)$/.exec(formula);
    if(!range) throw Error('2つのセルの四則演算、SUM、AVERAGEのいずれかで指定してください。');
    const l=columns.indexOf(range[2]),r=columns.indexOf(range[4]),top=Number(range[3]),bottom=Number(range[5]);
    if(l>r||top>bottom) throw Error('範囲は左上のセルから右下のセルの順です。');
    let sum=0;
    for(let row=top;row<=bottom;row++) for(let c=l;c<=r;c++){
      const ref=columns[c]+row,value=readCell(ref);refs.push([ref,value]);sum+=value;
    }
    answer=range[1]==='SUM'?sum:sum/refs.length;
  }
  return [node('p',formula+' → '+answer,'metric'),dataTable(['参照したセル','値'],refs)];
});
