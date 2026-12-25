/** Reads a drawn QR code back, for tests: from the squares of the SVG to its text. Written from the standard
 * (ISO/IEC 18004), not from the code that draws, and only for what our invoices need: level M, versions 9 to 15,
 * capitals ("alphanumeric") or bytes. It corrects nothing: one wrong square in the text and it isn't the same text.
 */

/** Level M: how many blocks of how many data codewords; and the centres of the small alignment squares. */
const VERSIONS: Record<number, { blocks: [count: number, data: number][]; centres: number[] }> = {
  9: { blocks: [[3, 36], [2, 37]], centres: [6, 26, 46] },
  10: { blocks: [[4, 43], [1, 44]], centres: [6, 28, 50] },
  11: { blocks: [[1, 50], [4, 51]], centres: [6, 30, 54] },
  12: { blocks: [[6, 36], [2, 37]], centres: [6, 32, 58] },
  13: { blocks: [[8, 37], [1, 38]], centres: [6, 34, 62] },
  14: { blocks: [[4, 40], [5, 41]], centres: [6, 26, 46, 66] },
  15: { blocks: [[5, 41], [5, 42]], centres: [6, 26, 48, 70] }
};
const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
];
const CAPITALS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

/** The dark squares of a code drawn as solid squares: runs along a row, `M x y h width v1 h-width z`. */
export function squaresOf(svg: string): boolean[][] {
  const size = Number(/viewBox="0 0 (\d+) \1"/u.exec(svg)![1]) - 8;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const [, x, y, width] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/gu)) {
    for (let i = 0; i < Number(width); i++) dark[Number(y) - 4]![Number(x) - 4 + i] = true;
  }
  return dark;
}

export function readQr(dark: boolean[][]): { text: string; version: number; capitals: boolean } {
  const size = dark.length;
  const version = (size - 17) / 4;
  const { blocks, centres } = VERSIONS[version]!;
  // The five bits beside the first eye: two for the level, three for the mask.
  const format = [0, 1, 2, 3, 4].reduce((sum, c) => sum * 2 + (dark[8]![c] ? 1 : 0), 0) ^ 0b10101;
  if (format >> 3 !== 0) throw new Error("not level M");
  const mask = MASKS[format & 7]!;
  const last = centres.at(-1)!;
  const fixed = (r: number, c: number) =>
    (r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9) || r === 6 || c === 6 ||
    (r < 6 && c >= size - 11) || (c < 6 && r >= size - 11) ||
    centres.some((y) => centres.some((x) => !(y === 6 && (x === 6 || x === last)) && !(y === last && x === 6) && Math.abs(r - y) <= 2 && Math.abs(c - x) <= 2));
  const bits: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let i = 0; i < size; i++) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (!fixed(r, c)) bits.push(dark[r]![c] !== mask(r, c) ? 1 : 0);
    }
    up = !up;
  }
  const word = (at: number) => bits.slice(at * 8, at * 8 + 8).reduce((sum, bit) => sum * 2 + bit, 0);
  // The blocks' data codewords stand in turns: the first of each, the second of each, and so on.
  const lengths = blocks.flatMap(([count, data]) => new Array<number>(count).fill(data));
  const parts = lengths.map(() => [] as number[]);
  let at = 0;
  for (let i = 0; i < Math.max(...lengths); i++) lengths.forEach((length, part) => i < length && parts[part]!.push(word(at++)));
  const data = parts.flat().flatMap((one) => [7, 6, 5, 4, 3, 2, 1, 0].map((bit) => (one >> bit) & 1));
  let read = 0;
  const take = (count: number) => data.slice(read, (read += count)).reduce((sum, bit) => sum * 2 + bit, 0);
  const mode = take(4);
  if (mode === 0b0010) {
    const length = take(version < 10 ? 9 : 11);
    let text = "";
    while (text.length + 1 < length) {
      const two = take(11);
      text += CAPITALS[Math.floor(two / 45)]! + CAPITALS[two % 45]!;
    }
    return { text: text.length < length ? text + CAPITALS[take(6)]! : text, version, capitals: true };
  }
  if (mode !== 0b0100) throw new Error(`mode ${mode}`);
  const length = take(version < 10 ? 8 : 16);
  return { text: String.fromCharCode(...Array.from({ length }, () => take(8))), version, capitals: false };
}
