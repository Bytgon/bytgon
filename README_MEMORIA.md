# Bytgon Memoria 2 (v205) · Cerebro vivo (v206)

La memoria del agente, rehecha: **una sola memoria** que comparten el agente y tú, guardada entera en tu servidor, que
no depende de ningún servicio externo, que no bloquea nada mientras trabaja y que se puede ver, corregir y deshacer.
Desde la v206, su mapa de ideas es un **cerebro vivo**: se mueve, se explora, el agente lo enseña y se enciende mientras trabaja.

- Suite: **`/brain.html`** (la página anterior queda aparte en `/brain-classic.html`). El directo, en ventana propia:
  **`/brain.html?vivo=1#/red`** (menú lateral → «Cerebro en vivo»).
- API: **`/api/memory`**. Motor: **`lib/mm-*.js`**. Interfaz: **`assets/memoria/`**.
- Nada de lo que hace la memoria cuesta dinero ni sale del equipo.

## Qué arregla

| Antes | Ahora |
|---|---|
| El Cerebro indexaba en el **mismo hilo que atiende a todo Bytgon**: una pasada por cada palabra sobre 208 MB de conversaciones. Se quedaba «pensando» y colgaba el sistema (pico de 3,9 GB). | El índice vive en **un hilo aparte** con tope de memoria. Leer todas las conversaciones tarda 2–3 s y el servidor no se para más de 25 ms. La suite pinta en 0,3 s sin esperar al índice. |
| Su caché llevaba parada desde el 28-jul (cada guardado daba 409) y cada 5 s se releía la última conversación (archivos de hasta 16,8 MB). | Corpus propio (`data/memory/index/`), incremental: ponerse al día cuesta 8–40 ms. Los cambios llegan por un canal en vivo, sin sondeos. |
| El agente tenía **cuatro memorias** que no se hablaban (clave-valor, diario, capas, personalidad). La pestaña «Identidad» guardaba un archivo que **nadie leía**. | Una lista única de recuerdos (apuntes, hechos, recetas) sobre los mismos archivos de siempre, más la **memoria esencial**, que el agente lleva en todas las conversaciones. La identidad antigua se importa sola. |
| Pedías «recuerda que…» y a veces no quedaba nada. | Si el agente no lo apunta, lo apunta el sistema con tus palabras (o lo deja en la bandeja para que decidas). |
| La red de palabras mezclaba código, rutas, herramientas y los «continúa» automáticos. | Por defecto, **solo los mensajes enviados y recibidos**. Tú eliges qué más sumar: notas, recuerdos, documentos (.md / .txt), código o actividad de herramientas. |
| Con un «hola» el agente recibía 5 notas sin relación. | Solo se evoca lo que viene al caso; un saludo no evoca nada. |

### Y el Cerebro (v206)

| Antes (v205) | Ahora |
|---|---|
| Buscar una palabra «se quedaba colgado»: solo la marcaba en el panel lateral y nada se movía. | Al escribir, el cerebro **ilumina lo que coincide y vuela hasta ello**; Intro la elige y despliega su constelación. También encuentra las ideas que **no están dibujadas** y las trae con su vecindario. |
| El dibujo se calculaba una vez y se quedaba quieto. | Física viva en cada imagen (60 por segundo con 140 ideas): las ideas respiran, se apartan, se arrastran y **se quedan donde las sueltes**. Movimiento *vivo · calmado · quieto* (respeta «reducir movimiento»). |
| Al alejar desaparecían los nombres; muchos se pisaban. | Los nombres son parte de la física (cada idea ocupa su círculo **y** su nombre): con el cerebro encajado se leen **todos** (140 de 140 en portátil, 40 de 40 en teléfono) y al alejar quedan los principales y el nombre de cada tema. |
| Elegir una palabra no dejaba claro con qué iba. | **Constelación**: la idea al centro y TODO lo que va con ella alrededor (también lo que no cabía en el dibujo), con el grosor de cada unión; lo demás se aparta y se atenúa. |
| No había forma de ir de una idea a otra. | **Camino** entre dos ideas —aunque nunca aparezcan juntas—, con los mensajes que prueban cada salto y caminos alternativos. **Informe** de una idea o de un camino en un toque (sin modelo). |
| El agente no podía enseñar nada en el cerebro. | Herramienta **`brain_view`**: el agente abre una idea, traza un camino, resalta, repasa hallazgos o escribe un informe, y lo ves moverse en tu pantalla con su frase. |
| No se veía trabajar al agente. | **En vivo**: cada frase que dice, lo que piensa, cada herramienta y su resultado, lo que le viene a la memoria — en una conversación o en una tarea programada. Y una caja para **dejarle notas sin interrumpirle**. |

## La suite

| Vista | Para qué |
|---|---|
| **Inicio** | Cifras, lo que espera tu decisión, lo que conviene repasar, los temas de estos días, lo último aprendido y lo que el agente ha usado hace poco. Si el agente está trabajando, un aviso para verlo en vivo. |
| **Esencial** | Las pocas líneas que viajan siempre con el agente: *Quién soy*, *Sobre ti*, *Instrucciones permanentes*, *Contexto vigente*. Se editan en su sitio; «Así lo lee el agente» enseña el texto exacto. |
| **Recuerdos** | Apuntes, hechos y recetas con su fecha, quién lo apuntó y de dónde salió. Filtros, fijar, archivar, olvidar (con deshacer). Pestañas: Diario anterior, Clave-valor, Historial de cambios. «Probar evocación» enseña qué recordaría el agente con un mensaje y por qué. |
| **Cerebro** | Tus ideas, vivas. Dos modos: **Explorar** (tu cerebro de siempre) y **En vivo** (el del agente mientras trabaja). Ver más abajo. |
| **Buscar** | En todo lo hablado, las notas y los recuerdos. `"frase exacta"` · `-excluir` · `rol:usuario` · `desde:30d` · `tipo:nota` · `#etiqueta`. Un mensaje se abre en su conversación. |
| **Notas** | Cuaderno de archivos Markdown enlazados con `[[dobles corchetes]]` (compatible con Obsidian): enlaces entrantes, menciones sin enlazar, ideas de la nota, plantillas, nota diaria, papelera. Los informes del Cerebro van a la carpeta `informes`. |
| **Tiempo** | Mapa de calor por días; cada día con sus conversaciones, ideas, lo que se guardó y las notas tocadas. |
| **Salud** | Estado del motor y del índice, fuentes, dónde está cada archivo, exportar/importar, «Probar ahora» (prueba de extremo a extremo sin dejar rastro) y servicios externos. |
| **Ajustes** | Qué se indexa, cuándo guardar solo, cuánta memoria evocar, privacidad, repaso nocturno, tamaño de lo esencial. |

Arriba, la caja «Busca o apunta» entiende lo que escribes: *siempre…* → Instrucciones; *me llamo…* → Sobre ti; *recuerda que…* → recuerdo.

## El Cerebro

### Explorar

- **Fuentes a la vista**: Mensajes · Notas · Recuerdos · Documentos · Código · Herramientas, Enviados / Recibidos, periodo.
  Por defecto solo los mensajes enviados y recibidos.
- **Buscar una idea** (caja de la barra): sugerencias al escribir; ilumina y vuela; `Intro` elige. Las que no están en el dibujo
  salen marcadas «traer» y entran con su vecindario.
- **Tocar una idea** → su constelación y su ficha (mensajes, conversaciones, quién la dice, evolución, con qué va, dónde aparece;
  cada aparición se abre en su conversación). Tocar una vecina lleva a la suya. `Esc` suelta.
- **Camino hasta…** (ficha o botón derecho): elige destino tocándolo o buscándolo. Cada salto con sus mensajes; «Otro camino» si
  lo hay; «Guardar como informe». Si dos ideas no comparten nada, lo dice.
- **Descubrimientos** (panel lateral): en alza, ideas nuevas, puentes, uniones entre temas, dormidas, lo que sobre todo dices tú,
  lo que solo dice el agente, centros. Cada uno lleva a su idea.
- **Historia** (botón del reloj): reproduce cómo ha ido creciendo cada idea, semana a semana.
- **Ver** (ajustes del dibujo, al instante): separación, tamaño de los nombres, nombres (todos / los que caben / principales),
  movimiento, cuántas ideas (60–400), fondo por temas, **Recolocar**, soltar las movidas, vista de lista, fijadas e ignoradas.
- Ratón y dedo: rueda o pellizco acercan; arrastrar el fondo mueve; arrastrar una idea la fija; doble clic la busca; botón derecho
  (o pulsación larga) abre su menú. Teclado: `F` ver todo · `+` `−` · `Esc`.

### En vivo

El cerebro de la sesión, dibujado sobre el de siempre (botón «Fondo» para verlo solo):

- Cada idea que tú o el agente nombráis **se enciende y crece** cuanto más se repite; las que van juntas se unen; cada herramienta
  es una neurona propia; lo que le viene a la memoria destella en violeta. Las ideas nuevas (que aún no estaban en tu cerebro)
  salen en ámbar.
- **El pulso** (a la derecha; en el teléfono, botón «Pulso»): tu mensaje, lo que dice frase a frase mientras lo dice, lo que
  piensa, cada herramienta con su resultado y su tiempo, los recuerdos evocados, los avisos y el final del turno.
- **Notas al agente**: *Guía*, *Énfasis*, *Idea*, *Recuerda*. Con el agente trabajando entran **entre el paso que está dando y el
  siguiente**, sin cortar el turno ni relanzarlo; la nota pasa a «recibida» cuando la recoge. Si el turno acaba antes, o está en
  reposo, espera al siguiente turno de esa conversación (sobrevive a un reinicio). *Idea* y *Recuerda* se guardan además en tus
  recuerdos. Tocar una idea del directo ofrece atajos: «Céntrate en esto», «Explícame esto», «Déjalo fuera».
- Sigue **cualquier conversación y cualquier tarea programada** (con su nombre); «Auto» salta a lo último que se mueva.
- Arriba, la píldora «Agente trabajando»; en Inicio, «Verlo en vivo».

### El agente y el Cerebro

`brain_view` mueve el Cerebro del usuario y devuelve los datos para razonar:

| `op` | Hace | Devuelve |
|---|---|---|
| `focus {key}` | abre una idea con su constelación | mensajes, conversaciones, primera y última vez, quién la dice, con qué va |
| `path {from,to}` | dibuja el camino | cada cadena con los mensajes que prueban cada salto |
| `highlight {keys[]}` | resalta varias | — |
| `insights` | abre los descubrimientos | cada hallazgo con sus ideas |
| `report {title,markdown,keys?}` | guarda un informe (Notas → informes) y lo anuncia | la ruta de la nota |
| `say {note}` · `clear` | una frase sobre el cerebro · dejarlo como estaba | — |

Todas admiten `note` (una frase para el usuario). Si el usuario está en otra vista, recibe un aviso con «Ver».

## Cómo recuerda el agente

1. **Memoria esencial** (`memory/core.json`). Va en el contexto de cada conversación nueva. La cambia el usuario en la suite o el
   agente con `memory_core`. Cada bloque tiene presupuesto; cada línea, 500 caracteres como máximo.
2. **Evocación del turno.** Con cada mensaje se buscan las notas que vienen al caso (BM25 con raíces, asociaciones aprendidas de
   tus propias conversaciones y «de qué trata» cada hecho o receta). La pertinencia manda; frescura, importancia y uso solo modulan.
   Cada nota viaja con su fecha y, si procede, con un aviso («estado de un momento concreto», «hay una nota más reciente»).
3. **Captura.** Si pides recordar algo y el agente no lo guarda, al terminar el turno lo guarda el sistema (Ajustes → «Guardarlo
   siempre» / «Preguntarme» / «No intervenir»).
4. **Vigencia.** Un hecho nuevo sustituye al anterior sin borrarlo; lo volátil caduca; lo repetido se confirma en vez de duplicarse.
   Y lo hablado: si una conversación se borra, sus mensajes salen del índice (buscador, ideas, cerebro) en la siguiente puesta al día.
5. **Repaso.** Une duplicados, archiva estados caducados y tapa secretos; no borra nada. Se hace a mano (Recuerdos → Repaso) o,
   si lo enciendes en Ajustes, solo cada noche — el automático nunca tapa secretos ni toca el texto de un recuerdo.

### Seguridad

- **Escribir no es creer.** Una instrucción permanente solo entra si sale de las palabras del usuario; lo que el agente propone por
  su cuenta va a la **bandeja**. Lo leído fuera (web, documentos) nunca se fija ni se convierte en instrucción.
- **Sin secretos.** Claves, tokens y tarjetas se sustituyen por `[secreto oculto]` antes de tocar el disco. Los valores con pinta
  de clave del almacén clave-valor nunca se enseñan ni se exportan. El pulso en vivo pasa por el mismo filtro (argumentos de
  herramientas, resultados, notas).
- Todo requiere sesión; los archivos de memoria no se sirven como estáticos; el visor no abre `.env` ni sale del proyecto.
- Cada cambio queda en el historial; olvidar se puede deshacer; limpiar restos exige escribir `LIMPIAR`.
- El pulso vive en la memoria del proceso (últimas 24 sesiones, 320 latidos cada una); no se escribe en disco. Las notas en espera
  sí (`data/memory/guides.json`, una semana como mucho).
- Una nota del Cerebro llega al modelo marcada como nota al margen del usuario; las escribe quien tiene sesión en la suite.

## Herramientas del agente

`remember` · `recall_memory` (con `include_superseded` para ver la historia) · `forget_memory` · `memory_core` (view / add /
replace / remove) · `memory_review` · `brain_search` · **`brain_view`** · y las de siempre (`memory_log`, `memory_search`,
`memory_read_chunk`, `memory_recent`, `memory_set`, `memory_get`), que ahora escriben y leen en la misma memoria.

## Dónde está todo

| Ruta | Qué |
|---|---|
| `memory/layers/episodic.jsonl` · `semantic.json` · `skill.json` | Recuerdos (mismo formato de siempre; lo nuevo añade campos y conserva `kws`) |
| `memory/core.json` | Memoria esencial |
| `memory/notes/` (+ `.trash/`, `informes/`) | Cuaderno; los informes del Cerebro, en su carpeta |
| `memory/brain.config.json` | Ideas fijadas, ocultas y fundidas |
| `data/memory/` | Ajustes, historial, bandeja, registro de evocaciones, notas en espera (`guides.json`) e índice (`index/chat.jsonl`). Se rehace solo; fuera de git |
| `.skills/memory_v2/` · `.skills/memory.json` | Diario y clave-valor anteriores (se conservan y se siguen leyendo) |

Son archivos de texto: se pueden leer, copiar y abrir con otras herramientas.

## Piezas

| Archivo | Papel |
|---|---|
| `lib/mm-text.js` | Normalización, palabras vacías y corrientes, raíces, expresiones, consultas, parecido |
| `lib/mm-store.js` | Almacén atómico sobre los archivos de siempre: recuerdos unificados, esencial, ajustes, historial, bandeja, secretos |
| `lib/mm-recall.js` | Evocación, explicación, repaso y consolidación |
| `lib/mm-capture.js` | Detecta lo que el usuario pide recordar y si lo guardado sale de sus palabras |
| `lib/mm-notes.js` | Cuaderno: enlaces, menciones, renombrado, papelera, plantillas, nota diaria |
| `lib/mm-index.js` + `lib/mm-index-worker.js` | Índice en su hilo: corpus, búsqueda, red de ideas, tiempo y —v206— vecindario (`neighbors`), camino (`path`), descubrimientos (`insights`), serie temporal (`series`), ideas de un texto (`ideasOf`), sugerencias (`ideaSuggest`) |
| `lib/mm-live.js` | **El pulso** (v206): convierte los eventos del turno en latidos, lleva la sesión de cada conversación o tarea, guarda y entrega las notas, vigila los turnos que mueren sin despedirse |
| `lib/mm-engine.js` | Orquesta todo: turno del agente (`turnBegin`, `turnStart`, `afterTurn`), herramientas (incl. `toolBrainView`), informes, exportar/importar, diagnóstico, salud |
| `api/memory.js` | API de la suite (GET/POST y canal en vivo: `change`, `index`, `capture`, `live`, `pulse`, `brain`) |
| `api/admin-memory.js` · `api/admin-memory-layers.js` | Capas de compatibilidad: mismas acciones que antes, servidas por el motor nuevo |
| `api/_memory-legacy.js` · `api/_memory-layers-legacy.js` | Los manejadores anteriores, tal cual, para serverless |
| `brain.html` + `assets/memoria/{app,red,vivo,cerebro,notas,sheets,util}.js` · `memoria.css` | La suite. `cerebro.js` es el motor del dibujo (clase `Brain`, un lienzo, física en cada imagen); `red.js`, Explorar; `vivo.js`, En vivo. `graph-worker.js` (v205) ya no se usa |
| `lib/ag-engine.js` · `lib/ag-context.js` · `lib/ag-toolbox.js` | Motor 2: recoge las notas entre pasos (`deps.guides`), cuenta el Cerebro al modelo cuando existe `brain_view`, y la lleva entre sus herramientas siempre cargadas |
| `scripts/mm-patch-admin-ai.py` | Aplica a `api/admin-ai.js` los cambios del agente: parte A (v205) y parte B (v206). Idempotente; nunca a mano |

Acciones nuevas de `/api/memory` (v206): `neighbors` · `path` · `insights` · `series` · `ideas` · `live` (GET) · `guide` ·
`brain_report` (POST).

## Lo local prevalece

En un servidor u ordenador, **GitHub y Vercel están apagados por defecto** y solo se encienden en 🔌 Conexiones:

- Semilla nueva: el primer arranque deja escrito «todo apagado» (`memory/connections.json`). Añadir un token no enciende nada.
- Sin elección del usuario, la central es **este equipo** (antes era GitHub: bastaba un token para que cada guardado fuese un commit).
- Con Vercel apagado, ninguna parte de Bytgon llama a su API (antes el arranque importaba variables igualmente, y guardar una clave
  —de API o de una red social— la enviaba a Vercel). Con los dos apagados el arranque no consulta nada fuera. La única excepción
  es comprobar un token de Vercel que el usuario acaba de escribir en el instalador.
- Una instalación anterior con credenciales reales que nunca abrió Conexiones **conserva lo que hacía** (queda escrito y visible).
- En serverless no cambia nada: ahí GitHub sigue siendo el almacén.

## Bancos (cero gasto, sin tocar producción)

Desde una carpeta de trabajo con enlaces, con `node --preserve-symlinks --preserve-symlinks-main`:

```bash
node scripts/mm-unit-test.mjs       # 74  · texto, almacén, esencial, evocación, captura, notas
node scripts/mm-vivo-test.mjs       # 99  · cerebro: vecindario, camino, descubrimientos, olvidar lo borrado, pulso, notas al agente, brain_view, informes
node scripts/mm-api-test.mjs        # 84  · API, agente (sin modelo), índice, canal en vivo, compatibilidad
node scripts/mm-vivo-e2e-test.mjs   # 57  · turnos DE VERDAD con modelo simulado: bucle anterior, Motor 2 y una tarea programada
node scripts/mm-ui-test.mjs         # 210 · Chrome real: portátil (día) y teléfono (noche); mide que el cerebro está vivo y se lee
node scripts/mm-local-test.mjs      # 44  · lo local prevalece (la red se sustituye por un registrador)
node scripts/mm-stale-test.mjs      # 43  · «actualizado pero sin reiniciar» v205 → v206 (antes de desplegar, o con MM_STALE_FROM)
```

## Reglas para quien lo toque

1. Nada pesado en el hilo del servidor: lo que recorra conversaciones va en `mm-index-worker.js`.
2. La memoria no llama a servicios externos. Si algún día se ofrece uno, apagado por defecto y activado por el usuario.
3. Los archivos de `memory/layers/` conservan su formato (los lee también el código clásico en serverless).
4. `api/admin-ai.js` se regenera: Motor 2 (`scripts/ag-patch-admin-ai.py`) → Memoria 2 (`scripts/mm-patch-admin-ai.py`).
5. En una carpeta de trabajo con enlaces, convertir en archivo real antes de editar (`scripts/mm-own.sh`).
6. Lo que se guarda no depende de la fecha del archivo: el índice se entera por la «generación» de escritura (`ST.gen()`).
7. **El pulso nunca puede romper un turno**: cada llamada del agente a la memoria en vivo va en su `try`, y comprueba que la
   función existe (en la ventana «actualizado sin reiniciar» conviven código nuevo y librerías antiguas en memoria).
8. Una previsualización de contexto o una herramienta suelta **no son un turno**: no encienden el Cerebro ni gastan notas.
9. Todo turno termina con su latido `done` (también sin streaming y en los errores); si aun así uno muere, `mm-live` lo da por
   perdido (pregunta al canal de la conversación a los 90 s de silencio; sin canal, a los 45 min).
10. En la suite, la navegación solo cablea `#mmRail` y `#mmTabs`; los paneles usan sus propios atributos (`data-val`, no `data-v`).
11. Los bancos nunca escriben fuera de su instancia efímera: toda copia quita antes el enlace de destino y comprueba que la
    carpeta real está dentro; los ensayos con datos reales trabajan sobre una COPIA de `history/` (nunca enlazada).
12. La física del dibujo corre en el hilo de la página: pares O(n²) con tope de 400 ideas (≈ 3 ms por imagen). Los nombres entran
    en las colisiones; quien cambie fuerzas, que vuelva a medir «nombres visibles» y «solapes» con `mm-ui-test`.
