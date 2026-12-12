import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { suggest, details, AddressLookupError } from '../services/addressLookup';

// Address suggestions as people type. See services/addressLookup.ts.

const router = Router();
const session = (v: unknown) => (typeof v === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(v) ? v : null);

// GET /api/address/suggest?q=12+Smith+St&kind=address|suburb&session=…
router.get('/suggest', requireAuth, async (req: any, res) => {
  try {
    const kind = req.query.kind === 'suburb' ? 'suburb' : 'address';
    res.json({ suggestions: await suggest(String(req.query.q ?? ''), kind, session(req.query.session)) });
  } catch (e: any) {
    if (e instanceof AddressLookupError) return res.status(503).json({ error: e.message });
    console.error('[address] suggest failed:', e?.message ?? e);
    res.json({ suggestions: [] }); // typing carries on as normal
  }
});

// GET /api/address/details?id=g:…&session=… (Google suggestions only)
router.get('/details', requireAuth, async (req: any, res) => {
  try { res.json(await details(String(req.query.id ?? ''), session(req.query.session))); }
  catch (e: any) {
    if (e instanceof AddressLookupError) return res.status(404).json({ error: e.message });
    console.error('[address] details failed:', e?.message ?? e);
    res.status(502).json({ error: "Couldn't get that address just now." });
  }
});

export default router;
