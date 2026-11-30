(function (P, C) {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  })[char]);
  function shortDate(date) {
    const [,month,day] = date.split('-').map(Number);
    return `${month} 月 ${day} 日`;
  }
  function dayLabel(date) {
    const day = new Date(date + 'T00:00:00Z').getUTCDay();
    return `${shortDate(date)} · 周${'日一二三四五六'[day]}`;
  }
  function slotTime(slot, time) {
    return `<time datetime="${escape(slot.date)}T${escape(time)}+08:00">${shortDate(slot.date)} ${escape(time)}</time>`;
  }
  function status(plan) {
    const {stats,milestone,last,countedMinutes} = plan;
    if (!stats) return {label:'达标日期', value:'待设置面授总课时'};
    if (stats.overrun) return {label:'达标日期', value:'请核对面授总课时'};
    if (stats.currentOK) return {label:'达标状态', value:'已达到 70%', tone:'success'};
    if (milestone) return {label:'按课表预计达到 70%', value:slotTime(milestone.slot,milestone.end), tone:'estimate'};
    if (!last) return {label:'达标日期', value:'截图中暂无这门课的排课'};
    return {
      label:'截图排课内的达标情况',
      value:'按当前记录预计不足',
      detail:`还需 ${C.duration(stats.need)}，可计入 ${C.duration(countedMinutes)}。`,
      tone:'warning',
    };
  }
  function lastClass(plan) {
    return plan.last ? slotTime(plan.last, plan.last.end) : '截图中暂无排课';
  }
  function card(plan) {
    if (!plan.last) return '';
    const summary = status(plan);
    return `<div class="planner-card-inline">
      <div class="planner-inline-facts">
        <div><span>${summary.label}</span><strong>${summary.value}</strong></div>
        <div><span>截图最后一堂下课</span><strong>${lastClass(plan)}</strong></div>
      </div>
      <a class="text-link planner-link" href="#planner" data-plan-course="${escape(plan.course.code)}">查看本课排程</a>
    </div>`;
  }
  function coursePanel(plan) {
    const {course,stats,milestone,available,scheduleMismatch} = plan;
    const summary = status(plan);
    const detail = milestone ? `后续全勤时，第 ${milestone.classes} 堂计入 ${C.duration(milestone.minutes)} 后达标。`
      : summary.detail;
    const totalNote = course.uncertain ? '预测按当前设置的面授总课时计算。' : '';
    const warning = scheduleMismatch
      ? `截图剩余排课 ${C.duration(available)}，超过设定的剩余面授 ${C.duration(Math.max(stats.remaining,0))}。请核对总课时和课堂记录。`
      : '';
    return `<article class="panel planner-course" data-course-plan="${escape(course.code)}">
      <div class="planner-course-name">
        <span class="course-code">${escape(course.code)}</span>
        ${course.name ? '<h3>' + escape(course.name) + '</h3>' : ''}
      </div>
      <div class="planner-milestone" data-tone="${summary.tone || 'muted'}">
        <span>${summary.label}</span>
        <strong>${summary.value}</strong>
        ${detail ? '<p>' + detail + '</p>' : ''}
      </div>
      <div class="planner-course-facts">
        <div><span>截图最后一堂下课</span><strong>${lastClass(plan)}</strong></div>
        <div><span>截图剩余未确认排课</span><strong>${plan.upcoming.length} 堂 · ${C.duration(available)}</strong></div>
      </div>
      ${totalNote ? '<p class="planner-note">' + totalNote + '</p>' : ''}
      ${warning ? '<p class="planner-note planner-warning">' + warning + '</p>' : ''}
      ${!stats || stats.overrun || course.uncertain ? '<a class="text-link planner-link" href="#settings">打开课程设置</a>' : ''}
    </article>`;
  }
  function daysMarkup(slots, milestoneKeys, compact = false) {
    const groups = new Map();
    for (const slot of slots) {
      if (!groups.has(slot.date)) groups.set(slot.date, []);
      groups.get(slot.date).push(slot);
    }
    return Array.from(groups, ([date, rows]) => `<section class="planner-day">
      <h3><time datetime="${escape(date)}">${dayLabel(date)}</time></h3>
      <ul class="planner-slots">
        ${rows.map(slot => {
          const milestone = milestoneKeys.has(slot.code + '|' + slot.date + '|' + slot.start);
          const tags = compact ? '' : [
            milestone ? '<span class="tag success">预计本堂达标</span>' : '',
            slot.timing === 'ongoing' ? '<span class="tag">进行中</span>' : '',
            slot.confirmed ? '<span class="tag success">已登记</span>' : '',
          ].join('');
          return `<li class="planner-slot">
            <span class="planner-slot-time">${escape(slot.start)}–${escape(slot.end)}</span>
            <span class="planner-slot-name"><strong>${escape(slot.code)}</strong><span>${escape(slot.type)} · ${escape(slot.room)}</span></span>
            ${tags ? '<span class="planner-slot-tags">' + tags + '</span>' : ''}
          </li>`;
        }).join('')}
      </ul>
    </section>`).join('');
  }
  function page(state, selectedCode, now) {
    const courses = new Map(state.courses.map(course => [course.code,course]));
    const codes = Array.from(new Set([...P.slots.map(slot => slot.code), ...courses.keys()])).sort();
    const visibleCodes = selectedCode ? codes.filter(code => code === selectedCode) : codes;
    const events = P.events(state.records, now).filter(slot => !selectedCode || slot.code === selectedCode);
    const plans = visibleCodes.map(code => {
      const course = courses.get(code);
      if (course) return P.project(course,state.records,now);
      const scheduled = events.filter(slot => slot.code === code);
      const upcoming = scheduled.filter(slot => !slot.confirmed && slot.timing === 'upcoming');
      return {course:{code}, stats:null, last:scheduled.at(-1) || null, upcoming,
        available:upcoming.reduce((sum,slot) => sum + C.minutes(slot.end) - C.minutes(slot.start),0)};
    });
    const next = events.filter(slot => slot.timing !== 'past');
    const missed = events.filter(slot => slot.timing === 'past' && !slot.confirmed);
    const milestones = plans.flatMap(plan => plan.milestone ? [plan.milestone.slot] : []);
    const milestoneKeys = new Set(milestones.map(slot => slot.code + '|' + slot.date + '|' + slot.start));
    return `<div class="planner">
      <div class="page-heading">
        <div>
          <h1>课表与达标日期</h1>
          <p>第 ${P.range.firstWeek}–${P.range.lastWeek} 周 · ${shortDate(P.range.first)}至 ${shortDate(P.range.last)} · 香港时间</p>
        </div>
        <label class="planner-filter">按课程查看
          <select id="planner-filter">
            <option value="">全部课程</option>
            ${codes.map(code => {
              const course = courses.get(code);
              return `<option value="${escape(code)}"${selectedCode === code ? ' selected' : ''}>${escape(code)}${course?.name ? ' · ' + escape(course.name) : ''}</option>`;
            }).join('')}
          </select>
        </label>
      </div>
      <p class="planner-method">按已登记的出席记录和截图中的未来排课估算。预计达标时间用于规划，建议整堂出席。已过去但没有记录的课可在下方核对。</p>
      <div class="planner-layout">
        <section aria-labelledby="planner-goal-heading">
          <h2 id="planner-goal-heading">每科还要上到哪一天</h2>
          <div class="planner-courses">${plans.map(coursePanel).join('') || '<p class="panel">暂无这门课的课表。</p>'}</div>
        </section>
        <section aria-labelledby="planner-next-heading">
          <div class="planner-section-heading"><h2 id="planner-next-heading">接下来上课</h2><span>${next.length} 堂</span></div>
          <div class="planner-days">
            ${next.length ? daysMarkup(next,milestoneKeys) : '<p class="panel empty">截图范围内暂无接下来的课堂。</p>'}
            ${missed.length ? `<details class="panel planner-history">
              <summary>过去待核对的课堂 · ${missed.length} 堂</summary>
              <p>这些课暂无对应的已确认考勤。补齐记录后，系统会重算达标日期。</p>
              <a class="text-link planner-link" href="#records">打开课堂记录</a>
              ${daysMarkup(missed,milestoneKeys,true)}
            </details>` : ''}
          </div>
        </section>
      </div>
    </div>`;
  }
  globalThis.AttendancePlannerView = {page,card};
})(globalThis.AttendancePlanner,globalThis.AttendanceCore);
