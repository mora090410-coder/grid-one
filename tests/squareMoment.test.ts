import { describe, expect, it } from 'vitest';
import { buildSquareMoment } from '../src/features/viewer/personal/squareMoment';
const input = { code:'edqbl2hu', origin:'https://www.getgridone.com', squares:[{index:8,top:0,left:7}], teams:{top:'MIA',left:'CHI'}, digitsReady:true, period:'Q2' };
describe('personal share moment', () => {
  it('uses only the public route and the correct home/away digits, including zero', () => {
    expect(buildSquareMoment(input)).toEqual({url:'https://www.getgridone.com/b/EDQBL2HU',detail:'MIA 0 × CHI 7',period:' (Q2)',text:'My GridOne squares (Q2): MIA 0 × CHI 7\nFind yours on the board.'});
  });
  it('rejects non-share codes and empty selection', () => {
    expect(buildSquareMoment({...input,code:'/s/private'})).toBeNull();
    expect(buildSquareMoment({...input,squares:[]})).toBeNull();
  });
  it('does not invent digits or a period when numbers are unavailable', () => {
    const result = buildSquareMoment({...input,digitsReady:false});
    expect(result?.detail).toBe('#9');
    expect(result?.period).toBe('');
  });
  it('keeps a long share compact and makes no winning claim', () => {
    const result = buildSquareMoment({...input,period:'Final',squares:Array.from({length:10},()=>input.squares[0])});
    expect(result?.detail).toContain('+7 more');
    expect(result?.text).not.toMatch(/win|won/i);
  });
});
