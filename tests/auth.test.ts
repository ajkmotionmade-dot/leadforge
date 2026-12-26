import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app } from './helpers';

describe('login', () => {
  it('starts empty and asks for an account to be created', async () => {
    const res = await request(app).get('/api/auth/state').expect(200);
    expect(res.body).toEqual({ needsSetup: true, user: null });
  });

  it('blocks app routes until logged in', async () => {
    await request(app).get('/api/leads').expect(401);
  });

  it('rejects requests without the app header (CSRF guard)', async () => {
    await request(app).post('/api/auth/setup').send({ username: 'aj', password: 'longenough' }).expect(403);
  });

  it('rejects a short password', async () => {
    const res = await request(app).post('/api/auth/setup').set('X-LeadForge', '1').send({ username: 'aj', password: 'short' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/8 characters/);
  });

  it('creates the account once, sets an httpOnly cookie, and the database starts with no leads', async () => {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/setup').set('X-LeadForge', '1').send({ username: 'aj', password: 'longenough1' }).expect(200);
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/lf_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);

    const leads = await agent.get('/api/leads').expect(200);
    expect(leads.body.leads).toEqual([]);

    // A second account can't be created
    await request(app).post('/api/auth/setup').set('X-LeadForge', '1').send({ username: 'evil', password: 'longenough1' }).expect(409);
  });

  it('logs in with the right password only, and logs out', async () => {
    await request(app).post('/api/auth/login').set('X-LeadForge', '1').send({ username: 'aj', password: 'wrong-password' }).expect(401);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').set('X-LeadForge', '1').send({ username: 'AJ', password: 'longenough1' }).expect(200);
    await agent.get('/api/leads').expect(200);
    await agent.post('/api/auth/logout').set('X-LeadForge', '1').expect(200);
    await agent.get('/api/leads').expect(401);
  });
});
