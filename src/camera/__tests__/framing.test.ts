import { describe, expect, it } from 'vitest';
import { photoCrop, sameOrientation, toUpright, visibleCrop } from '../framing';

describe('inquadratura', () => {
  it('ritaglia il video come lo mostra il mirino', () => {
    expect(visibleCrop({ width: 1920, height: 1080 })).toEqual({ x: 555, y: 0, width: 810, height: 1080 });
    expect(visibleCrop({ width: 1080, height: 1920 })).toEqual({ x: 0, y: 240, width: 1080, height: 1440 });
  });

  it('ritrova nella foto grande la stessa zona vista nel video', () => {
    const crop = photoCrop({ width: 4000, height: 3000 }, { width: 1920, height: 1080 });
    expect(crop.width / crop.height).toBeCloseTo(0.75, 6);
    expect(crop.height).toBeCloseTo(2250, 6); // il video 16:9 usa solo parte del sensore 4:3
    expect(crop.x + crop.width / 2).toBeCloseTo(2000, 6);
    expect(crop.y + crop.height / 2).toBeCloseTo(1500, 6);
  });

  it('a parita’ di proporzioni la foto usa tutto', () => {
    const crop = photoCrop({ width: 3000, height: 4000 }, { width: 1080, height: 1440 });
    expect(crop).toEqual({ x: 0, y: 0, width: 3000, height: 4000 });
  });

  it('si accorge se video e foto sono orientati diversamente', () => {
    expect(sameOrientation({ width: 4000, height: 3000 }, { width: 1080, height: 1920 })).toBe(false);
    expect(sameOrientation({ width: 3000, height: 4000 }, { width: 1080, height: 1920 })).toBe(true);
  });

  it('porta il tocco sull’immagine raddrizzata', () => {
    const corner = { x: 0.1, y: 0.2 };
    expect(toUpright(corner, 0)).toEqual(corner);
    // Quattro quarti di giro riportano al punto di partenza.
    const turned = [90, 90, 90, 90].reduce((p, q) => toUpright(p, q), corner);
    expect(turned.x).toBeCloseTo(corner.x, 9);
    expect(turned.y).toBeCloseTo(corner.y, 9);
    const back = toUpright(toUpright(corner, 90), -90);
    expect(back.x).toBeCloseTo(corner.x, 9);
    expect(back.y).toBeCloseTo(corner.y, 9);
  });
});
