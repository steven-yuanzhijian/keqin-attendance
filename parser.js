(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PortalAttendanceParser=api;})(globalThis,function(){
  'use strict';
  const tidy=s=>String(s||'').replace(/\u00a0/g,' ').replace(/\s+/g,' ').trim();
  const compact=s=>tidy(s).replace(/[\s:：/（）()]/g,'').toLowerCase();
  function courseCode(text){return (tidy(text).toUpperCase().match(/\b[A-Z]{2,5}\d{4}[A-Z]?\b/)||[])[0]||null;}
  function parseDate(text){const s=tidy(text);let m=s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);if(m)return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');m=s.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/);if(m)return m[3]+'-'+m[2].padStart(2,'0')+'-'+m[1].padStart(2,'0');return null;}
  function time(text){const m=tidy(text).match(/\b(\d{1,2}):(\d{2})\b/);return m?m[1].padStart(2,'0')+':'+m[2]:null;}
  function range(text){const m=tidy(text).replace(/[–—－~至]/g,'-').match(/\b(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\b/);return m?{start:m[1].padStart(2,'0')+':'+m[2],end:m[3].padStart(2,'0')+':'+m[4]}:null;}
  function status(text){const s=tidy(text).toLowerCase();if(/\bexcused\b|豁免|获准|獲准|批准|公假|病假/.test(s))return null;if(/\babsent\b|缺勤|缺席|未出席|not\s+present/.test(s))return'Absent';if(/\blate\b|迟到|遲到/.test(s))return'Late';if(/\bpresent\b|正常|出席|到课|到課/.test(s))return'Present';return null;}
  function headerMap(cells){const hs=cells.map(compact);const find=rx=>hs.findIndex(x=>rx.test(x));return {date:find(/^(日期|date|lessondate|classdate)$/),status:find(/^(状态|狀態|status|attendancestatus)$/),arrival:find(/^(出席时间|出席時間|签到时间|簽到時間|到达时间|到達時間|arrivaltime|checkintime|attendancetime)$/),classTime:find(/^(课堂时间|課堂時間|上课时间|上課時間|classtime|lessontime|time)$/),code:find(/^(课程|課程|单元|單元|module|modulecode|course|coursecode)$/)};}
  function sourceAsOf(text){const months={Jan:'01',Feb:'02',Mar:'03',Apr:'04',May:'05',Jun:'06',Jul:'07',Aug:'08',Sep:'09',Oct:'10',Nov:'11',Dec:'12'};const m=String(text||'').match(/(?:截至|截止|as\s+of)[\s:：]*(\d{1,2})-([A-Za-z]{3})-(\d{4})\s+(\d{2}:\d{2})/i);if(m){const month=months[m[2][0].toUpperCase()+m[2].slice(1).toLowerCase()];if(month)return `${m[3]}-${month}-${m[1].padStart(2,'0')}T${m[4]}:00+08:00`;}return null;}
  function parseTable(headers,rows,context){
    const map=headerMap(headers);if(map.date<0||map.status<0||map.classTime<0)return null;
    const records=[],issues=[];const code=context.code||null;const asOf=context.sourceAsOf||null;
    for(let i=0;i<rows.length;i++){
      const cells=rows[i].map(tidy);if(cells.every(x=>!x))continue;
      const date=parseDate(cells[map.date]),st=status(cells[map.status]),slot=range(cells[map.classTime]);
      if(!date&&!st&&!slot)continue;
      const rc=map.code>=0?courseCode(cells[map.code]):code;
      const arrival=map.arrival>=0?time(cells[map.arrival]):null;
      if(!date||!st||!slot){issues.push({row:i+1,message:'日期、出勤状态或课堂时间未识别，请核对本行',cells});continue;}
      if(st==='Late'&&!arrival){issues.push({row:i+1,message:'迟到记录缺少签到时间，未猜测出席时长',cells});continue;}
      const pending=asOf&&date>asOf.slice(0,10);
      records.push({code:rc,date,...slot,status:pending?'Pending':st,arrival,source:'myportal',sourceAsOf:asOf,updatedAt:context.importedAt||new Date().toISOString()});
    }
    return {code,records,issues,headerMap:map};
  }
  function readDocument(doc){
    const visible=el=>Boolean(el.getClientRects().length)&&!el.closest('[hidden]');
    const selectors=[...doc.querySelectorAll('select')].filter(visible);
    const selected=[...new Set(selectors.flatMap(s=>[...s.selectedOptions].map(o=>courseCode(o.textContent))).filter(Boolean))];
    const text=doc.body?doc.body.innerText||doc.body.textContent||'':'';
    const asOf=sourceAsOf(text);const importedAt=new Date().toISOString();
    const candidates=[];
    for(const table of doc.querySelectorAll('table')){
      if(!visible(table))continue;
      const tr=[...table.rows].filter(r=>r.closest('table')===table&&visible(r));
      let idx=-1,headers=[];
      for(let i=0;i<Math.min(tr.length,8);i++){
        const hs=[...tr[i].cells].map(c=>c.innerText||c.textContent);const m=headerMap(hs);
        if(m.date>=0&&m.status>=0&&m.classTime>=0){idx=i;headers=hs;break;}
      }
      if(idx<0)continue;
      const caption=table.caption?courseCode(table.caption.textContent):null;
      const code=caption||(selected.length===1?selected[0]:null);
      const rows=tr.slice(idx+1).slice(0,10000).map(r=>[...r.cells].map(c=>c.innerText||c.textContent));
      const parsed=parseTable(headers,rows,{code,sourceAsOf:asOf,importedAt});
      if(parsed&&parsed.records.length)candidates.push({...parsed,headers:headers.map(tidy),sourceAsOf:asOf,selectedCodes:selected,paginationWarning:/(下一页|下一頁|next\s*page)/i.test(text)});
    }
    return {candidates,matched:candidates.length,sourceOrigin:doc.location?doc.location.origin:null,importedAt};
  }
  return{tidy,courseCode,parseDate,time,range,status,headerMap,sourceAsOf,parseTable,readDocument};
});
