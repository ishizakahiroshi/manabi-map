const gateNames={AND:'両方の入力が1なら1',OR:'片方でも1なら1',NOT:'Aが0なら1、Aが1なら0',XOR:'入力が異なるとき1'};
function gate(kind,a,b){
  switch(kind){case 'AND':return a&&b;case 'OR':return a||b;case 'NOT':return !a;case 'XOR':return a!==b;}
}
const run=lab(()=>{
  const kind=val('kind'),a=val('a')==='1',b=val('b')==='1',unary=kind==='NOT';
  byId('b').disabled=unary;
  const combinations=unary?[[false,false],[true,false]]:[[false,false],[false,true],[true,false],[true,true]];
  const rows=combinations.map(([x,y])=>unary?[Number(x),Number(gate(kind,x,y))]:[Number(x),Number(y),Number(gate(kind,x,y))]);
  const table=dataTable(unary?['A','出力']:['A','B','出力'],rows);
  const active=combinations.findIndex(([x,y])=>x===a&&(unary||y===b));
  table.tBodies[0].rows[active].setAttribute('aria-current','true');
  return [node('p',kind+' の出力：'+Number(gate(kind,a,b)),'metric'),node('p',gateNames[kind]),table];
});
document.querySelector('form').addEventListener('change',run);
