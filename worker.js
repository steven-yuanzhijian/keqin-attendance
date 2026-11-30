'use strict';
async function dashboard(hash='') {
  const url=chrome.runtime.getURL('dashboard.html');
  const tabs=await chrome.tabs.query({});
  const existing=tabs.find(t=>t.url&&t.url.split('#')[0]===url);
  if(existing){await chrome.tabs.update(existing.id,{active:true,url:url+hash});return;}
  await chrome.tabs.create({url:url+hash});
}
async function scan(tabId){
  const tab=await chrome.tabs.get(tabId);
  let parsed;try{parsed=new URL(tab.url);}catch{throw new Error('请先打开 MyPortal 的课堂出席页面');}
  if(parsed.protocol!=='https:'||!(parsed.hostname==='vtc.edu.hk'||parsed.hostname.endsWith('.vtc.edu.hk')))throw new Error('读取助手只在 VTC 官方 HTTPS 页面工作，请先登录 MyPortal 并打开课堂出席表');
  await chrome.storage.local.remove('pendingImport');
  const results=await chrome.scripting.executeScript({target:{tabId,allFrames:true},files:['parser.js','read-page.js']});
  const frames=results.map(r=>r.result).filter(Boolean);
  const candidates=frames.flatMap(f=>f.candidates.map(c=>({...c,sourceOrigin:f.sourceOrigin,importedAt:f.importedAt})));
  if(!candidates.length)throw new Error('未找到包含「日期、状态、课堂时间」的出席表。请先进入个人档案→课堂出席，等待表格显示；登录页和课表页不能作为考勤导入。');
  const pending={candidates,readAt:new Date().toISOString()};
  await chrome.storage.local.set({pendingImport:pending});
  await dashboard('#review');
  return {ok:true,tables:candidates.length,records:candidates.reduce((s,c)=>s+c.records.length,0)};
}
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
  if(sender.id!==chrome.runtime.id)return false;
  (async()=>{
    if(msg.type==='OPEN_DASHBOARD'){await dashboard(msg.hash||'');return{ok:true};}
    if(msg.type==='SCAN_TAB')return await scan(Number(msg.tabId));
    if(msg.type==='LIST_SCHOOL_TABS'){
      const tabs=await chrome.tabs.query({url:['https://*.vtc.edu.hk/*']});
      return{ok:true,tabs:tabs.map(t=>({id:t.id,title:t.title||'VTC 页面',active:t.active}))};
    }
    throw new Error('未知操作');
  })().then(send).catch(e=>send({ok:false,error:e.message||'读取失败，请重新打开课堂出席表'}));
  return true;
});
