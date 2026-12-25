export function productWhatsAppOrderHref(name: string, price: number): string {
  const formattedPrice = Number(price).toLocaleString("en-KE", { maximumFractionDigits: 2 });
  const message = `Hello Betech Solar, I would like to order ${name}, going at KSh ${formattedPrice}.`;
  return `https://wa.me/254722151083?text=${encodeURIComponent(message)}`;
}
