// ═══════════════════════════════════════════════════════════════════════════
// lib/music-progressions.mjs — LAS PROGRESIONES MAESTRAS DE LA HISTORIA · v52
//
// Estudio curado de estructuras de 4 acordes que han demostrado funcionar en
// millones de canciones, clasificadas por género, emoción y función armónica.
// Romanos en MAYÚSCULA = mayor · minúscula = menor · ° = disminuido ·
// b = bemol prestado · sufijos: 7, maj7, m7, sus2, sus4, add9.
// Regla de oro: los romanos son RELATIVOS a la tonalidad → transpónlos con
// parseRoman(sym, keyPc, scale) de music-dsp y sonarán perfectos en cualquier key.
// ═══════════════════════════════════════════════════════════════════════════
import { parseRoman, chordMidisOf, NOTE_NAMES } from './music-dsp.mjs';

export const PROGRESSIONS = [
  // ——— POP ETERNO ———
  { id:'axis',        roman:['I','V','vi','IV'],      name:'Axis (la del pop)',        genres:['pop','rock','edm'],       mood:['épica','optimista'],  why:'La más usada de la era moderna: tensión V→vi y vuelta luminosa por IV.' },
  { id:'axis-rot1',   roman:['V','vi','IV','I'],      name:'Axis rotada (V primero)',  genres:['pop','edm'],              mood:['elevación'],          why:'Empieza en dominante: sensación de arranque en el aire que resuelve.' },
  { id:'pop-punk',    roman:['I','IV','vi','V'],      name:'Pop-punk clásica',         genres:['rock','pop','punk'],      mood:['energía','juvenil'],  why:'Subdominante temprana: empuje constante hacia delante.' },
  { id:'doo-wop',     roman:['I','vi','IV','V'],      name:'Años 50 (doo-wop)',        genres:['pop','soul','ballad'],    mood:['nostalgia','dulce'],  why:'El círculo dorado de los 50: I–vi abraza, IV–V despide y repite.' },
  { id:'sensitive',   roman:['vi','IV','I','V'],      name:'Sensible (Axis menor)',    genres:['pop','ballad','edm'],     mood:['melancolía','épica'], why:'La Axis empezando en vi: drama primero, esperanza después.' },
  { id:'royal',       roman:['IV','I','V','vi'],      name:'Royal road (J-pop)',       genres:['pop','anime','city-pop'], mood:['agridulce'],          why:'Subdominante inicial japonesa: flotante, nunca del todo en casa.' },
  { id:'let-it',      roman:['I','V','vi','iii'],     name:'Descenso suave',           genres:['ballad','pop'],           mood:['consuelo'],           why:'iii en vez de IV: bajada por terceras que acaricia.' },
  { id:'pachelbel',   roman:['I','V','vi','iii'],     name:'Canon (1ª mitad)',         genres:['clásica','pop','boda'],   mood:['solemne','dulce'],    why:'Media secuencia de Pachelbel: bajo descendente eterno.' },
  { id:'pachelbel2',  roman:['IV','I','IV','V'],      name:'Canon (2ª mitad)',         genres:['clásica','pop'],          mood:['resolución'],         why:'Cierre del canon: plagal + auténtica.' },
  { id:'crush',       roman:['I','iii','vi','IV'],    name:'Crush ascendente',         genres:['pop','r&b'],              mood:['enamorado'],          why:'iii intermedio: sube por el arcoíris antes de asentarse.' },

  // ——— MENOR ÉPICO / URBANO ———
  { id:'epic-minor',  roman:['i','VI','III','VII'],   name:'Épica menor (Axis menor)', genres:['trap','edm','cine'],      mood:['épica','oscura'],     why:'La Axis del mundo menor: cuatro pilares, cero debilidad.' },
  { id:'andaluza',    roman:['i','VII','VI','V'],     name:'Cadencia andaluza',        genres:['flamenco','reggaeton','rock'], mood:['pasión','tensión'], why:'Bajada frigia milenaria: España entera en cuatro acordes.' },
  { id:'trap-basic',  roman:['i','VI','VII','i'],     name:'Trap fundacional',         genres:['trap','drill','hiphop'],  mood:['oscura','calle'],     why:'Órbita corta alrededor de la tónica menor: hipnosis.' },
  { id:'trap-v',      roman:['i','VI','III','v'],     name:'Trap con v menor',         genres:['trap','r&b'],             mood:['flotante'],           why:'Dominante menor: nunca resuelve del todo, perfecto para loops.' },
  { id:'harmonic-v',  roman:['i','iv','V7','i'],      name:'Menor armónica clásica',   genres:['clásica','metal','tango'],mood:['drama'],              why:'V7 mayor sobre menor: la tensión clásica por excelencia.' },
  { id:'natural-74',  roman:['i','VII','iv','i'],     name:'Eólica de vuelta',         genres:['rock','folk','celta'],    mood:['viaje'],              why:'VII natural + iv: rock modal sin dominantes.' },
  { id:'dark-pop',    roman:['i','III','VII','VI'],   name:'Dark pop',                 genres:['pop','synthwave'],        mood:['neón','noche'],       why:'Relativa temprana y descenso: ochentera y moderna a la vez.' },
  { id:'billie',      roman:['i','iv','VII','III'],   name:'Susurro menor',            genres:['pop','bedroom','r&b'],    mood:['íntima'],             why:'iv suave y salida por VII→III: círculo de quintas menor.' },
  { id:'phrygian',    roman:['i','bII','i','bII'],    name:'Frigia pendular',          genres:['metal','reggaeton','cine'],mood:['amenaza'],           why:'El bII frigio: dos acordes, tensión infinita.' },
  { id:'aeolian-cad', roman:['VI','VII','i','i'],     name:'Cadencia eólica',          genres:['epic','trailer','edm'],   mood:['triunfo oscuro'],     why:'VI–VII–i: la llegada épica de mil tráilers.' },

  // ——— R&B / SOUL / NEO ———
  { id:'creep',       roman:['I','III','IV','iv'],    name:'Mayor-menor agridulce',    genres:['rock','r&b','indie'],     mood:['agridulce','anhelo'], why:'III mayor prestado + iv menor: sonrisa con lágrima.' },
  { id:'soul-251',    roman:['ii7','V7','Imaj7','vi7'],name:'ii–V–I con vuelta',       genres:['soul','jazz','r&b'],      mood:['elegante'],           why:'El motor del jazz con séptimas y regreso por vi.' },
  { id:'neo-soul',    roman:['Imaj7','iii7','vi7','ii7'], name:'Neo-soul descendente', genres:['neosoul','r&b','lofi'],   mood:['terciopelo'],         why:'Séptimas encadenadas bajando por el círculo: mantequilla.' },
  { id:'gospel-64',   roman:['I','I7','IV','iv'],     name:'Gospel plagal',            genres:['gospel','soul'],          mood:['bendición'],          why:'I7 hacia IV y el iv de vuelta: amén extendido.' },
  { id:'rnb-drop',    roman:['vi7','V','IV','V'],     name:'R&B suspendido',           genres:['r&b','pop'],              mood:['groove'],             why:'Nunca pisa la tónica: el groove vive en la espera.' },
  { id:'purple',      roman:['ii','IV','I','V'],      name:'Lluvia púrpura',           genres:['pop','soul'],             mood:['majestuosa'],         why:'Empezar en ii: pregunta elegante que el V responde.' },

  // ——— HOUSE / EDM / DANCE ———
  { id:'deep-house',  roman:['i7','iv7','VI maj7','v7'].map(s=>s.replace(' ','')), name:'Deep house',  genres:['house','deep'], mood:['hipnosis','club'], why:'Séptimas menores en órbita: la noche no termina.' },
  { id:'edm-lift',    roman:['vi','IV','I','V'],      name:'Festival lift',            genres:['edm','progressive'],      mood:['manos arriba'],       why:'La sensible con drop: tristeza que explota en luz.' },
  { id:'melodic-tech',roman:['i','VI','v','VII'],     name:'Melodic techno',           genres:['techno','melodic'],       mood:['viaje nocturno'],     why:'v menor y VII: oscuridad que nunca resuelve, ideal 124bpm.' },
  { id:'trance',      roman:['vi','V','IV','V'],      name:'Trance clásico',           genres:['trance','edm'],           mood:['euforia'],            why:'Péndulo IV–V bajo relativa menor: elevación continua.' },
  { id:'garage',      roman:['ii7','iii7','vi7','I'], name:'UK garage',                genres:['garage','2step'],         mood:['slick'],              why:'Séptimas ascendentes con caída a casa: swing británico.' },

  // ——— HIP-HOP / LOFI ———
  { id:'lofi-visc',   roman:['Imaj7','vi7','ii7','V7'], name:'Lofi de estudio',        genres:['lofi','hiphop','jazz'],   mood:['café','lluvia'],      why:'Rueda de jazz suavizada: perfecta para loopear horas.' },
  { id:'boombap',     roman:['i7','iv7','i7','V7'],   name:'Boom bap menor',           genres:['hiphop','boombap'],       mood:['clásico','head-nod'], why:'Blues menor comprimido: cabeza arriba y abajo.' },
  { id:'westcoast',   roman:['i','III','iv','VI'],    name:'West coast',               genres:['hiphop','gfunk'],         mood:['cadillac'],           why:'Menor con III y VI mayores: sol de California en menor.' },
  { id:'drill-dark',  roman:['i','bII','VI','V'],     name:'Drill oscuro',             genres:['drill','trap'],           mood:['tensión','frío'],     why:'bII frigio + V mayor: amenaza con puñal clásico.' },

  // ——— ROCK / INDIE / FOLK ———
  { id:'mixolydian',  roman:['I','bVII','IV','I'],    name:'Mixolidia de estadio',     genres:['rock','classic-rock'],    mood:['himno'],              why:'bVII prestado: el rock de estadio en estado puro.' },
  { id:'folk-round',  roman:['I','IV','I','V'],       name:'Folk de fogata',           genres:['folk','country'],         mood:['hogar'],              why:'Tres acordes y la verdad: la ronda campfire eterna.' },
  { id:'indie-lift',  roman:['IV','V','iii','vi'],    name:'Indie ascensor',           genres:['indie','j-rock'],         mood:['agridulce','vuelo'],  why:'IV–V–iii–vi: la escalera emocional del indie asiático.' },
  { id:'grunge',      roman:['i','bVI','bIII','bVII'],name:'Grunge power',             genres:['grunge','alt-rock'],      mood:['rabia','franela'],    why:'Todo prestado del eólico con quintas: los 90 enteros.' },
  { id:'ballad-63',   roman:['I','iii','IV','V'],     name:'Balada ascendente',        genres:['ballad','rock'],          mood:['declaración'],        why:'iii de camino: cada acorde sube un peldaño el corazón.' },

  // ——— JAZZ / BOSSA / CINE ———
  { id:'rhythm-a',    roman:['Imaj7','vi7','ii7','V7'], name:'Rhythm changes (A)',     genres:['jazz','swing'],           mood:['clásico'],            why:'La rueda madre del jazz: I–vi–ii–V con séptimas.' },
  { id:'minor-25',    roman:['ii m7b5','V7','i','i'].map(s=>s.replace(' ','')), name:'ii–V–i menor', genres:['jazz','bossa'], mood:['noir'], why:'m7b5→V7→i: la cadencia menor del cine negro.' },
  { id:'bossa',       roman:['Imaj7','II7','ii7','V7'], name:'Bossa con II7',          genres:['bossa','latin-jazz'],     mood:['playa','saudade'],    why:'II7 dominante secundario: Ipanema en cuatro compases.' },
  { id:'film-awe',    roman:['I','bVI','IV','I'],     name:'Asombro (cine)',           genres:['cine','trailer','epic'],  mood:['maravilla'],          why:'bVI mayor prestado: el acorde del asombro en Hollywood.' },
  { id:'film-hero',   roman:['I','V','bVII','IV'],    name:'Héroe moderno',            genres:['cine','epic','rock'],     mood:['heroico'],            why:'V→bVII: el doble dominante del cine de superhéroes.' },
  { id:'lydian-dream',roman:['I','II','I','II'],      name:'Sueño lidio',              genres:['cine','dream-pop'],       mood:['flotar'],             why:'II mayor lidio pendular: gravedad desactivada.' },

  // ——— REGGAETON / AFRO / LATIN ———
  { id:'reggaeton-1', roman:['i','VI','III','VII'],   name:'Reggaeton épico',          genres:['reggaeton','latin'],      mood:['perreo épico'],       why:'La épica menor al dembow: fórmula de mil hits.' },
  { id:'reggaeton-2', roman:['i','VII','VI','VII'],   name:'Reggaeton pendular',       genres:['reggaeton','afrobeat'],   mood:['ola'],                why:'Vaivén VI–VII: la ola que no rompe nunca.' },
  { id:'afro-sun',    roman:['I','V','vi','iii'],     name:'Afro luminosa',            genres:['afrobeat','afropop'],     mood:['sol'],                why:'Descenso diatónico cálido: guitarras al amanecer.' },
  { id:'bachata',     roman:['i','iv','VII','III'],   name:'Bachata amarga',           genres:['bachata','latin'],        mood:['despecho'],           why:'Círculo menor descendente: el despecho hecho armonía.' },
  { id:'salsa-25',    roman:['ii7','V7','I','vi'],    name:'Salsa montuno',            genres:['salsa','latin-jazz'],     mood:['fiesta'],             why:'ii–V perpetuo: el motor del montuno.' },

  // ——— BALADAS / EMO / AMBIENT ———
  { id:'heart-4',     roman:['vi','iii','IV','I'],    name:'Corazón abierto',          genres:['ballad','emo'],           mood:['confesión'],          why:'Empieza en la herida (vi) y camina a casa.' },
  { id:'emo-math',    roman:['Imaj7','V','vi7','IVmaj7'], name:'Emo brillante',        genres:['emo','midwest','indie'],  mood:['nostalgia dorada'],   why:'Axis con séptimas mayores: tristeza que brilla.' },
  { id:'ambient-sus', roman:['Isus2','Vsus4','vi','IVsus2'], name:'Ambient suspendido',genres:['ambient','chill'],        mood:['niebla'],             why:'Sus en todo: sin terceras no hay drama, solo aire.' },
  { id:'piano-sad',   roman:['i','III','VII','iv'],   name:'Piano triste',             genres:['ballad','cine','lofi'],   mood:['lágrima'],            why:'III mayor que consuela, iv que vuelve a doler.' },

  // ——— FUNK / DISCO ———
  { id:'funk-9',      roman:['i7','IV7','i7','IV7'],  name:'Funk two-chord',           genres:['funk','disco'],           mood:['groove infinito'],    why:'Dorian i7–IV7: James Brown lo sabía: dos acordes bastan.' },
  { id:'disco-lift',  roman:['ii7','V7','Imaj7','IVmaj7'], name:'Disco elegante',      genres:['disco','nu-disco'],       mood:['bola de espejos'],    why:'ii–V a maj7: la pista de baile con esmoquin.' },
  { id:'boogie',      roman:['I7','IV7','V7','IV7'],  name:'Boogie dominantes',        genres:['funk','blues-rock'],      mood:['sudor'],              why:'Todo séptimas dominantes: el blues electrificado.' },

  // ——— MODULACIONES Y JOYAS ———
  { id:'chromatic-med',roman:['I','bIII','IV','bVI'], name:'Mediantes cromáticas',     genres:['cine','psych'],           mood:['asombro','giro'],     why:'Saltos de tercera cromática: Hollywood y los Beatles.' },
  { id:'backdoor',    roman:['I','bVII7','I','bVII7'],name:'Backdoor dominante',       genres:['jazz','soul'],            mood:['puerta trasera'],     why:'bVII7 resolviendo a I: la resolución por la puerta de atrás.' },
  { id:'line-cliche', roman:['i','imaj7','i7','IV'],  name:'Línea cliché',             genres:['ballad','bond','soul'],   mood:['glamour oscuro'],     why:'La voz interior baja cromática: James Bond en 4 acordes.' },
  { id:'circle-4',    roman:['vi','ii','V','I'],      name:'Círculo de quintas',       genres:['jazz','pop','clásica'],   mood:['inevitable'],         why:'Cuatro saltos de quinta: la gravedad de la música tonal.' },
];

/** Expande una progresión (id o romanos) a acordes concretos en una tonalidad. */
export function expandProgression(idOrRoman, keyPc, scale = 'major', barsPerChord = 1, beatsPerBar = 4) {
  const roman = Array.isArray(idOrRoman) ? idOrRoman
    : (PROGRESSIONS.find((p) => p.id === idOrRoman)?.roman || String(idOrRoman).split(/[\s,–|>-]+/).filter(Boolean));
  const out = [];
  roman.forEach((sym, i) => {
    const c = parseRoman(sym, keyPc, scale);
    if (!c) return;
    out.push({ start: i * barsPerChord * beatsPerBar, len: barsPerChord * beatsPerBar,
               root: c.root, rootPc: c.rootPc, type: c.quality, roman: sym,
               midis: chordMidisOf(c.rootPc, c.quality, 4) });
  });
  return out;
}
/** Sugerencias: progresiones que contienen un acorde dado (rootPc,type) en la tonalidad. */
export function suggestProgressions({ keyPc, scale = 'major', containsRootPc = null, genre = null, mood = null, limit = 8 }) {
  const scored = [];
  for (const p of PROGRESSIONS) {
    if (genre && !p.genres.some((g) => g.includes(genre))) continue;
    if (mood && !p.mood.some((m) => m.includes(mood))) continue;
    let score = 1;
    if (containsRootPc != null) {
      const ex = expandProgression(p.id, keyPc, scale);
      if (!ex.some((c) => c.rootPc === containsRootPc)) continue;
      score += ex.findIndex((c) => c.rootPc === containsRootPc) === 0 ? 2 : 1;
    }
    scored.push({ ...p, score });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}
export function progressionInfo(id) { return PROGRESSIONS.find((p) => p.id === id) || null; }
