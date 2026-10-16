const prisma = require('../db');
const { LIMITS, classify } = require('./classifier');

const rand = (min, max) => Math.random() * (max - min) + min;
const round = (n, d = 0) => Number(n.toFixed(d));

// Builds ~30 days of believable readings: 2-3 heart rate/BP/SpO2 per day, temp + weight daily.
function buildReadings(userId, days = 30) {
  const rows = [];
  const now = Date.now();
  let weight = rand(66, 74);

  for (let d = days; d >= 0; d--) {
    const base = now - d * 24 * 60 * 60 * 1000;
    const at = (hour) => new Date(new Date(base).setHours(hour, Math.floor(rand(0, 59)), 0, 0));

    for (const hour of [8, 14, 21]) {
      const hr = round(rand(62, 92) + (d % 9 === 0 ? 20 : 0)); // an occasional spike
      rows.push(mk(userId, 'HEART_RATE', hr, null, at(hour)));
    }
    for (const hour of [8, 20]) {
      const sys = round(rand(110, 138));
      const dia = round(rand(70, 88));
      rows.push(mk(userId, 'BLOOD_PRESSURE', sys, dia, at(hour)));
    }
    rows.push(mk(userId, 'SPO2', round(rand(95, 99.5)), null, at(9)));
    rows.push(mk(userId, 'TEMPERATURE', round(rand(36.3, 37.2), 1), null, at(9)));
    weight += rand(-0.25, 0.2);
    rows.push(mk(userId, 'WEIGHT', round(weight, 1), null, at(7)));
  }
  return rows;
}

function mk(userId, metricType, value, value2, recordedAt) {
  return {
    userId,
    metricType,
    value,
    value2,
    unit: LIMITS[metricType].unit,
    status: classify(metricType, value, value2),
    source: 'MANUAL',
    recordedAt,
  };
}

async function seedReadings(userId, days = 30) {
  await prisma.reading.createMany({ data: buildReadings(userId, days) });
}

module.exports = { seedReadings, buildReadings };
