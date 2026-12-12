# Bytgon Base

Tu propio backend, dentro de tu Bytgon: vive en tu servidor u ordenador y no cuesta nada. Da a las webs y apps que hagas:

- **Cuentas** para sus visitantes (correo y contraseña, o un código al correo).
- **Datos**: una base de documentos organizada en colecciones (`posts`, `posts/<id>/comments`…), con consultas y tiempo real.
- **Archivos**: subidas de los visitantes (fotos de perfil, adjuntos).
- **Reglas**: quién puede leer y escribir cada cosa.

Los datos viven en `data/base/` de tu instalación: no viajan en semillas ni en actualizaciones, y no salen de tu equipo.

## Dónde se maneja

- **Base Lab** (`/base-lab.html`): proyectos, usuarios, datos, archivos, reglas sin escribir JSON, actividad y ajustes.
  La página anterior sigue en `/base-lab-classic.html`.
- **El agente** (herramienta `bytgon_base`): desde el chat, sobre los mismos proyectos.

## Conectar una web

En el Base Lab (Resumen del proyecto) o pidiéndoselo al agente («conecta mi web con Bytgon Base») sale el fragmento:

```html
<script src="https://TU-BYTGON/assets/bytgon-base.js"></script>
<script>
  const base = BytgonBase.init({ projectId: "mi-proyecto", apiKey: "bb_…", baseUrl: "https://TU-BYTGON" });
</script>
```

La `apiKey` es un identificador público (va en la página): lo que protege los datos son las **reglas**.
El servidor comprueba el proyecto y la clave **antes de leer** la petición (el SDK los manda en la dirección; un cliente propio que los
mande solo dentro del cuerpo tiene un tope de 1 MB por petición), y admite como mucho 4 subidas grandes a la vez (v254).

```js
// cuentas
await base.auth.signUp(email, password, name);          await base.auth.signIn(email, password);
base.auth.onAuthStateChanged(user => { /* user o null */ });
// datos
const snap = await base.db.col('posts').where('public', '==', true).orderBy('createdAt', 'desc').limit(20).get();
snap.docs.forEach(d => console.log(d.id, d.data()));
await base.db.col('posts').add({ title, uid: user.uid, createdAt: BytgonBase.serverTimestamp() });
// archivos
const ref = base.storage.ref('users/' + user.uid + '/foto.jpg'); await ref.put(file); const url = await ref.getDownloadURL();
```

Una app ya hecha para Firebase (API modular v9/v10) se conecta con `BytgonBase.firebaseCompat(base)`.

## Las reglas

Por colección y por operación (leer, crear, cambiar, borrar), uno de estos niveles:

| Nivel | Quién |
|---|---|
| `public` | cualquiera, sin sesión |
| `auth` | cualquier visitante con sesión |
| `owner` | el visitante cuyo identificador está en el campo de dueño del documento (`uid` si no se dice otro) |
| `self` | el visitante cuyo identificador ES el id del documento (perfiles) |
| `admin` | los administradores del proyecto |
| `none` | nadie (solo tú, desde el Base Lab o el agente) |

Las reglas son para los visitantes: tú, como dueño, no estás sujeto a ellas. Una consulta devuelve solo lo que el visitante
puede leer, y su recuento también.

## El agente

`bytgon_base` trabaja en tus proyectos: crea uno, entrega el fragmento, siembra y consulta datos, crea cuentas de prueba,
pone reglas y te cuenta en claro qué cambia.

- Borrar un documento y abrir la escritura a cualquiera piden tu confirmación.
- No borra proyectos ni cuentas, no rota la clave, no cambia contraseñas de cuentas que ya existen ni da códigos de acceso:
  eso se hace en el Base Lab.
- Desde una tarea programada, sin ti delante, no borra ni cambia reglas.

## Bancos

`scripts/test-bytgon-base.mjs` (núcleo y API), `scripts/test-bytgon-base-sdk.mjs` (SDK), `scripts/bs-test-chrome.mjs`
(Base Lab en Chrome), `scripts/la-test.mjs` y `scripts/la-test-b.mjs` (el agente, de punta a punta con un modelo simulado).
