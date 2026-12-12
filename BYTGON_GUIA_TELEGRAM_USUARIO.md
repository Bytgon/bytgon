# 📱 Bytgon en tu Telegram — guía del usuario (v61 FRONTERA)

> En 10 minutos tendrás a Bytgon en el bolsillo: le escribes (o le mandas
> **notas de voz** 🎙 o **fotos** 📷) desde Telegram y te responde el MISMO
> SuperAgente del panel, con todas sus herramientas, memoria y estudios.
> Y él podrá **avisarte al móvil** cuando terminen sus tareas.

## Paso 1 · Crea tu bot (2 min, en Telegram)

1. Abre Telegram y busca **@BotFather** (el oficial, con verificado azul).
2. Envíale `/newbot` → nombre visible (p. ej. `Bytgon`) → usuario del bot
   (p. ej. `mi_bytgon_bot`, debe terminar en `bot`).
3. BotFather te da el **token** (algo como `1234567890:AAF...xyz`).
   Cópialo — es la llave del bot: **no lo compartas nunca**.

## Paso 2 · Añade las variables al servidor

En el **VPS**: edita el `.env` de Bytgon y añade (y en **Vercel** →
Settings → Environment Variables, las mismas):

```
TELEGRAM_BOT_TOKEN=el-token-de-botfather
TELEGRAM_PAIR_CODE=un-codigo-secreto-que-tu-inventes
```

- `TELEGRAM_PAIR_CODE`: invéntalo tú (p. ej. `dragon-verde-77`). Es lo que
  escribirás UNA vez en el chat para emparejar. Sin él, nadie —aunque
  encuentre tu bot— puede hablar con tu agente.
- Opcionales:
  - `TELEGRAM_CHAT_IDS=123456789` → allowlist fija de chats (alternativa
    o complemento al código).
  - `TELEGRAM_PROVIDER` / `TELEGRAM_MODEL` → fija el LLM del puente (si no,
    usa el auto-detectado de tus keys, como el Companion).
  - `TELEGRAM_MAX_STEPS=12` → pasos máx. por turno desde Telegram.
- Necesarias ya existentes: `PUBLIC_URL` (tu dominio, p. ej.
  `https://tudominio.com`) y `CRON_SECRET`. Para las notas de voz:
  `GROQ_API_KEY` u `OPENAI_API_KEY` (Whisper).

Después: `sudo systemctl restart bytgon` en el VPS.

## Paso 3 · Registra el webhook (1 clic)

Abre en el navegador (sustituye tu dominio y tu CRON_SECRET):

```
https://TUDOMINIO/api/telegram-bridge?action=setup&secret=TU_CRON_SECRET
```

Verás `{ ok: true, bot: "@mi_bytgon_bot", ... }`. Eso conecta Telegram →
tu Bytgon con un token secreto derivado (nadie más puede llamar al webhook).

- ¿Cómo va todo?: `...?action=status&secret=TU_CRON_SECRET`
- Desconectar: `...?action=remove&secret=TU_CRON_SECRET`

## Paso 4 · Empareja tu chat (1 mensaje)

En Telegram, abre tu bot y envía:

```
/start dragon-verde-77
```

(con TU código). Verás «🐲✨ ¡Emparejado!». Listo: háblale como en el panel.

## Qué puedes hacer desde Telegram

- **Texto**: cualquier cosa del panel — «revisa el repo», «genera un logo»,
  «programa un post», «¿cómo va la misión?».
- **Nota de voz** 🎙: la transcribe (Whisper) y actúa.
- **Foto** 📷 (con texto opcional): la ve y actúa sobre ella.
- **Comandos**: `/nuevo` (hilo limpio) · `/status` (dónde corre + central)
  · `/ayuda`.
- **Avisos proactivos**: pídele en el panel o por Telegram «avísame por
  Telegram cuando termine X» — usará `telegram_notify`. Las tareas
  programadas también pueden avisarte al terminar.

## 💓 Extra: tu heartbeat (Bytgon te escribe sin que le preguntes)

Dile a Bytgon (en el panel o por Telegram):

> «Crea el archivo memory/heartbeat.md con mis encargos permanentes y
> prográmate una tarea diaria a las 7:00 que lo lea, haga lo que pida y
> me mande el resumen por telegram_notify.»

Edita luego `memory/heartbeat.md` cuando quieras (briefing matinal,
vigilar una web, recordatorios…) — sin reprogramar nada.

## Seguridad (cómo está protegido)

- Solo chats **emparejados** (código o allowlist) hablan con el agente.
- El webhook valida un secret token derivado — nadie puede inyectar updates.
- El bot token **jamás** se guarda en el repo ni viaja a los proveedores
  LLM (las fotos van como datos, no como URLs con token).
- Historial de Telegram: `memory/telegram/` (privado, runtime, fuera del
  código fuente).
- Si pierdes el token del bot: en BotFather `/revoke` → nuevo token →
  actualiza el `.env` y repite el Paso 3.

## Problemas típicos

| Síntoma | Causa y arreglo |
|---|---|
| El bot no contesta | ¿Webhook registrado? Corre `?action=status...` y mira `webhook.url` y `last_error`. ¿`PUBLIC_URL` correcto y con HTTPS? |
| «no está emparejado» | Envía `/start TU_CODIGO` (o añade tu id a `TELEGRAM_CHAT_IDS`). |
| Voz: «Sin GROQ_API_KEY…» | Añade `GROQ_API_KEY` (gratis) u `OPENAI_API_KEY` al env. |
| Responde «Missing provider» | No hay key de LLM en el env del servidor: añade una (GOOGLE_API_KEY, OPENROUTER_API_KEY…) o fija `TELEGRAM_PROVIDER`/`TELEGRAM_MODEL`. |
| Tarda mucho | Tareas largas siguen en el hilo del panel; el puente espera hasta ~4,5 min y te avisa si se corta. |
