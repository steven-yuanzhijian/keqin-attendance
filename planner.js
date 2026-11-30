(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
  else root.AttendancePlanner = factory(root.AttendanceCore);
})(globalThis, function (C) {
  'use strict';

  const range = Object.freeze({first:'2026-11-15', last:'2026-12-12', firstWeek:12, lastWeek:15});
  const templates = [
    [0, 'BUS3011',  '09:30', '11:30', 'HW-042', '讲课'],
    [0, 'BMT4204K', '11:30', '13:30', 'HW-042', '讲课'],
    [0, 'BUS4016K', '14:30', '15:30', 'HW-276', '工作坊'],
    [0, 'LAN3144A', '15:30', '17:30', 'HW-266', '辅导课', 13],
    [1, 'BUS3015K', '09:30', '11:30', 'HW-415', '辅导课'],
    [1, 'BUS3011',  '11:30', '13:30', 'HW-265', '辅导课'],
    [1, 'BMT4207K', '15:30', '16:30', 'HW-042', '讲课'],
    [2, 'BMT4204K', '11:30', '12:30', 'HW-053', '辅导课'],
    [3, 'BMT4207K', '09:30', '11:30', 'HW-276', '工作坊'],
    [3, 'ITE3008',  '11:30', '13:30', 'HW-276', '工作坊'],
    [3, 'LAN3107',  '15:30', '17:30', 'HW-315', '辅导课'],
    [4, 'BUS4016K', '09:30', '11:30', 'HW-042', '讲课'],
    [4, 'BUS3015K', '11:30', '13:30', 'HW-042', '讲课'],
  ];

  const firstSunday = Date.parse(range.first + 'T00:00:00Z');
  const slots = Object.freeze(Array.from({length:range.lastWeek-range.firstWeek+1}, (_, index) => {
    const week = range.firstWeek + index;
    return templates.filter(template => !template[6] || week <= template[6])
      .map(([day, code, start, end, room, type]) => {
        const date = new Date(firstSunday + (index * 7 + day + 1) * 86400000).toISOString().slice(0,10);
        return Object.freeze({code,date,start,end,room,type,week});
      });
  }).flat());

  const hk = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Asia/Hong_Kong', year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  });
  function localNow(date = new Date()) {
    const parts = Object.fromEntries(hk.formatToParts(date).map(({type,value}) => [type,value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  }
  function duration(slot) { return C.minutes(slot.end) - C.minutes(slot.start); }
  function clock(minutes) {
    return String(Math.floor(minutes/60)).padStart(2,'0') + ':' + String(minutes%60).padStart(2,'0');
  }
  function events(records, now = localNow(), selected = slots) {
    const byDay = new Map();
    for (const record of records) {
      if (record.status === 'Pending') continue;
      const key = record.code + '|' + record.date;
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push([C.minutes(record.start), C.minutes(record.end)]);
    }
    return selected.map(slot => {
      const start = C.minutes(slot.start);
      const end = C.minutes(slot.end);
      const courses = byDay.get(slot.code + '|' + slot.date) || [];
      const confirmed = courses.some(([begins, finishes]) => begins < end && finishes > start);
      const timing = slot.date + 'T' + slot.start >= now ? 'upcoming'
        : slot.date + 'T' + slot.end > now ? 'ongoing' : 'past';
      return {...slot, timing, confirmed};
    });
  }
  function project(course, records, now = localNow()) {
    const stats = C.calculate(course, records);
    const selected = slots.filter(slot => slot.code === course.code);
    const scheduled = events(records.filter(record => record.code === course.code), now, selected);
    const upcoming = scheduled.filter(slot => !slot.confirmed && slot.timing === 'upcoming');
    const unconfirmed = scheduled.filter(slot => !slot.confirmed && slot.timing !== 'upcoming');
    const available = upcoming.reduce((total, slot) => total + duration(slot), 0);
    const countedMinutes = Math.min(available, Math.max(0, stats.remaining));

    let milestone = null;
    if (stats.need > 0 && stats.need <= countedMinutes) {
      let minutes = stats.need;
      for (const [index, slot] of upcoming.entries()) {
        if (minutes <= duration(slot)) {
          milestone = {slot,end:clock(C.minutes(slot.start)+minutes),minutes,classes:index+1};
          break;
        }
        minutes -= duration(slot);
      }
    }
    return {
      course, stats, upcoming, unconfirmed, available, countedMinutes, milestone,
      last:selected.at(-1) || null,
      scheduleMismatch:available > Math.max(0, stats.remaining),
    };
  }
  return {slots, range, localNow, events, project};
});
