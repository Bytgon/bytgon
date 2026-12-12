# Launch Lab de Bytgon — desplegar apps en tu propio servidor

**`/deploy-lab.html`** publica una web o una app Node desde un repositorio de GitHub, una carpeta del proyecto o un ZIP: la
descarga, instala sus dependencias, la compila, la arranca, comprueba que responde y —si le pones un dominio— escribe su sitio en
nginx y pide el certificado. Guarda las últimas versiones para volver atrás.

## La página (v229)

Tres pestañas: **Apps** (la lista, con el estado y la dirección de verdad de cada una), **Nueva app** y **Guía**. Al abrir una app
(`#/app/<nombre>`): **Resumen**, **Registro** en vivo (despliegue y ejecución, con «Cancelar el despliegue»), **Versiones** (volver
atrás), **Variables** y **Ajustes** (dominios, fuente, compilación, mantenerla viva, borrar). Día y noche, y pensada para el
teléfono. La página de antes sigue en `/deploy-lab-classic.html`.

## Cómo se ejecuta lo que despliegas (v228)

Lo que despliegas no es código de Bytgon, y se trata como tal:

| | En un servidor (root + systemd) | En un ordenador |
|---|---|---|
| Quién lo ejecuta | un usuario sin privilegios (`bytgon-apps`) | tu propio usuario |
| Qué entorno recibe | lo mínimo + las variables de esa app | lo mínimo + las variables de esa app |
| Qué ve del disco | su carpeta; la de Bytgon, `/home`, `/root` y las demás apps, no | lo que vea tu usuario |
| Dónde puede escribir | solo en su carpeta | donde pueda tu usuario |
| Límites | 1 GB de memoria, 512 procesos, 2 núcleos | — |
| Parar | la unidad entera | el grupo de procesos entero |
| Si reinicias Bytgon | la app sigue | la app sigue |

**Las variables de la casa no se heredan.** Si tu app necesita una clave, pónsela a esa app (queda guardada solo para root y nunca
se devuelve en claro).

## Desplegar

1. **Fuente**: `owner/repo` de GitHub (y rama), una **carpeta del proyecto** (por ejemplo `assets/webs/mi-web`; nunca la raíz ni
   una zona interna) o un **ZIP**. De una carpeta no se copian `.env` ni archivos de claves.
2. **Compilar**: `npm install` (o `pnpm` / `bun` si hay su archivo de bloqueo) y `npm run build` si existe; tu orden propia si la
   pones. Tiempo máximo: 20 minutos. Se puede **cancelar**.
3. **Arrancar**: la versión nueva arranca en otro puerto. Si responde, pasa a ser la buena y se para la anterior; si no, **no se
   cambia nada**.
4. **Dominio** (opcional): se escribe su sitio en nginx y se intenta el certificado. La dirección que se enseña es la que de
   verdad abre: `https://` solo con certificado. Sin dominio, la app se abre desde el propio equipo.

## API (`/api/deploy-lab`, con sesión del dueño)

`status` · `apps` · `app&name=` · `logs&name=&kind=build|run[&release=][&from=<posición>]` · POST `create` / `set` · `deploy` ·
`cancel` · `rollback` · `start` · `stop` · `restart` · `delete`. El agente la usa con su herramienta `deploy_lab`.

## Dónde vive cada cosa

- Las apps: `/var/www/automaticas/_launchlab/<app>/releases/<versión>` y `current` (cambia con `BYTGON_APPS_ROOT`).
- El registro de apps, sus variables y los registros de compilación y ejecución: `/var/lib/bytgon/deploy-lab/` (solo root).
- Página: `deploy-lab.html` + `assets/launch/`. Motor: `lib/deploy-engine.js` y `lib/ll-run.js`. Bancos: `scripts/ll-test.mjs`,
  `scripts/ll-test-b.mjs`, `scripts/ll-test-chrome.mjs`.

## Lo que no hace (todavía)

Contenedores, Python o PHP, vista previa por rama, variables por versión, y subir ZIP por trozos (hoy, hasta 80 MB desde la página).

## El agente

La herramienta `deploy_lab` trabaja en las mismas apps que ves en esta página:

- registra una app (`create`) y cambia sus ajustes después sin volver a dar la fuente (`set`);
- le pone **sus variables** (`env_patch`): una app no hereda las de tu Bytgon, y los valores nunca vuelven a la conversación;
- despliega y espera, o despliega **sin esperar** (`wait:false`) y sigue el registro en vivo (`logs` con `from`);
- **cancela** un despliegue en curso (`cancel`): la versión que estaba puesta sigue sirviendo;
- vuelve a una versión anterior, arranca, para;
- borrar una app pide tu confirmación, y desde una tarea programada (sin ti delante) no se borra.

Si la web necesita cuentas, datos guardados o subidas, el agente usa Bytgon Base (`README_BYTGON_BASE.md`).

