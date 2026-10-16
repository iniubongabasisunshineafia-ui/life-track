const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

afterAll(async () => { await prisma.$disconnect(); });

const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
const settle = () => new Promise((r) => setTimeout(r, 80));
const binary = (res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };

async function userWithReport(email, profile = {}) {
  const a = request.agent(app);
  await a.post('/api/v1/auth/register').send({ email, password: 'password123', fullName: profile.fullName || 'Pdf Tester' });
  await a.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 72 });
  await a.post('/api/v1/readings').send({ metricType: 'BLOOD_PRESSURE', value: 150, value2: 95 });
  const rep = await a.post('/api/v1/reports').send({ from: iso(7), to: iso(0), metrics: ['HEART_RATE', 'BLOOD_PRESSURE', 'SPO2'], notes: profile.notes });
  return { a, id: rep.body.report.id };
}

describe('GET /reports/:id/pdf', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/v1/reports/1/pdf')).status).toBe(401);
  });

  it('returns a real PDF file with a safe download name', async () => {
    const { a, id } = await userWithReport('pdf1@example.com');
    const res = await a.get(`/api/v1/reports/${id}/pdf?tz=Africa/Lagos`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="life-track-report-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.pdf"$/);
    expect(res.body.slice(0, 5).toString()).toBe('%PDF-');
    expect(res.body.length).toBeGreaterThan(1000);
  });

  it('does not crash on names and notes the standard PDF fonts cannot draw', async () => {
    const { a, id } = await userWithReport('pdf2@example.com', { fullName: 'Adébáyọ̀ Ṣẹ́gun', notes: 'Felt dizzy 😀 after training\nsecond line' });
    const res = await a.get(`/api/v1/reports/${id}/pdf`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.body.slice(0, 5).toString()).toBe('%PDF-');
  });

  it('survives a nonsense time zone by falling back to UTC', async () => {
    const { a, id } = await userWithReport('pdf3@example.com');
    const res = await a.get(`/api/v1/reports/${id}/pdf?tz=${encodeURIComponent('<script>')}`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
  });

  it("never gives one person another person's report", async () => {
    const { id } = await userWithReport('pdf4@example.com');
    const other = request.agent(app);
    await other.post('/api/v1/auth/register').send({ email: 'pdf5@example.com', password: 'password123', fullName: 'Someone Else' });
    expect((await other.get(`/api/v1/reports/${id}/pdf`)).status).toBe(404);
  });

  it('404s for a report that does not exist or a bad id', async () => {
    const { a } = await userWithReport('pdf6@example.com');
    expect((await a.get('/api/v1/reports/999999/pdf')).status).toBe(404);
    expect((await a.get('/api/v1/reports/abc/pdf')).status).toBe(404);
  });

  it('is recorded in the activity list', async () => {
    const { a, id } = await userWithReport('pdf7@example.com');
    await a.get(`/api/v1/reports/${id}/pdf`).buffer(true).parse(binary);
    await settle();
    const events = (await a.get('/api/v1/activity')).body.activity.map((x) => x.event);
    expect(events).toContain('REPORT_PDF');
  });
});
