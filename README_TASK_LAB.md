# Bytgon Task Lab 2 (v202)

Tareas del agente, recordatorios, publicaciones, comprobaciones web y notas. Se programan en `/task-lab.html` (o desde el chat) y
las ejecuta un **planificador residente** que vive en el proceso del servidor: no necesita que haya un navegador abierto.

## Qué garantiza

| Garantía | Cómo |
|---|---|
| Se ejecuta a su hora | El planificador duerme hasta el instante exacto de la próxima cita (retraso típico: milisegundos). Arranca con el servidor; systemd lo mantiene. |
| Un trabajo largo no muere por un timeout | El agente se llama por `127.0.0.1` (nunca por el dominio público) y en streaming: hay señales cada 15 s y cada paso queda anotado en cuanto ocurre. |
| «Completada» significa hecho | Un 200 con `ok:false` es un fallo. Un turno cortado se continúa; si no termina queda *incompleta*. El agente cierra con `<task_result>` y, si la tarea lo pide, el motor comprueba el resultado por su cuenta (la URL responde, el archivo existe…). |
| Un fallo no «gasta» la tarea | Tarea → **ocurrencia** (la cita, con id estable) → **intentos**. Reintentar reabre la misma ocurrencia y conserva el historial. |
| Cada error recibe su trato | Red / 5xx / cuelgue: reintento con espera creciente. 429: reintento lento. 402, key o modelo: **bloqueada** con la causa (se reanuda sola cuando desaparece). |
| Sobrevive a un reinicio | Lo interrumpido se retoma desde su diario; lo vencido se ejecuta una vez al volver (o se omite, según la tarea). |
| Nada se publica dos veces | Arrendamiento con testigo entre procesos + registro de efectos ya hechos por ocurrencia (publicar, enviar, subir). |
| Ninguna key en las tareas | La tarea guarda `ai: { provider, model }`. La key la pone el servidor (`.env`) en el momento de ejecutar. |
| Las 08:00 de Madrid son siempre las 08:00 | Zona horaria IANA por tarea; política explícita en los cambios de hora. |

## Estados

`Programada` · `En cola` · `Ejecutándose` · `Reintentando` · `Esperando aprobación` · `Bloqueada` · `Incompleta` · `Pausada` ·
`Completada` · `Fallida` · `Cancelada` · `Caducada`. Cada ficha lleva una frase que explica qué pasa y qué hacer
(«El proveedor tardó demasiado en responder. Intento 1 de 3. Próximo reintento a las 08:34.»).

Pausar no mata lo que está en curso (termina y la tarea queda en pausa); «pausar y detener» o «detener» sí lo cortan.
Cancelar una ejecución de una tarea recurrente no detiene la serie.

## Archivos

| Archivo | Para qué |
|---|---|
| `assets/tasklab/tl-schedule.js` | **La única** librería de horarios (servidor y navegador): cron validado, zonas horarias, intervalos anclados, vista previa, alta rápida por texto. |
| `lib/ai-providers.js` | **Registro único de proveedores de IA**: alias → id canónico, qué proveedores tienen key, proveedor y modelo efectivos, comprobación del modelo contra el catálogo vivo. |
| `lib/tl-store.js` | Almacén en `data/tasklab/` (escritura atómica, rev, copia diaria, diario por ejecución, arrendamiento con testigo, efectos, ajustes). |
| `lib/tl-model.js` | Modelo: tarea / ocurrencia / intento, estados, catálogo de errores, migración del formato antiguo. |
| `lib/tl-engine.js` | Planificador residente + trabajadores + órdenes (crear, editar, pausar, reanudar, ejecutar ya, reintentar, cancelar, reprogramar, aprobar). |
| `lib/tl-exec.js` | Ejecutores: agente (red interna + SSE), publicación social, comprobación HTTP, recordatorio. Clasificación de errores, contrato de resultado y verificación. |
| `lib/tl-effects.js` | Efectos externos de una sola vez por ocurrencia. |
| `lib/tl-notify.js` | Avisos: bandeja, push del navegador, correo, Telegram, ntfy, webhook. |
| `lib/tl-notes.js` · `lib/tl-diag.js` · `lib/tl-agent-tools.js` | Notas · «Probar el sistema» · herramientas del agente sobre el planificador. |
| `api/tasklab.js` | API del Task Lab (REST + canal en vivo SSE). |
| `api/admin-cron.js` | Capa de compatibilidad: la API antigua traducida al motor nuevo. `api/_admin-cron-legacy.js`: planificador por ticks, solo para serverless. |
| `task-lab.html` · `assets/tasklab/{app,dialogs}.js` · `tasklab.css` · `tasklab-sw.js` | La aplicación. |

Datos: `data/tasklab/` (`tasks.json`, `runs/index.json`, `runs/<run>.jsonl`, `artifacts/`, `notes.json`, `settings.json`,
`effects.json`, `inbox.json`, `push.json`, `lock.json`, `backups/`, `legacy/`). Las actualizaciones no tocan esa carpeta y nunca se
sirve como estático.

## El agente

Herramientas: `schedule_task` (con `timezone`, `expect`, `budget_usd`, `catchup`, `approval`, `chain`), `update_scheduled_task`,
`list_scheduled_tasks`, `scheduled_task_runs` (qué pasó, con el diario), `planner_overview`, `pause_` / `resume_` /
`run_scheduled_task_now`, `cancel_scheduled_task`. Regla de zona horaria: se pasa `timezone` y el cron se escribe en hora LOCAL; el
resultado devuelve `next_runs_local` para comprobar.

En un turno lanzado por el planificador el agente no recibe las herramientas del PC del usuario (`pc_*`, `sys_*`): no puede
usarlas sin un panel abierto y así cada llamada lleva menos tokens.

## Pruebas (cero gasto, nada toca los datos reales)

```bash
node scripts/tl-schedule-test.mjs             # horarios: cron, zonas, cambios de hora, alta rápida      (90)
node scripts/test-bytgon-tasklab.mjs          # núcleo: modelo, almacén, registro, motor, ejecutores     (68)
node scripts/test-bytgon-tasklab-e2e.mjs      # servidor y agente REALES + proveedor simulado + SIGTERM  (18)
node scripts/test-bytgon-tasklab-chrome.mjs   # la interfaz en Chrome: portátil de día y teléfono de noche (30)
node scripts/tl-stale-test.mjs                # «actualizado sin reiniciar» (solo antes de desplegar)     (7)
```

En el propio Task Lab: **Salud → Probar el sistema**, seis pruebas de menos a más (planificador, almacén, conexión interna,
proveedor, turno del agente, borrador verificado). Las cuatro primeras son gratuitas.

## Decisiones

- **JSON con escritura atómica, no SQLite.** Un solo proceso escribe; cada cambio es leer → modificar → escribir en un tramo
  síncrono (transaccional dentro del proceso) y entre procesos manda el arrendamiento con testigo. `node:sqlite` sigue marcado como
  experimental en Node 22 y cada instalación puede llevar otra versión de Node. El almacén está aislado en `lib/tl-store.js` por si
  un día conviene cambiarlo.
- **«Exactamente una vez» no se promete** en destinos que no controlamos. Sí: ejecuciones recuperables y efectos que Bytgon no
  repite a ciegas.
- **Serverless (Vercel)** no puede tener un proceso residente: conserva el planificador por ticks con los arreglos imprescindibles.
