import { describe, expect, it, vi } from 'vitest';
import { categorySchema } from './contracts';
import { buildTopicIndex, topicMatches } from './library';
vi.mock('../../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc: vi.fn() } }));
import { cropRectangle } from './artwork';
const topic = (id: string, parentId?: string, extra = {}) => categorySchema.parse({ id, categoryKey: id, name: id, parentId, questionCount: 20, ...extra });

describe('Topic hierarchy and search', () => {
  it('keeps nested groups distinct from playable leaves and searches ancestor names', () => {
    const root = topic('Languages'), group = topic('English', root.id), leaf = topic('Verbs', group.id);
    const index = buildTopicIndex([root, group, leaf]);
    expect(index.children.get(group.id)).toEqual([leaf]);
    expect(index.ancestors(leaf).map(t => t.name)).toEqual(['Languages', 'English']);
    expect(topicMatches(leaf, 'languages verbs', index.ancestors(leaf))).toBe(true);
    expect(index.ready(root)).toBe(true);
  });
  it('does not call a group ready when its leaves lack questions or an ancestor is archived', () => {
    const root = topic('root'), child = topic('child', root.id, { questionCount: 1 });
    expect(buildTopicIndex([root, child]).ready(root)).toBe(false);
    expect(buildTopicIndex([{ ...root, isActive: false }, { ...child, questionCount: 20 }]).ready(child)).toBe(false);
  });
  it('handles malformed cycles without recursion or disappearing orphan topics', () => {
    const a = topic('a', 'b'), b = topic('b', 'a'), orphan = topic('orphan', 'missing');
    const index = buildTopicIndex([a, b, orphan]);
    expect(index.ready(a)).toBe(false);
    expect(index.children.get('')).toEqual([orphan]);
  });
});
describe('Square crop geometry', () => {
  it('centers portrait and landscape images without stretching', () => {
    expect(cropRectangle(1200, 800, { zoom: 1, x: .5, y: .5 })).toEqual({ size: 800, left: 200, top: 0 });
    expect(cropRectangle(600, 1200, { zoom: 2, x: .5, y: 1 })).toEqual({ size: 300, left: 150, top: 900 });
  });
  it('keeps drag and keyboard crops within the original pixels', () => {
    const crop = cropRectangle(900, 600, { zoom: 20, x: 10, y: -10 });
    expect(crop).toEqual({ size: 200, left: 700, top: 0 });
    expect(crop.left + crop.size).toBeLessThanOrEqual(900);
  });
});
