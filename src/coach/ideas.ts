import type { SceneKind } from '../ai/sceneEncoder';
import { thePercent } from '../utils/italian';
import type { CoachContext } from './context';
import type { Advice } from './techniques';

interface Idea extends Omit<Advice, 'strength' | 'seen' | 'idea'> {
  /** 0 = qui non ha senso, 1 = e' il suo momento. */
  fit: (c: CoachContext) => number;
  /** Cosa della scena la rende adatta; altrimenti basta il tipo di scena. */
  because?: (c: CoachContext) => string | null;
}

/* Fatti della scena usati per capire se uno spunto c'entra davvero. */
const light = (c: CoachContext) => c.scene.guess.light;
/** Si vede il terreno e l'obiettivo e' circa orizzontale: ha senso parlare di figure e sentieri. */
const walkable = (c: CoachContext) => c.scene.planes.ground !== null && Math.abs(c.pitch ?? 0) < 28;
const lookingUp = (c: CoachContext) => c.pitch !== null && c.pitch < -28;
const flatLight = (c: CoachContext) => light(c).overcast + light(c).harsh > 0.4 && c.scene.light.modelling < 0.45 && c.scene.attributes.light < 0.55;
/** Quanta linea obliqua c'e' gia' nella meta' bassa (bordi di strade, rive, muretti), in diagonali di foto. */
const lowDiagonal = (c: CoachContext) =>
  c.scene.lines.segments
    .filter((s) => Math.abs(s.angle) > 9 && Math.abs(s.angle) < 72 && (s.a.y + s.b.y) / 2 > 0.5)
    .reduce((sum, s) => sum + s.length, 0);
/** Non si propone di aggiungere cio' che nella foto c'e' gia': nel dubbio si tace. */
const already = {
  people: (c: CoachContext) => c.scene.faces.length > 0 || c.scene.guess.has.people > 0.12,
  path: (c: CoachContext) => c.scene.guess.has.path > 0.4 || (c.scene.lines.vanishing?.support ?? 0) > 0.45 || lowDiagonal(c) > 0.32,
  reflection: (c: CoachContext) => c.scene.guess.has.reflection > 0.3,
};
const clearSubject = (c: CoachContext) => c.scene.subject !== null && c.scene.subject.clarity > 0.55 && c.scene.subject.area < 0.45;

const threeQuarter: Idea = {
  id: 'three-quarter', group: 'profondita', sketch: 'three-quarter',
  hint: 'Spalle di tre quarti, viso verso di te', title: 'Torsione: spalle di lato, viso all’obiettivo',
  why: 'Di fronte le spalle formano un blocco largo e piatto. Ruotate di tre quarti creano una diagonale, un lato vicino e uno lontano: il corpo diventa tridimensionale.',
  how: 'Chiedi di puntare i piedi a 45° rispetto a te e di girare solo la testa verso l’obiettivo. Il peso sulla gamba più lontana ammorbidisce la posa.',
  fit: (c) => (!c.face ? 0.4 : Math.abs(c.face.yaw) < 0.3 && c.face.height < 0.4 ? 0.8 : 0),
  because: (c) => (c.face ? 'il viso è di fronte' : null),
};
const catchLight: Idea = {
  id: 'catch-light', group: 'luce', sketch: 'side-light',
  hint: 'Cerca un puntino di luce negli occhi', title: 'Accendi lo sguardo',
  why: 'Un riflesso chiaro nell’iride rende vivo il ritratto; senza, gli occhi sembrano spenti anche in una foto nitida.',
  how: 'Fai guardare verso la zona più luminosa (una finestra, il cielo aperto) tenendo il viso leggermente girato, finché vedi comparire il riflesso.',
  fit: (c) => (c.face && c.face.height > 0.12 ? ((c.scene.light.face?.level ?? 60) < 55 ? 0.85 : 0.6) : 0),
  because: () => 'il viso è abbastanza vicino da leggere gli occhi',
};
const shootThrough: Idea = {
  id: 'shoot-through', group: 'profondita', sketch: 'through',
  hint: 'Scatta attraverso foglie, vetro o una tenda', title: 'Scatta attraverso qualcosa',
  why: 'Un velo sfocato a pochi centimetri dall’obiettivo crea un piano in più: chi guarda ha la sensazione di essere lì, nascosto, e lo sguardo scivola sul soggetto.',
  how: 'Avvicina il telefono a un ramo, a un vetro o al bordo di una porta finché copre un angolo della foto, poi tocca il soggetto per metterlo a fuoco.',
  fit: (c) => (c.scene.planes.foreground ? 0.4 : 0.62),
  because: (c) => (c.scene.planes.foreground ? null : 'davanti al soggetto non c’è nulla'),
};
const waitGesture: Idea = {
  id: 'wait-gesture', group: 'composizione', sketch: 'wait',
  hint: 'Niente pose: aspetta un gesto', title: 'Il momento prima della posa',
  why: 'Un gesto (una risata, uno sguardo di lato, le mani che fanno qualcosa) dà una storia alla foto. La posa ferma la toglie.',
  how: 'Proponi qualcosa da fare, tieni il telefono già pronto e scatta tre o quattro volte mentre succede.',
  fit: (c) => (c.kind === 'child' ? 0.85 : c.kind === 'group' ? 0.68 : 0.5),
};
const walkToward: Idea = {
  id: 'walk-toward', group: 'profondita', sketch: 'stagger',
  hint: 'Falli camminare verso di te', title: 'In cammino, non in fila',
  why: 'Camminando ognuno finisce a una distanza diversa e le teste non sono più alla stessa altezza: il gruppo prende profondità e i sorrisi diventano veri.',
  how: 'Mandali dieci passi indietro, chiedi di venire verso di te parlando fra loro e scatta quando il primo è a circa tre metri.',
  fit: (c) => (c.inside === false ? 0.74 : 0),
  because: () => 'c’è più di una persona e siete all’aperto',
};
const eyeContact: Idea = {
  id: 'eye-contact', group: 'composizione', sketch: 'wait',
  hint: 'Fuoco sugli occhi e aspetta lo sguardo', title: 'Aspetta che ti guardi',
  why: 'Lo sguardo di un animale crea un legame immediato. Con gli occhi nitidi si perdona tutto il resto.',
  how: 'Tocca un occhio per mettere a fuoco, fai un piccolo suono insolito e scatta nell’istante in cui si volta verso la luce.',
  fit: () => 0.72,
};
const heroLow: Idea = {
  id: 'hero-low', group: 'profondita', sketch: 'eye-level',
  hint: 'Scendi al suo livello: sembrerà monumentale', title: 'Fallo sembrare grande',
  why: 'Dall’alto un oggetto è una cosa appoggiata lì. Dal basso, con lo sfondo lontano, diventa un protagonista con peso e volume.',
  how: 'Porta il telefono all’altezza della sua metà o più giù, a poca distanza, e inclina appena verso l’alto. Controlla che dietro ci sia spazio vuoto.',
  fit: (c) => (!clearSubject(c) || (c.kind === 'street' && c.scene.guess.scene.object < 0.12) || (c.pitch !== null && c.pitch < 4) ? 0 : c.pitch !== null && c.pitch > 14 ? 0.86 : 0.66),
  because: (c) => (c.pitch !== null && c.pitch > 14 ? 'lo riprendi dall’alto' : 'c’è un protagonista netto'),
};
const backLitFood: Idea = {
  id: 'back-light-food', group: 'luce', sketch: 'back-light',
  hint: 'Metti la finestra dietro al piatto', title: 'Controluce morbido sul cibo',
  why: 'Con la luce che arriva da dietro le superfici brillano, le salse sembrano lucide e il vapore si vede. Da davanti tutto diventa opaco.',
  how: 'Gira il piatto (o te stesso) finché la finestra sta dietro, spostata di lato. Se il davanti resta scuro, metti un tovagliolo bianco vicino all’obiettivo: rifletterà luce.',
  fit: (c) => (c.inside === false || light(c).backlit > 0.4 ? 0 : 0.78),
};
const tableLayers: Idea = {
  id: 'table-layers', group: 'profondita', sketch: 'planes',
  hint: 'Un bicchiere davanti, posate dietro', title: 'Apparecchia la profondità',
  why: 'Un oggetto sfocato davanti e uno dietro trasformano il piatto in una scena, e l’occhio trova subito dov’è il protagonista.',
  how: 'Metti un calice o un ramo di erbe a pochi centimetri dall’obiettivo, in un angolo, e il pane o le posate dietro. Il fuoco resta sul punto più goloso.',
  fit: (c) => ((c.pitch ?? 40) > 68 ? 0 : 0.7),
};
const handInFrame: Idea = {
  id: 'hand-in-frame', group: 'composizione', sketch: 'wait',
  hint: 'Aggiungi un gesto: una mano che versa o spezza', title: 'Il cibo mentre succede qualcosa',
  why: 'Una mano che versa l’olio o spezza il pane dice che qualcuno sta per mangiare: la foto passa da catalogo a racconto.',
  how: 'Fai entrare la mano da un angolo, muovila piano e scatta più volte: il momento migliore è quando il filo d’olio tocca il piatto.',
  fit: () => 0.58,
};
const translucent: Idea = {
  id: 'translucent', group: 'luce', sketch: 'back-light',
  hint: 'Controluce: accendi petali e foglie', title: 'Trasparenze',
  why: 'Foglie, petali e ali illuminati da dietro diventano lanterne: si vedono le venature e il colore si accende.',
  how: 'Mettiti dall’altra parte, con il sole (o la finestra) dietro e nascosto da un petalo, e scegli uno sfondo in ombra.',
  fit: (c) => (light(c).backlit > 0.4 ? 0.2 : light(c).harsh + light(c).golden > 0.3 ? 0.82 : 0.5),
  because: (c) => (light(c).harsh + light(c).golden > 0.3 ? 'c’è un sole diretto da sfruttare' : null),
};
const oneSharp: Idea = {
  id: 'one-sharp', group: 'profondita', sketch: 'through',
  hint: 'Uno nitido, gli altri sfocati davanti', title: 'Immergiti fra gli steli',
  why: 'Fiori o foglie sfocati davanti e dietro a uno solo nitido creano tre piani in pochi centimetri.',
  how: 'Infila il telefono tra gli steli, tocca un solo punto a 15–20 cm e lascia che i più vicini diventino macchie di colore.',
  fit: () => 0.7,
};
const againstSky: Idea = {
  id: 'against-sky', group: 'profondita', sketch: 'eye-level',
  hint: 'Dal basso, con il cielo come sfondo', title: 'Dal punto di vista di una formica',
  why: 'Ripreso da sotto, un fiore alto dieci centimetri diventa un albero, e il cielo toglie di mezzo tutto ciò che distrae.',
  how: 'Appoggia il telefono a terra capovolto, così l’obiettivo sfiora il suolo, e punta in su con il soggetto a un palmo.',
  fit: (c) => (c.inside !== false || lookingUp(c) ? 0 : (c.pitch ?? 0) > 20 ? 0.76 : 0.5),
};
const humanScale: Idea = {
  id: 'human-scale', group: 'profondita', sketch: 'scale',
  hint: 'Aggiungi una persona piccola per la scala', title: 'Una figura per misurare lo spazio',
  why: 'Senza riferimenti l’occhio non sa quanto è grande ciò che vede. Una figura piccola e lontana rende immenso tutto il resto.',
  how: 'Fai camminare qualcuno fino a metà scena, meglio se con un capo di colore vivo, e mettilo su uno dei terzi con spazio davanti ai suoi passi.',
  fit: (c) => (!walkable(c) || already.people(c) ? 0 : c.scene.planes.far > 0.3 ? 0.7 : 0.5),
  because: (c) => (c.scene.planes.far > 0.3 ? 'lo spazio è ampio e non vedo figure che ne diano la misura' : null),
};
const sCurve: Idea = {
  id: 's-curve', group: 'profondita', sketch: 's-curve',
  hint: 'Trova un sentiero o una riva che entri da un angolo', title: 'Una linea che entra e si perde',
  why: 'Un sentiero, una riva o un muretto che parte da un angolo e curva verso il fondo guida l’occhio passo passo: è profondità costruita con il disegno.',
  how: 'Mettiti in modo che la linea entri dall’angolo in basso e punti verso il soggetto o l’orizzonte. Dall’alto la curva si legge meglio.',
  fit: (c) => (!walkable(c) || already.path(c) ? 0 : 0.66),
};
const compress: Idea = {
  id: 'compress-planes', group: 'profondita', sketch: 'planes',
  hint: 'Prova lo zoom 2×: i piani si sovrappongono', title: 'Comprimi le distanze',
  why: 'Da lontano e con lo zoom, colline, alberi e case si accostano come quinte di un teatro: ogni piano ha un tono diverso e la profondità si conta a strati.',
  how: 'Fai qualche passo indietro, usa lo zoom ottico 2× o 3× e cerca almeno tre fasce una dietro l’altra, dalla più scura alla più chiara.',
  fit: (c) => (lookingUp(c) || c.scene.planes.far < 0.35 ? 0 : 0.62),
  because: (c) => `${thePercent(c.scene.planes.far)} della scena è lontano`,
};
const hazeLayers: Idea = {
  id: 'haze-layers', group: 'luce', sketch: 'planes',
  hint: 'Torna con la foschia: stacca un piano dall’altro', title: 'La foschia è un pennello',
  why: 'L’aria umida del mattino schiarisce ciò che è lontano: ogni collina diventa più pallida di quella davanti e la distanza si vede davvero.',
  how: 'Vieni nella prima ora di luce dopo una notte fresca, mettiti in alto e in controluce, ed esponi per la parte più chiara.',
  fit: (c) => (light(c).fog > 0.3 || lookingUp(c) || c.scene.planes.far < 0.4 ? 0 : 0.5),
};
const canopy: Idea = {
  id: 'canopy', group: 'composizione', sketch: 'lines',
  hint: 'Cerca dove le linee si incontrano in alto', title: 'Il punto in cui tutto converge',
  why: 'Guardando in su, tronchi e muri corrono verso uno stesso punto. Se quel punto sta dentro la foto, l’occhio cade verso l’alto e la vertigine si sente.',
  how: 'Mettiti vicino a un tronco o a un angolo, telefono quasi a piombo verso il cielo, e gira su te stesso finché le linee si incontrano su un terzo o al centro.',
  fit: (c) => (lookingUp(c) ? 0.85 : 0),
  because: () => 'stai guardando verso l’alto',
};
const raking: Idea = {
  id: 'raking-light', group: 'luce', sketch: 'low-sun',
  hint: 'Torna con il sole di lato: emerge la materia', title: 'Luce radente per i rilievi',
  why: 'Quando la luce sfiora una superficie ogni rilievo proietta un’ombra: pietra, legno, solchi e colline diventano quasi tattili.',
  how: 'Le prime e le ultime due ore del giorno sono quelle buone: scegli il momento in cui il sole sta di lato rispetto a te, non alle spalle.',
  fit: (c) => (c.inside || light(c).night > 0.4 || light(c).golden > 0.45 ? 0 : flatLight(c) ? 0.74 : 0.42),
  because: (c) => (flatLight(c) ? 'la luce di adesso appiattisce i rilievi' : null),
};
const reflection: Idea = {
  id: 'reflection', group: 'composizione', sketch: 'reflection',
  hint: 'Abbassati a filo: cerca un riflesso', title: 'Raddoppia la scena',
  why: 'Una pozzanghera, un vetro o l’acqua ferma ripetono luci e forme: la foto guadagna simmetria e un secondo piano di lettura.',
  how: 'Capovolgi il telefono e portalo quasi a toccare la superficie. Due centimetri d’acqua bastano per riflettere un intero palazzo.',
  fit: (c) => (c.inside || lookingUp(c) || already.reflection(c) ? 0 : light(c).night + light(c).overcast + light(c).golden > 0.45 ? 0.64 : 0.44),
};
const breakPattern: Idea = {
  id: 'break-pattern', group: 'composizione', sketch: 'one-hero',
  hint: 'Trova l’elemento che rompe il motivo', title: 'Una sola eccezione',
  why: 'Finestre, ringhiere e piastrelle ripetute ipnotizzano. Un solo elemento diverso (una persiana aperta, un gatto, un colore) diventa subito il protagonista.',
  how: 'Riempi tutta la foto con la ripetizione, senza cielo né marciapiede, e metti l’eccezione su uno dei terzi.',
  fit: (c) => (c.scene.planes.frontalWall ? 0.78 : !c.scene.planes.ground && c.scene.lines.segments.length > 14 ? 0.62 : 0),
  because: () => 'davanti a te c’è una superficie con forme che si ripetono',
};
const enterLight: Idea = {
  id: 'enter-light', group: 'luce', sketch: 'wait',
  hint: 'Aspetta che qualcuno entri nella luce', title: 'Trova la luce, poi aspetta',
  why: 'Una lama di sole fra due palazzi è un palcoscenico: quando qualcuno ci passa, la figura si accende e tutto il resto va in ombra.',
  how: 'Inquadra la zona illuminata, tocca il punto più chiaro per scurire il resto e resta fermo finché una persona la attraversa.',
  fit: (c) => (light(c).harsh + light(c).golden + light(c).night > 0.4 && c.scene.light.contrast > 62 ? 0.76 : 0),
  because: () => 'ci sono zone di luce e ombra ben divise',
};
const wetSand: Idea = {
  id: 'wet-sand', group: 'profondita', sketch: 's-curve',
  hint: 'Aspetta l’onda che si ritira: disegna linee', title: 'Fai disegnare il mare',
  why: 'L’acqua che si ritira lascia righe bianche che corrono verso l’orizzonte: linee guida naturali, diverse a ogni onda.',
  how: 'Mettiti sulla riva con il telefono basso, aspetta che l’onda cominci a tornare indietro e scatta a raffica.',
  fit: (c) => (c.scene.planes.near > 0.12 || (c.pitch ?? 0) > 6 ? 0.74 : 0.46),
};
const blueHour: Idea = {
  id: 'blue-hour', group: 'luce', sketch: 'blue-hour',
  hint: 'Resta: il meglio arriva 15 minuti dopo', title: 'Aspetta l’ora blu',
  why: 'Dopo il tramonto il cielo diventa blu profondo mentre le luci artificiali restano calde: il contrasto di temperatura crea profondità da solo.',
  how: 'Appoggia il telefono a un muretto o tienilo con due mani e scatta fra 10 e 25 minuti dopo il tramonto. Includi una finestra o un lampione acceso.',
  fit: () => 0.8,
};
const turnAroundSunset: Idea = {
  id: 'turn-around', group: 'luce', sketch: 'rim',
  hint: 'Girati: guarda cosa illumina il tramonto', title: 'La luce migliore è alle tue spalle',
  why: 'Tutti fotografano il sole, ma quella luce calda e bassa sta modellando case, alberi e volti dalla parte opposta.',
  how: 'Voltati di 180° e cerca qualcosa di chiaro che riceva la luce di lato: le ombre lunghe faranno il resto.',
  fit: () => 0.64,
};
const roomCorner: Idea = {
  id: 'room-corner', group: 'profondita', sketch: 'corner',
  hint: 'Mettiti in un angolo, all’altezza del petto', title: 'Dall’angolo la stanza si apre',
  why: 'Da un angolo si vedono tre pareti: pavimento e soffitto convergono e la stanza diventa uno spazio, non un muro.',
  how: 'Spalle nell’angolo, telefono all’altezza del petto e ben verticale. Lascia un mobile vicino al bordo per dare il primo piano.',
  fit: (c) => (c.scene.planes.frontalWall || c.scene.planes.recession === 0 ? 0.8 : 0.45),
};
const doorway: Idea = {
  id: 'doorway', group: 'profondita', sketch: 'frame',
  hint: 'Scatta da dentro la porta accanto', title: 'Attraverso la soglia',
  why: 'Lo stipite scuro della porta incornicia la stanza illuminata e fa percepire la distanza fra un ambiente e l’altro.',
  how: 'Fai due passi indietro nella stanza accanto finché lo stipite entra ai lati, ed esponi per la parte illuminata.',
  fit: () => 0.64,
};
const oneWindow: Idea = {
  id: 'one-window', group: 'luce', sketch: 'side-light',
  hint: 'Spegni le lampade: lascia solo la finestra', title: 'Una sola fonte di luce',
  why: 'Lampade e finestra insieme danno colori sporchi e cancellano le ombre. Con la sola finestra c’è un lato chiaro e uno scuro: i volumi e la profondità si leggono.',
  how: 'Spegni tutto, mettiti con la finestra di lato e tocca la zona più chiara: la parte in ombra può restare scura.',
  fit: (c) => (c.inside && light(c).night < 0.4 ? 0.66 : 0),
};

const IDEAS: Partial<Record<SceneKind, readonly Idea[]>> = {
  person: [threeQuarter, catchLight, shootThrough, waitGesture],
  child: [waitGesture, shootThrough, catchLight],
  group: [walkToward, waitGesture, shootThrough],
  animal: [eyeContact, heroLow, shootThrough],
  food: [backLitFood, tableLayers, handInFrame],
  flower: [translucent, oneSharp, againstSky],
  landscape: [humanScale, sCurve, compress, raking, hazeLayers, canopy],
  sea: [wetSand, humanScale, reflection, compress],
  sunset: [blueHour, turnAroundSunset, humanScale],
  architecture: [breakPattern, humanScale, reflection, raking, canopy],
  street: [heroLow, enterLight, reflection, shootThrough, humanScale],
  interior: [roomCorner, oneWindow, doorway],
  object: [heroLow, oneWindow, shootThrough],
};

const KIND_LABEL: Partial<Record<SceneKind, string>> = {
  person: 'è un ritratto', child: 'c’è un bambino', group: 'è un gruppo', animal: 'è un animale', food: 'è un piatto', flower: 'è natura da vicino',
  landscape: 'è un paesaggio', sea: 'è una scena di mare', sunset: 'è un tramonto', architecture: 'è un edificio', street: 'è una scena di strada',
  interior: 'è un interno', object: 'è un oggetto',
};

export const WORTH_SAYING = 0.45;
/** Dopo lo scatto, se non c'e' proprio altro da dire, va bene anche uno spunto meno mirato. */
export const BETTER_THAN_NOTHING = 0.3;

/** Spunti adatti a questa scena, dal piu' utile. Non segnalano errori: aprono possibilita'. */
export function ideasFor(context: CoachContext, minimum = WORTH_SAYING): Advice[] {
  const label = KIND_LABEL[context.kind];
  if (!label) return [];
  const sure = context.people || context.scene.guess.scene[context.kind] > 0.35;
  if (!sure) return [];
  return (IDEAS[context.kind] ?? [])
    .map((idea) => ({ idea, fit: idea.fit(context) }))
    .filter(({ fit }) => fit >= minimum)
    .sort((a, b) => b.fit - a.fit)
    .map(({ idea: { fit: _fit, because, ...advice }, fit }) => ({ ...advice, idea: true, strength: 0.2 + fit * 0.2, seen: [because?.(context) ?? label] }));
}
