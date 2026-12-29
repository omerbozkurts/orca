export const NODE = { width: 192, height: 98 };
/** Kartın çerçeveli bölümünün yüksekliği, altında canlı metin durur. */
export const CARD = 68;
const GAP = 16;
const LEVEL = NODE.height + 40;
const ROW = NODE.height + 8;
const INDENT = 28;
/** Dikey sıranın yöneticiden uzaklığı, yan sütunun çizgisi bu aradan geçer. */
const DROP = ROW + 8;
/** Bundan geniş şema ekrana sığınca kartlar okunmaz, alt ekipler dikey dizilir. */
const WIDE = 1500;

interface Member { id: string; managerId: string | null }
/** `hang`: kart yöneticisinin altında dikey sıradadır, çizgi soldan girer. */
export interface Place { x: number; y: number; hang?: boolean }
export type Positions = Record<string, Place>;

/** Yöneticiyi ekibinin üstüne ortalar. `columns` sıfırdan büyükse yöneticinin ekibi o kadar sütunlu dikey listedir. */
function arrange(root: string, team: Map<string, string[]>, columns: (id: string, depth: number, hang: boolean) => number) {
  const positions: Positions = {};
  const place = (id: string, x: number, y: number, depth: number, hang: boolean): { width: number; height: number } => {
    const children = team.get(id) ?? [];
    const own = (at: number) => { positions[id] = { x: at, y, ...(hang && { hang }) }; };
    const count = columns(id, depth, hang);
    if (count) {
      own(x);
      const people = (at: string): number => 1 + (team.get(at) ?? []).reduce((n, c) => n + people(c), 0);
      const share = (people(id) - 1) / count;
      let [left, width, bottom, tallest, placed, column] = [x, NODE.width, DROP, DROP, 0, 1];
      for (const child of children) {
        const size = place(child, left + INDENT, y + bottom, depth + 1, true);
        width = Math.max(width, left - x + INDENT + size.width);
        bottom += size.height;
        tallest = Math.max(tallest, bottom);
        placed += people(child);
        if (column < count && placed >= share * column) {
          column++;
          left = x + width + GAP;
          bottom = DROP;
        }
      }
      return { width, height: tallest };
    }
    let right = x;
    let height = 0;
    for (const child of children) {
      const size = place(child, right, y + LEVEL, depth + 1, false);
      right += size.width + GAP;
      height = Math.max(height, size.height);
    }
    const [first, last] = [positions[children[0] ?? ''], positions[children.at(-1) ?? '']];
    own(first && last ? (first.x + last.x) / 2 : x);
    return { width: Math.max(NODE.width, right - GAP - x), height: height ? LEVEL + height : ROW };
  };
  return { positions, ...place(root, 0, 0, 0, false) };
}

export function layoutTree(agents: Member[]): Positions {
  const ids = new Set(agents.map((a) => a.id));
  const team = new Map<string, string[]>();
  for (const a of agents) if (a.managerId && ids.has(a.managerId)) team.set(a.managerId, [...(team.get(a.managerId) ?? []), a.id]);
  const root = agents.find((a) => !a.managerId || !ids.has(a.managerId))?.id;
  if (!root) return {};
  const busy = (id: string) => !!team.get(id);
  const flat = arrange(root, team, () => 0);
  if (flat.width <= WIDE) return flat.positions;
  // Sığdırınca en büyük görünen düzen seçilir. Şema alanı yaklaşık 16:10'dur.
  const tall = [1, 2, 3, 4].flatMap((n) => [
    arrange(root, team, (id) => (busy(id) && !team.get(id)!.some(busy) ? n : 0)),
    arrange(root, team, (id, depth, hang) => (depth > 0 && busy(id) ? (hang ? 1 : n) : 0)),
  ]);
  return [flat, ...tall]
    .toSorted((a, b) => Math.max(a.width, a.height * 1.6) - Math.max(b.width, b.height * 1.6))[0]!.positions;
}
