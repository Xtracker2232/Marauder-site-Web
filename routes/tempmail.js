const express = require('express');
const router = express.Router();

// On utilise le fetch natif de Node.js (ou node-fetch si tu es sur une vieille version)
const fetch = global.fetch || require('node-fetch');

const MAILTM = 'https://api.mail.tm';

function rnd(n = 10) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

// GET /api/tempmail/domains
router.get('/domains', async (req, res) => {
  try {
    const r = await fetch(`${MAILTM}/domains`);
    const data = await r.json();
    const domains = (data['hydra:member'] || [])
      .filter(d => d.isActive)
      .map(d => d.domain);
    res.json({ domains });
  } catch (e) {
    res.status(500).json({ error: 'Erreur domaines' });
  }
});

// POST /api/tempmail/create
router.post('/create', async (req, res) => {
  const { domain, local, password } = req.body || {};
  if (!domain) return res.status(400).json({ error: 'domain requis' });

  const pwd = password || (rnd(12) + 'Aa1!');
  const loc = local || rnd(10);
  const address = `${loc}@${domain}`;

  try {
    const createResp = await fetch(`${MAILTM}/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, password: pwd })
    });
    if (!createResp.ok) {
      const err = await createResp.json().catch(() => ({}));
      return res.status(400).json({ error: err.detail || 'creation failed' });
    }

    const tokResp = await fetch(`${MAILTM}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, password: pwd })
    });
    const tokData = await tokResp.json();
    res.json({ address, token: tokData.token || null });
  } catch (e) {
    res.status(500).json({ error: 'Erreur création' });
  }
});

// POST /api/tempmail/token
router.post('/token', async (req, res) => {
  const { address, password } = req.body || {};
  try {
    const r = await fetch(`${MAILTM}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, password })
    });
    if (!r.ok) return res.status(401).json({ error: 'auth failed' });
    const data = await r.json();
    res.json({ token: data.token });
  } catch (e) {
    res.status(500).json({ error: 'Erreur token' });
  }
});

// GET /api/tempmail/messages
router.get('/messages', async (req, res) => {
  const auth = req.headers.authorization || '';
  try {
    const r = await fetch(`${MAILTM}/messages`, {
      headers: { Authorization: auth }
    });
    const data = await r.json();
    const items = data['hydra:member'] || [];
    const messages = items.map(m => ({
      id: m.id,
      from: m.from ? m.from.address : '',
      subject: m.subject,
      intro: m.intro,
      createdAt: m.createdAt
    }));
    res.json({ messages });
  } catch (e) {
    res.status(500).json({ error: 'Erreur messages' });
  }
});

// GET /api/tempmail/messages/:id
router.get('/messages/:id', async (req, res) => {
  const auth = req.headers.authorization || '';
  try {
    const r = await fetch(`${MAILTM}/messages/${req.params.id}`, {
      headers: { Authorization: auth }
    });
    if (!r.ok) return res.status(404).json({ error: 'not found' });
    const data = await r.json();
    let html = '';
    if (Array.isArray(data.html)) html = data.html.join('');
    else if (typeof data.html === 'string') html = data.html;
    res.json({
      subject: data.subject,
      from: data.from ? data.from.address : '',
      createdAt: data.createdAt,
      text: data.text,
      html
    });
  } catch (e) {
    res.status(500).json({ error: 'Erreur message' });
  }
});

// POST /api/tempmail/delete
router.post('/delete', async (req, res) => {
  const auth = req.headers.authorization || '';
  try {
    const meResp = await fetch(`${MAILTM}/me`, {
      headers: { Authorization: auth }
    });
    if (meResp.ok) {
      const me = await meResp.json();
      if (me.id) {
        await fetch(`${MAILTM}/accounts/${me.id}`, {
          method: 'DELETE',
          headers: { Authorization: auth }
        });
      }
    }
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: true });
  }
});

module.exports = router;