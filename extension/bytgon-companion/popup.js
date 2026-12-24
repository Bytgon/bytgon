/* Bytgon Companion — la ventana de la extensión — v2.3
 * Aquí se decide lo que solo puede decidir la persona: emparejar, desemparejar y parar. Ya no hay ningún campo
 * para pegar testigos ni claves (la extensión no guarda ninguno). Todo el texto se pinta como texto. */
const $ = (id) => document.getElementById(id);
const sitio = (u) => String(u || '').replace(/^https?:\/\//, '');
const alFondo = (m) => new Promise((ok) => { try { chrome.runtime.sendMessage(m, (r) => { void chrome.runtime.lastError; ok(r || null); }); } catch { ok(null); } });

async function pintar() {
  const c = await alFondo({ type: 'get-config' });
  if (!c) { $('estado').textContent = 'La extensión se está reiniciando. Cierra esta ventana y vuelve a abrirla.'; return; }
  /* tarea en marcha */
  $('tarea').hidden = !c.tarea;
  if (c.tarea) $('tareaQue').textContent = '«' + c.tarea.objetivo + '» · ronda ' + c.tarea.ronda + ' de ' + c.tarea.rondas;
  const t = await alFondo({ type: 'get-task-state' }), q = t && t.task && t.task.question;
  $('duda').hidden = !q;
  if (q) { $('dudaTexto').textContent = q.texto; $('dudaNo').textContent = q.no || 'No'; $('dudaSi').textContent = q.si || 'Sí'; $('dudaNo').onclick = () => contestar(q.id, false); $('dudaSi').onclick = () => contestar(q.id, true); }
  /* petición de emparejado pendiente */
  $('pend').hidden = !c.pendiente;
  if (c.pendiente) { $('pendOrigin').textContent = sitio(c.pendiente.origin); $('pendWas').textContent = c.pendiente.was ? ' (ahora mismo lo está con ' + sitio(c.pendiente.was) + ')' : ''; }
  /* estado: emparejada o no y, desde la 2.3, EL ENLACE: con qué conversación de tu Bytgon habla el Companion, o qué falta y el botón que lo arregla */
  const e = $('estado'), L = c.paired ? (c.enlace || null) : null, bien = !!(L && (L.codigo === 'enlazado' || L.codigo === 'antiguo'));
  if (!c.paired) e.textContent = 'Sin emparejar. Abre el panel de tu Bytgon en una pestaña: te pedirá permiso aquí.';
  else if (L && !bien) e.textContent = 'Emparejada con ' + sitio(c.apiBase) + '. ' + L.titulo + '.';
  else e.textContent = 'Emparejada con ' + sitio(c.apiBase) + '. ' + (c.panelAbierto ? 'Tu panel está abierto: lista para trabajar.' : 'Abre tu panel en una pestaña para que pueda pensar.');
  const le = $('enlaceLinea'), be = $('enlazar');
  if (le) { const x = !L ? '' : (bien ? L.titulo + (L.sub ? ' · ' + L.sub : '') : L.sub); if (le.textContent !== x) le.textContent = x; le.hidden = !x; }
  if (be) { const x = L && !bien ? (L.boton || '') : ''; if (be.textContent !== x) be.textContent = x; be.hidden = !x; }
  $('acciones').hidden = !c.paired;
  if (document.activeElement !== $('maxRounds')) $('maxRounds').value = c.maxRounds;
  /* como la ventana se repinta sola (abajo), lo que la persona tiene entre manos no se le cambia mientras lo toca */
  if (document.activeElement !== $('ritmo')) $('ritmo').value = c.ritmo === 'lento' ? 'lento' : 'normal';
}
async function contestar(id, yes) { await alFondo({ type: 'user-answer', id, yes }); pintar(); }
/* «Guardado» solo si el fondo dice QUÉ ha guardado: antes bastaba con que contestara, y decía «Guardado» sin haber guardado nada */
async function guardar(cfg) { const r = await alFondo({ type: 'set-config', cfg }); const n = r && r.ok && Array.isArray(r.stored) ? r.stored.length : 0; $('guardado').textContent = n ? 'Guardado.' : 'No se pudo guardar.'; setTimeout(() => { $('guardado').textContent = ''; }, 1500); pintar(); }

$('parar').onclick = async () => { $('parar').disabled = true; $('parar').textContent = 'Parando…'; await alFondo({ type: 'cancel-task', why: 'ventana de la extensión' }); $('parar').disabled = false; $('parar').textContent = 'Parar ahora'; pintar(); };
$('pendYes').onclick = async () => { await alFondo({ type: 'pair-accept' }); pintar(); };
$('pendNo').onclick = async () => { await alFondo({ type: 'pair-reject' }); pintar(); };
$('abrir').onclick = () => alFondo({ type: 'open-panel' });
/* EL botón del enlace: hace lo que falte (abrir tu Bytgon al fondo, despertar su pestaña, llevarte a entrar) */
{ const be = $('enlazar'); if (be) be.onclick = async () => { be.disabled = true; await alFondo({ type: 'enlazar' }); be.disabled = false; pintar(); }; }
$('desemparejar').onclick = async () => { await alFondo({ type: 'unpair' }); pintar(); };
$('ritmo').onchange = () => guardar({ ritmo: $('ritmo').value });
$('maxRounds').onchange = () => guardar({ maxRounds: $('maxRounds').value });
/* Esta ventana se pone al día SOLA cuando cambia algo de lo que enseña: el emparejado, la petición pendiente, una tarea que empieza o
   acaba, una pregunta, o que tu panel se presente como «quien habla con el modelo» (pasa un instante DESPUÉS de emparejar: antes se
   quedaba escrito «abre tu panel» con el panel abierto). Todo eso vive en el almacén de la extensión; se repinta como mucho cada 250 ms. */
let _repinta = null;
try { chrome.storage.onChanged.addListener(() => { if (_repinta) return; _repinta = setTimeout(() => { _repinta = null; pintar(); }, 250); }); } catch { /* sin avisos del almacén: se pinta al abrir, como antes */ }
pintar();
/* al abrir la ventana se pone al día el enlace (sin despertar ni abrir nada: eso es cosa del botón); cuando llega, se repinta sola */
alFondo({ type: 'enlace-ahora' }).then(() => pintar());
