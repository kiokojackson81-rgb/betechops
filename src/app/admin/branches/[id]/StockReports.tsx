import { prisma } from "@/lib/prisma";
import { stockVariance } from "@/lib/stockVariance";
import StockIncidentForm from "@/components/StockIncidentForm";

type Product={id:string;name:string;sku:string;lastBuyingPrice:number|null};
type Props={branchId:string;inventory:{quantity:number;product:Product}[]};
const money=(value:number|null)=>value===null?"Unpriced":"KES "+value.toLocaleString("en-KE",{maximumFractionDigits:2});
const date=(value:Date)=>value.toLocaleString("en-KE",{timeZone:"Africa/Nairobi"});
const panel="my-4 rounded-2xl border border-slate-700 bg-slate-950 p-5 text-slate-100";
const heading="cursor-pointer text-lg font-semibold text-cyan-200";

export default async function StockReports({branchId,inventory}:Props){
  const where={shopId:branchId};
  const [counts,incidents]=await Promise.all([
    prisma.branchStockTake.findMany({where,orderBy:{createdAt:"desc"}}),
    prisma.branchStockDeductionRequest.findMany({where,orderBy:{createdAt:"desc"}}),
  ]);
  const ids=counts.map(c=>c.id);
  const [items,logs,users]=await Promise.all([
    prisma.branchStockTakeItem.findMany({where:{stockTakeId:{in:ids}}}),
    prisma.actionLog.findMany({where:{OR:[
      {entity:"BranchStockTake",entityId:{in:ids},action:"COUNT"},
      {entity:"BranchStockDeductionRequest",entityId:{in:incidents.map(i=>i.id)},action:"REPORT"},
    ]},select:{entityId:true,after:true}}),
    prisma.user.findMany({where:{id:{in:[...new Set([
      ...counts.flatMap(c=>[c.submittedById,c.reviewedById]),...incidents.flatMap(i=>[i.requestedById,i.reviewedById]),
    ].filter((id):id is string=>!!id))]}},select:{id:true,name:true,email:true}}),
  ]);
  const names=new Map(users.map(u=>[u.id,u.name||u.email||u.id]));
  const records=new Map(logs.map(l=>[l.entityId,l.after as {products?:Product[];link?:{receiptId:string;number:string}}|null]));
  const products=new Map(inventory.map(r=>[r.product.id,r.product]));
  return <>
    <details className={panel}>
      <summary className={heading}>Weekly stock report ({counts.length})</summary>
      <p className="my-3 text-sm text-slate-400">Each count compares the physical quantity with the system balance at submission. Costs use buying prices. Review pending counts under Deliveries &amp; approvals.</p>
      {!counts.length && <p>No counts submitted.</p>}
      {counts.map((take,index)=>{
        const snapshot=records.get(take.id)?.products;
        const lookup=snapshot?new Map(snapshot.map(p=>[p.id,p])):products;
        const {rows,totals:t}=stockVariance(items.filter(i=>i.stockTakeId===take.id).map(i=>{
          const p=lookup.get(i.productId);
          return {...i,name:p?.name||i.productId,sku:p?.sku,lastBuyingPrice:p?.lastBuyingPrice??null};
        }));
        return <details key={take.id} open={index===0} className="my-3 rounded-xl border border-slate-700 p-3">
          <summary className="cursor-pointer font-semibold">{date(take.createdAt)} · {names.get(take.submittedById)} · {take.status} · {rows.filter(r=>r.delta).length} differences</summary>
          {take.reviewedById && <p>Reviewed by {names.get(take.reviewedById)} {take.reviewedAt && date(take.reviewedAt)}</p>}
          {take.note && <p>{take.note}</p>}
          {!snapshot && <p className="text-amber-300">Historical count estimated using current costs.</p>}
          <div className="my-3 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-rose-950/50 p-3 text-rose-200">Shortage · {t.short} units<br/>{money(t.loss)}</div>
            <div className="rounded-xl bg-emerald-950/50 p-3 text-emerald-200">Surplus · {t.extra} units<br/>{money(t.gain)}</div>
            <div className="rounded-xl bg-slate-800 p-3">Total discrepancy · {t.short+t.extra} units<br/>{money(t.loss+t.gain)}</div>
          </div>
          {!!t.unpriced && <p className="text-amber-300">Partial amounts only. {t.unpriced} differences have no buying price.</p>}
          <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm">
            <thead><tr>{["Product / SKU","System","Counted","Difference","Unit cost","Value difference"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead>
            <tbody>{rows.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).map(r=><tr key={r.id} className={"border-t border-slate-700 "+(r.delta<0?"text-rose-300":r.delta>0?"text-emerald-300":"text-slate-400")}>
              <td className="p-2">{r.name} · {r.sku}</td><td>{r.expectedQuantity}</td><td>{r.actualQuantity}</td><td>{r.delta>0?"+":""}{r.delta}</td><td>{money(r.lastBuyingPrice || null)}</td><td>{money(r.amount)}</td>
            </tr>)}</tbody>
            <tfoot><tr className="border-t border-slate-600 font-semibold"><td className="p-2">Net total</td><td>{t.expected}</td><td>{t.counted}</td><td>{t.counted-t.expected}</td><td/><td>{money(t.gain-t.loss)}</td></tr></tfoot>
          </table></div>
        </details>;
      })}
    </details>
    <details className={panel}>
      <summary className={heading}>Report loss / damage / exchange</summary>
      <StockIncidentForm branchId={branchId} inventory={inventory.map(({product,quantity})=>({product:{id:product.id,name:product.name,sku:product.sku},quantity}))}/>
      <h3 className="my-4 font-semibold">Incident history ({incidents.length})</h3>
      {incidents.map(i=>{
        const link=records.get(i.id)?.link;
        const p=products.get(i.productId);
        return <details key={i.id} className="border-t border-slate-700 py-3">
          <summary className="cursor-pointer">{date(i.createdAt)} · {i.reason} · {p?.name||i.productId} × {i.quantity} · {i.status}</summary>
          <p>Reported by {names.get(i.requestedById)} {i.reviewedById && " · Reviewed by "+names.get(i.reviewedById)}</p>
          <p>{i.explanation}</p>
          {link && <a className="mr-4 text-cyan-300 underline" href={"/receipts/"+encodeURIComponent(link.receiptId)} target="_blank" rel="noreferrer">{link.number}</a>}
          {i.photoUrl && <a className="text-cyan-300 underline" href={i.photoUrl} target="_blank" rel="noreferrer">View photo</a>}
        </details>;
      })}
    </details>
  </>;
}
