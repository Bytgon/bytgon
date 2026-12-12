---
name: Bytgon-Gemini-Veo3-Video-Generator
description: Pipeline maestro para generar videos cinematográficos con Veo 3.0 vía Gemini + Composio. Cubre submit, polling con workbench, descarga a repo, y tareas programadas autónomas para no depender de sesión abierta.
version: 1.0.0
tags: [gemini, veo-3, composio, video-generation, polling, autonomous, scheduled-tasks, bytgon]
created: 2026-06-12
---

# 🐉 Bytgon Gemini Veo 3 — Video Generator

Pipeline completo para generar videos cinematográficos de animación 3D con **Veo 3.0** (`veo-3.0-generate-001`) vía **Gemini + Composio**, con descarga autónoma programada.

---

## 🔑 PRINCIPIOS CLAVE

1. **Gemini API Key NUNCA en el chat** — Se toma de Vercel env vars (`GEMINI_API_KEY`) o del panel en `gemini` key. Composio la resuelve automáticamente.
2. **Un modelo, un flujo** — SIEMPRE usar `veo-3.0-generate-001` (el que funciona). NO usar `veo-3.1` ni `veo-3.1-fast` (esos son preview, no generan video real).
3. **Submit + Polling separados** — Primero submit (instantáneo), luego polling con workbench.
4. **Workbench para polling, NO COMPOSIO_MULTI_EXECUTE_TOOL directamente** — `GEMINI_WAIT_FOR_VIDEO` llamado directo falla con "Missing presigned URL" si el video no está listo. El workbench con `run_composio_tool` + retry loop es la única forma fiable.
5. **Descarga inmediata al repo** — El `s3url` de Cloudflare R2 CADUCA (~1 hora). Hay que descargarlo YA.
6. **Tareas programadas para autonomía** — Si no quieres dejar la sesión abierta, programa un `schedule_task` con `kind:"once"` para 3-5 minutos después.

---

## 🛠️ HERRAMIENTAS INVOLUCRADAS

| Herramienta | Tipo | Propósito |
|---|---|---|
| `COMPOSIO_MULTI_EXECUTE_TOOL` + `GEMINI_GENERATE_VIDEOS` | MCP Submit | Enviar generación a Veo 3 |
| `COMPOSIO_REMOTE_WORKBENCH` + `run_composio_tool("GEMINI_WAIT_FOR_VIDEO")` | MCP Polling | Esperar a que el video esté listo (con retry loop) |
| `download_to_repo` | Built-in | Guardar el mp4 en el repo antes de que caduque el S3 URL |
| `schedule_task` | Built-in | Programar descarga autónoma sin sesión abierta |

---

## 📋 FLUJO COMPLETO — MÉTODO CON SESIÓN ABIERTA

### PASO 1 — SUBMIT: Enviar generación a Veo 3

Usar `mcp_call_tool` con `COMPOSIO_MULTI_EXECUTE_TOOL`:

```json
{
  "connector_id": "composio",
  "tool_name": "COMPOSIO_MULTI_EXECUTE_TOOL",
  "tool_args": {
    "tools": [
      {
        "tool_slug": "GEMINI_GENERATE_VIDEOS",
        "arguments": {
          "model": "veo-3.0-generate-001",
          "prompt": "<PROMPT_COMPLETO_AQUI>",
          "resolution": "1080p",
          "aspect_ratio": "16:9",
          "duration_seconds": 8,
          "negative_prompt": "cartoon, drawing, low quality, blurry, text, watermark, flat shading, 2D"
        }
      }
    ],
    "sync_response_to_workbench": false,
    "current_step": "SUBMITTING_VIDEO_GENERATION"
  }
}
```

**⚠️ CRÍTICO:**
- `model` SIEMPRE `"veo-3.0-generate-001"` (NUNCA `3.1` ni `3.1-fast`)
- `duration_seconds`: 8 (máximo recomendado para Veo 3)
- `resolution`: `"1080p"` o `"720p"`
- `aspect_ratio`: `"16:9"` (horizontal) o `"9:16"` (vertical)
- `negative_prompt`: SIEMPRE incluir `"cartoon, drawing, low quality, blurry, text, watermark, flat shading, 2D"`
- `sync_response_to_workbench`: `false` (no necesitamos guardar la respuesta en el workbench aún)

**Respuesta esperada:**
```json
{
  "ok": true,
  "result": {
    "content": [{
      "type": "text",
      "text": "{\"data\":{\"results\":[{\"response\":{\"successful\":true,\"data\":{\"operation_name\":\"models/veo-3.0-generate-001/operations/XXXXXXXXX\",...}}}]}}"
    }]
  }
}
```

**Extraer:** `operation_name` (ej: `"models/veo-3.0-generate-001/operations/qx163h01of9z"`)

---

### PASO 2 — POLLING: Esperar con workbench + retry loop

**⚠️ NO USAR `GEMINI_WAIT_FOR_VIDEO` directo en `COMPOSIO_MULTI_EXECUTE_TOOL`** — falla con "Missing presigned URL" si el video no está listo aún.

**USAR `COMPOSIO_REMOTE_WORKBENCH`** con este script Python exacto:

```python
import time

op = "models/veo-3.0-generate-001/operations/XXXXXXXXX"  # ← REEMPLAZAR con el real
print(f"Polling: {op}")

for i in range(1, 13):  # Hasta 13 intentos (~3 min total)
    res, err = run_composio_tool("GEMINI_WAIT_FOR_VIDEO", {"operation_name": op})
    if err:
        print(f"Attempt {i}: err={err[:150]}")
        time.sleep(12)
        continue
    
    d = res.get("data", {}) if isinstance(res, dict) else {}
    vf = d.get("video_file", {})
    url = vf.get("s3url", "") if isinstance(vf, dict) else ""
    done = d.get("done", False)
    success = d.get("success", False)
    
    print(f"Attempt {i}: success={success}, done={done}, url={bool(url)}")
    
    if url:
        print(f"DOWNLOAD_URL:{url}")
        break
    
    if done and not url:
        rai = d.get("rai_filtering", {})
        print(f"Done no video. RAI: {rai}")
        break
    
    time.sleep(12)
else:
    print("TIMEOUT after 13 attempts")
```

**Llamada MCP:**
```json
{
  "connector_id": "composio",
  "tool_name": "COMPOSIO_REMOTE_WORKBENCH",
  "tool_args": {
    "code_to_execute": "<SCRIPT_PYTHON_DE_ARRIBA>",
    "current_step": "POLLING_VIDEO"
  }
}
```

**Respuesta esperada:** En el `stdout` buscar la línea `DOWNLOAD_URL:https://...`

**⚠️ NOTAS CRÍTICAS:**
- El `s3url` es de Cloudflare R2 con firma pre-firmada. **CADUCA en ~1 hora.**
- Veo 3 tarda entre 30s y 120s en generar. A veces hasta 10-12 min.
- Si sale `done=true` sin `url`, puede ser **RAI filtering** (contenido bloqueado por seguridad) o **quota exhaustion**. Cambiar el prompt y reintentar.

---

### PASO 3 — DESCARGAR: Guardar en el repo

Inmediatamente después de obtener el `s3url`:

```
download_to_repo({
  url: "<S3URL_OBTENIDO>",
  path: "assets/generated/<nombre_descriptivo>.mp4",
  message: "Add <descripción> cinematic video Veo 3"
})
```

**⚠️** El `s3url` CADUCA. No esperar. Descargar ya.

---

## 📋 FLUJO COMPLETO — MÉTODO AUTÓNOMO (SIN SESIÓN ABIERTA)

Cuando no quieres/puedes dejar la sesión abierta esperando el polling:

### PASO 1 — SUBMIT (igual que arriba)

Enviar generación y obtener `operation_name`.

### PASO 2 — PROGRAMAR TAREA DE DESCARGA

```json
{
  "name": "descargar_video_<slug_descriptivo>",
  "kind": "once",
  "run_at": "<ISO_TIMESTAMP_3_MINUTOS_DESPUES_DE_AHORA>",
  "prompt": "<INSTRUCCIONES_COMPLETAS_PARA_EL_AGENT_AUTONOMO>"
}
```

**⚠️ IMPORTANTE:** El `prompt` de la tarea DEBE contener instrucciones AUTO-CONTENIDAS. El agente que ejecuta la tarea es una instancia FRESCA que no tiene contexto de esta conversación. Debe incluir:

1. El `operation_name` exacto
2. El script Python de polling completo
3. Instrucciones de descarga con `download_to_repo`
4. Plan B si falla (re-programar en 5 min)

**Ejemplo de prompt para la tarea programada:**

```
IMPORTANTE: Descarga el video de Veo 3 que YA está generándose.
Operation: models/veo-3.0-generate-001/operations/rgzmf7tqugr8

PASO 1 — Polling: Usa mcp_call_tool con COMPOSIO_REMOTE_WORKBENCH, connector_id "composio", y este código Python:

import time
op = "models/veo-3.0-generate-001/operations/rgzmf7tqugr8"
print(f"Polling: {op}")
for i in range(1, 13):
    res, err = run_composio_tool("GEMINI_WAIT_FOR_VIDEO", {"operation_name": op})
    if err:
        print(f"Attempt {i}: err={err[:120]}")
        time.sleep(12)
        continue
    d = res.get("data", {}) if isinstance(res, dict) else {}
    vf = d.get("video_file", {})
    url = vf.get("s3url", "") if isinstance(vf, dict) else ""
    done = d.get("done", False)
    print(f"Attempt {i}: success={d.get('success')}, done={done}, url={bool(url)}")
    if url:
        print(f"DOWNLOAD_URL:{url}")
        break
    if done and not url:
        print(f"Done no video. RAI: {d.get('rai_filtering')}")
        break
    time.sleep(12)
else:
    print("TIMEOUT")

PASO 2 — Descarga: Extrae la URL después de "DOWNLOAD_URL:" del stdout y llama a download_to_repo con:
- url: la URL extraída
- path: "assets/generated/<nombre>.mp4"
- message: "Add <descripción> Veo 3 video"

PASO 3 — Si falla: Programa schedule_task con kind:"once" para dentro de 5 minutos con estas mismas instrucciones.
```

---

## 🎨 PROMPT ENGINEERING PARA VEO 3

### Anatomía de un buen prompt

```
[CINEMATIC STYLE] [SUBJECT DESCRIPTION] [ACTION/MOVEMENT] [CAMERA WORK] [LIGHTING] [QUALITY] [ATMOSPHERE]
```

### Ejemplo probado (dragón azul Bytgon):

```
Epic cinematic scene of a majestic sapphire-blue 3D animated dragon soaring 
through a misty mountain valley at golden hour, massive wings spread wide 
with translucent membrane catching the sunlight, iridescent scales shimmering 
in cobalt and azure, glowing amber eyes, camera slowly dollies and pans 
following the dragon's majestic flight, volumetric clouds parting as it flies 
through, particles of light and dust in the air, photorealistic feature-film-level 
rendering, cinematic depth of field, 8K quality, dramatic orchestral atmosphere
```

### Palabras clave que funcionan bien:
- `cinematic`, `photorealistic feature-film-level rendering`, `8K quality`
- `volumetric lighting/clouds/fog`, `cinematic depth of field`
- `camera slowly dollies/pans/tracks`
- `iridescent`, `translucent`, `shimmering`, `glowing`
- `golden hour`, `ethereal`, `atmospheric`

### Negative prompt estándar:
```
cartoon, drawing, low quality, blurry, text, watermark, flat shading, 2D
```
Añadir `scary, dark, horror` si es escena familiar/infantil.

---

## 🐛 ERRORES CONOCIDOS Y SOLUCIONES

| Error | Causa | Solución |
|---|---|---|
| `Failed to download video: Missing presigned URL` en MULTI_EXECUTE directo | Video aún no listo; `GEMINI_WAIT_FOR_VIDEO` llamado directo no tiene lógica de retry | Usar **WORKBENCH** con `run_composio_tool` + retry loop |
| `Done but no video. RAI: {...}` | Safety filter bloqueó el contenido | Suavizar el prompt: quitar `fire`, `explosion`, `weapon`, `blood` |
| `429 RESOURCE_EXHAUSTED` | Demasiados jobs paralelos | Mantener máximo 3-5 jobs simultáneos |
| `operation_name not found` | Se usó un operation de preview (3.1/3.1-fast) | Usar solo `veo-3.0-generate-001` |
| `COMPOSIO_REMOTE_WORKBENCH` abortado | Timeout del servidor (3 min hard limit en workbench) | Reintentar; si falla 2 veces, usar método autónomo con tarea programada |
| s3url caducado al descargar | Se esperó demasiado (>1h) | Descargar INMEDIATAMENTE tras obtener s3url |
| Prompt mutilado (caracteres especiales) | Comillas, saltos de línea, emojis rompen JSON | Usar `\n` escapado; evitar emojis en prompt; mantener en ASCII |
| Video generado pero con artefactos/borroso | Prompt muy complejo o contradictorio | Simplificar: máximo 3-4 elementos visuales clave |

---

## 📊 FLUJO VISUAL

```
┌─────────────────────────────────────────────────────────────────┐
│                    VEÓ 3 VIDEO PIPELINE                          │
├─────────────────────────────────────────────────────────────────┤
│                                                                   │
│  [1] SUBMIT                    [2] POLLING                       │
│  ┌──────────────────┐         ┌──────────────────────┐          │
│  │ GEMINI_GENERATE_ │         │ COMPOSIO_REMOTE_     │          │
│  │ VIDEOS           │ ──────▶ │ WORKBENCH            │          │
│  │ veo-3.0-gen-001  │         │ run_composio_tool(    │          │
│  │ prompt + neg      │         │   GEMINI_WAIT_FOR_   │          │
│  │ 1080p + 16:9     │         │   VIDEO, retry x13)  │          │
│  │ duration: 8s      │         │                      │          │
│  └──────────────────┘         └─────────┬────────────┘          │
│        │                                │                        │
│        ▼                                ▼                        │
│  operation_name               s3url (Cloudflare R2)              │
│  "models/veo-3.0.../          "https://temp.4d4f16c6..."         │
│   operations/XXXXX"                                              │
│                                         │                        │
│  [3] DOWNLOAD                           │                        │
│  ┌──────────────────────────────────────┘                        │
│  │ download_to_repo({                                           │
│  │   url: s3url,                                                │
│  │   path: "assets/generated/<name>.mp4"                        │
│  │ })                                                            │
│  └────────────────────────────────────────────────────────────── │
│                                                                   │
│  [ALT] AUTONOMOUS MODE (sin sesión abierta)                      │
│  ┌────────────────────────────────────────────────────────────── │
│  │ schedule_task({                                              │
│  │   name: "descargar_video_...",                               │
│  │   kind: "once",                                              │
│  │   run_at: "ISO + 3 min",                                     │
│  │   prompt: "<instrucciones auto-contenidas>"                  │
│  │ })                                                            │
│  └────────────────────────────────────────────────────────────── │
│                                                                   │
└─────────────────────────────────────────────────────────────────┘
```

---

## 📁 ARCHIVOS RELACIONADOS

- `.skills/tools/` — Custom tools registradas
- `api/admin-ai.js` — `mcp_call_tool`, `schedule_task`, `download_to_repo`
- `api/admin-cron.js` — Ejecutor de tareas programadas (cada minuto)
- `assets/generated/` — Destino de videos descargados

---

## ✅ CHECKLIST DE VERIFICACIÓN

Antes de dar por terminado, confirmar:

- [ ] `operation_name` extraído correctamente del paso 1
- [ ] Polling hecho con **WORKBENCH** (no MULTI_EXECUTE directo)
- [ ] `s3url` no vacío y empieza con `https://temp.`
- [ ] `download_to_repo` ejecutado y confirmado con commit SHA
- [ ] Archivo existe en `assets/generated/<nombre>.mp4`
- [ ] Si se usó tarea programada: verificar que `next_run` es futuro (~3 min)
- [ ] Tamaño del video > 1MB (si es <100KB, el prompt fue bloqueado o mutilado)

---

## 🧠 MEMORIA

Al completar con éxito, guardar en `memory_log` con role `"success"` y tags `["veo3", "gemini", "composio", "video"]` para que futuros agentes puedan reutilizar este flujo.
