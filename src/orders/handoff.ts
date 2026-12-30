import {checkCredit} from '../customers/credit';
import {requirePaymentMethod} from '../common/payment-method';
import {BadRequestException,ConflictException,ForbiddenException} from '@nestjs/common';
import {EntityManager} from 'typeorm';
import {Order} from '../entities/order.entity';
import {OrderItems} from '../entities/order-item.entity';
import {PaymentTerm} from '../entities/payment-term.entity';
import {PaymentTransaction} from '../entities/payment-transaction.entity';
import {CreditTerm} from '../enums/credit-term.enum';
import {canStartDesign,canDeliver,requiredPercentForCreditTerm} from '../common/credit-term.util';

export type Staff={id:string;roles:string;permissions?:string[]};
export type Handoff={deliveryLimits?:Record<string,number>;receiptActors?:Record<string,string>; dueDates?:{date:string;at:string;actor:string}[];customerId:string;request?:string;proforma?:string;released?:boolean;confirmed?:boolean;history:{actor:string;role:string;action:string;at:string}[]};
export function allow(user:Staff,...roles:string[]){
 if(!user?.id||!['ADMIN',...roles].includes(user.roles))throw new ForbiddenException('This action belongs to '+roles.join(' or '));
}
/** Permission-first gate: ADMIN role or any listed permission code. */
export function allowPerm(user:Staff,...codes:string[]){
 if(!user?.id)throw new ForbiddenException('Authentication required');
 if(user.roles==='ADMIN')return;
 const set=new Set(user.permissions||[]);
 if(codes.some(c=>set.has(c)))return;
 throw new ForbiddenException('Missing permission (need one of: '+codes.join(', ')+')');
}
export function record(order:Order,user:Staff,action:string){
 order.handoff??={customerId:order.customerId,history:[]};
 order.handoff.history.push({actor:user.id,role:user.roles,action,at:new Date().toISOString()});
}
export function checkCustomer(order:Order,customerId:string){
 if(!customerId||order.customerId!==customerId||order.handoff&&order.handoff.customerId!==customerId)throw new ConflictException('Customer mismatch. Return this order to the supervisor.');
}
export function complete(lines:OrderItems[]){
 return lines.length > 0 && lines.every(line => {
   const quantity = Number(line.quantity);
   return quantity > 0 && Number(line.quantityProduced) >= quantity - 1e-9 &&
     Number(line.quantityQualityControlled) >= quantity - 1e-9;
 });
}

function ready(line: OrderItems) {
  return Math.max(0,Math.min(Number(line.quantity),Number(line.quantityProduced)||0,Number(line.quantityQualityControlled)||0));
}
export function authorizedQuantity(order:Order,line:OrderItems){
  if(!order.handoff?.confirmed)return 0;
  // Earlier confirmations required QC of every unit.
  const limits=order.handoff.deliveryLimits;
  return limits ? Number(limits[line.id]||0) : ready(line);
}
export function needsConfirmation(order:Order,line:OrderItems){
  return ready(line)>Math.max(authorizedQuantity(order,line),Number(line.quantityDelivered)||0)+1e-9;
}

export function financeAction(order: Order, lines: OrderItems[], sign: boolean, user: Staff) {
  if (!sign) {
    allowPerm(user, 'jobs.payment', 'payments.manage');
    return 'payment';
  }
  if (!order.handoff?.released) {
    allowPerm(user, 'jobs.release', 'payments.manage');
    return 'release';
  }
  allowPerm(user, 'jobs.confirm', 'payments.manage');
  if (!lines.some(line=>needsConfirmation(order,line))) {
    throw new ConflictException(order.handoff.confirmed?'Delivery already confirmed for all ready quantities':'Finish production and QC for at least one unit');
  }
  return 'confirm';
}
export const READY_FOR_DELIVERY = 'Ready for Delivery';
export function awaitingPickup(order: Order, line: OrderItems) {
 return authorizedQuantity(order,line) > Number(line.quantityDelivered || 0) + 1e-9;
}
export function requireRelease(order:Order,delivery=false){
 checkCustomer(order,order.customerId);
 if(!order.adminApproval||!order.handoff?.released)throw new ConflictException('Supervisor approval and Finance release required');
 if(delivery&&!order.handoff.confirmed)throw new ConflictException('Finance must confirm the balance before delivery');
}

// Edited is the existing designer transfer status. Approved covers older reviewed lines.
export const productionStatuses = ['Edited','Approved','Production','Quality Control','Printed','Until Delivery'];

/** Who owns the next departmental step (guide flowchart). */
export function nextDepartment(order:Order,lines:OrderItems[]=[]){
 if(!order.adminApproval)return 'Supervisor';
 if(!order.handoff?.released)return 'Finance (Gate 1)';
 const items=lines.length?lines:order.orderItems||[];
 if(!items.length)return 'Design';
 const qty=(n:any)=>Math.max(0,Number(n)||0);
 const allDelivered=items.every(l=>qty(l.quantityDelivered)>=qty(l.quantity)-1e-9);
 if(allDelivered)return 'Done';
 if(items.some(l=>needsConfirmation(order,l)))return 'Finance (Gate 2)';
 if(items.some(l=>awaitingPickup(order,l)))return 'Reception (Delivery)';
 const needsDesign=items.some(l=>['Received','Rejected'].includes(l.status));
 if(needsDesign)return 'Design';

 const needsPrint=items.some(l=>{
  const ordered=qty(l.quantity);const produced=qty(l.quantityProduced);
  return produced<ordered-1e-9&&productionStatuses.includes(l.status);
 });
 if(needsPrint)return 'Production';
 const needsQc=items.some(l=>qty(l.quantityQualityControlled)<Math.min(qty(l.quantity),qty(l.quantityProduced))-1e-9);
 if(needsQc)return 'Quality Control';
 if(!order.handoff?.confirmed)return 'Production';
 return 'Reception (Delivery)';
}
const cents=(n:number)=>Math.round(n*100);
export async function saveFinance(m:EntityManager,id:string,body:any,user:Staff){
 allowPerm(user,'jobs.release','jobs.confirm','jobs.payment','payments.manage');
 const lock={mode:'pessimistic_write' as const};
 const order=await m.findOneOrFail(Order,{where:{id},lock});
 checkCustomer(order,body.customerId);
 if(!order.adminApproval)throw new ConflictException('Awaiting supervisor approval');
 const [pi]=await m.query('SELECT id,customerId FROM proforma_invoices WHERE convertedOrderId=?',[id]);
 if(pi)checkCustomer(order,pi.customerId);
 if(!pi&&!order.handoff?.request)throw new ConflictException('A customer request or approved proforma is required');
 const term=await m.findOneOrFail(PaymentTerm,{where:{orderId:id},lock});
 const lines=await m.findBy(OrderItems,{orderId:id});
 const action = financeAction(order, lines, body.sign === true, user);
 const existing=await m.findBy(PaymentTransaction,{paymentTermId:term.id});
 const transactions=body.transactions;
 if(!Array.isArray(transactions)||existing.some(t=>!transactions.some(row=>row.id===t.id)))throw new ConflictException('Payment history changed. Refresh the order first.');
 if(!Object.values(CreditTerm).includes(body.creditTerm))throw new BadRequestException('Select a payment term');
 if(order.handoff?.released&&term.creditTerm!==body.creditTerm)throw new ConflictException('The released payment term is locked');
 const total=cents(order.grandTotal);
 if(!(total>0)||total!==cents(Number(body.grandTotal)))throw new ConflictException('Review the current approved total');
 let paid=0,added=0;
 const seen=new Set<string>();
 for(const row of transactions){
 const amount=cents(Number(row.amount));
 const date=new Date(row.date);
 if(!Number.isSafeInteger(amount)||amount<=0||!Number.isFinite(date.getTime())||!row.paymentMethod?.trim())throw new BadRequestException('Enter a valid payment date, method and amount');
 const old=existing.find(t=>t.id===row.id);
 if(row.id&&(!old||seen.has(row.id)))throw new ConflictException('Invalid payment reference');
 if(old)seen.add(old.id);
 const status=String(row.status??'paid').toLowerCase()==='paid'?'Paid':'Pending';
 if(old&&old.status.toLowerCase()==='paid'){
 if(status!=='Paid'||amount!==cents(old.amount)||row.paymentMethod!==old.paymentMethod||row.reference!==old.reference)throw new ConflictException('Posted receipts cannot be edited');
 }else{
 await requirePaymentMethod(m,row.paymentMethod);
 const saved=await m.save(PaymentTransaction,{id:old?.id,paymentTermId:term.id,date,amount:amount/100,paymentMethod:row.paymentMethod,status,reference:row.reference?.trim()||old?.reference||order.series+'-'+(existing.length+(++added)),description:row.description||''});
 if(status==='Paid'){
   order.handoff??={customerId:order.customerId,history:[]};
   (order.handoff.receiptActors??={})[saved.id]=user.id;
 }
 }
 if(status==='Paid')paid+=amount;
 }
 if(paid>total)throw new ConflictException('Payment exceeds the approved amount');
 const enteringCredit=term.creditTerm!==body.creditTerm;
 term.creditTerm=body.creditTerm;term.forcePayment=term.creditTerm===CreditTerm.FULL_PAYMENT;
 term.totalAmount=paid/100;term.remainingAmount=(total-paid)/100;
 term.status=paid===total?'Fully Paid':paid?'Partially Paid':'Not Paid';
 if(enteringCredit || action==='release')await checkCredit(m,order.customerId,term.creditTerm,term.remainingAmount,id);
 await m.save(term);
 if(action==='release'&&!canStartDesign(paid,total,term.creditTerm))
   throw new ConflictException('Requires '+requiredPercentForCreditTerm(term.creditTerm)+'% before design');
 if(action==='confirm'&&!canDeliver(term.remainingAmount,term.creditTerm))
   throw new ConflictException('Collect the remaining balance before delivery');
 const labels={release:'Verified request and released to design',confirm:'Confirmed for delivery',payment:'Recorded payment'};
 record(order,user,labels[action]+' / '+term.creditTerm+' / ETB '+term.totalAmount+' paid');
 if(action==='release'){order.handoff.released=true;order.status='Design';}
 if(action==='confirm'){
   order.handoff.confirmed=true;
   order.status=READY_FOR_DELIVERY;
   order.handoff.deliveryLimits=Object.fromEntries(lines.map(line=>[line.id,ready(line)]));
   order.handoff.history[order.handoff.history.length-1].action+=' / cumulative release '+JSON.stringify(order.handoff.deliveryLimits);
 }
 await m.save(order);
 const paidPercent=total>0?Math.min(100,(paid/total)*100):100;
 return {
  released:!!order.handoff.released,
  confirmed:!!order.handoff.confirmed,
  balance:term.remainingAmount,
  paidAmount:term.totalAmount,
  paidPercent:Number(paidPercent.toFixed(2)),
  requiredPercent:requiredPercentForCreditTerm(term.creditTerm),
  creditTerm:term.creditTerm,
  nextDepartment:nextDepartment(order,lines),
  handoff:order.handoff,
 };
}
