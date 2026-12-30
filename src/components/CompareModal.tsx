import { ATTRIBUTE_KEYS } from '../ai/sceneEncoder';
import { useObjectUrl } from '../hooks/useObjectUrl';
import type { Shot } from '../types/shot';
import { BeautyMeter } from './BeautyMeter';
import { ATTRIBUTE_LABEL, points, signed } from './format';
import { PhotoStage } from './PhotoStage';
import { Sheet } from './Sheet';

export function CompareModal({ before, after, onClose }: { before: Shot; after: Shot; onClose: () => void }) {
  const a = before.review;
  const b = after.review;
  // Differenza fra i voti come si leggono, altrimenti 7,3 e 7,5 potrebbero dare "0,3".
  const gain = a && b ? Math.round(b.score * 10) / 10 - Math.round(a.score * 10) / 10 : null;
  const title = gain === null ? 'Confronto' : Math.abs(gain) < 0.15 ? 'Più o meno alla pari' : gain > 0 ? `La seconda vince di ${points(gain)}` : `La prima resta avanti di ${points(-gain)}`;
  return (
    <Sheet title={title} onClose={onClose} tall>
      <div className="grid grid-cols-2 items-end gap-2">
        <Half shot={before} label="Prima" />
        <Half shot={after} label="Dopo" />
      </div>
      {a && b ? (
        <>
          <div className="mt-7">
            <BeautyMeter score={b.score} from={a.score} />
          </div>
          <dl className="mt-7 space-y-3.5">
            {ATTRIBUTE_KEYS.map((key) => {
              const [from, to] = [a.attributes[key], b.attributes[key]];
              return (
                <div key={key} className="grid grid-cols-[minmax(0,10.5rem)_1fr] items-center gap-4">
                  <dt className="text-sm">{ATTRIBUTE_LABEL[key]}</dt>
                  <dd className="relative h-4" aria-label={`${signed((to - from) * 100)} punti su cento`}>
                    <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
                    <span className={`absolute top-1/2 h-1 -translate-y-1/2 ${to >= from ? 'bg-good' : 'bg-flaw'}`} style={{ left: `${2 + Math.min(from, to) * 96}%`, width: `${Math.abs(to - from) * 96}%` }} />
                    <span className="absolute top-0.5 h-3 w-[3px] -translate-x-1/2 border border-paper bg-ink" style={{ left: `${2 + from * 96}%` }} />
                    <span className="absolute top-0 h-4 w-[3px] -translate-x-1/2 bg-paper" style={{ left: `${2 + to * 96}%` }} />
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      ) : (
        <p className="mt-6 text-soft">Apri entrambe le foto una volta per vedere i voti a confronto.</p>
      )}
    </Sheet>
  );
}

function Half({ shot, label }: { shot: Shot; label: string }) {
  const url = useObjectUrl(shot.photo);
  return (
    <figure>
      <PhotoStage src={url} width={shot.width} height={shot.height} alt={label} low />
      <figcaption className="mt-1.5 text-sm text-soft">{label}</figcaption>
    </figure>
  );
}
