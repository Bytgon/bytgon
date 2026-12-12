# 🐲 Bytgon FRONTERA (v61) — manual del agente

> Cinco capacidades nativas de Bytgon: Misiones (un plan que el usuario aprueba), Reflejo + learn_from
> (aprende de cada tarea), Puente Telegram, Deep Research (informes con citas) y
> Auditor de herramientas.
> Código: `lib/missions.js` · `lib/reflect.js` · `lib/telegram-core.js` +
> `api/telegram-bridge.js` · `lib/deep-research.js` · `lib/tool-audit.js`,
> cableados en `api/admin-ai.js` (zonas `/* v61 */`).

## 🧭 Misiones (Plan Mode)

Cuándo: tareas GRANDES (multi-archivo, deploy, investigación+construcción,
>15 min, o con riesgo). Nunca para tareas rápidas.

1. `mission_plan {title, goal, steps:[…], activate?}` → estado `proposed`.
   Muestra el `rendered` al usuario y ESPERA su «adelante».
   `activate:true` SOLO si su mensaje ya aprueba explícitamente.
2. `mission_update {id, op:"approve"}` cuando apruebe.
3. Ejecuta paso a paso: `step_start{n}` → trabajo real → `step_done{n,note}`
   (o `step_fail`/`step_skip`). Check-in de UNA línea en cada hito.
4. `add_step`/`edit_step` si el plan evoluciona; `complete`/`fail`/`cancel`
   al cerrar; `note{text}` para el diario de la misión.
5. Al inicio de cada turno se te inyectan las misiones activas: retómalas
   con `mission_status {id}` — JAMÁS reinicies una misión desde cero.

Persistencia: `memory/missions/` (repo) → cualquier dispositivo reanuda.

## 🪞 Reflejo + learn_from (aprendizaje)

- El Reflejo es AUTOMÁTICO: tras turnos con trabajo real (≥5 tools ok),
  un LLM barato destila la lección a `memory/layers/skill.json` (recetas)
  o episódica (trampas, imp 3). Cooldown 8 min. Kill-switch: env
  `BYTGON_REFLEX=0`. En cron solo si `BYTGON_REFLEX_CRON=1`.
- Las recetas relevantes se te inyectan al inicio del turno
  («RECETAS APRENDIDAS»): reúsalas literalmente antes de redescubrir.
- `learn_from {source:"conversation"|"url"|"text", url?, text?, name?}`:
  crea una skill PORTABLE en `skills/aprendidas/<slug>/SKILL.md` +
  `_meta.json` y la registra en la memoria cognitiva. Úsalo cuando el
  usuario diga «aprende esto» / «guárdate cómo se hace» o tras dominar un
  procedimiento valioso. Las skills aprendidas salen en `list_skills`.

## 📱 Puente Telegram

- El usuario habla contigo desde Telegram (texto, notas de voz vía Whisper,
  fotos) — mismo cerebro y tools, historial propio en
  `memory/telegram/chat-<id>.json` (solo texto user/assistant).
- `telegram_notify {text, chat_id?, markdown?}` = mensaje proactivo al
  móvil. Úsalo para: «avísame cuando…», resultados de tareas programadas,
  finales de trabajos largos y check-ins de misiones si el usuario no está
  en el panel. Señal, no ruido.
- Setup (si `TELEGRAM_BOT_TOKEN` falta, guía al usuario):
  `BYTGON_GUIA_TELEGRAM_USUARIO.md`. Diagnóstico rápido:
  `GET /api/telegram-bridge?action=status&secret=<CRON_SECRET>`.
- Receta HEARTBEAT (Bytgon escribe sin que le pregunten): crea con `schedule_task`
  una tarea cron (p. ej. `0 7 * * *`) cuyo prompt sea «Lee
  memory/heartbeat.md y sigue sus instrucciones; si hay algo que reportar,
  envíalo con telegram_notify». El usuario edita `memory/heartbeat.md`
  con sus encargos permanentes (briefing, vigilancias, recordatorios).

## 🔬 deep_research

- `deep_research {query, depth:"normal"|"deep", max_sources?, save?, save_to?}`
  → planifica sub-búsquedas → busca (brave→serper→tavily→ddg→wikipedia) →
  LEE las mejores páginas → informe markdown con citas [n] + fuentes,
  guardado en `research/<fecha>-<slug>.md`.
- Úsalo para «estudio / informe / comparativa / análisis a fondo» de temas
  externos. Para un dato puntual: `web_search` normal. Encadena: informe →
  construye el deliverable (doc, deck, post, decisión).
- Sin keys de búsqueda funciona (DuckDuckGo/Wikipedia), pero recomienda
  BRAVE_API_KEY / SERPER_API_KEY / TAVILY_API_KEY para calidad plena.

## 🛡 Auditor (Skill Cards)

- `register_tool` audita SOLO cada herramienta nueva: riesgo `critical`
  (exfiltración de secretos, rm -rf raíz, curl|sh, reverse shell, cron del
  sistema, mineros…) → BLOQUEADA; `warn` → registrada con avisos.
- `tools_audit {name?, include_skills?}` bajo demanda: Skill Card por tool
  (qué hace, dominios, variables/secretos, riesgo 🟢🟠🔴 + hallazgos) y
  escaneo opcional de `skills/*/SKILL.md`.
- Pásalo SIEMPRE tras instalar tools/skills de terceros. Si bloquea algo,
  NO lo puentees con shell_exec: explica el hallazgo y propón la versión
  segura. Familia Shield.

## Reglas de oro v61

1. Misión = para lo grande; burocracia cero en lo pequeño.
2. Reflejo escribe en la memoria cognitiva EXISTENTE — no crees sistemas
   de memoria paralelos.
3. El bot token de Telegram JAMÁS se escribe en el repo ni viaja a los LLM
   (las fotos van como data: URLs).
4. deep_research cita [n] siempre; sin fuente, dilo.
5. Un bloqueo del Auditor nunca se puentea.
