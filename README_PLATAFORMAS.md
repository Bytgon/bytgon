# Mis plataformas · tu cuenta Bytgon desde tu Bytgon

`/plataformas.html` y dos herramientas del agente (`bytgon_account`, `bytgon_chat`) enseñan lo que tu cuenta tiene en las plataformas:

| Plataforma | Se conecta con | Qué se ve |
|---|---|---|
| api.bytgon.com (el Router) | la conexión de un clic de Proveedores | saldo, disponible, reservado; lo gastado por la clave de este Bytgon; lo creado con la cuenta |
| ai.bytgon.com | la misma cuenta | lo que creas allí aparece en «Creaciones» |
| chat.bytgon.com | una clave `bck_…` que creas en Ajustes → API y pegas una vez | agentes, conversaciones (lectura), contactos; añadir conocimiento |

## Lo que hace y lo que no

- **Ve y guarda.** «Guardar aquí» baja una creación a *Mis archivos → Creaciones* (privado). No pisa: si el nombre existe, añade « (2)».
- **No mueve dinero ni toca claves.** Recargar es un enlace al panel del Router.
- **No responde a clientes.** Leer sí; contestar, tomar o cerrar una conversación se hace en el panel del chat.
- **Añadir conocimiento** al agente de soporte (un texto, preguntas con respuesta o una página) cambia lo que dirá a tus clientes: el
  agente lo enseña primero y lo añade solo con tu sí; nunca desde una tarea programada.

## API (`/api/plataformas`, con la sesión del dueño)

| Petición | Qué devuelve |
|---|---|
| `GET ?action=status` | la cuenta del Router, el estado del chat y un pase de lectura |
| `GET ?action=creations&kind=&limit=&before=` | las creaciones, con `thumb`, `view` y `download` servidos por tu Bytgon |
| `GET ?action=thumb&id=&tk=` · `?action=file&id=&tk=` | la miniatura y el archivo (pase firmado de 12 h, para `<img>` y `<video>`) |
| `GET ?action=inbox` · `?action=conversation&agent=&id=` | la bandeja y una conversación |
| `POST {action:'save', id}` | baja la creación a Mis archivos |
| `POST {action:'chat_key', key}` · `{action:'chat_key_remove'}` | guarda (comprobándola antes) o quita la clave del chat |

Los archivos de las creaciones se sirven con `nosniff` y CSP `sandbox`; lo que no es imagen, vídeo o audio sale como descarga.

## Dónde vive cada cosa

- La clave del Router y la del chat: en el `.env` del servidor (`BYTGON_ROUTER_API_KEY`, `BYTGON_CHAT_API_KEY`). Nunca van al navegador.
- Miniaturas: `data/plataformas/thumbs/` (caché; se puede borrar).
- Lo guardado: `data/files/home/Creaciones/` (tuyo; no viaja en semillas ni actualizaciones).
- Direcciones: `BYTGON_ROUTER_BASE_URL`, `BYTGON_CHAT_BASE_URL` y `BYTGON_AI_BASE_URL` las cambian (de fábrica, las oficiales).

## Intimidad

Lo que escriben tus clientes es un dato: cada resultado de `bytgon_chat` lo dice, la página lo pinta como texto, y esos resultados no
se indexan en la memoria del agente aunque actives «indexar herramientas».

## Pruebas

```bash
bash scripts/pv-aislado.sh node scripts/bc-test.mjs          # las herramientas, contra simuladores
bash scripts/pv-aislado.sh node scripts/bc-test-b.mjs        # la API en una instancia y el agente de punta a punta
bash scripts/pv-aislado.sh node scripts/bc-test-chrome.mjs   # la página en Chrome
```
