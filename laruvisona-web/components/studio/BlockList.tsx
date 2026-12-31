'use client';
import { useState } from 'react';
import {
  LayoutTemplate,
  Type,
  AlignLeft,
  Image,
  Images,
  List,
  Users,
  CircleHelp,
  Clock,
  CalendarClock,
  CalendarDays,
  Mail,
  Columns2,
  Columns3,
  MapPin,
  MousePointer2,
  Layers3,
  MessageSquare,
  ChevronDown,
  ArrowUp,
  ArrowDown,
  Trash2,
  MoreHorizontal,
  Newspaper,
  ShoppingBag,
  MailPlus,
  Lock,
  Film,
  SquareSplitHorizontal,
  Camera,
  GalleryHorizontal,
  LayoutGrid,
  ListOrdered,
  Table2,
  Tag,
  Scale,
  FlaskConical,
} from 'lucide-react';
import type { Block } from '@/types/laruHP';
import { canVary, isB, withVariant } from '@/lib/ab-test';
import { BLOCK_DEFS, blockLabel, blockSummary } from '@/lib/studio-schema';
const icons: Record<string, typeof Layers3> = {
  hero: LayoutTemplate,
  heading: Type,
  paragraph: AlignLeft,
  image: Image,
  gallery: Images,
  'price-table': List,
  team: Users,
  faq: CircleHelp,
  hours: Clock,
  booking: CalendarDays,
  contact: Mail,
  'two-col': Columns2,
  'three-col': Columns3,
  map: MapPin,
  cta: MousePointer2,
  tabs: ChevronDown,
  services: List,
  testimonials: MessageSquare,
  news: Newspaper,
  'shop-grid': ShoppingBag,
  newsletter: MailPlus,
  'member-gate': Lock,
  video: Film,
  'before-after': SquareSplitHorizontal,
  instagram: Camera,
  slides: GalleryHorizontal,
  cards: LayoutGrid,
  steps: ListOrdered,
  'info-table': Table2,
  'aff-cards': Tag,
  'aff-table': Scale,
  meeting: CalendarClock,
};
export function BlockIcon({ type }: { type: string }) {
  const Icon = icons[type] || Layers3;
  return <Icon size={18} strokeWidth={1.65} aria-hidden="true" />;
}
export default function BlockList({
  blocks,
  selectedId,
  onSelect,
  onChange,
}: {
  blocks: Block[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChange: (blocks: Block[]) => void;
}) {
  const [menu, setMenu] = useState<string | null>(null);
  const move = (i: number, delta: number) => {
    if (i + delta < 0 || i + delta >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    onChange(next);
  };
  return (
    <div className="se-block-list">
      {blocks.map((b, i) => (
        <div
          key={b.id}
          className="se-block-item"
          data-selected={selectedId === b.id}
        >
          <div className="se-block-row">
            <button
              type="button"
              role="button"
              className="se-block-select border-l-4"
              aria-pressed={selectedId === b.id}
              onClick={() => onSelect(b.id)}
            >
              <span className="se-block-symbol">
                <BlockIcon type={b.type} />
              </span>
              <span>
                <strong>{blockLabel(b)}{isB(b) && <em className="se-block-b">B 案</em>}</strong>
                <small>{blockSummary(b) || '内容を入れてみましょう'}</small>
              </span>
              <span className="se-block-number">
                {String(i + 1).padStart(2, '0')}
              </span>
            </button>
            <button
              type="button"
              className="se-block-more"
              aria-label={`${blockLabel(b)}の操作`}
              aria-expanded={menu === b.id}
              aria-controls={`block-actions-${b.id}`}
              onClick={() => setMenu(menu === b.id ? null : b.id)}
            >
              <MoreHorizontal size={19} />
            </button>
          </div>
          {menu === b.id && (
            <div
              className="se-block-actions"
              id={`block-actions-${b.id}`}
              role="group"
              aria-label={`${blockLabel(b)}の並べ替えと削除`}
            >
              <button
                type="button"
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp size={15} />
                上へ
              </button>
              <button
                type="button"
                disabled={i === blocks.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown size={15} />
                下へ
              </button>
              {BLOCK_DEFS[b.type] && canVary(blocks, b) && (
                <button
                  type="button"
                  title="この節の写しを、すぐ下に作ります。公開し直すと、訪問者の半分ずつに出して比べられます（A/Bテスト）"
                  onClick={() => {
                    const id = `b-${crypto.randomUUID()}`, next = withVariant(blocks, b.id, id);
                    if (!next) return;
                    onChange(next);
                    setMenu(null);
                    onSelect(id);
                  }}
                >
                  <FlaskConical size={15} />
                  B 案を作る
                </button>
              )}
              <button
                type="button"
                className="se-block-delete"
                onClick={() => {
                  if (confirm(`「${blockLabel(b)}」を消しますか`)) {
                    onChange(blocks.filter((x) => x.id !== b.id));
                    setMenu(null);
                  }
                }}
              >
                <Trash2 size={15} />
                削除
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
