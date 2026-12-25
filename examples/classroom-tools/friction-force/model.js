function makePages() {
  const normal=valueOf('mass')*gravity,external=valueOf('applied'),mus=valueOf('static'),muk=valueOf('kinetic'),v=valueOf('velocity');
  if(muk>mus)throw Error('この模型では動摩擦係数を静止摩擦係数以下にしてください。');
  const limit=mus*normal;
  const applied=Math.abs(external);
  const held=v===0 && (applied<=limit || equalWithinRoundoff(applied,limit));
  const friction=held?-external:-Math.sign(v||external)*muk*normal;
  return physicsResult([['状態',held?'静止したまま':v===0?'滑り始め':'滑っている'],['摩擦力',quantity(friction,'N')],['水平の合力',quantity(external+friction,'N')]],
    '静止中はつり合いに必要な量だけ摩擦が働き、滑っている間は運動と逆向きに動摩擦が働きます。',
    comparison('面と物体の間に働く力',['量','大きさ (N)'],[['垂直抗力',normal],['最大静止摩擦力',limit],['滑っているときの摩擦力',muk*normal]]));
}
