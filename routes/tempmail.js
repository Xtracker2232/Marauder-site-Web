const express = require('express');
const fs = require('fs');
const path = require('path');
const router = express.Router();
const fetch = global.fetch || require('node-fetch');

const GUERRILLA_API = 'http://api.guerrillamail.com/ajax.php';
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

// Fonction utilitaire pour appeler l'API Guerrilla Mail
async function guerrillaCall(params, cookie = null) {
    const query = new URLSearchParams({ ...params, ip: '127.0.0.1', agent: 'Mozilla/5.0' }).toString();
    const headers = {};
    if (cookie) headers['Cookie'] = cookie;
    
    const res = await fetch(`${GUERRILLA_API}?${query}`, { headers });
    const data = await res.json();
    
    // Récupérer le nouveau cookie depuis les headers
    const setCookie = res.headers.get('set-cookie');
    let newCookie = cookie;
    if (setCookie) {
        const match = setCookie.match(/PHPSESSID=([^;]+)/);
        if (match) newCookie = `PHPSESSID=${match[1]}`;
    }
    
    return { data, cookie: newCookie };
}

// GET /api/tempmail/domains (simulé car Guerrilla n'en a qu'un)
router.get('/domains', (req, res) => {
    res.json({ domains: ['guerrillamail.com'] });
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
        // 1. Initialiser une session Guerrilla
        const { data, cookie } = await guerrillaCall({ f: 'get_email_address' });
        let address = data.email_addr;
        let finalCookie = cookie;

        // 2. Si un nom personnalisé est demandé, on le change
        if (local) {
            const { data: setData, cookie: setCookie } = await guerrillaCall({ 
                f: 'set_email_user', 
                email_user: local 
            }, finalCookie);
            address = setData.email_addr;
            finalCookie = setCookie;
        }

        // 3. Sauvegarder dans notre DB
        const db = loadDB();
        const newId = Date.now().toString();
        db.accounts.push({
            id: newId,
            address,
            cookie: finalCookie, // On garde le cookie pour maintenir la session
            createdAt: new Date().toISOString()
        });
        saveDB(db);

        res.json({ id: newId, address });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Erreur création Guerrilla' });
    }
});

// GET /api/tempmail/messages
router.get('/messages', async (req, res) => {
    const { id } = req.query;
    const db = loadDB();
    const account = db.accounts.find(a => a.id === id);
    if (!account) return res.status(404).json({ error: 'Compte introuvable' });

    try {
        const { data, cookie } = await guerrillaCall({ f: 'check_email', seq: 0 }, account.cookie);
        
        // Mettre à jour le cookie si besoin
        if (cookie && cookie !== account.cookie) {
            account.cookie = cookie;
            saveDB(db);
        }

        const messages = (data.list || []).map(m => ({
            id: m.mail_id,
            from: m.mail_from,
            subject: m.mail_subject,
            intro: m.mail_excerpt,
            createdAt: new Date(m.mail_timestamp * 1000).toISOString()
        }));

        res.json({ messages });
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
        const { data } = await guerrillaCall({ f: 'fetch_email', email_id: msgId }, account.cookie);
        
        res.json({
            subject: data.mail_subject,
            from: data.mail_from,
            createdAt: new Date(data.mail_timestamp * 1000).toISOString(),
            text: data.mail_body,
            html: data.mail_body // Guerrilla renvoie le body HTML directement
        });
    } catch (e) {
        console.error(e);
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
        await guerrillaCall({ f: 'forget_me', email_addr: account.address }, account.cookie);
    } catch (e) { console.error('Erreur forget_me:', e); }

    db.accounts.splice(index, 1);
    saveDB(db);
    res.json({ ok: true });
});

// Route token factice pour ne pas casser ton frontend
router.post('/token', (req, res) => {
    res.json({ token: 'dummy-token' });
});

module.exports = router;