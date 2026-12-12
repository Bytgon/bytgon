# 📚 PROGRESIONES MAESTRAS — el estudio completo (Bytgon v52)

Las estructuras de **4 acordes** que han sostenido la historia de la música,
listas para tu generador. Regla de oro: los números romanos son **relativos a
la tonalidad** — MAYÚSCULA = acorde mayor, minúscula = menor, ° = disminuido,
b = prestado, y sufijos 7 / maj7 / m7 / sus2 / sus4 / add9. Para transportar:
toma el grado de la escala de tu tonalidad y aplica la calidad. En Bytgon,
`apply_progression {id}` (o los paneles 📚/🧭 del editor) lo hace solo,
incluso cruzando modos por la **tonalidad relativa** (la Axis en Do menor se
expande en Mi♭ mayor: las mismas notas, la armonía correcta).

Cada fila muestra las **notas exactas** en Do mayor o La menor según su modo.
Los .mid de 12 de ellas van en el Pack (`assets/music/pack/midi/`).

| id | Nombre | Romanos | Acordes (C/Am) | Notas por acorde | Géneros | Emoción | Por qué funciona |
|---|---|---|---|---|---|---|---|
| axis | Axis (la del pop) | I–V–vi–IV | C · G · Am · F | C4-E4-G4 \| G4-B4-D5 \| A4-C5-E5 \| F4-A4-C5 | pop, rock, edm | épica, optimista | La más usada de la era moderna: tensión V→vi y vuelta luminosa por IV. |
| axis-rot1 | Axis rotada (V primero) | V–vi–IV–I | G · Am · F · C | G4-B4-D5 \| A4-C5-E5 \| F4-A4-C5 \| C4-E4-G4 | pop, edm | elevación | Empieza en dominante: sensación de arranque en el aire que resuelve. |
| pop-punk | Pop-punk clásica | I–IV–vi–V | C · F · Am · G | C4-E4-G4 \| F4-A4-C5 \| A4-C5-E5 \| G4-B4-D5 | rock, pop, punk | energía, juvenil | Subdominante temprana: empuje constante hacia delante. |
| doo-wop | Años 50 (doo-wop) | I–vi–IV–V | C · Am · F · G | C4-E4-G4 \| A4-C5-E5 \| F4-A4-C5 \| G4-B4-D5 | pop, soul, ballad | nostalgia, dulce | El círculo dorado de los 50: I–vi abraza, IV–V despide y repite. |
| sensitive | Sensible (Axis menor) | vi–IV–I–V | Fm · D · A · E | F4-G#4-C5 \| D4-F#4-A4 \| A4-C#5-E5 \| E4-G#4-B4 | pop, ballad, edm | melancolía, épica | La Axis empezando en vi: drama primero, esperanza después. |
| royal | Royal road (J-pop) | IV–I–V–vi | F · C · G · Am | F4-A4-C5 \| C4-E4-G4 \| G4-B4-D5 \| A4-C5-E5 | pop, anime, city-pop | agridulce | Subdominante inicial japonesa: flotante, nunca del todo en casa. |
| let-it | Descenso suave | I–V–vi–iii | C · G · Am · Em | C4-E4-G4 \| G4-B4-D5 \| A4-C5-E5 \| E4-G4-B4 | ballad, pop | consuelo | iii en vez de IV: bajada por terceras que acaricia. |
| pachelbel | Canon (1ª mitad) | I–V–vi–iii | C · G · Am · Em | C4-E4-G4 \| G4-B4-D5 \| A4-C5-E5 \| E4-G4-B4 | clásica, pop, boda | solemne, dulce | Media secuencia de Pachelbel: bajo descendente eterno. |
| pachelbel2 | Canon (2ª mitad) | IV–I–IV–V | F · C · F · G | F4-A4-C5 \| C4-E4-G4 \| F4-A4-C5 \| G4-B4-D5 | clásica, pop | resolución | Cierre del canon: plagal + auténtica. |
| crush | Crush ascendente | I–iii–vi–IV | C · Em · Am · F | C4-E4-G4 \| E4-G4-B4 \| A4-C5-E5 \| F4-A4-C5 | pop, r&b | enamorado | iii intermedio: sube por el arcoíris antes de asentarse. |
| epic-minor | Épica menor (Axis menor) | i–VI–III–VII | Am · F · C · G | A4-C5-E5 \| F4-A4-C5 \| C4-E4-G4 \| G4-B4-D5 | trap, edm, cine | épica, oscura | La Axis del mundo menor: cuatro pilares, cero debilidad. |
| andaluza | Cadencia andaluza | i–VII–VI–V | Am · G · F · E | A4-C5-E5 \| G4-B4-D5 \| F4-A4-C5 \| E4-G#4-B4 | flamenco, reggaeton, rock | pasión, tensión | Bajada frigia milenaria: España entera en cuatro acordes. |
| trap-basic | Trap fundacional | i–VI–VII–i | Am · F · G · Am | A4-C5-E5 \| F4-A4-C5 \| G4-B4-D5 \| A4-C5-E5 | trap, drill, hiphop | oscura, calle | Órbita corta alrededor de la tónica menor: hipnosis. |
| trap-v | Trap con v menor | i–VI–III–v | Am · F · C · Em | A4-C5-E5 \| F4-A4-C5 \| C4-E4-G4 \| E4-G4-B4 | trap, r&b | flotante | Dominante menor: nunca resuelve del todo, perfecto para loops. |
| harmonic-v | Menor armónica clásica | i–iv–V7–i | Am · Dm · E7 · Am | A4-C5-E5 \| D4-F4-A4 \| E4-G#4-B4-D5 \| A4-C5-E5 | clásica, metal, tango | drama | V7 mayor sobre menor: la tensión clásica por excelencia. |
| natural-74 | Eólica de vuelta | i–VII–iv–i | Am · G · Dm · Am | A4-C5-E5 \| G4-B4-D5 \| D4-F4-A4 \| A4-C5-E5 | rock, folk, celta | viaje | VII natural + iv: rock modal sin dominantes. |
| dark-pop | Dark pop | i–III–VII–VI | Am · C · G · F | A4-C5-E5 \| C4-E4-G4 \| G4-B4-D5 \| F4-A4-C5 | pop, synthwave | neón, noche | Relativa temprana y descenso: ochentera y moderna a la vez. |
| billie | Susurro menor | i–iv–VII–III | Am · Dm · G · C | A4-C5-E5 \| D4-F4-A4 \| G4-B4-D5 \| C4-E4-G4 | pop, bedroom, r&b | íntima | iv suave y salida por VII→III: círculo de quintas menor. |
| phrygian | Frigia pendular | i–bII–i–bII | Am · A# · Am · A# | A4-C5-E5 \| A#4-D5-F5 \| A4-C5-E5 \| A#4-D5-F5 | metal, reggaeton, cine | amenaza | El bII frigio: dos acordes, tensión infinita. |
| aeolian-cad | Cadencia eólica | VI–VII–i–i | A · B · Cm · Cm | A4-C#5-E5 \| B4-D#5-F#5 \| C4-D#4-G4 \| C4-D#4-G4 | epic, trailer, edm | triunfo oscuro | VI–VII–i: la llegada épica de mil tráilers. |
| creep | Mayor-menor agridulce | I–III–IV–iv | C · E · F · Fm | C4-E4-G4 \| E4-G#4-B4 \| F4-A4-C5 \| F4-G#4-C5 | rock, r&b, indie | agridulce, anhelo | III mayor prestado + iv menor: sonrisa con lágrima. |
| soul-251 | ii–V–I con vuelta | ii7–V7–Imaj7–vi7 | Bm7 · E7 · Amaj7 · Fm7 | B4-D5-F#5-A5 \| E4-G#4-B4-D5 \| A4-C#5-E5-G#5 \| F4-G#4-C5-D#5 | soul, jazz, r&b | elegante | El motor del jazz con séptimas y regreso por vi. |
| neo-soul | Neo-soul descendente | Imaj7–iii7–vi7–ii7 | Cmaj7 · Em7 · Am7 · Dm7 | C4-E4-G4-B4 \| E4-G4-B4-D5 \| A4-C5-E5-G5 \| D4-F4-A4-C5 | neosoul, r&b, lofi | terciopelo | Séptimas encadenadas bajando por el círculo: mantequilla. |
| gospel-64 | Gospel plagal | I–I7–IV–iv | C · C7 · F · Fm | C4-E4-G4 \| C4-E4-G4-A#4 \| F4-A4-C5 \| F4-G#4-C5 | gospel, soul | bendición | I7 hacia IV y el iv de vuelta: amén extendido. |
| rnb-drop | R&B suspendido | vi7–V–IV–V | Fm7 · E · D · E | F4-G#4-C5-D#5 \| E4-G#4-B4 \| D4-F#4-A4 \| E4-G#4-B4 | r&b, pop | groove | Nunca pisa la tónica: el groove vive en la espera. |
| purple | Lluvia púrpura | ii–IV–I–V | Bm · D · A · E | B4-D5-F#5 \| D4-F#4-A4 \| A4-C#5-E5 \| E4-G#4-B4 | pop, soul | majestuosa | Empezar en ii: pregunta elegante que el V responde. |
| deep-house | Deep house | i7–iv7–VImaj7–v7 | Am7 · Dm7 · Fmaj7 · Em7 | A4-C5-E5-G5 \| D4-F4-A4-C5 \| F4-A4-C5-E5 \| E4-G4-B4-D5 | house, deep | hipnosis, club | Séptimas menores en órbita: la noche no termina. |
| edm-lift | Festival lift | vi–IV–I–V | Fm · D · A · E | F4-G#4-C5 \| D4-F#4-A4 \| A4-C#5-E5 \| E4-G#4-B4 | edm, progressive | manos arriba | La sensible con drop: tristeza que explota en luz. |
| melodic-tech | Melodic techno | i–VI–v–VII | Am · F · Em · G | A4-C5-E5 \| F4-A4-C5 \| E4-G4-B4 \| G4-B4-D5 | techno, melodic | viaje nocturno | v menor y VII: oscuridad que nunca resuelve, ideal 124bpm. |
| trance | Trance clásico | vi–V–IV–V | Fm · E · D · E | F4-G#4-C5 \| E4-G#4-B4 \| D4-F#4-A4 \| E4-G#4-B4 | trance, edm | euforia | Péndulo IV–V bajo relativa menor: elevación continua. |
| garage | UK garage | ii7–iii7–vi7–I | Bm7 · Cm7 · Fm7 · A | B4-D5-F#5-A5 \| C4-D#4-G4-A#4 \| F4-G#4-C5-D#5 \| A4-C#5-E5 | garage, 2step | slick | Séptimas ascendentes con caída a casa: swing británico. |
| lofi-visc | Lofi de estudio | Imaj7–vi7–ii7–V7 | Cmaj7 · Am7 · Dm7 · G7 | C4-E4-G4-B4 \| A4-C5-E5-G5 \| D4-F4-A4-C5 \| G4-B4-D5-F5 | lofi, hiphop, jazz | café, lluvia | Rueda de jazz suavizada: perfecta para loopear horas. |
| boombap | Boom bap menor | i7–iv7–i7–V7 | Am7 · Dm7 · Am7 · E7 | A4-C5-E5-G5 \| D4-F4-A4-C5 \| A4-C5-E5-G5 \| E4-G#4-B4-D5 | hiphop, boombap | clásico, head-nod | Blues menor comprimido: cabeza arriba y abajo. |
| westcoast | West coast | i–III–iv–VI | Am · C · Dm · F | A4-C5-E5 \| C4-E4-G4 \| D4-F4-A4 \| F4-A4-C5 | hiphop, gfunk | cadillac | Menor con III y VI mayores: sol de California en menor. |
| drill-dark | Drill oscuro | i–bII–VI–V | Am · A# · F · E | A4-C5-E5 \| A#4-D5-F5 \| F4-A4-C5 \| E4-G#4-B4 | drill, trap | tensión, frío | bII frigio + V mayor: amenaza con puñal clásico. |
| mixolydian | Mixolidia de estadio | I–bVII–IV–I | C · A# · F · C | C4-E4-G4 \| A#4-D5-F5 \| F4-A4-C5 \| C4-E4-G4 | rock, classic-rock | himno | bVII prestado: el rock de estadio en estado puro. |
| folk-round | Folk de fogata | I–IV–I–V | C · F · C · G | C4-E4-G4 \| F4-A4-C5 \| C4-E4-G4 \| G4-B4-D5 | folk, country | hogar | Tres acordes y la verdad: la ronda campfire eterna. |
| indie-lift | Indie ascensor | IV–V–iii–vi | F · G · Em · Am | F4-A4-C5 \| G4-B4-D5 \| E4-G4-B4 \| A4-C5-E5 | indie, j-rock | agridulce, vuelo | IV–V–iii–vi: la escalera emocional del indie asiático. |
| grunge | Grunge power | i–bVI–bIII–bVII | Am · E · B · F# | A4-C5-E5 \| E4-G#4-B4 \| B4-D#5-F#5 \| F#4-A#4-C#5 | grunge, alt-rock | rabia, franela | Todo prestado del eólico con quintas: los 90 enteros. |
| ballad-63 | Balada ascendente | I–iii–IV–V | C · Em · F · G | C4-E4-G4 \| E4-G4-B4 \| F4-A4-C5 \| G4-B4-D5 | ballad, rock | declaración | iii de camino: cada acorde sube un peldaño el corazón. |
| rhythm-a | Rhythm changes (A) | Imaj7–vi7–ii7–V7 | Cmaj7 · Am7 · Dm7 · G7 | C4-E4-G4-B4 \| A4-C5-E5-G5 \| D4-F4-A4-C5 \| G4-B4-D5-F5 | jazz, swing | clásico | La rueda madre del jazz: I–vi–ii–V con séptimas. |
| minor-25 | ii–V–i menor | iim7b5–V7–i–i | Bm7b5 · E7 · Am · Am | B4-D5-F5-A5 \| E4-G#4-B4-D5 \| A4-C5-E5 \| A4-C5-E5 | jazz, bossa | noir | m7b5→V7→i: la cadencia menor del cine negro. |
| bossa | Bossa con II7 | Imaj7–II7–ii7–V7 | Cmaj7 · D7 · Dm7 · G7 | C4-E4-G4-B4 \| D4-F#4-A4-C5 \| D4-F4-A4-C5 \| G4-B4-D5-F5 | bossa, latin-jazz | playa, saudade | II7 dominante secundario: Ipanema en cuatro compases. |
| film-awe | Asombro (cine) | I–bVI–IV–I | C · G# · F · C | C4-E4-G4 \| G#4-C5-D#5 \| F4-A4-C5 \| C4-E4-G4 | cine, trailer, epic | maravilla | bVI mayor prestado: el acorde del asombro en Hollywood. |
| film-hero | Héroe moderno | I–V–bVII–IV | C · G · A# · F | C4-E4-G4 \| G4-B4-D5 \| A#4-D5-F5 \| F4-A4-C5 | cine, epic, rock | heroico | V→bVII: el doble dominante del cine de superhéroes. |
| lydian-dream | Sueño lidio | I–II–I–II | C · D · C · D | C4-E4-G4 \| D4-F#4-A4 \| C4-E4-G4 \| D4-F#4-A4 | cine, dream-pop | flotar | II mayor lidio pendular: gravedad desactivada. |
| reggaeton-1 | Reggaeton épico | i–VI–III–VII | Am · F · C · G | A4-C5-E5 \| F4-A4-C5 \| C4-E4-G4 \| G4-B4-D5 | reggaeton, latin | perreo épico | La épica menor al dembow: fórmula de mil hits. |
| reggaeton-2 | Reggaeton pendular | i–VII–VI–VII | Am · G · F · G | A4-C5-E5 \| G4-B4-D5 \| F4-A4-C5 \| G4-B4-D5 | reggaeton, afrobeat | ola | Vaivén VI–VII: la ola que no rompe nunca. |
| afro-sun | Afro luminosa | I–V–vi–iii | C · G · Am · Em | C4-E4-G4 \| G4-B4-D5 \| A4-C5-E5 \| E4-G4-B4 | afrobeat, afropop | sol | Descenso diatónico cálido: guitarras al amanecer. |
| bachata | Bachata amarga | i–iv–VII–III | Am · Dm · G · C | A4-C5-E5 \| D4-F4-A4 \| G4-B4-D5 \| C4-E4-G4 | bachata, latin | despecho | Círculo menor descendente: el despecho hecho armonía. |
| salsa-25 | Salsa montuno | ii7–V7–I–vi | Bm7 · E7 · A · Fm | B4-D5-F#5-A5 \| E4-G#4-B4-D5 \| A4-C#5-E5 \| F4-G#4-C5 | salsa, latin-jazz | fiesta | ii–V perpetuo: el motor del montuno. |
| heart-4 | Corazón abierto | vi–iii–IV–I | Fm · Cm · D · A | F4-G#4-C5 \| C4-D#4-G4 \| D4-F#4-A4 \| A4-C#5-E5 | ballad, emo | confesión | Empieza en la herida (vi) y camina a casa. |
| emo-math | Emo brillante | Imaj7–V–vi7–IVmaj7 | Cmaj7 · G · Am7 · Fmaj7 | C4-E4-G4-B4 \| G4-B4-D5 \| A4-C5-E5-G5 \| F4-A4-C5-E5 | emo, midwest, indie | nostalgia dorada | Axis con séptimas mayores: tristeza que brilla. |
| ambient-sus | Ambient suspendido | Isus2–Vsus4–vi–IVsus2 | Csus2 · Gsus4 · Am · Fsus2 | C4-D4-G4 \| G4-C5-D5 \| A4-C5-E5 \| F4-G4-C5 | ambient, chill | niebla | Sus en todo: sin terceras no hay drama, solo aire. |
| piano-sad | Piano triste | i–III–VII–iv | Am · C · G · Dm | A4-C5-E5 \| C4-E4-G4 \| G4-B4-D5 \| D4-F4-A4 | ballad, cine, lofi | lágrima | III mayor que consuela, iv que vuelve a doler. |
| funk-9 | Funk two-chord | i7–IV7–i7–IV7 | Am7 · D7 · Am7 · D7 | A4-C5-E5-G5 \| D4-F#4-A4-C5 \| A4-C5-E5-G5 \| D4-F#4-A4-C5 | funk, disco | groove infinito | Dorian i7–IV7: James Brown lo sabía: dos acordes bastan. |
| disco-lift | Disco elegante | ii7–V7–Imaj7–IVmaj7 | Bm7 · E7 · Amaj7 · Dmaj7 | B4-D5-F#5-A5 \| E4-G#4-B4-D5 \| A4-C#5-E5-G#5 \| D4-F#4-A4-C#5 | disco, nu-disco | bola de espejos | ii–V a maj7: la pista de baile con esmoquin. |
| boogie | Boogie dominantes | I7–IV7–V7–IV7 | C7 · F7 · G7 · F7 | C4-E4-G4-A#4 \| F4-A4-C5-D#5 \| G4-B4-D5-F5 \| F4-A4-C5-D#5 | funk, blues-rock | sudor | Todo séptimas dominantes: el blues electrificado. |
| chromatic-med | Mediantes cromáticas | I–bIII–IV–bVI | C · D# · F · G# | C4-E4-G4 \| D#4-G4-A#4 \| F4-A4-C5 \| G#4-C5-D#5 | cine, psych | asombro, giro | Saltos de tercera cromática: Hollywood y los Beatles. |
| backdoor | Backdoor dominante | I–bVII7–I–bVII7 | C · A#7 · C · A#7 | C4-E4-G4 \| A#4-D5-F5-G#5 \| C4-E4-G4 \| A#4-D5-F5-G#5 | jazz, soul | puerta trasera | bVII7 resolviendo a I: la resolución por la puerta de atrás. |
| line-cliche | Línea cliché | i–imaj7–i7–IV | Am · Amaj7 · Am7 · D | A4-C5-E5 \| A4-C#5-E5-G#5 \| A4-C5-E5-G5 \| D4-F#4-A4 | ballad, bond, soul | glamour oscuro | La voz interior baja cromática: James Bond en 4 acordes. |
| circle-4 | Círculo de quintas | vi–ii–V–I | Fm · Bm · E · A | F4-G#4-C5 \| B4-D5-F#5 \| E4-G#4-B4 \| A4-C#5-E5 | jazz, pop, clásica | inevitable | Cuatro saltos de quinta: la gravedad de la música tonal. |

## Cómo se combinan (las 5 leyes que lo explican todo)

1. **Gravedad de quintas**: V→I (y ii→V→I) es la resolución más fuerte de la
   música tonal; el círculo de quintas (vi–ii–V–I) encadena esa gravedad.
2. **Relativos intercambiables**: I↔vi, IV↔ii, V↔iii comparten dos notas —
   por eso la Axis (I–V–vi–IV) y la Sensible (vi–IV–I–V) son la misma familia
   girada, y por eso la rueda Camelot funciona: vecinos = 1 nota de diferencia.
3. **Préstamos que emocionan**: bVII (rock de estadio), bVI (asombro de cine),
   iv después de IV (la lágrima), III mayor en tonalidad mayor (Creep) — una
   sola nota fuera de la escala, colocada con intención, es un puñetazo emocional.
4. **El bajo manda**: mantén fundamentales con saltos de 4ª/5ª o líneas
   descendentes (Canon, línea cliché) y cualquier voicing encima sonará pro.
5. **Menor moderno**: pop/trap/reggaetón usan el menor NATURAL (VII y VI
   mayores, v menor, sin sensible); el V7 clásico queda para drama/flamenco/clásica.

## Plantilla para el generador

Entrada que entiende Bytgon (op `apply_progression` del Music Studio):

    { "op": "apply_progression", "id": "epic-minor", "bars_per_chord": 1, "repeat": 2 }
    { "op": "apply_progression", "roman": ["i","bII","VI","V"] }

El editor añade audición (▶ en TU tonalidad), sugerencias según el último
acorde que pongas, y la 🧭 Camelot para construirlas visualmente arrastrando
samples que suenan ya afinados a cada acorde.
