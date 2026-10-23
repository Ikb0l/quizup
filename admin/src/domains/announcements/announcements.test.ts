import { describe, expect, it } from 'vitest';
import { announcementBlocks, announcementLanguage, announcementStatus, announcementSummary, type AdminAnnouncement } from '../../../../lib/announcements';
import { announcementCropRectangle } from './media';

describe('announcement presentation', () => {
  it('treats markup as text and only emits safe text-formatting tokens', () => {
    const blocks = announcementBlocks('**Bold** and *italic* <script>alert(1)</script>\n\n- first\n- second');
    expect(blocks[0].lines[0]).toEqual([{kind:'strong',text:'Bold'},{kind:'text',text:' and '},{kind:'em',text:'italic'},{kind:'text',text:' <script>alert(1)</script>'}]);
    expect(blocks[1].list).toBe(true);
    expect(announcementLanguage('uz-Latn')).toBe('uz');
  });
  it('uses the published schedule even when a newer draft has different dates', () => {
    const item = { withdrawn:false, document:{endsAt:'2000-01-01'},published:{startsAt:'2099-01-01',endsAt:null} } as AdminAnnouncement;
    expect(announcementStatus(item, Date.parse('2030-01-01'))).toBe('Scheduled');
    expect(announcementStatus({...item,withdrawn:true})).toBe('Withdrawn');
  });
  it('keeps spaces between formatted paragraphs and list items in the Home excerpt', () => {
    expect(announcementSummary('**Today’s tip**\n\n- Read each question carefully.\n- Keep *learning*.'))
      .toBe('Today’s tip Read each question carefully. Keep learning.');
    expect(announcementSummary('**Bugungi maslahat**\r\n\r\n- Diqqat bilan o‘qing.\r\n- Davom eting.'))
      .toBe('Bugungi maslahat Diqqat bilan o‘qing. Davom eting.');
  });
  it('keeps wide crops inside source pixels for portrait, landscape and keyboard extremes', () => {
    for(const [width,height] of [[1600,900],[900,1600],[300,300]])for(const crop of [{zoom:1,x:.5,y:.5},{zoom:20,x:-10,y:10}]){
      const result=announcementCropRectangle(width,height,crop);
      expect(result.left).toBeGreaterThanOrEqual(0);expect(result.top).toBeGreaterThanOrEqual(0);
      expect(result.left+result.width).toBeLessThanOrEqual(width);expect(result.top+result.height).toBeLessThanOrEqual(height);
      expect(result.width/result.height).toBeCloseTo(16/9);
    }
  });
});
