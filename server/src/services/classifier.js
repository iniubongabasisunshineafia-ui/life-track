// Hard limits: anything outside is rejected as impossible input.
// Normal / elevated ranges are simplified for a student project, NOT medical advice.
const LIMITS = {
  HEART_RATE: { unit: 'bpm', min: 30, max: 220 },
  BLOOD_PRESSURE: { unit: 'mmHg', min: 70, max: 250, min2: 40, max2: 150 },
  SPO2: { unit: '%', min: 70, max: 100 },
  TEMPERATURE: { unit: '°C', min: 32, max: 43 },
  WEIGHT: { unit: 'kg', min: 2, max: 500 },
};

function classify(type, value, value2) {
  switch (type) {
    case 'HEART_RATE':
      if (value < 40 || value > 130) return 'CRITICAL';
      if (value < 60 || value > 100) return 'ELEVATED';
      return 'NORMAL';
    case 'BLOOD_PRESSURE':
      if (value >= 180 || value2 >= 120 || value < 90 || value2 < 50) return 'CRITICAL';
      if (value >= 130 || value2 >= 80) return 'ELEVATED';
      return 'NORMAL';
    case 'SPO2':
      if (value < 90) return 'CRITICAL';
      if (value < 95) return 'ELEVATED';
      return 'NORMAL';
    case 'TEMPERATURE':
      if (value >= 39.5 || value < 35) return 'CRITICAL';
      if (value >= 37.6 || value < 36) return 'ELEVATED';
      return 'NORMAL';
    default:
      return 'NORMAL';
  }
}

module.exports = { LIMITS, classify };
