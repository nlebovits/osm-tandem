// Public CLI output lives only in this tab, separate from the review session.
import {t} from './i18n.js';
const $=id=>document.getElementById(id);
const titles={message:'Agent',tool:'Tool',result:'Result',error:'Error',diagnostic:'Console'};
let following=true,copyTimer;

function bottom(){
  const log=$('transcript');
  log.scrollTop=log.scrollHeight;
  $('followOutput').hidden=true;
  following=true;
}

export function expandOutput(){
  const dialog=$('outputDialog'),log=$('transcript'),position=log.scrollTop;
  dialog.append($('outputPanel'));
  dialog.showModal();
  if(following)bottom();
  else log.scrollTop=position;
}

export function setupOutput(){
  $('expandOutput').onclick=$('lastOutput').onclick=$('reviewOutput').onclick=expandOutput;
  $('closeOutput').onclick=()=>$('outputDialog').close();
  $('outputDialog').onclose=()=>{
    const log=$('transcript'),position=log.scrollTop;
    $('outputSlot').append($('outputPanel'));
    if(following)bottom();
    else log.scrollTop=position;
  };
  $('transcript').onscroll=()=>{
    const log=$('transcript');
    if(!log.clientHeight)return;
    following=log.scrollHeight-log.scrollTop-log.clientHeight<25;
    $('followOutput').hidden=following;
  };
  $('followOutput').onclick=bottom;
  $('copyOutput').onclick=async()=>{
    const log=$('transcript');
    const text=Array.from(log.children,row=>Array.from(row.children,n=>n.textContent).join('\n')).join('\n\n');
    try{
      await navigator.clipboard.writeText(text);
      $('copyStatus').textContent=t('Copied');
    }catch{
      const range=document.createRange(),selection=window.getSelection();
      range.selectNodeContents(log);selection.removeAllRanges();selection.addRange(range);
      $('copyStatus').textContent=t('Copy the selection');
    }
    clearTimeout(copyTimer);
    copyTimer=setTimeout(()=>{$('copyStatus').textContent=''},2600);
  };
}

export function resetOutput(){
  $('lastOutput').hidden=$('reviewOutput').hidden=true;
  $('transcript').replaceChildren();
  $('copyStatus').textContent='';
  $('copyOutput').disabled=true;
  $('truncated').hidden=true;
  bottom();
}

export function appendOutput({kind,label,text,worker},time,agent){
  if(!Object.hasOwn(titles,kind))return;
  const log=$('transcript'),row=document.createElement('div');
  row.className='outputEntry '+kind;
  const heading=document.createElement('div');
  const source=worker?t('Subagent {number}',{number:worker}):agent;
  heading.textContent=[time,kind==='message'?source:t(titles[kind]),kind!=='message'&&worker?source:'',label].filter(Boolean).join(' · ');
  row.append(heading);
  if(text){
    const body=document.createElement(kind==='message'?'div':'pre');
    body.textContent=text;
    row.append(body);
  }
  log.append(row);
  if(log.childElementCount>600){
    log.firstChild.remove();
    $('truncated').hidden=false;
  }
  $('copyOutput').disabled=false;
  if(following)bottom();
}
