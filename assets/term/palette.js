// assets/term/palette.js — v219 · Terminal de Bytgon: los comandos a un clic (la paleta del widget anterior, puesta al día).
// Cada comando se ESCRIBE en la terminal, a la vista. `ask: true` → queda escrito y lo lanzas tú con Enter (los que cambian algo).
// `p: true` → se lanza en la carpeta de Bytgon aunque la sesión esté en otra.
export const PALETTE = [
  { g: 'Bytgon', icon: 'server', items: [
    { l: 'Estado del servicio', c: 'systemctl status bytgon --no-pager -l | head -25', d: 'Activo o no, desde cuándo y sus últimos mensajes.' },
    { l: 'Registro (60 líneas)', c: 'journalctl -u bytgon -n 60 --no-pager', d: 'Lo primero que mirar si algo falla.' },
    { l: 'Registro en directo', c: 'journalctl -u bytgon -f', d: 'El registro según se escribe. Se para con Ctrl+C.' },
    { l: 'Solo errores', c: 'journalctl -u bytgon -p err -n 40 --no-pager', d: 'Los errores del registro de Bytgon.' },
    { l: 'Reiniciar Bytgon', c: 'sudo systemctl restart bytgon', d: 'Reinicia el servidor. Esta terminal sigue viva y se vuelve a conectar sola.', ask: true },
    { l: 'Comprobar api/', c: 'for f in api/*.js; do node --check "$f" || echo "FALLO: $f"; done; echo COMPROBADO', d: 'Sintaxis de todos los manejadores.', p: true },
    { l: 'Comprobar lib/', c: 'for f in lib/*.js; do node --check "$f" || echo "FALLO: $f"; done; echo COMPROBADO', d: 'Sintaxis de todas las bibliotecas.', p: true },
  ] },
  { g: 'Disco', icon: 'database', items: [
    { l: 'Espacio libre', c: 'df -h / && echo && du -sh . 2>/dev/null', d: 'Cuánto disco queda y cuánto ocupa Bytgon.', p: true },
    { l: 'Los 20 archivos más grandes', c: 'find . -path ./node_modules -prune -o -type f -size +10M -printf "%s\\t%p\\n" 2>/dev/null | sort -rn | head -20 | awk \'{printf "%.1f MB\\t%s\\n", $1/1048576, $2}\'', d: 'Lo que más pesa en la carpeta de Bytgon.', p: true },
    { l: 'Registros del sistema', c: 'journalctl --disk-usage', d: 'Cuánto ocupan los registros del sistema.' },
    { l: 'Recortar registros a 100 MB', c: 'sudo journalctl --vacuum-size=100M', d: 'Solo borra registros antiguos.', ask: true },
    { l: 'Limpiar la caché de apt', c: 'sudo apt-get clean && echo "caché de apt limpia"', d: 'Paquetes descargados: se vuelven a bajar si hacen falta.', ask: true },
  ] },
  { g: 'Git', icon: 'git-compare', items: [
    { l: 'Estado', c: 'git status', d: 'Qué hay cambiado sin guardar.', p: true },
    { l: 'Últimos 15 cambios', c: 'git log --oneline -15', d: 'El historial reciente.', p: true },
    { l: 'Resumen de diferencias', c: 'git diff --stat | tail -25', d: 'Líneas cambiadas por archivo.', p: true },
  ] },
  { g: 'Red y Nginx', icon: 'globe', items: [
    { l: 'Puertos abiertos', c: 'ss -tlnp | head -20', d: 'Qué escucha y qué proceso lo usa.' },
    { l: 'Probar nginx', c: 'sudo nginx -t', d: 'Comprueba la configuración sin tocar nada.' },
    { l: 'Recargar nginx', c: 'sudo systemctl reload nginx && echo "nginx recargado"', d: 'Sin cortar conexiones.', ask: true },
    { l: 'Certificados (simulacro)', c: 'sudo certbot renew --dry-run', d: 'Ensayo de renovación, sin cambios reales.' },
    { l: 'Mi IP pública', c: 'curl -s ifconfig.me && echo', d: 'La dirección de este equipo en internet.' },
  ] },
  { g: 'Sistema', icon: 'cpu', items: [
    { l: 'Memoria', c: 'free -h', d: 'Libre y usada.' },
    { l: 'Procesos en directo', c: 'top', d: 'Qué consume ahora mismo. Se sale con q.' },
    { l: 'Los que más CPU usan', c: 'ps aux --sort=-%cpu | head -12', d: 'Una foto de los procesos más activos.' },
    { l: 'Los que más memoria usan', c: 'ps aux --sort=-%mem | head -12', d: 'Una foto de los que más ocupan.' },
    { l: 'Encendido desde', c: 'uptime && who -b', d: 'Cuánto lleva encendido y su carga.' },
  ] },
];
