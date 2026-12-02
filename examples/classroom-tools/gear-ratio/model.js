function makePages() {
  const a=valueOf('driver'),b=valueOf('driven'),rpm=valueOf('rpm'),driven=-rpm*a/b;
  const direction=v=>v>0?'時計回り':v<0?'反時計回り':'停止';
  return physicsResult([['出力側の回転数',quantity(driven,'rpm')],['出力側の向き',direction(driven)],['回転数の大きさの比（出力/入力の歯数換算）',rounded(a/b)]],
    '同じ時間にかみ合う歯の枚数は等しいため、出力回転数は −入力回転数×入力歯数÷出力歯数 です。',
    comparison('2枚の歯車を比較',['歯車','歯数','回転数 (rpm)','向き'],[['入力',a,rpm,direction(rpm)],['出力',b,driven,direction(driven)]]));
}
