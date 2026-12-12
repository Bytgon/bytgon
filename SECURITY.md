# Security · Seguridad

*English first; en español más abajo.*

## Reporting a vulnerability

**Please do not open a public issue for a security problem.** Write to **contact@bytgon.com** with the subject `Security`.

Tell us, as far as you can:

- what you found and where (file, address or screen), and the version of Bytgon (it is in `VERSION-SEMILLA.json`);
- how to reproduce it, step by step;
- what an attacker could do with it;
- whether it is already public or known to anyone else.

Do not send real secrets (keys, tokens, passwords): describe them or replace them with placeholders.

What you can expect from us: we read every report, we answer as soon as we can (we are a small team; normally within a few
days), we tell you what we are going to do, and we credit you in the release notes if you want. Give us a reasonable time to fix
it before you publish the details.

Good-faith research is welcome: test on your own installation, do not touch other people's data or installations, and do not
degrade services (`bytgon.com`, `api.bytgon.com` and the public demo are shared by real users).

## Supported versions

Fixes go into the latest published version. Bytgon updates itself from the panel (one click) or with `bytgon actualizar`.

## What you should know about Bytgon's design

Bytgon is an agent with real hands on the machine where it lives. Some things are by design and are not vulnerabilities on
their own, although we want to hear about any way to abuse them from outside:

- **The owner's agent can run commands and write files** on that machine. Whoever holds the owner's session holds the machine.
- **On a server, Bytgon runs as root** (it manages nginx and certificates). Use a server that is meant for it.
- **On a personal computer it listens only on `127.0.0.1`** unless you open it to your network (`bytgon red abrir`).
- **A request that comes from the machine itself is treated as the owner's** (so that you can never be locked out of your own
  computer). Requests that arrive through a proxy, from another website or from another origin are treated as external.
- **Until an owner exists, the installation pass in the installer link protects the creation of the first access.**

Reports we are especially interested in: reading private files or secrets without a session, becoming owner without the
installation pass, a web page or a document making the agent act for an attacker, escaping the isolation of deployed apps or of
proxied pages, and anything that makes an installation send data it should not send.

---

## Avisar de un fallo de seguridad

**Por favor, no abras una incidencia pública por un fallo de seguridad.** Escribe a **contact@bytgon.com** con el asunto `Seguridad`.

Cuéntanos, hasta donde puedas: qué has encontrado y dónde (archivo, dirección o pantalla) y con qué versión de Bytgon (está en
`VERSION-SEMILLA.json`); cómo se reproduce, paso a paso; qué podría hacer un atacante con ello; y si ya es público o lo sabe
alguien más. No envíes secretos de verdad (claves, testigos, contraseñas): descríbelos o cámbialos por valores de ejemplo.

Qué puedes esperar: leemos todos los avisos, contestamos en cuanto podemos (somos un equipo pequeño; normalmente en pocos días),
te decimos qué vamos a hacer y, si quieres, te nombramos en las notas de la versión. Danos un tiempo razonable para arreglarlo
antes de publicar los detalles.

La investigación de buena fe es bienvenida: prueba en tu propia instalación, no toques datos ni instalaciones de otras personas y
no degrades los servicios (`bytgon.com`, `api.bytgon.com` y la demo pública los usan personas de verdad).

**Versiones con soporte:** los arreglos van en la última versión publicada. Bytgon se actualiza desde el panel (un clic) o con
`bytgon actualizar`.

**Lo que conviene saber del diseño de Bytgon.** Es un agente con manos de verdad en la máquina donde vive. Esto es así a propósito
y por sí solo no es un fallo, aunque queremos saber cualquier forma de abusar de ello desde fuera: el agente del dueño puede
ejecutar órdenes y escribir archivos; en un servidor corre como root (gestiona nginx y los certificados); en un ordenador personal
solo escucha en `127.0.0.1` salvo que lo abras a tu red; una petición que sale de la propia máquina se trata como del dueño (para
que nunca te quedes fuera de tu equipo), y las que llegan por un proxy, desde otra web o desde otro origen se tratan como de fuera;
y mientras no hay dueño, el pase de instalación del enlace protege la creación del primer acceso.

Nos interesan especialmente: leer archivos privados o secretos sin sesión, hacerse dueño sin el pase de instalación, que una página
web o un documento haga que el agente actúe para un atacante, escapar del aislamiento de las apps desplegadas o de las páginas que
pasan por el proxy, y cualquier cosa que haga que una instalación envíe datos que no debería enviar.
