// lib/pv-guide.js — 🐲 Bytgon · v209 · GUÍA «gratis, con suscripción y barato»: qué se puede usar, cuánto da y dónde lo dice la compañía
// =====================================================================
// Son DATOS, no opinión: cada entrada sale de la documentación oficial del servicio, leída el 16-nov-2026 (el resumen está en
// README_PROVEEDORES.md). Los precios y los límites cambian: por
// eso cada tarjeta enseña su fuente y la fecha de comprobación, y lo que no se pudo comprobar de primera mano se dice («sin comprobar»).
//
//   ROUTES  vías para imágenes, vídeo, texto y voz · cost: 'free' (gratis) | 'sub' (con una suscripción que ya pagas) | 'cheap' (barato)
//   SUBS    suscripciones y cuentas que valen en Bytgon (vista Cuentas)
//   NOT     lo que no se puede, y por qué (con la fuente)
// Campos de una vía: provider = proveedor de chat de Bytgon · vault = id en el almacén de keys · mcp = id en el centro de conexiones ·
// engine_image / engine_video = id de la vía en el motor de medios (para «usar siempre para…») · in_bytgon:false = aún no integrada.
// =====================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PV_GUIDE_BUILD = '209.0';
export const VERIFIED = '2026-11-16';
export const VERIFIED_TEXT = '16 de noviembre de 2026';

export const ROUTES = [
  /* ───── gratis ───── */
  { id: 'cloudflare', name: 'Cloudflare Workers AI', cost: 'free', kinds: ['image', 'text', 'voice'], provider: 'cloudflare', engine_image: 'cloudflare',
    what: '10.000 «neurons» gratis al día: unas 170 imágenes de 1024 px con FLUX schnell (o texto y voz con el mismo cupo). Se renueva cada día.',
    limit: 'Al agotarlo, las peticiones fallan hasta las 00:00 UTC; no cobra si sigues en el plan gratuito.', caveat: 'Hace falta una cuenta de Cloudflare, su identificador de cuenta y un token con permiso de Workers AI.',
    src: 'https://developers.cloudflare.com/workers-ai/platform/pricing/' },
  { id: 'aihorde', name: 'AI Horde', cost: 'free', kinds: ['image'], vault: 'aihorde', engine_image: 'aihorde', no_key: true,
    what: 'Una red de voluntarios que genera imágenes gratis, sin registro (Z-Image Turbo, FLUX schnell, SDXL…). También edita a partir de una imagen.',
    limit: 'Hay cola: de unos segundos a varios minutos. Sin «kudos» el tamaño queda en torno a 576–768 px.', caveat: 'Con la clave anónima, tus imágenes se comparten con el conjunto abierto LAION. Con una clave gratuita propia (aihorde.net/register) no se comparten y tienes más prioridad.',
    src: 'https://github.com/Haidra-Org/AI-Horde' },
  { id: 'pollinations', name: 'Pollinations (sin clave)', cost: 'free', kinds: ['image'], engine_image: 'pollinations', no_key: true,
    what: 'Imágenes sin registro ni clave. Es el último recurso de Bytgon cuando no hay nada más conectado.',
    limit: 'Un solo modelo, 768×768 como máximo, un pequeño logotipo y una imagen cada 45 segundos por instalación.', src: 'https://github.com/pollinations/pollinations/blob/master/APIDOCS.md' },
  { id: 'bigmodel', name: 'BigModel (Zhipu)', cost: 'free', kinds: ['image', 'video'], vault: 'bigmodel', engine_image: 'bigmodel', engine_video: 'bigmodel',
    what: 'Sus modelos cogview-3-flash (imagen) y cogvideox-flash (vídeo) son gratuitos por API. Es el único modelo de vídeo con precio «gratis» en una tarifa oficial.',
    limit: 'Límites de concurrencia por cuenta (solo se ven en su consola: sin comprobar).', caveat: 'Es la plataforma china de Zhipu: puede pedir un teléfono chino al darse de alta (sin comprobar) y las imágenes llevan marca de agua por defecto.',
    src: 'https://docs.bigmodel.cn/cn/guide/start/pricing' },
  { id: 'zai', name: 'Z.ai (GLM Flash)', cost: 'free', kinds: ['text'], provider: 'zai', model: 'glm-4.7-flash',
    what: 'GLM-4.7-Flash, GLM-4.5-Flash y GLM-4.6V-Flash (este con visión) son gratuitos por API: sirven para el agente, con herramientas.',
    limit: 'Los límites de ritmo solo se ven en su consola (sin comprobar).', src: 'https://docs.z.ai/guides/overview/pricing' },
  { id: 'groq', name: 'Groq', cost: 'free', kinds: ['text', 'voice'], provider: 'groq',
    what: 'Plan gratuito con modelos de texto muy rápidos y Whisper para transcribir audio.', limit: 'Límites diarios por modelo (por ejemplo, 1.000 peticiones al día en los modelos grandes y unas 8 horas de audio al día en Whisper).',
    src: 'https://console.groq.com/docs/rate-limits' },
  { id: 'openrouter_free', name: 'OpenRouter (modelos «:free»)', cost: 'free', kinds: ['text'], provider: 'openrouter', brand: 'openrouter',
    what: 'Una docena larga de modelos de texto gratuitos, todos con herramientas. Se eligen en Modelos filtrando por «Gratis».',
    limit: '50 peticiones al día (1.000 si alguna vez compraste 10 créditos) y 20 por minuto.', src: 'https://openrouter.ai/docs/api-reference/limits' },
  { id: 'gemini_free', name: 'Google Gemini (capa gratuita)', cost: 'free', kinds: ['text', 'voice'], provider: 'gemini', brand: 'gemini',
    what: 'Texto y voz gratis con límites diarios, con una key de Google AI Studio.',
    caveat: 'Dos avisos: sus condiciones no permiten la capa gratuita para usuarios del Espacio Económico Europeo (España incluida), ahí solo vale la de pago; y desde 2026 ya no incluye imágenes ni vídeo.',
    src: 'https://ai.google.dev/gemini-api/docs/terms' },
  { id: 'local_image', name: 'Tu propio equipo', cost: 'free', kinds: ['image'], vault: 'local_image', engine_image: 'local_image', brand: 'ollama',
    what: 'Si tienes tarjeta gráfica, LocalAI o stable-diffusion.cpp (sd-server) generan imágenes sin coste por uso. Bytgon les habla con el formato de imágenes de OpenAI.',
    limit: 'Lo que dé tu equipo.', caveat: 'Se activa poniendo la dirección del servidor (BYTGON_IMAGE_BASE_URL) en Proveedores → Servicios auxiliares.',
    src: 'https://github.com/leejet/stable-diffusion.cpp' },

  /* ───── con una suscripción que ya pagas ───── */
  { id: 'poe', name: 'Poe', cost: 'sub', kinds: ['image', 'video', 'text', 'voice'], provider: 'poe', engine_image: 'poe', engine_video: 'poe',
    what: 'Su API gasta los puntos de tu suscripción, sin coste aparte: texto, imágenes (GPT Image 2, Nano Banana, FLUX 2, Ideogram y los Seedream y Dreamina de ByteDance) y vídeo (Veo 3.1, Kling 3, Runway Gen-4.5, Grok Imagine).',
    limit: '10.000 puntos al día en el plan básico; de 660.000 a 8,25 millones al mes en los de pago. 500 peticiones por minuto.', caveat: 'El vídeo va por su API documentada; las imágenes, por sus bots de chat (sin probar con una cuenta real).',
    src: 'https://creator.poe.com/docs/external-applications/external-application-guide' },
  { id: 'minimax', name: 'MiniMax (M Plan)', cost: 'sub', kinds: ['text', 'image', 'video', 'voice'], provider: 'minimax', engine_image: 'minimax', engine_video: 'minimax',
    what: 'Tarifa plana en tres planes (Go, Explore y Build: 22, 55 y 132 $ al mes con la oferta vigente): texto, imágenes y voz en todos, y vídeo en Explore y Build. Todo comparte una cuota semanal.',
    limit: 'Imagen y vídeo solo cuentan para la cuota semanal; el texto, además, para una ventana de 5 horas.', caveat: 'Su documentación lo admite en cualquier herramienta compatible con OpenAI, para uso individual e interactivo (para producción recomienda el pago por uso).',
    src: 'https://platform.minimax.io/docs/m-plan/faq' },
  { id: 'nanogpt', name: 'NanoGPT', cost: 'sub', kinds: ['text', 'image'], provider: 'nanogpt', engine_image: 'nanogpt',
    what: 'Suscripción de 12 $ al mes: 60 millones de tokens de entrada a la semana en modelos abiertos y hasta 100 imágenes al día en sus modelos incluidos.',
    caveat: 'Para uso personal, no comercial (lo dicen sus condiciones).', src: 'https://nano-gpt.com/pricing' },
  { id: 'google_credits', name: 'Google AI Pro y Ultra', cost: 'sub', kinds: ['image', 'video', 'text'], provider: 'gemini', engine_image: 'gemini', brand: 'gemini',
    what: 'Tu suscripción de Google trae créditos mensuales para la API de Gemini (10 $ en AI Pro; 40 $ y 100 $ en los Ultra): valen para imágenes (Nano Banana) y vídeo con tu key de siempre.',
    caveat: 'Hay que activar la facturación de la API con un prepago mínimo de 5 $, y reclamar los créditos en el Google Developer Program.',
    src: 'https://blog.google/innovation-and-ai/technology/developers-tools/google-cloud-credits-gdp-ai-studio/' },
  { id: 'dreamina_cli', name: 'Dreamina (tu suscripción)', cost: 'sub', kinds: ['image', 'video'], brand: 'dreamina', cli: 'dreamina',
    what: 'ByteDance ofrece un CLI oficial pensado para agentes: tu Bytgon genera imágenes (Seedream) y vídeo (Seedance) con los créditos de tu cuenta de Dreamina. Se instala en el servidor y se inicia sesión una vez con un código.',
    limit: 'Gasta los créditos de tu cuenta, igual que su web.', caveat: 'No hay API ni otra forma permitida de usar la suscripción desde fuera: solo este CLI. El nuevo «Canvas CLI» está en beta privada para suscriptores Advanced.',
    how: 'Sigue los pasos de su página oficial para instalarlo e iniciar sesión; después pídele al agente «hazlo con Dreamina». El agente lee las instrucciones que instala el propio CLI.',
    src: 'https://dreamina.capcut.com/tools/dreamina-cli' },
  { id: 'runway', name: 'Runway', cost: 'sub', kinds: ['video', 'image'], mcp: 'runway', brand: 'runway',
    what: 'Con su conector oficial, el agente genera vídeo e imagen con los créditos de tu plan de Runway (Gen-4.5, Seedance 2.5, Kling, Veo, GPT Image 2…).',
    how: 'Se conecta en el Centro de conexiones con tu cuenta de Runway.', src: 'https://runwayml.com/mcp' },
  { id: 'luma', name: 'Luma (Dream Machine)', cost: 'sub', kinds: ['video', 'image'], mcp: 'luma', brand: 'luma',
    what: 'Conector oficial: imágenes y vídeo con lo incluido en tu plan de Luma.', how: 'Se conecta en el Centro de conexiones con tu cuenta de Luma.', src: 'https://lumalabs.ai/mcp' },
  { id: 'pika', name: 'Pika', cost: 'sub', kinds: ['video'], mcp: 'pika', brand: 'pika',
    what: 'Conector oficial: vídeo con los créditos de tu cuenta de Pika.', how: 'Se conecta en el Centro de conexiones con tu cuenta de Pika.', src: 'https://pika.art/mcp' },
  { id: 'krea', name: 'Krea', cost: 'sub', kinds: ['image', 'video'], mcp: 'krea', brand: 'krea',
    what: 'Conector oficial: imágenes y vídeo con las unidades de cómputo de tu plan de Krea.', how: 'Se conecta en el Centro de conexiones con tu cuenta de Krea.', src: 'https://www.krea.ai/docs/developers/mcp' },
  { id: 'magnific', name: 'Magnific (antes Freepik)', cost: 'sub', kinds: ['image', 'video'], mcp: 'magnific', brand: 'magnific',
    what: 'Conector oficial: comparte el mismo saldo de créditos que su aplicación (imágenes, vídeo y mejora de resolución).', how: 'Se conecta en el Centro de conexiones con tu cuenta de Magnific.', src: 'https://docs.freepik.com/modelcontextprotocol' },
  { id: 'suno', name: 'Suno', cost: 'sub', kinds: ['music'], mcp: 'suno', brand: 'suno',
    what: 'Conector oficial: canciones con los créditos de tu cuenta de Suno (también con el plan gratuito). Quedan guardadas en tu biblioteca.', how: 'Se conecta en el Centro de conexiones con tu cuenta de Suno.', src: 'https://suno.com/mcp' },

  /* ───── barato ───── */
  { id: 'pollinations_key', name: 'Pollinations (con clave)', cost: 'cheap', kinds: ['image', 'video'], vault: 'pollinations', engine_image: 'pollinations_key', engine_video: 'pollinations_key', brand: 'pollinations',
    what: 'De lo más barato que hay: 0,002 $ por imagen con FLUX schnell y 0,004 $ con Z-Image Turbo, sin logotipo y con edición a partir de imágenes.',
    limit: 'Mil imágenes salen por unos 2–4 $.', caveat: 'Al darte de alta regalan un saldo inicial por completar unas misiones (una sola vez). El vídeo solo va con saldo de pago.',
    src: 'https://github.com/pollinations/pollinations/blob/main/APIDOCS.md' },
  { id: 'byteplus', name: 'BytePlus · Seedream y Seedance (ByteDance)', cost: 'cheap', kinds: ['image', 'video'], vault: 'byteplus', engine_image: 'byteplus', engine_video: 'byteplus',
    what: 'La API oficial de ByteDance fuera de China. Imágenes con Seedream 5 desde 0,018 $ y vídeo con Seedance desde 0,10 $ por 5 s en 720p (Seedance 2.0, con audio, desde 0,38 $).',
    limit: 'Mil imágenes, unos 18–20 $. Cien vídeos de 5 s, desde 10 $.', caveat: 'España está entre los países admitidos. Los Seedance 2.x piden tener más de 30 $ de saldo.',
    src: 'https://docs.byteplus.com/en/docs/modelark/model-pricing' },
  { id: 'xai', name: 'xAI · Grok Imagine', cost: 'cheap', kinds: ['video'], provider: 'xai', engine_video: 'xai',
    what: 'Vídeo desde 0,02 $ por segundo con grok-imagine-video-1.5-lite: 0,10 $ por un vídeo de 5 s.', limit: 'Cien vídeos de 5 s, unos 10 $.', src: 'https://docs.x.ai/developers/pricing' },
  { id: 'fal', name: 'fal.ai y Replicate', cost: 'cheap', kinds: ['image', 'video'], vault: 'fal', engine_image: 'fal', engine_video: 'fal',
    what: 'FLUX schnell a unos 0,003 $ por imagen (mil imágenes, 3 $) y un catálogo enorme de modelos de vídeo de pago por uso.', src: 'https://fal.ai/pricing' },
  { id: 'openrouter_media', name: 'OpenRouter (imagen y vídeo)', cost: 'cheap', kinds: ['image', 'video'], provider: 'openrouter', engine_image: 'openrouter', engine_video: 'openrouter', brand: 'openrouter',
    what: 'Con la misma cuenta del chat: 68 modelos de imagen y 32 de vídeo (Seedance, Veo, Wan…) al precio de cada proveedor más un 5,5 %.', src: 'https://openrouter.ai/docs/guides/overview/multimodal/video-generation' },
];

/* suscripciones y cuentas que valen en Bytgon (vista Cuentas). El ⭐ Bytgon Router no está aquí: va siempre aparte y el primero. */
export const SUBS = [
  { id: 'chatgpt_plan', name: 'ChatGPT (Plus, Pro, Business…)', account: true, what: 'Conversar y usar herramientas, leer imágenes y buscar en la web con los modelos de tu plan, sin saldo de API. No crea imágenes, vídeo ni voz por esta vía.', src: 'https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations' },
  { id: 'poe', name: 'Poe', what: 'Su API gasta los puntos de tu suscripción: texto, imágenes (incluidos Seedream y Dreamina de ByteDance) y vídeo (Veo, Kling, Runway).', src: 'https://creator.poe.com/docs/external-applications/external-application-guide' },
  { id: 'minimax', name: 'MiniMax (M Plan)', what: 'Tarifa plana: texto, imágenes y voz en todos los planes; vídeo en los planes Explore y Build. Para uso individual e interactivo.', src: 'https://platform.minimax.io/docs/m-plan/faq' },
  { id: 'nanogpt', name: 'NanoGPT', what: 'Suscripción con modelos abiertos de texto y hasta 100 imágenes al día. Para uso personal.', src: 'https://nano-gpt.com/pricing' },
  { id: 'gemini', name: 'Google AI Pro y Ultra', what: 'Tu suscripción trae créditos mensuales para la API de Gemini (10, 40 o 100 $): texto, imágenes y vídeo con tu key de siempre.', src: 'https://blog.google/innovation-and-ai/technology/developers-tools/google-cloud-credits-gdp-ai-studio/' },
  { id: 'anthropic', name: 'Claude Max, Ultra o Team', what: 'Tu plan incluye créditos mensuales para la API (100 $ en Max, 200 $ en Ultra, hasta 500 $ en Team). Se reclaman una vez en claude.ai → Ajustes → Facturación; después tu key de Anthropic de siempre los gasta primero.', src: 'https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers' },
  { id: 'mistral', name: 'Mistral (Le Chat)', what: 'El uso mensual incluido en tu plan de Mistral es compartido con su API: con una key de su consola lo usas desde aquí.', src: 'https://docs.mistral.ai/admin/billing-usage/subscriptions' },
  { id: 'openrouter', name: 'OpenRouter', oauth: true, what: 'Entras con tu cuenta y OpenRouter crea una key tuya para este Bytgon. Texto, imágenes y vídeo con tus créditos; tiene modelos de texto gratuitos.', src: 'https://openrouter.ai/docs/guides/overview/auth/oauth' },
  { id: 'ollama_cloud', name: 'Ollama', what: 'Con tu cuenta de Ollama, una key da acceso a sus modelos abiertos en la nube (los planes de pago incluyen uso mensual).', src: 'https://docs.ollama.com/api/authentication' },
];

export const NOT = [
  { id: 'chatgpt_media', brand: 'openai', kinds: ['image', 'video'], name: 'Crear imágenes o vídeo con el plan de ChatGPT', why: 'OpenAI no lo admite en la vía para aplicaciones de terceros: su documentación lista la generación de imágenes entre las herramientas no admitidas (solo hay texto, lectura de imágenes y búsqueda web). Y su API de vídeo (Sora) se cerró el 24 de septiembre de 2026.', src: 'https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations' },
  { id: 'dreamina_api', brand: 'dreamina', kinds: ['image', 'video'], name: 'Conectar la suscripción de Dreamina o CapCut por API', why: 'No existe una API ni un inicio de sesión para aplicaciones de terceros, y sus condiciones prohíben automatizar el servicio salvo por las vías que ellos ofrecen. La vía permitida es su CLI oficial para agentes (arriba); y los mismos modelos, de pago por uso, están en BytePlus y en Poe.', src: 'https://www.capcut.com/clause/dreamina-terms-of-service' },
  { id: 'gemini_free_media', brand: 'gemini', kinds: ['image', 'video'], name: 'Imágenes o vídeo gratis con Gemini', why: 'La capa gratuita de la API de Gemini ya no incluye ningún modelo de imagen ni de vídeo (figuran como «no disponible»). Sí valen los créditos mensuales de Google AI Pro y Ultra.', src: 'https://ai.google.dev/gemini-api/docs/pricing' },
  { id: 'coding_plans', brand: 'zai', kinds: ['text'], name: 'Planes «de programación» de Z.ai, Kimi o Alibaba', why: 'Sus condiciones los limitan a sus herramientas o a uso interactivo: Z.ai prohíbe usar su Coding Plan como API general y Alibaba, para el servidor de una aplicación propia. Por eso no se ofrecen aquí (sí los modelos gratuitos de Z.ai).', src: 'https://docs.z.ai/legal-agreement/subscription-terms' },
];
/* vista Cuentas: lo que no se puede conectar con una cuenta (lo de la v207, que sigue vigente) + lo nuevo */
export const NOT_ACCOUNTS = [
  { id: 'anthropic', name: 'Iniciar sesión con tu cuenta de Claude (Pro, Max…)', why: 'Anthropic no permite que aplicaciones de terceros ofrezcan el inicio de sesión de Claude.ai ni que usen las credenciales de sus planes. Por eso Claude va en Bytgon solo por API (que es lo que Anthropic indica); arriba tienes cómo aprovechar los créditos de tu plan.', src: 'https://code.claude.com/docs/en/legal-and-compliance' },
  { id: 'google', brand: 'gemini', name: 'Iniciar sesión con Gemini CLI o Antigravity', why: 'Google considera una infracción de sus condiciones usar ese inicio de sesión desde herramientas de terceros y avisa de que puede suspender la cuenta.', src: 'https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/tos-privacy.md' },
  { id: 'dreamina', brand: 'dreamina', name: 'La suscripción de Dreamina o CapCut por API', why: 'No tiene API ni inicio de sesión para terceros. La vía permitida es su CLI oficial para agentes (está en Medios → Gratis y barato → Con suscripción).', src: 'https://dreamina.capcut.com/tools/dreamina-cli' },
  { id: 'github', name: 'GitHub Copilot', why: 'GitHub cerró GitHub Models el 30 de julio de 2026. Para usar una suscripción de Copilot ofrece su SDK, que trae su propio motor de agente: todavía no está integrado en Bytgon.', src: 'https://docs.github.com/en/copilot/how-tos/copilot-sdk/auth/authenticate' },
];

/* ───── estado de cada vía en ESTA instalación (solo lecturas) ───── */
/** ¿Está instalado el CLI oficial de Dreamina en este servidor? Mira su carpeta y los sitios habituales del ejecutable; no ejecuta nada. */
export function dreaminaCli() {
  const home = (() => { try { return os.homedir(); } catch { return ''; } })();
  const skill = [path.join(home, '.dreamina_cli', 'dreamina', 'SKILL.md'), path.join(home, '.dreamina_cli', 'dreamina-canvas-cli', 'SKILL.md'), path.join(home, '.dreamina_cli', 'SKILL.md')].find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
  const dirs = [...String(process.env.PATH || '').split(':'), path.join(home, '.local', 'bin'), path.join(home, '.dreamina_cli', 'bin'), '/usr/local/bin'].filter(Boolean);
  let bin = null; for (const name of ['dreamina', 'dreamina-canvas']) { for (const d of dirs) { const p = path.join(d, name); try { fs.accessSync(p, fs.constants.X_OK); bin = p; break; } catch {} } if (bin) break; }
  return { installed: !!(bin || skill), bin, skill };
}
function mcpConnected(id) { try { const f = path.join(process.env.BYTGON_PROJECT_ROOT || process.cwd(), '.skills', 'mcp_connectors', id + '.json'); if (!fs.existsSync(f)) return false; const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j && j.status === 'connected'; } catch { return false; } }

/** Guía para la suite. hasKey(id) = ¿hay credencial de ese proveedor de chat? · hasVault(id) = ¿hay key en el almacén (o servidor propio)? */
export function publicView({ hasKey = () => false, hasVault = () => false } = {}) {
  const cli = dreaminaCli();
  const routes = ROUTES.map((r) => {
    const connected = r.cli ? cli.installed : r.mcp ? mcpConnected(r.mcp) : r.provider ? !!hasKey(r.provider) : r.vault ? !!hasVault(r.vault) : false;
    return { ...r, connected, in_bytgon: r.in_bytgon !== false, ...(r.mcp ? { via: 'mcp' } : r.cli ? { via: 'cli' } : r.provider ? { via: 'provider' } : r.vault ? { via: 'service' } : { via: 'none' }) };
  });
  return { build: PV_GUIDE_BUILD, verified: VERIFIED, verified_text: VERIFIED_TEXT, routes, subs: SUBS, not: NOT, not_accounts: NOT_ACCOUNTS, dreamina_cli: { installed: cli.installed } };
}
/** Línea para el prompt del agente sobre lo que hay instalado o conectado para medios con suscripción ('' si nada). */
export function promptNote() {
  const out = []; const cli = dreaminaCli();
  if (cli.installed) out.push(`DREAMINA CLI (official ByteDance CLI for agents) is installed on this server${cli.skill ? ' — its instructions are at ' + cli.skill : ''}. It generates images (Seedream) and video (Seedance) with the credits of the user's own Dreamina account. Use it ONLY when the user asks for Dreamina or for their Dreamina subscription: read its SKILL.md first, show the credit cost before generating, and never exceed what the user approved.`);
  const m = ['runway', 'luma', 'pika', 'krea', 'magnific', 'suno'].filter(mcpConnected);
  if (m.length) out.push(`MEDIA SUBSCRIPTIONS connected through the Connections Hub (MCP): ${m.join(', ')}. They generate with the credits of the user's own plan. When the user asks to use one of them (or "mi suscripción de …"), use mcp_list_tools / mcp_call_tool with that connector instead of generate_image / generate_video, and tell them it came out of that plan.`);
  return out.join('\n- ');
}

export default { PV_GUIDE_BUILD, VERIFIED, VERIFIED_TEXT, ROUTES, SUBS, NOT, NOT_ACCOUNTS, dreaminaCli, publicView, promptNote };
