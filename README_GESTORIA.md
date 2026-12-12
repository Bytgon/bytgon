# Bytgon Gestoría (v201) · gestoría, asesoría legal y finanzas dentro de tu Bytgon

**Qué es.** Una aplicación completa (`/gestoria.html`, instalable como app en el móvil) que hace lo que haría tu gestoría, tu contable, tu
asesor fiscal y tu asesor legal, para cualquier país donde estés o quieras empezar, y que tu agente Bytgon usa como herramienta propia.
Los datos viven en tu servidor (`data/gestoria/`), nada se envía a terceros salvo lo que tú pides (correo, avisos, consultas a fuentes
oficiales). Nada cuesta dinero salvo las funciones marcadas con IA, que solo se ejecutan cuando las pulsas y muestran su coste.

## Empezar en un minuto
1. Abre `/gestoria.html` (entra con tu cuenta de siempre). Pulsa **Crear mi negocio**: país, forma jurídica (autónomo, SL, GmbH, LLC…),
   tu situación (empleados, intracomunitario, pagos fraccionados…), identidad (el NIF/IBAN se comprueban con el algoritmo del país) y
   facturación (IVA por defecto, vencimiento, Verifactu en España).
2. Con eso la Gestoría ya tiene tu **calendario fiscal real** (plazos desplazados a día hábil con los festivos del país), tus **modelos**
   y tu **estimación de impuestos**.
3. Haz tu primera factura, registra un gasto o importa el extracto del banco. Todo lo demás (contabilidad, libro de IVA, modelos, panel)
   se calcula solo.

## Qué hace
- **Puesta en marcha** (v201.1): los trámites oficiales para EMPEZAR en tu país (alta censal, seguridad social, registro de la
  sociedad, facturación electrónica…) con enlace a la web oficial, marca «verificar» donde la norma puede cambiar y casilla de hecho;
  y lo que falta para dejar lista la app (identificador, dirección, IBAN, avisos, primera factura, banco). Si pones una **fecha de inicio
  de actividad**, la Gestoría solo te muestra obligaciones de periodos que la alcanzan: nada «vencido» de antes de empezar.
- **Facturas legales**: borradores, emisión con número correlativo por serie (inmutable después; rectificativas en serie R), presupuestos y
  conversión, recurrentes (emisión automática o borradores), cobros parciales, vista previa real, PDF, e-factura XML (UBL 2.1 Peppol,
  Facturae 3.2.2, FatturaPA), envío por correo, menciones legales por país, inversión del sujeto pasivo, intracomunitarias, exportación,
  exentas, consumidor final (simplificada). **Verifactu** (España): huella SHA-256 encadenada según la Orden HAC/1177/2024 y QR de la AEAT.
- **Gastos**: base/IVA/total enlazados, categorías, deducibilidad, IVA autoliquidado (intracomunitario/ISP/importación), retenciones a
  profesionales, justificante adjunto, lectura del recibo con IA (opcional, coste visible), activos con cuadro de amortización.
- **Bancos**: importa CSV de cualquier banco (detecta columnas y formato), CAMT.053 y OFX; quita duplicados; casa cobros con facturas y
  pagos con gastos; sugiere categorías y aprende reglas; convierte cargos en gastos con el IVA desglosado.
- **Contabilidad** generada desde los documentos: diario, pérdidas y ganancias, balance (cuadra siempre), sumas y saldos, libro de IVA
  (emitidas/recibidas, por tipo, autoliquidado, neto), antigüedad de cobros, tesorería, plan de cuentas del país, asientos manuales.
- **Impuestos**: estimación anual explicada línea a línea (renta, cotizaciones, sociedades, IVA, reserva mensual, pagos previstos,
  hipótesis y avisos) con tus datos anualizados o con cifras que escribas; **simulador** de formas jurídicas y países; **modelos por
  casillas** del periodo (ES 303/130/111/349 · DE UStVA · GB VAT100 · NL BTW · FR CA3 · SE moms · IT LIPE · PT DP IVA · US Schedule C)
  con enlace a la sede oficial; datos del país verificados con fecha y corrección auditada.
- **Calendario fiscal**: vencimientos reales por tipo de entidad, periodicidad de IVA y situación; importes estimados; marcar presentado
  con justificante; posponer; vencimientos propios (una fecha o periódicos); suscripción iCal (Google, Apple, Outlook).
- **Avisos** 30/7/3/1/0 días antes (configurable): notificaciones **push** en navegador y móvil (sin tienda de apps), correo, Telegram,
  WhatsApp (Meta Cloud API o CallMeBot), ntfy, webhook (Discord, Slack, Make, n8n…) y la **bandeja del agente**; resumen diario y semanal,
  facturas impagadas, novedades legales del país; horas de silencio.
- **Legal**: buscador en directo sobre fuentes oficiales. Escribe la duda como la dirías («iva autónomos», «tarifa plana»,
  «Kleinunternehmer», «moms», «VAT registration threshold»): la app traduce siglas y palabras de uso a su nombre legal, pregunta a cada
  fuente y ordena por relevancia y rango de la norma. Arriba salen las **leyes clave** del país (y las normas básicas de la UE: IVA,
  RGPD, consumidores, morosidad, comercio electrónico, factura electrónica) con su texto oficial a un clic; debajo, un grupo por fuente
  con botón al buscador oficial. **Leer** abre el texto en la propia app (en España el texto CONSOLIDADO vigente) y **Guardar** lo deja
  en la biblioteca local con búsqueda de texto completo. Novedades del país filtradas por relevancia; resumen y preguntas con IA
  (opcional, coste visible). Fuentes en directo de 34 países: ver la tabla de abajo.
- **Documentos y firma**: 16 plantillas legales en español e inglés (contrato de servicios, NDA, encargado de tratamiento RGPD, política de
  privacidad, aviso legal, cookies, condiciones, propuesta, aceptación de presupuesto, reclamación de pago, recurso, aplazamiento,
  representación, acta, certificado de retenciones, carta) prellenadas con tu negocio; vista previa; PDF; **firma electrónica**: enlace
  personal por correo para cada firmante (`/gestoria-firma.html`), dibujar o escribir, código por correo opcional, evidencias (hora,
  IP, agente), PDF sellado (SHA-256 + sello Ed25519 + página de evidencias) y verificación pública por huella.
- **Contactos**, **búsqueda global**, exportaciones (CSV, XLSX, JSON, ICS), copia completa y restauración, papelera (nada se borra del
  todo), registro de actividad, varios negocios por Bytgon, español/inglés, tema claro/oscuro, móvil perfecto, atajos (Ctrl+K paleta,
  N nueva factura, G+letra).

## El agente la usa
11 herramientas (`gestoria_entities`, `gestoria_invoices`, `gestoria_expenses`, `gestoria_bank`, `gestoria_ledger`, `gestoria_tax`,
`gestoria_calendar`, `gestoria_legal`, `gestoria_docs`, `gestoria_notify`, `gestoria_reports`) con manual en el prompt del sistema y
un resumen vivo en el entorno (negocio activo, próximos vencimientos, avisos sin leer). Pídele: «prepara el 303 de este trimestre»,
«qué impuestos pago si facturo 60.000 €», «hazme un contrato de servicios para ACME y mándalo a firmar», «busca en el BOE la deducción
por…», «qué me falta para la web legalmente» (usa las plantillas al construir tus webs).

## Países
63 packs (`assets/gestoria/packs/*.json`): 9 profundos (España, Alemania, Suecia, EE. UU., Reino Unido, Francia, Italia, Portugal,
Países Bajos: todas las obligaciones, modelos, estimador, plan contable, festivos, fuentes legales) y 54 base (IVA, renta, sociedades,
obligaciones principales, autoridad, enlaces oficiales). Datos fiscales verificados a 2026-06 (`verified_at`); enlaces oficiales y
fuentes legales comprobados uno a uno el 10-nov-2026. Si una ley cambia antes que la app, corrígelo en Impuestos → Datos del país
(queda auditado y el agente lo usa). Nombres, conceptos y búsquedas funcionan en cualquier alfabeto (japonés, griego, cirílico, árabe…).

## Fuentes legales en directo (v201.1)
| País | Se consulta por su servicio oficial | Novedades |
|---|---|---|
| España | BOE: legislación consolidada (título y texto completo) y sumarios diarios | BOE de hoy |
| Unión Europea (25 packs) | EUR-Lex (CELLAR) en la lengua del país; normas básicas en vigor primero | — |
| Alemania | Gesetze im Internet: títulos y texto completo (devuelve el § exacto) | Bundesgesetzblatt |
| Suecia | Riksdagen (SFS) | SFS recién publicado · Skatteverket |
| Francia | BOFiP-Impôts (doctrina fiscal en vigor) | BOFiP · Service-Public Pro |
| Italia | — (Normattiva por enlace) | Agenzia delle Entrate · Gazzetta Ufficiale |
| Portugal | — (códigos por enlace) | Diário da República |
| Países Bajos | wetten.overheid.nl (Basiswettenbestand) | — |
| Reino Unido | legislation.gov.uk (título y texto) | HMRC |
| Estados Unidos | Federal Register (normas y propuestas) · eCFR título 26 | Federal Register · IRS |
| Japón · Canadá · Chile · México · Suiza · Australia · Brasil | e-Gov · Justice Laws · Ley Chile · DOF · Fedlex · Federal Register of Legislation · Receita Federal | DOF (México) · Receita Federal |

El resto de países tiene enlaces a su boletín y a su agencia tributaria. Mantenimiento: `node scripts/ge-legal-probe.mjs --read`
(consulta real a cada fuente y lectura del primer resultado) y `node scripts/ge-link-check.mjs` (los ~570 enlaces oficiales de los 63
packs: fuentes, leyes clave, modelos, sede, puesta en marcha). Los dos son gratuitos y no tocan los datos.

## Estados de un vencimiento (v201.1)
`Próximo` · `Esta semana` · `Vencido` (vencido de verdad: obligaba y no está marcado) · `Presentado` · `Cargo automático` (cuota que se
carga sola, p. ej. RETA: nunca «vencida») · `Anterior al alta` (vencía antes de que dieras de alta el negocio en la app: no se cuenta ni
se avisa). Los avisos solo salen por lo que de verdad obliga; el resumen diario y el semanal solo si hay algo que contar; las novedades
legales pasan un filtro de relevancia (materia fiscal, laboral o mercantil; fuera nombramientos, contratos, convenios, anuncios).

## Límites honestos
- La app **prepara** las declaraciones casilla a casilla; **tú las presentas** en la sede oficial con tu certificado (no hay presentación
  automática: cada administración exige certificado personal o colaborador social).
- La firma es electrónica simple/avanzada con evidencias (válida en la UE por el Reglamento eIDAS art. 25 y en la mayoría de países para
  contratos privados), no cualificada.
- Las estimaciones son orientativas y se marcan como tales; las cifras oficiales mandan.
- Las plantillas son información general: adáptalas a tu caso.

## Arquitectura (para quien mantenga la casa)
`assets/gestoria/model.js` + `validators.js` + `estimator.js` (isomorfos; `lib/ge-model.js` los reexporta en el servidor) ·
`api/gestoria.js` → `lib/ge-actions.js` (132 acciones) · `lib/ge-store.js` (JSON por entidad en `data/gestoria/`, cerrojo, auditoría,
papelera, instantánea) · `ge-packs.js` · `ge-invoice.js` · `ge-pdf.js` (PDF propio) · `ge-print.js` (Chromium CDP) · `ge-bank.js` ·
`ge-calendar.js` · `ge-scheduler.js` (arranca con `server.js`) · `ge-notify.js` · `ge-webpush.js` (RFC 8030/8291/8292 sin dependencias) ·
`ge-legal.js` · `ge-docs.js` · `ge-export.js` · `ge-fx.js` · `ge-ai.js`. Interfaz: `gestoria.html` (concha, sesión) +
`assets/gestoria/{app,main,charts,i18n}.js` + `views/*.js` + `assets/gestoria.css`; `gestoria-firma.html` (pública); `gestoria-sw.js`
(push); `gestoria.webmanifest` (PWA). Pruebas: `scripts/ge-model-test.mjs` (91), `scripts/test-bytgon-gestoria.mjs` (182), `scripts/ge-stale-test.mjs` (11, «actualizado sin reiniciar»),
`scripts/test-bytgon-gestoria-chrome.mjs` (88, flujos reales de botones y formularios) y `scripts/ge-qa-crawl.mjs` (auditoría de las 197
pantallas y hojas en escritorio, tableta y teléfono, de día y de noche: desbordes, flechas dobles, botones sin nombre, dianas táctiles,
texto recortado, iconos sin dibujar, textos rotos). Todo en instancia efímera, cero gasto. En vivo (no forman parte de los bancos):
`scripts/ge-legal-probe.mjs` y `scripts/ge-link-check.mjs`. Packs: `scripts/ge-build-base-packs.mjs` y después SIEMPRE
`scripts/ge-packs-v2011.mjs` (banderas, puesta en marcha, fuentes legales y enlaces verificados; idempotente).
Despliegue: `scripts/deploy-v2011-gestoria.sh`.
**Versiones y reinicio**: el servidor recarga `api/*.js` al cambiar en disco, pero `lib/` solo al reiniciar el servicio. Cada módulo que
decide el comportamiento lleva su `BUILD` (`ge-actions`, `ge-packs`, `ge-calendar`, `ge-legal`, `ge-scheduler`), la API espera
`EXPECT_BUILD` y la interfaz `GE_BUILD` (`assets/gestoria/app.js`): al subir de versión se cambian los siete a la vez (el banco de
núcleo falla si no coinciden). Si tras actualizar no coinciden en memoria, la API sigue respondiendo y avisa de «reinicio pendiente».
En `api/gestoria.js` no se importa por nombre nada de `lib/` que pueda no existir en la versión anterior.
Variables opcionales: `GESTORIA_TOKEN` (acceso por token para integraciones), `BYTGON_GESTORIA_MODEL` (modelo de IA), `BYTGON_PUBLIC_URL`
(enlaces absolutos en avisos y firmas).
