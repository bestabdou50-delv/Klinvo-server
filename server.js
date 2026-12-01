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
    (req.query && req.query.gmail) ||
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

function isDirectMediaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLowerCase();
    return /\.(mp4|mov|webm|mkv|m4v|jpg|jpeg|png|webp|gif)$/i.test(pathname);
  } catch {
    return false;
  }
}

function guessFilename(rawUrl, contentType = '') {
  try {
    const parsed = new URL(rawUrl);
    const lastPart = decodeURIComponent(parsed.pathname.split('/').pop() || '');
    if (/\.(mp4|mov|webm|mkv|m4v|jpg|jpeg|png|webp|gif)$/i.test(lastPart)) {
      return lastPart;
    }
  } catch {}

  if (contentType.includes('image/jpeg')) return 'klinvo-image.jpg';
  if (contentType.includes('image/png')) return 'klinvo-image.png';
  if (contentType.includes('image/webp')) return 'klinvo-image.webp';
  if (contentType.includes('image/')) return 'klinvo-image.jpg';
  return 'klinvo-media.mp4';
}

async function resolveMediaUrl(rawUrl) {
  if (isDirectMediaUrl(rawUrl)) {
    return { directUrl: rawUrl, filename: guessFilename(rawUrl) };
  }

  // محاولة استخراج رابط مباشر عبر خدمة Cobalt إذا كانت مهيأة في متغيرات البيئة
  const resolverApi = process.env.RESOLVER_API_URL;
  if (resolverApi) {
    try {
      const response = await fetch(resolverApi, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify({ url: rawUrl })
      });
      if (response.ok) {
        const data = await response.json();
        const extractedUrl = data.url || data.downloadUrl || (Array.isArray(data.picker) && data.picker[0] && data.picker[0].url);
        if (extractedUrl && typeof extractedUrl === 'string') {
          return {
            directUrl: extractedUrl,
            filename: data.filename || guessFilename(extractedUrl)
          };
        }
      }
    } catch {}
  }

  return { directUrl: null, filename: 'klinvo-media.mp4' };
}

app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'klinvo-server' });
});

app.post('/api/resolve', async (req, res) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ ok: false, error: 'Missing url' });
  }

  const resolved = await resolveMediaUrl(url.trim());
  if (!resolved.directUrl) {
    return res.status(422).json({
      ok: false,
      error: 'Could not extract a direct media file from this link. Paste a direct media URL or configure RESOLVER_API_URL.'
    });
  }

  return res.json({
    ok: true,
    freeAlways: isAlwaysFreeUrl(url),
    filename: resolved.filename,
    downloadUrl: resolved.directUrl
  });
});

app.get('/api/download', async (req, res) => {
  const rawUrl = req.query && req.query.url;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return res.status(400).send('Missing url');
  }

  try {
    const resolved = await resolveMediaUrl(rawUrl.trim());
    if (!resolved.directUrl) {
      return res
        .status(422)
        .send('Direct media file not found for this page link. Use a direct video/image URL or configure RESOLVER_API_URL.');
    }

    const upstream = await fetch(resolved.directUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0'
      }
    });

    if (!upstream.ok || !upstream.body) {
      return res.status(502).send(`Failed to fetch media file (HTTP ${upstream.status})`);
    }

    const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
    if (contentType.includes('text/html')) {
      return res
        .status(422)
        .send('The link returned a web page instead of a direct video/image file.');
    }

    const filename = guessFilename(resolved.directUrl, contentType);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } catch (err) {
    return res.status(500).send(`Download stream error: ${err.message}`);
  }
});

app.post('/api/download', async (req, res) => {
  const { url } = req.body || {};
  if (!url || typeof url !== 'string') {
    return res.status(400).json({ error: 'Missing url' });
  }

  const resolved = await resolveMediaUrl(url.trim());
  const finalDownloadUrl = resolved.directUrl || url.trim();

  if (isAlwaysFreeUrl(url)) {
    return res.json({
      ok: true,
      tier: 'free_always',
      filename: resolved.filename,
      downloadUrl: finalDownloadUrl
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
    filename: resolved.filename,
    downloadUrl: finalDownloadUrl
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
