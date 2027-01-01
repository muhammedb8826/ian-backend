import {describe,it,expect} from '@jest/globals';
import { resizeApprovedCosts, quoteMarkup, effectiveLineCost, resolveCosts, checkMargin, lineOverride, netShare } from './line-margin';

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

it('recomputes extended costs, rounds per component and ignores supplied totals',()=>{
  const saved=resolveCosts({costBreakdown:[
    {name:'Labor',quantity:2.5,unitCost:10.01,amount:1},
    {name:'Ink',quantity:3,unitCost:5,amount:200}
  ]},'ADMIN');
  expect(saved.costOverride).toBe(40.03);
  expect(saved.costBreakdown[0].amount).toBe(25.03);
  expect(resolveCosts(saved,'RECEPTION',saved)).toEqual(saved);
  for(const quantity of [0,-1,0.00001,Infinity])
    expect(()=>resolveCosts({costBreakdown:[{name:'Labor',quantity,unitCost:15,amount:15}]},'ADMIN')).toThrow();
});

it('uses only the selected cost sources and preserves the custom subtotal',async()=>{
  const standard=async()=>180;
  expect(await effectiveLineCost(null,false,standard)).toBe(180);
  expect(await effectiveLineCost(100,false,standard)).toBe(100);
  const saved=resolveCosts({mergeStandardCost:true,costBreakdown:[{name:'Ink',amount:100}]},'ADMIN');
  const converted=resolveCosts(saved,'RECEPTION',saved);
  expect(await effectiveLineCost(converted.costOverride,converted.mergeStandardCost,standard)).toBe(280);
  expect(converted.costOverride).toBe(100);
  expect(()=>resolveCosts({...saved,mergeStandardCost:false},'SUPERVISOR',saved)).toThrow();
  await expect(effectiveLineCost(100,true,async()=>0)).rejects.toThrow();
});

it('keeps a manual price distinct from a zero or fractional markup',()=>{
  expect(quoteMarkup(null)).toBeNull();
  expect(quoteMarkup('0.00')).toBe(0);
  expect(quoteMarkup('32.45')).toBe(32.45);
  for (const n of [-1,1000000,31.001,'abc']) expect(()=>quoteMarkup(n)).toThrow();
});

it('requires an admin exception for a 30% markup on ETB 20',()=>{
  expect(quoteMarkup(30)).toBe(30);
  expect(checkMargin('ADMIN',26,20,1)).toBe(true);
  expect(()=>checkMargin('SUPERVISOR',26,20,1)).toThrow('28.58');
  expect(checkMargin('SUPERVISOR',28.58,20,1)).toBe(false);
});

it('accepts proportional resizing and rejects changing a rate during the resize',()=>{
  const base=resolveCosts({costBreakdown:[{name:'Ink',quantity:2,unitCost:10,amount:20}],mergeStandardCost:true},'ADMIN');
  const scaled=resizeApprovedCosts(base,2,5);
  expect(resolveCosts(scaled,'SUPERVISOR',scaled).costOverride).toBe(50);
  expect(scaled.costBreakdown[0]).toEqual({name:'Ink',quantity:5,unitCost:10,amount:50});
  expect(()=>resolveCosts({...scaled,costBreakdown:[{name:'Ink',quantity:5,unitCost:2,amount:10}]},'SUPERVISOR',scaled)).toThrow();
  expect(resizeApprovedCosts(scaled,5,2)).toEqual(base);
});
