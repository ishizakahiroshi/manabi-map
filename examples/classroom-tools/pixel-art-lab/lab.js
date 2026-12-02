const palette = ['#FFFFFF','#1C2835','#D63948','#3973BA','#F3BD36','#3A8D62','#A9539E','#D57D35','#BFD9E9','#B4D293','#F2C9D6','#735439','#736EA3','#008688','#81909A','#EBDDC7'];
let pixels = [], cols = 0, rows = 0, inks = 0;
function pixelAt(x,y) { return y * cols + x; }
function draw() {
  const w = numeric(val('w'),1,32), h = numeric(val('h'),1,32), count = numeric(val('count'),1,16);
  const old = pixels, oldWidth = cols, oldHeight = rows;
  pixels = Array.from({ length:w*h }, (_,i) => {
    const x = i%w, y = Math.floor(i/w);
    const v = x<oldWidth && y<oldHeight ? old[y*oldWidth+x] : 0;
    return v<count ? v : 0;
  });
  cols=w; rows=h;
  if (inks !== count) {
    const prior = Number(val('ink'));
    byId('ink').replaceChildren(...palette.slice(0,count).map((color,i) => new Option('色' + i + ' ' + color,String(i))));
    byId('ink').value=String(prior < count ? prior : 0);
    inks=count;
  }
  const viewport=node('div',undefined,'pixel-viewport'), grid=node('div',undefined,'pixel-grid');
  grid.style.gridTemplateColumns='repeat(' + cols + ',auto)';
  grid.setAttribute('role','group');grid.setAttribute('aria-label','画素の編集');
  const summary=node('p');
  const buttons=[];
  const paint=(i,c) => {
    pixels[i]=c;
    const button=buttons[i];button.style.backgroundColor=palette[c];
    button.textContent=String(c);
    button.style.color=[1,2,3,5,6,11,12,13].includes(c)?'#fff':'#172622';
    button.setAttribute('aria-label',(Math.floor(i/cols)+1)+'行'+(i%cols+1)+'列、色'+c+' '+palette[c]);
    summary.textContent='使用中の色番号：' + [...new Set(pixels)].sort((a,b)=>a-b).join('、');
  };
  for (let i=0;i<pixels.length;i++) {
    const button=action('',()=>paint(i,Number(val('ink'))));
    buttons.push(button);grid.append(button);
    button.tabIndex=i===0?0:-1;
    button.addEventListener('focus',()=>{ for (const b of buttons) b.tabIndex=b===button?0:-1; });
    paint(i,pixels[i]);
  }
  grid.addEventListener('keydown', event=>{
    const i=buttons.indexOf(event.target); if(i<0) return;
    const x=i%cols,y=Math.floor(i/cols);
    const offsets={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
    if (!offsets[event.key]) return;
    event.preventDefault();
    const [dx,dy]=offsets[event.key];
    buttons[pixelAt(Math.max(0,Math.min(cols-1,x+dx)),Math.max(0,Math.min(rows-1,y+dy)))].focus();
  });
  viewport.append(grid);
  const bits=Math.ceil(Math.log2(count));
  return [node('p',cols+' × '+rows+' × '+bits+' = '+(cols*rows*bits)+' bit（画素の色番号のみ）','metric'),
    node('p','パレットの'+count+'色を区別するのに1画素あたり'+bits+' bitを使います。色一覧やヘッダーを含む画像ファイルの実容量とは異なります。'),viewport,summary];
}
lab(draw,()=>{pixels=[];cols=0;rows=0;inks=0;byId('ink').replaceChildren();});
byId('ink').addEventListener('input',event=>event.stopPropagation());
