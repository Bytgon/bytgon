# La puerta de entrada de Bytgon

*Instalar, crear tu acceso, entrar cada día y dar entrada a tus otros aparatos. Vale desde la versión 222.*

Tres páginas y una regla:

| Página | Para qué |
|---|---|
| `/setup.html` · **Instalador** | Crear tu acceso la primera vez. Después, las opciones avanzadas (IA guardada en el servidor, correo propio, dominio y HTTPS, Firebase, GitHub). |
| `/pase.html` · **Pase de casa** | Entrar. Y, ya dentro, decidir quién más puede entrar: otro aparato, dispositivos, correos, seguridad, actividad. |
| `/mobile-pair.html` · **Emparejar** | Abrir tu Bytgon en el teléfono, la tableta u otro ordenador con un código QR. |

**La regla:** un Bytgon recién instalado no es del primero que llega. Es de quien trae el **pase de instalación**.

---

## 1 · Instalar

```bash
unzip semilla-bytgon-*.zip -d /opt/bytgon && cd /opt/bytgon
sudo bash scripts/instalar-bytgon.sh
```

Al terminar, el instalador enseña **un enlace**:

```
http://TU-IP/setup.html?token=…
```

Ese `token` es tu **pase de instalación**. Abre el enlace, escribe tu correo (y, si quieres, una contraseña) y pulsa
**«Crear mi acceso y entrar»**. Ya estás dentro. La IA y todo lo demás se conectan después, desde el panel.

- **¿Perdiste el enlace?** En el servidor: `sudo bash scripts/instalar-bytgon.sh --enlace`. Lo vuelve a enseñar; no instala,
  no cambia y no reinicia nada.
- **¿Por qué hace falta?** Entre que termina la instalación y creas tu acceso, tu servidor ya está en internet. Sin el pase,
  cualquiera que abriese su dirección podía quedarse como dueño. Con el pase, a quien no lo trae el instalador le explica
  qué falta y no le deja crear nada: ni el acceso, ni guardar variables, ni entrar con Google.
- **Desde el propio equipo** (`http://127.0.0.1:4000`) no se pide: es quien acaba de instalar.
- **Instalación a mano o de escritorio** (sin `SETUP_TOKEN` en el `.env`): todo sigue como siempre, el primer arranque
  está abierto. Si la expones a internet antes de crear tu acceso, pon tú un `SETUP_TOKEN` en el `.env`.
- **Con tu dominio**: el pase es el mismo; cambia el principio del enlace por `https://tu-dominio/`.
- **Si plantas la semilla para otra persona** (Semilla Lab → Plantar), al terminar se te enseña el enlace con su pase:
  dáselo a ella. Lo abre, escribe su correo y entra.

El pase de instalación sirve para crear el **primer** acceso, y **caduca al crearlo**: quien encuentre ese enlace después
—en el historial del navegador, en un registro— ya no abre nada con él. Desde entonces el instalador lo abre el dueño, con
su pase de casa. (Si has puesto en el `.env` una clave de administración, `ADMIN_TOKEN` o `CRON_SECRET`, esa sigue valiendo.)

## 2 · Entrar cada día: el pase de casa

En el aparato donde creaste tu acceso ya estás dentro: el panel y los laboratorios abren directos. Desde otro aparato,
`/pase.html` ofrece:

- **Un código al correo** — seis dígitos, caduca en diez minutos. Sale por Bytgon Cloud sin configurar nada, o por tu
  propio correo si lo pusiste en el instalador.
- **Tu contraseña**, si le pusiste una a tu correo.
- **Google**, si tu correo de dueño es una cuenta de Google.
- **Emparejar** desde un aparato que ya esté dentro (lo siguiente).

**El freno.** Cinco contraseñas falladas y la sexta ya no se comprueba: hay que esperar (30 segundos, y el doble cada vez,
hasta 15 minutos). Va por correo y por conexión. Mientras dura, el dueño puede entrar igualmente con un código al correo,
con Google o desde un aparato que ya esté dentro.

**El freno de los códigos (v254).** Por cada correo, como mucho 10 códigos fallados por hora y 20 al día, y como mucho 6 códigos
pedidos por hora y 20 al día; pasado el tope, la pantalla dice cuánto esperar y no se manda ningún correo. La cuenta no se borra al
reiniciar (`memory/.desktop/code-guard.json`) y entrar con el código bueno la limpia. Mientras dura, el dueño entra con su contraseña,
con Google o desde un aparato que ya esté dentro.

## 3 · Otro aparato: el código QR

Ya dentro, en **Pase de casa → «Emparejar otro aparato»** (o en la página Emparejar):

1. Sale un código QR. Vale **una vez** y caduca en **tres minutos**.
2. En el otro aparato, apunta con la cámara y toca el enlace.
3. Te pregunta antes de entrar; pulsas **«Entrar en mi Bytgon»** y queda dentro, con su propio pase.

El aparato nuevo aparece en tu lista con su nombre («Android · Chrome», «iPhone · Safari»…): lo puedes renombrar y quitar.
**¿El otro aparato no tiene cámara?** (un portátil, una tele): debajo del QR sale un **código corto** de ocho letras y cifras.
En ese aparato abre `tu-dirección/pase.html`, pulsa **«Tengo un código de otro aparato»** y escríbelo. O «Copiar el enlace»
y ábrelo allí.

**Si usas Bytgon en tu propio ordenador** (`http://127.0.0.1:4000`): el código lleva la dirección de ese ordenador en tu red
(por ejemplo `http://192.168.1.20:4000`), que es a la que puede llegar el teléfono; un enlace a `127.0.0.1` no le serviría.
Los dos tienen que estar en la misma red y el ordenador aceptar conexiones en ese puerto. Si el equipo tiene escrita su
dirección pública (`BYTGON_PUBLIC_URL`), se usa esa.

**Por qué es seguro mandarse ese enlace:**

- El código va en el **fragmento** de la dirección (`/pase.html#par=…`): no viaja al servidor ni queda en sus registros.
- No se gasta al abrir el enlace, sino al pulsar el botón. Los programas de mensajería abren los enlaces que reciben para
  enseñar una vista previa: si bastase con abrirlo, la vista previa lo gastaría (y entraría ella).
- En el servidor solo se guarda su huella, y en memoria. Pedir otro anula el anterior. Quien lo use después no entra.
- El código corto no se puede adivinar probando: 30 símbolos (sin los que se confunden: ni I, L, O, U, 0 ni 1), ocho
  posiciones, tres minutos, 30 intentos por minuto y conexión, y a los 200 fallos —vengan de donde vengan— ese código se anula.
- Con «solo Google» activado no se emparejan aparatos: cada uno pasa por Google.

## 4 · Quién puede entrar

En el pase, ya dentro:

- **Dispositivos con pase** — cuándo se usó cada uno por última vez y desde dónde; cambiarles el nombre; quitarlos.
- **Correos de dueño** — añadir, poner o cambiar contraseña, «Probar» (manda un correo de verdad y dice por dónde salió),
  quitar. Sin ningún correo, perder el aparato es quedarse fuera: el pase lo avisa.
- **Seguridad** — «Proteger solo con Google»: cierra el código y la contraseña y deja tu cuenta de Google como única
  llave. Se puede conservar los pases de los aparatos que ya están dentro o cerrarlos todos.
- **Actividad** — quién intentó entrar, cómo y si pudo.
- **Cerrar el pase en este aparato** — lo **revoca** en el servidor (una copia de la cookie deja de valer). Si es el único
  acceso que existe —ni otro aparato, ni un correo—, avisa antes de dejarte fuera.

### Si te quedas fuera

Sin aparatos con pase, sin contraseña y sin correo que llegue: entra **desde el propio servidor**, que no pide pase.

```bash
ssh -L 4000:127.0.0.1:4000 usuario@tu-servidor      # un túnel desde tu ordenador (4000 = el puerto de tu Bytgon)
```

y abre `http://127.0.0.1:4000/pase.html` en tu navegador: estás «en el propio equipo». Añade tu correo, ponle
contraseña o empareja tu aparato con el QR.
(Si en tu `.env` pusiste `BYTGON_LOOPBACK_OWNER=off`, quítalo y reinicia para poder hacer esto.)

## 5 · El instalador, después

`/setup.html`, para el dueño: tus correos y, en **Opciones avanzadas**, una clave de IA guardada en el servidor, tu propio
correo (Resend), tu propio Firebase, dominios y HTTPS, GitHub y Vercel. Todo es opcional.

- Solo guarda las variables que maneja: claves de servicios (`…_API_KEY`), correo, Firebase, GitHub y Vercel. Cualquier
  otra se rechaza y se dice cuál. Los valores con espacios, `#` o comillas se escriben de forma que el servidor los lea
  igual al reiniciar.
- Las **redes sociales** ya no se configuran aquí: están en el panel, en Redes.
- **GitHub y Vercel** solo salen como conectados si lo están: tener el proyecto en el propio equipo (lo normal) no es
  «GitHub conectado».

## 6 · La app de Bytgon para el móvil

Para abrir el panel en el navegador del teléfono basta el QR. La **aplicación instalada** se conecta de otra forma: en
Emparejar → «Conectar la app con un código» se crea un código largo (con su QR, que abre la app). Si no se estrena en 15
minutos, caduca. La lista dice cuáles están conectadas, esperando, caducadas o revocadas.

---

## Por dentro

| Pieza | Qué hace |
|---|---|
| `api/_setup-auth.js` | Quién puede usar el instalador: el propio equipo, el pase de instalación, el dueño; y el primer arranque abierto **solo** si no hay pase. `installPass()`, `installPassRequired()`, `hasInstallPass()`. |
| `api/owner.js` | El pase: estado, sesión, crear el acceso (con el pase de instalación si hace falta), contraseña con freno, código, Google, seguridad, correos, dispositivos, cerrar (revoca). |
| `api/entrar.js` | Emparejar: `pair-create` y `pair-status` (dueño), `pair-cancel`, `pair-redeem` (quien trae el código). |
| `api/setup-status.js` · `api/setup-save.js` | Estado del instalador; guardado con lista blanca. |
| `api/mobile-pair.js` | Códigos de la app nativa (revocados visibles, caducidad sin estrenar). |
| `lib/owner-store.js` | El almacén: `memory/.desktop/owners.json` (dispositivos, correos, seguridad, actividad). No se sirve por URL ni viaja en semillas. |
| `assets/entrada/` | `core.js` (lo común y la tarjeta «Crea tu acceso»), `pair.js` (el QR), `pase.js`, `emparejar.js`, `entrada.css`. |
| `assets/vendor/qrcode/` | El generador de QR (`qrcode-generator` 1.4.4, MIT), tal cual, con su licencia y su huella. |
| `scripts/instalar-bytgon.sh` | El instalador de consola: crea el `.env` con el pase, da el enlace, `--enlace`. |

**Reglas que hace cumplir el código**

- Cuando ya hay dueño, el pase de instalación deja de autorizar (`reason: install-pass-spent`).
- Con `SETUP_TOKEN` en el entorno y sin dueño, desde fuera y sin el pase: `setup-status` → 401 con `needs_install_pass`;
  `setup-save`, `setup-validate`, activar Firebase, asignar dominios → 401; crear el acceso → 403 `needs-install-pass`;
  Google → vuelta a `/pase.html?google=needs-pass` **antes** de salir hacia el bróker (y la vuelta de Google solo crea el
  acceso si quien empezó traía el pase).
- El código de emparejar son 24 bytes al azar (y su código corto, 8 símbolos); se canjea por `POST`, una vez, en tres minutos.
  Abrirlo por `GET` no hace nada.
- Nada de esto acepta órdenes por la dirección: `?next=` solo admite rutas de la propia casa.

**Si se instala sin reiniciar** el servicio: las páginas y `api/entrar.js` (nuevo) funcionan al momento —emparejar
incluido—; el pase de instalación, el freno y la revocación al cerrar entran con el reinicio. `api/owner.js` toma lo nuevo
de sus módulos comunes con repuesto, para poder cargarse junto a los de antes sin romperse.

## La portada (v275)

La página de inicio (`/`, `index.html`) es **del dueño**: ahí va su web si publica una, y por eso no viaja en las actualizaciones.
Mientras no la tenga, una instalación nace con la **portada de la casa**: logotipo, «Bytgon», el lema y las puertas que tocan según
quién mira —la casa aún sin dueño: «Crear mi acceso»; el dueño: «Abrir mi Bytgon», «Pase de casa», «Instalación y ajustes»; otra
persona: «Entrar con mi pase de casa»—. Día y noche, español e inglés, iconos propios (ningún emoji), y sin guiones sigue valiendo
(tres enlaces). Solo pregunta el estado público de la casa (`/api/owner?action=status`).

- **Plantilla:** `assets/entrada/portada.html` (una página completa: su hoja y su guion van dentro, para no depender de archivos de
  una versión concreta). La semilla la usa al generar `index.html` (`lib/replica-engine.js` → `genIndexGeneric()`).
- **Instalaciones que ya existían:** al arrancar, `lib/pt-portada.js` → `ponerAlDia()` mira el `index.html`. Si es EXACTAMENTE la
  portada genérica que repartió una semilla anterior (se reconoce por su huella: la tarjeta con emojis), la sustituye por la de hoy y
  guarda la de antes en `.bytgon-sync/portada-anterior.html`. **Una web propia no se toca nunca** (basta una letra distinta). No
  corre en la central que publica. Se apaga con `BYTGON_PORTADA_OFF=1`.
- **Al cambiar la plantilla** en una versión futura: añadir a `ANTERIORES` (en `lib/pt-portada.js`) la huella de la que deja de valer
  (`node scripts/pt-test.mjs --huella`), para que quien la tenga intacta reciba la nueva.
- Banco: `scripts/pt-test.mjs` (A · piezas, B · una semilla recién instalada por HTTP, C · Chrome).

## Bancos

Con producción de solo lectura y sin red:

```bash
bash scripts/pv-aislado.sh unshare -n bash -c 'ip link set lo up && exec node "$@"' _ scripts/en-test.mjs            # todo
bash scripts/pv-aislado.sh unshare -n bash -c 'ip link set lo up && exec node "$@"' _ scripts/en-test.mjs --solo=A   # A · B · C
bash scripts/pv-aislado.sh node scripts/test-bytgon-onboarding.mjs                                                   # primer arranque
```

- **A** (65) — piezas en proceso: pase de instalación, freno, cerrar que revoca, emparejar, lista blanca, instalador de consola.
- **B** (38) — por HTTP contra semillas recién instaladas de pega: con pase (y su caducidad), sin pase y desde el propio equipo.
- **C** (58) — Chrome en teléfonos de 360, 393 y 430 px y en escritorio, de día y de noche: crear el acceso, entrar (código,
  contraseña con freno, Google), emparejar **leyendo el QR que hay en pantalla**, la página Emparejar y el instalador.
  Necesita un descodificador de QR que no viaja con el producto (`jsQR`; `BYTGON_QR_TOOLS=/carpeta/con/jsQR.js`).
- `scripts/en-sim.mjs` — un Bytgon Cloud de pega (registro, códigos por correo, Google) y una semilla recién instalada en `/tmp`.

## Lo que no está probado

En un teléfono de verdad (cámara que lee el QR, teclado, autocompletar del código que llega por SMS o correo), con Google de
verdad y con un servidor de correo real. Los bancos usan simuladores.
