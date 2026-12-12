SKILL: Prompt Creator Only
===============================
Versión: 1.0
Tipo: Generación de prompts de mejora (SOLO prompt, NO ejecutar fix)
Activar con: "crea un prompt", "genera un prompt", "crea un prompt de mejora",
             "hazme un prompt para arreglar", "crea un prompt para mejorar X",
             "prompt para el agente", "necesito un prompt para..."

⚠️ ATENCIÓN: Este skill es SOLO para cuando el usuario pide CREAR UN PROMPT,
NO para ejecutar el fix. Si el usuario dice "arregla X", "mejora Y", "fix Z"
(sin pedir un prompt), usa el otro skill: fix-and-deploy-pipeline.md.

═══════════════════════════════════════
OBJETIVO DE ESTE SKILL
═══════════════════════════════════════
Cuando el usuario pide generar un prompt de mejora/arreglo para pasárselo
a otro agente o usarlo después, este skill se limita a:

  1. Guardar el mensaje EXACTO del usuario en /mejoras/usuario-prompts/
  2. Crear el prompt transformado en /mejoras/
  3. Informar al usuario y PARAR.

NO ejecuta el fix. NO modifica admin.html. NO hace diagnóstico ni
lee archivos del repo salvo que el usuario lo pida explícitamente.
El objetivo es GASTAR CERO RECURSOS en ejecutar nada — solo generar
el prompt.

═══════════════════════════════════════
FASE 1 — GUARDAR EL PROMPT ORIGINAL DEL USUARIO (OBLIGATORIO)
═══════════════════════════════════════
El mensaje EXACTO que el usuario ha escrito se guarda tal cual, sin
editar, sin transformar, con la fecha del día en el nombre del archivo.

Ruta: mejoras/usuario-prompts/prompt-request-AAAA-MM-DD.txt

Reglas:
- Si ya existe un archivo para ese día, añadir sufijo _02, _03, etc.
- Usar write_file con el contenido literal del usuario (escapado correcto).
- El usuario NO tiene que pedirlo — este paso es automático.

═══════════════════════════════════════
FASE 2 — CREAR EL PROMPT TRANSFORMADO
═══════════════════════════════════════
Re-escribir la petición del usuario usando esta plantilla:

┌───────────────────────────────────────────────────┐
│ 1. CONTEXTO  → versión actual, qué funciona ya              │
│ 2. OBJETIVO  → qué se quiere conseguir (1 frase)            │
│ 3. ÁMBITO    → archivos/carpetas implicados                 │
│ 4. PRECAUCIÓN → archivos sensibles o a evitar si no        │
│                 son necesarios para esta tarea               │
│ 5. EVIDENCIA → síntoma, log, captura, pasos repro           │
│ 6. ENTREGABLE→ qué archivo/s actualizado se entrega         │
└───────────────────────────────────────────────────┘

Reglas de oro para el bloque PRECAUCIÓN:
- NO usar "NO TOCAR" como regla absoluta salvo que el usuario lo exija.
- Usar lenguaje graduado:
  · "Archivos sensibles — tratar con especial cuidado"
  · "Archivos a evitar si no son necesarios para esta tarea"
  · "No modificar salvo que la tarea lo requiera explícitamente"
- Si el fix requiere tocar un archivo sensible, indicar que se use
  EDIT QUIRÚRGICO (edit_file_lines / search_replace), NUNCA write_file
  sobre archivos >200 líneas.

Guardar el prompt transformado en: mejoras/prompt-fix-<slug>.md
El <slug> debe ser descriptivo: ej. prompt-fix-conversations-v32.2.3.md

═══════════════════════════════════════
FASE 3 — INFORMAR Y PARAR
═══════════════════════════════════════
- Mostrar al usuario ambas rutas (prompt original + prompt transformado).
- Preguntar si quiere alguna corrección en el prompt generado.
- NO seguir con diagnóstico, NO leer archivos, NO ejecutar el fix.
- Si el usuario luego pide ejecutar el fix, se activa el otro skill
  (fix-and-deploy-pipeline.md).

═══════════════════════════════════════
EJEMPLO
═══════════════════════════════════════

Usuario dice:
> "crea un prompt para arreglar que el sidebar de conversaciones
>  muestre duplicados"

Agente:
1. Guarda mensaje original en mejoras/usuario-prompts/prompt-request-2026-05-27.txt
2. Crea prompt transformado en mejoras/prompt-fix-sidebar-duplicados.md
3. Informa: "✅ Prompt original guardado en mejoras/usuario-prompts/
   y prompt mejorado en mejoras/prompt-fix-sidebar-duplicados.md"
4. PARA. No lee admin.html, no busca código, no ejecuta nada.
