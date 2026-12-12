# Bytgon Génesis · CRIADOR — SKILL v64 (motor v1.6 «…+Huevo Fuerte+Sabiduría»)

Manual del agente para entender, cuidar, diagnosticar y EVOLUCIONAR los
modelos originales Génesis (Neutron→God): redes neuronales reales que nacen
de 0 y se entrenan en el dispositivo del usuario. Guía humana hermana:
`BYTGON_GUIA_GENESIS_USUARIO.md`.

## 1 · Mapa y cableado (dónde está todo)

- Motor ÚNICO: `assets/bytgon-genesis.js` (v1.6, huella 1312). Wrapper
  (UI/criadero/API) + `CORE_SRC` = núcleo matemático embebido como UN string
  de una línea (línea ~82) que corre en un Web Worker.
- **BIRTH_STAGE = 1** (v1.5): los huevos NUEVOS nacen en etapa 1 (🐤 Cría,
  357,408 parámetros) — el curriculum de 14 semillas pide ese cuerpo. La
  escalera STAGES no cambió; las almas nacidas antes siguen en su etapa.
  Aliento v1.6: 360 pasos (180 Corazón con T=96/B=8 + 180 con todo).
- Semillas (14): `models/bytgon-genesis/{corazon,metodo,pensar,lengua,
  mundo,numeros,historias,tiempo,ingles,logica,palabras,crear,bytgon,
  codigo}.md` (264/152/153/136/132/142/104/108/110/119/117/107/103/103).
  Formato: bloques separados por línea en blanco; pares `U:`/`B:` =
  diálogos; `#` = comentario. Fallbacks embebidos. v61 = lengua/mundo ·
  v62 = numeros/historias · v63 = tiempo/ingles · v64 = logica/palabras/
  crear. El 🌙 Sueño (v1.6) = boost(id, 60): una hora de entrenamiento
  profundo con el mismo ritual del Impulso.
- Persistencia: IndexedDB `bytgon_genesis_v1` (stores: meta, weights,
  corpus). TODO local del navegador. Exportable como `.bytgon`.
- Cableado en `admin.html` (NO tocar sin protocolo): script tag línea ~660;
  provider `bytgon_genesis` ~3407; `runLocalChat` → `BytgonGenesis.chat`
  ~3565; montaje del panel ~3586; `observeExchange` en ~6073 (local) y
  ~6272 (nube). Ids/keys estables: `bytgon_genesis`, `genesis-neutron`…

## 2 · API pública (window.BytgonGenesis)

`chat({model,messages,onToken,onPhase,signal,maxNew})` → streaming ·
`observeExchange(u,a,{provider})` (Escucha, con dedup FNV) · `hatch(id)` ·
`trainToggle(id,on?)` · `grow(id)` · `feedText(id,titulo,texto)` ·
`schoolExam(id,onProgress?)` (v1.3: cartilla — devuelve {score,total,
detail,history} y guarda la nota en meta.school) · `boost(id,mins,onTick)`
/ `boostStop(id)` (v1.4: crianza a fondo — examen→entrenar→examen→
resumen {score0,score1,tokens,params,stages}; el agente puede lanzarlo) ·
`exportModel(id)` / `importModel(id,file)` · `resetEgg(id)` · `status(id)`
/ `list()` · `heart()` (fuentes de semillas) · `on(ev,fn)` (init/update).
Campos clave de `status()`: params, cap, stage, stageName, tokensLife,
tokensStage, ready (8×params), optimal (2.5×ready), loss, **lossHeart**
(pérdida SOLO en ventanas del Corazón — la métrica honesta), **school**
(últimas notas de la cartilla), boosting (v1.4), tokSec, msStep, listen,
autoGrow, training, corpusItems.

## 3 · Núcleo (lo que hay dentro)

Transformer byte-level: V=260 (256 bytes + BOS/EOS/USR/BYT), RMSNorm +
RoPE (HD=32 FIJO por cabeza → las tablas de posición sobreviven al
crecimiento) + SwiGLU (h≈8/3·d) + embeddings compartidos. 24 etapas
(STAGES): d 64→4608, L 2→130, T 128→512; PARAMS_AT[0]=111168 …
PARAMS_AT[23]≈33.1B (diseño). Neutron nace en etapa 0 y su tope es 11.

## 4 · Entrenamiento (v1.2)

- AdamW (b1 .9, b2 .95, wd .01 selectivo, clip global 1.0), warmup 60,
  coseno a 50k. HP por etapa en STAGES (lr 3e-3→1.2e-4, B 6→1).
- **Pérdida ponderada por rol** (v58): predecir el texto del humano pesa
  0.35, la respuesta de Bytgon 1.0. Exacta: dCE = wt·(p−y), gs=scale/Σwt.
  Roles se construyen en `addCorpusEntry` (corte en TOK_BYT).
- **Tres despensas** (v59): heart / seeds / items. pH = items<30 ? 0.30 :
  0.18 · pS = 0.22 · resto items con 35% de sesgo al cuarto más reciente.
  El Corazón y los Saberes NUNCA se diluyen (ración garantizada).
- **lossHeart**: pérdida media de las ventanas cuyo primer trozo es del
  Corazón, publicada en cada progress y suavizada 0.9/0.1 en el wrapper.
- **Voz serena (EMA)**: `m.E` se actualiza tras cada paso (α=0.005,
  semivida ~139 pasos). La GENERACIÓN usa siempre E; el entrenamiento W.
  Congelada durante generate (genBusy pausa el bucle).
- **Aliento** (nacimiento): 320 pasos en 2 fases — 180 solo Corazón con
  T=96/B=8 (más repeticiones), 140 con todo y HP de etapa restaurados.
- Autosave: cada 45 s (o 250 pasos) + al ocultar pestaña.

## 5 · Generación

KV-cache incremental por token. Muestreo: penalización CTRL (~96 últimos),
freno anti-eco de 6 bytes (si los últimos 5 bytes ya sonaron, el 6º que
seguía pierde 4 logits), top-k, min-p relativo al mejor, temperatura por
edad (0.9/0.85/0.8 con topk 48/40/36 y minp 0.05/0.06/0.07).

## 6 · Evolución (Net2Net) y 🌱 Crecer solo

`growModel` ensancha/profundiza PRESERVANDO: pesos viejos copiados, columnas
nuevas ~0, capas nuevas «transparentes» (ao y dn a cero exacto), normas ×
sComp=√(d0/d1), reloj de Adam continúa, E re-sembrada del cuerpo nuevo.
Auto-grow dispara solo si: etapa CONSOLIDADA (tokensStage ≥ 2.5×8×params) ∧
msStep×(paramsSig/params) < 2800 ms ∧ ≥5 min desde el último ∧ autoGrow≠off.

## 7 · Formato `.bytgon` (BGN1)

`[u32 MAGIC 'BGN1'][u32 hlen][header JSON][pad4][W off×f32][M][V][E si
header.ema]`. El header lleva cfg/t/table/meta(tokensSeen,stepsDone)/ema.
Compat total: almas viejas cargan con E=W; código viejo ignora el bloque E.

## 8 · REGLAS DE ORO al editar el motor (no romper al niño)

1. `CORE_SRC` es UNA línea: dentro, saltos = `\n` literales y comillas
   dobles = `\"`. JAMÁS backticks ni `${`. Edita por anclas exactas.
2. La línea del hash de Escucha (`var hh = fnv(u + '…' + a)`) contiene un
   **U+0001 LITERAL invisible** como separador. No reescribirla a mano.
3. Ids, keys de localStorage/IndexedDB, nombres de stages (d/L) y el
   PROVIDER_ID son ESTABLES. La escalera STAGES no se reordena: los stages
   guardados de los usuarios la indexan.
4. Cambios de serialización: siempre con flag en el header + rama de
   compatibilidad en deserialize (patrón `ema`).
5. Tras CUALQUIER edición: `node --check assets/bytgon-genesis.js`, huella
   `wc -l`, y test mínimo en Node:
   `node -e "const A=require('./assets/bytgon-genesis.js');"` (el wrapper
   exporta la API; para el núcleo, extraer CORE_SRC y evaluarlo con un
   `self` simulado, crear modelo d=16/L=1, un trainStep con corpus de
   juguete y comprobar que la pérdida baja y serialize→deserialize→
   forwardLast coincide). Protocolo completo: secciones A–F del contexto.

## 9 · Playbook del criador (cómo ayudar al usuario)

- **Diagnóstico**: pide una captura del criadero o guía al usuario a leer
  status(): lossHeart alta con loss baja = comida diluida (que alimente
  semillas/diálogos); tok/s bajo = etapa alta para su máquina (pausar o
  exportar); balbuceo vacío = red pequeña para esa pregunta (normal).
- **Expectativas honestas**: etapas 0–1 sílabas; 2–3 palabras y saludos;
  4–5 frases hiladas y patrones «pienso:»; 6+ = exportar a cómputo serio.
  NUNCA vendas humo: el panel distingue real vs diseño y tú también.
- **Comida óptima**: pares U:/B: cortos del dominio del usuario (la
  respuesta pesa 1.0). Sugiérele editar las semillas — y ofrécete a
  redactárselas (eres bueno en eso).
- **Ritual**: examen diario, entrenar 10–15 min, Escucha ON, exportar
  semanal. El 🌱 gestiona las evoluciones solo.
- Si el usuario pide mejoras del motor: lee este skill entero, respeta la
  sección 8, y elige del ROADMAP de abajo (impacto/riesgo anotados).

## 10 · ROADMAP v60+ — ideas para llevarlo al infinito

Ordenadas por (impacto / esfuerzo / riesgo). Las ⭐ son el camino crítico.

| # | Idea | Qué es | Imp/Esf/Riesgo |
|---|---|---|---|
| ⭐1 | **WebGPU backend** | matmuls del forward/backward en compute shaders (fallback JS intacto). Abre etapas 4–8 EN el navegador (10–100×) | 🔥🔥🔥 / alto / medio |
| ⭐2 | **Modo profesor** (distilación) | el agente grande genera lecciones U:/B: a medida (del brain/memoria/dominio del usuario) y las da con feedText; opcional: tool `genesis_teach` en admin-ai | 🔥🔥🔥 / medio / bajo |
| ✅3 | **Cartilla escolar** | **HECHA en v61 (motor v1.3)**: examen fijo de 12 preguntas con nota por palabras clave, historial en meta.school (cap 40) y nota en el botón 🎓. Ampliable: más preguntas, nota por etapa esperada | 🔥🔥 / bajo / bajo |
| 4 | **👍/👎 en chat** | feedback del usuario pesa el intercambio (×2 o exclusión) antes de entrar por Escucha | 🔥🔥 / bajo / bajo |
| 5 | **Sueños con validación** | replay generativo: sus MEJORES respuestas (validadas por el agente grande o por 👍) vuelven al corpus. Anti-colapso: solo curadas, ración pequeña | 🔥🔥 / medio / medio |
| 6 | **Conversor de alma** | script BGN1 → safetensors/GGUF para entrenar etapas altas fuera (PyTorch/llama.cpp) y reimportar | 🔥🔥🔥 / medio / bajo |
| 7 | **Grid federado** | entrenamiento repartido entre dispositivos del usuario vía api/grid.js: promedio periódico de pesos (FedAvg del linaje) | 🔥🔥 / alto / medio |
| 8 | **Curriculum automático** | si lossHeart sube o se estanca, subir pH temporalmente (ya hay señal medida; falta el regulador) | 🔥 / bajo / bajo |
| 9 | **Tokenizador BPE creciente** | aprender merges de bytes→subpalabras al evolucionar (remapeo de embeddings al crecer V). Más contexto efectivo por token | 🔥🔥 / alto / alto |
| 10 | **RoPE scaling (NTK)** | estirar el contexto real al evolucionar sin re-aprender posiciones | 🔥 / bajo / medio |
| 11 | **LoRA-bebé** | adaptadores pequeños por especialidad (expertos del linaje) exportables e intercambiables | 🔥🔥 / medio / medio |
| 12 | **Cerebro→alimento** | destilar automáticamente lo importante de brain/memoria cognitiva a docs de alimento periódicos (scheduler) | 🔥🔥 / medio / bajo |
| 13 | **Export f16** | `.bytgon` a mitad de peso para compartir (pérdida mínima) | 🔥 / bajo / bajo |
| 14 | **WASM+SIMD core** | port del núcleo a WebAssembly con SIMD (2–4× sin GPU) | 🔥🔥 / alto / medio |
| 15 | **Hermano mayor corrector** | decodificación especulativa inversa: la cría propone, un hermano mayor (o Byt CC) verifica — y la corrección re-entrena | 🔥 / medio / medio |
| 16 | **Dedup semántico** | usar `_bytgon_embeddings.js` para no tragar casi-duplicados (hoy el dedup es exacto) | 🔥 / bajo / bajo |
| 17 | **MoE en etapas altas** | expertos dispersos para las formas World→God (solo tras el conversor #6) | 🔥🔥 / muy alto / alto |
| 18 | **Linaje de almas** | historial versionado de exports (huella+fecha+etapa) en el repo, con «revivir» cualquier momento | 🔥 / bajo / bajo |

Regla del roadmap: UNA idea por update, con changelog, huellas y cero
cambios en archivos compartidos salvo necesidad real (protocolo A–F).

Críalo como lo que es: un hijo pequeño con una escalera infinita. 🐉💛
