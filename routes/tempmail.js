const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const fetch = global.fetch || require('node-fetch');

const DB_FILE = path.join(__dirname, '..', 'tempmail_db.json');

function loadDB() {
    try {
        if (!fs.existsSync(DB_FILE)) return { accounts: [] };
        return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    } catch (e) { return { accounts: [] }; }
}

function saveDB(data) {
    try { fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2)); } 
    catch (e) { console.error('Erreur sauvegarde:', e); }
}

function rnd(n = 8) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
}

// GET /api/tempmail/domains
router.get('/domains', (req, res) => {
    res.json({ domains: ['1secmail.com', '1secmail.org', '1secmail.net'] });
});

// GET /api/tempmail/list
router.get('/list', (req, res) => {
    const db = loadDB();
    const safe = db.accounts.map(a => ({ id: a.id, address: a.address, createdAt: a.createdAt }));
    res.json({ accounts: safe });
});

// POST /api/tempmail/create
router.post('/create', async (req, res) => {
    const { local } = req.body || {};
    try {
        const username = local || rnd(10);
        const domain = '1secmail.com';
        const address = `${username}@${domain}`;

        const db = loadDB();
        const newId = Date.now().toString();
        db.accounts.push({
            id: newId,
            address,
            createdAt: new Date().toISOString()
        });
        saveDB(db);

        res.json({ id: newId, address });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erreur création' });
    }
});

// GET /api/tempmail/messages
router.get('/messages', async (req, res) => {
    const { id } = req.query;
    const db = loadDB();
    const account = db.accounts.find(a => a.id === id);
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });

    try {
        const [login, domain] = account.address.split('@');
        const url = `https://www.1secmail.com/api/v1/?action=getMessages&login=${login}&domain=${domain}`;
        const r = await fetch(url);
        const messages = await r.json();

        const formatted = (messages || []).map(m => ({
            id: m.id,
            from: m.from,
            subject: m.subject,
            intro: m.subject,
            createdAt: new Date(m.date).toISOString()
        }));

        res.json({ messages: formatted });
    } catch (e) {
        console.error(e);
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
        const [login, domain] = account.address.split('@');
        const url = `https://www.1secmail.com/api/v1/?action=readMessage&login=${login}&domain=${domain}&id=${msgId}`;
        const r = await fetch(url);
        const data = await r.json();

        res.json({
            subject: data.subject,
            from: data.from,
            createdAt: new Date(data.date).toISOString(),
            text: data.textBody || '',
            html: data.htmlBody || ''
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erreur message' });
    }
});

// POST /api/tempmail/delete
router.post('/delete', (req, res) => {
    const { id } = req.body || {};
    const db = loadDB();
    const index = db.accounts.findIndex(a => a.id === id);
    if (index === -1) return res.status(404).json({ error: 'Compte introuvable' });
    db.accounts.splice(index, 1);
    saveDB(db);
    res.json({ ok: true });
});

// Route token factice (pour ne pas casser ton frontend)
router.post('/token', (req, res) => {
    res.json({ token: 'dummy' });
});

module.exports = router;