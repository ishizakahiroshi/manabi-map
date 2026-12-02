lab(()=>{
  const values=integers(val('values'),100,-100000,100000),target=numeric(val('target'),-100000,100000);
  const steps=[];
  let found=-1;
  if(val('kind')==='linear'){
    for(let i=0;i<values.length;i++) {steps.push(i);if(values[i]===target){found=i;break;}}
  }else{
    if(values.some((v,i)=>i>0&&v<values[i-1]))throw Error('二分探索には小さい順の数列を入力してください。');
    let low=0,high=values.length;
    while(low<high){
      const mid=Math.floor((low+high)/2);steps.push(mid);
      if(values[mid]<target)low=mid+1;
      else high=mid;
    }
    if(low<values.length){steps.push(low);if(values[low]===target)found=low;}
  }
  return [node('p',found<0?'見つかりません':'最初の一致：'+(found+1)+'番目','metric'),
    node('p','調べた位置：'+(steps.map(i=>(i+1)+'番').join(' → ')||'なし')+'（'+steps.length+'回）'),
    node('p','二分探索では最初の一致を探し、最後に候補の値を再確認します。'),
    dataTable(['順番','位置','値'],steps.map((id,i)=>[i+1,id+1,values[id]]))];
});
