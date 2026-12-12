# Primer arranque: conectar tu cuenta y empezar gratis

Bytgon necesita un modelo de IA para conversar. Lo más sencillo es tu **cuenta gratuita de Bytgon API** (api.bytgon.com): una cuenta,
todos los modelos, y modelos gratuitos para empezar sin poner saldo. También puedes usar tu propia clave de cualquier proveedor o
modelos locales: Bytgon no te obliga a nada.

## 1 · Conectar

Al abrir el chat por primera vez verás el aviso **«Conecta tu cuenta gratuita y empieza a chatear»**:

- **Conectar mi cuenta gratuita de Bytgon API** — te lleva a api.bytgon.com, entras (o creas la cuenta), aceptas y vuelves al chat
  con todo puesto. Bytgon no ve tu contraseña: recibe una clave propia para esta instalación, que puedes revocar cuando quieras
  en tu panel de Bytgon API → API Keys.
- **o usa tu propia clave o modelos locales** — abre *Proveedores*, donde se conecta cualquier otro proveedor.

En un Bytgon recién abierto, el proveedor que viene elegido en el selector del chat es **Bytgon API** (el ⭐ Bytgon Router). Si ya
habías elegido otro en ese navegador, o tu instalación solo tiene la clave de otro proveedor, se respeta el tuyo.

La conexión de un clic funciona si abres Bytgon **por https** o **en el propio equipo** (`http://127.0.0.1:…` o `http://localhost:…`).
Desde `http://<IP>` o desde otra máquina de la red local, Bytgon API no devuelve la conexión: el aviso te lo dice y te deja
**pegar la clave** allí mismo (la creas en tu panel de Bytgon API → API Keys) o abrir Bytgon por su dirección https.

## 2 · Qué modelo se usa

Mientras no elijas un modelo, Bytgon usa **el de serie**:

- si tu cuenta **no tiene saldo**, el **modelo gratuito de serie** que publica Bytgon API en ese momento (se lee en vivo: puede cambiar
  de un día para otro sin que tengas que hacer nada);
- si tu cuenta **tiene saldo**, el modelo de pago de serie.

Lo mismo vale para lo que no pasa por el chat: tareas programadas, ayudantes, puentes (Telegram…) y la imagen que el agente crea
cuando no le pides un modelo concreto (sin saldo, la imagen gratuita: cuadrada y de una en una).

**Lo que eliges a mano se respeta siempre.** Si eliges un modelo de pago y no hay saldo, el chat te lo dice y te ofrece
**«Seguir con el modelo gratuito»** con un clic (o recargar).

**Para elegir otro**, abre el selector de modelo del chat. Con Bytgon API los modelos salen por el puesto que publica el propio
servicio, no por orden alfabético: arriba, **«Gratis y privados»** (los gratuitos que no usan lo que escribes; el de serie, el
primero); después, **«Los mejores»**; y luego el resto. Los modelos que pueden entrenar con tus datos, o cuya privacidad no está
verificada, **no salen en la lista ni se usan nunca de serie**: aparecen solo si los buscas por su nombre, al final («Sin privacidad
verificada») y con su aviso; si eliges uno, el chat te avisa y el selector te lo recuerda mientras lo uses.

Los modelos gratuitos tienen sus límites (peticiones por minuto, uso diario, tamaño de cada petición, imágenes al día). Cuando se
alcanza uno, el chat lo dice claro: si es el ritmo (cosa de segundos), espera y escribe «continúa»; si se ha acabado el uso gratuito
del día, vuelve mañana o recarga saldo (desde 1 $) y elige un modelo de pago.

Las **tareas programadas** hacen lo mismo sin preguntarte: sin saldo para el modelo elegido, la tarea queda en pausa («bloqueada»):
no insiste en vano, sigue sola cuando el planificador ve saldo en tu cuenta y puedes pulsar *Reintentar* cuando quieras; si se acabó
el uso gratuito del día, se reintenta sola más tarde (cuando se renueva, si se sabe).

## 3 · Ajustes (opcionales, en el `.env`)

| Variable | Qué hace |
|---|---|
| `BYTGON_PA_OFF=1` | Apaga todo lo anterior en el servidor: Bytgon no pregunta el saldo, el modelo de serie vuelve a ser fijo y los fallos de Bytgon API se cuentan como antes. |
| `BYTGON_PA_SALDO_MIN` | Saldo por debajo del cual la cuenta cuenta como «sin saldo» (de fábrica, 0,01). |
| `BYTGON_ROUTER_BASE_URL` | Dirección de la API de Bytgon API (de fábrica, `https://api.bytgon.com/v1`). |

Bytgon pregunta el estado de la cuenta a Bytgon API como mucho una vez por minuto (`GET /v1/me`, sin coste). Si no puede saberlo
(sin conexión, o una pasarela que no lo ofrece), no cambia nada: usa el modelo que tengas puesto.

## 4 · Si algo no va

- **«⚠️ Sin saldo en tu cuenta de Bytgon API para usar «…», que es de pago»** — pulsa «Seguir con el modelo gratuito» o recarga.
- **«No he podido completar la llamada a Bytgon API. Has llegado al máximo diario…»** (o «… se han agotado para todos») — se ha
  acabado el uso gratuito de hoy: vuelve mañana, o recarga saldo (desde 1 $) y elige un modelo de pago.
- **«… este modelo gratuito no está disponible ahora mismo»** o **«… sigue saturado después de varios intentos»** — elige otro modelo
  (o pulsa «Seguir con el modelo gratuito») o prueba más tarde.
- **«… el cupo gratuito de hoy para «…» se ha agotado (lo comparten todos los usuarios)»** — no es tu cuenta: las vías gratuitas de ese
  modelo han gastado su cupo del día. Dice cuándo vuelve; mientras tanto, elige otro modelo o recarga desde 1 $ para usar uno de pago.
- **«No he podido completar la llamada a Bytgon API (…): no responde»** — revisa la conexión a internet del equipo donde corre
  Bytgon; tu mensaje no se pierde.
- **«… no acepta la clave de esta instalación»** — la clave se revocó: vuelve a conectar tu cuenta en *Proveedores*.
- **«… la conversación es demasiado larga para la versión gratuita del modelo»** — abre una conversación nueva o usa un modelo de pago.
