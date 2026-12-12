// api/_mcp_catalog.js
// Bytgon Connections Hub — shared catalog + helpers (NOT a serverless function:
// the leading underscore makes Vercel skip it; it is imported by admin-mcp.js).
//
// Contents:
//   CATALOG  → curated list of well-known tools/MCPs with their CURRENT
//              connection methods (remote MCP url, auth type, docs).
//   PACKS    → bundles of catalog entries connectable "de golpe".
//   SUITES   → vendor families (Google, Microsoft, Social…) mostly routed
//              through Composio managed auth.
//   Helpers  → buildConnectorFromCatalog, searchCatalog, parseImportedJson,
//              sanitizeResearchSuggestion (security gate for AI research).
//
// Catalog entries are DATA, editable by user & agent via overrides stored in
// .skills/mcp_catalog_overrides/<id>.json — the hub merges them at read time,
// so the agent's "research" feature can keep this fresh without code changes.
//
// method.kind values:
//   remote_mcp   → { mcp_url, auth:{type,...} }  direct Streamable-HTTP MCP
//   url_template → { mcp_url_template }          URL contains {api_key} or {value}
//   ask_url      → user pastes their personal URL (Zapier/Make/Pipedream style)
//   composio     → { toolkit }                   connect via Composio managed auth
//   api_only     → no MCP; suggest register_tool/http_request with docs_url

export const OVERRIDES_DIR = '.skills/mcp_catalog_overrides';

export const CATALOG = [
  /* ---------- Agregadores (muchas herramientas de golpe) ---------- */
  { id:'composio', name:'Composio', icon:'🟣', category:'agregadores',
    description:'500+ apps (Gmail, Notion, Slack, X, GitHub…) con OAuth gestionado. Meta-tools MCP para el agente + panel live de apps.',
    tags:['aggregator','oauth','apps','tool router'],
    docs_url:'https://docs.composio.dev', verified:'2026-07', featured:true,
    methods:[{ kind:'native_composio', notes:'ck_ (AI clients) activa el MCP del agente; ak_ (Dashboard→Settings→API Keys) activa catálogo y conexión de apps.' }] },
  { id:'zapier', name:'Zapier MCP', icon:'⚡', category:'agregadores',
    description:'8000+ apps vía Zapier. Genera tu endpoint MCP personal en mcp.zapier.com y pégalo aquí.',
    tags:['aggregator','automation'], docs_url:'https://mcp.zapier.com', verified:'2026-07', featured:true,
    methods:[{ kind:'ask_url', url_hint:'https://mcp.zapier.com/api/mcp/mcp', auth:{ type:'api_key_header', api_key_header_name:'Authorization' },
      notes:'En mcp.zapier.com crea un servidor, copia URL + token Bearer.' }] },
  { id:'smithery', name:'Smithery (registro)', icon:'🔵', category:'agregadores',
    description:'Miles de MCPs hosteados. Busca cualquier servidor del registro y conéctalo con tu key de Smithery.',
    tags:['aggregator','registry'], docs_url:'https://smithery.ai', verified:'2026-07', featured:true,
    methods:[{ kind:'registry_smithery', notes:'Usa la búsqueda del Hub (pestaña Catálogo → "Buscar en Smithery").' }] },
  { id:'pipedream', name:'Pipedream MCP', icon:'🟩', category:'agregadores',
    description:'2500+ apps con auth gestionada. URL por app: mcp.pipedream.net.',
    tags:['aggregator'], docs_url:'https://pipedream.com/docs/connect/mcp',
    methods:[{ kind:'ask_url', url_hint:'https://mcp.pipedream.net/<uuid>/<app>', auth:{ type:'none' } }] },
  { id:'make', name:'Make MCP', icon:'🟪', category:'agregadores',
    description:'Escenarios de Make como herramientas. URL personal con token desde tu zona Make.',
    tags:['aggregator','automation'], docs_url:'https://developers.make.com/mcp-server',
    methods:[{ kind:'ask_url', url_hint:'https://<zona>.make.com/mcp/api/v1/u/<token>/sse', auth:{ type:'none' } }] },

  /* ---------- Desarrollo ---------- */
  { id:'github', name:'GitHub', icon:'🐙', category:'desarrollo',
    description:'Repos, issues, PRs, Actions. MCP oficial de GitHub.',
    tags:['git','code','issues'], docs_url:'https://github.com/github/github-mcp-server', verified:'2026-07', featured:true,
    methods:[
      { kind:'remote_mcp', mcp_url:'https://api.githubcopilot.com/mcp/', auth:{ type:'oauth2' }, notes:'OAuth automático (DCR).' },
      { kind:'remote_mcp', mcp_url:'https://api.githubcopilot.com/mcp/', auth:{ type:'api_key_header', api_key_header_name:'Authorization' }, notes:'Alternativa: PAT clásico como Bearer.' } ] },
  { id:'linear', name:'Linear', icon:'📐', category:'desarrollo',
    description:'Issues y proyectos de Linear.', tags:['issues','pm'],
    docs_url:'https://linear.app/docs/mcp', verified:'2026-07',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.linear.app/mcp', auth:{ type:'oauth2' } }] },
  { id:'sentry', name:'Sentry', icon:'🛡️', category:'desarrollo',
    description:'Errores y performance de tus apps.', tags:['errors','monitoring'],
    docs_url:'https://docs.sentry.io/product/sentry-mcp/', verified:'2026-07',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.sentry.dev/mcp', auth:{ type:'oauth2' } }] },
  { id:'vercel', name:'Vercel', icon:'▲', category:'desarrollo',
    description:'Deploys, proyectos y logs de Vercel.', tags:['deploy','hosting'],
    docs_url:'https://vercel.com/docs/mcp/vercel-mcp', verified:'2026-07',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.vercel.com', auth:{ type:'oauth2' } }] },
  { id:'neon', name:'Neon Postgres', icon:'🐘', category:'desarrollo',
    description:'Bases de datos Postgres serverless.', tags:['db','postgres'],
    docs_url:'https://neon.com/docs/ai/neon-mcp-server',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.neon.tech/mcp', auth:{ type:'oauth2' } }] },
  { id:'supabase', name:'Supabase', icon:'⚡', category:'desarrollo',
    description:'DB, auth y storage de Supabase.', tags:['db','backend'],
    docs_url:'https://supabase.com/docs/guides/getting-started/mcp',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.supabase.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'netlify', name:'Netlify', icon:'🌊', category:'desarrollo',
    description:'Deploys y sites de Netlify.', tags:['deploy'],
    docs_url:'https://docs.netlify.com/build/build-with-ai/netlify-mcp-server/',
    methods:[{ kind:'remote_mcp', mcp_url:'https://netlify-mcp.netlify.app/mcp', auth:{ type:'oauth2' } }] },
  { id:'cloudflare_docs', name:'Cloudflare Docs', icon:'🟠', category:'desarrollo',
    description:'Documentación de Cloudflare (sin auth).', tags:['docs'],
    docs_url:'https://github.com/cloudflare/mcp-server-cloudflare', verified:'2026-07',
    methods:[{ kind:'remote_mcp', mcp_url:'https://docs.mcp.cloudflare.com/mcp', auth:{ type:'none' } }] },
  { id:'cloudflare_bindings', name:'Cloudflare Workers', icon:'🟠', category:'desarrollo',
    description:'Workers, KV, R2, D1 de tu cuenta.', tags:['workers','edge'],
    docs_url:'https://github.com/cloudflare/mcp-server-cloudflare',
    methods:[{ kind:'remote_mcp', mcp_url:'https://bindings.mcp.cloudflare.com/sse', auth:{ type:'oauth2' } }] },
  { id:'deepwiki', name:'DeepWiki', icon:'📖', category:'desarrollo',
    description:'Pregunta sobre cualquier repo público de GitHub (Devin). Sin auth.',
    tags:['docs','code','free'], docs_url:'https://docs.devin.ai/work-with-devin/deepwiki-mcp', verified:'2026-07', featured:true,
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.deepwiki.com/mcp', auth:{ type:'none' } }] },
  { id:'context7', name:'Context7', icon:'📚', category:'desarrollo',
    description:'Docs actualizadas de cualquier librería para el agente. Key opcional.',
    tags:['docs','code','free'], docs_url:'https://context7.com', verified:'2026-07',
    methods:[
      { kind:'remote_mcp', mcp_url:'https://mcp.context7.com/mcp', auth:{ type:'none' } },
      { kind:'remote_mcp', mcp_url:'https://mcp.context7.com/mcp', auth:{ type:'api_key_header', api_key_header_name:'CONTEXT7_API_KEY' }, notes:'Con key: más rate limit.' } ] },
  { id:'gitmcp', name:'GitMCP (repo→MCP)', icon:'🗂️', category:'desarrollo',
    description:'Convierte cualquier repo GitHub en un MCP de docs: gitmcp.io/owner/repo.',
    tags:['docs','free'], docs_url:'https://gitmcp.io',
    methods:[{ kind:'ask_url', url_hint:'https://gitmcp.io/<owner>/<repo>', auth:{ type:'none' } }] },
  { id:'semgrep', name:'Semgrep', icon:'🔍', category:'desarrollo',
    description:'Escaneo de seguridad de código.', tags:['security'],
    docs_url:'https://semgrep.dev/docs/mcp',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.semgrep.ai/mcp', auth:{ type:'none' } }] },
  { id:'huggingface', name:'Hugging Face', icon:'🤗', category:'ia',
    description:'Modelos, datasets, Spaces y papers.', tags:['ml','models'],
    docs_url:'https://huggingface.co/settings/mcp', verified:'2026-07',
    methods:[
      { kind:'remote_mcp', mcp_url:'https://huggingface.co/mcp', auth:{ type:'none' } },
      { kind:'remote_mcp', mcp_url:'https://huggingface.co/mcp', auth:{ type:'api_key_header', api_key_header_name:'Authorization' }, notes:'Bearer hf_… para acceso a tus recursos privados.' } ] },

  /* ---------- v209 · Imagen, vídeo y música CON TU SUSCRIPCIÓN (conectores oficiales; el agente genera con los créditos de tu plan) ----------
     Direcciones y forma de entrar comprobadas el 16-nov-2026 en los metadatos OAuth que publica cada servicio
     (/.well-known/oauth-protected-resource y oauth-authorization-server): todos admiten registro automático del cliente y PKCE. */
  { id:'runway', name:'Runway', icon:'🎬', category:'ia',
    description:'Vídeo e imagen con los créditos de tu plan de Runway: Gen-4.5, Seedance 2.5, Kling, Veo, GPT Image 2, Nano Banana Pro… según tu plan.', tags:['media','video','image','subscription'],
    docs_url:'https://runwayml.com/mcp', verified:'2026-11',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.runwayml.com/mcp', auth:{ type:'oauth2' }, notes:'Usa tus créditos de Runway, igual que su aplicación.' }] },
  { id:'luma', name:'Luma (Dream Machine)', icon:'🌙', category:'ia',
    description:'Imágenes y vídeo (Ray, Uni) con lo incluido en tu plan de Luma.', tags:['media','video','image','subscription'],
    docs_url:'https://lumalabs.ai/mcp', verified:'2026-11',
    methods:[{ kind:'remote_mcp', mcp_url:'https://agents.lumalabs.ai/mcp', auth:{ type:'oauth2' } }] },
  { id:'pika', name:'Pika', icon:'⚡', category:'ia',
    description:'Vídeo con los créditos de tu cuenta de Pika. Pídele al agente que te enseñe el precio antes de generar.', tags:['media','video','subscription'],
    docs_url:'https://pika.art/mcp', verified:'2026-11',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.pika.art/mcp', auth:{ type:'oauth2' } }] },
  { id:'krea', name:'Krea', icon:'🟡', category:'ia',
    description:'Imágenes y vídeo de Krea con tu cuenta (unidades de cómputo de tu plan).', tags:['media','image','video','subscription'],
    docs_url:'https://www.krea.ai/docs/developers/mcp', verified:'2026-11',
    methods:[{ kind:'remote_mcp', mcp_url:'https://api.krea.ai/mcp', auth:{ type:'oauth2' } }] },
  { id:'magnific', name:'Magnific (antes Freepik)', icon:'🖼️', category:'ia',
    description:'Imágenes, vídeo y mejora de resolución con el mismo saldo de créditos que su aplicación.', tags:['media','image','video','upscale','subscription'],
    docs_url:'https://docs.freepik.com/modelcontextprotocol', verified:'2026-11',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.magnific.com', auth:{ type:'oauth2' } }] },
  { id:'suno', name:'Suno', icon:'🎵', category:'ia',
    description:'Canciones con los créditos de tu cuenta de Suno (vale también el plan gratuito). Se guardan en tu biblioteca.', tags:['media','music','subscription'],
    docs_url:'https://suno.com/mcp', verified:'2026-11',
    methods:[{ kind:'remote_mcp', mcp_url:'https://api.suno.com/mcp', auth:{ type:'oauth2' } }] },

  /* ---------- Investigación / Web ---------- */
  { id:'exa', name:'Exa Search', icon:'🔎', category:'investigacion',
    description:'Búsqueda web semántica para agentes.', tags:['search','research'],
    docs_url:'https://docs.exa.ai/reference/exa-mcp', verified:'2026-07', featured:true,
    methods:[{ kind:'url_template', mcp_url_template:'https://mcp.exa.ai/mcp?exaApiKey={api_key}', key_help:'API key en dashboard.exa.ai' }] },
  { id:'tavily', name:'Tavily', icon:'🌐', category:'investigacion',
    description:'Búsqueda + extracción web para IA.', tags:['search','research'],
    docs_url:'https://docs.tavily.com', verified:'2026-07',
    methods:[{ kind:'url_template', mcp_url_template:'https://mcp.tavily.com/mcp/?tavilyApiKey={api_key}', key_help:'tvly-… en app.tavily.com' }] },
  { id:'firecrawl', name:'Firecrawl', icon:'🔥', category:'investigacion',
    description:'Scraping/crawling web → markdown limpio.', tags:['scraping','research'],
    docs_url:'https://docs.firecrawl.dev/mcp-server', verified:'2026-07',
    methods:[{ kind:'url_template', mcp_url_template:'https://mcp.firecrawl.dev/{api_key}/v2/mcp', key_help:'fc-… en firecrawl.dev' }] },
  { id:'fetch_ref', name:'Fetch (referencia)', icon:'📥', category:'investigacion',
    description:'Lee cualquier URL como markdown. Servidor de referencia MCP, sin auth.',
    tags:['fetch','free'], docs_url:'https://remote.mcpservers.org',
    methods:[{ kind:'remote_mcp', mcp_url:'https://remote.mcpservers.org/fetch/mcp', auth:{ type:'none' } }] },
  { id:'sequentialthinking', name:'Sequential Thinking', icon:'🧩', category:'ia',
    description:'Razonamiento paso a paso estructurado. Sin auth.',
    tags:['reasoning','free'], docs_url:'https://remote.mcpservers.org',
    methods:[{ kind:'remote_mcp', mcp_url:'https://remote.mcpservers.org/sequentialthinking/mcp', auth:{ type:'none' } }] },
  { id:'apify', name:'Apify', icon:'🕷️', category:'investigacion',
    description:'5000+ actores de scraping (Instagram, Maps, TikTok…).', tags:['scraping'],
    docs_url:'https://docs.apify.com/platform/integrations/mcp', verified:'2026-07',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.apify.com', auth:{ type:'api_key_header', api_key_header_name:'Authorization' }, key_help:'Bearer apify_api_… (Console → Integrations)' }] },

  /* ---------- Productividad ---------- */
  { id:'notion', name:'Notion', icon:'📝', category:'productividad',
    description:'Páginas, bases de datos y búsqueda en tu workspace.', tags:['notes','docs'],
    docs_url:'https://developers.notion.com/docs/mcp', verified:'2026-07', featured:true,
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.notion.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'asana', name:'Asana', icon:'🎯', category:'productividad',
    description:'Tareas y proyectos de Asana.', tags:['pm','tasks'],
    docs_url:'https://developers.asana.com/docs/using-asanas-mcp-server',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.asana.com/sse', auth:{ type:'oauth2' } }] },
  { id:'atlassian', name:'Atlassian (Jira+Confluence)', icon:'🧿', category:'productividad',
    description:'Jira issues y páginas Confluence.', tags:['pm','wiki'],
    docs_url:'https://support.atlassian.com/rovo/docs/getting-started-with-the-atlassian-remote-mcp-server/',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.atlassian.com/v1/sse', auth:{ type:'oauth2' } }] },
  { id:'monday', name:'Monday.com', icon:'🗓️', category:'productividad',
    description:'Boards y items de Monday.', tags:['pm'],
    docs_url:'https://developer.monday.com/apps/docs/mondaycom-mcp-integration',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.monday.com/sse', auth:{ type:'oauth2' } }] },
  { id:'canva', name:'Canva', icon:'🎨', category:'productividad',
    description:'Diseños de Canva desde el agente.', tags:['design'],
    docs_url:'https://www.canva.dev/docs/connect/canva-mcp-server-setup/',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.canva.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'figma', name:'Figma', icon:'🖌️', category:'productividad',
    description:'Archivos y componentes de Figma.', tags:['design'],
    docs_url:'https://developers.figma.com/docs/figma-mcp-server/',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.figma.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'wix', name:'Wix', icon:'🌐', category:'productividad',
    description:'Tu sitio y negocio en Wix.', tags:['website'],
    docs_url:'https://www.wix.com/studio/developers/mcp-server',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.wix.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'webflow', name:'Webflow', icon:'🕸️', category:'productividad',
    description:'Sites y CMS de Webflow.', tags:['website','cms'],
    docs_url:'https://developers.webflow.com/data/docs/ai-tools',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.webflow.com/sse', auth:{ type:'oauth2' } }] },

  /* ---------- Comunicación / Social (vía Composio managed auth) ---------- */
  { id:'gmail', name:'Gmail', icon:'✉️', category:'google',
    description:'Enviar/leer email de tu cuenta Google.', tags:['email','google'],
    docs_url:'https://docs.composio.dev', featured:true,
    methods:[{ kind:'composio', toolkit:'gmail' }] },
  { id:'googlecalendar', name:'Google Calendar', icon:'📅', category:'google',
    description:'Eventos y disponibilidad.', tags:['calendar','google'],
    methods:[{ kind:'composio', toolkit:'googlecalendar' }] },
  { id:'googledrive', name:'Google Drive', icon:'📁', category:'google',
    description:'Archivos de Drive.', tags:['files','google'],
    methods:[{ kind:'composio', toolkit:'googledrive' }] },
  { id:'googledocs', name:'Google Docs', icon:'📄', category:'google',
    description:'Documentos de Google.', tags:['docs','google'],
    methods:[{ kind:'composio', toolkit:'googledocs' }] },
  { id:'googlesheets', name:'Google Sheets', icon:'📊', category:'google',
    description:'Hojas de cálculo.', tags:['sheets','google'],
    methods:[{ kind:'composio', toolkit:'googlesheets' }] },
  { id:'youtube', name:'YouTube', icon:'▶️', category:'google',
    description:'Datos y gestión de YouTube.', tags:['video','google'],
    methods:[{ kind:'composio', toolkit:'youtube' }] },
  { id:'slack', name:'Slack', icon:'💬', category:'comunicacion',
    description:'Mensajes y canales de Slack.', tags:['chat'],
    methods:[{ kind:'composio', toolkit:'slack' }] },
  { id:'discord', name:'Discord', icon:'🎮', category:'comunicacion',
    description:'Servidores y mensajes de Discord.', tags:['chat'],
    methods:[{ kind:'composio', toolkit:'discord' }] },
  { id:'telegram', name:'Telegram', icon:'✈️', category:'comunicacion',
    description:'Bots y mensajes de Telegram.', tags:['chat'],
    methods:[{ kind:'composio', toolkit:'telegram' }] },
  { id:'whatsapp', name:'WhatsApp', icon:'🟢', category:'comunicacion',
    description:'WhatsApp Business API.', tags:['chat'],
    methods:[{ kind:'composio', toolkit:'whatsapp' }] },
  { id:'twitter', name:'X (Twitter)', icon:'🐦', category:'social',
    description:'Publicar y leer en X.', tags:['social'],
    methods:[{ kind:'composio', toolkit:'twitter' }] },
  { id:'linkedin', name:'LinkedIn', icon:'💼', category:'social',
    description:'Publicaciones y perfil de LinkedIn.', tags:['social'],
    methods:[{ kind:'composio', toolkit:'linkedin' }] },
  { id:'instagram', name:'Instagram', icon:'📸', category:'social',
    description:'Instagram (cuenta business).', tags:['social'],
    methods:[{ kind:'composio', toolkit:'instagram' }] },
  { id:'reddit', name:'Reddit', icon:'👽', category:'social',
    description:'Posts y comentarios de Reddit.', tags:['social'],
    methods:[{ kind:'composio', toolkit:'reddit' }] },
  { id:'metricool_ref', name:'Metricool', icon:'📈', category:'social', alias_of:'metricool',
    description:'Planificación y analítica social (ya integrado nativo con OAuth).', tags:['social','analytics'],
    docs_url:'https://metricool.com', verified:'2026-07',
    methods:[{ kind:'remote_mcp', mcp_url:'https://ai.metricool.com/mcp', auth:{ type:'oauth2' } }] },

  /* ---------- Microsoft ---------- */
  { id:'outlook', name:'Outlook', icon:'📧', category:'microsoft',
    description:'Email de Outlook/Microsoft 365.', tags:['email','microsoft'],
    methods:[{ kind:'composio', toolkit:'outlook' }] },
  { id:'onedrive', name:'OneDrive', icon:'☁️', category:'microsoft',
    description:'Archivos de OneDrive.', tags:['files','microsoft'],
    methods:[{ kind:'composio', toolkit:'one_drive' }] },
  { id:'microsoft_teams', name:'Microsoft Teams', icon:'👥', category:'microsoft',
    description:'Chats y equipos de Teams.', tags:['chat','microsoft'],
    methods:[{ kind:'composio', toolkit:'microsoft_teams' }] },

  /* ---------- Negocio / Pagos ---------- */
  { id:'stripe', name:'Stripe', icon:'💳', category:'negocio',
    description:'Pagos, clientes y facturas.', tags:['payments'],
    docs_url:'https://docs.stripe.com/mcp', verified:'2026-07',
    methods:[
      { kind:'remote_mcp', mcp_url:'https://mcp.stripe.com', auth:{ type:'oauth2' } },
      { kind:'remote_mcp', mcp_url:'https://mcp.stripe.com', auth:{ type:'api_key_header', api_key_header_name:'Authorization' }, key_help:'Bearer sk_… (usa keys restringidas)' } ] },
  { id:'paypal', name:'PayPal', icon:'🅿️', category:'negocio',
    description:'Pagos y facturas PayPal.', tags:['payments'],
    docs_url:'https://developer.paypal.com/tools/mcp-server/',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.paypal.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'square', name:'Square', icon:'⬛', category:'negocio',
    description:'Ventas y catálogo Square.', tags:['payments'],
    docs_url:'https://developer.squareup.com/docs/mcp',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.squareup.com/sse', auth:{ type:'oauth2' } }] },
  { id:'shopify', name:'Shopify', icon:'🛍️', category:'negocio',
    description:'Tu tienda Shopify (storefront MCP).', tags:['ecommerce'],
    docs_url:'https://shopify.dev/docs/apps/build/storefront-mcp',
    methods:[{ kind:'ask_url', url_hint:'https://<tu-tienda>.myshopify.com/api/mcp', auth:{ type:'none' } }] },
  { id:'hubspot', name:'HubSpot', icon:'🧲', category:'negocio',
    description:'CRM: contactos, deals, tickets.', tags:['crm'],
    docs_url:'https://developers.hubspot.com/mcp',
    methods:[
      { kind:'remote_mcp', mcp_url:'https://mcp.hubspot.com/anthropic', auth:{ type:'oauth2' } },
      { kind:'composio', toolkit:'hubspot' } ] },
  { id:'salesforce', name:'Salesforce', icon:'☁️', category:'negocio',
    description:'CRM Salesforce.', tags:['crm'],
    methods:[{ kind:'composio', toolkit:'salesforce' }] },
  { id:'airtable', name:'Airtable', icon:'🗃️', category:'negocio',
    description:'Bases de Airtable.', tags:['db','nocode'],
    methods:[{ kind:'composio', toolkit:'airtable' }] },
  { id:'intercom', name:'Intercom', icon:'💬', category:'negocio',
    description:'Conversaciones y clientes de Intercom.', tags:['support'],
    docs_url:'https://developers.intercom.com/docs/guides/mcp',
    methods:[{ kind:'remote_mcp', mcp_url:'https://mcp.intercom.com/mcp', auth:{ type:'oauth2' } }] },
  { id:'plaid', name:'Plaid', icon:'🏦', category:'negocio',
    description:'Datos bancarios (dashboard).', tags:['fintech'],
    docs_url:'https://plaid.com/docs/mcp/',
    methods:[{ kind:'remote_mcp', mcp_url:'https://api.dashboard.plaid.com/mcp/sse', auth:{ type:'oauth2' } }] },
];

export const PACKS = [
  { id:'pack_dev', name:'Pack Desarrollo', icon:'👨‍💻',
    description:'GitHub + Linear + Sentry + Vercel + DeepWiki + Context7. Todo tu stack de código.',
    items:['github','linear','sentry','vercel','deepwiki','context7'] },
  { id:'pack_research', name:'Pack Investigación', icon:'🔬',
    description:'Exa + Tavily + Firecrawl + Fetch + DeepWiki. Búsqueda y scraping total.',
    items:['exa','tavily','firecrawl','fetch_ref','deepwiki'] },
  { id:'pack_free', name:'Pack Gratis (sin keys)', icon:'🎁',
    description:'Conecta de golpe todo lo que no necesita ni key ni OAuth: DeepWiki, Context7, Fetch, Sequential Thinking, Cloudflare Docs, Semgrep.',
    items:['deepwiki','context7','fetch_ref','sequentialthinking','cloudflare_docs','semgrep'] },
  { id:'pack_google', name:'Suite Google', icon:'🌈',
    description:'Gmail + Calendar + Drive + Docs + Sheets + YouTube vía Composio (OAuth gestionado).',
    items:['gmail','googlecalendar','googledrive','googledocs','googlesheets','youtube'] },
  { id:'pack_microsoft', name:'Suite Microsoft', icon:'🪟',
    description:'Outlook + OneDrive + Teams vía Composio.',
    items:['outlook','onedrive','microsoft_teams'] },
  { id:'pack_social', name:'Pack Social', icon:'📣',
    description:'X + LinkedIn + Instagram + Reddit (Composio) + Metricool (nativo).',
    items:['twitter','linkedin','instagram','reddit','metricool_ref'] },
  { id:'pack_productividad', name:'Pack Productividad', icon:'🗂️',
    description:'Notion + Asana + Atlassian + Monday + Canva.',
    items:['notion','asana','atlassian','monday','canva'] },
  { id:'pack_negocio', name:'Pack Negocio', icon:'💼',
    description:'Stripe + PayPal + HubSpot + Intercom + Airtable.',
    items:['stripe','paypal','hubspot','intercom','airtable'] },
];

export const SUITES = [
  { id:'suite_composio', name:'Composio (500+ apps)', icon:'🟣', kind:'composio_all',
    description:'Todo el catálogo Composio con OAuth gestionado. Abre el navegador de apps y conecta las que quieras.' },
  { id:'suite_google', name:'Google Workspace', icon:'🌈', kind:'pack', pack_id:'pack_google',
    description:'Toda la gama Google de golpe.' },
  { id:'suite_microsoft', name:'Microsoft 365', icon:'🪟', kind:'pack', pack_id:'pack_microsoft',
    description:'Toda la gama Microsoft de golpe.' },
  { id:'suite_cloudflare', name:'Cloudflare', icon:'🟠', kind:'list',
    description:'Docs + Workers/KV/R2/D1.', items:['cloudflare_docs','cloudflare_bindings'] },
];

/* =========================== Helpers =========================== */

export function searchCatalog(items, q) {
  q = String(q || '').toLowerCase().trim();
  if (!q) return items;
  return items.filter(e =>
    e.id.includes(q) || (e.name||'').toLowerCase().includes(q) ||
    (e.description||'').toLowerCase().includes(q) ||
    (e.category||'').includes(q) ||
    (e.tags||[]).some(t => String(t).toLowerCase().includes(q)));
}

// Build a Bytgon connector config from a catalog entry + chosen method.
// Returns { connector, needs } where needs ∈ null|'api_key'|'url'|'oauth'|'composio'.
export function buildConnectorFromCatalog(entry, method, { api_key, url } = {}) {
  const m = method || (entry.methods || [])[0];
  if (!m) throw new Error('Catálogo: la entrada no tiene métodos de conexión');
  // alias_of: catalog entries that mirror an existing native connector reuse
  // its id (e.g. metricool_ref → metricool) instead of duplicating it.
  const base = { id: entry.alias_of || entry.id, name: entry.name, icon: entry.icon || '🔌', catalog_id: entry.id, status: 'disconnected' };

  if (m.kind === 'composio') return { needs: 'composio', toolkit: m.toolkit, connector: null };
  if (m.kind === 'native_composio') return { needs: 'native_composio', connector: null };
  if (m.kind === 'registry_smithery') return { needs: 'registry', connector: null };
  if (m.kind === 'api_only') return { needs: 'api_only', connector: null, docs_url: entry.docs_url };

  if (m.kind === 'url_template') {
    if (!api_key) return { needs: 'api_key', key_help: m.key_help || '', connector: null };
    const mcp_url = String(m.mcp_url_template).replace('{api_key}', encodeURIComponent(String(api_key).trim()));
    return { needs: null, connector: { ...base, mcp_url, auth: { type: 'none' }, secret_in_url: true } };
  }
  if (m.kind === 'ask_url') {
    if (!url) return { needs: 'url', url_hint: m.url_hint || '', connector: null };
    const u = String(url).trim();
    if (!/^https:\/\//i.test(u)) throw new Error('La URL del MCP debe ser https://');
    const auth = { ...(m.auth || { type: 'none' }) };
    if (auth.type === 'api_key_header' && api_key) auth.api_key_value = api_key;
    if (auth.type === 'api_key_header' && !api_key) return { needs: 'api_key', connector: null, url_ok: u };
    return { needs: null, connector: { ...base, mcp_url: u, auth } };
  }
  // remote_mcp
  const auth = JSON.parse(JSON.stringify(m.auth || { type: 'none' }));
  if (auth.type === 'api_key_header') {
    if (!api_key) return { needs: 'api_key', key_help: m.key_help || '', connector: null };
    auth.api_key_value = api_key;
  }
  if (auth.type === 'api_key_query') {
    if (!api_key) return { needs: 'api_key', key_help: m.key_help || '', connector: null };
    auth.api_key_value = api_key;
  }
  const connector = { ...base, mcp_url: m.mcp_url, auth };
  return { needs: auth.type === 'oauth2' ? 'oauth' : null, connector };
}

// Parse pasted config JSON in the wild formats people actually have:
//  { "mcpServers": { name: { url|serverUrl|httpUrl, headers?, command? } } }
//  [ { name, url, headers? }, ... ]   |   { name, url }   |   "https://..."
export function parseImportedJson(text) {
  let data;
  try { data = typeof text === 'string' ? JSON.parse(text) : text; }
  catch {
    const m = String(text).match(/https:\/\/[^\s"']+/);
    if (m) data = { imported: { url: m[0] } };
    else throw new Error('JSON inválido. Pega un bloque {"mcpServers":{…}} o una URL https.');
  }
  const out = [], skipped = [];
  const pushServer = (name, s) => {
    if (!s || typeof s !== 'object') return;
    const url = s.url || s.serverUrl || s.server_url || s.httpUrl || s.endpoint || null;
    if (!url) {
      if (s.command) skipped.push({ name, reason: 'Servidor local (command/stdio) no soportado en serverless. Usa su versión remota o Smithery.' });
      else skipped.push({ name, reason: 'Sin url' });
      return;
    }
    if (!/^https:\/\//i.test(String(url))) { skipped.push({ name, reason: 'Solo se permiten URLs https' }); return; }
    let auth = { type: 'none' };
    const headers = s.headers || s.requestInit?.headers || null;
    if (headers && typeof headers === 'object') {
      const hName = Object.keys(headers)[0];
      if (hName) auth = { type: 'api_key_header', api_key_header_name: hName, api_key_value: String(headers[hName]) };
    }
    out.push({ name: name || (new URL(url)).hostname, mcp_url: String(url), auth });
  };
  if (data && data.mcpServers && typeof data.mcpServers === 'object') {
    for (const [name, s] of Object.entries(data.mcpServers)) pushServer(name, s);
  } else if (Array.isArray(data)) {
    for (const s of data) pushServer(s.name, s);
  } else if (data && (data.url || data.serverUrl || data.httpUrl)) {
    pushServer(data.name, data);
  } else if (data && typeof data === 'object') {
    for (const [name, s] of Object.entries(data)) pushServer(name, s);
  }
  if (!out.length && !skipped.length) throw new Error('No se encontraron servidores MCP en el JSON.');
  return { servers: out, skipped };
}

/* ---------- AI research security gate ----------
   The research feature asks an LLM (with web search context) for CURRENT
   connection info of a tool. We NEVER execute anything it returns: only a
   whitelist of plain-data fields survives, URLs must be https, and the result
   is stored as a *pending suggestion* that the user/agent applies explicitly. */
const AUTH_TYPES = new Set(['none','api_key_header','api_key_query','oauth2']);
function _cleanUrl(u, { allowTemplate = false } = {}) {
  if (!u) return null;
  let s = String(u).trim().slice(0, 500);
  const probe = allowTemplate ? s.replace('{api_key}', 'KEY') : s;
  try {
    const parsed = new URL(probe);
    if (parsed.protocol !== 'https:') return null;
    if (!parsed.hostname.includes('.')) return null;
    return s;
  } catch { return null; }
}
function _cleanStr(s, max = 300) { return s == null ? null : String(s).slice(0, max); }
export function sanitizeResearchSuggestion(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Investigación: respuesta vacía');
  const out = {};
  if (raw.mcp_url) { const u = _cleanUrl(raw.mcp_url); if (u) out.mcp_url = u; }
  if (raw.mcp_url_template) { const u = _cleanUrl(raw.mcp_url_template, { allowTemplate: true }); if (u && u.includes('{api_key}')) out.mcp_url_template = u; }
  if (raw.auth && typeof raw.auth === 'object' && AUTH_TYPES.has(raw.auth.type)) {
    out.auth = { type: raw.auth.type };
    if (raw.auth.api_key_header_name) out.auth.api_key_header_name = _cleanStr(raw.auth.api_key_header_name, 80);
    if (raw.auth.api_key_query_name) out.auth.api_key_query_name = _cleanStr(raw.auth.api_key_query_name, 80);
    if (raw.auth.oauth && typeof raw.auth.oauth === 'object') {
      const o = {};
      for (const f of ['authorization_endpoint','token_endpoint','registration_endpoint']) {
        const u = _cleanUrl(raw.auth.oauth[f]); if (u) o[f] = u;
      }
      if (Array.isArray(raw.auth.oauth.scopes)) o.scopes = raw.auth.oauth.scopes.slice(0, 20).map(s => _cleanStr(s, 60)).filter(Boolean);
      if (Object.keys(o).length) out.auth.oauth = o;
    }
  }
  if (raw.docs_url) { const u = _cleanUrl(raw.docs_url); if (u) out.docs_url = u; }
  if (raw.key_help) out.key_help = _cleanStr(raw.key_help, 240);
  if (Array.isArray(raw.setup_steps)) out.setup_steps = raw.setup_steps.slice(0, 8).map(s => _cleanStr(s, 240)).filter(Boolean);
  if (raw.notes) out.notes = _cleanStr(raw.notes, 500);
  if (raw.confidence != null) out.confidence = Math.max(0, Math.min(1, Number(raw.confidence) || 0));
  if (!out.mcp_url && !out.mcp_url_template && !out.auth && !out.docs_url && !out.setup_steps) {
    throw new Error('Investigación: la IA no devolvió ningún campo utilizable (mcp_url, auth, docs_url…).');
  }
  return out;
}

export function buildResearchPrompt(entry, current, findingsText) {
  const today = new Date().toISOString().slice(0, 10);
  return {
    system:
`Eres un investigador técnico de integraciones. Fecha: ${today}.
Tu única salida es UN objeto JSON (sin markdown, sin texto extra) con la forma de conexión MÁS ACTUAL para la herramienta indicada, siguiendo este esquema exacto:
{"mcp_url": "https://... (endpoint MCP remoto Streamable HTTP, si existe)",
 "mcp_url_template": "https://...{api_key}... (solo si la key va en la URL)",
 "auth": {"type": "none|api_key_header|api_key_query|oauth2", "api_key_header_name": "...", "api_key_query_name": "...", "oauth": {"authorization_endpoint":"https://...","token_endpoint":"https://...","registration_endpoint":"https://...","scopes":["..."]}},
 "docs_url": "https://...",
 "key_help": "dónde se consigue la API key",
 "setup_steps": ["paso 1", "paso 2"],
 "confidence": 0.0-1.0,
 "notes": "cambios recientes relevantes (deprecaciones, nuevo panel, etc.)"}
Reglas: solo https. Omite campos que no apliquen o no estén confirmados por las fuentes. Si el servicio no tiene MCP remoto, omite mcp_url y explica la alternativa en notes. NUNCA inventes endpoints.`,
    user:
`Herramienta: ${entry.name} (id: ${entry.id})
Config actual en nuestro sistema (puede estar desactualizada):
${JSON.stringify(current || entry.methods || {}, null, 1).slice(0, 1500)}

Resultados de búsqueda web y fragmentos de documentación de hoy:
${String(findingsText || '(sin resultados)').slice(0, 9000)}

Devuelve SOLO el JSON con la información de conexión más actual.`
  };
}

export function extractJsonObject(text) {
  if (!text) throw new Error('LLM sin respuesta');
  const s = String(text);
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fence ? fence[1] : s;
  const start = candidate.indexOf('{');
  if (start < 0) throw new Error('LLM no devolvió JSON');
  let depth = 0;
  for (let i = start; i < candidate.length; i++) {
    if (candidate[i] === '{') depth++;
    else if (candidate[i] === '}') { depth--; if (depth === 0) return JSON.parse(candidate.slice(start, i + 1)); }
  }
  throw new Error('JSON incompleto en la respuesta del LLM');
}

// Lightweight page fetch → visible text, for grounding the research LLM.
export async function fetchPageText(url, maxChars = 6000) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    let r;
    try {
      r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BytgonHub/1.0)', 'Accept': 'text/html,application/json,text/plain' }, signal: ctl.signal, redirect: 'follow' });
    } finally { clearTimeout(timer); }
    if (!r.ok) return '';
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    let text = await r.text();
    if (ct.includes('html')) {
      text = text
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/\s{2,}/g, ' ');
    }
    return text.slice(0, maxChars);
  } catch { return ''; }
}
