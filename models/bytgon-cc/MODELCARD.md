# 🐉 Bytgon CC (Compact Cognition) — Model Card v1.0

## Qué es

Bytgon CC es el **modelo propio de Bytgon**: no un foundation model entrenado desde cero (eso cuesta millones en GPUs), sino algo más inteligente para nuestro caso: **una base open-source compacta + una pila cognitiva de 6 capas que la amplifica en tiempo real**. Las ideas que hacen grandes a los modelos de frontera (razonamiento planificado, contexto masivo, herramientas), implementadas a pequeña escala **fuera de los pesos**: en la orquestación.

El resultado: un modelo que pesa 400 MB–1.9 GB, corre en un móvil, y sin embargo "sabe" todo lo que sabe tu Bytgon — porque el conocimiento vive en el repo, la memoria, el VPS e internet, no dentro del archivo.

## Arquitectura de capas

| Capa | Nombre | Qué hace | Inspiración |
|---|---|---|---|
| L0 | Núcleo | Base OSS por tier: Qwen2.5 0.5B/1.5B/3B (Apache-2.0) — la mejor familia compacta calidad/MB de 2025-26 | Base fuerte multilingüe |
| L1 | Persona | `persona.md`: método, honestidad, estilo por capas (respuesta corta primero → detalle después) | Respuestas útiles primero |
| L2 | Memoria | RAG en vivo sobre `memory_v2` (episódica + semántica + skills) con scoring de recencia/importancia | Contexto largo → aquí, contexto *externo* infinito |
| L3 | Plan | Plan interno oculto (≤140 tok) antes de responder preguntas duras; streaming inmediato de la respuesta | Razonamiento planificado (thinking) a escala mini |
| L4 | Council | Consulta paralela a modelos grandes (council/sub-agentes de Bytgon); integra mejoras solo si aportan | MoE "social": expertos = otros modelos |
| L5 | Aprendizaje | Cada intercambio útil se consolida como recuerdo → mejora continua sin re-entrenar | Retroalimentación permanente |

## Por qué así y no un modelo gigante

- **Streaming por capas**: el usuario ve tokens al instante mientras el sistema sigue computando (plan, council). La espera percibida ≈ 0 aunque el pipeline haga 2-3 pasadas.
- **Peso mínimo**: los pesos solo llevan lenguaje y razonamiento; los *datos* llegan por RAG. Instalar Bytgon CC = descargar la base una vez (Cache API persistente) + unos KB de persona/manifest.
- **Escala elástica**: el mismo `bytgon-cc` corre como Nano (0.5B WASM en un iPhone), Core (1.5B WebGPU en portátil) o gigante (cualquier modelo del VPS vía Ollama) sin cambiar nada para el usuario.

## Runtimes

1. **WebGPU** (navegador, MLC/WebLLM) — descarga única → Cache API persistente → offline para siempre.
2. **WASM** (navegador sin WebGPU, wllama/GGUF) — universal, incluso iOS Safari.
3. **VPS/desktop** (Ollama o llama.cpp vía `/api/local-llm`) — `ollama create bytgon-cc -f models/bytgon-cc/Modelfile`.

## Rendimiento orientativo (base Core 1.5B, Q4)

- ~15–45 tok/s en WebGPU de portátil medio; ~4–10 tok/s en WASM móvil.
- MMLU base Qwen2.5-1.5B ≈ 60; con L2 (memoria) y L4 (council) el sistema completo responde muy por encima de su clase en tareas *del dominio del usuario*, que es lo que importa.
- Ventana: 8k tokens nativos + contexto externo ilimitado vía RAG.

## Límites honestos

- Sin council ni memoria, es un 0.5–3B: excelente para su tamaño, no un 200B.
- Conocimiento del mundo congelado en la fecha de la base; lo actual llega por memoria/web/council.
- El "aprendizaje" (L5) es memoria externa, no gradientes: perfecto para hechos y preferencias, no cambia habilidades base.

## Hoja de ruta de mejora extrema

1. **v1.x** — más recuerdos = más listo (gratis, automático).
2. **v2** — LoRA fine-tune de la base Core con `history/` como dataset (unsloth, 1 GPU consumer, ~2h) → pesos *realmente* propios manteniendo tamaño.
3. **v3** — draft-model speculative decoding (Nano redacta, Core verifica) para 2-3× tok/s.
4. **v4** — destilación del council: respuestas del council pasan a dataset de LoRA continuo.

## Licencias

Bases Qwen2.5: Apache-2.0. SmolLM2: Apache-2.0. Llama 3.2: Llama Community License. Pila cognitiva Bytgon (este repo): MIT.

---
## v53 · Bytgon OS (arquitectura cognitiva completa)
El núcleo sigue siendo una base OSS compacta; la inteligencia vive en el sistema:
**Router** (dominio+dificultad → todo lo demás) · **TTC** (piensa 0/130/190 tokens de plan según lo merezca la pregunta, con autocrítica en profundo) · **Expertos modulares** (playbooks de programación/debugging/math/arquitectura/planificación/seguridad, instalables offline, activados por dominio) · **Herramientas nativas** (calc exacto sin eval, sandbox JS sin red/DOM con timeout, recall, now — protocolo ⟦tool:…⟧) · **Verificador** (ejecuta el código JS entregado; si falla, autocorrige y re-verifica) · **RAG local** (embeddings hash 384d + IndexedDB: conocimiento fuera del modelo, offline) · **Aprendizaje destilado** (hechos reutilizables por conversación, sin tocar pesos) · **Council off/auto/máx** (hasta 3 miembros, fusión por juez local) · **Gran ventana emulada** (compresión de historial largo) · **Perfil de dispositivo real** (tok/s medidos + shader-f16 → cuantización y presupuesto óptimos) · **Bytgon Grid** (runtime p2p: comparte tu máquina X horas; hoy entre tus dispositivos, mañana comunidad).
Filosofía: el conocimiento vive FUERA (memoria, repo, council, internet); el modelo solo razona, escribe y programa. Todo es opcional y desconectable.
