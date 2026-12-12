# Bytgon · Motor del agente (Motor 3 · v240)

El motor es la parte de Bytgon que conversa con el modelo: decide qué se le manda en cada llamada, ejecuta sus herramientas,
guarda el hilo y vigila el gasto. Nació en la v204 («Motor 2») para la API nativa de Anthropic y desde la v240 («Motor 3»)
**atiende a todos los proveedores** —Bytgon Router, compatibles con OpenAI, tu plan de ChatGPT, Gemini, servidores locales y
Anthropic— y **ejecuta en paralelo** lo que se puede hacer a la vez.

Página de estado y ajustes: **`/motor.html`** (también se abre al pulsar la pastilla «· caché NN %» de una respuesta del chat).

---

## 1 · Qué cambia para quien usa el chat

- **Una tarea = una ejecución.** No hay tandas ni «continúa»: el agente trabaja hasta terminar, hasta el tope de gasto que hayas
  puesto o hasta que lo pauses. Vale igual con un modelo gratuito del Router que con uno de pago.
- **El hilo exacto vive en el servidor** (`data/agent/sessions/<conversación>/`). El panel guarda su copia para pintarla, pero
  ya no es la que se le reenvía al modelo: en cada mensaje viaja solo lo nuevo.
- **Cada petición pesa una fracción.** El modelo recibe las herramientas de uso diario; el resto del catálogo lo busca cuando
  lo necesita. El primer «hola» pasa de unos 72.000 tokens a unos 12.600 (apartado 4).
- **Varias cosas a la vez.** Si el modelo pide en una misma respuesta leer tres archivos, buscar en la web y generar dos
  imágenes, se hacen a la vez. Lo que cambia cosas (escribir, publicar, programar…) va de una en una y en el orden pedido.
- **Varias conversaciones a la vez.** Una tarea larga en una conversación no bloquea a las demás.
- **Conversaciones largas sin romperse.** Cuando el contexto pesa, la parte antigua se resume y los últimos pasos se conservan
  íntegros; lo que tú has escrito se conserva literal y el hilo completo sigue en disco (`conv_recall` lo consulta).
- **Si el proveedor dice «no cabe»** (el tope de entrada de una cuenta gratuita, la ventana de un modelo pequeño), el motor
  resume y sigue; no hay que hacer nada ni empezar otra conversación.
- **Tope de gasto por ejecución** (20 $ por defecto, avisa al 80 %): al llegar se detiene, lo guarda todo y pregunta.
- **Si se corta tu conexión**, la tarea sigue en el servidor y el panel la sigue en vivo en cuanto vuelve.
- **Si escribes mientras trabaja**, el mensaje se le entrega «en vuelo» y lo lee en su siguiente paso. No arranca otro agente.
- **Pausar para de verdad**: lo que ya estaba en marcha termina y se guarda; lo que no había empezado no se ejecuta.
- **Memoria con fecha y vigencia.** Un dato nuevo sustituye al antiguo; lo momentáneo se guarda como volátil; cada recuerdo
  llega al modelo con su edad.

Nada de esto cambia la forma de pedir las cosas. Si el motor se apaga o falla dos veces seguidas, atiende el bucle anterior.

---

## 2 · Todos los proveedores

Lo mismo en todos —una ejecución, hilo en el servidor, resultados dimensionados, tope de gasto, mensaje «en vuelo», pausa—,
con lo que cambia fuera de la API nativa de Anthropic:

- **Catálogo compacto** (de fábrica cuando hay más de 40 herramientas): el núcleo de uso diario va declarado y el resto se
  encuentra con `tool_search` y se ejecuta con `tool_call`. El prefijo —sistema y herramientas— es idéntico byte a byte en
  toda la conversación, que es lo que la caché automática de esos proveedores necesita para acertar. `tools: all` devuelve el
  catálogo entero.
- **`tool_search` que no engorda el hilo**: devuelve la ficha (descripción y parámetros) de las herramientas que casan de
  verdad —cuatro como mucho, salvo que el modelo pida otra cifra— y una línea por cada una del resto de su familia. Buscar el
  nombre exacto devuelve solo esa ficha. Repetir una búsqueda no vuelve a meter las mismas fichas.
- **Compactación adaptativa.** El motor mide si el proveedor lee de caché. Si en dos o más llamadas grandes no ha leído nada
  (o si ni siquiera informa del uso), baja el umbral de resumen al de «sin caché» —cada paso estaba pagando el hilo entero— y
  lo dice una vez en el chat. Si empieza a leer, vuelve al umbral normal.
- **Techo de entrada.** Algunas cuentas tienen un tope de tamaño por petición muy por debajo de la ventana del modelo (las
  gratuitas del Router, por ejemplo). Cuando el proveedor rechaza una petición por tamaño, el motor lo trata como «no cabe»:
  resume, reintenta y apunta el tope en la conversación; desde entonces resume antes de volver a tocarlo. El tamaño se cuenta
  como lo cuentan esas pasarelas: caracteres de los mensajes, de las llamadas y de las definiciones, entre 3,5.
- **Una conversación antigua que no cabe** (un historial largo hecho con el bucle anterior): se resume todo lo anterior a tu
  último mensaje antes de la primera llamada.
- **Unidad de uso (Bytgon Router).** Todas las llamadas de un mismo turno —los pasos con herramientas, los ayudantes, el
  resumen de una compactación— llevan la cabecera `x-bytgon-unit`: el Router las cuenta como un solo uso de la cuenta. A
  ningún otro proveedor se le manda. `BYTGON_M3_UNIT=0` la apaga.
- **Uso real y caché**: se pide el uso en streaming (`stream_options.include_usage`); para modelos de Anthropic servidos por
  una pasarela compatible con OpenAI se marcan el sistema y el último mensaje del usuario (`cache_control`); en OpenAI y
  OpenRouter viaja una clave de caché por conversación. Si un proveedor falla con estas pistas se retiran solas y queda
  apuntado (`BYTGON_M3_HINTS=0` las apaga).
- **Límites del proveedor.** El motor decide con lo que el proveedor DICE del rechazo —estado HTTP, código del error, la espera que pide
  (`retry-after`) y si dice que no se reintente—, no con las palabras del mensaje: un tope diario o un cupo agotado (por su código, o
  porque manda esperar diez minutos o más) se enseña a la primera, sin reintentos; la falta de saldo, igual; un límite de ritmo que pide
  esperar poco (hasta dos minutos: peticiones por minuto, un modelo saturado) se espera y se reintenta sin cortar la tarea. El final
  del turno lleva la señal sin palabras: `error_limit` (`daily`, `rate`, `credit` o `unavailable`), `error_code`, `error_status` y
  `retry_after_s`.
- **Una suscripción seleccionada** (un plan, por ejemplo): el agente sabe desde el primer mensaje qué sale por ella y qué no; si cambias
  de proveedor a mitad de conversación, le llega como novedad. Lo que sirve el plan queda anotado como tal en el libro de uso.
- El **respaldo entre proveedores** se conserva (el fallo queda anotado a nombre de quien falló y la respuesta a nombre de quien
  respondió); una **tarea programada** deja los reintentos largos a su planificador.

### Modelos pequeños

Un modelo pequeño se equivoca de maneras previsibles. El motor lo encauza y, si no hay manera, para con un mensaje claro:

| El modelo… | El motor… |
|---|---|
| nombra una herramienta que no existe | no ejecuta nada y le dice las que se parecen |
| llama a una herramienta del catálogo sin haber visto sus parámetros | no la ejecuta con argumentos inventados: le entrega la ficha |
| manda los argumentos de `tool_call` como texto, sueltos o con otro nombre | los entiende |
| repite la misma búsqueda | no repite las fichas; avisa a la tercera y para a la quinta |
| busca una cosa tras otra sin usar nada | avisa a la cuarta búsqueda seguida y para a la octava |
| falla seis veces seguidas con las herramientas | para y lo dice |
| contesta en blanco | dos reintentos y un mensaje claro (nunca una respuesta vacía) |
| escribe la llamada a la herramienta como texto | se lo pide una vez de la forma correcta |
| no admite herramientas (el proveedor las rechaza) | contesta sin ellas en vez de fallar, y lo dice; en el mensaje siguiente vuelve a probar |

---

## 3 · En paralelo

- **Herramientas.** Las llamadas independientes de una misma respuesta se ejecutan a la vez, hasta `parallel_tools` (4). Van a
  la vez: leer, buscar, consultar, peticiones GET, operaciones de consulta de archivos, generar imágenes, vídeo o voz, y los
  ayudantes. Todo lo demás —escribir, publicar, programar, el navegador, tu PC, conectores, herramientas propias— va de una en
  una y en el orden escrito. Un comando de consola va a la vez solo si TODO él es de consulta (`ls`, `cat`, `grep`, `git
  status`, `curl` de lectura…): un intérprete, un guion o una compilación van siempre en orden.
- **El hilo es determinista**: los resultados entran en el hilo y en el panel en el orden en que el modelo pidió las llamadas,
  terminen en el orden que terminen.
- **Pausa a mitad de un lote**: lo que ya corría termina y se conserva; lo que no había empezado queda como «no ejecutado».
- **Un fallo en una** no tumba a las demás: vuelve como resultado de esa llamada.
- **Ayudantes.** Varios `subagent_run` de una misma respuesta trabajan a la vez, hasta `parallel_helpers` (3); cada uno con su
  número en los avisos y su progreso en su tarjeta. Un ayudante nunca escribe en el chat.
- **Conversaciones.** Cada conversación tiene su ejecución en el servidor.

---

## 4 · Lo que pesa cada petición (medido)

`scripts/m3-size-test.mjs`: el servidor real con el catálogo completo (181 herramientas), turnos por SSE como los del panel y
un proveedor simulado que mide lo que recibe. Bytes = cuerpo exacto de la petición. Tokens = como los cuenta el Router para
su tope de entrada (caracteres / 3,5).

| Petición | Bucle anterior | Motor 3 | Veces menos |
|---|---|---|---|
| El primer «hola» | 253.179 B · 71.710 tokens | 44.746 B · 12.640 tokens | 5,7 |
| Conversación normal, 6.º mensaje | 258.758 B · 73.181 tokens | 49.432 B · 13.862 tokens | 5,3 |
| Con una herramienta del día a día (2.ª petición) | 254.025 B · 71.901 tokens | 45.426 B · 12.793 tokens | 5,6 |
| Con una herramienta bajo demanda, tras buscarla | 254.290 B · 71.972 tokens | 50.525 B · 14.063 tokens | 5,1 |
| …y tras ejecutarla | — | 51.451 B · 14.278 tokens | — |

Herramientas declaradas en cada petición: 181 → 31. El tope de entrada de una cuenta gratuita del Router es de 60.000
tokens: con el bucle anterior no cabía ni el primer mensaje; con el Motor 3 sobran más de 45.000.

**La misma tarea larga por los dos caminos** (69 pasos del modelo y 135 usos de herramientas, guionizados; proveedor
simulado; son cifras para comparar):

| | Ejecuciones | Herramientas por petición | Tokens de entrada | Petición media | Petición mayor |
|---|---|---|---|---|---|
| Bucle anterior · proveedor sin caché | 25 tandas | 181 | 11.426.225 | 165.597 | 207.582 |
| Motor 3 · proveedor sin caché | 2 | 39 | 2.208.787 (÷ 5,2) | 27.269 | 45.032 |
| Bucle anterior · proveedor con caché automática | 25 tandas | 181 | 11.426.228 (77 % de caché) | 165.598 | 207.582 |
| Motor 3 · proveedor con caché automática | 2 | 39 | 10.526.578 (98 % de caché) | 152.559 | 219.886 |

Sin caché, el motor resume a menudo (12 veces en esa tarea) para que cada paso no pague el hilo entero; con caché deja crecer
el hilo, porque releerlo cuesta una fracción.

---

## 5 · Cómo funciona

**Sesión y hilo exacto** (`lib/ag-session.js`). Cada conversación tiene en el servidor un `transcript.jsonl` que solo crece y
un `state.json`. Lo que manda el panel se concilia con lo guardado: si coincide, se añade solo lo nuevo; si el panel muestra
otra cosa (historial editado), se abre un hilo nuevo a partir de lo que ve el usuario. Quien llama sin pedir sesión usa el
mismo motor sin dejar nada en disco. Las tareas programadas tienen una sesión por ejecución.

**Prefijo congelado y caché** (`lib/ag-anthropic.js`, `lib/ag-context.js`). El sistema se divide en un núcleo estable y un
contexto de sesión; con las herramientas forman un prefijo que se congela al empezar la conversación y se guarda por su
contenido: tras reiniciar el servidor sale idéntico byte a byte. Lo que cambia (hora, memoria evocada, misiones, novedades del
entorno) viaja como una nota del turno detrás del mensaje del usuario. Con la API nativa de Anthropic, tres marcas de caché
(núcleo, final de la petición anterior y final de la actual) hacen que a partir de la segunda llamada se lea de caché más del
90 % de la entrada.

**Herramientas bajo demanda** (`lib/ag-toolbox.js`). Viajan declaradas las de uso continuo y las del motor (`tool_search`,
`tool_call`, `result_read`, `conv_recall`, `subagent_run`); el resto se encuentra con `tool_search` (sinónimos en español e
inglés). Con la API de Anthropic la carga diferida es nativa; en los demás proveedores, el modo compacto del apartado 2. Las
familias que nombra tu primer mensaje nacen cargadas. Los manuales de cada familia se entregan la primera vez que se usa.

**Resultados dimensionados** (`lib/ag-results.js`). Al modelo le llega cada resultado hasta 16.000 / 32.000 / 60.000
caracteres según el perfil; la copia completa queda en disco y la lee por tramos o por búsqueda con `result_read`.

**Compactación sin perder el hilo** (`lib/ag-compact.js`). Se corta en el final de una petición ya enviada, nunca a mitad; se
resume la parte antigua y los últimos pasos se conservan. Tus mensajes se conservan literales en una nota. Con la API de
Anthropic el resumen lo hace y lo firma el servidor; en los demás, un modelo de la instalación (o, si no hay, un registro
literal sin modelo). El hilo entero sigue en disco.

**Gobernador** (`lib/ag-governor.js`). Tope de gasto, de minutos y de llamadas por ejecución; esfuerzo según el tamaño de la
tarea; detección de bucles; y, con la API de Anthropic, un recordatorio que mantiene viva la caché mientras una herramienta
lenta tarda más de 4 minutos.

**Recuperación** (`lib/ag-engine.js`). Reintentos con espera para saturación y cortes; si la API rechaza un parámetro, el
motor lo desactiva y sigue; si la respuesta se corta por el límite de salida, continúa. Dos fallos internos seguidos apartan
el motor 10 minutos y el agente usa el bucle anterior. Un turno que no llega a tener respuesta (cuenta sin saldo, corte en la
primera llamada) no rompe la conversación. Sin saldo no se reintenta: mensaje claro y «continúa» cuando vuelva.

**Memoria con vigencia** (`lib/ag-memory.js`). `remember` acepta `supersedes` y `volatile`; un hecho con el mismo sujeto y
predicado sustituye al anterior; `recall_memory` devuelve lo vigente con su edad; `memory_review` lista duplicados,
contradicciones y recuerdos caducos.

**Decisor** (`lib/ag-decide.js`). Clasifica cada petición (rápida / normal / larga, familias de herramientas, si hace falta
memoria) con reglas sin coste. Opcionalmente, con una clave de TypeSafe (`TYPESAFE_API_KEY`), usa su modelo de decisiones.

**Ayudantes.** `subagent_run` encarga búsquedas y lecturas largas a un ayudante con su propio contexto (solo lectura, con su
propio tope) y devuelve la conclusión, no los volcados. Si hay un modelo barato configurado en el enrutado, lo usa; si no,
trabaja con el mismo modelo que el turno.

---

## 6 · Ajustes

En `/motor.html` o `POST /api/agent-engine {action:"settings", patch:{…}}`. Se guardan en `data/agent/settings.json` y se
aplican sin reiniciar.

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `enabled` | sí | Apagado, el agente usa el bucle anterior con todos los proveedores. |
| `other_providers` | sí | El motor atiende a todos los proveedores. Apagado, solo a la API nativa de Anthropic: Router, compatibles con OpenAI, ChatGPT, Gemini y locales vuelven al bucle anterior. |
| `parallel_tools` | 4 | Llamadas independientes de una misma respuesta que se ejecutan a la vez (1 = de una en una). |
| `parallel_helpers` | 3 | Ayudantes trabajando a la vez. |
| `profile` | `equilibrado` | `economico` (resultados de 16.000 caracteres; resume a 160.000 tokens, a 40.000 sin caché), `equilibrado` (32.000; 250.000 / 48.000), `maximo` (60.000; 420.000 / 110.000). |
| `compact_at`, `compact_at_nocache`, `keep_calls` | 0 (según perfil) | Umbral de resumen en tokens (con caché y sin ella) y pasos recientes que se conservan íntegros. |
| `tools` | `auto` | `auto` (bajo demanda; compacto fuera de Anthropic con catálogos grandes), `defer`, `compact`, `all`. |
| `budget_usd` | 20 | Tope por ejecución; 0 = sin tope. El panel o una tarea pueden mandar el suyo (`engine.budget_usd`). |
| `max_minutes` / `max_calls` | 240 / 400 | Pausa y pregunta al llegar. |
| `effort` | `auto` | `auto` o un nivel fijo. Lo elegido en el chat para un mensaje manda. |
| `cache_keepalive` | sí | Mantiene la caché durante herramientas lentas (API de Anthropic). |
| `subagents` | sí | Permite `subagent_run`. |
| `decider` | `auto` | `reglas`, `jev` o `auto`. |

Variables de entorno: `BYTGON_ENGINE=0` (apagado total, manda sobre los ajustes), `AGENT_BUDGET_USD`, `AGENT_MAX_MINUTES`,
`AGENT_MAX_CALLS`, `AGENT_COMPACT_AT_TOKENS`, `AGENT_TOOLS_MODE`, `AGENT_PROFILE`, `BYTGON_AGENT_DIR`, `BYTGON_M3_HINTS=0`
(sin pistas de uso y de caché), `BYTGON_M3_UNIT=0` (sin unidad de uso), `TYPESAFE_API_KEY`.

---

## 7 · API

`GET /api/agent-engine?action=status` · `…?action=session&id=<conv>` · `…?action=sessions&limit=30`
`POST /api/agent-engine` con `{action:"settings", patch}` · `{action:"steer", id, text, mid}` · `{action:"gc"}` (simulación) ·
`{action:"gc", dry:false, confirm:"LIMPIAR"}`. Piden la sesión del dueño.

El estado trae `all_providers: 240` y `parallel: 240` cuando el motor que hay en memoria es el Motor 3. La ficha de una sesión
trae `tools_mode` (`defer`, `compact`, `all`) y `in_cap` (el techo de entrada aprendido, 0 si no hay).

En `POST /api/admin-ai` el cuerpo admite `engine: { session:true, tz, session_id, budget_usd }`, `engine:false` (bucle
anterior para esa petición) y `engine:{steer:true}`. El final del turno añade `engine:{ build, run, calls, cost, session,
cache_share, compactions }`; `stopped_reason` puede ser `loop` (bucle detectado), `empty` (el modelo no contesta), `budget`,
`calls`, `time`, `pc_tools`, `provider_error` (con `error_kind` y, si el proveedor puso un límite, `error_limit`, `error_code`,
`error_status` y `retry_after_s`; los mismos campos van en el paso `provider_error`). El evento `parallel` avisa de un lote de herramientas a la vez.

---

## 8 · Datos en disco

```
data/agent/settings.json                     ajustes
data/agent/prefix/<sha>.json                 prefijos congelados (compartidos entre conversaciones)
data/agent/sessions/<conv>/transcript.jsonl  el hilo exacto (solo crece)
data/agent/sessions/<conv>/state.json        totales, épocas, lo enviado, techo de entrada
data/agent/sessions/<conv>/results/R<n>.txt  resultados completos de herramientas
data/agent/sessions/<conv>/media/            imágenes adjuntas
data/agent/sessions/<conv>/sub/              informes de los ayudantes
```

`data/agent/` queda fuera del control de versiones (contiene conversaciones). Nada se borra solo: la limpieza es siempre a
petición y con confirmación escrita.

---

## 9 · Archivos

`lib/ag-engine.js` (el bucle), `ag-session.js`, `ag-anthropic.js`, `ag-toolbox.js`, `ag-results.js`, `ag-manuals.js`,
`ag-context.js`, `ag-compact.js`, `ag-governor.js`, `ag-memory.js`, `ag-decide.js`, `ag-pricing.js`; `api/agent-engine.js`;
`motor.html`. En `api/admin-ai.js`, el enganche del motor y sus adaptadores (`scripts/ag-patch-admin-ai.py` y, encima,
`scripts/m3-patch-admin-ai.py`: nueve cambios en líneas propias).

---

## 10 · Pruebas

Todas corren sin gasto y sin red, contra simuladores que validan las peticiones como los servicios de verdad.

| Banco | Qué prueba | Resultado |
|---|---|---|
| `scripts/m3-test.mjs` | paralelo, otros proveedores, modelos pequeños, límites del proveedor, tamaño y techo, ajustes, parche | 165/165 |
| `scripts/m3-e2e-test.mjs` | el servidor real por SSE con un Router simulado: diez secciones (catálogo compacto, paralelo, varias conversaciones, pistas, interruptor de proveedores, modelo pequeño, techo de entrada, pausa a mitad de un lote, ayudantes, límites del proveedor) | 75/75 |
| `scripts/m3-size-test.mjs` | lo que pesa cada petición (apartado 4) | 12/12 |
| `scripts/m3-chrome-test.mjs` | el panel en Chrome: tarjetas a la vez, progreso de cada ayudante, pausa con el botón, dos conversaciones | 24/24 |
| `scripts/ag-unit-test.mjs` | las piezas | 165/165 |
| `scripts/test-bytgon-motor.mjs` | el bucle contra el simulador de la API de Anthropic | 136/136 |
| `scripts/test-bytgon-motor-e2e.mjs` | el servidor real con la API de Anthropic simulada | 63/63 |
| `scripts/test-bytgon-motor-chrome.mjs` | el panel en Chrome con la API de Anthropic simulada | 26/26 |

**Sonda en vivo** (`scripts/ag-live-probe.mjs`): comprueba contra la API real de Anthropic las seis cosas de las que depende
el ahorro (caché escrita y leída, herramientas bajo demanda, notas de sistema, compactación a demanda, recuperación de un
historial editado y mantenimiento de la caché). Sin `--run` no llama a nadie; `--count` usa solo el contador de tokens, que
no se factura. Gasta dinero de la cuenta del dueño: es decisión suya lanzarla. Las claves de organización necesitan además
`ANTHROPIC_WORKSPACE_ID`.

---

## 11 · Límites y supuestos

- Fuera de la API nativa de Anthropic no hay razonamiento firmado ni compactación del servidor, y la caché es la que dé cada
  proveedor (automática por prefijo en unos; con marcas, en modelos de Anthropic servidos por una pasarela; ninguna en otros).
- Lo comprobado con otros proveedores es contra simuladores hechos con su comportamiento documentado y observado. La primera
  prueba con un modelo real es mirar, en una conversación con herramientas, que cada petición pesa lo que dice el apartado 4.
- En modo compacto un modelo solo puede llamar directamente a las herramientas declaradas; las demás, con `tool_call`. Las de
  tu PC (carpetas y control) viajan declaradas si ya estaba conectado al empezar la conversación.
- El tope de entrada de un proveedor se aprende con su primer rechazo (que no se cobra): antes de ese rechazo el motor no lo
  conoce, salvo que el umbral «sin caché» ya lo esquive.
- Si eliges a mano el contexto de un mensaje (modo mínimo o personalizado), esa petición la atiende el bucle anterior.
- Varias instancias del servidor compartiendo disco no están contempladas: el candado de sesión es por proceso.

---

## 12 · Si algo va mal

**Pausar.** La pausa es una orden al servidor (`POST /api/conv-live` con `action: 'pause'`); el botón del chat la manda. El
motor obedece al terminar lo que ya estaba en marcha. Mientras suelta, un mensaje nuevo espera y arranca después como un turno
normal. `GET /api/agent-engine` dice sin sesión qué motor hay en memoria (`x-agent-engine`).

1. Devolver los demás proveedores al bucle anterior: `/motor.html` → «Atender a todos los proveedores» (sin reiniciar).
2. Herramientas de una en una: «Herramientas a la vez» = 1.
3. Apagar el motor entero: `/motor.html` (sin reiniciar), o `BYTGON_ENGINE=0` en el `.env` y reiniciar.
4. El cortacircuitos lo hace solo tras dos fallos internos seguidos (10 minutos).
