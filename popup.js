'use strict';
const message=document.getElementById('message');
document.getElementById('read').addEventListener('click',async()=>{
  const button=document.getElementById('read');button.disabled=true;message.textContent='正在识别当前出席表…';
  try{const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const r=await chrome.runtime.sendMessage({type:'SCAN_TAB',tabId:tab.id});if(!r.ok)throw new Error(r.error);message.textContent=`识别到 ${r.records} 堂记录，已打开预览。`;}
  catch(e){message.textContent=e.message;}finally{button.disabled=false;}
});
document.getElementById('open').addEventListener('click',()=>chrome.runtime.sendMessage({type:'OPEN_DASHBOARD'}));
