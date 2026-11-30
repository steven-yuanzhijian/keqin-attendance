(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AttendanceCore = api;
})(globalThis, function () {
  'use strict';
  const VALID = new Set(['Present', 'Absent', 'Late', 'Pending']);
  const SCHOOL_TOTALS_REVISION = 1;
  const LEGACY_TOTALS = {
    BMT4204K: {old: 33, updated: 39},
    BUS3015K: {old: 46, updated: 52},
    BUS4016K: {old: 33, updated: 39},
  };
  function minutes(value) {
    if (!/^\d{1,2}:\d{2}$/.test(String(value))) throw new Error('时间须为 HH:MM');
    const [h,m] = value.split(':').map(Number);
    if (h>23 || m>59) throw new Error('时间超出有效范围');
    return h*60+m;
  }
  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return false;
    const d = new Date(value+'T00:00:00Z');
    return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===value;
  }
  function key(r) { return [r.code,r.date,r.start,r.end].join('|'); }
  function normalize(input) {
    const r={code:String(input.code||'').toUpperCase().trim(),date:String(input.date||''),start:String(input.start||''),end:String(input.end||''),status:String(input.status||''),arrival:input.arrival && input.arrival!=='-'?String(input.arrival):null,source:String(input.source||'manual'),sourceAsOf:input.sourceAsOf?String(input.sourceAsOf):null,updatedAt:String(input.updatedAt||new Date().toISOString())};
    if (!/^[A-Z]{2,5}\d{4}[A-Z]?$/.test(r.code)) throw new Error('课程编号无效');
    if (!validDate(r.date)) throw new Error('日期无效');
    if (!VALID.has(r.status)) throw new Error('出勤状态无效');
    r.scheduled=minutes(r.end)-minutes(r.start);
    if (r.scheduled<=0 || r.scheduled>720) throw new Error('课堂时长须为1分钟至12小时，不支持跨日课堂');
    if (r.arrival) minutes(r.arrival);
    if (r.status==='Late' && !r.arrival) throw new Error('迟到记录需要签到时间，不能猜测实际出席分钟数');
    r.attended=r.status==='Present'?r.scheduled:r.status==='Late'?Math.max(0,minutes(r.end)-Math.max(minutes(r.start),minutes(r.arrival))):0;
    r.lost=r.status==='Pending'?0:r.scheduled-r.attended;
    r.id=key(r);
    return r;
  }
  function calculate(course,records) {
    const total=Math.round(Number(course.totalHours)*60);
    if (!Number.isSafeInteger(total)||total<1) throw new Error('请先设置有效的面授总时长');
    let elapsed=0,present=0,absent=0,lateLoss=0,count=0,pending=0;
    const lengthCounts = new Map();
    for (const raw of records.filter(r=>r.code===course.code)) {
      const r=normalize(raw);
      if(r.status==='Pending'){pending++;continue;}
      elapsed+=r.scheduled;present+=r.attended;count++;
      lengthCounts.set(r.scheduled, (lengthCounts.get(r.scheduled) || 0) + 1);
      if(r.status==='Absent') absent+=r.scheduled;
      if(r.status==='Late') lateLoss+=r.lost;
    }
    const lost=elapsed-present,remaining=total-elapsed;
    const required=Math.ceil(total*7/10);
    const maxPresent=present+remaining;
    const budget=Math.min(maxPresent-required,remaining);
    const classLengths = [...lengthCounts].sort(([a, countA], [b, countB]) => countB - countA || a - b)
      .slice(0, 3).map(([length]) => length);
    return {
      total,elapsed,present,lost,absent,lateLoss,count,pending,remaining,required,maxPresent,budget,classLengths,
      need:Math.max(0,required-present),
      current:present/total,
      currentOK:present>=required,
      final:maxPresent/total,
      finalOK:maxPresent>=required,
      overrun:remaining<0,
      whole1:Math.max(0,Math.floor(budget/60)),
      whole2:Math.max(0,Math.floor(budget/120)),
    };
  }
  function classPlan(stats, length) {
    if (!Number.isSafeInteger(length) || length <= 0) throw new Error('每节课须为正整数分钟');
    const classesNeeded = Math.ceil(stats.need / length);
    return {
      classesNeeded,
      lastClassMinutes: classesNeeded ? stats.need - (classesNeeded - 1) * length : 0,
      fits: classesNeeded * length <= stats.remaining,
      classesCanMiss: Math.max(0, Math.floor(stats.budget / length)),
    };
  }
  function simulate(course,records,loss,nextLength) {
    const s=calculate(course,records);
    if(!Number.isInteger(loss)||loss<0||loss>s.remaining)throw new Error('假设损失不能超过剩余面授时长');
    const next = nextLength === null ? null : Number(nextLength);
    if (next !== null && (!Number.isInteger(next) || next <= 0 || next > s.remaining)) {
      throw new Error('下一堂的长度不能超过剩余课时');
    }
    return {
      ...s,
      simulatedFinal:(s.maxPresent-loss)/s.total,
      simulatedOK:s.maxPresent-loss>=s.required,
      remainingBudget:s.budget-loss,
      nextAbsent:next === null ? null : s.current,
      nextFull:next === null ? null : (s.present+next)/s.total,
      needAfterNextFull:next === null ? null : Math.max(0,s.need-next),
    };
  }
  function previewMerge(existing,incoming,knownCodes) {
    const old=new Map(existing.map(r=>[key(r),r]));
    const seen=new Map();const issues=[];
    for(const raw of incoming){try{const r=normalize(raw);if(knownCodes&&!knownCodes.includes(r.code))throw new Error('尚未设置这门课程的面授时长');const prior=seen.get(r.id);if(prior&&(prior.status!==r.status||prior.attended!==r.attended))throw new Error('本次读取包含互相冲突的重复课堂');seen.set(r.id,r);}catch(e){issues.push({record:raw,message:e.message});}}
    const added=[],changed=[],same=[];
    for(const r of seen.values()){
      const previous=old.get(r.id);
      if(!previous)added.push(r);
      else if(previous.status!==r.status||normalize(previous).attended!==r.attended)changed.push({previous,incoming:r,manual:previous.source==='manual'||previous.source==='user_update',older:Boolean(previous.sourceAsOf&&r.sourceAsOf&&new Date(r.sourceAsOf)<new Date(previous.sourceAsOf))});
      else same.push(r);
    }
    return {added,changed,same,issues};
  }
  function merge(existing,preview,replaceChanges) {
    if(preview.issues.length)throw new Error('先处理读取问题后再合并');
    const map=new Map(existing.map(r=>[key(r),normalize(r)]));
    for(const r of preview.added)map.set(r.id,r);
    if(replaceChanges)for(const c of preview.changed)map.set(c.incoming.id,c.incoming);
    return [...map.values()].sort((a,b)=>key(a).localeCompare(key(b)));
  }
  function validateBackup(raw) {
    if(!raw||raw.schema!=='keqin.attendance.v1'||!Array.isArray(raw.courses)||!Array.isArray(raw.records))throw new Error('这不是课勤备份文件');
    if(raw.records.length>20000||raw.courses.length>100)throw new Error('文件记录过多');
    const courses=raw.courses.map(c=>({code:String(c.code||'').toUpperCase(),name:String(c.name||'').slice(0,100),totalHours:Number(c.totalHours),choices:Array.isArray(c.choices)?c.choices.filter(x=>Number.isFinite(x)&&x>0):[],uncertain:Boolean(c.uncertain),typical:String(c.typical||'').slice(0,300)}));
    if(new Set(courses.map(c=>c.code)).size!==courses.length)throw new Error('备份中有重复课程');
    for(const c of courses){if(!/^[A-Z]{2,5}\d{4}[A-Z]?$/.test(c.code)||!Number.isFinite(c.totalHours)||c.totalHours<=0||c.totalHours>1000)throw new Error('课程资料无效');}
    if (!raw.schoolTotalsRevision) {
      for (const course of courses) {
        const correction = LEGACY_TOTALS[course.code];
        if (!correction) continue;
        if (course.totalHours === correction.old) course.totalHours = correction.updated;
        course.choices = [...new Set(course.choices.map(hours => hours === correction.old ? correction.updated : hours))];
      }
    }
    const records=raw.records.map(normalize);
    if(new Set(records.map(key)).size!==records.length)throw new Error('备份中有重复课堂');
    if(records.some(r=>!courses.some(c=>c.code===r.code)))throw new Error('备份中有未设置的课程');
    let lastSync=null;
    if(raw.lastSync){
      const count=Number(raw.lastSync.rows);
      if(!Number.isSafeInteger(count)||count<0||count>20000)throw new Error('备份中的同步记录数量无效');
      lastSync={code:String(raw.lastSync.code||'').slice(0,20),readAt:String(raw.lastSync.readAt||'').slice(0,80),sourceAsOf:raw.lastSync.sourceAsOf?String(raw.lastSync.sourceAsOf).slice(0,80):null,rows:count,origin:String(raw.lastSync.origin||'').slice(0,200)};
    }
    return {schema:'keqin.attendance.v1',schoolTotalsRevision:SCHOOL_TOTALS_REVISION,courses,records,lastSync,seedAsOf:String(raw.seedAsOf||'').slice(0,100)};
  }
  function duration(n){const sign=n<0?'-':'';n=Math.abs(Math.round(n));const h=Math.floor(n/60),m=n%60;return sign+(h?h+'小时':'')+(m?m+'分':'')||'0分';}
  function percent(n){return n===null?'暂无记录':(Math.round((n*100+Number.EPSILON)*100)/100).toFixed(2)+'%';}
  return {minutes,key,normalize,calculate,classPlan,simulate,previewMerge,merge,validateBackup,duration,percent,validDate};
});
