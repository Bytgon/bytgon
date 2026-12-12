# 📦 Guardar aparte — lo que ya no es parte de Bytgon, y el escáner de lo que viaja

Desde la v223. Dos cosas que van juntas porque responden a la misma pregunta: **¿qué sale de esta casa cuando creo una semilla o
lanzo una actualización?**

1. **Guardar aparte.** Cuando una herramienta antigua se sustituye por otra mejor, la antigua no se borra: deja de viajar y cada
   instalación la mueve a una carpeta que ni se sirve ni viaja.
2. **El escáner.** Antes de cerrar una semilla o una actualización se mira cada archivo que va a salir. Si lleva un secreto, no se
   construye.

---

## 1 · Guardar aparte

### Qué pasa en tu instalación

- La lista de lo retirado vive en el manifiesto (`assets/bytgon-manifest.js` → `RETIRED`): ruta, versión en la que se retiró, por qué,
  y la huella de cada forma en que ese archivo llegó a repartirse.
- Unos **tres minutos después de arrancar bien** una versión nueva, Bytgon mira esa lista y **mueve** a `.archivo/<fecha>-v<versión>/`
  los archivos que siguen en tu instalación **exactamente como se repartieron**. Deja dos archivos en esa carpeta: `INDICE.md` (para
  leer: qué es cada cosa y por qué se retiró) e `indice.json` (para poder deshacerlo).
- **Nada se borra.** `.archivo/` empieza por punto: el servidor no la entrega y no entra en ninguna semilla ni actualización (tampoco
  en el respaldo). Si no lo echas de menos, la puedes borrar tú cuando quieras.

### Lo que no hace nunca

- No toca un archivo que **tú hayas cambiado**: si su contenido no coincide con ninguna huella repartida, se queda donde está.
- No toca tus zonas: `.env`, `history/`, `memory/`, `data/`, `.skills/`, `.bytgon-sync/`… aunque la lista las nombrase.
- No sigue enlaces: ni un archivo que sea un enlace, ni uno al que se llegue por una carpeta enlazada hacia fuera.
- No actúa antes de tiempo: si una actualización falla al arrancar, el guion que la revierte (`scripts/aplicar-update.sh`) encuentra
  todo en su sitio, porque la espera (180 s) es mayor que su ventana (90 s).
- No vuelve a retirar lo que **tú devuelvas** a su sitio.
- No actúa en la **central que publica** las actualizaciones: ahí lo retirado lo mueve el instalador de cada versión.

Se apaga del todo con `BYTGON_RETIRADOS_OFF=1` en el entorno.

### Verlo y deshacerlo

- **Semilla Lab → «Guardado aparte»**: cuántos archivos hay en la lista, cuáles están guardados aquí (por lotes), cuáles se quedan
  porque los cambiaste, y un botón **«Devolver a su sitio»** por lote. No pisa nada: si en el sitio ya hay otro archivo, ese se queda.
- **Si vuelves atrás una actualización** (Panel → actualizaciones → revertir), lo que esa versión guardó aparte vuelve solo a su sitio.
- Desde la consola del servidor:

```bash
node scripts/retirar.mjs                      # qué hay guardado y qué queda pendiente
node scripts/retirar.mjs --plan               # qué pasaría con cada archivo de la lista (no toca nada)
node scripts/retirar.mjs --aplicar            # guardar aparte ahora
node scripts/retirar.mjs --aplicar --forzar ruta/al/archivo   # también uno que cambiaste
node scripts/retirar.mjs --deshacer 2026-11-20-v223           # devolver un lote entero
node scripts/retirar.mjs --deshacer 2026-11-20-v223 --ruta admin-check.html
```

### Para quien desarrolla: retirar un archivo

1. `node scripts/retirar.mjs --comprobar ruta/al/archivo` — busca quién lo nombra en lo que viaja (páginas, `assets/`, `api/`,
   `lib/`, el servidor, las skills). Si queda alguna referencia viva, **no se retira**: antes hay que tocar a quien lo usa.
2. Añadir una línea a `RETIRED` en el manifiesto: `{ p: 'ruta', v: <versión>, w: 'por qué', h: ['sha256', …] }`. En `h` van las
   huellas de todas las formas en que viajó (la del árbol, la saneada y las de versiones anteriores). `w` viaja en el manifiesto: sin
   datos de nadie.
3. Desde ese momento el archivo **no entra en ninguna semilla ni actualización** (el motor lo salta) y pierde la etiqueta 🐲. Su
   categoría no cambia —un servidor sin reiniciar y un actualizador anterior lo siguen entendiendo—; gana la marca `retired`.
4. En la central se mueve a `.archivo/` con el instalador de esa versión (`node scripts/retirar.mjs --aplicar --central --solo …`).

Un archivo que **se llama** como una credencial (`token.json`, `credentials.json`, `client_secret*.json`, `*.pem`, `*.key`,
`id_rsa`, `.npmrc`…) es «secreto» para el manifiesto esté en la carpeta que esté: no viaja.

---

## 2 · El escáner de lo que viaja

Corre solo, lo primero, cada vez que se crea una semilla o se construye una actualización (tarda menos de un segundo), y otra vez
sobre el paquete ya hecho justo antes de publicarlo.

### Qué para la construcción

- Un **valor de tu `.env`** con nombre de clave, contraseña o testigo (o con pinta de azar) escrito en un archivo que iba a viajar.
- Un **bloque de clave privada**.
- Una clave con el **formato de un proveedor conocido** (Anthropic, OpenAI, OpenRouter, Google, GitHub, Slack, AWS, Stripe, Groq,
  Replicate, Hugging Face, Resend, Composio, Telegram, SendGrid, npm, xAI…) que no sea un ejemplo.
- Un valor largo y con pinta de azar asignado a algo que se llama `api_key`, `token`, `secret`, `password`…

Se escanea **lo que viaja** (ya saneado): lo que el saneado sustituye no cuenta.

### Qué ves

El registro dice el archivo, la línea y el tipo. **Nunca el valor**: como mucho, sus cuatro primeros caracteres y cuántos tiene (de
un valor de tu `.env`, ni eso: solo el nombre de la variable). Debajo, cada hallazgo con una casilla:

- Lo normal es que **sea** un secreto: quítalo del archivo (o saca el archivo de lo que viaja) y vuelve a construir. Si esa clave
  llegó a salir en una semilla o actualización anterior, **cámbiala en el servicio que la emitió**: quitarla de aquí no la recoge.
- Si es un ejemplo o un valor público, marca **«no es un secreto»** y «Permitir los marcados y volver a construir». Se recuerda por
  una huella corta en `.bytgon-sync/semilla-permitidos.json` (nunca el valor).

Un **respaldo** («Respaldo completo») es para ti y lleva tus datos: el escáner mira sus archivos de sistema, avisa, y no lo para.

### El rastro de esta instalación (se informa, no para nada)

Cuenta las menciones, en lo que viaja, de: los correos de los dueños, el nombre del equipo y sus dominios, rutas de
`/home/<alguien>/` y las palabras que tú añadas en `.bytgon-sync/semilla-rastro.json`:

```json
{ "palabras": ["mi-marca", "mi-dominio.com"] }
```

Sirve para saber qué queda por limpiar en el código antes de regalar una semilla.

---

## 3 · «Reinicia Bytgon antes de construir»

Si se instala una versión y el servidor no se reinicia, el proceso en marcha puede seguir decidiendo qué viaja con la lista de
archivos de **antes** (y dejaría fuera las carpetas nuevas). El Semilla Lab lo comprueba delante de «Crear mi semilla», «Construir y
verificar» y «Publicar»: compara lo que decide el manifiesto que el motor tiene en memoria con lo que decide el del disco. Si no
coinciden, avisa y no construye. Desde la v223 el motor relee el manifiesto cuando cambia, así que tras el primer reinicio este
aviso ya no hace falta.

---

## Dónde está cada cosa

| Qué | Dónde |
|---|---|
| La lista de retirados | `assets/bytgon-manifest.js` → `RETIRED` |
| El motor | `lib/retirados.js` (plan · aplicar · deshacer · arrancar) |
| El escáner | `lib/sm-scan.js` |
| La puerta del dueño | `api/retirados.js` (`estado` · `fresco` · `aplicar` · `deshacer` · `permitir`; pide la sesión del dueño) |
| La consola | `scripts/retirar.mjs` |
| En el Semilla Lab | `assets/semilla-aparte.js` |
| Lo guardado | `.archivo/<fecha>-v<versión>/` (con `INDICE.md` e `indice.json`) |
| Estado de la instalación | `.bytgon-sync/retirados.json` (lo que devolviste y la última pasada) |
| Lo que marcaste como «no es un secreto» | `.bytgon-sync/semilla-permitidos.json` |
| Tus palabras de rastro | `.bytgon-sync/semilla-rastro.json` |

Bancos (con producción de solo lectura y sin red): `scripts/ga-test.mjs` (sin servidores), `scripts/ga-test-b.mjs` (una instalación
y la central, en instancias de verdad) y `scripts/ga-test-chrome.mjs` (el Semilla Lab en Chrome).

## Lo que no hace (todavía)

- No hay botón en la página para apartar un archivo que cambiaste: se hace desde la consola con `--forzar`.
- El escáner reconoce formatos y los valores de tu `.env`; un secreto con un formato desconocido y que no esté en tu `.env` se le
  puede escapar. El nombre de la variable al que se asigna (`api_key`, `token`…) es su última red.
- El rastro se cuenta, no se quita solo: sustituir palabras dentro del código a ciegas podría romperlo.
