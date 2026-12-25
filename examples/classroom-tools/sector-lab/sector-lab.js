setupLab(() => {
  const r = byId('radius').valueAsNumber;
  const degrees = byId('angle').valueAsNumber;
  const share = degrees / 360;
  const drawing = graphic('0 0 260 225', '円のうち中心角' + degrees + '度の部分');
  const radius = 94;
  const cx = 130, cy = 110;
  drawing.append(svg('circle',{cx,cy,r:radius,fill:'#f3f5f3',stroke:'#718c82'}));
  if (degrees === 360) drawing.append(svg('circle',{cx,cy,r:radius,fill:'#7bc8a7'}));
  else if (degrees) {
    const angle = degrees * Math.PI / 180;
    const end = [cx + radius*Math.cos(angle),cy-radius*Math.sin(angle)];
    const d = 'M130 110 L224 110 A94 94 0 ' + Number(degrees>180) + ' 0 ' + end.join(' ') + ' Z';
    drawing.append(svg('path',{d,fill:'#7bc8a7',stroke:'#216952'}));
  }
  drawing.append(svg('line',{x1:cx,y1:cy,x2:224,y2:cy,stroke:'#163e33','stroke-width':2}));
  const arc = 2*r*share, area = r*r*share;
  return [drawing,make('h3','中心角 ' + degrees + '° ／ 半径 ' + r + ' cm'),
    make('p','弧の長さ：2 × '+r+' × π × '+degrees+'/360（約 '+rounded(arc*Math.PI)+' cm）'),
    make('p','扇形の面積：'+r+'² × π × '+degrees+'/360（約 '+rounded(area*Math.PI)+' cm²）')];
});
