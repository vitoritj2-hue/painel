// Envia o aviso de sessão (push) para os terapeutas, mesmo com o painel fechado.
// Chamado de tempos em tempos por um agendador externo (GitHub Actions ou cron-job.org)
// com o cabeçalho "Authorization: Bearer <CRON_SECRET>".
import { neon } from '@neondatabase/serverless';
import webpush from 'web-push';
import crypto from 'crypto';

const sql = neon(process.env.DATABASE_URL);
const HORAS_AVISO = 6;
const FUSO = 'America/Sao_Paulo';

// Horário "de parede" de São Paulo (sem depender do fuso do servidor), em minutos desde 1970.
function paredeSP(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: FUSO, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, min: Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 60000 };
}
function minutosDaSessao(data, hora) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(data || ''), h = /^(\d{2}):(\d{2})/.exec(hora || '');
  if (!m || !h) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +h[1], +h[2]) / 60000;
}
function quando(falta) {
  if (falta <= 0) return 'agora';
  if (falta < 60) return `em ${falta} min`;
  const h = Math.floor(falta / 60), m = falta % 60;
  return `em ${h}h${m ? String(m).padStart(2, '0') : ''}`;
}
function iguais(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export default async function handler(req, res) {
  const segredo = process.env.CRON_SECRET;
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!segredo || !pub || !priv) return res.status(503).json({ error: 'Push não configurado (CRON_SECRET / VAPID_*).' });
  const auth = req.headers.authorization || '';
  if (!iguais(auth.startsWith('Bearer ') ? auth.slice(7) : '', segredo)) return res.status(401).json({ error: 'Não autorizado.' });

  try {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:contato@example.com', pub, priv);
    await sql(`CREATE TABLE IF NOT EXISTS public."push_subscriptions" (endpoint TEXT PRIMARY KEY, therapist_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT now())`);
    await sql(`CREATE TABLE IF NOT EXISTS public."push_avisos" (chave TEXT PRIMARY KEY, enviado_em TIMESTAMPTZ DEFAULT now())`);
    await sql(`DELETE FROM public."push_avisos" WHERE enviado_em < now() - interval '3 days'`);

    const agoraMs = Date.now();
    const hoje = paredeSP(agoraMs), amanha = paredeSP(agoraMs + 24 * 3600 * 1000);

    const subs = await sql(`SELECT endpoint, therapist_id, p256dh, auth FROM public."push_subscriptions"`);
    if (!subs.length) return res.json({ ok: true, sessoes: 0, enviados: 0, motivo: 'nenhum aparelho inscrito' });
    const subsPorTerapeuta = new Map();
    for (const s of subs) { const k = String(s.therapist_id); if (!subsPorTerapeuta.has(k)) subsPorTerapeuta.set(k, []); subsPorTerapeuta.get(k).push(s); }

    // sessões de hoje e de amanhã (a janela de 6h nunca passa disso)
    const agenda = await sql(`SELECT * FROM public."agendamentos" WHERE "date"::text >= $1 AND "date"::text <= $2`, [hoje.data, amanha.data]);
    const candidatas = [];
    for (const a of agenda) {
      const ini = minutosDaSessao(String(a.date).slice(0, 10), String(a.time));
      if (ini === null) continue;
      const falta = ini - hoje.min;
      if (falta >= 0 && falta <= HORAS_AVISO * 60) candidatas.push({ a, falta, hora: String(a.time).slice(0, 5) });
    }
    if (!candidatas.length) return res.json({ ok: true, sessoes: 0, enviados: 0 });

    // quem atende cada paciente / casal
    const ids = [...new Set(candidatas.map(c => String(c.a.patientId)))];
    const donos = new Map();
    for (const tabela of ['fichas_triagem', 'fichas_casal']) {
      const rows = await sql(`SELECT id::text AS id, "therapistId" FROM public."${tabela}" WHERE id::text = ANY($1::text[])`, [ids]);
      for (const r of rows) donos.set(String(r.id), String(r.therapistId));
    }

    // agrupa por terapeuta, só quem tem aparelho inscrito; reserva cada aviso (não repete)
    const porTerapeuta = new Map();
    for (const c of candidatas.sort((x, y) => x.falta - y.falta)) {
      const t = donos.get(String(c.a.patientId));
      if (!t || !subsPorTerapeuta.has(t)) continue;
      const chave = `${t}:${c.a.id}:${String(c.a.date).slice(0, 10)}T${c.hora}`;
      const novo = await sql(`INSERT INTO public."push_avisos" (chave) VALUES ($1) ON CONFLICT (chave) DO NOTHING RETURNING chave`, [chave]);
      if (!novo.length) continue;
      if (!porTerapeuta.has(t)) porTerapeuta.set(t, []);
      porTerapeuta.get(t).push(c);
    }

    let enviados = 0, removidos = 0;
    for (const [t, lista] of porTerapeuta) {
      // Sem nome de paciente: a notificação aparece na tela bloqueada do celular.
      const payload = lista.length === 1
        ? { title: `Sessão ${quando(lista[0].falta)}`, body: `Às ${lista[0].hora}${lista[0].a.mode ? ' — ' + lista[0].a.mode : ''}` }
        : { title: `${lista.length} sessões nas próximas ${HORAS_AVISO} horas`, body: lista.slice(0, 4).map(c => `${c.hora}${c.a.mode ? ' (' + c.a.mode + ')' : ''}`).join(' · ') };
      payload.tag = 'transformar-notif';
      payload.url = '/';
      for (const s of subsPorTerapeuta.get(t)) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 2 * 3600 });
          enviados++;
        } catch (e) {
          if (e && (e.statusCode === 404 || e.statusCode === 410)) { // aparelho desinstalou/revogou
            await sql(`DELETE FROM public."push_subscriptions" WHERE endpoint = $1`, [s.endpoint]);
            removidos++;
          } else console.error('Falha ao enviar push:', e && (e.statusCode || e.message));
        }
      }
    }
    return res.json({ ok: true, sessoes: candidatas.length, terapeutas: porTerapeuta.size, enviados, removidos });
  } catch (e) {
    console.error('Cron avisos error:', e.message);
    return res.status(500).json({ error: e.message });
  }
}
