import request from 'supertest';
import { createApp } from '../server/app';

export const app = createApp();

/** Creates the account (first time) and returns an agent that keeps the session cookie. */
export async function loggedInAgent() {
  const agent = request.agent(app);
  const state = await agent.get('/api/auth/state');
  const creds = { username: 'tester', password: 'correct-horse-battery' };
  if (state.body.needsSetup) {
    await agent.post('/api/auth/setup').set('X-LeadForge', '1').send(creds).expect(200);
  } else {
    await agent.post('/api/auth/login').set('X-LeadForge', '1').send(creds).expect(200);
  }
  return agent;
}
