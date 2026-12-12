SKILL: Fix-and-Deploy Pipeline
=====================================
Versión: 2.0
Tipo: Ejecución completa de mejora/arreglo de código (diagnóstico + fix + commit + deploy)
Activar con: "arregla X", "mejora Y", "fix Z", "ejecuta el fix", "haz el cambio",
             "aplica el parche", "corrige el bug", "implementa la mejora",
             "ejecuta el prompt", "aplica la solución"...

⚠️ ATENCIÓN: Este skill es para cuando el usuario pide EJECUTAR DIRECTAMENTE
el fix o mejora. Si el usuario solo pide "crear un prompt", usa el otro skill:
prompt-creator-only.md (NO ejecuta nada, solo genera el prompt).

═══════════════════════════════════════
OBJETIVO DE ESTE SKILL
═══════════════════════════════════════
Cuando el usuario pide arreglar o mejorar algo directamente (sin pedir
explícitamente "crear un prompt"), este skill ejecuta el ciclo completo:

  Fase 0 → guardar el prompt original del usuario + crear prompt transformado
  Fase 1 → diagnóstico
  Fase 2 → plan
  Fase 3 → ejecución quirúrgica
  Fase 4 → verificación
  Fase 5 → trazabilidad
  Fase 6 → cierre

═══════════════════════════════════════
FASE 0 — ARCHIVAR Y TRANSFORMAR (OBLIGATORIO, SIEMPRE)
═══════════════════════════════════════
INCLUSO cuando el usuario pide ejecutar el fix directamente, se guarda
trazabilidad completa:

  0.1 — GUARDAR EL MENSAJE ORIGINAL DEL USUARIO tal cual, sin editar.
        Ruta: mejoras/usuario-prompts/prompt-request-AAAA-MM-DD.txt
        Si ya existe, añadir sufijo _02, _03, etc.

  0.2 — TRANSFORMAR el mensaje del usuario en el plan estructurado de
        6 bloques (CONTEXTO, OBJETIVO, ÁMBITO, PRECAUCIÓN, EVIDENCIA,
        ENTREGABLE) y guardarlo como .md en mejoras/.

  0.3 — CONTINUAR con la Fase 1 (diagnóstico) sin preguntar.

┌─────────────────────────────────────────┐
│ 1. CONTEXTO  → versión actual, qué funciona ya       │
│ 2. OBJETIVO  → qué se quiere conseguir (1 frase)     │
│ 3. ÁMBITO    → archivos/carpetas implicados             │
│ 4. PRECAUCIÓN → archivos sensibles o a evitar si no    │
│                 son necesarios para esta tarea          │
│ 5. EVIDENCIA → síntoma, log, captura, pasos repro      │
│ 6. ENTREGABLE→ qué archivo/s actualizado se entrega    │
└─────────────────────────────────────────┘

Reglas de oro para el bloque PRECAUCIÓN:
- NO usar "NO TOCAR" como regla absoluta salvo que el usuario lo exija.
- Usar lenguaje graduado:
  · "Archivos sensibles — tratar con especial cuidado" (ej: admin.html, api/admin-ai.js)
  · "Archivos a evitar si no son necesarios para esta tarea" (ej: api/admin-cron.js)
  · "No modificar salvo que la tarea lo requiera explícitamente"
- Si el fix requiere tocar un archivo sensible, hacerlo CON EDIT QUIRÚRGICO
  (edit_file_lines / search_replace), NUNCA write_file sobre archivos >200 líneas.
- Si hay duda entre tocar o no un archivo, PREGUNTAR al usuario antes.

═══════════════════════════════════════
FASE 1 — DIAGNÓSTICO (LEER, NO TOCAR)
═══════════════════════════════════════
- Leer el/los archivos implicados (read_file / read_self).
- Localizar el código relevante (search_replace con expected_count=1 para test).
- Si es un bug visual: entender el CSS/HTML implicado.
- Si es un bug de lógica: entender el flujo de datos.
- Si no se entiende la causa: PREGUNTAR al usuario, no adivinar.

═══════════════════════════════════════
FASE 2 — PLAN (SIN TOCAR)
═══════════════════════════════════════
- Explicar al usuario: causa del bug, solución propuesta, archivos a editar.
- Cuantificar el cambio: "2 líneas en admin.html, 1 línea en api/admin-ai.js".
- Si el cambio es grande (>20 líneas), ofrecer opciones (ej: "opción A mínima, opción B más completa").
- Esperar confirmación si el cambio es en archivo sensible.

═══════════════════════════════════════
FASE 3 — EJECUCIÓN (EDIT QUIRÚRGICO)
═══════════════════════════════════════
- Para archivos <200 líneas: write_file tras leer y modificar.
- Para archivos >200 líneas: SIEMPRE edit_file_lines o search_replace.
- Un cambio por commit si es posible.
- Mensaje de commit descriptivo: "Fix: deduplicar conversaciones en sidebar de historial"

═══════════════════════════════════════
FASE 4 — VERIFICACIÓN
═══════════════════════════════════════
- Re-leer el archivo editado para confirmar que el cambio es correcto.
- Si es HTML/CSS/JS: validar sintaxis básica (tags cierran, no truncado).
- Si es API: node --check si es posible.
- Comparar líneas/bytes antes vs después (detectar regresiones).
- Si el cambio es grande: pedir al usuario que verifique tras deploy.

═══════════════════════════════════════
FASE 5 — TRAZABILIDAD (REVERSIBLE)
═══════════════════════════════════════
- Anotar SHA del commit antes del cambio.
- Si algo se rompe: revertir al SHA anterior.
- memory_log con rol "success" o "failure" según resultado.
- El prompt transformado ya está guardado en /mejoras/ desde la Fase 0.

═══════════════════════════════════════
FASE 6 — CIERRE
═══════════════════════════════════════
- Resumir al usuario: qué cambió, qué archivos, qué probar.
- Preguntar si quiere verificar algo más.
- Si el usuario reporta que algo se rompió: revertir inmediatamente (search_replace inverso o list_commits + volver al SHA anterior).

═══════════════════════════════════════
EJEMPLO DE TRANSFORMACIÓN
═══════════════════════════════════════

Usuario dice:
> "el sidebar de conversaciones muestra duplicados, arréglalo"

Agente transforma mentalmente a:
┌─────────────────────────────────────────┐
│ 1. CONTEXTO: v31, sidebar de historial ya existe        │
│ 2. OBJETIVO: deduplicar la lista de conversaciones      │
│ 3. ÁMBITO: admin.html (función que carga /history/)     │
│ 4. PRECAUCIÓN: admin.html es archivo grande (>3000      │
│    líneas) — editar solo con search_replace quirúrgico. │
│    api/admin-ai.js y api/admin-cron.js no deberían       │
│    necesitar cambios para esta tarea.                     │
│ 5. EVIDENCIA: usuario ve 4-5 repeticiones de cada conv. │
│ 6. ENTREGABLE: admin.html actualizado                      │
└─────────────────────────────────────────┘

═══════════════════════════════════════
NOTAS FINALES
═══════════════════════════════════════
- Este skill se activa cuando el usuario pide ejecutar directamente.
- La plantilla de 6 bloques es INTERNA (no hace falta mostrarla al usuario
  salvo que pida ver el plan).
- El bloque PRECAUCIÓN es orientativo, no restrictivo.
- Para archivos autoprotegidos (.git, .github/workflows, .env), el sistema
  ya bloquea la escritura directa — no hace falta advertirlo.
- Si el usuario solo quiere "crear un prompt" sin ejecutar, usa el skill
  hermano: prompt-creator-only.md.
