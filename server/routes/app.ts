import { Router } from 'express';
import { leadsRouter } from './leads.js';
import { dashboardRouter } from './dashboard.js';
import { hermesAdminRouter, settingsRouter } from './admin.js';
import { huntRouter } from './hunt.js';
import { calendarRouter } from './calendar.js';
import { atlasRouter, tasksRouter } from './tasks.js';

export const appRouter = Router();

appRouter.use('/leads', leadsRouter);
appRouter.use('/dashboard', dashboardRouter);
appRouter.use('/hermes-admin', hermesAdminRouter);
appRouter.use('/settings', settingsRouter);
appRouter.use('/hunt', huntRouter);
appRouter.use('/calendar', calendarRouter);
appRouter.use('/tasks', tasksRouter);
appRouter.use('/atlas', atlasRouter);
