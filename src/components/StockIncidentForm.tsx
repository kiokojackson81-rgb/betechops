"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type Receipt = { number:string; items:{id:string;quantity:number;product:{name:string;sku:string}}[] };
type Props={branchId:string;inventory:{quantity:number;product:{id:string;name:string;sku:string}}[]};
const field="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-950 p-3 text-white";

export default function StockIncidentForm({branchId,inventory}:Props){
  const router=useRouter();
  const [reason,setReason]=useState("DAMAGED");
  const [number,setNumber]=useState("");
  const [receipt,setReceipt]=useState<Receipt>();
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const base="/api/branches/"+encodeURIComponent(branchId)+"/stock-deduction-requests";
  const exchange=reason==="EXCHANGE";
  const needPhoto=!exchange && reason!=="LOSS";
  async function read(url:string,options?:RequestInit){
    const response=await fetch(url,options);
    const body=await response.json();
    if(!response.ok) throw new Error(body.error || "Request failed. Try again.");
    return body;
  }
  async function run(action:()=>Promise<void>){
    setBusy(true);setMessage("");
    try{await action();}catch(error){setMessage(error instanceof Error?error.message:"Request failed.");}
    finally{setBusy(false);}
  }
  async function submit(form:HTMLFormElement){
    const fields=new FormData(form);
    const receiptLineId=fields.get("line");
    if((exchange || number.trim()) && (!receipt || !receiptLineId)) throw new Error("Find the receipt and select the original item.");
    const file=fields.get("image");
    let photoUrl;
    if(file instanceof File && file.size){
      const body=new FormData();body.append("file",file);
      photoUrl=(await read(base+"/upload",{method:"POST",body})).url;
    }
    await read(base,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
      productId:fields.get("product"),reason,quantity:fields.get("quantity"),explanation:fields.get("details"),photoUrl,
      receiptNumber:receipt?.number,receiptLineId:receiptLineId || undefined,
    })});
    form.reset();setReceipt(undefined);setNumber("");setReason("DAMAGED");
    setMessage("Submitted for approval. Stock changes once approved.");router.refresh();
  }
  return <form className="rounded-2xl border border-rose-400/25 bg-slate-900 p-5 text-slate-100" onSubmit={event=>{
    event.preventDefault();const form=event.currentTarget;void run(()=>submit(form));
  }}>
    <h2 className="text-xl font-semibold">Report loss / damage / exchange</h2>
    <p className="my-2 text-sm text-slate-300">Approval deducts the selected stock. Only report quantities that still need to leave available stock.</p>
    <fieldset disabled={busy} className="grid min-w-0 gap-4 md:grid-cols-2">
      <label>Incident<select aria-label="Incident" className={field} value={reason} onChange={e=>setReason(e.target.value)}>
        {["LOSS","DAMAGED","EXCHANGE","FAULTY","EXPIRED","OTHER"].map(r=><option value={r} key={r}>{r==="DAMAGED"?"Damage":r[0]+r.slice(1).toLowerCase()}</option>)}
      </select></label>
      <label>Quantity<input className={field} required name="quantity" type="number" min="1" step="1" defaultValue="1"/></label>
      <div className="md:col-span-2">
        <label>{exchange?"Previous receipt number (required)":"Receipt number, if related to a sale"}
          <input className={field} required={exchange} value={number} onChange={e=>{setNumber(e.target.value);setReceipt(undefined);}}/>
        </label>
        <button type="button" disabled={!number.trim()} className="mt-2 text-cyan-300 disabled:opacity-50" onClick={()=>void run(async()=>{
          setReceipt(await read(base+"?receipt="+encodeURIComponent(number.trim())));
        })}>Find receipt</button>
      </div>
      {receipt && <label className="md:col-span-2">{exchange?"Item being exchanged":"Original receipt item"}
        <select name="line" className={field} required defaultValue=""><option value="">Select receipt item</option>
          {receipt.items.map(i=><option key={i.id} value={i.id}>{i.product.name} · {i.product.sku} × {i.quantity}</option>)}
        </select></label>}
      <label>{exchange?"Replacement leaving stock":"Affected stock item"}
        <select className={field} required name="product" defaultValue=""><option value="">Choose stock</option>
          {inventory.filter(r=>r.quantity>0).map(({product,quantity})=><option key={product.id} value={product.id}>{product.name} · {product.sku} ({quantity} available)</option>)}
        </select></label>
      <label>Photo {needPhoto?"(required)":"(optional)"}<input className={field} type="file" name="image" accept="image/jpeg,image/png,image/webp" required={needPhoto}/>
        <small>JPG, PNG or WebP up to 8 MB. Keep personal details out of photos.</small></label>
      <label className="md:col-span-2">What happened?<textarea required minLength={8} maxLength={1200} name="details" className={field}/></label>
      {exchange && <p className="md:col-span-2 text-amber-200">Returned items are not automatically added to sellable stock.</p>}
      <button className="rounded-lg bg-rose-300 p-3 font-semibold text-slate-950">{busy?"Working…":"Submit for admin approval"}</button>
    </fieldset>
    {message && <p role="status" className="mt-3 text-amber-200">{message}</p>}
  </form>;
}
