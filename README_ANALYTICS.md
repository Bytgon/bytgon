# Bytgon Analytics 2 · guia rapida (v195)

Analitica web nativa de tu agente Bytgon. Tus datos, en tu servidor. Sin cookies de terceros, sin servicios externos.
Entra en `/analytics.html` (o Estudios → Analytics en el menu del agente).

## Que mide
- Visitas, visitantes, paginas vistas, rebote, atencion real (solo con la pestana visible y actividad), scroll.
- De donde vienen: buscadores, redes, asistentes de IA (ChatGPT, Perplexity, Gemini, Claude, Copilot...), correo, anuncios
  (gclid, fbclid...), campanas utm, otras webs, directo. Pais por IP (base libre CC0 instalada en `data/analytics/geo/`,
  la IP nunca se guarda) o por zona horaria si no hay base.
- Que hacen: paginas, flujo de navegacion, clics (con posicion relativa al elemento para los mapas de calor), clics de rabia y
  sin respuesta, enlaces externos, descargas, formularios empezados y enviados (nunca sus valores), reproduccion de video/audio,
  paginas 404, eventos propios, errores JavaScript (con pila), Web Vitals (LCP, INP, CLS, FCP, TTFB).
- Grabaciones fieles: el script guarda el DOM tal como lo ve el visitante y sus cambios (texto tecleado siempre enmascarado),
  raton, scroll, clics y tamano de ventana. El panel lo reproduce paso a paso con marcadores y busqueda por tiempo.
- Objetivos (pagina, evento, formulario, clic, enlace, descarga, tiempo, scroll, paginas), embudos con caida por paso,
  atribucion primer/ultimo toque, retencion por cohortes, segmentos guardados, comparacion entre webs.
- Alertas (pico, bajon, errores nuevos, web lenta, no llegan datos, webs nuevas que enlazan, conversiones) y resumenes
  diario/semanal por correo (Resend) y Telegram (bot de la casa).
- "Que esta pasando y por que": hallazgos calculados con tus datos (atribucion de cambios por fuente, pagina, dispositivo y
  pais; anomalias frente a la linea base de 4 semanas; friccion; velocidad; IA; conversiones) y "Preguntar a Bytgon" con el
  contexto de la pantalla.

## Anadir una web
1. **En este servidor (un clic, reversible):** Ajustes → Tus webs → "Anadir y medir". Bytgon detecta las webs de nginx y
   anade el script desde nginx (`sub_filter`) sin tocar los archivos de la web. "Quitar de la web" deja el vhost exactamente
   como estaba (copia en `/etc/nginx/bytgon-analytics/backups/`). Nunca deja nginx roto: valida con `nginx -t` y restaura.
2. **Web externa o gestor (WordPress, Shopify, Webflow, Framer, Wix, GTM):** pega el fragmento antes de `</head>`:

       <script defer src="https://TU-AGENTE/assets/bytgon-a.js?v=3" data-site="TU-CLAVE"></script>

3. **Desde el chat:** "mide mi web https://tuweb.com" (herramienta `analytics_setup`).
4. Pulsa "Verificar instalacion": comprueba que la web responde, que el script esta, que se descarga y que el colector contesta.

## API del script
- `bytgon('event', 'nombre', { value: 49.9, sku: 'A1' })` mide una accion propia (value cuenta como valor de objetivo).
- `data-bytgon-event="nombre"` (y opcional `data-bytgon-props='{"donde":"hero"}'`) en cualquier boton o enlace.
- `bytgon('identify', 'id-del-usuario', { plan: 'pro' })` y `bytgon('set', { ... })` propiedades del visitante.
- `bytgon('consent', 'granted' | 'denied')` consentimiento: con `denied` no se guarda identificador ni grabacion.
- `bytgon('optout', true)` desactiva el seguimiento para ese navegador. `bytgon('replay', 'start' | 'stop')`.
- Atributos del script: `data-respect-dnt="1"`, `data-respect-gpc="1"`, `data-hash="1"` (rutas con #), `data-mask`.
- Elementos con `data-bytgon-mask` (o clase `bytgon-mask`) se enmascaran en las grabaciones.

## Privacidad
No se guardan IPs (el pais se resuelve en memoria). Modo "sin identificador" (hash diario con sal) o "completo" (id anonimo
en localStorage, sin cookies). Nunca se registra lo que se escribe en formularios ni contrasenas. Las URL se limpian de
parametros sensibles. Retencion configurable por web (datos y grabaciones). Exclusion de IPs y rutas.

## Archivos
`lib/an-util.js` `an-ua.js` `an-geo.js` `an-store.js` `an-query.js` `an-sites.js` `an-alerts.js` `an-demo.js` ·
`api/analytics.js` (panel) `analytics-collect.js` (colector publico) `analytics-live.js` (SSE) `analytics-snapshot.js`
`analytics-public.js` (enlace compartido) · `assets/bytgon-a.js` (script v3) `bytgon-r.js` (grabador) `analytics.js`
`analytics-views.js` `analytics-viz.js` `analytics.css` `analytics.html` · `scripts/bytgon-analytics-inject.sh` (ayudante para
instalaciones no-root) · banco `scripts/test-bytgon-analytics.mjs`.
Datos: `data/analytics/sites.json`, `sites/<id>/days/*.json` (sesiones), `rollups/`, `visitors/`, `replay/`, `snapshots/`,
`alerts/`, `geo/`, `salts.json`.
