// lib/mm-text.js — 🐲 Bytgon · v205 «Memoria 2» · ANÁLISIS DE TEXTO (español + inglés, sin dependencias, sin red)
// =====================================================================================================================
// Todo lo que la memoria necesita saber de un texto, en un solo sitio y con las mismas reglas en el servidor, en el hilo
// del índice y en las pruebas:
//   · normalizar (minúsculas, sin acentos) y trocear en palabras conservando lo que es una sola cosa («ai.bytgon.com»,
//     «claude-fable-5-2», «v204», «3d»);
//   · separar la PROSA (lo que una persona escribe o lee) del RUIDO de programación que la acompaña en un chat: bloques
//     de código, comandos, rutas, URLs, JSON, identificadores, hashes. Las «ideas» de una conversación salen de la prosa;
//   · palabras vacías amplias (artículos, pronombres, verbos y adjetivos de uso general con sus conjugaciones, muletillas
//     de chat) para que una red de ideas enseñe temas y nombres, no «hacer», «también» o «gracias»;
//   · raíces ligeras para emparejar «tarea/tareas», «publicar/publicado/publicación», «file/files» sin un diccionario;
//   · [[enlaces]], #etiquetas y cabecera YAML de las notas; fragmentos con las coincidencias marcadas; consultas con
//     operadores («frase exacta», -excluir, tipo:nota, rol:usuario, desde:2026-10, #etiqueta).
// Funciones puras. Nada aquí lee disco ni llama a nadie.
// =====================================================================================================================

export const TEXT_BUILD = 205;

/* ───────────── normalización ───────────── */
const RE_MARKS = /[̀-ͯ]/g;
/** minúsculas y sin acentos (la ñ se conserva: «año» ≠ «ano») */
export function norm(s) {
  s = String(s == null ? '' : s).toLowerCase();
  if (!/[^\x00-\x7f]/.test(s)) return s;
  return s.replace(/ñ/g, '\u0001').normalize('NFD').replace(RE_MARKS, '').replace(/\u0001/g, 'ñ');
}
export const deaccent = (s) => { s = String(s == null ? '' : s); if (!/[^\x00-\x7f]/.test(s)) return s; return s.replace(/ñ/g, '\u0001').replace(/Ñ/g, '\u0002').normalize('NFD').replace(RE_MARKS, '').replace(/\u0001/g, 'ñ').replace(/\u0002/g, 'Ñ'); };

/* ───────────── palabras vacías ───────────── */
const W = (s) => s.split(/\s+/).filter(Boolean);
/* funcionales del español (ya sin acentos) */
const ES_FUNC = W(`a al algo alguien algun alguna algunas alguno algunos alla alli ambos ante antes apenas aquel aquella aquellas aquello aquellos aqui asi aun aunque bajo bastante bien cada casi como con conmigo contigo contra cual cuales cualquier cualquiera cuando cuanta cuantas cuanto cuantos de del demas demasiado dentro desde donde durante e el ella ellas ello ellos en encima entonces entre era eramos eran eras eres es esa esas ese eso esos esta estaba estaban estabamos estabas estad estada estadas estado estados estais estamos estan estando estar estara estaran estaras estare estareis estaremos estaria estarian estarias estas este esten estes esto estos estoy estuve estuviera estuvieran estuvieron estuviese estuvimos estuviste estuvo etc fue fuera fueran fueron fuese fuesen fui fuimos fuiste ha habeis haber habia habian habias habida habidas habido habidos habiendo habra habran habras habre habremos habria habrian habrias han has hasta hay haya hayan hayas he hemos hube hubiera hubieran hubieron hubiese hubimos hubiste hubo incluso jamas la las le les lo los luego mas me mediante menos mi mia mias mientras mio mios mis misma mismas mismo mismos mucha muchas mucho muchos muy nada nadie ni ningun ninguna ningunas ninguno ningunos no nos nosotras nosotros nuestra nuestras nuestro nuestros nunca o os otra otras otro otros para pero poca pocas poco pocos por porque pues que quien quienes quiza quizas se sea seais seamos sean seas segun ser sera seran seras sere seremos seria serian serias si sido siempre siendo sin sino sobre sois solamente solo somos son soy su sus suya suyas suyo suyos tal tales tambien tampoco tan tanta tantas tanto tantos te ti tiene tienen tienes toda todas todavia todo todos tras tu tus tuya tuyas tuyo tuyos u un una unas uno unos usted ustedes va vais vamos van vas vaya vayan vayas voy vosotras vosotros vuestra vuestras vuestro vuestros y ya yo
 ademas ahi ahora ahorita acaso adelante afuera abajo arriba atras cerca lejos delante detras despues enseguida pronto tarde temprano ayer hoy mañana anoche anteayer todavia aun apenas acerca alrededor junto frente gracias hola adios buenas buenos dias noches tardes saludos vale okay ok oki okey porfa porfavor favor perdon disculpa claro genial perfecto exacto exactamente correcto cierto verdad obvio obviamente simplemente basicamente realmente solamente unicamente justamente precisamente practicamente totalmente completamente directamente actualmente finalmente normalmente generalmente especialmente principalmente posiblemente probablemente seguramente igualmente tambien cuanto cuan pues bueno entonces osea sea ejemplo ej etc dicho dicha dichos dichas respecto traves mediante segun vez veces cosa cosas algo tipo tipos forma formas manera maneras modo modos parte partes lado lados caso casos tema temas punto puntos momento momentos lugar lugares rato dia semana mes año años hora horas minuto minutos segundo segundos primer primera primero primeros primeras segundo segunda tercer tercero tercera ultimo ultima ultimos ultimas siguiente siguientes anterior anteriores proximo proxima proximos proximas nuevo nueva nuevos nuevas viejo vieja antiguo antigua mismo propia propio propias propios cierta cierto ciertas ciertos varias varios diversos diversas distintos distintas diferente diferentes igual iguales similar similares mayor mayores menor menores mejor mejores peor peores gran grande grandes pequeño pequeña pequeños pequeñas alto alta altos altas bajo baja bajos bajas largo larga largos largas corto corta cortos cortas buen buena bueno buenas buenos mal mala malo malas malos facil faciles dificil dificiles simple simples sencillo sencilla rapido rapida rapidos rapidas lento lenta posible posibles imposible necesario necesaria necesarios necesarias importante importantes principal principales general generales total totales completo completa completos completas entero entera unico unica unicos unicas real reales actual actuales normal normales seguro segura seguros seguras claro clara claros claras listo lista listos listas pendiente pendientes maximo maxima maximos maximas minimo minima minimos minimas optimo optima optimos optimas perfecta perfectos perfectas correcta correctos correctas doble dobles medio media medios medias uno dos tres cuatro cinco seis siete ocho nueve diez cien mil millon millones primeramente
 cero sola solas solos final finales fondo limpio limpia limpios limpias vacio vacia vacios vacias lleno llena libre libres fijo fija fijos fijas directo directa directos directas exacto exacta concreto concreta concretos concretas literal literales original originales distinto distinta junto junta juntos juntas aparte ambas resto demas quiza tal cual segun pleno plena amplio amplia breve breves extra enorme enormes leve leves grave graves unas alguna cuyo cuya cuyos cuyas ello aquello`);
/* verbos de uso general: se conjugan abajo y todas sus formas son vacías */
const ES_VERBS_AR = W('hablar llegar pasar quedar llevar dejar encontrar llamar pensar tomar tratar mirar contar empezar esperar buscar entrar trabajar terminar necesitar resultar acabar lograr explicar preguntar tocar intentar usar utilizar gustar ayudar funcionar faltar aplicar mostrar enseñar comprobar revisar probar quitar poner colocar guardar cambiar mandar enviar avisar comentar indicar mencionar notar observar recordar olvidar continuar avanzar comenzar iniciar arreglar mejorar optimizar asegurar confirmar verificar acordar agregar añadir sacar pegar copiar borrar eliminar cargar tardar bastar sobrar costar andar estar dar realizar considerar aceptar apuntar anotar generar crear ejecutar completar identificar analizar retomar lanzar detectar confirmar terminar procesar manejar gestionar tocar pulsar informar asegurar interrumpir');
const ES_VERBS_ER = W('deber parecer creer conocer entender perder aparecer mantener resolver suceder comprender aprender responder depender correr meter ofrecer leer caer traer suponer valer caber devolver contener obtener');
const ES_VERBS_IR = W('vivir sentir ocurrir pedir recibir permitir conseguir servir seguir existir escribir decidir cumplir abrir subir salir venir sugerir referir incluir añadir repetir elegir corregir producir emitir definir cubrir');
const ES_IRREG = W(`hago haces hace hacemos haceis hacen hice hiciste hizo hicimos hicieron haga hagas hagamos hagan hare haras hara haremos haran haria harias harian hecho hecha hechos hechas haciendo haz hacer hacerlo hacerla hacerse
 puedo puedes puede podemos podeis pueden pude pudiste pudo pudimos pudieron pueda puedas podamos puedan podre podras podra podremos podran podria podrias podriamos podrian podido pudiendo poder
 digo dices dice decimos decis dicen dije dijiste dijo dijimos dijeron diga digas digamos digan dire diras dira diremos diran diria dirias dirian dicho diciendo di decir dime dile decirle decirte
 voy vas va vamos vais van iba ibas ibamos iban ire iras ira iremos iran iria irias irian ido yendo ir ve vete vamonos
 veo ves ve vemos veis ven vi viste vio vimos vieron vea veas veamos vean vere veras vera veremos veran veria visto vista vistos vistas viendo ver verlo verla
 doy das da damos dais dan di diste dio dimos dieron de des demos den dare daras dara daremos daran daria dado dada dados dadas dando dar dame dale darle darme
 se sabes sabe sabemos sabeis saben supe supiste supo supimos supieron sepa sepas sepamos sepan sabre sabras sabra sabremos sabran sabria sabido sabiendo saber
 quiero quieres quiere queremos quereis quieren quise quisiste quiso quisimos quisieron quiera quieras queramos quieran querre querras querra querremos querran querria querrias querriamos querrian querido queriendo querer
 pongo pones pone ponemos poneis ponen puse pusiste puso pusimos pusieron ponga pongas pongamos pongan pondre pondras pondra pondremos pondran pondria puesto puesta puestos puestas poniendo pon ponlo ponme
 vengo vienes viene venimos venis vienen vine viniste vino vinimos vinieron venga vengas vengamos vengan vendre vendras vendra vendremos vendran vendria venido viniendo ven
 tengo tienes tiene tenemos teneis tienen tuve tuviste tuvo tuvimos tuvieron tenga tengas tengamos tengan tendre tendras tendra tendremos tendran tendria tendrias tendriamos tendrian tenido teniendo ten tener tenia tenias teniamos tenian
 salgo sales sale salimos salen sali salio salieron salga salgas salgan saldre saldra saldran saldria salido saliendo sal
 sigo sigues sigue seguimos siguen segui siguio siguieron siga sigas sigamos sigan seguire seguira seguiran seguiria seguido siguiendo
 pido pides pide pedimos piden pedi pidio pidieron pida pidas pidamos pidan pedire pedira pediran pediria pedido pidiendo
 traigo traes trae traemos traen traje trajo trajeron traiga traigas traigan traido trayendo
 vuelvo vuelves vuelve volvemos vuelven volvi volvio volvieron vuelva vuelvas vuelvan volvere volvera volveran volveria vuelto volviendo volver
 pienso piensas piensa piensan piense pienses piensen
 encuentro encuentras encuentra encuentran encuentre encuentres encuentren
 cuento cuentas cuenta cuentan cuente cuentes cuenten
 empiezo empiezas empieza empiezan empiece empieces empiecen comienzo comienzas comienza comienzan comience comiencen
 siento sientes siente sienten sienta sientas sientan sintio sintieron sintiendo
 entiendo entiendes entiende entienden entienda entiendas entiendan
 pierdo pierdes pierde pierden pierda pierdas pierdan
 muestro muestras muestra muestran muestre muestres muestren
 pruebo pruebas prueba prueban pruebe pruebes prueben compruebo compruebas comprueba comprueban compruebe compruebes comprueben
 recuerdo recuerdas recuerda recuerdan recuerde recuerdes recuerden acuerdate acuerdo acuerdas acuerda acuerdan acuerde
 resuelvo resuelves resuelve resuelven resuelva resuelvas resuelvan resuelto
 consigo consigues consigue consiguen consiga consigas consigan consiguio consiguieron consiguiendo
 sirvo sirves sirve sirven sirva sirvas sirvan sirvio sirvieron sirviendo
 conozco conozca conozcas conozcan parezco parezca parezcan ofrezco ofrezca aparezco aparezca aparezcan
 creo crees cree creemos creen crei creyo creyeron crea creas creamos crean creido creyendo
 leo lees lee leemos leen lei leyo leyeron lea leas leamos lean leido leyendo
 caigo caes cae caemos caen cai cayo cayeron caiga caigas caigan caido cayendo
 elijo eliges elige elegimos eligen elija elijas elijan eligio eligieron eligiendo
 corrijo corriges corrige corrigen corrija corrijas corrijan corrigio corrigieron corrigiendo
 sugiero sugieres sugiere sugieren sugiera sugieras sugieran sugirio sugirieron sugiriendo
 repito repites repite repiten repita repitas repitan repitio repitieron repitiendo
 incluyo incluyes incluye incluyen incluya incluyas incluyan incluyo incluyeron incluyendo
 produzco produces produce producen produzca produjo produjeron
 abierto abierta abiertos abiertas escrito escrita escritos escritas roto rota puesto visto dicho hecho vuelto resuelto
 supongo supones supone suponen suponga supongas supuesto valgo vale valen valga valgan valio cabe caben quepa
 estare dare prefiero prefieres prefiere preferimos prefieren prefiera prefieras prefieran preferido prefiriendo preferir preferiria hacia devuelve devuelves devuelven devuelva devuelvan devuelto devuelta contiene contienen obtiene obtienen obtuvo`);
/* inglés: funcionales + verbos y adjetivos generales + conversación */
const EN_STOP = W(`a about above across after again against ago all almost alone along already also although always am among an and another any anybody anyone anything anyway anywhere are aren't around as at away back be became because become becomes been before behind being below beside besides between beyond both but by came can can't cannot come comes could couldn't did didn't do does doesn't doing don't done down during each either else enough etc even ever every everybody everyone everything everywhere few for from further get gets getting give given gives go goes going gone got gotten had hadn't has hasn't have haven't having he he'd he'll he's her here here's hers herself him himself his how however i i'd i'll i'm i've if in indeed instead into is isn't it it's its itself just keep keeps kept know known knows last least less let let's like likely made make makes making many may maybe me might mine more most much must my myself near need needed needs neither never next no nobody none nor not nothing now nowhere of off often on once one ones only onto or other others otherwise ought our ours ourselves out over own per perhaps please put quite rather really said same saw say says see seem seemed seems seen several shall she she'd she'll she's should shouldn't since so some somebody someone something sometimes somewhere still such take taken takes than thank thanks that that's the their theirs them themselves then there there's therefore these they they'd they'll they're they've thing things think this those though through throughout thus to together too took toward towards try trying under unless until up upon us use used uses using usually very via want wanted wants was wasn't way ways we we'd we'll we're we've well went were weren't what what's whatever when whenever where wherever whether which while who who's whoever whole whom whose why will with within without won't would wouldn't yes yet you you'd you'll you're you've your yours yourself yourselves
 able actually add added adding allow allows already always another ask asked available bad based basically best better big bit both call called calls case cases certain change changed changes check checked clear clearly correct currently different directly done easy either end ensure entire exactly example examples fine first following found full fully general good great happen happened happens hello help helps hi high important include included includes including instead issue issues kind large later left less little long look looking looks lot low main mean means might new nice note number okay ok old once part parts point possible probably problem problems provide provided provides quickly ready real really reason right second set sets several short show showed shown shows similar simple simply small something sorry specific start started starts step steps sure tell them then thing three time times today tomorrow top total true two type types understand various want work worked working works wrong year years yesterday zero one two three four five six seven eight nine ten`);
/* muletillas de un chat con un agente y ruido de formato */
const CHAT_NOISE = W(`hola holaa buenas gracias muchas muchisimas porfa please thanks ok okay vale venga dale listo perfecto genial adelante animo confio bendiciones amor saludos abrazo jaja jajaja jeje xd emm umm eh ah oh uf wow hey
 agente asistente usuario user assistant system tool mensaje mensajes message messages respuesta respuestas pregunta preguntas conversacion conversaciones chat prompt prompts
 http https www com org net html htm php json xml yaml yml csv txt pdf png jpg jpeg gif svg mp3 mp4 webp js mjs cjs ts tsx jsx css scss md sh py rb go rs
 null undefined true false nan none nil todo fixme
 mb gb kb tb ms px fps kbps mbps hz khz usd eur min seg hrs`);
/* palabras clave de lenguajes y relleno de código (para la clase «código») */
export const CODE_STOP = new Set(W(`abstract any arguments array as assert async await bool boolean break byte case catch char class const constructor continue debugger declare def default defer del delete dict do done double echo elif else end enum err error esac eval except export extends extern false fi final finally float fn for foreach from func function get global goto if implements import in include init instanceof int interface is isinstance lambda len let list local long map match module mut namespace new next nil none not null number object of or package pass print println private protected pub public raise range readonly require return self set short static str string struct super switch then this throw throws true try tuple type typeof undefined union unless unsigned until use using val var void volatile when where while with yield
 div span img href src alt rel http https www com org net body head html style script link meta title section article header footer main nav button input label form table thead tbody tr td th ul ol li br hr px em rem vh vw rgba rgb hsl var calc auto none block inline flex grid absolute relative fixed static hidden visible solid dashed center left right top bottom width height margin padding border color background font size weight display position overflow cursor pointer opacity transform transition animation important hover active focus before after
 args argv arr buf cfg cmd ctx cur dst env evt fmt idx img len lib max min msg num obj opt opts out param params pos prev ptr ref req res ret src str tmp txt url val vals foo bar baz data info item items key keys name names node nodes path paths value values index count total result results response request callback handler config options settings utils util test tests spec mock`));

function conjugate(inf) {
  const out = [inf]; const stem = inf.slice(0, -2); const k = inf.slice(-2);
  const add = (...ends) => { for (const e of ends) out.push(stem + e); };
  if (k === 'ar') add('o', 'as', 'a', 'amos', 'ais', 'an', 'e', 'es', 'emos', 'eis', 'en', 'aste', 'amos', 'aron', 'aba', 'abas', 'abamos', 'aban', 'are', 'aras', 'ara', 'aremos', 'aran', 'aria', 'arias', 'ariamos', 'arian', 'ado', 'ada', 'ados', 'adas', 'ando', 'ase', 'asen', 'alo', 'ala', 'ame', 'arlo', 'arla', 'arlos', 'arlas', 'arme', 'arte', 'arse', 'arle', 'andolo', 'andose');
  else { add('o', 'es', 'e', 'emos', 'en', 'a', 'as', 'amos', 'an', 'i', 'iste', 'io', 'imos', 'ieron', 'ia', 'ias', 'iamos', 'ian', 'iendo', 'ido', 'ida', 'idos', 'idas', 'iera', 'ieran', 'iese', 'erlo', 'erla', 'erse', 'erme', 'irlo', 'irla', 'irse', 'irme'); const f = inf; out.push(f + 'e', f + 'as', f + 'a', f + 'emos', f + 'an', f + 'ia', f + 'ias', f + 'iamos', f + 'ian'); if (k === 'ir') add('is'); else add('eis'); }
  return out;
}
const STOP = new Set();
for (const w of [...ES_FUNC, ...ES_IRREG, ...EN_STOP, ...CHAT_NOISE]) STOP.add(norm(w));
for (const v of [...ES_VERBS_AR, ...ES_VERBS_ER, ...ES_VERBS_IR]) for (const f of conjugate(v)) STOP.add(f);
/* verbos de dominio que SÍ son ideas aunque su infinitivo se parezca a uno general */
STOP.add('asique'); STOP.add('osea'); STOP.add('porfa'); STOP.add('okey');
for (const keep of ['crea', 'cuenta', 'cuentas', 'prueba', 'pruebas', 'muestra', 'muestras', 'entrada', 'entradas', 'salida', 'salidas', 'llamada', 'llamadas', 'llegada', 'resultado', 'resultados', 'cambio', 'cambios', 'carga', 'cargas', 'guardado', 'copia', 'copias', 'mejora', 'mejoras', 'ayuda', 'busqueda', 'busquedas', 'aviso', 'avisos', 'recuerdo', 'recuerdos', 'nota', 'notas', 'trabajo', 'trabajos', 'uso', 'usos', 'vista', 'vistas', 'escrito', 'pedido', 'pedidos', 'contenido', 'contenidos', 'sentido', 'estado', 'estados', 'dato', 'datos', 'puesto', 'puestos', 'hecho', 'hechos', 'dicho', 'creador', 'creacion', 'generacion', 'inicio', 'envio', 'envios', 'acuerdo', 'acuerdos', 'arreglo', 'arreglos', 'comentario', 'comentarios', 'respuesta', 'respuestas', 'pregunta', 'preguntas', 'error', 'errores', 'valor', 'valores', 'cuenta']) STOP.delete(keep);
export const STOPWORDS = STOP;
/* Sustantivos de relleno de cualquier conversación técnica: NO son palabras vacías (se buscan y ayudan a evocar), pero
   en una red de ideas solo hacen bulto. El usuario puede pedir verlos. */
const GENERIC = new Set(W(`archivo archivos carpeta carpetas error errores problema problemas resultado resultados respuesta respuestas estado estados comando comandos codigo codigos texto textos dato datos prueba pruebas pagina paginas linea lineas boton botones ruta rutas servicio servicios resumen resumenes cuenta cuentas verificacion verificaciones detalle detalles cambio cambios fallo fallos falla fallas hecho hechos opcion opciones funcion funciones nombre nombres lista listas numero numeros valor valores contenido contenidos ejemplo ejemplos pregunta preguntas informacion proceso procesos paso pasos bloque bloques nota notas trabajo trabajos uso usos vista vistas entrada entradas salida salidas llamada llamadas copia copias mejora mejoras ayuda aviso avisos busqueda busquedas carga cargas inicio envio envios arreglo arreglos comentario comentarios acuerdo acuerdos pedido pedidos sentido creacion generacion muestra muestras sesion sesiones version versiones tiempo tiempos solucion soluciones causa causas motivo motivos razon razones idea ideas duda dudas cantidad cantidades tamaño tamaños limite limites clave claves campo campos seccion secciones apartado apartados elemento elementos objeto objetos tabla tablas fila filas columna columnas pantalla pantallas ventana ventanas pestaña pestañas enlace enlaces titulo titulos descripcion descripciones fecha fechas formato formatos origen destino fuente fuentes referencia referencias registro registros log logs nivel niveles orden ordenes grupo grupos conjunto serie series puesto puestos recuerdo recuerdos escrito dicho creador accion acciones cosa objetivo objetivos peticion peticiones tarea tareas herramienta herramientas mensaje mensajes sistema sistemas servidor servidores usuario usuarios final medida medidas manera hilo hilos ronda rondas resto intento intentos entrega entregas revision revisiones aqui abajo arriba
 file files folder folders problem result results response responses state states status command commands code text data test tests page pages line lines button buttons path paths service services summary account accounts detail details change changes failure failures option options function functions name names list lists number numbers value values content contents example examples question questions info information process step steps block blocks note notes work view views input output call calls copy help search load start version versions time solution cause reason idea ideas size limit limits key keys field fields section sections item items object objects table tables row rows column columns screen window windows tab tabs link links title description date format source sources reference log logs record records level order group set case type types task tasks tool tools message messages system server user users`).map(norm));
export const isGeneric = (n) => GENERIC.has(n);
export { GENERIC };
/* verbo + pronombre pegado («decirme», «asegúrate», «hazlo»): vacío si lo es el verbo */
const RE_ENCL = /(?:melo|mela|telo|tela|selo|sela|noslo|nos|les|los|las|me|te|se|lo|la|le)$/;
function stopLike(n) { if (STOP.has(n)) return true; if (n.length > 8 && n.endsWith('mente')) return true;   /* adverbios: «correctamente», «absolutamente» */ if (n.length >= 5) { const m = RE_ENCL.exec(n); if (m) { const base = n.slice(0, -m[0].length); if (base.length >= 3 && STOP.has(base)) return true; } } return false; }
export const isStop = (n) => STOP.has(n);

/* ───────────── raíces ligeras ───────────── */
const Z_PLURALS = new Map(W('veces:vez luces:luz voces:voz paces:paz capaces:capaz felices:feliz raices:raiz lapices:lapiz actrices:actriz jueces:juez peces:pez narices:nariz cruces:cruz eficaces:eficaz veloces:veloz audaces:audaz matices:matiz aprendices:aprendiz altavoces:altavoz portavoces:portavoz interfaces:interfaz directrices:directriz matrices:matriz').map((p) => p.split(':')));
/**
 * Candidatas a singular de una palabra en plural, de la más probable a la menos («redes» → red, rede; «services» →
 * service; «veces» → vez). Quien tenga el vocabulario (el índice) elige la que EXISTE: así no se inventan palabras.
 */
export function singularCandidates(n) {
  if (n.length < 4 || !n.endsWith('s') || n.endsWith('ss')) return [];
  const z = Z_PLURALS.get(n); if (z) return [z];
  const out = [];
  if (n.endsWith('ies') && n.length > 5) out.push(n.slice(0, -3) + 'y');
  if (/[^aeiou]es$/.test(n) && n.length > 4) { out.push(n.slice(0, -2)); if (n.endsWith('ces')) out.push(n.slice(0, -3) + 'z'); }
  out.push(n.slice(0, -1));
  return out;
}
/**
 * Forma singular para AGRUPAR variantes de una misma idea. Con `has` (¿existe esta palabra en el vocabulario?) solo
 * agrupa cuando el singular se ha visto de verdad; sin él aplica la única regla segura (vocal + s: «tareas» → «tarea»).
 */
export function singular(n, has = null) {
  if (n.length < 4 || !n.endsWith('s') || n.endsWith('ss')) return n;
  if (has) { for (const c of singularCandidates(n)) if (c.length >= 3 && has(c)) return c; return n; }
  const z = Z_PLURALS.get(n); if (z) return z;
  if (n.length >= 5 && /[ao]s$/.test(n)) return n.slice(0, -1);
  return n;
}
/** raíz para EMPAREJAR en la búsqueda (más agresiva que `singular`): plural, vocal final y truncado a 6. */
export function stem(n) {
  if (n.length <= 3) return n;
  let s = n;
  if (s.endsWith('s') && s.length > 3 && !s.endsWith('ss')) { s = /[^aeiou]es$/.test(s) && s.length > 4 ? s.slice(0, -2) : s.slice(0, -1); }
  if (s.length > 3 && /[aeo]$/.test(s)) s = s.slice(0, -1);
  if (s.length > 6) s = s.slice(0, 6);
  return s.length >= 3 ? s : n.slice(0, 3);
}

/* ───────────── separar prosa de ruido ───────────── */
const RE_FENCE = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g;
const RE_INLINE = /`[^`\n]{1,400}`/g;
const RE_URL = /\b(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'`)\]]+/gi;
const RE_EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g;
const RE_PATH = /(?:^|[\s("'=:])(?:~|\.{1,2})?\/(?:[\w.@%+-]+\/)*[\w.@%+-]*|(?:^|[\s("'=:])(?:[\w.@-]+\/){2,}[\w.@-]*|\b[A-Za-z]:\\[^\s]*/g;
const RE_TAGS = /<\/?[a-zA-Z][^>\n]{0,300}>/g;
const RE_HEXISH = /\b(?:0x)?[0-9a-f]{12,}\b|\b[A-Za-z0-9+/_-]{28,}={0,2}\b/g;
const RE_SNAKE = /[\p{L}\p{N}]*_[\p{L}\p{N}_]*/gu;
const RE_ASSIGN = /\b[A-Z][A-Z0-9_]{2,}=\S*/g;
const RE_FLAG = /(^|\s)--?[a-zA-Z][\w-]*(?:=\S+)?/g;
const RE_MD_IMG = /!\[[^\]]*\]\([^)]*\)/g;
const RE_MD_LINK = /\[([^\]]{1,200})\]\([^)]{1,600}\)/g;
/** ¿la línea es código, un comando, JSON, una traza…? (no prosa) */
export function isCodeLine(line) {
  const l = line.trim(); if (l.length < 3) return false;
  if (/^[$#>]\s*[a-z][\w.-]*\s+-{1,2}\w/.test(l)) return true;                                      /* comando con opciones */
  if ((l.match(RE_FLAG) || []).length >= 2 || /\b[A-Z][A-Z0-9_]{2,}=\S/.test(l)) return true;        /* --opcion --otra · VAR=valor */
  if (/^(sudo|cd|ls|cat|grep|sed|awk|curl|wget|npm|npx|node|git|ssh|scp|rsync|chmod|chown|mkdir|rm|cp|mv|tar|systemctl|journalctl|docker|pip|python3?|apt|echo|export|kill|ps|df|du|find|tail|head)\s+\S/.test(l) && !/[.!?]$/.test(l)) return true;
  if (/^[\[{].*[:,].*[\]}],?$/.test(l) || /^"[\w$-]+"\s*:\s*/.test(l)) return true;                  /* JSON */
  if (/^(const|let|var|function|import|export|return|if|for|while|class|async|await|def|from|print|public|private|try|catch|throw|new|else|switch|case)\b.*[;{}()=]/.test(l)) return true;
  if (/^\s*at\s+[\w$.<>]+\s*\(.*:\d+:\d+\)/.test(l) || /^\s*File ".*", line \d+/.test(l)) return true; /* trazas */
  if (/[;{}]\s*$/.test(l) && /[=()]/.test(l)) return true;
  if (/^[|+][-:| +]{3,}$/.test(l)) return true;                                                      /* separador de tabla */
  const letters = (l.match(/[\p{L}]/gu) || []).length; const sym = (l.match(/[{}()\[\];=<>|&$\\*^~`]/g) || []).length;
  if (l.length >= 12 && (sym / l.length > 0.16 || letters / l.length < 0.45)) return true;
  return false;
}
/**
 * Devuelve SOLO la prosa de un texto de chat o documento: sin bloques de código, comandos, rutas, URLs, etiquetas, JSON.
 * `keepHosts` deja el dominio de las URLs («ai.bytgon.com») porque es una idea; el resto de la URL no lo es.
 */
export function prose(text, { keepHosts = true } = {}) {
  let t = String(text == null ? '' : text);
  if (t.length > 400000) t = t.slice(0, 400000);
  t = t.replace(RE_FENCE, '\n').replace(RE_MD_IMG, ' ').replace(RE_MD_LINK, '$1 ');
  t = t.replace(RE_URL, (u) => { if (!keepHosts) return ' '; const m = /^(?:[a-z]+:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(u); return m && !/^\d+(\.\d+)+$/.test(m[1]) ? ' ' + m[1] + ' ' : ' '; });
  t = t.replace(RE_EMAIL, ' ').replace(RE_INLINE, ' ').replace(RE_TAGS, ' ').replace(RE_PATH, ' ').replace(RE_HEXISH, ' ').replace(RE_ASSIGN, ' ').replace(RE_SNAKE, ' ');
  if (t.indexOf('\n') >= 0) t = t.split('\n').filter((l) => !isCodeLine(l)).join('\n'); else if (isCodeLine(t)) t = '';
  return t;
}

/* ───────────── troceado ───────────── */
const RE_TOKEN = /[\p{L}\p{N}]+(?:[._'’-][\p{L}\p{N}]+)*/gu;
const RE_DOMAIN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|ai|dev|app|es|co|me|tv|xyz|info|cloud|tech|site|online|store|eu|uk|us|mx|ar|cl|pe|de|fr|it|pt|br|ch|nl|se|no|fi|ru|cn|jp|in|gg|so|sh|to|ly|fm|page|blog|studio|agency|world|live|pro|biz)$/;
/** ¿una mezcla de letras y cifras que es un nombre («v204», «mp4», «3d», «h264», «gpt-5», «claude-fable-5-2»)? */
export function isVersionLike(n) {
  const flat = n.replace(/[._-]/g, ''); if (!/\d/.test(flat)) return true; if (!/[a-zñ]/.test(flat)) return /[._-]/.test(n) && n.length <= 12;   /* 5.2 · 2.3.0 */
  if (/[._-]/.test(n)) return n.split(/[._-]/).every((p) => p.length <= 12 && trans(p) <= 1) && n.length <= 28;
  const t = trans(flat); return t <= 1 ? flat.length <= 12 : (t === 2 && flat.length <= 4);
}
const trans = (x) => { let a = 0; for (let i = 1; i < x.length; i++) if ((x.charCodeAt(i - 1) < 58) !== (x.charCodeAt(i) < 58)) a++; return a; };
/** ¿parece un identificador de máquina (hash, id de sesión), no una palabra? */
export function isIdLike(n) {
  if (n.length < 9) return false;
  const digits = (n.match(/\d/g) || []).length; if (!digits) { const vow = (n.match(/[aeiou]/g) || []).length; return n.length >= 14 && vow / n.length < 0.18; }
  let alt = 0; for (let i = 1; i < n.length; i++) { const a = n.charCodeAt(i - 1) < 58, b = n.charCodeAt(i) < 58; if (a !== b) alt++; }
  return alt >= 4 || digits / n.length > 0.4;
}
/**
 * Palabras de un texto YA limpio (prosa). Cada una: { n: normalizada, o: tal como estaba escrita, cap: empezaba en mayúscula
 * dentro de la frase, kind: 'w' palabra · 'd' dominio · 'v' versión/modelo · 'a' sigla }. Las vacías se marcan con stop:true
 * (hacen falta para detectar expresiones de varias palabras); los números sueltos y los identificadores de máquina no salen.
 */
export function words(text) {
  const out = []; const t = String(text == null ? '' : text); let m; RE_TOKEN.lastIndex = 0; let prevEnd = -1; let sentenceStart = true;
  while ((m = RE_TOKEN.exec(t))) {
    const raw = m[0]; const gap = prevEnd < 0 ? '' : t.slice(prevEnd, m.index); if (prevEnd >= 0 && /[.!?¿¡:\n]/.test(gap)) sentenceStart = true; const brk = prevEnd >= 0 && /[.!?¿¡;:\n()\[\]{}"«»|]|,\s| [-–—] /.test(gap);
    prevEnd = m.index + raw.length;
    const lower = norm(raw);
    if (/^\d+(?:[.,_'-]\d+)*$/.test(lower)) { sentenceStart = false; out.push({ n: '', o: raw, stop: true, brk: true }); continue; }
    const pushTok = (o, n, kind) => {
      if (n.length < 2 || n.length > 40) { out.push({ n: '', o, stop: true, brk: true }); return; }
      if (kind === 'v' && !isVersionLike(n)) { out.push({ n: '', o, stop: true, brk: true }); return; }
      const first = o.charAt(0); const cap = first !== first.toLowerCase() && first === first.toUpperCase();
      const allCaps = o.length >= 2 && o === o.toUpperCase() && /\p{L}/u.test(o);
      const isWordish = kind === 'w' || kind === 'a';
      const stop = isWordish && (stopLike(n) || (n.length < 3 && !(allCaps && kind === 'a')));
      out.push({ n, o, kind, cap: cap && !sentenceStart && !allCaps, caps: allCaps && kind === 'a', stop, brk: brk && out.length > 0 && !out._cont });
    };
    if (RE_DOMAIN.test(lower) && lower.includes('.')) pushTok(raw, lower, 'd');
    else if (/[._'’-]/.test(lower)) {
      const hasDigit = /\d/.test(lower);
      if (hasDigit && lower.length <= 28 && !isIdLike(lower.replace(/[._'’-]/g, ''))) pushTok(raw, lower.replace(/['’]/g, ''), 'v');     /* claude-fable-5-2 · v2.3.0 */
      else { const parts = raw.split(/[._'’-]/); let first = true; for (const p of parts) { const pn = norm(p); if (!pn || /^\d+$/.test(pn) || isIdLike(pn)) { out.push({ n: '', o: p, stop: true, brk: true }); continue; } out._cont = !first; pushTok(p, pn, /\d/.test(pn) ? 'v' : 'w'); out._cont = false; first = false; } }
    } else if (isIdLike(lower)) out.push({ n: '', o: raw, stop: true, brk: true });
    else pushTok(raw, lower, /\d/.test(lower) ? 'v' : (raw.length <= 5 && raw === raw.toUpperCase() && /^\p{L}+$/u.test(raw) ? 'a' : 'w'));
    sentenceStart = false;
  }
  delete out._cont;
  return out;
}
/** Solo las palabras con contenido de un texto en bruto (limpia la prosa primero). Para índices y coincidencias. */
export function contentTokens(text, { clean = true } = {}) {
  const ws = words(clean ? prose(text) : text); const out = [];
  for (const w of ws) if (!w.stop && w.n) out.push(w.n);
  return out;
}
/** Todas las palabras normalizadas (incluidas las vacías) — para frases exactas y coincidencias literales. */
export function allTokens(text) { const out = []; const t = String(text == null ? '' : text); let m; RE_TOKEN.lastIndex = 0; while ((m = RE_TOKEN.exec(t))) out.push(norm(m[0])); return out; }

/* ───────────── expresiones de varias palabras ───────────── */
const GLUE = new Set(['de', 'del', 'of']);
const plain = (w) => w.kind === 'w' || w.kind === 'a';
/**
 * Candidatas a «idea» de un texto: palabras sueltas con contenido y expresiones de 2–3 palabras («task lab», «noticia del
 * blog») que no empiezan ni acaban en palabra vacía. Devuelve Map(clave → { n, o, w: nº de palabras, cap, kind }).
 * La clave de una expresión une las palabras con un espacio.
 */
export function candidates(text, { maxPhrase = 3, clean = true } = {}) {
  const ws = words(clean ? prose(text) : text); const out = new Map();
  const add = (key, o, w, cap, kind) => { const c = out.get(key); if (c) { c.c++; if (cap) c.cap++; } else out.set(key, { n: key, o, w, c: 1, cap: cap ? 1 : 0, kind }); };
  for (let i = 0; i < ws.length; i++) {
    const a = ws[i]; if (a.stop || !a.n) continue;
    add(a.n, a.o, 1, a.cap || a.caps, a.kind);
    if (maxPhrase < 2 || !plain(a)) continue;
    const b = ws[i + 1];
    if (b && !b.brk && b.n) {
      if (!b.stop && plain(b)) add(a.n + ' ' + b.n, a.o + ' ' + b.o, 2, (a.cap || a.caps) && (b.cap || b.caps), 'p');
      const c = ws[i + 2];
      if (maxPhrase >= 3 && c && !c.brk && c.n && !c.stop && plain(c)) {
        if (!b.stop && plain(b)) add(a.n + ' ' + b.n + ' ' + c.n, a.o + ' ' + b.o + ' ' + c.o, 3, false, 'p');
        else if (GLUE.has(b.n)) add(a.n + ' ' + b.n + ' ' + c.n, a.o + ' ' + b.o + ' ' + c.o, 3, false, 'p');   /* noticia del blog */
      }
    }
  }
  return out;
}

/* ───────────── idioma ───────────── */
const ES_HINT = new Set(W('el la los las de del que y en un una por para con no se es lo como mas pero su al le ya o este si porque esta entre cuando muy sin sobre tambien me hasta hay donde quien desde todo nos durante uno les ni contra otros ese eso ante ellos e esto mi antes algunos unos yo otro otras otra el tanto esa estos mucho quienes nada muchos cual poco ella estar estas'));
const EN_HINT = new Set(W('the of and to in is that it was for on are as with his they at be this from have or one had by but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like him into time has look two more write go see number no way could people my than first been call who its now find long down day did get come made may part'));
export function langOf(text) {
  let es = 0, en = 0, n = 0; const t = String(text || '').slice(0, 4000); let m; RE_TOKEN.lastIndex = 0;
  while ((m = RE_TOKEN.exec(t)) && n < 400) { const w = norm(m[0]); n++; if (ES_HINT.has(w)) es++; if (EN_HINT.has(w)) en++; }
  if (/[ñ¿¡áéíóú]/i.test(t)) es += 2;
  return es >= en ? 'es' : 'en';
}

/* ───────────── notas: enlaces, etiquetas, cabecera ───────────── */
const RE_WIKILINK = /\[\[([^\[\]|#\n]{1,120})(?:#([^\[\]|\n]{1,120}))?(?:\|([^\[\]\n]{1,160}))?\]\]/g;
const RE_TAG = /(^|[\s(>¡¿"'«,;:.])#([\p{L}][\p{L}\p{N}_/-]{1,48})/gu;
export function wikilinks(md) { const out = []; let m; RE_WIKILINK.lastIndex = 0; const t = stripCode(md); while ((m = RE_WIKILINK.exec(t))) out.push({ target: m[1].trim(), heading: (m[2] || '').trim(), alias: (m[3] || '').trim(), at: m.index }); return out; }
export function tagsOf(md) { const out = new Set(); let m; RE_TAG.lastIndex = 0; const t = stripCode(md); while ((m = RE_TAG.exec(t))) { const tag = norm(m[2]); if (!/^\d+$/.test(tag) && !/^[0-9a-f]{3,8}$/.test(tag)) out.add(tag); } return [...out]; }
function stripCode(md) { return String(md == null ? '' : md).replace(RE_FENCE, (s) => ' '.repeat(s.length)).replace(RE_INLINE, (s) => ' '.repeat(s.length)); }
/** Cabecera YAML sencilla (clave: valor · listas [a, b] o con guiones). Devuelve { data, body, raw }. */
export function frontmatter(md) {
  const t = String(md == null ? '' : md); const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(t);
  if (!m) return { data: {}, body: t, raw: '' };
  const data = {}; let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const li = /^\s*-\s+(.*)$/.exec(line);
    if (li && key) { if (!Array.isArray(data[key])) data[key] = data[key] === '' || data[key] == null ? [] : [data[key]]; data[key].push(unq(li[1])); continue; }
    const kv = /^([A-Za-z_À-ɏ][\w À-ɏ-]{0,40}):\s*(.*)$/.exec(line); if (!kv) continue;
    key = kv[1].trim().toLowerCase(); const v = kv[2].trim();
    if (/^\[.*\]$/.test(v)) data[key] = v.slice(1, -1).split(',').map((x) => unq(x.trim())).filter(Boolean);
    else if (v === 'true' || v === 'false') data[key] = v === 'true';
    else data[key] = unq(v);
  }
  return { data, body: t.slice(m[0].length), raw: m[0] };
}
const unq = (s) => { s = String(s).trim(); return (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) ? s.slice(1, -1) : s; };
export function buildFrontmatter(data) {
  const keys = Object.keys(data || {}).filter((k) => data[k] !== undefined && data[k] !== null && data[k] !== '' && !(Array.isArray(data[k]) && !data[k].length)); if (!keys.length) return '';
  const q = (v) => (/[:#\[\]{},&*!|>'"%@`]|^\s|\s$|^$/.test(String(v)) ? JSON.stringify(String(v)) : String(v));
  return '---\n' + keys.map((k) => (Array.isArray(data[k]) ? `${k}: [${data[k].map(q).join(', ')}]` : `${k}: ${typeof data[k] === 'boolean' ? data[k] : q(data[k])}`)).join('\n') + '\n---\n';
}
/** Título de una nota: cabecera `title`, primer «# Título» o el nombre del archivo. */
export function titleOf(md, fallback = '') { const fm = frontmatter(md); if (fm.data.title) return String(fm.data.title); const m = /^\s{0,3}#\s+(.+?)\s*#*\s*$/m.exec(fm.body.slice(0, 2000)); return m ? m[1].trim() : fallback; }
export function slugify(s, max = 70) { return norm(s).replace(/ñ/g, 'n').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/, '') || 'nota'; }

/* ───────────── fragmentos ───────────── */
/**
 * El mejor trozo de `text` para una búsqueda: ventana de ~`size` caracteres donde caen más términos distintos.
 * Devuelve { text, marks:[[ini,fin]…] (posiciones dentro del fragmento), start (posición en el original), line }.
 * `terms` son normalizados (sin acentos); se casan por palabra completa o por comienzo de palabra (≥ 4 letras).
 */
export function snippet(text, terms = [], { size = 220, phrase = '' } = {}) {
  const src = String(text == null ? '' : text); if (!src) return { text: '', marks: [], start: 0, line: 1 };
  const low = normKeepLen(src); const hits = [];
  const ph = phrase ? normKeepLen(phrase) : '';
  if (ph && ph.length >= 3) { let i = low.indexOf(ph); while (i >= 0 && hits.length < 40) { hits.push([i, i + ph.length, '__ph']); i = low.indexOf(ph, i + ph.length); } }
  const uniq = [...new Set(terms.filter((x) => x && x.length >= 2))];
  for (const term of uniq) {
    const st = term.length >= 5 ? stem(term) : term; let from = 0, n = 0;
    for (;;) { const i = low.indexOf(st, from); if (i < 0 || n > 30) break; from = i + st.length; if (i > 0 && isWordChar(low.charCodeAt(i - 1))) continue; let j = i + st.length; while (j < low.length && isWordChar(low.charCodeAt(j))) j++; if (st === term && j - i > term.length + 3 && term.length < 4) continue; hits.push([i, j, term]); n++; }
  }
  if (!hits.length) { const cut = src.slice(0, size); return { text: tidy(cut) + (src.length > size ? '…' : ''), marks: [], start: 0, line: 1 }; }
  hits.sort((a, b) => a[0] - b[0]);
  let best = 0, bestScore = -1;
  for (let i = 0; i < hits.length; i++) { const seen = new Set(); let sc = 0; for (let j = i; j < hits.length && hits[j][1] - hits[i][0] <= size; j++) { if (!seen.has(hits[j][2])) { seen.add(hits[j][2]); sc += hits[j][2] === '__ph' ? 4 : 2; } else sc += 0.2; } if (sc > bestScore) { bestScore = sc; best = i; } }
  const center = hits[best][0]; let start = Math.max(0, center - Math.floor(size * 0.3)); let end = Math.min(src.length, start + size);
  if (start > 0) { const sp = src.lastIndexOf(' ', start + 12); if (sp > start - 30 && sp > 0) start = sp + 1; }
  if (end < src.length) { const sp = src.indexOf(' ', end - 12); if (sp > 0 && sp < end + 30) end = sp; }
  const raw = src.slice(start, end); const marks = [];
  for (const h of hits) if (h[0] >= start && h[1] <= end) { const a = h[0] - start, b = h[1] - start; const last = marks[marks.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else marks.push([a, b]); }
  let line = 1; for (let i = 0; i < center && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
  /* los saltos de línea se vuelven espacios SIN mover posiciones */
  return { text: (start > 0 ? '…' : '') + raw.replace(/[\r\n\t]/g, ' ') + (end < src.length ? '…' : ''), marks: marks.map(([a, b]) => [a + (start > 0 ? 1 : 0), b + (start > 0 ? 1 : 0)]), start, line };
}
const isWordChar = (c) => (c >= 48 && c <= 57) || (c >= 97 && c <= 122) || c === 241 || c > 191;
const tidy = (s) => s.replace(/\s+/g, ' ').trim();
/** normaliza sin cambiar la longitud (cada carácter acentuado → su base), para poder mapear posiciones al original */
export function normKeepLen(s) {
  s = String(s); if (!/[^\x00-\x7f]/.test(s)) return s.toLowerCase();
  let out = ''; for (let i = 0; i < s.length; i++) { const ch = s[i]; const c = ch.charCodeAt(0); if (c < 128) { out += ch.toLowerCase(); continue; } if (ch === 'ñ' || ch === 'Ñ') { out += 'ñ'; continue; } const d = ch.normalize('NFD').replace(RE_MARKS, '').toLowerCase(); out += d.length === 1 ? d : ch.toLowerCase().length === 1 ? ch.toLowerCase() : ' '; }
  return out;
}

/* ───────────── consultas ───────────── */
const TYPE_ALIAS = { nota: 'note', notas: 'note', note: 'note', recuerdo: 'memory', recuerdos: 'memory', memoria: 'memory', memory: 'memory', hecho: 'memory', receta: 'memory', chat: 'chat', conversacion: 'chat', conversaciones: 'chat', mensaje: 'chat', mensajes: 'chat', doc: 'doc', docs: 'doc', documento: 'doc', documentos: 'doc', codigo: 'code', code: 'code', herramienta: 'tool', herramientas: 'tool', tool: 'tool', tools: 'tool', diario: 'diary', esencial: 'core' };
const ROLE_ALIAS = { usuario: 'user', user: 'user', yo: 'user', mio: 'user', mios: 'user', enviado: 'user', enviados: 'user', agente: 'assistant', asistente: 'assistant', assistant: 'assistant', bytgon: 'assistant', recibido: 'assistant', recibidos: 'assistant' };
/**
 * «frase exacta» · -excluir · tipo:nota|recuerdo|chat|doc|codigo|herramienta · rol:usuario|agente · desde:2026-10[-05] ·
 * hasta:… · en:texto-de-la-ruta · conv:id · #etiqueta · ext:md
 * Devuelve { terms, stems, phrases, not, types, role, since, until, inPath, conv, tags, exts, raw }.
 */
export function parseQuery(q) {
  const raw = String(q == null ? '' : q).trim(); const out = { raw, terms: [], stems: [], phrases: [], not: [], types: [], role: '', since: 0, until: 0, inPath: [], conv: '', tags: [], exts: [] };
  let rest = raw.replace(/["“«]([^"”»]{2,200})["”»]/g, (_, p) => { out.phrases.push(norm(p).replace(/\s+/g, ' ').trim()); return ' '; });
  for (const part of rest.split(/\s+/)) {
    if (!part) continue;
    const f = /^([a-zñáéíóú]{2,12}):(.+)$/i.exec(part);
    if (f) {
      const k = norm(f[1]), v = f[2];
      if (k === 'tipo' || k === 'type' || k === 'is') { const t = TYPE_ALIAS[norm(v)]; if (t) { out.types.push(t); continue; } }
      if (k === 'rol' || k === 'role' || k === 'de' || k === 'from') { const r = ROLE_ALIAS[norm(v)]; if (r) { out.role = r; continue; } }
      if (k === 'desde' || k === 'since' || k === 'after') { const d = parseDate(v, false); if (d) { out.since = d; continue; } }
      if (k === 'hasta' || k === 'until' || k === 'before') { const d = parseDate(v, true); if (d) { out.until = d; continue; } }
      if (k === 'en' || k === 'in' || k === 'ruta' || k === 'path') { out.inPath.push(norm(v)); continue; }
      if (k === 'conv') { out.conv = v; continue; }
      if (k === 'ext') { out.exts.push(norm(v).replace(/^\./, '')); continue; }
      if (k === 'tag' || k === 'etiqueta') { out.tags.push(norm(v).replace(/^#/, '')); continue; }
    }
    if (/^#[\p{L}][\p{L}\p{N}_/-]+$/u.test(part)) { out.tags.push(norm(part.slice(1))); continue; }
    if (part.startsWith('-') && part.length > 2) { for (const t of allTokens(part.slice(1))) out.not.push(t); continue; }
    for (const t of allTokens(part)) { if (t.length < 2) continue; if (STOP.has(t) && !/^\p{Lu}/u.test(part)) { out._stops = (out._stops || []).concat(t); continue; } out.terms.push(t); }
  }
  /* si TODO eran palabras vacías («quien eres»), se buscan igualmente */
  if (!out.terms.length && !out.phrases.length && out._stops) out.terms = out._stops.filter((t) => t.length >= 3);
  delete out._stops;
  out.terms = [...new Set(out.terms)]; out.stems = [...new Set(out.terms.map(stem))];
  return out;
}
export function parseDate(v, endOf = false) {
  const s = String(v).trim().toLowerCase();
  if (s === 'hoy' || s === 'today') { const d = new Date(); d.setHours(endOf ? 23 : 0, endOf ? 59 : 0, endOf ? 59 : 0, 0); return d.getTime(); }
  if (s === 'ayer' || s === 'yesterday') { const d = new Date(Date.now() - 86400000); d.setHours(endOf ? 23 : 0, endOf ? 59 : 0, endOf ? 59 : 0, 0); return d.getTime(); }
  const rel = /^(\d{1,4})(d|dias|days|s|sem|semanas|w|m|meses|months|a|y|años)$/.exec(s);
  if (rel) { const n = +rel[1]; const u = rel[2][0]; const days = u === 'd' ? n : (u === 's' || u === 'w') ? n * 7 : u === 'm' ? n * 30.4 : n * 365; return Date.now() - days * 86400000; }
  const m = /^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/.exec(s); if (!m) return 0;
  const y = +m[1], mo = m[2] ? +m[2] - 1 : (endOf ? 11 : 0); const d = m[3] ? +m[3] : (endOf ? new Date(y, mo + 1, 0).getDate() : 1);
  return new Date(y, mo, d, endOf ? 23 : 0, endOf ? 59 : 0, endOf ? 59 : 0).getTime();
}

/* ───────────── parecido entre textos cortos ───────────── */
/** Jaccard sobre raíces de palabras con contenido (0–1). Para detectar «esto ya lo tengo guardado». */
export function similarity(a, b) {
  const A = new Set(contentTokens(a, { clean: false }).map(stem)), B = new Set(contentTokens(b, { clean: false }).map(stem));
  if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n);
}
/** ¿`small` está contenido (casi entero) en `big`? 0–1 */
export function containment(small, big) {
  const A = new Set(contentTokens(small, { clean: false }).map(stem)), B = new Set(contentTokens(big, { clean: false }).map(stem));
  if (!A.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / A.size;
}

export default { TEXT_BUILD, norm, deaccent, STOPWORDS, GENERIC, isGeneric, CODE_STOP, isStop, singular, singularCandidates, isVersionLike, stem, isCodeLine, prose, isIdLike, words, contentTokens, allTokens, candidates, langOf, wikilinks, tagsOf, frontmatter, buildFrontmatter, titleOf, slugify, snippet, normKeepLen, parseQuery, parseDate, similarity, containment };
