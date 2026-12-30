import type { Point } from '../ai/faces';
import { thePercent } from '../utils/italian';
import type { CoachContext } from './context';

export type AdviceGroup = 'profondita' | 'luce' | 'composizione';

/** Disegno esplicativo mostrato accanto al consiglio. */
export type Sketch =
  | 'planes' | 'detach' | 'oblique' | 'lines' | 'frame' | 'stagger' | 'eye-level' | 'plate'
  | 'side-light' | 'shade' | 'turn-around' | 'dark-background' | 'low-sun' | 'rim' | 'silhouette' | 'less-sky'
  | 'three-quarter' | 'through' | 'scale' | 'reflection' | 'wait' | 'back-light' | 's-curve' | 'corner' | 'blue-hour'
  | 'look-room' | 'step-aside' | 'raise' | 'closer' | 'center' | 'exclude' | 'contrast' | 'thirds' | 'one-hero' | 'upright';

export interface Advice {
  id: string;
  group: AdviceGroup;
  /** 0..1: quanto e' utile qui e ora. */
  strength: number;
  /** Frase breve per il mirino. */
  hint: string;
  title: string;
  why: string;
  how: string;
  /** Cosa l'app ha visto: almeno due indizi concordi. */
  seen: string[];
  sketch: Sketch;
  /** Punto della foto a cui si riferisce, se c'e'. */
  target?: Point;
  /** Spunto creativo legato al tipo di scena, non un difetto trovato nella foto. */
  idea?: boolean;
}

type Technique = (context: CoachContext) => Advice | null;

const unit = (value: number) => Math.min(1, Math.max(0, value));
/** 0 a `from`, 1 a `to` (anche decrescente). */
const ramp = (value: number, from: number, to: number) => unit((value - from) / (to - from));
const sideOf = (x: number) => (x < 0.5 ? 'sinistra' : 'destra');
const placeOf = ({ x, y }: Point) => {
  const vertical = y < 0.34 ? 'in alto' : y > 0.66 ? 'in basso' : '';
  const horizontal = x < 0.36 ? 'a sinistra' : x > 0.64 ? 'a destra' : '';
  return [vertical, horizontal].filter(Boolean).join(' ') || 'al centro';
};

/** Tiene solo gli indizi veri; con meno di due il consiglio non parte. */
function evidence(...items: [boolean, string][]): string[] | null {
  const seen = items.filter(([ok]) => ok).map(([, text]) => text);
  return seen.length >= 2 ? seen : null;
}

const SUBJECT_NAME: Partial<Record<CoachContext['kind'], string>> = {
  person: 'la persona', child: 'il bambino', group: 'il gruppo', animal: 'l’animale', food: 'il piatto',
};
const subjectName = (c: CoachContext) => SUBJECT_NAME[c.kind] ?? 'il soggetto';

/* ---------- Profondita' ---------- */

const addForeground: Technique = (c) => {
  const { planes, lines } = c.scene;
  const wide = c.open + (c.kind === 'street' ? 0.5 : 0);
  const empty = planes.foreground === null;
  const seen = evidence(
    [planes.far > 0.3, `${thePercent(planes.far)} della foto è lontano`],
    [empty, 'nessun elemento vicino che faccia da appoggio'],
    [planes.near < 0.3 && empty, 'il primo piano è vuoto'],
    [lines.horizon !== null, 'un orizzonte ampio'],
  );
  if (!seen || wide < 0.45 || !empty || (c.pitch ?? 0) < -12) return null;
  const example =
    c.kind === 'sea' ? 'uno scoglio, una barca, la schiuma dell’onda'
    : c.kind === 'street' ? 'una bici, una ringhiera, una pozzanghera'
    : c.kind === 'sunset' ? 'dei rami, uno steccato, una sagoma'
    : 'dei fiori, una roccia, un tronco';
  return {
    id: 'add-foreground', group: 'profondita', sketch: 'planes', seen,
    strength: 0.5 + 0.3 * ramp(planes.far, 0.3, 0.65) + 0.2 * ramp(planes.near, 0.35, 0.1),
    hint: 'Abbassati: metti qualcosa in primo piano',
    title: 'Costruisci tre piani',
    why: 'Un paesaggio tutto lontano sembra una cartolina piatta. Con qualcosa di vicino, qualcosa a metà e il fondo, l’occhio misura le distanze e la foto diventa profonda.',
    how: `Scendi con il telefono a 30–50 cm da terra e avvicinati a un elemento (${example}): deve occupare il terzo basso. Tocca lo schermo a metà scena per tenere a fuoco il resto.`,
  };
};

const detachBackground: Technique = (c) => {
  const { subject, planes, color } = c.scene;
  if (!subject || subject.clarity < 0.45 || subject.area > 0.62 || subject.area < 0.03 || c.open > 0.5) return null;
  if (!c.people && !['animal', 'object', 'flower', 'food'].includes(c.kind)) return null;
  if (c.kind === 'food' && (c.pitch ?? 60) > 35) return null;
  // Primissimo piano: attorno al punto guardato c'e' ancora il soggetto, non lo sfondo.
  if (!c.people && planes.near > 0.6) return null;
  const seen = evidence(
    [subject.separation < 0.32, 'soggetto e sfondo quasi alla stessa distanza'],
    [planes.spread < 0.62, 'poca profondità nella scena'],
    [color.subjectContrast < 22, 'colori simili fra soggetto e sfondo'],
    [c.scene.attributes.depth < 0.45, 'sfondo nitido quanto il soggetto'],
  );
  if (!seen || subject.separation >= 0.32) return null;
  const who = subjectName(c);
  return {
    id: 'detach-background', group: 'profondita', sketch: 'detach', seen, target: subject.focus,
    strength: 0.45 + 0.35 * ramp(subject.separation, 0.32, 0.05) + 0.2 * ramp(planes.spread, 0.7, 0.3),
    hint: c.people ? 'Due o tre passi avanti, via dallo sfondo' : 'Allontana il soggetto dallo sfondo',
    title: 'Stacca il soggetto dallo sfondo',
    why: `Adesso ${who} e lo sfondo sono incollati sullo stesso piano, quindi l’immagine sembra bidimensionale. La distanza crea sfocatura, ombre separate e un vero “davanti” e “dietro”.`,
    how: c.people
      ? `Chiedi di fare due o tre passi in avanti, lontano ${c.scene.planes.frontalWall ? 'dal muro' : 'da ciò che c’è dietro'}, poi avvicinati anche tu. Più sei vicino e più lo sfondo è lontano, più si sfoca.`
      : 'Sposta il soggetto (o spostati tu) in modo che dietro ci sia spazio vuoto per qualche metro, poi avvicinati: lo sfondo si ammorbidisce da solo.',
  };
};

const obliqueFacade: Technique = (c) => {
  const { planes, lines } = c.scene;
  const oblique = lines.segments.filter((s) => Math.abs(s.angle) > 14 && Math.abs(s.angle) < 72).length;
  const straight = lines.segments.filter((s) => Math.abs(s.angle) < 8 || Math.abs(s.angle) > 82).length;
  // Una facciata molto simmetrica e' una scelta: meglio curarne il centro (vedi centerSymmetry).
  if (c.people || c.built < 0.5 || lines.symmetry.strength > 0.62) return null;
  const seen = evidence(
    [planes.frontalWall, 'una superficie ripresa di fronte'],
    [planes.spread < 0.4, 'tutto alla stessa distanza'],
    [straight >= 8 && straight > oblique * 2.2, 'linee solo orizzontali e verticali'],
  );
  if (!seen || planes.spread > 0.55) return null;
  return {
    id: 'oblique-facade', group: 'profondita', sketch: 'oblique', seen,
    strength: 0.5 + 0.3 * ramp(planes.spread, 0.5, 0.15) + (planes.frontalWall ? 0.2 : 0),
    hint: 'Spostati di lato: riprendila a 45°',
    title: 'Trova l’angolo: da piatta a tridimensionale',
    why: 'Di fronte, una facciata è un rettangolo. Di tre quarti le sue linee convergono, un lato va in ombra e l’edificio acquista volume.',
    how: 'Cammina verso uno spigolo finché vedi due lati insieme, avvicinati alla parete più vicina e lascia che le linee corrano verso il fondo dell’inquadratura.',
  };
};

const useVanishing: Technique = (c) => {
  const { lines, subject, planes } = c.scene;
  const v = lines.vanishing;
  if (!v || v.support < 0.45 || v.count < 6 || planes.spread < 0.5) return null;
  if (v.point.x < 0.08 || v.point.x > 0.92 || v.point.y < 0.1 || v.point.y > 0.85) return null;
  const p = c.scene.guess.scene;
  const place = p.landscape + p.sea + p.sunset + p.architecture + p.street + p.interior;
  // In un primo piano le "linee" sono baffi, stoffe e ombre: la fuga conta solo dove c'e' un luogo.
  if (place < 0.25 && v.count < 12) return null;
  const crowded = c.scene.faces.length > 0 || c.scene.guess.has.people > 0.3;
  // Si puo' spostare una persona o un animale, non un mobile; e i passanti esistono solo all'aperto.
  const clear = subject !== null && subject.clarity > 0.5 && subject.area < 0.35 && (c.people || c.kind === 'animal' || subject.source === 'tap');
  if (!clear && (crowded || !['street', 'architecture', 'landscape'].includes(c.kind))) return null;
  const distance = clear ? Math.hypot(subject.focus.x - v.point.x, (subject.focus.y - v.point.y) * 0.8) : 0;
  const seen = evidence(
    [true, `${v.count} linee che corrono verso lo stesso punto`],
    [planes.far > 0.15, 'profondità che si apre sul fondo'],
    [clear && distance > 0.24, 'il soggetto è fuori dalla fuga'],
  );
  if (!seen || (clear && distance <= 0.24)) return null;
  const side = clear ? sideOf(v.point.x - subject.focus.x + 0.5) : sideOf(v.point.x);
  return {
    id: clear ? 'subject-on-vanishing' : 'fill-vanishing', group: 'profondita', sketch: 'lines', seen, target: v.point,
    strength: 0.42 + 0.35 * ramp(v.support, 0.45, 0.85) + 0.2 * ramp(v.count, 6, 14),
    hint: clear ? `Porta il soggetto verso ${side}, dove vanno le linee` : 'Metti qualcuno dove convergono le linee',
    title: 'Fai lavorare le linee di fuga',
    why: 'Le linee che convergono trascinano lo sguardo in fondo alla scena. Se lì c’è il soggetto lo indicano come frecce; se non c’è nulla, l’occhio arriva e resta deluso.',
    how: clear
      ? `Spostati lateralmente finché ${subjectName(c)} cade sul punto di fuga (segnato sul mirino), oppure chiedigli di muoversi verso ${side}.`
      : 'Aspetta che passi una persona, una bici o un’auto vicino al punto di fuga, oppure spostati finché un elemento interessante cade lì.',
  };
};

const naturalFrame: Technique = (c) => {
  const { planes, lines, light, attributes } = c.scene;
  if (c.people || c.open + c.built < 0.6 || planes.foreground) return null;
  const seen = evidence(
    [planes.far > 0.45, `${thePercent(planes.far)} della foto è sul fondo`],
    [attributes.content < 0.55, 'scena un po’ spoglia ai bordi'],
    [light.surroundL > 60 && lines.segments.length < 40, 'cielo o fondo uniforme'],
  );
  if (!seen || planes.far < 0.45) return null;
  return {
    id: 'natural-frame', group: 'profondita', sketch: 'frame', seen,
    strength: 0.34 + 0.24 * ramp(planes.far, 0.45, 0.8) + 0.14 * ramp(attributes.content, 0.5, 0.15),
    hint: 'Incornicia: cerca un ramo o un arco davanti',
    title: 'Una cornice dentro la foto',
    why: 'Un bordo vicino e scuro (rami, un portone, una finestra) dice all’occhio “stai guardando attraverso”: aggiunge un piano e nasconde le zone vuote.',
    how: 'Fai qualche passo indietro finché un ramo, un arco o un portico entra ai lati o in alto. Lascialo in ombra e fuori fuoco: deve accompagnare, non rubare la scena.',
  };
};

const staggerGroup: Technique = (c) => {
  if (c.kind !== 'group' || !c.face) return null;
  const { faces, planes } = c.scene;
  const main = faces.filter((f) => f.height > c.face!.height * 0.55);
  if (main.length < 3 || main.length > 9) return null;
  const heights = main.map((f) => f.y + f.height / 2);
  const range = Math.max(...heights) - Math.min(...heights);
  const mean = main.reduce((s, f) => s + f.height, 0) / main.length;
  const sizes = main.map((f) => f.height);
  const seen = evidence(
    [range < mean * 0.9, 'volti tutti alla stessa altezza'],
    [Math.min(...sizes) / Math.max(...sizes) > 0.72, 'tutti alla stessa distanza'],
    [planes.spread < 0.6, 'poca profondità attorno'],
  );
  if (!seen || range >= mean * 0.9) return null;
  return {
    id: 'stagger-group', group: 'profondita', sketch: 'stagger', seen,
    strength: 0.5 + 0.3 * ramp(range, mean * 0.9, mean * 0.2),
    hint: 'Disponili su due piani, non in fila',
    title: 'Dalla fila al triangolo',
    why: 'Le teste allineate formano una riga e la foto sembra un documento. Volti ad altezze e distanze diverse creano triangoli, e l’occhio passa dall’uno all’altro.',
    how: 'Fai sedere o abbassare qualcuno davanti, porta uno o due mezzo passo indietro e chiedi di avvicinare le spalle. Metti a fuoco chi sta davanti.',
  };
};

const eyeLevel: Technique = (c) => {
  if (c.pitch === null || !['child', 'animal', 'flower'].includes(c.kind)) return null;
  const certain = c.scene.guess.scene[c.kind] > 0.45 || c.people;
  const limit = c.kind === 'flower' ? 32 : 20;
  if (!certain || c.pitch < limit) return null;
  const { subject, planes } = c.scene;
  const seen = evidence(
    [true, c.pitchSource === 'sensor' ? `telefono inclinato in basso di ${Math.round(c.pitch)}°` : 'il telefono guarda verso il basso'],
    [planes.ground !== null, 'lo sfondo è il pavimento o il terreno'],
    [subject !== null && subject.separation < 0.5, 'il soggetto si confonde con ciò che ha sotto'],
    [c.kind === 'child', 'un bambino visto dall’alto'],
    [c.kind === 'animal', 'un animale visto dall’alto'],
  );
  if (!seen) return null;
  const flower = c.kind === 'flower';
  return {
    id: 'eye-level', group: 'profondita', sketch: 'eye-level', seen, target: subject?.focus,
    strength: 0.6 + 0.35 * ramp(c.pitch, limit, 50),
    hint: flower ? 'Scendi alla sua altezza, quasi a terra' : 'Scendi all’altezza dei suoi occhi',
    title: 'Mettiti al suo livello',
    why: 'Dall’alto lo sfondo è il pavimento e il soggetto sembra piccolo e schiacciato. Alla sua altezza lo sfondo si allontana, si sfoca, e chi guarda entra nel suo mondo.',
    how: flower
      ? 'Porta il telefono di fianco al soggetto, quasi a terra, e cerca dietro qualcosa di lontano: prende volume e lo sfondo diventa una macchia morbida.'
      : 'Inginocchiati o appoggia i gomiti a terra finché l’obiettivo è davanti ai suoi occhi. Se serve, capovolgi il telefono così la fotocamera sta in basso.',
  };
};

const plateAngle: Technique = (c) => {
  if (c.kind !== 'food' || c.scene.guess.scene.food < 0.5 || c.pitch === null) return null;
  const between = c.pitch > 56 && c.pitch < 80;
  if (!between) return null;
  const seen = evidence(
    [true, c.pitchSource === 'sensor' ? `telefono a ${Math.round(c.pitch)}°` : 'il piatto è ripreso a mezza strada fra il fianco e l’alto'],
    [c.scene.planes.spread < 0.5, 'il piatto risulta schiacciato'],
    [c.scene.light.modelling < 0.35, 'poche ombre a disegnare il volume'],
  );
  if (!seen) return null;
  return {
    id: 'plate-angle', group: 'profondita', sketch: 'plate', seen,
    strength: 0.62 + 0.2 * ramp(Math.abs(c.pitch - 68), 12, 0),
    hint: 'Scendi a 45°: il piatto prende volume',
    title: 'Scegli: 45° oppure a piombo',
    why: 'A mezza strada il piatto non è né una composizione grafica né un oggetto tridimensionale. A 45° si vedono altezza, strati e bordo, come quando sei seduto a tavola.',
    how: 'Abbassa il telefono a 45° e avvicinati al bordo più bello. Solo se il piatto è basso e colorato conviene l’opposto: perfettamente dall’alto.',
  };
};

/* ---------- Luce ---------- */

const sideLightFace: Technique = (c) => {
  const light = c.scene.light.face;
  if (!light || !c.face || c.face.height < 0.08) return null;
  const { guess, light: scene } = c.scene;
  const seen = evidence(
    [light.ratio < 1.16, 'i due lati del viso sono illuminati allo stesso modo'],
    [guess.light.overcast + guess.light.indoor > 0.45, 'luce diffusa senza direzione'],
    [scene.contrast < 62, 'poche ombre nella scena'],
    [light.level > 72, 'pelle molto chiara, quasi senza sfumature'],
  );
  if (!seen || light.ratio >= 1.16 || light.level < 34) return null;
  return {
    id: 'side-light-face', group: 'luce', sketch: 'side-light', seen, target: c.scene.subject?.focus,
    strength: 0.5 + 0.3 * ramp(light.ratio, 1.16, 1.02) + 0.12 * ramp(c.face.height, 0.08, 0.25),
    hint: c.inside ? 'Viso di tre quarti verso la finestra' : 'Viso di tre quarti verso la luce',
    title: 'Scolpisci il viso con la luce laterale',
    why: 'Con la stessa luce su entrambe le guance il volto è piatto come una fototessera. Una guancia chiara e l’altra in penombra disegnano naso, zigomi e mascella.',
    how: c.inside
      ? 'Porta la persona a un metro da una finestra, spegni la luce del soffitto e falla ruotare finché la finestra le sta di tre quarti: sulla guancia lontana deve comparire un’ombra morbida.'
      : c.inside === null
        ? 'Trova la luce più forte che hai intorno (una finestra, un’apertura, il cielo) e fai ruotare il viso finché gli arriva di tre quarti: sulla guancia lontana deve comparire un’ombra morbida.'
        : 'Con il cielo coperto cerca un muro, un portone o un albero che faccia ombra da un lato: la luce arriverà dall’altro. Poi fai ruotare il viso di circa 45°.',
  };
};

const openShade: Technique = (c) => {
  const light = c.scene.light.face;
  if (!light || !c.face) return null;
  const { guess } = c.scene;
  const seen = evidence(
    [light.darkEyes, 'occhi in ombra'],
    [light.ratio > 3, 'mezzo viso bruciato e mezzo nero'],
    [guess.light.harsh > 0.45, 'sole alto e diretto'],
    [c.scene.light.clippedHigh > 0.02, 'zone bianche senza dettaglio'],
  );
  if (!seen || c.inside || (!light.darkEyes && light.ratio <= 3)) return null;
  return {
    id: 'open-shade', group: 'luce', sketch: 'shade', seen, target: c.scene.subject?.focus,
    strength: 0.58 + 0.2 * ramp(light.ratio, 2.4, 5) + (light.darkEyes && guess.light.harsh > 0.45 ? 0.2 : 0),
    hint: 'Luce dura sul viso: vai al bordo dell’ombra',
    title: 'Ombra aperta: la luce dei ritratti',
    why: 'Il sole alto scava ombre nere sotto occhi, naso e mento. Appena dentro il bordo dell’ombra la luce arriva dal cielo, morbida ma ancora con una direzione.',
    how: 'Spostatevi sotto un portico, una tenda o un albero, a un passo dal bordo, con il viso rivolto verso l’esterno. Se non c’è ombra, metti il sole alle sue spalle.',
  };
};

const backlitFace: Technique = (c) => {
  const { light, guess } = c.scene;
  if (!c.face || !light.face) return null;
  const gap = light.surroundL - light.face.level;
  const seen = evidence(
    [gap > 22, 'sfondo molto più chiaro del viso'],
    [light.face.level < 44, 'viso in ombra'],
    [guess.light.backlit > 0.3, 'luce alle spalle'],
    [light.clippedHigh > 0.03, 'sfondo bruciato'],
  );
  if (!seen || gap <= 22 || light.face.level >= 52) return null;
  return {
    id: 'backlit-face', group: 'luce', sketch: 'turn-around', seen, target: c.scene.subject?.focus,
    strength: 0.6 + 0.3 * ramp(gap, 22, 45),
    hint: 'Viso in ombra: gira attorno di mezzo giro',
    title: 'Usa la luce che hai alle spalle',
    why: 'L’occhio va sempre al punto più chiaro: qui è lo sfondo, non il viso. Il telefono espone per quello e la persona diventa una sagoma.',
    how: 'Scambiatevi di posto, così la luce cade sul viso. Se vuoi tenere il controluce, tocca il viso per schiarirlo e metti dietro qualcosa di scuro: resterà un contorno luminoso sui capelli.',
  };
};

const darkerBackground: Technique = (c) => {
  const { light, subject, guess } = c.scene;
  // Dietro un ponte o un palazzo lo sfondo non si sceglie: li' il controluce e' un'altra storia.
  if (c.people || !subject || subject.clarity < 0.5 || subject.area > 0.55 || c.open > 0.5 || (c.kind === 'architecture' && subject.source !== 'tap')) return null;
  const gap = light.surroundL - light.subjectL;
  const seen = evidence(
    [gap > 20, 'lo sfondo è più luminoso del soggetto'],
    [light.hotspot !== null, 'una zona quasi bianca attira l’occhio'],
    [guess.light.backlit > 0.3, 'luce alle spalle del soggetto'],
    [light.clippedHigh > 0.04, 'bianchi senza dettaglio'],
  );
  if (!seen || gap <= 20) return null;
  return {
    id: 'darker-background', group: 'luce', sketch: 'dark-background', seen, target: subject.focus,
    strength: 0.48 + 0.35 * ramp(gap, 20, 48) + 0.1 * ramp(subject.clarity, 0.5, 1),
    hint: 'Cerca uno sfondo in ombra dietro al soggetto',
    title: 'Il soggetto dev’essere il punto più luminoso',
    why: 'Lo sguardo corre alla zona più chiara. Se è lo sfondo, il soggetto si spegne; se dietro c’è ombra, sembra uscire dalla foto.',
    how: 'Spostati di lato o abbassati finché dietro al soggetto cade qualcosa di scuro: una siepe, un portone, una parete in ombra. Bastano spesso due passi.',
  };
};

const sideLightObject: Technique = (c) => {
  const { light, subject, guess } = c.scene;
  if (c.people || !subject || subject.clarity < 0.5 || !['food', 'object', 'flower', 'architecture', 'animal'].includes(c.kind)) return null;
  const seen = evidence(
    [light.modelling < 0.16, 'nessuna ombra che disegni i volumi'],
    [light.contrast < 58, 'contrasto basso'],
    [guess.light.overcast + guess.light.indoor > 0.5, 'luce uniforme'],
    [c.scene.attributes.light < 0.35, 'la luce è il punto debole della scena'],
  );
  if (!seen || light.modelling >= 0.16 || seen.length < 3) return null;
  const building = c.kind === 'architecture';
  return {
    id: 'side-light-object', group: 'luce', sketch: 'side-light', seen, target: subject.focus,
    strength: (0.44 + 0.2 * ramp(c.scene.attributes.light, 0.35, 0.05) + 0.2 * ramp(light.contrast, 58, 30)) * (0.6 + 0.4 * ramp(guess.scene[c.kind], 0.3, 0.65)),
    hint: building ? 'Cerca il lato con le ombre' : 'Gira attorno: un lato deve restare in ombra',
    title: 'Cerca le ombre: sono loro a dare volume',
    why: 'Ciò che è illuminato di fronte mostra solo la sua sagoma. Con la luce di lato compaiono le ombre proprie, e la superficie diventa tonda, ruvida, reale.',
    how: building
      ? 'Gira attorno all’edificio finché una facciata è al sole e l’altra in ombra, oppure torna quando il sole è basso e radente.'
      : c.inside
        ? `${c.kind === 'animal' ? 'Attiralo' : 'Mettilo'} vicino a una finestra e spostati finché la luce arriva di lato o da dietro. Spegni il flash e le luci del soffitto.`
        : 'Cammina intorno al soggetto senza flash finché vedi un fianco chiaro e uno in ombra. Se il cielo è coperto, cerca qualcosa che faccia ombra da un lato oppure torna con il sole basso.',
  };
};

const lowSun: Technique = (c) => {
  const { guess, light, attributes } = c.scene;
  if (c.inside || c.open + c.built < 0.6) return null;
  const seen = evidence(
    [guess.light.harsh > 0.5, 'luce dura di metà giornata'],
    [light.contrast > 78, 'ombre nere e luci forti insieme'],
    [light.clippedHigh > 0.025, 'cielo o muri bruciati'],
    [attributes.light < 0.4, 'la luce è il punto debole della scena'],
  );
  if (!seen || guess.light.harsh <= 0.5) return null;
  return {
    id: 'low-sun', group: 'luce', sketch: 'low-sun', seen,
    strength: 0.34 + 0.2 * ramp(attributes.light, 0.45, 0.1) + 0.14 * ramp(light.contrast, 78, 95),
    hint: 'Sole alto: cerca ombre radenti o il controluce',
    title: 'Aspetta il sole basso',
    why: 'A mezzogiorno le ombre cadono sotto le cose e i rilievi spariscono. Nell’ultima ora di sole le ombre si allungano: ogni collina, muro o ciottolo si modella.',
    how: 'Torna nell’ora prima del tramonto (o dopo l’alba) con il sole di lato. Se puoi scattare solo ora, scegli un’inquadratura con zone d’ombra ampie e nette.',
  };
};

const rimLight: Technique = (c) => {
  const { guess, light, subject } = c.scene;
  if (c.inside || !subject || subject.clarity < 0.5 || !(c.people || c.kind === 'animal' || c.kind === 'flower')) return null;
  const front = light.face ? light.face.ratio < 1.35 && light.face.level > 55 : light.modelling < 0.3;
  const seen = evidence(
    [guess.light.golden > 0.5, 'luce calda e bassa'],
    [light.warmth > 14, 'toni dorati nelle zone chiare'],
    [front, 'il sole colpisce il soggetto di fronte'],
  );
  if (!seen || guess.light.golden <= 0.5 || !front) return null;
  return {
    id: 'rim-light', group: 'luce', sketch: 'rim', seen, target: subject.focus,
    strength: 0.46 + 0.2 * ramp(guess.light.golden, 0.5, 0.9),
    hint: 'Metti il sole dietro: contorno dorato',
    title: 'Contorno di luce',
    why: 'Con il sole basso alle spalle, un filo di luce segue il contorno e stacca il soggetto dallo sfondo: è il modo più semplice per dare tridimensionalità con la luce di fine giornata.',
    how: 'Gira attorno finché il sole è dietro al soggetto e nascosto da lui o appena fuori campo. Scegli uno sfondo scuro e tocca il soggetto per schiarirlo.',
  };
};

const silhouette: Technique = (c) => {
  const { guess, light, subject } = c.scene;
  if (guess.scene.sunset + guess.light.backlit < 0.7 || !subject || subject.area > 0.5) return null;
  const seen = evidence(
    [light.subjectL < 26, 'soggetto già quasi nero'],
    [light.surroundL - light.subjectL > 25, 'cielo molto più chiaro'],
    [light.clippedHigh > 0.01, 'cielo in parte bruciato'],
  );
  if (!seen || light.subjectL >= 30) return null;
  return {
    id: 'silhouette', group: 'luce', sketch: 'silhouette', seen, target: subject.focus,
    strength: 0.46 + 0.2 * ramp(light.surroundL - light.subjectL, 25, 50),
    hint: 'Controluce: tocca il cielo, fanne una sagoma',
    title: 'Scegli la silhouette, fino in fondo',
    why: 'A metà strada il soggetto è scuro e il cielo slavato. Se esponi per il cielo, i colori si accendono e la sagoma nera diventa il segno grafico della foto.',
    how: 'Tocca la parte più luminosa del cielo e abbassa l’esposizione. Abbassati, così la sagoma si staglia tutta sul cielo. Se è una persona, fai separare braccia e gambe: la forma deve leggersi.',
  };
};

const lessSky: Technique = (c) => {
  const { guess, light, planes } = c.scene;
  if (c.open < 0.5 && c.kind !== 'architecture' && c.kind !== 'street') return null;
  const { sky } = light;
  // Un cielo blu, colorato o con nuvole disegnate non e' spento, anche se la giornata e' coperta.
  const dull = guess.light.overcast + guess.light.fog * 0.4 > 0.45 && sky !== null && sky.chroma < 11 && sky.texture < 5 && sky.L > 58;
  const seen = evidence(
    [dull, 'cielo uniforme, senza colore né nuvole'],
    [planes.sky > 0.34, `il cielo occupa circa ${thePercent(planes.sky)}`],
    [light.clippedHigh > 0.05, 'cielo bianco'],
  );
  if (!seen || planes.sky <= 0.34 || !dull) return null;
  return {
    id: 'less-sky', group: 'luce', sketch: 'less-sky', seen,
    strength: 0.46 + 0.28 * ramp(planes.sky, 0.34, 0.6) + 0.14 * ramp(light.clippedHigh, 0.03, 0.2),
    hint: 'Cielo spento: lasciagli solo una striscia',
    title: 'Con il cielo spento, racconta la terra',
    why: 'Un cielo uniforme è una grande area vuota e chiara che ruba l’occhio. La luce coperta invece è perfetta per boschi, acqua, dettagli e colori.',
    how: 'Inclina verso il basso finché il cielo occupa meno di un quinto, oppure escludilo del tutto e riempi con trame, riflessi e un soggetto vicino.',
  };
};

/* ---------- Composizione ---------- */

const lookRoom: Technique = (c) => {
  const { face } = c;
  if (!face || c.kind === 'group' || Math.abs(face.yaw) < 0.3 || face.height < 0.07) return null;
  const right = face.yaw > 0;
  const room = right ? 1 - (face.x + face.width) : face.x;
  const behind = right ? face.x : 1 - (face.x + face.width);
  const seen = evidence(
    [true, `guarda verso ${right ? 'destra' : 'sinistra'}`],
    [room < 0.32, 'poco spazio davanti allo sguardo'],
    [behind > room * 1.25, 'più vuoto dietro la testa che davanti'],
  );
  if (!seen || room > 0.36 || behind <= room * 1.1) return null;
  return {
    id: 'look-room', group: 'composizione', sketch: 'look-room', seen, target: { x: right ? 0.9 : 0.1, y: face.nose.y },
    strength: 0.52 + 0.25 * ramp(room, 0.34, 0.08) + 0.15 * ramp(Math.abs(face.yaw), 0.3, 0.8),
    hint: `Lascia spazio a ${right ? 'destra' : 'sinistra'}, dove guarda`,
    title: 'Lascia respirare lo sguardo',
    why: 'Chi osserva segue gli occhi del soggetto. Se lo sguardo sbatte subito contro il bordo la foto sembra stretta; con spazio davanti c’è un “fuori” da immaginare.',
    how: `Sposta l’inquadratura verso ${right ? 'destra' : 'sinistra'} finché il viso sta sul terzo ${right ? 'sinistro' : 'destro'}. Bonus: metti nello spazio libero ciò che sta guardando.`,
  };
};

const headPole: Technique = (c) => {
  const { lines } = c.scene;
  if (!c.face || lines.headPole === null || c.face.height < 0.07) return null;
  const crossing = lines.segments.filter((s) => {
    const x = (s.a.x + s.b.x) / 2;
    return Math.abs(s.angle) > 72 && Math.min(s.a.y, s.b.y) < c.face!.y && Math.abs(x - lines.headPole!) < 0.04;
  });
  const length = crossing.reduce((sum, s) => sum + Math.abs(s.b.y - s.a.y), 0);
  const others = lines.segments.filter((s) => Math.abs(s.angle) > 72 && s.length > 0.09).length;
  const seen = evidence(
    [true, 'una linea verticale tocca la testa'],
    [length > c.face.height, 'la linea continua ben oltre i capelli'],
    [others <= 6, 'è l’unica linea forte dietro di lui'],
  );
  if (!seen || length < c.face.height * 0.8 || others > 9) return null;
  return {
    id: 'head-pole', group: 'composizione', sketch: 'step-aside', seen, target: { x: lines.headPole, y: c.face.y },
    strength: 0.55 + 0.2 * ramp(length, c.face.height, c.face.height * 3),
    hint: 'Un palo esce dalla testa: mezzo passo di lato',
    title: 'Separa la testa dallo sfondo',
    why: 'In foto la distanza sparisce: un palo o uno spigolo dietro sembra spuntare dai capelli, e l’occhio non vede altro.',
    how: 'Fai mezzo passo di lato, o abbassati appena, finché dietro la testa c’è una zona pulita.',
  };
};

const horizonThroughHead: Technique = (c) => {
  const { lines, planes } = c.scene;
  if (!c.face || !lines.horizon || c.face.height < 0.05) return null;
  const top = c.face.y - c.face.height * 0.1;
  const neck = c.face.y + c.face.height * 1.35;
  const { y, length } = lines.horizon;
  const seen = evidence(
    [y > top && y < neck, 'una linea orizzontale passa dietro la testa'],
    [length > 0.55, 'la linea attraversa quasi tutta la foto'],
    [planes.ground !== null && Math.abs(planes.ground.horizon - y) < 0.08, 'è proprio l’orizzonte'],
  );
  if (!seen || y <= top || y >= neck) return null;
  return {
    id: 'horizon-through-head', group: 'composizione', sketch: 'raise', seen, target: { x: c.face.x + c.face.width / 2, y },
    strength: 0.52 + 0.2 * ramp(length, 0.5, 0.9),
    hint: 'La linea dietro taglia la testa: abbassati',
    title: 'Libera la testa dall’orizzonte',
    why: 'Una linea che passa all’altezza degli occhi o del collo sembra tagliare la persona. Se la testa sta tutta sopra, contro il cielo, il profilo si stacca.',
    how: 'Piega le ginocchia finché l’orizzonte scende all’altezza delle spalle o del petto. In alternativa sali su un gradino e portalo sopra i capelli.',
  };
};

const getCloser: Technique = (c) => {
  const { subject, planes } = c.scene;
  if (!subject || c.open > 0.4 || subject.clarity < 0.55 || c.kind === 'group') return null;
  if (!(c.people || c.kind === 'animal' || c.kind === 'flower' || c.kind === 'object' || c.kind === 'food')) return null;
  const size = Math.max(subject.box.width, subject.box.height);
  const small = c.face ? c.face.height < 0.12 && subject.box.height < 0.46 : subject.area < 0.075 && size < 0.42;
  const seen = evidence(
    [small, c.people ? `la persona è alta solo ${thePercent(subject.box.height)} della foto` : `il soggetto occupa solo ${thePercent(Math.max(0.01, subject.area))} della foto`],
    [subject.near < 0.55, 'è lontano dalla fotocamera'],
    [c.scene.attributes.subject < 0.4, 'fatica a emergere'],
    [planes.near > 0.35 && subject.near < 0.5, 'davanti c’è spazio vuoto'],
  );
  if (!seen || !small) return null;
  return {
    id: 'get-closer', group: 'composizione', sketch: 'closer', seen, target: subject.focus,
    strength: 0.5 + 0.25 * ramp(size, 0.46, 0.14) + 0.12 * ramp(c.scene.attributes.subject, 0.45, 0.1),
    hint: 'Avvicinati: il soggetto è troppo piccolo',
    title: 'Avvicinati, poi ancora un po’',
    why: 'Da lontano il soggetto compete con tutto il resto. Da vicino diventa grande rispetto allo sfondo, che si allontana e si sfoca: guadagni presenza e profondità insieme.',
    how: 'Cammina verso il soggetto invece di usare lo zoom, finché riempie almeno un terzo dell’altezza. Se non puoi, usa quello spazio con intenzione: soggetto su un terzo e vuoto davanti.',
  };
};

const centerSymmetry: Technique = (c) => {
  const { symmetry } = c.scene.lines;
  if (c.people || !['architecture', 'interior', 'object'].includes(c.kind) || c.scene.guess.scene[c.kind] < 0.5) return null;
  const off = symmetry.axis - 0.5;
  const seen = evidence(
    [symmetry.strength > 0.64, 'una scena quasi simmetrica'],
    [Math.abs(off) > 0.018, `asse spostato verso ${sideOf(symmetry.axis)}`],
    [c.scene.planes.frontalWall || c.scene.lines.vanishing !== null, 'ripresa frontale'],
  );
  if (!seen || symmetry.strength <= 0.64 || Math.abs(off) <= 0.018 || Math.abs(off) > 0.12) return null;
  const side = sideOf(symmetry.axis);
  return {
    id: 'center-symmetry', group: 'composizione', sketch: 'center', seen, target: { x: symmetry.axis, y: 0.5 },
    strength: 0.5 + 0.3 * ramp(symmetry.strength, 0.6, 0.85),
    hint: `Simmetria: un passo verso ${side} e sei al centro`,
    title: 'Simmetria perfetta o niente',
    why: 'Quando due metà si specchiano, l’occhio nota ogni piccolo scarto. Centrata al millimetro la simmetria è ipnotica; quasi centrata sembra un errore.',
    how: `Muoviti di mezzo passo verso ${side}, senza ruotare il telefono, finché l’asse coincide con il centro della griglia. Poi controlla che i bordi tocchino gli stessi elementi a destra e a sinistra.`,
  };
};

const excludeDistraction: Technique = (c) => {
  const { subject, color, light, faces } = c.scene;
  if (!subject || subject.clarity < 0.5 || c.open > 0.5) return null;
  const spot = color.distraction;
  const hot = light.hotspot && light.hotspot.area < 0.12 && light.hotspot.L > 91 ? light.hotspot : null;
  const target = spot?.center ?? hot?.center;
  if (!target || faces.some((f) => Math.abs(f.x + f.width / 2 - target.x) < f.width && Math.abs(f.y + f.height / 2 - target.y) < f.height)) return null;
  const edge = Math.min(target.x, 1 - target.x, target.y, 1 - target.y);
  if (edge > 0.24 || c.scene.attributes.subject > 0.6) return null;
  const seen = evidence(
    [spot !== null, spot ? `una macchia di colore (${spot.hue}) ${placeOf(spot.center)}` : ''],
    [hot !== null, hot ? `una zona quasi bianca ${placeOf(hot.center)}` : ''],
    [edge < 0.2, 'vicina al bordo, dove porta fuori lo sguardo'],
    [c.scene.attributes.subject < 0.5, 'il soggetto non domina la scena'],
  );
  if (!seen) return null;
  return {
    id: 'exclude-distraction', group: 'composizione', sketch: 'exclude', seen, target,
    strength: 0.36 + 0.12 * ramp(edge, 0.25, 0.05) + 0.12 * ramp(c.scene.attributes.subject, 0.55, 0.2) + (spot && hot ? 0.08 : 0),
    hint: `Escludi ${spot ? 'il colore' : 'la zona chiara'} ${placeOf(target)}`,
    title: 'Togli ciò che ruba l’occhio',
    why: 'Bastano una macchia satura o un punto bianco al margine per portare lo sguardo fuori dalla foto. Quello che resta fuori conta quanto quello che c’è.',
    how: `C’è ${spot ? 'una macchia di colore' : 'una zona molto chiara'} ${placeOf(target)}: spostati di un passo o stringi finché esce dall’inquadratura, oppure coprila con il soggetto.`,
  };
};

const contrastingBackground: Technique = (c) => {
  const { subject, color } = c.scene;
  if (!subject || subject.clarity < 0.45 || subject.area > 0.5 || c.open > 0.5) return null;
  if (!(c.people || ['animal', 'flower', 'object', 'food'].includes(c.kind))) return null;
  const seen = evidence(
    [color.subjectContrast < 11, 'soggetto e sfondo hanno quasi lo stesso colore'],
    [subject.separation < 0.32, 'e sono quasi alla stessa distanza'],
    [c.scene.attributes.subject < 0.42, 'il soggetto si perde'],
  );
  if (!seen || color.subjectContrast >= 11) return null;
  return {
    id: 'contrasting-background', group: 'composizione', sketch: 'contrast', seen, target: subject.focus,
    strength: 0.46 + 0.2 * ramp(color.subjectContrast, 11, 3) + 0.14 * ramp(c.scene.attributes.subject, 0.45, 0.1),
    hint: 'Si confonde: cerca uno sfondo di tono opposto',
    title: 'Contrasto fra soggetto e sfondo',
    why: 'Se i toni coincidono, il contorno sparisce e con lui il soggetto. Chiaro su scuro, caldo su freddo: è il contrasto che crea lo stacco, anche senza sfocatura.',
    how: 'Cambia angolo finché dietro c’è un tono diverso: un soggetto chiaro davanti a un’ombra, uno caldo davanti a verde o blu. Anche il cielo può bastare, scattando dal basso.',
  };
};

const splitHorizon: Technique = (c) => {
  const { lines, planes, attributes } = c.scene;
  if (c.open < 0.6 || c.people) return null;
  const y = lines.horizon && planes.ground && Math.abs(lines.horizon.y - planes.ground.horizon) < 0.07 ? lines.horizon.y : null;
  if (y === null || Math.abs(y - 0.5) > 0.055 || lines.symmetry.strength > 0.8) return null;
  const sky = c.scene.guess.light.golden + c.scene.guess.scene.sunset > 0.6 || (attributes.vivid > 0.6 && c.scene.guess.light.overcast < 0.3);
  const seen = evidence(
    [true, 'l’orizzonte divide la foto a metà'],
    [sky, 'il cielo è la parte più viva'],
    [!sky, 'la terra ha più da raccontare del cielo'],
  );
  if (!seen) return null;
  return {
    id: 'split-horizon', group: 'composizione', sketch: 'thirds', seen, target: { x: 0.5, y },
    strength: 0.5 + 0.15 * ramp(Math.abs(y - 0.5), 0.055, 0),
    hint: sky ? 'Dai due terzi al cielo: abbassa l’orizzonte' : 'Dai due terzi alla terra: alza l’orizzonte',
    title: 'Decidi chi comanda: cielo o terra',
    why: 'Con l’orizzonte a metà le due parti si annullano. Dare due terzi a una sola dice a chi guarda dov’è la storia.',
    how: sky
      ? 'Qui vince il cielo: inclina il telefono verso l’alto finché l’orizzonte arriva sul terzo basso, e lascia sotto solo una sagoma.'
      : 'Qui vince la terra: inclina verso il basso finché l’orizzonte arriva sul terzo alto, e cerca una linea o un elemento vicino che porti verso il fondo.',
  };
};

const oneHero: Technique = (c) => {
  const { subject, lines, attributes } = c.scene;
  if (c.people || c.open > 0.6 || c.kind === 'document') return null;
  const weak = !subject || subject.clarity < 0.3;
  const seen = evidence(
    [weak, 'nessun elemento che domini sugli altri'],
    [attributes.subject < 0.35, 'il soggetto non emerge'],
    [lines.segments.length > 70, 'molti dettagli in competizione'],
  );
  if (!seen || !weak) return null;
  return {
    id: 'one-hero', group: 'composizione', sketch: 'one-hero', seen,
    strength: 0.42 + 0.2 * ramp(attributes.subject, 0.35, 0.05) + 0.12 * ramp(lines.segments.length, 60, 140),
    hint: 'Scegli un solo protagonista e avvicinati',
    title: 'Un solo protagonista',
    why: 'Quando tutto ha lo stesso peso, l’occhio vaga e se ne va. Un elemento grande e nitido dà un punto d’ingresso, e il resto diventa contesto.',
    how: 'Chiediti cosa ti ha fatto fermare: un’insegna, una porta, un gesto. Avvicinati finché occupa almeno un terzo della foto e lascia che il resto faccia da sfondo.',
  };
};

const fallingLines: Technique = (c) => {
  const { lines } = c.scene;
  if (c.people || c.scene.guess.scene.architecture < 0.55) return null;
  const strong = Math.abs(lines.keystone);
  const seen = evidence(
    [strong > 14, 'le verticali si chiudono verso l’alto'],
    [(c.pitch ?? 0) < -10, 'telefono puntato in su'],
    [lines.segments.filter((s) => Math.abs(s.angle) > 65).length > 8, 'molte linee verticali'],
  );
  if (!seen || strong <= 14 || strong > 42 || lines.keystone < 0) return null;
  return {
    id: 'falling-lines', group: 'composizione', sketch: 'upright', seen,
    strength: 0.36 + 0.2 * ramp(strong, 14, 28),
    hint: 'Arretra, oppure avvicinati ed esagera la fuga',
    title: 'Linee cadenti: evitale o esagerale',
    why: 'Puntando in su, l’edificio sembra cadere all’indietro. Un po’ di inclinazione pare un errore; tanta diventa una scelta che trasmette altezza.',
    how: 'Per un edificio dritto, arretra e tieni il telefono verticale, poi ritaglia il terreno di troppo. Per dare vertigine, avvicinati alla base e inquadra quasi in verticale.',
  };
};

export const TECHNIQUES: readonly Technique[] = [
  addForeground, detachBackground, obliqueFacade, useVanishing, naturalFrame, staggerGroup, eyeLevel, plateAngle,
  sideLightFace, openShade, backlitFace, darkerBackground, sideLightObject, lowSun, rimLight, silhouette, lessSky,
  lookRoom, headPole, horizonThroughHead, getCloser, centerSymmetry, excludeDistraction, contrastingBackground,
  splitHorizon, oneHero, fallingLines,
];
