# Semilla Lab de Bytgon (Semilla Lab 2 · v227)

**`/seed-lab.html`** es donde Bytgon se reproduce y se pone al día, desde la central: lanzar una **actualización** para todas las
instalaciones, crear **semillas**, **plantarlas** en un servidor nuevo, ver las **instalaciones** y saber **qué viaja**.
La página de antes sigue en **`/seed-lab-classic.html`** (menú «⋮» → «Versión clásica»): mismo motor, mismos datos.

Lo que no cambia: tus claves, tu `.env`, tus conversaciones, tu memoria y tus archivos **no viajan nunca**; antes de construir,
un escáner repasa todo lo que va a salir y para la construcción si ve algo con pinta de clave (ver `README_GUARDAR_APARTE.md`).

## Las pestañas

| Pestaña | Para qué |
|---|---|
| **Actualizar** | Construir una versión, ver qué cambia, publicarla. Y las versiones ya construidas. |
| **Semillas** | Crear una semilla (limpia, para un amigo, o tu respaldo completo) y las guardadas. |
| **Plantar** | Que una semilla nazca en un servidor nuevo: una línea, cloud-init, o por SSH desde aquí. |
| **Instalaciones** | Quién reclama tus actualizaciones: dominio, versión, última reclamación, latido. |
| **Qué viaja** | El inventario del árbol por categorías y lo que está guardado aparte. |
| **Guía** | El recorrido para quien planta por primera vez. |

## Lanzar una actualización

1. **Dónde estamos**: la versión de esta central, la última publicada y la que se propone.
2. **Número de versión** (viene propuesto) y, si quieres, una **contraseña** que cada instalación pedirá antes de actualizarse.
3. **Notas**: lo que verá cada dueño en su aviso. **Proponer notas** junta los títulos de todo lo instalado desde la última versión
   publicada; revísalas y cámbialas a tu gusto.
4. **Qué viaja además del sistema**: los grupos opcionales. El sistema va siempre.
5. **Construir y verificar**: escáner de secretos → comprobación de todo el código → empaquetado con huella por archivo. El registro
   se ve en vivo.
6. **Qué cambia**: en cuanto termina, la página compara con la última versión publicada y enseña cuántos archivos son **nuevos**,
   cuántos **cambian**, cuántos **dejan de viajar** y cuántos siguen **iguales**, con la lista de cada grupo. Lo que deja de viajar
   no se borra en las instalaciones (se queda como está, o se guarda aparte si está en la lista de retirados).
7. **Publicar…**: pregunta antes. Cada dueño ve el aviso en su panel y decide cuándo aplicarla; al aceptar, su Bytgon descarga,
   verifica, guarda una copia, aplica, reinicia y comprueba — y vuelve atrás solo si algo falla.

**La firma de Bytgon (v254).** Si esta central tiene su clave (`node scripts/sg4-firma.mjs --crear`, una sola vez), cada
actualización sale FIRMADA al construirla (Ed25519, dentro de `VERSION-SEMILLA.json`, que lista cada archivo con su huella), y una sin
firma no se publica. Cada instalación lleva las claves públicas (`lib/sg-firma-claves.json`) y no instala nada que no venga firmado
por una de ellas, ni ejecuta un manifiesto que no sea el firmado. Las instalaciones que aún no tienen ninguna clave actualizan como
siempre: así les llega la primera. La clave privada (`.bytgon-sync/firma/clave.json`) no viaja nunca: guarda una copia FUERA del
servidor, y crea otra de respaldo con `--respaldo <archivo>`. Estado: `node scripts/sg4-firma.mjs`; comprobar un paquete:
`--comprobar <zip>`. El dueño de una instalación puede aceptar paquetes sin firma (los suyos) con `BYTGON_UPDATE_FIRMA=no`.

**Versiones construidas**: de cada una, copiar el enlace público, ver qué cambió, volver a publicar, descargar el zip o borrarla
de esta central. **Liberar espacio** deja marcar varias y borrarlas a la vez (nunca borra sola); lo publicado sigue en el Bytgon
Cloud, y de cada versión se conserva la lista de archivos para seguir pudiendo comparar.

Si el escáner para la construcción, se ve qué encontró y dónde (nunca el valor entero). Lo normal es quitarlo; «no es un secreto»
es solo para ejemplos y valores públicos.

Si sale **«Reinicia Bytgon antes de crear una semilla o lanzar una actualización»**, el servidor en marcha es anterior a lo
instalado y la versión saldría incompleta: reinicia y vuelve.

### Qué mira el escáner antes de dejar salir nada

Para la construcción si en lo que va a viajar encuentra: un valor de tu `.env` con nombre de clave o contraseña · un bloque de clave
privada · una clave con el formato de un proveedor conocido · un valor largo y con pinta de azar asignado a algo que se llama clave,
testigo o secreto · **(v227)** una contraseña de aplicación (cuatro grupos de cuatro) escrita junto a un nombre de contraseña · una
sesión guardada (cookies) · y cualquiera de lo anterior **escondido en base64**. Además, lo que **se llama** como una credencial
(`token.json`, `*.pem`, `*.p8`, `*.keystore`, `*.mobileprovision`, una sesión en `.b64`…) no entra nunca en el paquete.

**Si publicas tú**: `scripts/` y `.github/` son carpetas del sistema y todo lo que haya dentro viaja. Tus herramientas personales van
mejor en «Mis archivos» (Files Lab) o fuera del árbol.

## Semillas

Tres tipos: **Oficial limpia** (para el mundo), **Para un amigo** (igual de limpia) y **Respaldo completo** (tu copia: lleva tus
datos, sin sanear; los secretos tampoco viajan ahí). Eliges grupos, licencia y créditos; la página dice cuántos archivos saldrán.
Antes de empaquetarse pasa el escáner, la comprobación del código y —si lo dejas marcado— un **ensayo de arranque real**.

## Plantar

Eliges la semilla, cuánto vale el enlace y cuántas veces se puede usar. Tres caminos:

- **A · Una sola línea** para la consola del proveedor.
- **B · cloud-init** para pegarlo al crear el servidor.
- **C · Por SSH desde aquí**: dirección, usuario y contraseña (o clave privada) del servidor nuevo. La contraseña no se guarda.

Los tres acaban igual: el servidor queda vivo en `http://SU-IP/` y enseña un enlace con el **pase de instalación**; quien lo abre
escribe su correo y entra. (Ver `README_ENTRADA.md`.)

## Para quien mantiene una instalación

| Pieza | Qué es |
|---|---|
| `seed-lab.html`, `assets/semilla/app.js`, `assets/semilla/semilla.css` | La página nueva (sobre el kit de estudio; sesión de la casa). |
| `seed-lab-classic.html`, `assets/semilla-aparte.js` | La página de antes. |
| `api/replica.js`, `lib/replica-engine.js`, `lib/plantar.js` | El motor de siempre. Nuevo en la v227: `release-diff`, `release-notes-draft`, y `release-delete` conserva la lista de archivos. |
| `api/retirados.js`, `lib/retirados.js`, `lib/sm-scan.js` | Guardado aparte y el escáner (v223; el escáner, ampliado en la v227). |

**Datos** (de la central; no viajan): `.bytgon-sync/releases/bytgon-update-<v>.zip`, su ficha `.json` y su lista de archivos
`.files.json`; `.bytgon-sync/semillas/`; `.bytgon-sync/publisher.json` (lo publicado).

**Qué entra al instalar y qué al reiniciar**: la página nueva funciona con el motor que esté en marcha; «qué cambia», «proponer
notas» y el escáner ampliado necesitan el motor nuevo (al reiniciar). Mientras tanto la página lo dice y no los pide.

**Bancos** (con producción de solo lectura y sin red):

```
node scripts/sl-test.mjs           # motor (lista de archivos, diferencias, notas), página, manifiesto
node scripts/sl-test-b.mjs         # la API en una instalación de verdad + Bytgon Cloud simulado: construir, publicar, comparar
node scripts/sl-test-chrome.mjs    # la página en Chrome, de punta a punta: escritorio, teléfonos, noche, y la clásica
```

## Lo que no hace (todavía)

- Construir sola la semilla oficial al publicar (quien se planta nace en la última semilla guardada y luego se actualiza).
- Paquetes solo con lo cambiado (cada actualización lleva el sistema entero).
- El resultado de aplicar la actualización en cada instalación (hoy se ve quién la reclamó, no si terminó bien).
