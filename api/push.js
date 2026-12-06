// Inscrição de notificações push (Web Push) dos terapeutas.
// Ações: key (chave pública), subscribe, unsubscribe.
import { neon } from '@neondatabase/serverless';
import crypto from 'crypto';

const sql = neon(process.env.DATABASE_URL);
const AUTH_SECRET = process.env.AUTH_SECRET;

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !AUTH_SECRET) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && Date.now() > payload.exp) return null;
    return payload;
  } catch { return null; }
}

async function ensureTables() {
  await sql(`CREATE TABLE IF NOT EXISTS public."push_subscriptions" (
    endpoint TEXT PRIMARY KEY,
    therapist_id TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now()
  )`);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.status(200).end();

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch {} }
  const { action } = body || {};

  try {
    // Chave pública VAPID: o painel só ativa o push se o servidor estiver configurado.
    if (action === 'key') {
      const publicKey = process.env.VAPID_PUBLIC_KEY;
      if (!publicKey || !process.env.VAPID_PRIVATE_KEY) {
        return res.status(503).json({ error: 'Push não configurado no servidor.' });
      }
      return res.json({ data: { publicKey }, error: null });
    }

    if (!AUTH_SECRET) return res.status(500).json({ error: 'Configuração do servidor incompleta (AUTH_SECRET).' });
    const auth = req.headers.authorization || '';
    const session = verifyToken(auth.startsWith('Bearer ') ? auth.slice(7) : '');
    if (!session || session.role !== 'therapist' || !session.id) {
      return res.status(401).json({ error: 'Não autenticado. Faça login novamente.' });
    }

    if (action === 'subscribe') {
      const sub = body.subscription || {};
      const endpoint = sub.endpoint, p256dh = sub.keys && sub.keys.p256dh, authKey = sub.keys && sub.keys.auth;
      if (typeof endpoint !== 'string' || !endpoint.startsWith('https://') || endpoint.length > 1000 ||
          typeof p256dh !== 'string' || typeof authKey !== 'string') {
        return res.status(400).json({ error: 'Inscrição inválida.' });
      }
      await ensureTables();
      // Se o aparelho já estava inscrito por outro terapeuta, passa a ser deste.
      await sql(
        `INSERT INTO public."push_subscriptions" (endpoint, therapist_id, p256dh, auth) VALUES ($1, $2, $3, $4)
         ON CONFLICT (endpoint) DO UPDATE SET therapist_id = EXCLUDED.therapist_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
        [endpoint, String(session.id), p256dh, authKey]
      );
      return res.json({ data: { ok: true }, error: null });
    }

    if (action === 'unsubscribe') {
      const endpoint = body.endpoint;
      if (typeof endpoint !== 'string') return res.status(400).json({ error: 'Endpoint inválido.' });
      await ensureTables();
      await sql(`DELETE FROM public."push_subscriptions" WHERE endpoint = $1 AND therapist_id = $2`, [endpoint, String(session.id)]);
      return res.json({ data: { ok: true }, error: null });
    }

    return res.status(400).json({ error: 'Ação inválida.' });
  } catch (e) {
    console.error('Push error:', e.message);
    return res.status(500).json({ data: null, error: e.message });
  }
}
