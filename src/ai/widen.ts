import { halvesToFloats, halfToFloat } from './half';

/**
 * Converte un modello ONNX da fp16 a fp32 direttamente sul telefono.
 *
 * L'app distribuisce una sola versione dei modelli, in fp16: piu' leggera da scaricare e piu'
 * veloce sulle GPU recenti. Dove il fp16 non e' disponibile (alcune GPU, o il ripiego su CPU)
 * basta riscrivere qui i tensori, i Cast e i tipi dichiarati, senza un secondo download.
 */
const FLOAT = 1;
const FLOAT16 = 10;

type Kind = 'model' | 'graph' | 'node' | 'attribute' | 'tensor' | 'valueInfo' | 'type' | 'tensorType';

/** Campi che contengono altri messaggi da visitare (numeri da onnx.proto3). */
const CHILDREN: Partial<Record<Kind, Record<number, Kind>>> = {
  model: { 7: 'graph' },
  graph: { 1: 'node', 5: 'tensor', 11: 'valueInfo', 12: 'valueInfo', 13: 'valueInfo' },
  node: { 5: 'attribute' },
  attribute: { 5: 'tensor', 6: 'graph', 10: 'tensor', 11: 'graph' },
  valueInfo: { 2: 'type' },
  type: { 1: 'tensorType' },
};

interface Field {
  tag: number;
  number: number;
  wire: number;
  start: number; // inizio del contenuto
  end: number; // fine del contenuto
  value: number; // per i varint
  head: number; // inizio del campo, etichetta compresa
}

function* fields(bytes: Uint8Array, start: number, end: number): Generator<Field> {
  let at = start;
  const varint = () => {
    let result = 0;
    let factor = 1;
    for (;;) {
      const byte = bytes[at++];
      result += (byte & 0x7f) * factor;
      if (byte < 0x80) return result;
      factor *= 128;
    }
  };
  while (at < end) {
    const head = at;
    const tag = varint();
    const wire = tag & 7;
    let from = at;
    let value = 0;
    if (wire === 0) value = varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else if (wire === 2) {
      const length = varint();
      from = at;
      at += length;
    } else throw new Error(`Modello non leggibile (campo di tipo ${wire})`);
    yield { tag, number: Math.floor(tag / 8), wire, start: from, end: at, value, head };
  }
}

function encodeVarint(value: number): Uint8Array {
  const out: number[] = [];
  let rest = value;
  do {
    const low = rest % 128;
    rest = Math.floor(rest / 128);
    out.push(rest > 0 ? low + 128 : low);
  } while (rest > 0);
  return Uint8Array.from(out);
}

class Pieces {
  readonly parts: Uint8Array[] = [];
  length = 0;

  add(part: Uint8Array): void {
    this.parts.push(part);
    this.length += part.length;
  }

  message(number: number, inner: Pieces): void {
    this.add(encodeVarint(number * 8 + 2));
    this.add(encodeVarint(inner.length));
    for (const part of inner.parts) this.add(part);
  }

  varint(number: number, value: number): void {
    this.add(encodeVarint(number * 8));
    this.add(encodeVarint(value));
  }
}

function widenTensor(bytes: Uint8Array, start: number, end: number): Pieces | null {
  const all = [...fields(bytes, start, end)];
  if (!all.some((f) => f.number === 2 && f.value === FLOAT16)) return null;
  const out = new Pieces();
  const loose: number[] = [];
  let raw: Float32Array | null = null;
  for (const field of all) {
    if (field.number === 2) out.varint(2, FLOAT);
    else if (field.number === 9) raw = halvesToFloats(bytes.subarray(field.start, field.end));
    else if (field.number === 5) {
      // fp16 salvati come interi: impacchettati (wire 2) oppure uno per volta (wire 0)
      if (field.wire === 0) loose.push(halfToFloat(field.value));
      else {
        let value = 0;
        let factor = 1;
        for (let i = field.start; i < field.end; i++) {
          value += (bytes[i] & 0x7f) * factor;
          factor *= 128;
          if (bytes[i] < 0x80) {
            loose.push(halfToFloat(value));
            value = 0;
            factor = 1;
          }
        }
      }
    } else out.add(bytes.subarray(field.head, field.end));
  }
  const floats = raw ?? Float32Array.from(loose);
  const inner = new Pieces();
  inner.add(new Uint8Array(floats.buffer, floats.byteOffset, floats.byteLength));
  out.message(9, inner);
  return out;
}

/** Restituisce null se il messaggio non contiene nulla da cambiare. */
function rewrite(bytes: Uint8Array, start: number, end: number, kind: Kind): Pieces | null {
  if (kind === 'tensor') return widenTensor(bytes, start, end);
  const children = CHILDREN[kind] ?? {};
  const out = new Pieces();
  let changed = false;
  for (const field of fields(bytes, start, end)) {
    const child = field.wire === 2 ? children[field.number] : undefined;
    const inner = child ? rewrite(bytes, field.start, field.end, child) : null;
    if (inner) {
      out.message(field.number, inner);
      changed = true;
    } else if (kind === 'tensorType' && field.number === 1 && field.value === FLOAT16) {
      out.varint(1, FLOAT);
      changed = true;
    } else out.add(bytes.subarray(field.head, field.end));
  }
  if (kind === 'attribute') {
    // Solo Cast ha un attributo intero chiamato "to": 10 (fp16) diventa 1 (fp32).
    const all = [...fields(bytes, start, end)];
    const name = all.find((f) => f.number === 1);
    const isTo = name && name.end - name.start === 2 && bytes[name.start] === 0x74 && bytes[name.start + 1] === 0x6f;
    if (isTo && all.some((f) => f.number === 3 && f.value === FLOAT16)) {
      const fixed = new Pieces();
      for (const field of all) {
        if (field.number === 3) fixed.varint(3, FLOAT);
        else fixed.add(bytes.subarray(field.head, field.end));
      }
      return fixed;
    }
  }
  return changed ? out : null;
}

export function widenModel(model: Uint8Array): Uint8Array {
  const pieces = rewrite(model, 0, model.length, 'model');
  if (!pieces) return model;
  const result = new Uint8Array(pieces.length);
  let at = 0;
  for (const part of pieces.parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
}
