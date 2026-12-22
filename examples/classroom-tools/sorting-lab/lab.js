function sortTrace(values,kind) {
  const state=values.slice(),steps=[{values:[...state],action:'開始',positions:[]}];
  let comparisons=0,swaps=0;
  function record(action,i,j) {steps.push({action,values:[...state],positions:[i,j]});}
  function greater(i,j) {comparisons++;record('比較',i,j);return state[i]>state[j];}
  function swap(i,j) {
    if(i===j)return;
    [state[i],state[j]]=[state[j],state[i]];swaps++;record('交換',i,j);
  }
  if(kind==='bubble') {
    for(let end=state.length-1;end>0;end--){
      let changed=false;
      for(let i=0;i<end;i++) if(greater(i,i+1)){swap(i,i+1);changed=true;}
      if(!changed)break;
    }
  } else if(kind==='selection'){
    for(let i=0;i<state.length-1;i++){
      let min=i;
      for(let j=i+1;j<state.length;j++) if(greater(min,j))min=j;
      swap(i,min);
    }
  } else {
    for(let i=1;i<state.length;i++) for(let j=i;j>0;j--){if(!greater(j-1,j))break;swap(j-1,j);}
  }
  return {steps,state,comparisons,swaps};
}
lab(()=>{
  const values=integers(val('values'),40,-10000,10000);
  const {steps,state,comparisons,swaps}=sortTrace(values,val('kind'));
  return [node('p','整列結果：'+(state.join('、')||'空列'),'metric'),
    node('p','比較 '+comparisons+'回・交換 '+swaps+'回。値の大小を調べる操作を1比較、2位置の値を入れ替える操作を1交換と数えます。'),
    sequencePlayer(steps.length,i=>{
      const st=steps[i], list=node('ol',undefined,'tokens');
      for(const [j,v] of st.values.entries())list.append(node('li',v,st.positions.includes(j)?'active':''));
      return [node('p',st.action+(st.positions.length?'：'+st.positions.map(j=>(j+1)+'番').join('・'):'')),list];
    })];
});
