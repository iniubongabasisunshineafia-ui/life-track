const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

afterAll(async () => { await prisma.$disconnect(); });

// audit events are written fire-and-forget, so give them a moment to land before reading them back
const settle = () => new Promise((r) => setTimeout(r, 80));

const mkAgent = async (email) => {
  const a = request.agent(app);
  await a.post('/api/v1/auth/register').send({ email, password: 'password123', fullName: 'Harden Test' });
  return a;
};

describe('API hardening', () => {
  it('never lets health data be cached', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rejects state-changing requests from a foreign Origin', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@example.com', password: 'password123' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BAD_ORIGIN');
  });

  it('rejects the opaque "null" Origin', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', 'null').send({ email: 'a@example.com', password: 'x' });
    expect(res.status).toBe(403);
  });

  it('allows a same-origin request', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Host', 'lifetrack.test')
      .set('Origin', 'http://lifetrack.test')
      .send({ email: 'nobody@example.com', password: 'password123' });
    expect(res.status).toBe(401); // got past the origin check and failed on credentials
  });

  it('does not apply the origin check to GET', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://evil.example');
    expect(res.status).toBe(200);
  });

  it('returns 413 JSON for an oversized body', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'a@example.com', password: 'x'.repeat(200 * 1024) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('activity (audit trail the user can read)', () => {
  it('requires login', async () => {
    const res = await request(app).get('/api/v1/activity');
    expect(res.status).toBe(401);
  });

  it('lists the signed-in user\'s own events, newest first, and nobody else\'s', async () => {
    const a = await mkAgent('act1@example.com');
    const b = await mkAgent('act2@example.com');
    await a.post('/api/v1/auth/login').send({ email: 'act1@example.com', password: 'password123' });

    await settle();
    const res = await a.get('/api/v1/activity');
    expect(res.status).toBe(200);
    const events = res.body.activity.map((x) => x.event);
    expect(events).toEqual(expect.arrayContaining(['REGISTER', 'LOGIN']));
    expect(events[0]).toBe('LOGIN');

    await settle();
    const other = await b.get('/api/v1/activity');
    expect(other.body.activity.map((x) => x.event)).toEqual(['REGISTER']);
  });

  it('records an export', async () => {
    const a = await mkAgent('act3@example.com');
    await a.get('/api/v1/readings/export?format=csv');
    await settle();
    const res = await a.get('/api/v1/activity');
    const exp = res.body.activity.find((x) => x.event === 'EXPORT');
    expect(exp.meta.format).toBe('csv');
  });
});
