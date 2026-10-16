const { LIMITS, classify } = require('./classifier');

const LABEL = { HEART_RATE: 'Heart rate', BLOOD_PRESSURE: 'Blood pressure', SPO2: 'Oxygen saturation', TEMPERATURE: 'Temperature', WEIGHT: 'Weight' };
const r1 = (n) => Math.round(n * 10) / 10;
const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;

function summarize(type, rows) {
  const base = { metric: type, label: LABEL[type], unit: LIMITS[type].unit, count: rows.length };
  if (!rows.length) return base;
  const isBP = type === 'BLOOD_PRESSURE';
  const v = rows.map((r) => r.value), n = v.length, third = Math.max(1, Math.floor(n / 3));
  const a = avg(v), a2 = isBP ? avg(rows.map((r) => r.value2)) : null;
  const diff = (avg(v.slice(-third)) - avg(v.slice(0, third))) / avg(v.slice(0, third));
  const last = rows[n - 1];
  return {
    ...base, avg: r1(a), avg2: a2 == null ? null : r1(a2), min: Math.min(...v), max: Math.max(...v),
    latest: { value: last.value, value2: last.value2, status: last.status, recordedAt: last.recordedAt },
    flagged: rows.filter((r) => r.status !== 'NORMAL').length,
    avgStatus: classify(type, a, a2),
    trend: n < 3 ? 'flat' : diff > 0.02 ? 'up' : diff < -0.02 ? 'down' : 'flat',
  };
}

// plain rule-based sentences. Facts about the numbers only, no diagnosis.
function autoNote(s) {
  if (!s.count) return `No ${s.label.toLowerCase()} readings were recorded in this period.`;
  const avgTxt = s.avg2 != null ? `${s.avg}/${s.avg2}` : s.avg;
  const range = s.avg2 != null ? `systolic range ${s.min} to ${s.max}` : `range ${s.min} to ${s.max}`;
  let t = `${s.label}: average ${avgTxt} ${s.unit} across ${s.count} readings (${range}), ${s.avgStatus === 'NORMAL' ? 'within the usual range' : 'outside the usual range'}. ${s.flagged} of ${s.count} readings were flagged.`;
  if (s.trend !== 'flat') t += ` Values trended ${s.trend === 'up' ? 'upward' : 'downward'} over the period.`;
  return t;
}

module.exports = { summarize, autoNote, LABEL };
