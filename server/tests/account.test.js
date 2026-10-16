const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

afterAll(async () => { await prisma.$disconnect(); });

// audit events are written fire-and-forget, so give them a moment to land
const settle = () => new Promise((r) => setTimeout(r, 80));

async function newUser(email, password = 'password123') {
  const a = request.agent(app);
  await a.post('/api/v1/auth/register').send({ email, password, fullName: 'Account Tester' });
  return a;
}

describe('GET /account/export (download my data)', () => {
  it('requires login', async () => {
    expect((await request(app).get('/api/v1/account/export')).status).toBe(401);
  });

  it('returns everything as a file, and never the password hash', async () => {
    const a = await newUser('export1@example.com');
    await a.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 70 });
    await a.post('/api/v1/contacts').send({ name: 'Mum', relationship: 'Parent', phone: '+2348000000009', email: '', priority: 1 });

    const res = await a.get('/api/v1/account/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="life-track-my-data-\d{4}-\d{2}-\d{2}\.json"/);

    const data = JSON.parse(res.text);
    expect(data.account.email).toBe('export1@example.com');
    expect(data.profile.fullName).toBe('Account Tester');
    expect(data.readings).toHaveLength(1);
    expect(data.contacts[0].name).toBe('Mum');
    expect(res.text).not.toMatch(/passwordHash|\$2[aby]\$/);
  });

  it("does not include another user's data", async () => {
    const a = await newUser('export2@example.com');
    const b = await newUser('export3@example.com');
    await b.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 99 });
    const data = JSON.parse((await a.get('/api/v1/account/export')).text);
    expect(data.readings).toHaveLength(0);
  });

  it('is recorded in the activity list', async () => {
    const a = await newUser('export4@example.com');
    await a.get('/api/v1/account/export');
    await settle();
    const events = (await a.get('/api/v1/activity')).body.activity.map((x) => x.event);
    expect(events).toContain('DATA_EXPORT');
  });
});

describe('POST /account/password', () => {
  it('requires login', async () => {
    const res = await request(app).post('/api/v1/account/password').send({ currentPassword: 'a', newPassword: 'password456' });
    expect(res.status).toBe(401);
  });

  it('rejects a wrong current password with 403 (not 401, which would log the user out)', async () => {
    const a = await newUser('pw1@example.com');
    const res = await a.post('/api/v1/account/password').send({ currentPassword: 'wrongpassword', newPassword: 'newpassword456' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('WRONG_PASSWORD');
    expect((await a.get('/api/v1/auth/me')).status).toBe(200); // still logged in
  });

  it('rejects a too-short new password', async () => {
    const a = await newUser('pw2@example.com');
    const res = await a.post('/api/v1/account/password').send({ currentPassword: 'password123', newPassword: 'short' });
    expect(res.status).toBe(422);
  });

  it('rejects reusing the same password', async () => {
    const a = await newUser('pw3@example.com');
    const res = await a.post('/api/v1/account/password').send({ currentPassword: 'password123', newPassword: 'password123' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('SAME_PASSWORD');
  });

  it('changes the password, keeps this device logged in, and logs other devices out', async () => {
    const phone = await newUser('pw4@example.com');
    const laptop = request.agent(app);
    await laptop.post('/api/v1/auth/login').send({ email: 'pw4@example.com', password: 'password123' });
    expect((await laptop.get('/api/v1/auth/me')).status).toBe(200);

    const res = await phone.post('/api/v1/account/password').send({ currentPassword: 'password123', newPassword: 'newpassword456' });
    expect(res.status).toBe(200);

    expect((await phone.get('/api/v1/auth/me')).status).toBe(200);   // the device that changed it
    expect((await laptop.get('/api/v1/auth/me')).status).toBe(401);  // the other device

    const oldLogin = await request(app).post('/api/v1/auth/login').send({ email: 'pw4@example.com', password: 'password123' });
    expect(oldLogin.status).toBe(401);
    const newLogin = await request(app).post('/api/v1/auth/login').send({ email: 'pw4@example.com', password: 'newpassword456' });
    expect(newLogin.status).toBe(200);
  });

  it('is not available to demo accounts', async () => {
    const d = request.agent(app);
    await d.post('/api/v1/auth/demo');
    const res = await d.post('/api/v1/account/password').send({ currentPassword: 'x', newPassword: 'newpassword456' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DEMO_ACCOUNT');
  });
});

describe('POST /account/delete', () => {
  it('requires login', async () => {
    expect((await request(app).post('/api/v1/account/delete').send({ confirm: 'DELETE' })).status).toBe(401);
  });

  it('needs the word DELETE', async () => {
    const a = await newUser('del1@example.com');
    const res = await a.post('/api/v1/account/delete').send({ password: 'password123', confirm: 'delete' });
    expect(res.status).toBe(422);
    expect((await a.get('/api/v1/auth/me')).status).toBe(200); // nothing happened
  });

  it('needs the password', async () => {
    const a = await newUser('del2@example.com');
    const res = await a.post('/api/v1/account/delete').send({ confirm: 'DELETE' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PASSWORD_REQUIRED');
  });

  it('rejects a wrong password and keeps the account', async () => {
    const a = await newUser('del3@example.com');
    const res = await a.post('/api/v1/account/delete').send({ password: 'wrongpassword', confirm: 'DELETE' });
    expect(res.status).toBe(403);
    expect((await a.get('/api/v1/auth/me')).status).toBe(200);
  });

  it('erases the account and every row that belongs to it, and nobody else\'s', async () => {
    const a = await newUser('del4@example.com');
    const other = await newUser('del5@example.com');
    await other.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 80 });

    const r = await a.post('/api/v1/readings').send({ metricType: 'HEART_RATE', value: 70 });
    await a.patch(`/api/v1/readings/${r.body.reading.id}`).send({ value: 71 }); // creates an edit-history row
    await a.post('/api/v1/contacts').send({ name: 'Mum', relationship: 'Parent', phone: '+2348000000009', email: '', priority: 1 });
    const iso = (daysAgo) => new Date(Date.now() - daysAgo * 864e5).toISOString().slice(0, 10);
    await a.post('/api/v1/reports').send({ from: iso(30), to: iso(0), metrics: ['HEART_RATE'] });
    await settle();

    const user = await prisma.user.findUnique({ where: { email: 'del4@example.com' } });
    const res = await a.post('/api/v1/account/delete').send({ password: 'password123', confirm: 'DELETE' });
    expect(res.status).toBe(204);

    const count = async (model) => prisma[model].count({ where: { userId: user.id } });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toBeNull();
    for (const model of ['profile', 'reading', 'contact', 'alert', 'report', 'auditLog']) {
      expect(await count(model)).toBe(0);
    }
    expect(await prisma.readingAudit.count({ where: { readingId: r.body.reading.id } })).toBe(0);

    // the session is gone and the login no longer works
    expect((await a.get('/api/v1/auth/me')).status).toBe(401);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'del4@example.com', password: 'password123' });
    expect(login.status).toBe(401);

    // the other person is untouched
    expect((await other.get('/api/v1/auth/me')).status).toBe(200);
    expect((await other.get('/api/v1/readings')).body.readings).toHaveLength(1);
  });

  it('lets a demo account delete itself with just DELETE (it has no password)', async () => {
    const d = request.agent(app);
    await d.post('/api/v1/auth/demo');
    const res = await d.post('/api/v1/account/delete').send({ confirm: 'DELETE' });
    expect(res.status).toBe(204);
    expect((await d.get('/api/v1/auth/me')).status).toBe(401);
  });
});
