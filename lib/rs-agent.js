// lib/rs-agent.js — 🐲 Bytgon · v212 (v213: cupo compartido de YouTube, TikTok por Composio) · REDES 2 · lo que el AGENTE puede hacer con las redes sociales del dueño
// =====================================================================
//   toolNetworks()        → social_networks: qué redes hay conectadas, como quién, qué admite cada una y qué avisos tiene
//   toolPost(args)        → social_post: publica AHORA un texto y/o un archivo en una o varias redes conectadas
// Hasta la v210 el agente solo podía publicar programando una tarea; ahora puede hacerlo en el momento, con el mismo motor que el
// panel y el planificador (lib/rs-publish.js). No conecta ni desconecta nada: eso lo hace el dueño en el panel.
// Publicar es público y no se deshace: la descripción de la herramienta le dice al modelo que solo lo haga cuando se lo han pedido.
// =====================================================================
import store from './rs-store.js';
import { NETWORKS, ORDER } from './rs-networks.js';
import { postMany } from './rs-api.js';
import { publicBase, isPublicBase } from './rs-core.js';

const KINDS = { text: 'texto', image: 'imagen', video: 'vídeo', link: 'enlace' };
function noteOf(id, acc) {
  if (acc && acc.broker === 'composio') return id === 'instagram' ? 'Conectado por Composio: publica imágenes y vídeos, también archivos de este equipo aunque la instalación no sea pública. No admite solo texto.' : (id === 'youtube' ? 'Conectado por Composio. Solo vídeo. Admite title y privacy (public | unlisted | private). OJO: el cupo diario de subidas es el de la app de Composio y lo comparten TODOS sus usuarios. Si la subida falla por cupo (code shared_quota) NO es un límite del usuario ni de su canal, puede pasar en su primera subida y reintentar no sirve hasta las 8:00 UTC: díselo tal cual, no te quedes esperando ni programes reintentos sin que te lo pida, y recomiéndale conectar YouTube por la vía «Con tu proyecto de Google» (Redes sociales → YouTube), que le da 100 subidas al día solo para él. Si el código es channel_limit, es otra cosa: el límite diario de su canal, que pone YouTube y ninguna app salta (esperar 24 horas). Repite siempre el mensaje literal del error.' : (id === 'tiktok' ? 'Conectado por Composio. Publica directo solo si la app de TikTok que hay detrás está auditada por TikTok; si no, el vídeo va a la bandeja de TikTok del usuario como borrador (mira «mode» y «note» en el resultado). En un borrador el texto NO viaja: dáselo para que lo pegue en la app.' : 'Conectado por Composio. Publica en la página elegida en el panel.'));
  if (id === 'tiktok') { const sc = String((acc && acc.scopes) || ''); return (sc ? /video\.publish/.test(sc) : true) ? 'Publica directo si la app está auditada por TikTok; si no, el vídeo va a la bandeja de TikTok del usuario como borrador y él pulsa Publicar en la app. En un borrador el texto NO viaja: dáselo para que lo pegue.' : 'El vídeo va a la bandeja de TikTok del usuario como borrador: él pulsa Publicar en la app (dilo al terminar). El texto NO viaja con el borrador: dáselo para que lo pegue.'; }
  if (id === 'x') return 'X cobra cada publicación a la cuenta de desarrollador del usuario: 0,015 $; 0,20 $ si el texto lleva un enlace. Avísale del coste antes de publicar.';
  if (id === 'instagram' || id === 'threads') return 'Los archivos tienen que estar en una dirección https pública (la de esta instalación, si es pública).' + (id === 'instagram' ? ' No admite solo texto.' : '');
  if (id === 'youtube') return 'Solo vídeo. Admite title y privacy (public | unlisted | private). 100 subidas al día (cupo de su propio proyecto de Google). Si falla con code channel_limit es el límite diario del canal, que pone YouTube: esperar 24 horas.';
  if (id === 'linkedin') return 'Publica en el perfil del usuario. La conexión caduca a los 60 días.';
  if (id === 'facebook') return 'Publica en la página elegida en el panel.';
  return '';
}
export function toolNetworks() {
  const base = publicBase(null); const list = ORDER.map((id) => {
    const n = NETWORKS[id]; const acc = store.accountOf(id); const exp = acc && Number(acc.expires_at) ? Number(acc.expires_at) : 0;
    return { network: id, label: n.label, connected: !!acc, ...(acc ? { ...(acc.broker ? { via: acc.broker } : {}), account: (acc.account && (acc.account.handle || acc.account.name)) || null, ...(id === 'linkedin' && exp ? { expires_in_days: Math.floor((exp - Date.now()) / 86400e3) } : {}) } : {}), accepts: Object.keys(n.can).filter((k) => n.can[k]).map((k) => KINDS[k] || k), ...(noteOf(id, acc) ? { note: noteOf(id, acc) } : {}) };
  });
  const connected = list.filter((x) => x.connected).map((x) => x.network);
  return { ok: true, connected, networks: list, public_address: isPublicBase(base) ? base : null,
    how_to_connect: 'El usuario conecta sus redes en el panel: barra lateral → «Redes Sociales» → elige la red y sigue la guía. Facebook e Instagram se conectan con un clic por la vía «Con Composio» (solo pide pegar una vez su clave de API de Composio, que es gratis). YouTube: lo más fiable es «Con tu proyecto de Google» (su propio proyecto, sin dominio ni dirección de retorno, 100 subidas al día solo suyas); por Composio también va con un clic, pero con el cupo de subidas compartido entre todos los usuarios de Composio. TikTok: con su propia app de TikTok (los vídeos llegan a su bandeja como borrador) o por Composio si su Composio ofrece TikTok con app propia (la pantalla se lo pregunta a Composio y lo dice). Telegram, Discord, Bluesky y Mastodon tardan un minuto y no piden app de desarrollador. El agente no puede conectarlas por él. Si el usuario tiene el conector MCP de Composio en Conectores y ha conectado allí una red que aquí no lo está, puedes usar las herramientas de ese conector cuando te lo pida.',
    ...(connected.length ? {} : { hint: 'No hay ninguna red conectada todavía.' }) };
}
export async function toolPost(args = {}) {
  let nets = args.networks != null ? args.networks : args.network;
  if (typeof nets === 'string') nets = nets.toLowerCase() === 'all' ? ORDER.filter((id) => !!store.accountOf(id)) : nets.split(/[\s,;]+/);
  nets = [...new Set((Array.isArray(nets) ? nets : []).map((x) => String(x || '').toLowerCase().trim()).filter(Boolean))];
  if (!nets.length) return { ok: false, error: 'Falta «networks»: la lista de redes en las que publicar (mira social_networks para ver cuáles están conectadas).' };
  const unknown = nets.filter((x) => !NETWORKS[x]); if (unknown.length) return { ok: false, error: 'No conozco estas redes: ' + unknown.join(', ') + '. Las que hay: ' + ORDER.join(', ') + '.' };
  const caption = String(args.caption != null ? args.caption : (args.text != null ? args.text : '')).trim(); const media_url = String(args.media_url || args.media || args.file || '').trim();
  if (!caption && !media_url) return { ok: false, error: 'No hay nada que publicar: pasa «caption» (el texto) y/o «media_url» (el archivo).' };
  const out = await postMany({ networks: nets, caption, title: args.title ? String(args.title) : '', media_url: media_url || undefined, media_type: args.media_type ? String(args.media_type) : (media_url ? '' : 'text'), privacy: args.privacy ? String(args.privacy) : '', mode: args.mode ? String(args.mode) : '', link: args.link ? String(args.link) : '', alt: args.alt ? String(args.alt) : '', ai_generated: args.ai_generated === true }, { base: publicBase(null), by: 'agent' });
  return { ...out, summary: out.results.map((r) => (r.ok ? '✓ ' + (r.label || r.network) + (r.url ? ': ' + r.url : '') + (r.note ? ' — ' + r.note : '') : '✗ ' + (r.label || r.network) + ': ' + (r.error || 'no se pudo publicar'))).join('\n') };
}
export default { toolNetworks, toolPost };
