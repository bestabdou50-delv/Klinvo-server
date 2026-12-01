const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

const FREE_ALWAYS_HOSTS = ['tiktok.com', 'facebook.com', 'fb.watch', 'instagram.com'];
const usageStore = new Map();

function getUserKey(req) {
  const email =
    (req.body && (req.body.gmail || req.body.email)) ||
    req.query.gmail ||
    req.headers['x-user-email'] ||
    'guest';
  return String(email).trim().toLowerCase() || 'guest';
}

function getUserState(key) {
  if (!usageStore.has(key)) {
    usageStore.set(key, {
      otherDownloadsUsed: 0,
      cleanEditsUsed: 0,
      hasActivePlan: false,
      otherUnlimitedUntil: 0,
      cleanPaidRemaining: 0,
      cleanPaidUntil: 0,
      vipUntil: 0
    });
  }
  return usageStore.get(key);
}

function isAlwaysFreeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').replace(/^m\./, '').toLowerCase();
    return FREE_ALWAYS_HOSTS.some((domain) => host === domain || host.endsWith('.' + domain));
  } catch {
    return false;
  }
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'klinvo-server' });
});

app.post('/api/resolve', (req, res) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ ok: false, error: 'Missing url' });
  }

  return res.json({
    ok: true,
    freeAlways: isAlwaysFreeUrl(url),
    filename: 'klinvo-media.mp4',
    downloadUrl: url
  });
});

app.get('/api/download', (req, res) => {
  const url = req.query.url;
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ ok: false, error: 'Missing url' });
  }

  return res.json({
    ok: true,
    freeAlways: isAlwaysFreeUrl(url),
    filename: 'klinvo-media.mp4',
    downloadUrl: url
  });
});

app.post('/api/download', (req, res) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing url' });
  }

  if (isAlwaysFreeUrl(url)) {
    return res.json({
      ok: true,
      tier: 'free_always',
      filename: 'klinvo-media.mp4',
      downloadUrl: url
    });
  }

  const key = getUserKey(req);
  const state = getUserState(key);
  const hasUnlimited = state.hasActivePlan || Date.now() < state.otherUnlimitedUntil;

  if (!hasUnlimited && state.otherDownloadsUsed >= 3) {
    return res.status(402).json({
      ok: false,
      code: 'PLAN_REQUIRED',
      error: 'Free limit of 3 downloads reached for this platform. Upgrade to a plan.'
    });
  }

  if (!hasUnlimited) {
    state.otherDownloadsUsed += 1;
  }

  return res.json({
    ok: true,
    tier: hasUnlimited ? 'paid_plan' : 'free_trial_3',
    remainingFreeDownloads: hasUnlimited ? null : Math.max(0, 3 - state.otherDownloadsUsed),
    filename: 'klinvo-media.mp4',
    downloadUrl: url
  });
});

app.post('/api/clean', (req, res) => {
  const key = getUserKey(req);
  const state = getUserState(key);
  const hasPaidClean =
    state.hasActivePlan || (Date.now() < state.cleanPaidUntil && state.cleanPaidRemaining > 0);

  if (!hasPaidClean && state.cleanEditsUsed >= 3) {
    return res.status(402).json({
      ok: false,
      code: 'PLAN_REQUIRED',
      error: 'Free limit of 3 clean edits reached. Upgrade to a plan.'
    });
  }

  if (!hasPaidClean) {
    state.cleanEditsUsed += 1;
  }

  return res.json({
    ok: true,
    tier: hasPaidClean ? 'paid_plan' : 'free_trial_3',
    remainingFreeCleanEdits: hasPaidClean ? null : Math.max(0, 3 - state.cleanEditsUsed)
  });
});

app.post('/api/checkout/usd', (req, res) => {
  const { plan, gmail } = req.body || {};
  const key = getUserKey(req);
  const state = getUserState(key);
  const yearMs = 365 * 24 * 60 * 60 * 1000;
  const monthMs = 30 * 24 * 60 * 60 * 1000;

  if (plan === 'other_18') {
    state.otherUnlimitedUntil = Math.max(Date.now(), state.otherUnlimitedUntil) + yearMs;
  } else if (plan === 'clean_20') {
    state.cleanPaidRemaining += 100;
    state.cleanPaidUntil = Math.max(Date.now(), state.cleanPaidUntil) + yearMs;
  } else if (plan === 'vip_8') {
    state.vipUntil = Math.max(Date.now(), state.vipUntil) + monthMs;
  }

  return res.json({
    ok: true,
    verified: true,
    gmail: gmail || key
  });
});

app.get('/api/restore', (req, res) => {
  const key = getUserKey(req);
  const state = getUserState(key);

  return res.json({
    ok: true,
    otherUnlimitedUntil: state.otherUnlimitedUntil,
    cleanPaidRemaining: state.cleanPaidRemaining,
    cleanPaidUntil: state.cleanPaidUntil,
    vipUntil: state.vipUntil
  });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Klinvo server running on port ${PORT}`);
  });
}

module.exports = app;
