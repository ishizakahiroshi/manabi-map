setupPlane({
  initial: { A:[0,0], B:[3,0], C:[0,4] },
  drawGeometry({ points: { A,B,C }, figure, shape, pos, fmt }) {
    const vertices = [A,B,C];
    const distance = (p,q) => Math.hypot(p[0]-q[0], p[1]-q[1]);
    const lengths = [distance(B,C), distance(C,A), distance(A,B)];
    const [bc,ca,ab] = lengths;
    const perimeter = ab + bc + ca;
    const twiceArea = Math.abs((B[0]-A[0])*(C[1]-A[1]) - (B[1]-A[1])*(C[0]-A[0]));
    shape(figure, 'polygon', { points:vertices.map(p => pos(p).join(',')).join(' '), class:'shape' });
    const metrics = [
      ['辺 AB・BC・CA', [ab,bc,ca].map(fmt).join('・')],
      ['面積', fmt(twiceArea/2)],
      ['周の長さ', fmt(perimeter)]
    ];
    if (twiceArea <= 1e-12*perimeter*perimeter || lengths.includes(0)) {
      metrics.push(['角度', '三角形を作れません']);
    } else {
      const angles = lengths.map((side, i) => {
        const adjacent = lengths[(i+1)%3];
        const other = lengths[(i+2)%3];
        const cosine = (adjacent*adjacent + other*other - side*side)/(2*adjacent*other);
        return fmt(Math.acos(Math.max(-1, Math.min(1,cosine))) * 180/Math.PI) + '°';
      });
      metrics.push(['角 A・B・C', angles.join('・')]);
    }
    return metrics;
  }
});
