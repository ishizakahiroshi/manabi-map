const update=setup(()=>{
  const [a,b,c,d,x,h]=['a','b','c','d','x','h'].map(value);
  if(h===0 || x+h===x) throw Error('異なる2点が必要です。0以外で、x + h が x と区別できる間隔を入力してください。');
  const f=t=>((a*t+b)*t+c)*t+d;
  const tangent=3*a*x*x+2*b*x+c;
  // Polynomial divided difference, avoiding subtracting nearly equal function values.
  const secant=a*(3*x*x+3*x*h+h*h)+b*(2*x+h)+c;
  const center=x+h/2,span=Math.max(1,Math.abs(h)*1.6);
  const lo=center-span,hi=center+span;
  const sample=fn=>Array.from({length:81},(_,i)=>{const t=lo+(hi-lo)*i/80;return [t,fn(t)];});
  const P=[x,f(x)],Q=[x+h,f(x+h)];
  const lines=[{points:sample(f)}, {points:sample(t=>P[1]+secant*(t-x)),color:'#4264a1',dash:'5 3'}, {points:sample(t=>P[1]+tangent*(t-x)),color:'#ab4a28',dash:'2 2'}];
  return [node('h3','割線の傾き '+format(secant)+' ／ 接線の傾き '+format(tangent)),
    node('p','f(x) = '+a+'x³ + ('+b+')x² + ('+c+')x + ('+d+')'),
    plot('多項式、2点を通る割線、Pでの接線',lines,{markers:[{p:P,text:'P'},{p:Q,text:'Q'}]}),
    node('p','実線は関数、青の長い破線は割線、橙の短い破線は接線です。傾きの差は '+format(secant-tangent)+'。'),
    table(['点','x','y'],[['P',...P.map(format)],['Q',...Q.map(format)]])];
});
get('halve').addEventListener('click',()=>{
  if(!document.querySelector('form').reportValidity())return;
  get('h').value=value('h')/2;
  update();
});
