'use strict';
// Dagscherm: een rustig scherm voor iemand met dementie (/) en een beheerportaal voor de familie (/beheer).
// Geen dependencies: alleen Node.js. Gegevens staan in DATA_DIR (standaard ./data).

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const FOTO_DIR = path.join(DATA_DIR, 'fotos');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const WACHTWOORD = process.env.BEHEER_WACHTWOORD || 'dagscherm';
const SCHERM_SLEUTEL = process.env.SCHERM_SLEUTEL || '';
const SESSIE_DAGEN = 90;

fs.mkdirSync(FOTO_DIR, { recursive: true });

const GEHEIM = (() => {
  const f = path.join(DATA_DIR, 'geheim.txt');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch {
    const s = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(f, s);
    return s;
  }
})();

// Verandert als de schermpagina verandert: het scherm herlaadt zichzelf dan automatisch.
const BOOT = crypto.createHash('sha1').update(fs.readFileSync(path.join(PUBLIC_DIR, 'scherm.html'))).digest('hex').slice(0, 12);

// ---------- opslag ----------

const STANDAARD = {
  versie: 1,
  locatie: { soort: 'thuis', tekst: 'Je bent thuis.', sub: 'Alles is goed.' },
  berichten: [],
  fotos: [],
  instellingen: {
    nachtAan: true,
    nachtVan: '22:00',
    nachtTot: '07:00',
    nachtTekst: 'Je kunt rustig slapen.',
    klokTonen: true,
    fotosTonen: true,
    berichtSeconden: 40,
    fotoSeconden: 15,
    helderheidDag: 100,   // procent; alleen op een tablet met Fully Kiosk Browser
    helderheidNacht: 10,
  },
};

function laad() {
  try {
    const d = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    return {
      ...STANDAARD, ...d,
      locatie: { ...STANDAARD.locatie, ...d.locatie },
      instellingen: { ...STANDAARD.instellingen, ...d.instellingen },
    };
  } catch {
    return structuredClone(STANDAARD);
  }
}

let db = laad();

function bewaar() {
  db.versie++;
  db.gewijzigd = new Date().toISOString();
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
if (!fs.existsSync(DB_FILE)) bewaar();

// ---------- hulpjes ----------

function fout(status, bericht) { return Object.assign(new Error(bericht), { status }); }
const tekst = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const nieuwId = () => crypto.randomBytes(8).toString('hex');
const RE_DATUMTIJD = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
const RE_TIJD = /^([01]\d|2[0-3]):[0-5]\d$/;
const RE_ID = /^[a-f0-9]{16}$/;

function teken(waarde) { return crypto.createHmac('sha256', GEHEIM).update(waarde).digest('hex'); }
function gelijk(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function cookies(req) {
  const uit = {};
  for (const deel of (req.headers.cookie || '').split(';')) {
    const i = deel.indexOf('=');
    if (i > 0) uit[deel.slice(0, i).trim()] = decodeURIComponent(deel.slice(i + 1).trim());
  }
  return uit;
}

function isBeheerder(req) {
  const c = cookies(req).sessie;
  if (!c) return false;
  const [verloopt, handtekening] = c.split('.');
  return Number(verloopt) > Date.now() && gelijk(handtekening, teken('beheer:' + verloopt));
}

function magScherm(req) {
  if (!SCHERM_SLEUTEL || isBeheerder(req)) return true;
  return gelijk(cookies(req).scherm || '', teken('scherm:' + SCHERM_SLEUTEL));
}

function stuur(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

function stuurBestand(res, bestand, type, cache = 'no-cache') {
  fs.readFile(bestand, (err, inhoud) => {
    if (err) return stuur(res, 404, 'Niet gevonden');
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache });
    res.end(inhoud);
  });
}

function leesJson(req, limiet = 64 * 1024) {
  return new Promise((resolve, reject) => {
    if (!/application\/json/.test(req.headers['content-type'] || '')) return reject(fout(415, 'Verwacht JSON'));
    let grootte = 0;
    const stukken = [];
    req.on('data', (c) => {
      grootte += c.length;
      if (grootte > limiet) { reject(fout(413, 'Bestand is te groot')); req.destroy(); } else stukken.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(stukken).toString('utf8') || '{}')); } catch { reject(fout(400, 'Ongeldige gegevens')); }
    });
    req.on('error', reject);
  });
}

// ---------- validatie ----------

function controleerBericht(b) {
  const t = tekst(b.tekst, 400);
  if (!t) throw fout(400, 'Vul een bericht in.');
  const w = b.wanneer || {};
  let wanneer;
  if (w.type === 'altijd') {
    wanneer = { type: 'altijd' };
  } else if (w.type === 'eenmalig') {
    if (!RE_DATUMTIJD.test(w.van) || !RE_DATUMTIJD.test(w.tot) || w.tot <= w.van) throw fout(400, 'Kies een begintijd en een eindtijd die daarna komt.');
    wanneer = { type: 'eenmalig', van: w.van, tot: w.tot };
  } else if (w.type === 'dagelijks') {
    const dagen = [...new Set((Array.isArray(w.dagen) ? w.dagen : []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (!dagen.length) throw fout(400, 'Kies minstens één dag.');
    if (!RE_TIJD.test(w.van) || !RE_TIJD.test(w.tot) || w.van === w.tot) throw fout(400, 'Kies een geldige begin- en eindtijd.');
    wanneer = { type: 'dagelijks', dagen, van: w.van, tot: w.tot };
  } else {
    throw fout(400, 'Kies wanneer het bericht getoond wordt.');
  }
  const fotoId = typeof b.fotoId === 'string' && db.fotos.some((f) => f.id === b.fotoId) ? b.fotoId : null;
  return { tekst: t, sub: tekst(b.sub, 300), fotoId, wanneer };
}

function controleerInstellingen(i) {
  const h = { ...db.instellingen };
  if (typeof i.nachtAan === 'boolean') h.nachtAan = i.nachtAan;
  if (typeof i.klokTonen === 'boolean') h.klokTonen = i.klokTonen;
  if (typeof i.fotosTonen === 'boolean') h.fotosTonen = i.fotosTonen;
  if (i.nachtVan !== undefined) { if (!RE_TIJD.test(i.nachtVan)) throw fout(400, 'Ongeldige tijd'); h.nachtVan = i.nachtVan; }
  if (i.nachtTot !== undefined) { if (!RE_TIJD.test(i.nachtTot)) throw fout(400, 'Ongeldige tijd'); h.nachtTot = i.nachtTot; }
  if (i.nachtTekst !== undefined) h.nachtTekst = tekst(i.nachtTekst, 200) || STANDAARD.instellingen.nachtTekst;
  for (const k of ['berichtSeconden', 'fotoSeconden']) {
    if (i[k] !== undefined) {
      const n = Math.round(Number(i[k]));
      if (!(n >= 5 && n <= 3600)) throw fout(400, 'Kies een aantal seconden tussen 5 en 3600.');
      h[k] = n;
    }
  }
  for (const k of ['helderheidDag', 'helderheidNacht']) {
    if (i[k] !== undefined) {
      const n = Math.round(Number(i[k]));
      if (!(n >= 0 && n <= 100)) throw fout(400, 'Kies een helderheid tussen 0 en 100%.');
      h[k] = n;
    }
  }
  return h;
}

// ---------- routes ----------

const schermData = () => ({
  boot: BOOT,
  versie: db.versie,
  locatie: db.locatie,
  berichten: db.berichten,
  fotos: db.fotos,
  instellingen: db.instellingen,
});

async function verwerk(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method;

  // --- scherm ---
  if (m === 'GET' && p === '/') {
    const sleutel = url.searchParams.get('sleutel');
    if (SCHERM_SLEUTEL && sleutel && gelijk(sleutel, SCHERM_SLEUTEL)) {
      res.setHeader('Set-Cookie', `scherm=${teken('scherm:' + SCHERM_SLEUTEL)}; Path=/; Max-Age=${10 * 365 * 86400}; HttpOnly; SameSite=Lax`);
    } else if (!magScherm(req)) {
      return stuur(res, 403, 'Dit scherm heeft een sleutel nodig: open /?sleutel=...');
    }
    return stuurBestand(res, path.join(PUBLIC_DIR, 'scherm.html'), 'text/html; charset=utf-8');
  }
  if (m === 'GET' && p === '/api/scherm') {
    if (!magScherm(req)) return stuur(res, 403, { fout: 'Geen toegang' });
    return stuur(res, 200, schermData());
  }
  const fotoMatch = p.match(/^\/fotos\/([a-f0-9]{16})\.jpg$/);
  if (m === 'GET' && fotoMatch) {
    if (!magScherm(req)) return stuur(res, 403, 'Geen toegang');
    return stuurBestand(res, path.join(FOTO_DIR, fotoMatch[1] + '.jpg'), 'image/jpeg', 'private, max-age=31536000, immutable');
  }

  // --- beheer ---
  if (m === 'GET' && p === '/beheer') return stuurBestand(res, path.join(PUBLIC_DIR, 'beheer.html'), 'text/html; charset=utf-8');

  if (m === 'POST' && p === '/api/inloggen') {
    const { wachtwoord } = await leesJson(req);
    if (!gelijk(wachtwoord || '', WACHTWOORD)) {
      await new Promise((r) => setTimeout(r, 800));
      throw fout(401, 'Dat wachtwoord klopt niet.');
    }
    const verloopt = Date.now() + SESSIE_DAGEN * 86400e3;
    return stuur(res, 200, { ok: true }, {
      'Set-Cookie': `sessie=${verloopt}.${teken('beheer:' + verloopt)}; Path=/; Max-Age=${SESSIE_DAGEN * 86400}; HttpOnly; SameSite=Lax`,
    });
  }
  if (m === 'POST' && p === '/api/uitloggen') {
    return stuur(res, 200, { ok: true }, { 'Set-Cookie': 'sessie=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax' });
  }

  if (!p.startsWith('/api/')) return stuur(res, 404, 'Niet gevonden');
  if (!isBeheerder(req)) throw fout(401, 'Log eerst in.');

  if (m === 'GET' && p === '/api/beheer') return stuur(res, 200, schermData());

  if (m === 'PUT' && p === '/api/locatie') {
    const b = await leesJson(req);
    const t = tekst(b.tekst, 200);
    if (!t) throw fout(400, 'Vul in wat er op het scherm moet staan.');
    db.locatie = { soort: tekst(b.soort, 40) || 'anders', tekst: t, sub: tekst(b.sub, 300) };
    bewaar();
    return stuur(res, 200, schermData());
  }

  if (m === 'PUT' && p === '/api/instellingen') {
    db.instellingen = controleerInstellingen(await leesJson(req));
    bewaar();
    return stuur(res, 200, schermData());
  }

  if (m === 'POST' && p === '/api/berichten') {
    const bericht = { id: nieuwId(), ...controleerBericht(await leesJson(req)), gemaakt: new Date().toISOString() };
    db.berichten.push(bericht);
    bewaar();
    return stuur(res, 200, schermData());
  }
  const berichtMatch = p.match(/^\/api\/berichten\/([a-f0-9]{16})$/);
  if (berichtMatch) {
    const i = db.berichten.findIndex((b) => b.id === berichtMatch[1]);
    if (i < 0) throw fout(404, 'Bericht niet gevonden.');
    if (m === 'PUT') db.berichten[i] = { ...db.berichten[i], ...controleerBericht(await leesJson(req)) };
    else if (m === 'DELETE') db.berichten.splice(i, 1);
    else throw fout(405, 'Niet toegestaan');
    bewaar();
    return stuur(res, 200, schermData());
  }

  if (m === 'POST' && p === '/api/fotos') {
    const b = await leesJson(req, 12 * 1024 * 1024);
    const match = typeof b.data === 'string' && b.data.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw fout(400, 'Alleen JPEG-foto\'s worden ondersteund.');
    const buf = Buffer.from(match[1], 'base64');
    if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) throw fout(400, 'Dit lijkt geen geldige foto.');
    const id = nieuwId();
    fs.writeFileSync(path.join(FOTO_DIR, id + '.jpg'), buf);
    db.fotos.push({ id, bijschrift: tekst(b.bijschrift, 200), inDia: b.inDia !== false, toegevoegd: new Date().toISOString() });
    bewaar();
    return stuur(res, 200, { ...schermData(), nieuweFoto: id });
  }
  const fotoBeheer = p.match(/^\/api\/fotos\/([a-f0-9]{16})$/);
  if (fotoBeheer && RE_ID.test(fotoBeheer[1])) {
    const id = fotoBeheer[1];
    const foto = db.fotos.find((f) => f.id === id);
    if (!foto) throw fout(404, 'Foto niet gevonden.');
    if (m === 'PUT') {
      const b = await leesJson(req);
      if (b.bijschrift !== undefined) foto.bijschrift = tekst(b.bijschrift, 200);
      if (typeof b.inDia === 'boolean') foto.inDia = b.inDia;
    } else if (m === 'DELETE') {
      db.fotos = db.fotos.filter((f) => f.id !== id);
      for (const b of db.berichten) if (b.fotoId === id) b.fotoId = null;
      fs.rm(path.join(FOTO_DIR, id + '.jpg'), { force: true }, () => {});
    } else throw fout(405, 'Niet toegestaan');
    bewaar();
    return stuur(res, 200, schermData());
  }

  throw fout(404, 'Niet gevonden');
}

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  verwerk(req, res).catch((err) => {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) stuur(res, status, { fout: status === 500 ? 'Er ging iets mis op de server.' : err.message });
  });
});

server.listen(PORT, () => {
  console.log(`Dagscherm draait op http://localhost:${PORT}/  —  beheer: http://localhost:${PORT}/beheer`);
  if (!process.env.BEHEER_WACHTWOORD) console.warn('Let op: geen BEHEER_WACHTWOORD ingesteld, het standaardwachtwoord "dagscherm" wordt gebruikt.');
});
