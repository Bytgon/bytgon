# Más de un Bytgon en el mismo servidor

El instalador de servidor pone **un** Bytgon por máquina: su servicio se llama `bytgon` y su puerta de nginx `bytgon.conf`.
Una segunda instalación «normal» en otra carpeta se quedaría con ese servicio y dejaría sin él a la primera; por eso, desde la
versión 271, el instalador se para si detecta que ya hay otro y dice cómo se hace bien.

**Cada Bytgon de más vive en su propio contenedor (Docker):** su carpeta, su puerto, sus datos, su dueño y sus actualizaciones.
No comparte nada con el primero ni puede pisarlo.

## Crear uno

Desde cualquier sitio:

```bash
curl -fsSL https://bytgon.com/instalar.sh | sudo bash -s -- --nombre tienda --dominio tienda.midominio.com
```

O, si ya tienes un Bytgon en ese servidor, con el guion que trae:

```bash
sudo bash scripts/otro-bytgon.sh tienda --dominio tienda.midominio.com
```

- Crea `/opt/bytgon-tienda/` (`app/` es su Bytgon, `casa/` su carpeta personal) y el contenedor `bytgon-tienda`.
- Con `--dominio` lo publica en `https://…` (hace falta nginx en el servidor; el certificado se pide solo y, si el dominio todavía
  no apunta al servidor, se queda en `http` hasta que lo relances). Sin dominio queda en `http://IP:puerto`.
- Al terminar da **un enlace para estrenarlo** (lleva su pase de instalación: quien lo abre crea el acceso de dueño).
- Si falta Docker, lo instala (paquete `docker.io`). La primera vez prepara la imagen: unos minutos.
- Opciones: `--puerto N`, `--huevo agua|fuego|tierra|viento`, `--idioma es|en`, `--ligero` (imagen sin navegador ni ffmpeg del
  sistema) y `--probar` (dice qué haría y no cambia nada).

## Manejarlos

```bash
sudo bash scripts/otro-bytgon.sh --lista                 # los que hay, su versión, si responden y si tienen las actualizaciones encendidas
sudo bash scripts/otro-bytgon.sh --enlace tienda         # su enlace de estreno
sudo bash scripts/otro-bytgon.sh --registro tienda       # las últimas líneas de su Bytgon
sudo bash scripts/otro-bytgon.sh --parar tienda          # · --arrancar · --reiniciar
sudo bash scripts/otro-bytgon.sh --quitar tienda         # quita el contenedor; sus datos se quedan (con --con-datos, también se borran)
```

## Se actualizan solos

Como cualquier Bytgon: el aviso sale en su panel y «Actualizar ahora» hace el resto. Dentro del contenedor hay un pequeño vigilante
(`scripts/contenedor-entrada.sh`) que deja al actualizador cambiar el servidor por el nuevo sin que el contenedor se caiga, y que
lo vuelve a levantar si un día se cae.

## «Adoptar» uno que montaste a mano

Si alguien (o tu propio Bytgon) montó un segundo Bytgon en Docker por su cuenta, lo habitual es que no reciba actualizaciones: o
se quedó con `BYTGON_CLOUD=0`, o al actualizar no sabe reiniciarse. Se arregla con una orden:

```bash
sudo bash scripts/otro-bytgon.sh --adoptar a.midominio.com      # o el nombre del contenedor
```

Con el dominio, mira en la configuración que nginx tiene en uso a qué contenedor lo manda. Si no lo encuentra, no adivina: te dice
por qué, te enseña los contenedores del servidor que llevan un Bytgon dentro y te da la orden exacta para el tuyo:

```bash
sudo bash scripts/otro-bytgon.sh --adoptar <contenedor> --dominio a.midominio.com
```

Para el contenedor de antes, **copia** su carpeta con todos sus datos, la arranca en el **mismo puerto** con las actualizaciones
encendidas y deja el contenedor de antes parado, sin borrarlo. Si el nuevo no responde, vuelve a arrancar el de antes y todo sigue
como estaba. Lo que el contenedor de antes recibía por su entorno (claves, ajustes) pasa a su `.env`.

## Si un Bytgon dice que sus actualizaciones están apagadas

Tiene `BYTGON_CLOUD=0` en su `.env` (o en el entorno de su contenedor): con eso no habla con Bytgon Cloud para nada, tampoco para
preguntar por versiones nuevas. Quita esa línea y reinícialo. Desde la 271 el panel lo dice con esas palabras en vez de contestar
«ya está en la última versión».

## Lo que conviene saber

- Dentro del contenedor Bytgon no es administrador de la máquina: no gestiona nginx ni instala paquetes del sistema. Los dominios
  de un Bytgon de más los pone este guion (`--dominio`), no su panel.
- Cada uno ocupa unos 700 MB con sus dependencias; la imagen completa, unos 2 GB (la comparten todos).
- En tu ordenador (instalación local) no hace falta nada de esto: `--dir` y `--puerto` bastan para tener varios.
