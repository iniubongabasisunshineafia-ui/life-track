const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

const mkAgent = async (email, fullName) => {
  const a = request.agent(app);
  await a.post('/api/v1/auth/register').send({ email, password: 'password123', fullName });
  return a;
};
const contact = (n) => ({ name: `Person ${n}`, relationship: 'Friend', phone: `+23480000000${n}`, email: '', priority: 1 });
const day = (n) => new Date(Date.now() - n * 864e5).toISOString();
const iso = (n) => day(n).slice(0, 10);

afterAll(async () => { await prisma.$disconnect(); });

describe('contacts', () => {
  let a, b, firstId;
  beforeAll(async () => { a = await mkAgent('c1@example.com', 'Contact One'); b = await mkAgent('c2@example.com', 'Contact Two'); });

  it('creates up to 5, then refuses the 6th', async () => {
    for (let i = 1; i <= 5; i++) {
      const res = await a.post('/api/v1/contacts').send(contact(i));
      expect(res.status).toBe(201);
      if (i === 1) firstId = res.body.contact.id;
    }
    const sixth = await a.post('/api/v1/contacts').send(contact(6));
    expect(sixth.status).toBe(409);
    expect(sixth.body.error.code).toBe('LIMIT_REACHED');
  });

  it('validates phone and name', async () => {
    const res = await b.post('/api/v1/contacts').send({ name: '', phone: 'abc', priority: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error.details.map((d) => d.field).sort()).toEqual(['name', 'phone']);
  });

  it('edits, lists and deletes; other users get 404', async () => {
    const edit = await a.put(`/api/v1/contacts/${firstId}`).send({ ...contact(1), name: 'Renamed', priority: 2 });
    expect(edit.body.contact.name).toBe('Renamed');
    expect((await b.put(`/api/v1/contacts/${firstId}`).send(contact(1))).status).toBe(404);
    expect((await b.delete(`/api/v1/contacts/${firstId}`)).status).toBe(404);
    expect((await a.delete(`/api/v1/contacts/${firstId}`)).status).toBe(204);
    expect((await a.get('/api/v1/contacts')).body.contacts).toHaveLength(4);
  });
});

describe('SOS', () => {
  let a;
  beforeAll(async () => { a = await mkAgent('sos@example.com', 'Ada Okafor'); });

  it('refuses when there are no contacts', async () => {
    const res = await a.post('/api/v1/alerts/sos').send({});
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NO_CONTACTS');
  });

  it('stores a simulated alert with vitals, recipients and location, then enforces cooldown', async () => {
    await a.post('/api/v1/contacts').send(contact(1));
    await a.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 130 });
    const res = await a.post('/api/v1/alerts/sos').send({ latitude: 9.0765, longitude: 7.3986 });
    expect(res.status).toBe(201);
    const al = res.body.alert;
    expect(al.status).toBe('SENT_MOCK');
    expect(al.message).toContain('Ada Okafor');
    expect(al.message).toContain('Heart rate 130 bpm');
    expect(al.message).toContain('9.0765,7.3986');
    expect(al.recipients).toHaveLength(1);

    const again = await a.post('/api/v1/alerts/sos').send({});
    expect(again.status).toBe(429);
    expect(again.body.error.code).toBe('COOLDOWN');
    expect(again.body.error.details.retryAfterSeconds).toBeGreaterThan(0);

    const list = await a.get('/api/v1/alerts');
    expect(list.body.alerts).toHaveLength(1);
  });

  it('rejects impossible coordinates', async () => {
    expect((await a.post('/api/v1/alerts/sos').send({ latitude: 400, longitude: 0 })).status).toBe(422);
  });
});

describe('profile and reports', () => {
  let a, b;
  beforeAll(async () => {
    a = await mkAgent('rep@example.com', 'Report Person');
    b = await mkAgent('rep2@example.com', 'Someone Else');
    for (const [i, v] of [[1, 70], [2, 72], [3, 135], [4, 68]]) await a.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: v, recordedAt: day(i) });
    await a.post('/api/v1/readings').send({ metricType: 'BLOOD_PRESSURE', value: 118, value2: 76, recordedAt: day(1) });
  });

  it('saves profile details', async () => {
    const res = await a.put('/api/v1/profile').send({ fullName: 'Report Person', dob: '2000-01-01', allergies: 'Peanuts', heightCm: 170, sex: '' });
    expect(res.status).toBe(200);
    expect((await a.get('/api/v1/profile')).body.profile.allergies).toBe('Peanuts');
    expect((await a.put('/api/v1/profile').send({ fullName: 'R', heightCm: 5000 })).status).toBe(422);
  });

  it('builds a report with stats, flagged readings, patient info and notes', async () => {
    const res = await a.post('/api/v1/reports').send({ from: iso(10), to: iso(0), metrics: ['HEART_RATE', 'BLOOD_PRESSURE', 'SPO2'], notes: 'Felt dizzy on Friday' });
    expect(res.status).toBe(201);
    const s = res.body.report.summary;
    const hr = s.metrics.find((m) => m.metric === 'HEART_RATE');
    expect(hr.count).toBe(4);
    expect(hr.max).toBe(135);
    expect(hr.flagged).toBe(1);
    expect(s.metrics.find((m) => m.metric === 'BLOOD_PRESSURE').avg2).toBe(76);
    expect(s.metrics.find((m) => m.metric === 'SPO2').count).toBe(0);
    expect(s.flagged).toHaveLength(1);
    expect(s.patient.allergies).toBe('Peanuts');
    expect(s.patient.age).toBeGreaterThan(20);
    expect(s.autoNotes).toHaveLength(3);
    expect(s.autoNotes[2]).toMatch(/No oxygen saturation readings/);
    expect(s.patientNotes).toBe('Felt dizzy on Friday');
  });

  it('validates input', async () => {
    expect((await a.post('/api/v1/reports').send({ from: iso(0), to: iso(5), metrics: ['SPO2'] })).status).toBe(422);
    expect((await a.post('/api/v1/reports').send({ from: iso(10), to: iso(0), metrics: [] })).status).toBe(422);
    expect((await a.post('/api/v1/reports').send({ from: '2020-01-01', to: iso(0), metrics: ['SPO2'] })).status).toBe(422);
  });

  it('lists and reopens saved reports, only for the owner', async () => {
    const list = await a.get('/api/v1/reports');
    expect(list.body.reports.length).toBeGreaterThanOrEqual(1);
    const id = list.body.reports[0].id;
    expect((await a.get(`/api/v1/reports/${id}`)).body.report.summary.patient.fullName).toBe('Report Person');
    expect((await b.get(`/api/v1/reports/${id}`)).status).toBe(404);
    expect((await b.get('/api/v1/reports')).body.reports).toHaveLength(0);
  });
});
