function makePages() {
  const a=valueOf('leftArm'), b=valueOf('rightArm'), left=valueOf('leftForce'), right=valueOf('rightForce');
  const leftTorque=left*a, rightTorque=right*b, required=leftTorque/b;
  const delta=leftTorque-rightTorque;
  const direction=equalWithinRoundoff(leftTorque,rightTorque)?'つり合う':delta>0?'左が下がる':'右が下がる';
  return physicsResult([['回転のようす',direction],['つり合いに必要な右の力',quantity(required,'N')]],
    '片側のモーメントは「力 × 支点からの垂直距離」です。',
    comparison('支点まわりの比較',['側','力 (N)','腕 (m)','モーメント (N·m)'],[['左',left,a,leftTorque],['右',right,b,rightTorque]]));
}
