# 🛡️ Escudo Bytgon — Sistema de seguridad por capas (v48.1)

Seguridad **100% opcional, aditiva y reversible**. Es un escudo que tú enciendes, apagas o pones al máximo. La regla primordial de su diseño:

> **Si no lo activas, no existe.** Nada se borra, nada se limita, ninguna función de Bytgon cambia. La instalación básica de Bytgon (desktop, móvil, VPS o GitHub+Vercel) sigue siendo igual de fácil y libre: puedes empezar sin proteger nada, e incluso mandar API keys temporales por el chat si solo quieres hacer una prueba rápida. El Escudo espera a que TÚ lo llames.

---

## Los 4 niveles

| Nivel | Nombre | Qué hace |
|---|---|---|
| **0** | **LIBRE** | Nada. Tu Bytgon exactamente como siempre. Es el estado por defecto: no hay que configurar ni desactivar nada. |
| **1** | **AVISO** | Solo te avisa si vas a enviar una API key por el chat (tú decides enviarla igualmente). No bloquea nada. |
| **2** | **PROTEGIDO** | **Cofre cifrado** (AES-256-GCM) para tus llaves + **enmascarado automático**: si pegas una clave en el chat, se guarda cifrada y en el mensaje viaja `{{shield:nombre}}`. El programa y el agente la usan igual que siempre (inyección justo-a-tiempo, solo en RAM), pero nadie la ve: ni en el mensaje, ni en el historial del servidor, ni en el proveedor LLM. |
| **3** | **BLINDADO** | Todo lo anterior + **confirmaciones** (login reciente y, si quieres, código a tu correo) para cualquier cambio de seguridad + **puertas de acceso** por dispositivo/IP que se aplican en el servidor (VPS) y en el Edge (Vercel): quien no cumpla TODAS tus capas no puede hablar con el agente ni tocar los endpoints protegidos — ni desde fuera ni desde dentro. |

Además hay un **interruptor de pausa**: apaga el Escudo entero (se comporta como nivel 0) sin perder tu configuración ni tu Cofre.

## Empezar

1. Abre **`/shield.html`** en tu Bytgon (web, VPS, desktop o móvil) y entra con tu misma cuenta Google del panel admin.
2. Elige nivel. Ya está. Con nivel 0 no ocurre nada; con 2 ya tienes Cofre.
3. Para que los niveles 1-2 actúen en el chat del admin: pestaña **Instalación → "Instalar en admin"** (añade 1 línea `<script>` a admin.html; botón "Quitar" para revertir). Hasta que pulses ese botón, **admin.html queda intacto**.

Para el Cofre (nivel 2+) hace falta una **clave maestra**. Se toma de `SHIELD_MASTER_KEY` si existe; si no, se deriva de tu `CRON_SECRET` (privado). En **Desktop** esto es automático (se genera un `CRON_SECRET` aleatorio único por instalación). En **Vercel/VPS** normalmente ya tienes `CRON_SECRET`; si no, el panel te avisa y basta con definir `CRON_SECRET` o `SHIELD_MASTER_KEY`. Nota de seguridad: la clave maestra **nunca** se deriva de valores públicos como `FIREBASE_PROJECT_ID`. Recomendado para nivel 3: crear `SHIELD_MASTER_KEY` (cadena larga aleatoria) **antes** de llenar el Cofre.

## El Cofre (nivel 2+)

- Vive cifrado en `memory/.shield/vault.json`. **La clave maestra nunca está en el repo** (env `SHIELD_MASTER_KEY`, o derivada de `CRON_SECRET`/`FIREBASE_PROJECT_ID`).
- **Tres formas de meter llaves**: al pegarlas en el chat (se protegen solas, nivel 2+), una a una en el panel, o el formulario "pega todas de golpe" (`NOMBRE=valor` por líneas).
- **Migración**: botón para mover tus claves LLM de `localStorage` al Cofre, dejando `{{shield:...}}` en su lugar. El chat sigue funcionando idéntico. Reversible con "Deshacer migración". Importante: hazlo cuando tengas la protección de chat instalada en tus dispositivos y nivel ≥2.
- **Capa de frase personal (opcional, máximo blindaje)**: la llave se cifra EN tu navegador con tu frase (PBKDF2×310k + AES-GCM) antes de viajar. Ni el servidor puede leerla; solo tú, con tu frase.
- **El agente puede usar llaves sin verlas**: si activas "agentApply", el agente puede llamar a `POST /api/shield?action=agent-apply` con `{"name":"openai-main"}` y el servidor aplica la llave a su destino `envKey` predefinido (vía el mismo mecanismo de `admin-env`). El valor jamás pasa por la conversación. Solo funciona con el mapeo que TÚ definiste; apagado por defecto.
- Revelar una llave en pantalla: en nivel 3 exige login reciente y, si lo activas, código al correo.

## Puertas de acceso (nivel 3)

Capas combinables (deben cumplirse **todas** las que actives, configurable):

- **Dispositivos admitidos**: registra cada dispositivo desde el panel (token firmado HMAC guardado en ese navegador + cookie). Revocables al instante.
- **IPs admitidas**: IPs exactas o rangos CIDR.
- **Confirmación por correo**: cambios de seguridad exigen código de 6 dígitos a tu email de admin (usa tu `RESEND_API_KEY` existente).
- Rutas protegidas configurables (por defecto: admin-ai, admin-save, admin-env, admin-repo, admin-vercel, admin-mcp, social-keys, admin-subagents, admin-browser, upload-zip).

**Dónde se aplican** (tú eliges, todo opt-in):

- **Vercel (Edge)**: pestaña Instalación → "Activar puerta Edge" (copia `shield-middleware.js` → `middleware.js`) **y** pon la env `SHIELD_EDGE=1`. Doble seguro: sin la env, el archivo no hace nada. Desactivar: botón o quitar la env.
- **VPS / Desktop**: arranca con `node server.shield.js` en vez de `node server.js`. No modifica server.js (lo envuelve). Volver atrás = arrancar como siempre.

Nunca se bloquean: `/api/shield` (panel + recuperación), ping, contact, setup, cron (con su secreto), asset, owner, desktop-session, mobile-pair, github-device. Los preflight OPTIONS siempre pasan.

## Anti-bloqueo (garantías para que TÚ nunca te quedes fuera)

1. **Kit de Recuperación obligatorio** antes de armar puertas: 5 códigos de un solo uso (solo se guardan huellas scrypt). Debes confirmar uno para demostrar que lo guardaste.
2. Al armar: tu IP se auto-admite, tu dispositivo debe estar registrado, y hay **15 minutos de gracia** en los que nada bloquea.
3. **Rollback de emergencia**: en `/shield.html` (portada, sin login) introduce un código del Kit → restaura tus *leyes anteriores* con las puertas desarmadas y te avisa por correo. Nadie sin tu Kit puede hacerlo; cada código vale una vez; hay límite de 5 intentos/hora por IP.
4. **Fail-open**: si la infraestructura falla (GitHub caído, etc.), las puertas ABREN para no dejarte fuera — salvo que actives el "modo estricto" a sabiendas.
5. Cada cambio de config guarda una instantánea en `memory/.shield/history/` (cifrada) — siempre hay un "atrás".

## Nadie puede suplantarte

- Toda acción de configuración exige tu **Firebase ID token** verificado + whitelist `ADMIN_EMAILS` (el mismo sistema de siempre).
- En nivel 3, además: **identidad fresca** (login < 10 min; el panel te re-loguea solo) y, opcionalmente, **código al correo**. Una pestaña robada o un token viejo no pueden cambiar tus reglas.
- La configuración guarda el hash de la versión anterior (`prevHash`) y la **auditoría** usa una cadena de hashes verificable: cualquier manipulación del historial se delata en el panel.

## Archivos (todos NUEVOS — cero cambios en los existentes)

| Archivo | Qué es |
|---|---|
| `api/shield.js` | Endpoint único del Escudo (`?action=...`), 1 sola función serverless |
| `lib/shield-core.js` | Núcleo: cifrado, Cofre, config firmada, reglas, Kit, auditoría |
| `lib/shield-gate.js` | Puerta de peticiones (usada solo por server.shield.js) |
| `server.shield.js` | Arranque opcional con puerta para VPS/Desktop |
| `shield-middleware.js` | Plantilla de la puerta Edge (inerte hasta que la actives) |
| `assets/shield.js` | Protección del chat (solo se carga si la instalas tú) |
| `shield.html` | Panel de control del Escudo |
| `SHIELD_SETUP.md` | Esta guía |

Datos que crea al usarse (cifrados): `memory/.shield/*.json`. Los dos únicos cambios que el Escudo puede hacer fuera de sus archivos son **botones explícitos y reversibles**: la línea `<script>` en admin.html y la copia a `middleware.js`.

**Desinstalar del todo**: borra los archivos de la tabla + `memory/.shield/` (y usa antes los botones "Quitar de admin" / "Desactivar puerta Edge" si los activaste). Bytgon queda exactamente como estaba.

## Variables de entorno (todas opcionales)

| Variable | Para qué |
|---|---|
| `SHIELD_MASTER_KEY` | Clave maestra dedicada (recomendada en nivel 3). Ponla ANTES de llenar el Cofre; si la cambias después habrá que re-importar las llaves |
| `CRON_SECRET` | Si no defines `SHIELD_MASTER_KEY`, la clave maestra se deriva de aquí. Ya suele existir en Vercel/VPS; en Desktop se genera solo |
| `SHIELD_EDGE=1` | Enciende la puerta Edge en Vercel (además del middleware.js instalado) |
| `SHIELD_FROM_EMAIL` | Remitente de los códigos/avisos (si no: `CONTACT_FROM_EMAIL` o el de Resend por defecto) |
| `RESEND_API_KEY` | Ya la tienes para contact: habilita la capa de email |

## Preguntas rápidas

- **¿Puedo seguir mandando claves por el chat sin nada de esto?** Sí. Nivel 0 (por defecto) = libertad total, como siempre.
- **¿Y si quiero protección pero sin líos?** Nivel 2. Cero env nuevas, cero fricción: pegas la clave, se protege sola.
- **¿El agente pierde capacidades?** No. Usa las llaves igual (inyección al vuelo) o las aplica a env sin verlas (agent-apply).
- **¿Qué pasa en mis otros dispositivos si migro las claves al Cofre?** Necesitan la protección de chat instalada (es 1 botón) y sesión iniciada; si no, verán `{{shield:...}}` y el proveedor fallará hasta que la instalen — nada se rompe, y puedes deshacer la migración.
- **¿Y si me bloqueo?** Kit de Recuperación desde la portada de `/shield.html`, sin login. Siempre.

Hecho con mucho amor y muchas bendiciones. 🐉🛡️
