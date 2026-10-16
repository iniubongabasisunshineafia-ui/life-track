const request = require('supertest');
const app = require('../src/app');
const prisma = require('../src/db');

const user = { email: 'Test@Example.com', password: 'password123', fullName: 'Test User' };

afterAll(async () => {
  await prisma.$disconnect();
});

describe('health', () => {
  it('responds ok', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('returns JSON 404 for unknown API routes', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('register', () => {
  it('creates an account, normalizes email, sets cookie, hides hash', async () => {
    const res = await request(app).post('/api/v1/auth/register').send(user);
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('test@example.com');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.headers['set-cookie'][0]).toMatch(/lt_token=.*HttpOnly/);
  });

  it('rejects a duplicate email with 409', async () => {
    const res = await request(app).post('/api/v1/auth/register').send(user);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('rejects a short password with 422 and field details', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ ...user, email: 'other@example.com', password: '123' });
    expect(res.status).toBe(422);
    expect(res.body.error.details[0].field).toBe('password');
  });
});

describe('login / me / logout', () => {
  it('rejects wrong password with 401', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: user.email, password: 'wrongpass' });
    expect(res.status).toBe(401);
  });

  it('logs in, then /me works with the cookie', async () => {
    const agent = request.agent(app);
    const login = await agent.post('/api/v1/auth/login').send({ email: user.email, password: user.password });
    expect(login.status).toBe(200);

    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.profile.fullName).toBe('Test User');
  });

  it('/me without a cookie is 401', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
  });

  it('logout clears the session', async () => {
    const agent = request.agent(app);
    await agent.post('/api/v1/auth/login').send({ email: user.email, password: user.password });
    const out = await agent.post('/api/v1/auth/logout');
    expect(out.status).toBe(204);
    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(401);
  });
});

describe('demo mode', () => {
  it('creates an isolated demo user with seeded readings and contacts', async () => {
    const agent = request.agent(app);
    const res = await agent.post('/api/v1/auth/demo');
    expect(res.status).toBe(201);
    expect(res.body.user.isDemo).toBe(true);

    const id = res.body.user.id;
    const readings = await prisma.reading.count({ where: { userId: id } });
    const contacts = await prisma.contact.count({ where: { userId: id } });
    expect(readings).toBeGreaterThan(100);
    expect(contacts).toBe(2);

    const me = await agent.get('/api/v1/auth/me');
    expect(me.status).toBe(200);
  });
});
