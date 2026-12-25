function makePages() {
  const left=choiceOf('left'), right=choiceOf('right'), attraction=left!==right;
  const opposite=p=>p==='N'?'S':'N';
  return physicsResult([['極の関係',attraction?'異極':'同極'],['はたらく力',attraction?'引き合う':'反発する']],
    '向かい合う片方の極だけを入れ替えると、引力と斥力の関係が逆になります。',
    comparison('真上から見た2つの棒磁石',['磁石','左端の極','右端の極','力の向き'],[
      ['左側',opposite(left),left,attraction?'右へ →':'← 左へ'],['右側',right,opposite(right),attraction?'← 左へ':'右へ →']]));
}
