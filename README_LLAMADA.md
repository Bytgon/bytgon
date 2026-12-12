# Llamada · hablar con tu agente

Un teléfono junto al micrófono del chat abre una **barra de llamada** sobre el cuadro de texto. Hablas, te escucha, y te
contesta hablando. Es la misma conversación: lo dicho queda escrito y el agente tiene su memoria y sus herramientas.

## Cómo se usa

| Quieres… | Haz… |
|---|---|
| Empezar | Pulsa el teléfono. El navegador pide permiso para el micrófono la primera vez. |
| Decir algo | Habla. No hay botón: detecta el principio y el final de cada frase. |
| Cortarle | Háblale encima, toca la barra, o di «cállate» / «espera». |
| Parar lo que está haciendo | Di **«para»** (o «cancela», «detente»). Es el botón Pausar. |
| Que lo repita | «Repite», «¿cómo dices?», «otra vez». |
| Que no te oiga un momento | El botón del micrófono de la barra. |
| Terminar | El botón rojo, la tecla Esc, o di «cuelga» / «adiós». |

Mientras el agente trabaja, lo que digas **espera en cola** y sale al acabar. La barra lo enseña.

## Qué enseña la barra

`Te escucho…` · `Te oigo…` · `Entendiendo…` · `Pensando…` · `Trabajando…` · `Hablando…`, con una segunda línea:
lo que ha entendido («Tú: …»), lo que está diciendo, lo que espera en cola, o —a la escucha— las órdenes y
**qué motor pasa tu voz a texto y quién lo paga** («Voz a texto: Bytgon Router (tu saldo del Router)»).

## Qué cuesta

- **Oírte** usa el motor de voz a texto de Bytgon (`/api/transcribe`): Bytgon Router → tu key de Groq → tu key de OpenAI →
  motor local. Con el Router o con una key, cada frase cuesta fracciones de céntimo; con el motor local, nada. Respeta la
  norma de gasto.
- **Contestarte** usa la voz del navegador: gratis. Suena según el aparato (las de Edge y las «naturales» de Android o
  macOS son buenas; un Linux sin voces no suena y lo dice).
- El agente gasta lo mismo que si lo hubieras escrito.

Para no gastar en ruido: lo que el transcriptor «oye» en el silencio se descarta, el eco de su propia voz también; tras seis
«ruidos» seguidos **silencia el micrófono y lo dice**, y la llamada **cuelga sola a los cinco minutos sin que nadie diga nada**.

## Idioma

El del micrófono del panel (Opciones → «Idioma del micrófono»). En «automático», el del navegador.

## Si no hay motor de voz a texto

La llamada lo dice y cuelga. Conecta el Bytgon Router (o una key de Groq u OpenAI) en Proveedores; lo comprueba
`/diagnostico.html`. Mientras tanto, **«Dictado continuo»** (Opciones) usa el dictado del propio navegador.

## Cómo está hecho

| Pieza | Qué hace |
|---|---|
| `assets/llamada/core.js` | Sin pantalla: detector de frases (ruido adaptativo, pre-grabación, interrupción), WAV de 16 kHz, troceador de lo que se dice (nunca repite, no lee código), filtros de ruido y de eco, órdenes. |
| `assets/llamada/call-worklet.js` | Captura el micrófono en tramas de 20 ms. |
| `assets/llamada/llamada.js` | La barra y la conversación: oír → transcribir → enviar al chat → seguir el turno → decir. |
| `assets/llamada/llamada.css` | El botón y la barra, de día y de noche, y la fila del compositor en el teléfono. |

No toca el motor del agente: envía con el mismo camino que escribir y lee lo que el panel ya pinta. El texto de cada
ronda del modelo se toma del registro de actividad en cuanto se cierra, así también se dice lo que el agente anuncia antes
de usar una herramienta. Una tarea que sigue «en remoto» en el servidor (tras un corte de conexión, o lanzada desde otro
aparato) también se sigue y se dice.

La voz es enchufable (`BytgonCall.speaker = { say(texto), cancel() }`); `BytgonCall.voice = 'nombre'` fija una voz del
navegador; `BytgonCall.idleMs` cambia cuánto silencio aguanta.

## Pruebas

```bash
bash scripts/pv-aislado.sh node scripts/lm-test.mjs            # el núcleo
bash scripts/pv-aislado.sh node scripts/lm-motor-test.mjs      # pausar y mandar otra cosa (Motor)
bash scripts/pv-aislado.sh node scripts/lm-pausa-test.mjs      # «Pausar» para de verdad (Chrome)
bash scripts/pv-aislado.sh node scripts/lm-test-chrome.mjs     # la llamada entera (Chrome, micrófono simulado)
```

El último, si el equipo tiene el motor de voz local, hace una llamada de punta a punta: voz sintética por un micrófono
simulado → detector de frases → transcripción → chat → respuesta dicha.

## Límites

- La voz del navegador no pasa por el cancelador de eco: con altavoces fuertes el micrófono puede oír al agente. Está
  previsto (interrupción recuperable y, a la tercera, deja de escuchar mientras habla); con auriculares no ocurre.
- Con un modelo local del navegador, la respuesta se dice al terminar, no frase a frase.
- Con el chat en modo «mando del PC de casa» la llamada no se abre.

## Voz natural (de pago, por el Router) · v239

De fábrica la llamada habla con la voz del navegador (gratis). El botón de las ondas de la barra activa una **voz natural**:

- cada frase se pide a `/api/speak` (sesión del dueño), que la pide al Bytgon Router con la clave del servidor y devuelve el audio;
- la frase siguiente se pide mientras suena la actual; cortar (voz encima, «para», «cállate», tocar la barra) deja de pedir frases;
- si falla —sin saldo, sin Router, tope por hora, red—, esa frase la dice la voz del navegador y la llamada sigue con ella;
- al activarla dice el precio («unos X $ por minuto hablando») y la barra enseña lo gastado; lo elegido se recuerda en el navegador
  (`bytgon_call_voice_mode`);
- **tope**: 60.000 caracteres por hora y por instalación (`BYTGON_CALL_TTS_MAX_CHARS_HOUR`); `BYTGON_CALL_TTS_MODEL` y
  `BYTGON_CALL_TTS_VOICE` fijan modelo y voz.

Piezas: `assets/llamada/voz.js` (el «speaker» natural: `unlock`, `prepare`, `say`, `cancel`), `api/speak.js`, `lib/vz-speak.js`.
Bancos: `scripts/vn-test.mjs` y `scripts/vn-test-chrome.mjs`, con el Router de pega `scripts/vn-sim.mjs`.
