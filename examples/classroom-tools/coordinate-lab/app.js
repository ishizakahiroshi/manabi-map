setupPlane({
  initial: { A:[0,0], B:[3,4] },
  drawGeometry({ points: { A, B }, figure, shape, line, pos, fmt }) {
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const midpoint = [(A[0]+B[0])/2, (A[1]+B[1])/2];
    line(figure, A, B, 'shape');
    const [x, y] = pos(midpoint);
    shape(figure, 'circle', { cx:x, cy:y, r:2.8, class:'mid' });
    shape(figure, 'text', { x:x+4, y:y+12, class:'mid mid-label' }, 'M');
    return [
      ['AからBへの移動量 (Δx, Δy)', '(' + fmt(dx) + ', ' + fmt(dy) + ')'],
      ['距離 AB', fmt(Math.hypot(dx,dy))],
      ['中点 M', '(' + midpoint.map(fmt).join(', ') + ')']
    ];
  }
});
