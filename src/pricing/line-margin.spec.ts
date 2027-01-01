import {describe,it,expect} from '@jest/globals';
import { resolveCosts, checkMargin, lineOverride, netShare } from './line-margin';

describe('Sales line margin', () => {
  it.each(['SUPERVISOR','RECEPTION'])('allows exactly 30 percent for %s',role=>{
    expect(checkMargin(role,100,70,1)).toBe(false);
    expect(()=>checkMargin(role,100,70.01,1)).toThrow('30%');
    expect(()=>lineOverride(10,role)).toThrow('administrator');
    expect(()=>lineOverride(null,role,40)).toThrow('administrator');
    expect(lineOverride('40.00',role,40)).toBe(40);
  });
  it('records only exceptions that need admin approval',()=>{
    expect(checkMargin('ADMIN',100,71,1)).toBe(true);
    expect(checkMargin('ADMIN',100,70,1)).toBe(false);
    expect(lineOverride(31.45,'ADMIN')).toBe(31.45);
    expect(lineOverride(null,'ADMIN',31.45)).toBeNull();
    expect(()=>lineOverride(-1,'ADMIN')).toThrow();
  });
  it('allocates discounts and excludes tax before testing each line',()=>{
    const share=netShare([{totalAmount:100},{totalAmount:200}],310.5,40.5);
    expect(share).toBeCloseTo(.9);
    expect(()=>checkMargin('SUPERVISOR',100,64,share)).toThrow('30%');
    expect(checkMargin('SUPERVISOR',100,63,share)).toBe(false);
  });
});

it('replaces the generic amount with the itemized sum and preserves it on conversion',()=>{
  const costBreakdown=[{name:'Ink',amount:20.12},{name:'Labor',amount:32.15}];
  const saved=resolveCosts({costOverride:1,costBreakdown},'ADMIN');
  expect(saved.costOverride).toBe(52.27);
  expect(resolveCosts(saved,'RECEPTION',saved)).toEqual(saved);
  expect(()=>resolveCosts({costBreakdown:[{name:'Other',amount:52.27}]},'SUPERVISOR',saved)).toThrow();
  expect(()=>resolveCosts({costBreakdown:[{name:'Ink',amount:-2}]},'ADMIN')).toThrow();
  expect(resolveCosts({costBreakdown:null,costOverride:null},'ADMIN',saved).costOverride).toBeNull();
});
