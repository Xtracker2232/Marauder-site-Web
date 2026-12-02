const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const fetch = global.fetch || require('node-fetch');

const MAILTM = 'https://api.mail.tm';

// On stocke dans le dossier racine du projet, pas dans routes/
const DB_FILE = path.join(__dirname, '..', 'tempmail_db.json');

function loadDB() {
    try {
        if (!fs.existsSync(DB_FILE)) return { accounts: [] };
        return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    } catch (e) {
        return { accounts: [] };
    }
}

function saveDB(data) {
    try {
        fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
    } catch (e) {
        console.error('Erreur sauvegarde DB tempmail:', e);
    }
}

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
        const domains = (data['hydra:member'] || []).filter(d => d.isActive).map(d => d.domain);
        res.json({ domains });
    } catch (e) {
        res.status(500).json({ error: 'Erreur domaines' });
    }
});

// GET /api/tempmail/list
router.get('/list', (req, res) => {
    const db = loadDB();
    const safeAccounts = db.accounts.map(a => ({
        id: a.id,
        address: a.address,
        createdAt: a.createdAt
    }));
    res.json({ accounts: safeAccounts });
});

// POST /api/tempmail/create
router.post('/create', async (req, res) => {
    const { domain, local, password } = req.body || {};
    if (!domain) return res.status(400).json({ error: 'domain requis' });

    const pwd = password || (rnd(12) + 'Aa1!');
    const loc = local || rnd(10);
    const address = `${loc}@${domain}`;

    try {
        // 1. Créer sur Mail.tm
        const createResp = await fetch(`${MAILTM}/accounts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, password: pwd })
        });
        if (!createResp.ok) {
            const err = await createResp.json().catch(() => ({}));
            return res.status(400).json({ error: err.detail || 'creation failed' });
        }

        // 2. Récupérer token
        const tokResp = await fetch(`${MAILTM}/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, password: pwd })
        });
        const tokData = await tokResp.json();

        // 3. Sauvegarder dans notre DB JSON
        const db = loadDB();
        const newId = Date.now().toString();
        db.accounts.push({
            id: newId,
            address,
            password: pwd,
            token: tokData.token || null,
            createdAt: new Date().toISOString()
        });
        saveDB(db);

        res.json({ id: newId, address, token: tokData.token || null });
    } catch (e) {
        res.status(500).json({ error: 'Erreur création' });
    }
});

// POST /api/tempmail/token
router.post('/token', async (req, res) => {
    const { id } = req.body || {};
    const db = loadDB();
    const account = db.accounts.find(a => a.id === id);
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });

    try {
        const r = await fetch(`${MAILTM}/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address: account.address, password: account.password })
        });
        if (!r.ok) return res.status(401).json({ error: 'auth failed' });
        const data = await r.json();
        
        account.token = data.token;
        saveDB(db);
        
        res.json({ token: data.token });
    } catch (e) {
        res.status(500).json({ error: 'Erreur token' });
    }
});

// GET /api/tempmail/messages
router.get('/messages', async (req, res) => {
    const { id } = req.query;
    const db = loadDB();
    const account = db.accounts.find(a => a.id === id);
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });

    try {
        const r = await fetch(`${MAILTM}/messages`, {
            headers: { Authorization: 'Bearer ' + account.token }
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

// GET /api/tempmail/messages/:msgId
router.get('/messages/:msgId', async (req, res) => {
    const { id } = req.query;
    const { msgId } = req.params;
    const db = loadDB();
    const account = db.accounts.find(a => a.id === id);
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });

    try {
        const r = await fetch(`${MAILTM}/messages/${msgId}`, {
            headers: { Authorization: 'Bearer ' + account.token }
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
    const { id } = req.body || {};
    const db = loadDB();
    const index = db.accounts.findIndex(a => a.id === id);
    if (index === -1) return res.status(404).json({ error: 'Compte introuvable' });

    const account = db.accounts[index];
    
    try {
        const auth = 'Bearer ' + account.token;
        const meResp = await fetch(`${MAILTM}/me`, { headers: { Authorization: auth } });
        if (meResp.ok) {
            const me = await meResp.json();
            if (me.id) {
                await fetch(`${MAILTM}/accounts/${me.id}`, {
                    method: 'DELETE',
                    headers: { Authorization: auth }
                });
            }
        }
    } catch (e) {
        console.log('Erreur suppression distante:', e);
    }

    db.accounts.splice(index, 1);
    saveDB(db);

    res.json({ ok: true });
});

module.exports = router;