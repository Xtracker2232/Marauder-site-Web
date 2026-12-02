const express = require('express');
const router = express.Router();
const fetch = global.fetch || require('node-fetch');

// ⚠️ Adapte cette ligne si ton fichier de connexion DB a un autre nom
const db = require('../db'); 

const MAILTM = 'https://api.mail.tm';

// ============================================
// CRÉATION AUTOMATIQUE DE LA TABLE
// ============================================
async function initTable() {
    try {
        await db.query(`
            CREATE TABLE IF NOT EXISTS tempmail_accounts (
                id VARCHAR(255) PRIMARY KEY,
                address VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                token TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);
        console.log('✅ Table tempmail_accounts prête.');
    } catch (err) {
        console.error('❌ Erreur lors de la création de la table tempmail:', err);
    }
}
initTable(); // On lance la création au démarrage

// ============================================
// UTILITAIRES
// ============================================
function rnd(n = 10) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
}

// ============================================
// ROUTES
// ============================================

// GET /api/tempmail/list
router.get('/list', async (req, res) => {
    try {
        const result = await db.query('SELECT id, address, created_at as "createdAt" FROM tempmail_accounts ORDER BY created_at DESC');
        res.json({ accounts: result.rows });
    } catch (e) {
        console.error('Erreur DB list:', e);
        res.status(500).json({ error: 'Erreur DB' });
    }
});

// POST /api/tempmail/create
router.post('/create', async (req, res) => {
    const { local, password } = req.body || {};
    try {
        const domRes = await fetch(`${MAILTM}/domains`);
        const domData = await domRes.json();
        const domains = (domData['hydra:member'] || []).filter(d => d.isActive).map(d => d.domain);
        if (!domains.length) throw new Error('Aucun domaine disponible');
        
        const domain = domains[0];
        const username = local || rnd(10);
        const pwd = password || (rnd(12) + 'Aa1!');
        const address = `${username}@${domain}`;

        const createRes = await fetch(`${MAILTM}/accounts`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, password: pwd })
        });
        if (!createRes.ok) {
            const err = await createRes.json().catch(() => ({}));
            return res.status(400).json({ error: err.detail || 'Adresse déjà prise ou invalide' });
        }

        const tokRes = await fetch(`${MAILTM}/token`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address, password: pwd })
        });
        const tokData = await tokRes.json();

        const newId = Date.now().toString();
        await db.query(
            'INSERT INTO tempmail_accounts (id, address, password, token) VALUES ($1, $2, $3, $4)',
            [newId, address, pwd, tokData.token]
        );

        res.json({ id: newId, address });
    } catch (e) {
        console.error('Erreur create:', e);
        res.status(500).json({ error: e.message });
    }
});

// GET /api/tempmail/messages
router.get('/messages', async (req, res) => {
    const { id } = req.query;
    try {
        const result = await db.query('SELECT * FROM tempmail_accounts WHERE id = $1', [id]);
        const account = result.rows[0];
        if (!account) return res.status(404).json({ error: 'Compte introuvable' });

        let r = await fetch(`${MAILTM}/messages`, {
            headers: { Authorization: 'Bearer ' + account.token }
        });
        
        if (r.status === 401) {
            const tokRes = await fetch(`${MAILTM}/token`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ address: account.address, password: account.password })
            });
            const tokData = await tokRes.json();
            await db.query('UPDATE tempmail_accounts SET token = $1 WHERE id = $2', [tokData.token, id]);
            r = await fetch(`${MAILTM}/messages`, {
                headers: { Authorization: 'Bearer ' + tokData.token }
            });
        }

        const data = await r.json();
        const messages = (data['hydra:member'] || []).map(m => ({
            id: m.id,
            from: m.from ? m.from.address : '',
            subject: m.subject,
            intro: m.intro,
            createdAt: m.createdAt
        }));

        res.json({ messages });
    } catch (e) {
        console.error('Erreur messages:', e);
        res.status(500).json({ error: e.message });
    }
});

// GET /api/tempmail/messages/:msgId
router.get('/messages/:msgId', async (req, res) => {
    const { id } = req.query;
    const { msgId } = req.params;
    try {
        const result = await db.query('SELECT token FROM tempmail_accounts WHERE id = $1', [id]);
        const account = result.rows[0];
        if (!account) return res.status(404).json({ error: 'Compte introuvable' });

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
        console.error('Erreur message detail:', e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/tempmail/delete
router.post('/delete', async (req, res) => {
    const { id } = req.body || {};
    try {
        const result = await db.query('SELECT * FROM tempmail_accounts WHERE id = $1', [id]);
        const account = result.rows[0];
        if (!account) return res.status(404).json({ error: 'Compte introuvable' });
        
        if (account.token) {
            const meRes = await fetch(`${MAILTM}/me`, { headers: { Authorization: 'Bearer ' + account.token } });
            if (meRes.ok) {
                const me = await meRes.json();
                if (me.id) {
                    await fetch(`${MAILTM}/accounts/${me.id}`, { 
                        method: 'DELETE', 
                        headers: { Authorization: 'Bearer ' + account.token } 
                    });
                }
            }
        }
        
        await db.query('DELETE FROM tempmail_accounts WHERE id = $1', [id]);
        res.json({ ok: true });
    } catch (e) {
        console.error('Erreur delete:', e);
        res.status(500).json({ error: e.message });
    }
});

module.exports = router;