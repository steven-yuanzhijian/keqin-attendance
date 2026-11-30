'use strict';
const C=AttendanceCore;
const A=AttendancePlanner;
const V=AttendancePlannerView;
const EXT=Boolean(globalThis.chrome&&chrome.runtime&&chrome.runtime.id&&chrome.storage&&chrome.storage.local);
const DB_KEY='keqinAttendance';
const RELEASE_VERSION = '1.4.1';
const STATUS={Present:'正常出席',Absent:'缺勤',Late:'迟到',Pending:'待确认'};
const SOURCE={demo:'虚构演示数据',system:'原考勤截图',user_update:'手动补记',manual:'手动登记',myportal:'MyPortal 读取'};
const app=document.getElementById('app');
let state,pendingImport=null,selectedCandidate=0,currentCourse='',reviewOverride='',toastTimer;
let courseOrder = 'attention';
let recordStatus = '';
let plannerCourse = '';
const h=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const D=C.duration,P=C.percent;
const DS=n=>D(n).replace(/小时/g,'时');
const copy=value=>JSON.parse(JSON.stringify(value));
const opts=(selected,blank=false)=>`${blank?'<option value="">请选择所属课程</option>':''}${state.courses.map(c=>`<option value="${h(c.code)}" ${selected===c.code?'selected':''}>${h(c.code)} · ${h(c.name)}</option>`).join('')}`;
const localDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Hong_Kong',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
function dateTime(value){if(!value)return'未识别';const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Hong_Kong',dateStyle:'short',timeStyle:'short',hour12:false}).format(d):String(value);}
async function getLocal(key){if(EXT)return(await chrome.storage.local.get(key))[key];const v=localStorage.getItem(key);return v?JSON.parse(v):null;}
async function putLocal(key,value){if(EXT)return chrome.storage.local.set({[key]:value});localStorage.setItem(key,JSON.stringify(value));}
async function removeLocal(key){if(EXT)return chrome.storage.local.remove(key);localStorage.removeItem(key);}
function toast(message){const t=document.getElementById('toast');t.textContent=message;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,5200);}
async function change(mutator){const next=copy(state);await mutator(next);const verified=C.validateBackup(next);await putLocal(DB_KEY,verified);state=verified;render();}
function route(){return(location.hash.slice(1)||'overview').split('?')[0];}
function heading(title, description, actions = '') {
  return `<div class="page-heading"><div><h1>${title}</h1><p>${description}</p></div>
    ${actions ? '<div class="actions">' + actions + '</div>' : ''}</div>`;
}
function attendancePlan(stats) {
  if (stats.overrun) return '<p class="attendance-plan">核对总课时后可查看达标计划。</p>';
  if (!stats.finalOK) {
    return `<div class="attendance-plan caution"><strong>剩余课时不足以达到70%</strong>
      <span>还需出席 ${D(stats.need)}，预计剩余 ${D(stats.remaining)}。</span></div>`;
  }
  if (stats.currentOK) {
    return `<div class="attendance-plan complete"><strong>已达到70%</strong>
      <span>已出席时间比达标要求多 ${D(stats.present - stats.required)}。</span></div>`;
  }
  const lengths = (stats.classLengths.length ? [...stats.classLengths] : [60, 120]).sort((a, b) => a - b);
  const scenarios = lengths.map(length => {
    const plan = C.classPlan(stats, length);
    const result = plan.fits ? `至少 ${plan.classesNeeded} 节` : '剩余课时不足';
    return `<li><span>每节 ${D(length)}</span><b>${result}</b></li>`;
  }).join('');
  return `<div class="attendance-plan"><strong>到70%还需出席 ${D(stats.need)}</strong>
    <ul aria-label="按每节课的长度估算所需节数">${scenarios}</ul></div>`;
}
function courseCard({course, stats: s, plan}) {
  const needsReview = s.overrun || !s.finalOK;
  const badge = s.overrun ? '核对总课时' : !s.finalOK ? '剩余课时不足'
    : !s.count ? '暂无记录' : s.currentOK ? '已达标' : '仍可达标';
  const tone = needsReview ? 'caution' : s.currentOK ? 'success' : 'neutral';
  const current = s.overrun ? '待核对' : P(s.current);
  const budget = s.overrun ? '待核对' : s.budget < 0 ? '差 ' + D(-s.budget) : D(s.budget);
  return `<article class="course-card" data-course="${h(course.code)}" data-tone="${tone}">
    <div class="course-top"><span class="course-code">${h(course.code)}</span><span class="tag ${tone}">${badge}</span></div>
    <h3>${h(course.name)}</h3>
    <div class="rate-line"><div><span class="rate-label">全科累计出勤率</span><strong class="rate">${current}</strong></div>
      <span class="rate-fraction"><small>已出席 / 全科面授总课时</small><strong>${DS(s.present)} / ${DS(s.total)}</strong></span></div>
    <div class="meter" role="img" aria-label="全科累计出勤率${current}，目标70%">
      <div class="meter-fill" style="width:${s.overrun ? 0 : Math.min(100, s.current*100)}%"></div>
      <span class="meter-target" aria-hidden="true">70%</span>
    </div>
    ${attendancePlan(s)}
    <div class="card-metrics">
      <div><small title="已出席课时 ÷ 已确认课堂时长">已开课出勤率</small><b>${s.elapsed ? P(s.present / s.elapsed) : '—'}</b></div>
      <div><small>后续全勤预计</small><b class="${s.finalOK?'good':'risk'}">${s.overrun ? '—' : P(s.final)}</b></div>
      <div><small>${!s.overrun && s.budget < 0 ? '全勤仍欠出席' : '可缺席余量'}</small><b>${budget}</b></div>
      <div><small>预计剩余课时</small><b>${s.overrun ? '—' : D(s.remaining)}</b></div>
    </div>
    ${V.card(plan)}
    <div class="card-footer">
      <span>已确认课堂时长 <strong>${D(s.elapsed)}</strong>${course.uncertain ? ' · <a href="#settings">全科总课时待核实</a>' : ''}</span>
      <div class="actions"><button class="button small quiet" data-records="${h(course.code)}">明细</button><button class="button small accent" data-sim="${h(course.code)}">达标试算</button></div>
    </div>
  </article>`;
}
function overview() {
  const now = A.localNow();
  const items = state.courses.map(course => {
    const plan = A.project(course, state.records, now);
    return {course, stats:plan.stats, plan};
  });
  const over = items.filter(({stats}) => stats.overrun);
  const unreachable = items.filter(({stats}) => !stats.overrun && !stats.finalOK);
  const needsAttention = items.filter(({course, stats}) => course.uncertain || stats.overrun || !stats.finalOK).length;
  const achieved = items.filter(({stats}) => !stats.overrun && stats.currentOK).length;
  const count = items.reduce((n, {stats}) => n + stats.count, 0);
  const freshness = state.lastSync
    ? '最近读取 ' + h(state.lastSync.code) + ' · ' + h(dateTime(state.lastSync.readAt))
    : '初始资料：' + h(state.seedAsOf);
  const attention = ({stats}) => stats.overrun ? 0 : !stats.finalOK ? 1 : stats.currentOK ? 3 : 2;
  if (courseOrder === 'attention') {
    items.sort((a, b) => attention(a) - attention(b) || a.stats.budget - b.stats.budget);
  } else if (courseOrder === 'rate') {
    items.sort((a, b) => Number(a.stats.overrun) - Number(b.stats.overrun) || a.stats.current - b.stats.current);
  }
  return `<section class="overview-hero">
    ${heading('出勤总览', '按全科总课时追踪 70% 门槛，查看每门课还需出席几节。',
      '<button class="button" data-backup>备份数据</button><button class="button primary" data-add>＋ 登记课堂</button>')}
    <div class="summary">
      <div><span>已达到70%</span><b>${achieved}<small> / ${items.length} 科</small></b></div>
      <div><span>数据待核对或预计不足</span><b class="${needsAttention ? 'risk' : ''}">${needsAttention}<small> 科</small></b></div>
      <div><span>已确认课堂</span><b>${count}<small> 堂</small></b></div>
    </div>
  </section>
  ${over.length ? `<div class="notice warning"><div><strong>核对总课时</strong><p>${over.map(({course}) => h(course.code)).join('、')} 的已确认课堂时长超过设置的全科面授总课时。</p></div></div>` : ''}
  ${unreachable.length ? `<div class="notice danger"><div><strong>预计不足以达到70%</strong><p>${unreachable.map(({course}) => h(course.name)).join('、')} 的剩余课时不足，请核对课程记录和总量。</p></div></div>` : ''}
  <div class="section-heading"><div><h2>我的课程</h2><span>${freshness}</span></div>
    <select id="course-order" aria-label="课程排序">
      <option value="attention"${courseOrder==='attention' ? ' selected' : ''}>按达标风险排序</option>
      <option value="rate"${courseOrder==='rate' ? ' selected' : ''}>按全科出勤率排序</option>
      <option value="original"${courseOrder==='original' ? ' selected' : ''}>按原课程顺序</option>
    </select>
  </div>
  <div class="course-grid">${items.map(courseCard).join('')}</div>
  <details class="lower-note"><summary>出勤率和剩余课时怎么算</summary>
    <p>全科累计出勤率 = 实际出席课时 ÷ 设置里的全科面授总课时。判断是否达到 70% 用这个比例。</p>
    <p>已开课出勤率 = 实际出席课时 ÷ 已确认课堂时长。已确认课堂时长合计正常出席、迟到和缺勤课节的整堂时间，待确认课节暂不计入。</p>
    <p>预计剩余课时 = 全科面授总课时 − 已确认课堂时长。达标课表另外按截图中的具体排课估算日期。</p>
  </details>`;
}
function filteredRecords() {
  return state.records.filter(r => (!currentCourse || r.code === currentCourse) && (!recordStatus || r.status === recordStatus))
    .sort((a,b) => b.date.localeCompare(a.date) || C.minutes(b.start) - C.minutes(a.start) || a.code.localeCompare(b.code));
}
function records() {
  const list = filteredRecords().map(C.normalize);
  const course = state.courses.find(item => item.code === currentCourse);
  const confirmed = list.filter(r => r.status !== 'Pending');
  const attended = confirmed.reduce((sum, r) => sum + r.attended, 0);
  const scheduled = confirmed.reduce((sum, r) => sum + r.scheduled, 0);
  return heading('课堂记录', '按日期从新到旧显示。', '<button class="button" data-csv>导出筛选结果</button><button class="button primary" data-add>＋ 登记课堂</button>') +
    `<div class="toolbar records-toolbar">
      <div class="record-filters">
        <select id="record-filter" aria-label="按课程筛选"><option value="">全部课程</option>${opts(currentCourse)}</select>
        <select id="record-status" aria-label="按出勤状态筛选"><option value="">全部状态</option>
        ${Object.entries(STATUS).map(([value, label]) => `<option value="${value}"${recordStatus===value ? ' selected' : ''}>${label}</option>`).join('')}</select>
      </div>
      <span class="muted">筛选结果 ${list.length} 条 · 实际出席 ${D(attended)} · 已确认课堂时长 ${D(scheduled)}</span>
    </div>
    ${course ? `<section class="panel record-course-hours"><h2>本课程课时合计</h2>${courseHoursSummary(C.calculate(course,state.records))}</section>` : ''}
    ${list.length ? `<div class="table-scroll records-table"><table role="table" aria-label="课堂记录"><thead role="rowgroup"><tr role="row"><th role="columnheader" scope="col">日期</th><th role="columnheader" scope="col">课程</th><th role="columnheader" scope="col">课堂时间</th><th role="columnheader" scope="col">状态 / 签到</th><th role="columnheader" scope="col">计入出席</th><th role="columnheader" scope="col">缺损</th><th role="columnheader" scope="col">来源</th><th role="columnheader" scope="col">操作</th></tr></thead>
      <tbody role="rowgroup">${list.map(r => `<tr role="row">
        <td role="cell" data-label="日期">${h(r.date)}</td><td role="cell" data-label="课程">${h(r.code)}</td>
        <td role="cell" data-label="课堂时间">${h(r.start)}–${h(r.end)}<small class="record-duration">应上 ${D(r.scheduled)}</small></td>
        <td role="cell" data-label="状态 / 签到"><span class="status-chip status-${r.status.toLowerCase()}">${STATUS[r.status]}</span>${r.arrival ? ' ' + h(r.arrival) : ''}</td>
        <td role="cell" data-label="计入出席">${r.status==='Pending' ? '待确认' : D(r.attended)}</td>
        <td role="cell" data-label="缺损">${r.status==='Pending' ? '—' : D(r.lost)}</td>
        <td role="cell" data-label="来源" class="source-pill">${h(SOURCE[r.source]||r.source)}</td>
        <td role="cell" data-label="操作" class="record-actions"><button class="text-link" data-edit="${h(r.id)}">编辑</button><button class="text-link" data-delete="${h(r.id)}">删除</button></td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="panel empty">没有符合筛选条件的课堂记录。</div>'}
    <p class="fine-print">正常出席计整堂，迟到计签到至下课，缺勤计零出席。待确认记录暂不计入课时合计。</p>`;
}
function connect(){return heading('连接学校','在你本人登录后，读取已经打开的课堂出席表。',`<a class="button primary" href="https://myportal.vtc.edu.hk/wps/portal" target="_blank" rel="noopener noreferrer">打开 MyPortal ↗</a>`)+`<div class="connect-grid"><section class="panel"><h2>三步更新一科</h2><ol class="steps"><li><strong>本人登录 MyPortal</strong>进入个人档案 → 课堂出席，选择一门课程，等待表格刷新。</li><li><strong>点击浏览器右上角的“课勤”</strong>选择“读取当前出席页”。表格有分页时，需要逐页读取。</li><li><strong>核对预览，再确认合并</strong>新增记录会加入；原记录不会因为本页没有显示就消失。状态有变化的课堂另行确认。</li></ol>${EXT?`<label>也可以在这里选择已打开的学校页面<select id="school-tab"><option>正在查找 VTC 页面…</option></select></label><div class="actions"><button class="button" id="refresh-tabs">刷新页面列表</button><button class="button primary" id="read-selected">读取所选出席页</button></div>`:`<div class="notice warning"><div><strong>当前是独立计算器，读取助手尚未在此页面启用。</strong><p>安装扩展后，从浏览器的“课勤”图标打开计算器，才能读取学校页面。</p></div></div><a class="button" href="guide.html">查看安装步骤</a>`}</section><section class="panel"><h2>数据更新情况</h2>${state.lastSync?`<p><strong>最近核对课程：</strong>${h(state.lastSync.code)}</p><p><strong>读取时间：</strong>${h(dateTime(state.lastSync.readAt))}</p><p><strong>学校表格更新时间：</strong>${h(dateTime(state.lastSync.sourceAsOf))}</p><p><strong>本次页面记录：</strong>${state.lastSync.rows}堂</p>`:'<p>尚未从学校页面读取。</p><p class="muted">本作品集版本预载六科虚构演示记录，不含原开发者的个人出勤资料。</p>'}<p class="fine-print">只读取显示在出席表中的课程、日期、状态、课堂时间和签到时间。无需填写学校密码；助手不访问密码框或浏览器Cookie。</p>${pendingImport?'<button class="button full" id="review-pending">查看待合并的读取结果</button>':''}</section></div><section class="panel"><h2>备份和换设备</h2><p class="muted">记录保存在当前浏览器。电脑、手机或不同浏览器之间，目前通过备份文件转移；这一版没有云端自动互通。</p><div class="actions" style="margin-top:15px"><button class="button" data-backup>下载备份</button><button class="button" data-restore>导入备份</button></div><p class="fine-print">清理浏览器数据或卸载扩展可能清除记录，建议在更新后保留备份。安装版与独立网页版各自保存数据。</p></section>`;}
function courseHoursSummary(stats) {
  return `<dl class="course-hours" aria-label="课时核对">
    <div><dt>全科面授总课时</dt><dd>${D(stats.total)}</dd></div>
    <div><dt>已确认课堂时长</dt><dd>${D(stats.elapsed)}</dd></div>
    <div><dt>实际出席课时</dt><dd>${D(stats.present)}</dd></div>
  </dl>`;
}
function courseHoursPreview(hours, elapsed, present, edited = false) {
  const total = Math.round(hours * 60);
  if (!Number.isFinite(hours) || total < 1 || hours > 1000) {
    return {text:'全科面授总课时须为 1 分钟至 1000 小时。', invalid:true};
  }
  if (total < elapsed) {
    return {text:`总课时 ${D(total)} 少于已确认课堂时长 ${D(elapsed)}，请核对总课时或课堂记录。`, invalid:true};
  }
  return {text:`${edited ? '保存后' : '当前'}全科累计出勤率 · ${D(present)} ÷ ${D(total)} = ${P(present / total)}`, invalid:false};
}
function refreshCourseHoursPreview(form) {
  const output = form.querySelector('[data-hours-preview]');
  const input = form.elements.totalHours;
  const preview = courseHoursPreview(input.valueAsNumber, Number(output.dataset.elapsed),
    Number(output.dataset.present), input.value !== input.defaultValue);
  output.textContent = preview.text;
  output.classList.toggle('invalid', preview.invalid);
  form.querySelector('.error').textContent = '';
}
function courseSettings(course) {
  const stats = C.calculate(course, state.records);
  const preview = courseHoursPreview(course.totalHours, stats.elapsed, stats.present);
  return `<form class="panel course-settings" data-code="${h(course.code)}">
    <div class="course-top">
      <h3>${h(course.code)} · ${h(course.name)}</h3>
      ${course.uncertain ? '<span class="tag caution">全科总课时待核实</span>' : ''}
    </div>
    ${courseHoursSummary(stats)}
    ${stats.pending ? `<p>还有 ${stats.pending} 堂待确认，暂未计入上方课时。</p>` : ''}
    <label>修改全科面授总课时（小时）
      <input name="totalHours" type="number" min="0" max="1000" step="any" value="${course.totalHours}" required>
      <small>可填小数，按分钟取整。例如 0.5 小时是 30 分钟。</small>
    </label>
    ${course.choices.length > 1 ? `<div class="actions">${course.choices.map(total => `<button type="button" class="button small" data-total="${total}">改为${total}小时</button>`).join('')}</div>` : ''}
    <p class="hours-preview${preview.invalid ? ' invalid' : ''}" data-hours-preview
      data-elapsed="${stats.elapsed}" data-present="${stats.present}" aria-live="polite">${preview.text}</p>
    <label class="check-label"><input name="confirmed" type="checkbox" ${!course.uncertain ? 'checked' : ''}><span>已向学校核实全科总课时</span></label>
    <div class="actions">
      <button class="button small primary" type="submit">保存课程设置</button>
      <button class="button small quiet" type="button" data-records="${h(course.code)}">查看考勤明细</button>
    </div>
    <p class="error" role="alert"></p>
    ${course.typical ? `<p>${h(course.typical)}</p>` : ''}
  </form>`;
}
function settings() {
  return heading('课程设置','设置全科面授总课时，核对已登记的考勤课时。') +
    `<div class="notice"><strong>课时怎么算</strong>
      <p>全科面授总课时由你设置，用作全科累计出勤率的分母。已确认课堂时长来自课堂记录，正常出席、迟到、缺勤都按整堂计时。实际出席课时按考勤结果计算。</p>
    </div>
    <div class="settings-grid">${state.courses.map(courseSettings).join('')}</div>
    <section class="panel" style="margin-top:20px">
      <details><summary>＋ 新增一门课程</summary>
        <form id="new-course-form">
          <div class="form-grid">
            <label>课程编号<input name="code" placeholder="例如 LAN3107" required maxlength="10"></label>
            <label>课程名称<input name="name" required maxlength="100"></label>
            <label>全科面授总课时（小时）<input name="totalHours" type="number" min="0" max="1000" step="any" required></label>
          </div>
          <button type="submit" class="button">新增课程</button>
          <p class="error" role="alert"></p>
        </form>
      </details>
    </section>`;
}
function getReview(){if(!pendingImport?.candidates?.length)return null;const candidate=pendingImport.candidates[Math.min(selectedCandidate,pendingImport.candidates.length-1)];const incoming=candidate.records.map(r=>({...r,code:reviewOverride||r.code||candidate.code}));return {candidate,preview:C.previewMerge(state.records,incoming,state.courses.map(c=>c.code))};}
function review(){const data=getReview();if(!data)return heading('读取预览','目前没有待合并的学校记录。')+`<div class="panel empty">先在学校出席页面点击读取助手。<br><a class="button" href="#connect" style="margin-top:15px">前往连接学校</a></div>`;const {candidate:c,preview:p}=data;const allIssues=[...c.issues,...p.issues];return heading('核对这次读取','先确认课程和记录，再更新个人计算器。',`<button class="button" id="diagnostic">下载识别诊断</button>`)+`<section class="panel">${pendingImport.candidates.length>1?`<label>检测到多个出席表，请选择<select id="candidate-select">${pendingImport.candidates.map((c,i)=>`<option value="${i}" ${i===selectedCandidate?'selected':''}>${h(c.code||'课程待识别')} · ${c.records.length}堂 · 第${i+1}个表</option>`).join('')}</select></label>`:''}<div class="form-grid"><label>这张表属于哪门课<select id="review-course">${opts(reviewOverride||c.code,true)}</select></label><div><p class="muted">学校更新时间</p><strong>${h(dateTime(c.sourceAsOf))}</strong><p class="fine-print">读取于 ${h(dateTime(pendingImport.readAt))}</p></div></div><div class="review-stats"><span><b>${p.added.length}</b>新增</span><span><b>${p.changed.length}</b>有变化</span><span><b>${p.same.length}</b>与现有一致</span></div>${c.paginationWarning?'<div class="notice warning"><div><strong>页面可能有分页</strong><p>本次只读取当前显示的表格，其他页请分别读取。未出现的课堂保留原记录。</p></div></div>':''}${allIssues.length?`<div class="notice warning"><div><strong>${allIssues.length}行需要核对</strong><p>${allIssues.map(x=>h((x.row?'第'+x.row+'行：':'')+x.message)).join('<br>')}</p></div></div>${!p.issues.length?'<label class="check-label"><input id="allow-partial" type="checkbox"><span>只合并已识别的记录；未识别行保留原记录，稍后手动核对。</span></label>':''}`:''}${p.changed.length?`<label class="check-label"><input id="replace-changes" type="checkbox"><span>用这次学校记录更新下表中有变化的课堂。<br><small>未勾选时保留这些课堂的原记录；手动补记也不会被自动覆盖。</small></span></label>`:''}<div class="actions" style="margin-top:18px"><button id="apply-import" class="button primary" ${p.issues.length?'disabled':''}>确认合并${p.added.length?' '+p.added.length+' 堂新增记录':''}</button><button id="discard-import" class="button">取消这次读取</button></div></section><div class="table-scroll"><table><thead><tr><th>日期 / 时间</th><th>课程</th><th>本次识别</th><th>计入出席</th><th>与原记录比较</th></tr></thead><tbody>${[...p.added.map(r=>({r,label:'新增'})),...p.changed.map(x=>({r:x.incoming,label:`原为${STATUS[x.previous.status]}，计${D(C.normalize(x.previous).attended)}${x.manual?'（手动记录）':''}${x.older?'；本次学校更新时间更早':''}`})),...p.same.map(r=>({r,label:'一致，保留'}))].map(({r,label})=>`<tr><td>${h(r.date)} ${h(r.start)}-${h(r.end)}</td><td>${h(r.code)}</td><td class="status-${r.status.toLowerCase()}">${STATUS[r.status]}${r.arrival?' · '+h(r.arrival):''}</td><td>${r.status==='Pending'?'暂不计入':D(r.attended)}</td><td>${h(label)}</td></tr>`).join('')}</tbody></table></div><p class="fine-print">识别结果只包含当前读取到的表格；不会把缺失日期当作缺勤，也不会自动删除原课堂。</p>`;}
function render(){if(!state)return;const page=route();document.querySelectorAll('[data-nav]').forEach(a=>{a.classList.toggle('active',a.dataset.nav===page||(page==='review'&&a.dataset.nav==='connect'));if(a.classList.contains('active'))a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});app.innerHTML=page==='planner'?V.page(state,plannerCourse,A.localNow()):page==='records'?records():page==='connect'?connect():page==='settings'?settings():page==='review'?review():overview();if(page==='connect'&&EXT)loadSchoolTabs();}
async function loadSchoolTabs(){const select=document.getElementById('school-tab');if(!select)return;try{const r=await chrome.runtime.sendMessage({type:'LIST_SCHOOL_TABS'});if(!r.ok)throw new Error(r.error);select.innerHTML=r.tabs.length?r.tabs.map(t=>`<option value="${t.id}">${h(t.title)}</option>`).join(''):'<option value="">未找到，请先在浏览器打开MyPortal</option>';}catch(e){select.innerHTML='<option value="">无法获取页面列表</option>';toast(e.message);}}
function openRecord(id){const form=document.getElementById('record-form');form.reset();const r=id?state.records.find(r=>C.key(r)===id):null;form.elements.code.innerHTML=opts(r?.code||currentCourse||state.courses[0].code);form.elements.oldId.value=id||'';form.elements.date.value=r?.date||localDate();form.elements.start.value=r?.start||'09:30';form.elements.end.value=r?.end||'11:30';form.elements.status.value=r?.status||'Present';form.elements.arrival.value=r?.arrival||'';document.getElementById('record-heading').textContent=id?'编辑课堂记录':'登记一堂课';document.getElementById('record-error').textContent='';updateArrival();document.getElementById('record-dialog').showModal();}
function updateArrival(){const f=document.getElementById('record-form');f.elements.arrival.required=f.elements.status.value==='Late';}
function setLoss(minutes) {
  document.getElementById('loss-hours').value = Math.floor(minutes / 60);
  document.getElementById('loss-minutes').value = minutes % 60;
}
function setSimulationLengths(course) {
  const stats = C.calculate(course, state.records);
  const select = document.getElementById('next-length');
  const lengths = [...new Set([60, 120, 180, ...stats.classLengths])]
    .filter(length => length <= stats.remaining).sort((a, b) => a - b);
  if (!lengths.length && stats.remaining > 0) lengths.push(stats.remaining);
  select.innerHTML = lengths.length
    ? lengths.map(length => `<option value="${length}">${D(length)}</option>`).join('')
    : '<option value="">没有剩余课时</option>';
  select.disabled = !lengths.length;
  document.getElementById('lose-one-class').disabled = !lengths.length;
  if (lengths.length) {
    const usual = stats.classLengths.find(length => lengths.includes(length));
    select.value = usual ?? (lengths.includes(120) ? 120 : lengths[0]);
  }
  setLoss(0);
}
function openSimulation(code) {
  const course = state.courses.find(course => course.code === code) || state.courses[0];
  document.getElementById('simulation-course').innerHTML = opts(course.code);
  setSimulationLengths(course);
  document.querySelector('#simulation-dialog .dialog-scroll').scrollTop = 0;
  updateSimulation();
  document.getElementById('simulation-dialog').showModal();
}
function updateSimulation() {
  const target = document.getElementById('simulation-result');
  try {
    const course = state.courses.find(c => c.code === document.getElementById('simulation-course').value);
    const hours = Number(document.getElementById('loss-hours').value);
    const mins = Number(document.getElementById('loss-minutes').value);
    const nextValue = document.getElementById('next-length').value;
    const next = nextValue ? Number(nextValue) : null;
    if (!Number.isInteger(hours) || !Number.isInteger(mins) || hours < 0 || mins < 0 || mins > 59) {
      throw new Error('请填写有效的整数小时和0至59分钟');
    }
    const loss = hours * 60 + mins;
    const s = C.simulate(course, state.records, loss, next);
    let nextDetails = '';
    if (next !== null) {
      const plan = C.classPlan(s, next);
      const planText = s.currentOK ? '已达到70%。'
        : !s.finalOK ? '剩余课时不足以达到70%。'
        : plan.fits ? `每节 ${D(next)}，至少还要上 ${plan.classesNeeded} 节，最后一节至少需计入 ${D(plan.lastClassMinutes)}。`
          : `所需的 ${plan.classesNeeded} 节整课超过预计剩余课时，可按实际长短课搭配。`;
      const absenceText = s.finalOK ? `按当前记录最多可缺 ${plan.classesCanMiss} 节同样长度的课。` : '';
      nextDetails = `<div class="simulation-milestone"><strong>70% 达标计划</strong><p>${planText}</p>
        ${absenceText ? '<p>' + absenceText + '</p>' : ''}</div>
        <div class="simulation-grid">
          <div><span>下一节全勤后</span><strong>${P(s.nextFull)}</strong>
            <small>${s.needAfterNextFull > 0 ? '距70%还差 ' + D(s.needAfterNextFull) : '达到70%'}</small></div>
          <div><span>下一节缺席后</span><strong>${P(s.nextAbsent)}</strong>
            <small>其余全勤预计最终 ${P((s.maxPresent - next) / s.total)}</small></div>
        </div>`;
    }
    const scenario = loss ? `少上 ${D(loss)}，其余课堂全勤` : '余下课堂全勤';
    target.innerHTML = `<div class="simulation-main ${s.simulatedOK ? '' : 'risk'}">
      <div><span>预计最终出勤率</span><b>${P(s.simulatedFinal)}</b></div>
      <div><strong>${s.simulatedOK ? '达到70%' : '低于70%'}</strong>
        <small>${scenario}</small>
        <small>${s.remainingBudget < 0 ? '超出余量 ' + D(-s.remainingBudget) : '还能少上 ' + D(s.remainingBudget)}</small>
      </div>
    </div>${nextDetails}`;
  } catch (e) {
    target.innerHTML = `<p class="error" role="alert">${h(e.message)}</p>`;
  }
}
function download(name,text,type='application/json'){const blob=new Blob([text],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function exportBackup(){download('课勤_出勤备份_'+localDate()+'.json',JSON.stringify({...state,exportedAt:new Date().toISOString()},null,2));toast('备份已下载，包含课程设置与逐堂记录');}
function csv(value){let s=String(value??'');if(/^[=+\-@]/.test(s))s="'"+s;return'"'+s.replace(/"/g,'""')+'"';}
function exportCSV(){const rows=[['课程','日期','开始','结束','状态','签到','应上分钟','计入出席分钟','缺损分钟','来源'],...filteredRecords().map(raw=>{const r=C.normalize(raw);return[r.code,r.date,r.start,r.end,STATUS[r.status],r.arrival,r.scheduled,r.status==='Pending'?'待确认':r.attended,r.status==='Pending'?'待确认':r.lost,SOURCE[r.source]||r.source];})];download('课勤_课堂明细_'+localDate()+'.csv','\ufeff'+rows.map(r=>r.map(csv).join(',')).join('\r\n'),'text/csv;charset=utf-8');}
document.addEventListener('click',async event=>{const el=event.target.closest('button,[data-records],[data-plan-course]');if(!el)return;try{
  if (el.hasAttribute('data-plan-course')) {
    event.preventDefault();
    plannerCourse = el.dataset.planCourse;
    if (route() === 'planner') {
      render();
      document.getElementById('planner-filter')?.focus();
    } else {
      location.hash = 'planner';
    }
    return;
  }
  if(el.matches('.close-dialog')){el.closest('dialog').close();return;}
  if(el.hasAttribute('data-add'))return openRecord();
  if(el.dataset.edit)return openRecord(el.dataset.edit);
  if(el.dataset.sim)return openSimulation(el.dataset.sim);
  if(el.hasAttribute('data-loss')) {
    setLoss(el.dataset.loss === 'one' ? Number(document.getElementById('next-length').value) : 0);
    updateSimulation();
    return;
  }
  if(el.hasAttribute('data-records')){currentCourse=el.dataset.records;recordStatus='';location.hash='records';if(route()==='records')render();return;}
  if(el.dataset.delete){if(confirm('删除这条个人课堂记录？学校记录不会改变。'))await change(s=>s.records=s.records.filter(r=>C.key(r)!==el.dataset.delete));return;}
  if(el.hasAttribute('data-backup'))return exportBackup();
  if(el.hasAttribute('data-csv'))return exportCSV();
  if(el.hasAttribute('data-restore')){document.getElementById('backup-file').click();return;}
  if (el.dataset.total) {
    const form = el.closest('form');
    form.elements.totalHours.value = el.dataset.total;
    refreshCourseHoursPreview(form);
    return;
  }
  if(el.id==='refresh-tabs')return loadSchoolTabs();
  if(el.id==='review-pending'){location.hash='review';return;}
  if(el.id==='read-selected'){const id=Number(document.getElementById('school-tab').value);if(!id)throw new Error('请先打开并选择学校出席页面');el.disabled=true;el.textContent='正在读取…';const r=await chrome.runtime.sendMessage({type:'SCAN_TAB',tabId:id});if(!r.ok)throw new Error(r.error);pendingImport=await getLocal('pendingImport');selectedCandidate=0;reviewOverride='';location.hash='review';render();return;}
  if(el.id==='discard-import'){await removeLocal('pendingImport');pendingImport=null;reviewOverride='';location.hash='connect';render();return;}
  if(el.id==='diagnostic'){const data=getReview();download('课勤_识别诊断.json',JSON.stringify({version:EXT?chrome.runtime.getManifest().version:RELEASE_VERSION,origin:data?.candidate.sourceOrigin,headers:data?.candidate.headers,rows:data?.candidate.records.length,selectedCodes:data?.candidate.selectedCodes,sourceAsOf:data?.candidate.sourceAsOf,issues:data?.candidate.issues.map(x=>({row:x.row,message:x.message}))},null,2));return;}
  if(el.id==='apply-import'){const {candidate:c,preview:p}=getReview();if(p.issues.length)throw new Error('先处理课程或记录识别问题');if(c.issues.length&&!document.getElementById('allow-partial')?.checked)throw new Error('请先确认如何处理未识别的行');const replace=Boolean(document.getElementById('replace-changes')?.checked);await change(s=>{s.records=C.merge(s.records,p,replace);s.lastSync={code:reviewOverride||c.code,readAt:pendingImport.readAt,sourceAsOf:c.sourceAsOf,rows:c.records.length,origin:c.sourceOrigin};});await removeLocal('pendingImport');pendingImport=null;reviewOverride='';location.hash='overview';render();toast(`已加入${p.added.length}堂，${replace?'更新'+p.changed.length+'堂':'保留'+p.changed.length+'堂有变化的原记录'}。`);return;}
}catch(e){toast(e.message||'操作失败');if(el.id==='read-selected'){el.disabled=false;el.textContent='读取所选出席页';}}});
document.addEventListener('change', event => {
  const el = event.target;
  if (el.id === 'planner-filter') {
    plannerCourse = el.value;
    render();
    document.getElementById(el.id)?.focus({preventScroll:true});
  }
  if (el.id === 'course-order' || el.id === 'record-filter' || el.id === 'record-status') {
    if (el.id === 'course-order') courseOrder = el.value;
    if (el.id === 'record-filter') currentCourse = el.value;
    if (el.id === 'record-status') recordStatus = el.value;
    render();
    document.getElementById(el.id)?.focus({preventScroll:true});
  }
  if (el.name === 'status' && el.form?.id === 'record-form') updateArrival();
  if (el.id === 'candidate-select') { selectedCandidate = Number(el.value); reviewOverride = ''; render(); }
  if (el.id === 'review-course') { reviewOverride = el.value; render(); }
  if (el.id === 'simulation-course') {
    setSimulationLengths(state.courses.find(course => course.code === el.value));
    updateSimulation();
  }
  if (el.id === 'next-length') updateSimulation();
});
document.addEventListener('input', event => {
  const input = event.target;
  if (['loss-hours','loss-minutes'].includes(input.id)) updateSimulation();
  if (input.name === 'totalHours' && input.form?.classList.contains('course-settings')) {
    refreshCourseHoursPreview(input.form);
  }
});
document.addEventListener('submit',async event=>{event.preventDefault();const form=event.target;try{
  if(form.id==='record-form'){const f=form.elements;const record=C.normalize({code:f.code.value,date:f.date.value,start:f.start.value,end:f.end.value,status:f.status.value,arrival:f.arrival.value,source:'manual'});const oldId=f.oldId.value;const duplicate=state.records.some(r=>C.key(r)===record.id&&C.key(r)!==oldId);if(duplicate)throw new Error('这堂课已有记录，请在课堂明细中编辑');await change(s=>{s.records=s.records.filter(r=>C.key(r)!==oldId);s.records.push(record);});document.getElementById('record-dialog').close();toast('记录已保存，所有比例已重新计算');return;}
  if (form.matches('.course-settings')) {
    const code = form.dataset.code;
    const totalHours = form.elements.totalHours.valueAsNumber;
    const current = C.calculate(state.courses.find(course => course.code === code), state.records);
    const preview = courseHoursPreview(totalHours,current.elapsed,current.present,true);
    if (preview.invalid) throw new Error(preview.text);
    await change(next => {
      const course = next.courses.find(item => item.code === code);
      course.totalHours = totalHours;
      course.uncertain = !form.elements.confirmed.checked;
    });
    toast(`已保存全科面授总课时 ${D(Math.round(totalHours * 60))}`);
    return;
  }
  if (form.id === 'new-course-form') {
    const code = form.elements.code.value.trim().toUpperCase();
    const name = form.elements.name.value.trim();
    const totalHours = form.elements.totalHours.valueAsNumber;
    const preview = courseHoursPreview(totalHours,0,0);
    if (preview.invalid) throw new Error(preview.text);
    if (state.courses.some(course => course.code === code)) throw new Error('这门课程已经存在');
    await change(next => next.courses.push({code,name,totalHours,choices:[totalHours],uncertain:true,
      typical:'请核对实际课表和学校计考勤的面授总时长。'}));
    toast('新课程已加入，请登记或读取课堂记录');
    return;
  }
}catch(e){const target=form.id==='record-form'?document.getElementById('record-error'):form.querySelector('.error');if(target)target.textContent=e.message;else toast(e.message);}});
document.getElementById('backup-file').addEventListener('change',async event=>{const file=event.target.files[0];if(!file)return;try{if(file.size>5*1024*1024)throw new Error('备份文件过大');const next=C.validateBackup(JSON.parse(await file.text()));if(!confirm(`导入备份将替换当前浏览器中的${state.records.length}条记录，改为备份中的${next.records.length}条。建议先下载当前备份。继续吗？`))return;await putLocal(DB_KEY,next);state=next;render();toast('备份已导入');}catch(e){toast('导入失败：'+e.message);}finally{event.target.value='';}});
window.addEventListener('hashchange', () => {
  render();
  app.focus({preventScroll:true});
  window.scrollTo(0, 0);
});
async function initialize() {
  try {
    if (EXT) {
      const installedVersion = chrome.runtime.getManifest().version;
      const requestedVersion = new URLSearchParams(location.search).get('apply-update');
      if (requestedVersion === RELEASE_VERSION && installedVersion !== RELEASE_VERSION) {
        chrome.runtime.reload();
        return;
      }
    }
    const saved = await getLocal(DB_KEY);
    state = C.validateBackup(saved || copy(KEQIN_SEED));
    if (!saved) await putLocal(DB_KEY, state);
    pendingImport = await getLocal('pendingImport');
    if (EXT) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        if (changes.pendingImport) {
          pendingImport = changes.pendingImport.newValue || null;
          if (route() === 'review' || route() === 'connect') render();
        }
        if (changes[DB_KEY]?.newValue) {
          try {
            state = C.validateBackup(changes[DB_KEY].newValue);
            render();
          } catch (e) {
            toast(e.message);
          }
        }
      });
    }
    const storageLabel = document.getElementById('storage-label');
    storageLabel.textContent = EXT ? '浏览器扩展 · 本机保存' : '独立计算器 · 本机保存';
    render();
    if (EXT) document.title = '课勤 ' + chrome.runtime.getManifest().version + ' · 我的出勤计算器';
  } catch (e) {
    app.innerHTML = `<section class="panel"><h1>记录暂时无法载入</h1><p class="error">${h(e.message)}</p><p>请先保留浏览器数据，再检查备份。</p></section>`;
  }
}
initialize();
