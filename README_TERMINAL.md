# Terminal de Bytgon (Terminal 2 · v219)

Una terminal **de verdad** dentro de Bytgon: la misma que tendrías entrando por SSH, pero en el navegador, con pestañas, y con
sesiones **que no se cortan** —ni al cerrar la página, ni al perder la conexión, ni al reiniciar Bytgon.

- **Dónde está:** `/terminal.html` (en el Inicio y en «Todo Bytgon» → *Terminal*) y, dentro del panel, en el apartado
  **Terminal** de la barra lateral (la misma terminal, incrustada; el botón ↗ la saca a su propia ventana).
- **Qué se puede hacer:** todo lo que en una terminal: `vim`, `htop`, `top`, `less`, `python`, `ssh`, instalar paquetes,
  compilar, seguir un registro… y **Claude Code**, hablando con él en directo.

---

## Lo esencial

| | |
|---|---|
| **Cada pestaña es una sesión** | Vive en el servidor. Cierra la página, apaga el ordenador o cambia de aparato: al volver está como la dejaste, con su historial. |
| **«+»** | Abre otra sesión (en la carpeta de Bytgon). En *Más → Nueva sesión en una carpeta…* eliges dónde. |
| **Cerrar una pestaña (✕)** | Cierra la sesión de verdad. Si hay un programa corriendo, avisa antes. |
| **Doble clic en la pestaña** | Le cambia el nombre. |
| **Parar** (abajo a la derecha) | Ctrl+C al programa que corre. Con el botón derecho: pedir que termine o forzar el cierre. |
| **Pantalla completa · Otra ventana** | Los dos botones de arriba a la derecha (en el teléfono, dentro de *Más*). |
| **Copiar / pegar** | Selecciona y `Ctrl+C` (con algo seleccionado copia; sin nada, interrumpe). `Ctrl+V` pega. También `Ctrl+Mayús+C / V`. |
| **Buscar** | `Ctrl+Mayús+F` busca en la pantalla y en el historial. |
| **Mayús+Enter** | Línea nueva sin enviar (así se escriben varias líneas en Claude Code; en el shell equivale a Enter). |
| **Cambiar de pestaña** | `Ctrl+Mayús+→` / `←`. |
| **Letra, colores, teclas** | *Más* (⋮): letra más grande o pequeña, colores (como el resto de Bytgon, siempre oscura o siempre clara), teclas en pantalla. |

### En el teléfono

Arriba hay un selector con la sesión actual (para cambiar, abrir o cerrar) y abajo una tira con las teclas que el teclado
del teléfono no tiene: `Esc`, `Tab`, `Ctrl`, `Alt`, flechas, `^C`, `⇧Tab`, línea nueva, `/ - | ~ _ * $`, Inicio, Fin, RePág,
AvPág, `^D ^Z ^L ^R`, pegar y «ver el texto para copiar». **Ctrl** y **Alt** se quedan pulsadas para la tecla siguiente
(Ctrl y luego `c` = Ctrl+C). Dejando el dedo en una flecha, repite.

### Varios aparatos a la vez

La misma sesión se puede mirar y usar desde el PC y el teléfono a la vez: lo que se escribe en uno se ve en los dos. La
pantalla toma el tamaño del **último que escribe**; en el otro aparece un aviso con un botón para recuperarlo.

---

## Comandos a un clic

El botón ⌘ abre el panel de comandos: los de la casa (estado y registro de Bytgon, disco, git, red, sistema) y **los tuyos**
(*Añadir comando*; se conservan los que tenías guardados en la terminal anterior). Un clic lo **escribe en la terminal, a la
vista**, y lo lanza. Los marcados con **Enter** (reiniciar, limpiar, recargar…) quedan escritos para que los lances tú. Si en
la sesión está corriendo un programa, pregunta antes de escribirle encima y ofrece abrir otra sesión.

## Claude Code

Si Claude Code está instalado en el equipo aparece el botón **Claude Code**, con el número de tareas que están trabajando.

- **Nueva tarea** → carpeta, nombre, modelo y esfuerzo (recuerda lo último que elegiste) y dos maneras:
  *en una pestaña, hablando con ella* (se abre Claude Code en una sesión nueva: sigue trabajando aunque cierres la página) o
  *en segundo plano, con un encargo* (`claude --bg`).
- **La lista** enseña todas las sesiones de Claude Code del equipo: las que viven en una pestaña de esta terminal
  (*Ir a su pestaña*), las de segundo plano (*Abrir aquí* la engancha en una pestaña, *Registro* enseña lo último que pintó,
  *Parar* la detiene conservando la conversación) y las abiertas en otra terminal (por SSH), que se manejan desde allí.

Nada se lanza sin que lo veas: una tarea nueva es un comando `claude …` que aparece escrito en su pestaña.

## El agente de Bytgon y la terminal

El agente tiene una herramienta nueva, **`terminal`**, que trabaja en **estas mismas sesiones**: lo que teclea se ve en
directo en tu terminal (sesión `agente`, o la que le digas), lo que tarda minutos no le bloquea el turno (lanza, sigue y
vuelve a mirar) y puede contestar a un programa que pregunta. Para comandos cortos sigue usando `shell_exec`. Aplica el
mismo veto de comandos que `shell_exec`. *(Activa tras reiniciar Bytgon.)*

---

## Cómo funciona (para quien mantiene Bytgon)

```
navegador (xterm.js)  ⇄  /api/term (Node)  ⇄  anfitrión de la sesión (lib/tm-host.py)  ⇄  pseudoterminal  ⇄  shell / programa
   assets/term/*            flujo de eventos         un proceso por sesión, FUERA del
   assets/vendor/xterm      + peticiones             servicio de Bytgon (systemd-run --scope)
```

- **`lib/tm-host.py`** — el anfitrión de UNA sesión (solo la biblioteca estándar de Python 3): abre la pseudoterminal, lanza el
  shell de inicio del usuario, atiende a varios clientes por un socket local (carpeta `data/terminal/run/`, 700; sockets 600)
  y guarda un **anillo de ~1,5 MB** con lo último pintado y los cambios de tamaño en su sitio. Quien se engancha lo reproduce
  tal cual (o solo lo que le falta, si dice por dónde iba). Recuerda los modos de terminal de lo que ya soltó (pantalla
  alternativa, pegado entre corchetes, ratón) y, si hace falta, pide al programa que repinte.
- **Fuera del servicio:** con systemd y como root, cada anfitrión nace en su propio grupo (`bytgon-term-<nombre>-….scope`), así
  que `systemctl restart bytgon` no lo mata. Sin systemd (o lanzando Bytgon a mano) el anfitrión queda suelto y también
  sobrevive. Si el equipo no puede separarlo, la barra de estado lo dice: «se cierra si se reinicia Bytgon».
- **Entorno limpio:** las sesiones **no heredan las variables del servicio** (las claves del `.env` de Bytgon no pasan al shell).
- **`lib/tm-core.js`** — crear, listar, enganchar, renombrar, cerrar, texto para el agente, y Claude Code
  (`claude agents --json --all`, `claude logs`, `claude stop`).
- **`api/term.js`** — pide la sesión del dueño en cada petición y que la petición salga de la propia casa (Origin /
  Sec-Fetch-Site). El directo es un **flujo de eventos** leído con `fetch` (no hace falta WebSocket, ni tocar `server.js` ni
  nginx): `h` saludo · `p` preámbulo · `d` salida · `z` tamaño · `e` «ya es directo» · `x` fin · `c` cortado. Lo que se teclea
  va por `POST` de uno en uno y en orden. Deja rastro en `data/terminal/access.log` (quién abrió qué y qué tecleó el agente).
- **Una pregunta, una respuesta:** los programas preguntan cosas al terminal (tipo, posición del cursor, colores). El
  emulador contesta solo; esas respuestas viajan aparte (`resp`) y el anfitrión solo acepta la del aparato que manda. Al
  reproducir lo guardado **no se contesta** (serían respuestas a preguntas viejas).
- **xterm.js** (MIT) va incluido en `assets/vendor/xterm/` con versión fija y huella comprobada (`LEEME.txt`).
- **Datos:** `data/terminal/` (rastro y sockets; fuera de git). No guarda el contenido de las sesiones en disco: vive en la
  memoria de cada anfitrión.

### Límites que conviene saber

- Hace falta **python3** en el equipo (Linux o macOS). En Windows todavía no hay terminal en directo.
- Entra con el **usuario que ejecuta Bytgon** (en un VPS, normalmente root): es tu servidor, igual que por SSH.
- El anillo guarda lo último (~1,5 MB): un historial más largo que eso se pierde por arriba al reengancharse.
- Hasta 24 sesiones abiertas y 16 ventanas mirando a la vez.
- La terminal anterior (una caja de comandos sueltos) sigue en el Files Lab clásico y en Launch Lab.

### Bancos

```bash
cd <árbol>   # siempre con producción de solo lectura
bash /opt/bytgon/scripts/pv-aislado.sh node scripts/tm-test.mjs            # A · anfitrión y gestor · B · API · C · Chrome
bash /opt/bytgon/scripts/pv-aislado.sh node scripts/tm-test.mjs --solo=A   # una parte
```
