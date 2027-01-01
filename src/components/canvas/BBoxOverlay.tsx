import type { BlockType, ParsedBlock } from '@/types/types';
import { useAppStore } from '@/store/useAppStore';

const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  title: 'Title',
  text: 'Text',
  formula: 'Formula',
  table: 'Table',
  figure: 'Figure',
};

interface BBoxOverlayProps {
  blocks: ParsedBlock[];
  onSelectBlock: (block: ParsedBlock) => void;
}

export function BBoxOverlay({ blocks, onSelectBlock }: BBoxOverlayProps) {
  const activeBlockId = useAppStore((s) => s.activeBlockId);
  const hoveredBlockId = useAppStore((s) => s.hoveredBlockId);
  const setHoveredBlockId = useAppStore((s) => s.setHoveredBlockId);

  return (
    <div className="absolute inset-0">
      {blocks.map((block) => {
        const [x1, y1, x2, y2] = block.bbox;
        const left = `${Math.max(0, Math.min(1, x1)) * 100}%`;
        const top = `${Math.max(0, Math.min(1, y1)) * 100}%`;
        const width = `${Math.max(0.005, Math.min(1, x2) - Math.max(0, x1)) * 100}%`;
        const height = `${Math.max(0.005, Math.min(1, y2) - Math.max(0, y1)) * 100}%`;

        const isActive = activeBlockId === block.id;
        const isHovered = hoveredBlockId === block.id;

        return (
          <div
            key={block.id}
            id={`bbox-${block.id}`}
            data-id={block.id}
            data-type={block.type}
            className={`bbox type-${block.type} ${isActive ? 'active' : ''} ${
              isHovered ? 'hovered' : ''
            }`}
            style={{ left, top, width, height }}
            onMouseEnter={() => setHoveredBlockId(block.id)}
            onMouseLeave={() => setHoveredBlockId(null)}
            onClick={(e) => {
              e.stopPropagation();
              onSelectBlock(block);
            }}
          >
            <span className="bbox-label">{BLOCK_TYPE_LABELS[block.type]}</span>
          </div>
        );
      })}
    </div>
  );
}
