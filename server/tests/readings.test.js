const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

let agent;

beforeAll(async () => {
  agent = request.agent(app);
  await agent.post('/api/v1/auth/register').send({ email: 'reader@example.com', password: 'password123', fullName: 'Reader One' });
});
afterAll(async () => { await prisma.$disconnect(); });

describe('POST /readings', () => {
  it('requires login', async () => {
    const res = await request(app).post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 70 });
    expect(res.status).toBe(401);
  });

  it('saves a normal heart rate with unit and status', async () => {
    const res = await agent.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 72 });
    expect(res.status).toBe(201);
    expect(res.body.reading.unit).toBe('bpm');
    expect(res.body.reading.status).toBe('NORMAL');
  });

  it('flags a critical oxygen level', async () => {
    const res = await agent.post('/api/v1/readings').send({ metricType: 'SPO2', value: 85, source: 'SIMULATED' });
    expect(res.status).toBe(201);
    expect(res.body.reading.status).toBe('CRITICAL');
  });

  it('rejects impossible values', async () => {
    const res = await agent.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 500 });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].field).toBe('value');
  });

  it('requires diastolic for blood pressure and checks sys > dia', async () => {
    const missing = await agent.post('/api/v1/readings').send({ metricType: 'BLOOD_PRESSURE', value: 120 });
    expect(missing.status).toBe(422);
    const swapped = await agent.post('/api/v1/readings').send({ metricType: 'BLOOD_PRESSURE', value: 80, value2: 120 });
    expect(swapped.status).toBe(422);
    const ok = await agent.post('/api/v1/readings').send({ metricType: 'BLOOD_PRESSURE', value: 120, value2: 80 });
    expect(ok.status).toBe(201);
    expect(ok.body.reading.value2).toBe(80);
  });

  it('rejects an unknown metric', async () => {
    const res = await agent.post('/api/v1/readings').send({ metricType: 'MOOD', value: 5 });
    expect(res.status).toBe(422);
  });
});

describe('GET /readings/latest', () => {
  it('returns the newest reading per metric, null when none', async () => {
    const res = await agent.get('/api/v1/readings/latest');
    expect(res.status).toBe(200);
    expect(res.body.latest.HEART_RATE.value).toBe(72);
    expect(res.body.latest.WEIGHT).toBeNull();
  });
});
