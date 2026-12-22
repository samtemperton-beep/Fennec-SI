import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import dotenv from 'dotenv';
import rateLimit from 'express-rate-limit';

import pricesRouter from './routes/prices';
import aiRouter from './routes/ai';
import newsRouter from './routes/news';
import importRouter from './routes/import';
import alertsRouter, { startAlertChecks } from './routes/alerts';
import { startNotificationJobs } from './services/notify';
import accountabilityRouter from './routes/accountability';
import adminRouter from './routes/admin';
import premiumRouter from './routes/premium';
import socialRouter from './routes/social';
import financeRouter from './routes/finance';
import akahuRouter from './routes/akahu';
import gmailRouter from './routes/gmail';
import accountRouter from './routes/account';
import partnerRouter from './routes/partner';
import feedbackRouter from './routes/feedback';
import { startScheduledSync } from './services/scheduler';
import { FAQ } from './services/faq';
import { countServerErrors, startNightlyHealthCheck } from './services/healthCheck';
import networthRouter from './routes/networth';
import privateRouter, { encryptLegacyOnStartup } from './routes/private';
import dealsRouter from './routes/deals';
import addressRouter from './routes/address';
import mirrorsRouter from './routes/mirrors';
import leaguesRouter from './routes/leagues';
import { startDealJobs } from './services/deals';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 4000;

// Railway (and most cloud hosts) sit behind a proxy — trust it so
// express-rate-limit can read the real client IP from X-Forwarded-For
app.set('trust proxy', 1);

// Exact matches only. A prefix match would also accept look-alike hosts such as
// https://fennec-si-app.vercel.app.example.com. Trailing slashes are ignored.
const normaliseOrigin = (o: string) => o.trim().replace(/\/+$/, '').toLowerCase();
const allowedOrigins = new Set((process.env.ALLOWED_ORIGINS || 'http://localhost:3000').split(',').map(normaliseOrigin).filter(Boolean));

app.use(helmet());
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.has(normaliseOrigin(origin))) return cb(null, true);
    cb(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
app.use(morgan('dev'));
app.use(countServerErrors);
app.use(express.json({ limit: '10mb' }));

const limiter = rateLimit({ windowMs: 60_000, max: 100 });
app.use('/api/', limiter);

app.use('/api/prices', pricesRouter);
app.use('/api/ai', aiRouter);
app.use('/api/news', newsRouter);
app.use('/api/import', importRouter);
app.use('/api/alerts', alertsRouter);
app.use('/api/admin', adminRouter);
app.use('/api/premium', premiumRouter);
app.use('/api/social', socialRouter);
app.use('/api/accountability', accountabilityRouter);
app.use('/api/finance', financeRouter);
app.use('/api/akahu', akahuRouter);
app.use('/api/networth', networthRouter);
app.use('/api/gmail', gmailRouter);
app.use('/api/account', accountRouter);
app.use('/api/partner', partnerRouter);
app.use('/api/feedback', feedbackRouter);
app.use('/api/private', privateRouter);
app.use('/api/deals', dealsRouter);
app.use('/api/address', addressRouter);
app.use('/api/mirrors', mirrorsRouter);
app.use('/api/leagues', leaguesRouter);
// Public: the FAQ page reads the same list the Fennec chat knows.
app.get('/api/faq', (_req, res) => res.json(FAQ));

app.get('/health', (_req, res) => res.json({ status: 'ok', ts: new Date() }));

app.listen(PORT, () => {
  console.log(`Fennec SI backend running on :${PORT}`);
  // Background bank sync and the nightly health check. Deployed server only:
  // both act on real data, so they're opt-in per environment.
  if (process.env.ENABLE_SCHEDULED_SYNC === 'true') {
    startScheduledSync();
    startNightlyHealthCheck();
    // Price targets, stop-loss, signals and earnings reminders, checked and
    // emailed without anyone opening the Alerts page.
    startAlertChecks();
    // Bills, budgets, goals, invoices and bank problems, and all the emails.
    startNotificationJobs();
    // Big buys price checks and competition searches, weekly, plus their reminders.
    startDealJobs();
    // Same key as the live server, so only here: a local copy with another key
    // would encrypt details the live server can't read.
    encryptLegacyOnStartup();
  }
});

export default app;
