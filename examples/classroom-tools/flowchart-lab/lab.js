const cards=byId('cards');
const ops={set:'代入する',add:'足す',less:'小さければ分岐',end:'終了する'};
function addCard(op='end',n=0,target=1,other=1){
  const id=cards.children.length+1;
  if(id>30) return;
  const box=node('fieldset');box.append(node('legend','カード'+id));
  const fields=node('div',undefined,'fields'),select=node('select');
  for(const [value,text] of Object.entries(ops))select.add(new Option(text,value));
  select.value=op;select.className='op';
  const label=node('label','命令');label.append(select);fields.append(label);
  for(const [cls,text,value,min,max] of [['value','値',n,-10000,10000],['next','次（分岐では「はい」）',target,1,30],['other','「いいえ」の行き先',other,1,30]]){
    const lab=node('label',text),inp=node('input');inp.type='number';inp.className=cls;inp.value=value;inp.min=min;inp.max=max;inp.required=true;lab.append(inp);fields.append(lab);
  }
  function update() {
    box.querySelector('.value').disabled=select.value==='end';
    box.querySelector('.next').disabled=select.value==='end';
    box.querySelector('.other').disabled=select.value!=='less';
  }
  select.addEventListener('change',update);box.append(fields);cards.append(box);update();
  byId('addCard').disabled=id>=30;
}
function defaults(){cards.replaceChildren();addCard('set',0,2);addCard('less',3,3,4);addCard('add',1,2);addCard('end');}
byId('addCard').addEventListener('click',()=>{addCard();cards.lastElementChild.querySelector('select').focus();cards.dispatchEvent(new Event('input',{bubbles:true}));});
lab(()=>{
  const commands=[...cards.children].map((box,i)=>{
    const op=box.querySelector('.op').value;
    const get=(cls,min,max)=>numeric(box.querySelector('.'+cls).value,min,max);
    const cmd={op};
    if(op!=='end'){
      cmd.value=get('value',-10000,10000);
      cmd.next=get('next',1,cards.children.length);
      if(op==='less')cmd.other=get('other',1,cards.children.length);
    }
    return cmd;
  });
  let index=1,x=0,done=false;const trace=[];
  for(let i=0;i<200;i++){
    const c=commands[index-1],before=x,from=index;
    if(c.op==='set')x=c.value;
    if(c.op==='add')x=numeric(x+c.value,-1000000,1000000);
    done=c.op==='end';
    index=c.op==='less'&&x>=c.value?c.other:c.next;
    trace.push([from,ops[c.op],before,x,done?'終了':index]);
    if(done)break;
  }
  return [node('p',(done?'終了':'200手に達したので停止')+'・最後の値 '+x,'metric'),
    sequencePlayer(trace.length,i=>[dataTable(['カード','命令','前','後','次'],[trace[i]])])];
},defaults);
