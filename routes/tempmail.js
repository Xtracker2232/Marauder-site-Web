const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const fetch = global.fetch || require('node-fetch');

const MAILTM = 'https://api.mail.tm';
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
        console.error('Erreur domains:', e);
        res.status(500).json({ error: 'Erreur domaines' });
    }
});

// GET /api/tempmail/list
router.get('/list', (req, res) => {
    const db = loadDB();
    const safe = db.accounts.map(a => ({ id: a.id, address: a.address, createdAt: a.createdAt }));
    res.json({ accounts: safe });
});

// POST /api/tempmail/create
router.post('/create', async (req, res) => {
    const { local, password } = req.body || {};
    try {
        // Récupérer un domaine valide
        const domRes = await fetch(`${MAILTM}/domains`);
        const domData = await domRes.json();
        const domains = (domData['hydra:member'] || []).filter(d => d.isActive).map(d => d.domain);
        if (!domains.length) throw new Error('Aucun domaine disponible');
        
        const domain = domains[0];
        const username = local || rnd(10);
        const pwd = password || (rnd(12) + 'Aa1!');
        const address = `${username}@${domain}`;

        // Créer le compte
        const createRes = await fetch(`${MAILTM}/accounts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, password: pwd })
        });
        
        if (!createRes.ok) {
            const err = await createRes.json().catch(() => ({}));
            return res.status(400).json({ error: err.detail || 'Adresse déjà prise ou invalide' });
        }

        // Récupérer le token
        const tokRes = await fetch(`${MAILTM}/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, password: pwd })
        });
        const tokData = await tokRes.json();

        // Sauvegarder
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

        res.json({ id: newId, address });
    } catch (e) {
        console.error('Erreur create:', e);
        res.status(500).json({ error: 'Erreur création: ' + e.message });
    }
});

// GET /api/tempmail/messages
router.get('/messages', async (req, res) => {
    const { id } = req.query;
    const db = loadDB();
    const account = db.accounts.find(a => a.id === id);
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });

    try {
        // Rafraîchir le token si nécessaire
        if (!account.token) {
            const tokRes = await fetch(`${MAILTM}/token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ address: account.address, password: account.password })
            });
            const tokData = await tokRes.json();
            account.token = tokData.token;
            saveDB(db);
        }

        const r = await fetch(`${MAILTM}/messages`, {
            headers: { Authorization: 'Bearer ' + account.token }
        });
        
        if (!r.ok) {
            // Token peut-être expiré, on en redemande un
            const tokRes = await fetch(`${MAILTM}/token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ address: account.address, password: account.password })
            });
            const tokData = await tokRes.json();
            account.token = tokData.token;
            saveDB(db);
            
            const r2 = await fetch(`${MAILTM}/messages`, {
                headers: { Authorization: 'Bearer ' + account.token }
            });
            const data = await r2.json();
            const items = data['hydra:member'] || [];
            return res.json({ messages: formatMessages(items) });
        }

        const data = await r.json();
        const items = data['hydra:member'] || [];
        res.json({ messages: formatMessages(items) });
    } catch (e) {
        console.error('Erreur messages:', e);
        res.status(500).json({ error: 'Erreur messages: ' + e.message });
    }
});

function formatMessages(items) {
    return items.map(m => ({
        id: m.id,
        from: m.from ? m.from.address : '',
        subject: m.subject,
        intro: m.intro,
        createdAt: m.createdAt
    }));
}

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
        if (!r.ok) return res.status(404).json({ error: 'Message non trouvé' });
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
        console.error('Erreur message:', e);
        res.status(500).json({ error: 'Erreur message: ' + e.message });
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
        if (account.token) {
            const meRes = await fetch(`${MAILTM}/me`, { headers: { Authorization: 'Bearer ' + account.token } });
            if (meRes.ok) {
                const me = await meRes.json();
                if (me.id) await fetch(`${MAILTM}/accounts/${me.id}`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + account.token } });
            }
        }
    } catch (e) { console.error('Erreur suppression distante:', e); }
    
    db.accounts.splice(index, 1);
    saveDB(db);
    res.json({ ok: true });
});

// Route token factice
router.post('/token', (req, res) => {
    res.json({ token: 'dummy' });
});

module.exports = router;