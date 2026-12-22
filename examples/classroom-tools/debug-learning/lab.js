const lessons={
  sum:{title:'1から指定した数までを足す',original:'合計を1から始め、1から指定の数までを順に足す。',choices:['合計を1から始める','合計を0から始める','合計を2から始める'],explain:'何も足していないときの合計は0です。',reference:n=>n*(n+1)/2,run:(n,k)=>{let sum=[1,0,2][k];for(let i=1;i<=n;i++)sum+=i;return sum;}},
  edge:{title:'10個以上なら1、少なければ0',original:'個数が10より大きければ1を記す。',choices:['個数 > 10','個数 ≥ 10','個数 < 10'],explain:'境目の10も「以上」に含まれます。',reference:n=>Number(n>=10),run:(n,k)=>Number([n>10,n>=10,n<10][k])},
  count:{title:'指定した枚数のカードを数える',original:'数を0から始め、最後のカードの手前で止まる。',choices:['最後の1枚の手前で止まる','全てのカードを1回ずつ数える','最初の1枚を余分に数える'],explain:'空の束、1枚の束の両方で確認します。',reference:n=>n,run:(n,k)=>[Math.max(0,n-1),n,n+1][k]}
};
function options(){byId('fix').replaceChildren(...lessons[val('case')].choices.map((t,i)=>new Option(t,String(i))));}
const run=lab(()=>{
  const lesson=lessons[val('case')],fix=Number(val('fix')),trial=numeric(val('trial'),0,20);
  const samples=[...new Set([0,1,9,10,11,trial])];
  const results=samples.map(n=>{
    const expected=lesson.reference(n),actual=lesson.run(n,fix);
    return [n,expected,lesson.run(n,0),actual,actual===expected?'一致':'要修正'];
  });
  const passed=results.filter(r=>r[4]==='一致').length;
  return [node('h3',lesson.title),node('p','最初の手順：'+lesson.original),
    node('p','再検査 '+passed+' / '+results.length+'件一致','metric'),dataTable(['入力','期待','修正前','修正後','判定'],results),
    node('p',passed===results.length?lesson.explain:'「要修正」の入力に注目して、手順を変えてもう一度実行しましょう。')];
},options);
byId('case').addEventListener('change',()=>{options();run();});
