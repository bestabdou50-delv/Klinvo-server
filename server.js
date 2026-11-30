const express = require('express');
const cors = require('cors');
const app = express();

app.use(cors());
app.use(express.json());

const FREE_ALWAYS_HOSTS = ['tiktok.com', 'facebook.com', 'fb.watch', 'instagram.com'];
const usageStore = new Map();

function getUserKey(req) {
  const email = (req.body && req.body.email) || req.headers['x-user-email'] || 'guest';
  return String(email).trim().toLowerCase() || 'guest';
}

function getUserState(key) {
  if (!usageStore.has(key)) {
    usageStore.set(key, {
      otherDownloadsUsed: 0,
      cleanEditsUsed: 0,
      hasActivePlan: false
    });
  }
  return usageStore.get(key);
}

function isAlwaysFreeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    return FREE_ALWAYS_HOSTS.some((domain) => host === domain || host.endsWith('.' + domain));
  } catch {
    return false;
  }
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'klinvo-server' });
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
      downloadUrl: url
    });
  }

  const key = getUserKey(req);
  const state = getUserState(key);

  if (!state.hasActivePlan && state.otherDownloadsUsed >= 3) {
    return res.status(402).json({
      ok: false,
      code: 'PLAN_REQUIRED',
      error: 'Free limit of 3 downloads reached for this platform. Upgrade to a plan.'
    });
  }

  if (!state.hasActivePlan) {
    state.otherDownloadsUsed += 1;
  }

  return res.json({
    ok: true,
    tier: state.hasActivePlan ? 'paid_plan' : 'free_trial_3',
    remainingFreeDownloads: state.hasActivePlan ? null : Math.max(0, 3 - state.otherDownloadsUsed),
    downloadUrl: url
  });
});

app.post('/api/clean', (req, res) => {
  const key = getUserKey(req);
  const state = getUserState(key);

  if (!state.hasActivePlan && state.cleanEditsUsed >= 3) {
    return res.status(402).json({
      ok: false,
      code: 'PLAN_REQUIRED',
      error: 'Free limit of 3 clean edits reached. Upgrade to a plan.'
    });
  }

  if (!state.hasActivePlan) {
    state.cleanEditsUsed += 1;
  }

  return res.json({
    ok: true,
    tier: state.hasActivePlan ? 'paid_plan' : 'free_trial_3',
    remainingFreeCleanEdits: state.hasActivePlan ? null : Math.max(0, 3 - state.cleanEditsUsed)
  });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Klinvo server running on port ${PORT}`);
  });
}

module.exports = app;
