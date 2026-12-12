#!/usr/bin/env python3
# lib/tm-host.py — v219 · TERMINAL DE BYTGON: el ANFITRIÓN de una sesión de terminal (una terminal de verdad que no se corta)
# =====================================================================================================================
# Un proceso pequeño (solo la biblioteca estándar de Python) que es el dueño de UNA sesión:
#   · abre una pseudoterminal y lanza dentro el programa (el shell del usuario, o lo que se le pida);
#   · escucha en un socket local (solo para el mismo usuario) y atiende a VARIOS clientes a la vez (el PC y el móvil);
#   · guarda lo último que se ha pintado (un anillo de ~1,5 MB con los cambios de tamaño en su sitio) para que quien se enganche
#     después lo reproduzca TAL CUAL —con su historial, sus colores y su geometría— y siga en directo;
#   · vive fuera del servidor de Bytgon: reiniciar Bytgon, cerrar el navegador o perder la red no cortan lo que esté corriendo.
# No interpreta ni filtra lo que pasa: los bytes del programa llegan intactos al emulador del navegador (xterm.js).
#
# Uso:   tm-host.py <socket> <columnas> <filas> <carpeta> -- <programa> [argumentos…]
#        El lanzador espera a que la sesión esté lista, escribe «ok <pid>» (o «err …») y termina; el anfitrión queda de fondo.
# Tramas (en los dos sentidos): 1 byte de tipo + 4 bytes de longitud (big-endian) + contenido.
#   cliente → anfitrión   A {cols,rows,since}  engancharse (y recibir lo guardado: todo, o solo lo posterior a `since`)
#                         I <bytes>            lo que se teclea          R [cols,rows]   tamaño de la ventana
#                         J <bytes>            respuesta AUTOMÁTICA del emulador a una pregunta del programa (colores, posición del
#                                              cursor, tipo de terminal): solo se acepta la del cliente que manda —el último que tecleó
#                                              o pidió tamaño—, para que con dos aparatos mirando el programa no reciba dos respuestas
#                         S "INT|TERM|HUP|KILL|QUIT"  señal al programa en primer plano   K   cerrar la sesión
#                         Q                    datos de la sesión (responde q y cuelga)
#                         T {lines}            las últimas líneas como TEXTO, sin códigos (responde t y cuelga)
#                         N {to}               cambiar el nombre (mueve el socket; responde n)
#   anfitrión → cliente   H {…}  saludo (reset, first, tamaños, título…)     P <bytes>  preámbulo (modos de terminal al empezar el anillo)
#                         D <bytes>  salida del programa     Z [cols,rows]  cambio de tamaño     E {seq}  fin de lo guardado: ya es directo
#                         X {code}   el programa ha terminado
# =====================================================================================================================
import os, sys, pty, fcntl, termios, struct, signal, json, errno, time, socket, selectors, re, collections

RING_BYTES = int(os.environ.get('BYTGON_TERM_RING', str(1536 * 1024)))
RING_RECS = 30000
CLIENT_Q_MAX = 6 * 1024 * 1024
INPUT_MAX = 8 * 1024 * 1024
TRACKED = (1, 7, 25, 47, 1000, 1002, 1003, 1004, 1005, 1006, 1015, 1047, 1049, 2004)
ALT = (47, 1047, 1049)
RE_MODE = re.compile(rb'\x1b\[\?([0-9;]{1,40})([hl])')
RE_TITLE = re.compile(rb'\x1b\](?:0|2);([^\x07\x1b]{0,300})(?:\x07|\x1b\\)')
RE_OSC = re.compile(rb'\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)')
RE_STRIP = re.compile(r'\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()*+][0-9A-Za-z]|\x1b[@-Z\\-_=>78]')
SIGS = {'INT': signal.SIGINT, 'TERM': signal.SIGTERM, 'HUP': signal.SIGHUP, 'KILL': signal.SIGKILL, 'QUIT': signal.SIGQUIT}

def frame(t, payload=b''):
    return t + struct.pack('>I', len(payload)) + payload
def jframe(t, obj):
    return frame(t, json.dumps(obj, separators=(',', ':')).encode('utf-8'))
def now_ms():
    return int(time.time() * 1000)

class Client:
    __slots__ = ('sock', 'rbuf', 'out', 'attached', 'closing')
    def __init__(self, sock):
        self.sock = sock; self.rbuf = bytearray(); self.out = bytearray(); self.attached = False; self.closing = False

class Host:
    def __init__(self, sock_path, lsock, master, child, cols, rows):
        self.path = sock_path; self.lsock = lsock; self.master = master; self.child = child
        self.cols = cols; self.rows = rows
        self.sel = selectors.DefaultSelector()
        self.clients = {}
        self.ring = collections.deque()        # (tipo, contenido, cambios de modo)
        self.ring_bytes = 0; self.first_seq = 1; self.seq = 0
        self.start_modes = {}; self.start_size = (cols, rows); self.modes = {}
        self.carry = b''; self.title = ''; self.bells = 0; self.last_bell = 0
        self.created = now_ms(); self.last_out = 0; self.last_in = 0
        self.inq = bytearray(); self.master_w = False
        self.exit_code = None; self.done = False; self.kill_at = 0
        self.primary = None                    # el cliente que manda (contesta a las preguntas del programa)

    # ── lo que pinta el programa ──
    def scan(self, data):
        buf = self.carry + data; self.carry = b''
        i = buf.rfind(b'\x1b', max(0, len(buf) - 64))
        if i >= 0:
            tail = buf[i:]; complete = True
            if len(tail) == 1: complete = False
            elif tail[1:2] == b'[': complete = re.match(rb'\x1b\[[0-?]*[ -/]*[@-~]', tail) is not None
            elif tail[1:2] == b']': complete = RE_OSC.match(tail) is not None
            if not complete: self.carry = bytes(tail[:64]); buf = buf[:i]
        changes = []
        for m in RE_MODE.finditer(buf):
            on = m.group(2) == b'h'
            for p in m.group(1).split(b';'):
                try: n = int(p)
                except ValueError: continue
                if n in TRACKED: changes.append((n, on)); self.modes[n] = on
        t = None
        for m in RE_TITLE.finditer(buf): t = m.group(1)
        if t is not None: self.title = t.decode('utf-8', 'replace')[:200]
        if b'\x07' in buf:
            n = RE_OSC.sub(b'', buf).count(b'\x07')
            if n: self.bells += n; self.last_bell = now_ms()
        return changes

    def push(self, kind, payload, changes=()):
        self.ring.append((kind, payload, changes)); self.seq += 1; self.ring_bytes += len(payload)
        while (self.ring_bytes > RING_BYTES or len(self.ring) > RING_RECS) and len(self.ring) > 1:
            k, p, ch = self.ring.popleft(); self.ring_bytes -= len(p); self.first_seq += 1
            for n, on in ch: self.start_modes[n] = on
            if k == b'Z':
                try: c, r = json.loads(p.decode()); self.start_size = (int(c), int(r))
                except Exception: pass
        fr = frame(kind, payload)
        for c in list(self.clients.values()):
            if c.attached: self.send(c, fr)

    def feed(self, data):
        self.last_out = now_ms()
        self.push(b'D', data, tuple(self.scan(data)))

    # ── clientes ──
    def send(self, c, data):
        if c.closing: return
        c.out += data
        if len(c.out) > CLIENT_Q_MAX: self.drop(c); return     # no da abasto: se le suelta y él se vuelve a enganchar con lo que le falte
        self.want(c)
    def want(self, c):
        ev = selectors.EVENT_READ | (selectors.EVENT_WRITE if c.out else 0)
        try: self.sel.modify(c.sock, ev, ('client', c))
        except (KeyError, ValueError, OSError): pass
    def drop(self, c):
        if self.primary is c: self.primary = None
        self.clients.pop(c.sock.fileno(), None)
        try: self.sel.unregister(c.sock)
        except Exception: pass
        try: c.sock.close()
        except Exception: pass
    def close_after_flush(self, c):
        c.closing = False; c.attached = False
        if not c.out: self.drop(c)
        else: c.closing = True; self.want(c)

    def preamble(self):
        out = b'\x1b[0m'
        sm = self.start_modes
        alt = [n for n in ALT if sm.get(n)]
        if alt: out += b'\x1b[?' + str(1049 if 1049 in alt else alt[0]).encode() + b'h'
        for n in TRACKED:
            if n in ALT or n not in sm: continue
            if n in (7, 25):
                if sm[n] is False: out += b'\x1b[?' + str(n).encode() + b'l'
            elif sm[n]: out += b'\x1b[?' + str(n).encode() + b'h'
        return out, bool(alt)

    def is_alt(self):
        return any(self.modes.get(n) for n in ALT)

    def set_size(self, cols, rows, force=False):
        try: cols = max(2, min(500, int(cols))); rows = max(2, min(300, int(rows)))
        except Exception: return
        if (cols, rows) == (self.cols, self.rows) and not force: return
        self.cols, self.rows = cols, rows
        try: fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        except Exception: pass
        self.push(b'Z', json.dumps([cols, rows]).encode())

    def repaint(self):
        # un programa de pantalla completa del que no se guarda cómo pintó todo: se le pide que repinte (dos avisos de tamaño)
        try:
            fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack('HHHH', max(2, self.rows - 1), self.cols, 0, 0))
            fcntl.ioctl(self.master, termios.TIOCSWINSZ, struct.pack('HHHH', self.rows, self.cols, 0, 0))
        except Exception: pass

    def attach(self, c, opt):
        if not isinstance(opt, dict): opt = {}
        if opt.get('cols') and opt.get('rows'): self.set_size(opt['cols'], opt['rows']); self.primary = c
        since = opt.get('since')
        partial = isinstance(since, int) and not isinstance(since, bool) and self.first_seq - 1 <= since <= self.seq
        hello = {'v': 1, 'reset': not partial, 'first': (since + 1) if partial else self.first_seq, 'seq': self.seq, 'cols': self.cols, 'rows': self.rows,
                 'cols0': self.start_size[0], 'rows0': self.start_size[1], 'alt': self.is_alt(), 'title': self.title, 'pid': self.child, 'created': self.created}
        out = bytearray(jframe(b'H', hello)); need_repaint = False
        if partial:
            skip = since - (self.first_seq - 1)
            for i, (k, p, _) in enumerate(self.ring):
                if i >= skip: out += frame(k, p)
        else:
            pre, alt0 = self.preamble(); need_repaint = alt0 and self.is_alt()
            out += frame(b'P', pre)
            for k, p, _ in self.ring: out += frame(k, p)
        out += jframe(b'E', {'seq': self.seq})
        c.attached = True; c.out += out; self.want(c)
        if need_repaint: self.repaint()

    def fg(self):
        info = {'pid': 0, 'name': '', 'cwd': ''}
        try: pg = os.tcgetpgrp(self.master)
        except Exception: pg = 0
        pid = pg or self.child; info['pid'] = pid
        for p in (pid, self.child):
            try:
                if not info['name']:
                    with open('/proc/%d/comm' % p, 'r') as f: info['name'] = f.read().strip()
            except Exception: pass
            try:
                if not info['cwd']: info['cwd'] = os.readlink('/proc/%d/cwd' % p)
            except Exception: pass
        info['shell'] = pid == self.child
        return info

    def info(self):
        return {'ok': True, 'pid': self.child, 'host': os.getpid(), 'created': self.created, 'cols': self.cols, 'rows': self.rows, 'alt': self.is_alt(), 'title': self.title,
                'clients': sum(1 for c in self.clients.values() if c.attached), 'seq': self.seq, 'last_out': self.last_out, 'last_in': self.last_in,
                'bells': self.bells, 'last_bell': self.last_bell, 'fg': self.fg()}

    def text_tail(self, lines=60, max_bytes=96 * 1024):
        chunks = []; size = 0
        for k, p, _ in reversed(self.ring):
            if k != b'D': continue
            chunks.append(p); size += len(p)
            if size >= max_bytes: break
        raw = b''.join(reversed(chunks)).decode('utf-8', 'replace')
        raw = RE_STRIP.sub('', raw).replace('\r\n', '\n')
        out = []
        for line in raw.split('\n'):
            if '\r' in line:
                parts = [x for x in line.split('\r') if x != '']
                line = parts[-1] if parts else ''
            while '\x08' in line:
                i = line.index('\x08'); line = line[:max(0, i - 1)] + line[i + 1:]
            out.append(''.join(ch for ch in line if ch == '\t' or ord(ch) >= 32).rstrip())
        while out and out[-1] == '': out.pop()
        return '\n'.join(out[-max(1, min(2000, int(lines))):])

    def handle(self, c, t, payload):
        if t == b'I':
            if c.attached: self.primary = c
            if len(self.inq) + len(payload) <= INPUT_MAX:
                self.inq += payload; self.last_in = now_ms(); self.want_master()
            return
        if t == b'J':
            if self.primary is None and c.attached: self.primary = c
            if self.primary is c and len(self.inq) + len(payload) <= INPUT_MAX:
                self.inq += payload; self.want_master()
            return
        try: obj = json.loads(payload.decode('utf-8')) if payload else None
        except Exception: obj = None
        if t == b'A': self.attach(c, obj)
        elif t == b'R':
            if isinstance(obj, list) and len(obj) == 2:
                self.set_size(obj[0], obj[1])
                if c.attached: self.primary = c
        elif t == b'S':
            sig = SIGS.get(str(obj or ''))
            if sig:
                try: os.killpg(os.tcgetpgrp(self.master), sig)
                except Exception:
                    try: os.kill(self.child, sig)
                    except Exception: pass
        elif t == b'K': self.kill()
        elif t == b'Q': self.send(c, jframe(b'q', self.info())); self.close_after_flush(c)
        elif t == b'T':
            n = obj.get('lines', 60) if isinstance(obj, dict) else 60
            try: txt = self.text_tail(n)
            except Exception as e: txt = '(no se pudo leer la pantalla: %s)' % e
            i = self.info(); i['text'] = txt
            self.send(c, jframe(b't', i)); self.close_after_flush(c)
        elif t == b'N':
            to = obj.get('to') if isinstance(obj, dict) else None; res = {'ok': False}
            try:
                if to and os.path.dirname(os.path.abspath(to)) == os.path.dirname(os.path.abspath(self.path)) and not os.path.lexists(to):
                    os.rename(self.path, to); self.path = to; res = {'ok': True}
                else: res = {'ok': False, 'error': 'exists'}
            except Exception as e: res = {'ok': False, 'error': str(e)}
            self.send(c, jframe(b'n', res)); self.close_after_flush(c)

    def kill(self):
        if self.kill_at: return
        self.kill_at = time.time() + 1.5
        try: os.killpg(os.tcgetpgrp(self.master), signal.SIGHUP)
        except Exception: pass
        try: os.kill(self.child, signal.SIGHUP)
        except Exception: pass

    def want_master(self):
        w = bool(self.inq)
        if w == self.master_w: return
        self.master_w = w
        try: self.sel.modify(self.master, selectors.EVENT_READ | (selectors.EVENT_WRITE if w else 0), ('pty', None))
        except Exception: pass

    def reap(self):
        if self.exit_code is not None: return True
        try: pid, status = os.waitpid(self.child, os.WNOHANG)
        except ChildProcessError: self.exit_code = 0; return True
        if pid == 0: return False
        if hasattr(os, 'waitstatus_to_exitcode'):
            try: self.exit_code = os.waitstatus_to_exitcode(status)
            except Exception: self.exit_code = 1
        else: self.exit_code = (status >> 8) if os.WIFEXITED(status) else -(status & 0x7f)
        return True

    def run(self, wake_r):
        os.set_blocking(self.master, False)
        self.sel.register(self.master, selectors.EVENT_READ, ('pty', None))
        self.sel.register(self.lsock, selectors.EVENT_READ, ('listen', None))
        self.sel.register(wake_r, selectors.EVENT_READ, ('wake', None))
        pty_open = True
        while True:
            timeout = 0.3 if (self.kill_at or self.exit_code is not None) else 30
            try: events = self.sel.select(timeout)
            except InterruptedError: events = []
            for key, mask in events:
                kind, c = key.data
                if kind == 'wake':
                    try: wake_r.recv(256)
                    except Exception: pass
                elif kind == 'pty':
                    if mask & selectors.EVENT_READ:
                        try: data = os.read(self.master, 65536)
                        except BlockingIOError: data = None
                        except OSError: data = b''
                        if data: self.feed(data)
                        elif data == b'': pty_open = False
                    if (mask & selectors.EVENT_WRITE) and self.inq and pty_open:
                        try: n = os.write(self.master, bytes(self.inq[:65536])); del self.inq[:n]
                        except BlockingIOError: pass
                        except OSError: self.inq.clear()
                        self.want_master()
                elif kind == 'listen':
                    try:
                        s, _ = self.lsock.accept(); s.setblocking(False)
                        cl = Client(s); self.clients[s.fileno()] = cl; self.sel.register(s, selectors.EVENT_READ, ('client', cl))
                    except Exception: pass
                elif kind == 'client':
                    if c.sock.fileno() < 0 or self.clients.get(c.sock.fileno()) is not c: continue
                    if mask & selectors.EVENT_WRITE and c.out:
                        try: n = c.sock.send(bytes(c.out[:262144])); del c.out[:n]
                        except BlockingIOError: pass
                        except OSError: self.drop(c); continue
                        if not c.out and c.closing: self.drop(c); continue
                        self.want(c)
                    if mask & selectors.EVENT_READ:
                        try: data = c.sock.recv(65536)
                        except BlockingIOError: data = None
                        except OSError: data = b''
                        if data == b'': self.drop(c); continue
                        if data:
                            c.rbuf += data
                            while len(c.rbuf) >= 5:
                                ln = struct.unpack('>I', bytes(c.rbuf[1:5]))[0]
                                if ln > INPUT_MAX: self.drop(c); break
                                if len(c.rbuf) < 5 + ln: break
                                t = bytes(c.rbuf[0:1]); payload = bytes(c.rbuf[5:5 + ln]); del c.rbuf[:5 + ln]
                                try: self.handle(c, t, payload)
                                except Exception: pass
                                if self.clients.get(c.sock.fileno() if c.sock.fileno() >= 0 else -1) is not c: break
            if not pty_open or self.reap():
                if not pty_open: self.reap()
                if not self.done: self.finish(pty_open)
                return
            if self.kill_at and time.time() >= self.kill_at:
                try: os.kill(self.child, signal.SIGKILL)
                except Exception: pass
                self.kill_at = time.time() + 5

    def finish(self, pty_open):
        self.done = True
        if pty_open:                                   # lo que quede por pintar
            for _ in range(50):
                try: data = os.read(self.master, 65536)
                except Exception: break
                if not data: break
                self.feed(data)
        try: os.close(self.master)                     # cuelga la línea: lo que siguiera vivo en la sesión recibe HUP
        except Exception: pass
        t0 = time.time()
        while self.exit_code is None and time.time() - t0 < 2:
            if self.reap(): break
            time.sleep(0.05)
        code = self.exit_code if self.exit_code is not None else 0
        fr = jframe(b'X', {'code': code})
        for c in list(self.clients.values()):
            if c.attached: c.out += fr
        try: self.lsock.close()
        except Exception: pass
        try: os.unlink(self.path)
        except Exception: pass
        t0 = time.time()
        while time.time() - t0 < 1.5 and any(c.out for c in self.clients.values()):
            for c in list(self.clients.values()):
                if not c.out: continue
                try: n = c.sock.send(bytes(c.out[:262144])); del c.out[:n]
                except BlockingIOError: pass
                except OSError: c.out.clear()
            time.sleep(0.02)
        for c in list(self.clients.values()):
            try: c.sock.close()
            except Exception: pass

def daemon(sock_path, cols, rows, cwd, cmd, ready_w):
    def say(msg):
        try: os.write(ready_w, (msg + '\n').encode()); os.close(ready_w)
        except Exception: pass
    try:
        d = os.path.dirname(sock_path)
        os.makedirs(d, mode=0o700, exist_ok=True)
        if os.path.lexists(sock_path):
            probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            try: probe.connect(sock_path); probe.close(); say('err exists'); return 3
            except OSError: os.unlink(sock_path)             # un socket muerto de una sesión que ya no existe
        old = os.umask(0o177)
        try:
            lsock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM); lsock.bind(sock_path); lsock.listen(16); lsock.setblocking(False)
        finally: os.umask(old)
        pid, master = pty.fork()
        if pid == 0:
            try: os.chdir(cwd)
            except Exception:
                try: os.chdir(os.environ.get('HOME') or '/')
                except Exception: pass
            os.environ['TERM'] = 'xterm-256color'; os.environ['COLORTERM'] = 'truecolor'
            os.environ.setdefault('LANG', 'C.UTF-8'); os.environ['BYTGON_TERM'] = '1'
            for s in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM, signal.SIGPIPE, signal.SIGCHLD): signal.signal(s, signal.SIG_DFL)
            try: os.execvp(cmd[0], cmd)
            except Exception as e:
                os.write(2, ('no se pudo lanzar %s: %s\r\n' % (cmd[0], e)).encode()); os._exit(127)
        fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        host = Host(sock_path, lsock, master, pid, cols, rows)
        wake_r, wake_w = socket.socketpair(); wake_r.setblocking(False); wake_w.setblocking(False)
        try: signal.set_wakeup_fd(wake_w.fileno(), warn_on_full_buffer=False)
        except TypeError: signal.set_wakeup_fd(wake_w.fileno())
        signal.signal(signal.SIGCHLD, lambda *_: None)
        signal.signal(signal.SIGTERM, lambda *_: host.kill())
        signal.signal(signal.SIGHUP, signal.SIG_IGN); signal.signal(signal.SIGPIPE, signal.SIG_IGN); signal.signal(signal.SIGINT, signal.SIG_IGN)
        say('ok %d' % pid)
    except Exception as e:
        say('err %s' % e); return 1
    try: host.run(wake_r)
    except Exception as e:
        try:
            with open(sock_path + '.error', 'w') as f: f.write('%s %r\n' % (time.strftime('%Y-%m-%dT%H:%M:%S'), e))
        except Exception: pass
        try: os.unlink(sock_path)
        except Exception: pass
        return 1
    return 0

def main():
    try:
        sock_path = os.path.abspath(sys.argv[1]); cols = max(2, min(500, int(sys.argv[2]))); rows = max(2, min(300, int(sys.argv[3]))); cwd = sys.argv[4]
        sep = sys.argv.index('--'); cmd = sys.argv[sep + 1:]
        if not cmd: raise ValueError('sin programa')
        if len(sock_path.encode()) > 100: raise ValueError('la ruta del socket es demasiado larga')
    except Exception as e:
        sys.stderr.write('uso: tm-host.py <socket> <columnas> <filas> <carpeta> -- <programa> [argumentos…] (%s)\n' % e); return 2
    r, w = os.pipe()
    pid = os.fork()
    if pid == 0:                                   # primer hijo: sesión nueva y segundo salto → el anfitrión no cuelga de nadie
        os.close(r); os.setsid()
        if os.fork() != 0: os._exit(0)
        nul = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2): os.dup2(nul, fd)
        if nul > 2: os.close(nul)
        try:
            maxfd = 256
            for fd in range(3, maxfd):
                if fd != w:
                    try: os.close(fd)
                    except OSError: pass
        except Exception: pass
        code = daemon(sock_path, cols, rows, cwd, cmd, w)
        os._exit(code)
    os.close(w)
    try: os.waitpid(pid, 0)
    except Exception: pass
    msg = b''
    while True:
        try: chunk = os.read(r, 256)
        except OSError: break
        if not chunk: break
        msg += chunk
    line = msg.decode('utf-8', 'replace').strip()
    sys.stdout.write((line or 'err sin respuesta del anfitrión') + '\n'); sys.stdout.flush()
    return 0 if line.startswith('ok') else 1

if __name__ == '__main__':
    sys.exit(main())
