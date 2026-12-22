let deltaX=0,deltaN=0,history=[];
const ids=['a','b','c','d'];
for(const id of ids) get(id).addEventListener('input',()=>{deltaX=0;deltaN=0;history=[];});
function terms(a,b) {
  return a+'x '+(b<0?'−':'+')+' '+Math.abs(b);
}
function fraction(a,b) {
  let x=Math.abs(a),y=Math.abs(b);
  while(y) [x,y]=[y,x%y];
  const den=Math.abs(b)/x, num=a*Math.sign(b)/x;
  return den===1?String(num):num+'/'+den;
}
const refresh=setup(()=>{
  const [a,b,c,d]=ids.map(value);
  const left=terms(a+deltaX,b+deltaN),right=terms(c+deltaX,d+deltaN);
  const drawing=diagram('両辺の式をのせたてんびん','0 0 340 130');
  drawing.append(art('polygon',{points:'146,115 194,115 170,73',fill:'#84998b'}));
  drawing.append(art('line',{x1:58,y1:73,x2:282,y2:73,stroke:'#375740','stroke-width':5}));
  for(const [x,text] of [[14,left],[190,right]]) {
    drawing.append(art('rect',{x,y:28,width:135,height:40,rx:6,fill:'#def1e4',stroke:'#357459'}));
    drawing.append(art('text',{x:x+67.5,y:53,'font-size':13,'text-anchor':'middle'},text));
  }
  const result=a===c ? (b===d?'どの数も解です。':'解はありません。') : '解は x = '+fraction(d-b,a-c)+' です。';
  const list=node('ol');
  for(const text of history) list.append(node('li',text));
  return [node('h3',left+' = '+right),drawing,node('p',result),list];
},()=>{deltaX=0;deltaN=0;history=[];});
get('apply').addEventListener('click',()=>{
  if(!document.querySelector('form').reportValidity())return;
  const n=value('amount'),variable=get('op').value==='variable';
  if (history.length>=50) { get('status').textContent='操作は50回までです。初期値に戻すとやり直せます。'; return; }
  if(variable) deltaX+=n; else deltaN+=n;
  history.push('両辺に '+n+(variable?'x':'')+' を加えた。');
  refresh();
});
