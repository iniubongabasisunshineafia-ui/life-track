const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
let agent, other, ids = [];

const add = async (body) => (await agent.post('/api/v1/readings').send(body)).body.reading;

beforeAll(async () => {
  agent = request.agent(app);
  other = request.agent(app);
  await agent.post('/api/v1/auth/register').send({ email: 'hist@example.com', password: 'password123', fullName: 'Hist User' });
  await other.post('/api/v1/auth/register').send({ email: 'intruder@example.com', password: 'password123', fullName: 'Not Yours' });
  // 5 heart rates across 5 days (one elevated), 1 oxygen with a formula-looking note
  for (const [i, v] of [[1, 70], [2, 72], [3, 110], [4, 68], [5, 75]]) {
    ids.push((await add({ metricType: 'HEART_RATE', value: v, recordedAt: day(i) })).id);
  }
  await add({ metricType: 'SPO2', value: 97, note: '=HYPERLINK("http://x")', recordedAt: day(1) });
});
afterAll(async () => { await prisma.$disconnect(); });

describe('list', () => {
  it('filters by metric and status, newest first', async () => {
    const all = await agent.get('/api/v1/readings?metric=HEART_RATE');
    expect(all.body.total).toBe(5);
    expect(all.body.readings[0].value).toBe(70);
    const flagged = await agent.get('/api/v1/readings?status=ELEVATED');
    expect(flagged.body.total).toBe(1);
    expect(flagged.body.readings[0].value).toBe(110);
  });

  it('paginates', async () => {
    const p2 = await agent.get('/api/v1/readings?metric=HEART_RATE&pageSize=2&page=2');
    expect(p2.body.readings).toHaveLength(2);
    expect(p2.body.total).toBe(5);
  });

  it('filters by date range and rejects bad input', async () => {
    const from = day(2.5).slice(0, 10), to = day(0).slice(0, 10);
    const res = await agent.get(`/api/v1/readings?metric=HEART_RATE&from=${from}&to=${to}`);
    expect(res.body.total).toBeLessThan(5);
    expect((await agent.get('/api/v1/readings?metric=MOOD')).status).toBe(422);
    expect((await agent.get('/api/v1/readings?from=banana')).status).toBe(422);
  });
});

describe('edit, delete, restore', () => {
  it('edit reclassifies and writes an audit row', async () => {
    const res = await agent.patch(`/api/v1/readings/${ids[2]}`).send({ value: 80 });
    expect(res.status).toBe(200);
    expect(res.body.reading.status).toBe('NORMAL');
    const audits = await prisma.readingAudit.findMany({ where: { readingId: ids[2] } });
    expect(audits).toHaveLength(1);
    expect(audits[0].oldValue).toBe(110);
    expect(audits[0].newValue).toBe(80);
  });

  it('edit enforces limits', async () => {
    const res = await agent.patch(`/api/v1/readings/${ids[0]}`).send({ value: 999 });
    expect(res.status).toBe(422);
  });

  it('soft delete hides it, trash shows it, restore brings it back', async () => {
    expect((await agent.delete(`/api/v1/readings/${ids[0]}`)).status).toBe(204);
    expect((await agent.get('/api/v1/readings?metric=HEART_RATE')).body.total).toBe(4);
    expect((await agent.get('/api/v1/readings?deleted=1')).body.total).toBe(1);
    expect((await agent.delete(`/api/v1/readings/${ids[0]}`)).status).toBe(404); // already deleted
    expect((await agent.post(`/api/v1/readings/${ids[0]}/restore`)).status).toBe(200);
    expect((await agent.get('/api/v1/readings?metric=HEART_RATE')).body.total).toBe(5);
  });

  it("other users can't touch your readings", async () => {
    expect((await other.patch(`/api/v1/readings/${ids[1]}`).send({ value: 60 })).status).toBe(404);
    expect((await other.delete(`/api/v1/readings/${ids[1]}`)).status).toBe(404);
    expect((await other.get('/api/v1/readings')).body.total).toBe(0);
  });
});

describe('export', () => {
  it('csv has a header, one row per reading, and neutralises formulas', async () => {
    const res = await agent.get('/api/v1/readings/export?format=csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    const lines = res.text.split('\n');
    expect(lines[0]).toBe('recordedAt,metric,value,value2,unit,status,source,note');
    expect(lines).toHaveLength(7);
    expect(res.text).toContain(`'=HYPERLINK`);
  });

  it('json respects filters', async () => {
    const res = await agent.get('/api/v1/readings/export?format=json&metric=SPO2');
    expect(res.body.count).toBe(1);
    expect((await agent.get('/api/v1/readings/export?format=xml')).status).toBe(422);
  });
});

describe('stats', () => {
  it('week gives daily averages plus KPIs', async () => {
    const res = await agent.get('/api/v1/readings/stats?metric=HEART_RATE&range=week&tz=-60');
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('daily');
    expect(res.body.points.length).toBeGreaterThanOrEqual(4);
    expect(res.body.kpis.count).toBeGreaterThanOrEqual(4);
    expect(['up', 'down', 'flat']).toContain(res.body.kpis.trend);
  });

  it('day gives raw points, empty range gives count 0', async () => {
    const day1 = await agent.get('/api/v1/readings/stats?metric=HEART_RATE&range=day');
    expect(day1.body.mode).toBe('raw');
    expect(day1.body.kpis.count).toBe(0);
  });

  it('custom range needs both dates in order', async () => {
    expect((await agent.get('/api/v1/readings/stats?metric=HEART_RATE&from=2026-01-01')).status).toBe(422);
    expect((await agent.get('/api/v1/readings/stats?metric=HEART_RATE&from=2026-02-01&to=2026-01-01')).status).toBe(422);
    expect((await agent.get('/api/v1/readings/stats?metric=HEART_RATE&from=2026-01-01&to=2026-12-31')).status).toBe(200);
  });
});
