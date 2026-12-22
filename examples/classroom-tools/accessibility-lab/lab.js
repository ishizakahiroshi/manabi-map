let toggles=0;
const run=lab(()=>{
  const done=val('state')==='done',cue=val('cue')==='both',clear=val('labelKind')==='clear';
  const swatch=node('span',undefined,'swatch');
  swatch.style.backgroundColor=done?'#277753':'#bc8730';
  swatch.style.borderRadius=cue&&done?'50%':'0';
  swatch.setAttribute('aria-hidden','true');
  const preview=node('p');preview.append(swatch);
  if(cue)preview.append(document.createTextNode(done?' ● 完了':' ■ 準備中'));
  const toggle=action(clear?'準備中と完了を切り替える':'こちら',()=>{
    byId('state').value=done?'ready':'done';toggles++;run();byId('toggle-state').focus();
  });
  toggle.id='toggle-state';toggle.setAttribute('aria-label','連絡表示：準備中と完了を切り替える');
  toggle.className='no-print';
  return [node('p','現在の状態：'+(done?'完了':'準備中')+'・切替 '+toggles+'回','metric'),preview,toggle,
    node('p','マウスで押す方法と、Tabで選んでEnterまたはSpaceで押す方法を試してください。'),
    dataTable(['比べる点','今回の見本'],[['見える手がかり',cue?'色・形・文字':'色のみ'],['見えるボタン名',toggle.textContent],['読み上げ用の名前',toggle.getAttribute('aria-label')]]),
    node('p','同じ状態でも、文字や形、動作を表す名前が手がかりになります。')];
},()=>{toggles=0;});
document.querySelector('form').addEventListener('change',run);
