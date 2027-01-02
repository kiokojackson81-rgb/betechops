export type StockCount = { expectedQuantity: number; actualQuantity: number; lastBuyingPrice: number | null };
export function stockVariance<T extends StockCount>(items:T[]) {
  const rows=items.map(item=>{
    const delta=item.actualQuantity-item.expectedQuantity;
    const cost=item.lastBuyingPrice;
    const amount=!delta ? 0 : cost!==null && cost>0 ? Math.round(delta*cost*100)/100 : null;
    return {...item,delta,amount};
  });
  const totals=rows.reduce((s,row)=>{
    s.expected+=row.expectedQuantity;
    s.counted+=row.actualQuantity;
    if(row.delta<0) s.short+=-row.delta;
    if(row.delta>0) s.extra+=row.delta;
    if(row.amount===null) s.unpriced++;
    else if(row.amount<0) s.loss-=row.amount;
    else s.gain+=row.amount;
    return s;
  },{expected:0,counted:0,short:0,extra:0,loss:0,gain:0,unpriced:0});
  return {rows,totals};
}
