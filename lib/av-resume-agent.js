// lib/av-resume-agent.js — v221 · AVATAR LAB 2 (parte 2): la herramienta `avatar_resume` del agente
// =====================================================================================================================
// El agente puede LEER su currículum (lo que ha demostrado haciendo) y la carta, pero no inflarlos: aquí no hay ninguna acción que
// sume experiencia o suba un nivel — eso solo lo hace el trabajo de verdad, que se lee del historial.
//   get                          → rango, titular, cifras y las habilidades con su nivel, veces, días y última vez
//   skill { skill }              → una habilidad a fondo: qué le falta para subir y en qué conversaciones se demostró
//   refresh                      → vuelve a leer el historial ahora
//   card                         → qué enseña la carta, si se comparte (y dónde) y qué arte lleva
//   share { enable, user_said }  → crear / retirar el enlace PÚBLICO de la carta: solo si el usuario lo ha pedido en ESTE mensaje
//   art_plan { wishes }          → precio y texto de una ilustración para la carta (no gasta)
//   art_run { confirm:true, … }  → la pinta (UNA imagen) solo tras el sí del usuario al precio; queda en vista previa
//   art_use { id }               → qué arte lleva la carta ('' = la pose)
// ctx: { email, conv, userText, unattended, keys, general_provider }
// =====================================================================================================================
import R from './av-resume.js';
import C from './av-card.js';
import A from './av-card-art.js';
import K from './av-skills.js';
import { saidNow } from './av-agent.js';

export const RESUME_AGENT_BUILD = '221.0';
const LAB = '/avatar-lab.html';
const HOW = 'Measured from real work: every tool call that succeeded counts once as evidence of the skills it shows. Levels need repetitions AND distinct days (Intermedio 8 in 3 days · Avanzado 40 in 8 · Experto 150 in 20). Nothing here can be awarded by hand.';
const origin = () => { const e = String(process.env.BYTGON_PUBLIC_URL || '').replace(/\/+$/, ''); return /^https?:\/\//.test(e) ? e : ''; };
const day = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : null);
const brief = (s) => ({ id: s.id, name: s.name, area: (K.areaOf(s.id) || {}).name || '', level: s.label, uses: s.uses, days: s.days, last_used: day(s.last), ...(s.stale ? { stale: true } : {}), ...(s.validated ? { validated_by_user: true } : {}) });
const price = (e) => (e ? { painter: e.label || e.provider, model: e.model || null, usd: e.known ? e.total : null, known: !!e.known, free: !!e.free, images: 1 } : null);
function findSkill(cv, q) { const n = String(q || '').trim().toLowerCase(); if (!n) return null; return cv.skills.find((s) => s.id === n) || cv.skills.find((s) => s.name.toLowerCase() === n) || cv.skills.find((s) => s.name.toLowerCase().includes(n) || s.id.includes(n)) || null; }

export async function toolResume(args = {}, ctx = {}) {
  const action = String(args.action || 'get').toLowerCase(); const body = { keys: { ...(ctx.keys || {}) }, general_provider: ctx.general_provider || null };
  try {
    if (action === 'get' || action === 'skill' || action === 'refresh') {
      if (!R.available()) return { ok: false, code: 'no_history', error: 'The résumé needs the conversation history on this machine (a server or computer with disk).' };
      if (action === 'refresh') { const r = await R.refresh({ force: args.force === true }); return { ok: true, refreshed: true, rank: r.resume.rank.name, totals: r.resume.totals, read: r.stats || undefined }; }
      const g = await R.get({ wait: args.fresh === true }); const cv = g.resume; if (!cv) return { ok: true, empty: true, note: 'The history is being read for the first time: ask again in a moment.', refreshing: true };
      const shown = cv.skills.filter((s) => !s.hidden);
      if (action === 'skill') { const s = findSkill(cv, args.skill); if (!s) return { ok: false, code: 'no_skill', error: 'No demonstrated skill matches «' + String(args.skill || '').slice(0, 60) + '».', demonstrated: shown.slice(0, 40).map((x) => x.name) };
        return { ok: true, skill: { ...brief(s), attempts: s.tries, hidden_by_user: !!s.hidden, on_card: cv.featured.includes(s.id), next_level: s.next ? { level: s.next.label, more_successful_uses: s.next.ok, more_distinct_days: s.next.days } : null, evidence: (s.refs || []).map((r) => ({ conversation: r.conv, turn: r.turn, date: day(r.ts), open_url: '/admin.html?c=' + encodeURIComponent(r.conv) })) }, how_measured: HOW }; }
      const limit = Math.max(1, Math.min(60, Math.round(Number(args.limit) || 20)));
      return { ok: true, rank: cv.rank.name, rank_step: cv.rank.level + '/' + cv.rank.of, headline: cv.headline, totals: { skills: cv.totals.skills, expert: cv.totals.expert, advanced: cv.totals.advanced, days_worked: cv.totals.days, successful_jobs: cv.totals.ok, since: cv.totals.since, until: cv.totals.until },
        skills: shown.slice(0, limit).map(brief), more_skills: Math.max(0, shown.length - limit), areas: cv.areas.map((a) => ({ area: a.name, skills: a.skills, top_level: a.top })), on_card: cv.featured.map((id) => (cv.skills.find((s) => s.id === id) || {}).name).filter(Boolean),
        produced: cv.production, procedures_learned: ((cv.training && cv.training.procedures) || []).length, updated_at: cv.generatedAt, refreshing: !!g.refreshing, how_measured: HOW, open_url: LAB + '#/curriculum' };
    }
    if (action === 'card') {
      const [card, link, art] = await Promise.all([C.project({}), C.link(), A.list()]);
      return { ok: true, card: { name: card.name, kind: card.kind, rank: card.rank.name, headline: card.headline, skills: card.skills.map((s) => s.name + ' · ' + s.label), stats: Object.fromEntries(card.stats.map((s) => [s.id, s.value])), art: card.art.kind === 'art' ? 'illustration' : 'pose (' + card.art.pose + ')' },
        shared: link ? { path: link.path, ...(origin() ? { url: origin() + link.path } : {}), shows: link.show, views: link.views, since: link.createdAt } : null,
        illustrations: art.items.map((x) => ({ id: x.id, date: day(x.createdAt), in_use: x.id === art.use, cost_usd: x.cost })), painting: art.job && art.job.running ? true : undefined, last_error: art.job && art.job.error ? art.job.error : undefined,
        note: link ? 'Anyone with that link sees the card (only what "shows" allows) with live data.' : 'The card is not shared. The user creates the public link in Avatar Lab → Carta, or asks you to.', open_url: LAB + '#/carta' };
    }
    if (action === 'share') {
      if (ctx.unattended) return { ok: false, code: 'unattended', error: 'Sharing makes the card public: the user decides it, not a task running without them.' };
      const quote = String(args.user_said || '').slice(0, 300);
      if (!quote || !saidNow(ctx.userText, quote, [])) return { ok: false, code: 'needs_user', error: 'Creating or removing the PUBLIC link of the card is the user\'s decision. If they asked for it in THIS message, pass their exact words in user_said; otherwise tell them they can do it in Avatar Lab → Carta.', open_url: LAB + '#/carta' };
      if (args.enable === false) { const r = await C.share({ enable: false }); return { ok: true, shared: false, revoked: !!r.revoked, note: 'The link no longer works.' }; }
      const r = await C.share({ enable: true, regenerate: args.regenerate === true });
      return { ok: true, shared: true, path: r.link.path, ...(origin() ? { url: origin() + r.link.path } : { note_url: 'Prefix it with the address of this Bytgon.' }), shows: r.link.show, note: 'Give the user the link. They choose what it shows, or revoke it, in Avatar Lab → Carta.', open_url: LAB + '#/carta' };
    }
    if (action === 'art_plan' || action === 'art_run') {
      const art = { wishes: typeof args.wishes === 'string' ? args.wishes : '', useModel: args.use_model !== false, body };
      const p = await A.plan(art);
      if (action === 'art_plan') return { ok: true, price: price(p.estimate), sends: p.refs.map((r) => r.label), notes: p.notes, prompt: p.prompt, next_step: p.estimate ? 'Tell the user the price and what will be painted. Only after their yes: {action:"art_run", confirm:true' + (art.wishes ? ', wishes' : '') + '}.' : 'No painter is ready: the user connects or chooses one in Avatar Lab → Pintor.', open_url: LAB + '#/carta' };
      if (ctx.unattended) return { ok: false, code: 'unattended', error: 'Painting costs money and the user approves it: it is not done from a task running without them.' };
      if (args.confirm !== true) return { ok: false, code: 'needs_confirm', error: 'Painting can cost money: tell the user the price first and call again with confirm:true only after their yes.', price: price(p.estimate) };
      if (!p.estimate) return { ok: false, code: 'no_painter', error: 'No painter is ready: the user connects or chooses one in Avatar Lab → Pintor.', notes: p.notes };
      if (p.saved >= p.max) return { ok: false, code: 'full', error: 'There are already ' + p.max + ' saved illustrations: the user removes one in Avatar Lab → Carta first.' };
      A.start({ confirm: true, prompt: typeof args.prompt === 'string' ? args.prompt : '', ...art, email: ctx.email || '' });
      return { ok: true, started: true, price: price(p.estimate), note: 'Painting ONE illustration in the background (about a minute). It will appear in Avatar Lab → Carta as a preview: the user decides whether the card uses it. {action:"card"} tells how it goes.', open_url: LAB + '#/carta' };
    }
    if (action === 'art_use') { const r = await A.use({ id: String(args.id || '') }); return { ok: true, card_art: r.use ? 'illustration ' + r.use : 'pose', open_url: LAB + '#/carta' }; }
    return { ok: false, error: 'Unknown action. Use: get · skill · refresh · card · share · art_plan · art_run · art_use.' };
  } catch (e) { return { ok: false, code: (e && e.code) || 'error', error: String((e && e.message) || e).slice(0, 400) }; }
}
export default { RESUME_AGENT_BUILD, toolResume };
