function simplify(n,d) {
  let a=n,b=d;
  while(b) [a,b]=[b,a%b];
  return (n/a)+'/'+(d/a);
}
function strip(n,d) {
  const row=node('div',undefined,{class:'parts',role:'img','aria-label':d+'等分のうち'+n+'つが塗られています'});
  for(let i=0;i<d;i++) row.append(node('span',undefined,{class:i<n?'filled':''}));
  return row;
}
setup(()=>{
  const a=value('n1'),b=value('d1'),c=value('n2'),d=value('d2');
  if(a>b || c>d) throw Error('塗る数は帯の等分数以内にしてください。');
  const diff=a*d-c*b,comparison=diff===0?'同じ大きさ':diff>0?'上の帯の方が大きい':'下の帯の方が大きい';
  return [node('h3',comparison),node('p','上：'+a+'/'+b+'（約分すると '+simplify(a,b)+'）'),strip(a,b),
    node('p','下：'+c+'/'+d+'（約分すると '+simplify(c,d)+'）'),strip(c,d),
    node('p','同じ分母 '+(b*d)+' にすると、上は '+a*d+'/'+(b*d)+'、下は '+c*b+'/'+(b*d)+' です。')];
});
