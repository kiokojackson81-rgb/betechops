import { Award, CalendarDays, Check, CircleDot, Clock, Download, FileText, LogIn, MessageCircle, PackageSearch, Phone, ShieldCheck, Star } from "lucide-react";
import Link from "next/link";
import { footerGroups } from "@/app/shop/shopData";
import { receiptMoney, type CustomerReceiptPresentation } from "@/lib/customerReceiptPresentation";
import type { ReceiptReferralOffer } from "@/lib/reviewsReferrals";
import ReceiptReferralCard from "./ReceiptReferralCard";
import ProjectPaymentOptions from "./ProjectPaymentOptions";
import PesapalPaymentButton from "./PesapalPaymentButton";
import styles from "./receipt.module.css";

const contacts = footerGroups.flatMap(group => group.links);
const whatsapp = contacts.find(link => link.href.startsWith("https://wa.me/"))!.href;
const phone = contacts.find(link => link.href.startsWith("tel:"))!.href;

export default function ReceiptLandingPage({ receipt, token, reviewUrl, offers, projectDocumentsReady }: { receipt: CustomerReceiptPresentation; token: string; reviewUrl: string | null; offers: ReceiptReferralOffer[]; projectDocumentsReady: boolean }) {
  const pdf = `/r/${encodeURIComponent(token)}`;
  const paid = receipt.status === "Paid in full";
  const deliveryFailed = receipt.delivery?.status === "failed" || receipt.delivery?.status === "delivery_failed";
  const deliveryCancelled = receipt.delivery?.status === "cancelled" || receipt.delivery?.status === "canceled";
  return <div className={styles.page}>
    <article className="mx-auto max-w-3xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm max-[480px]:rounded-none max-[480px]:border-x-0">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-5 py-5 sm:px-8">
        <a href="https://www.betech.co.ke" aria-label="Betech Solar Solutions home" className="inline-block"><span className="block text-4xl font-black leading-none tracking-tight text-[#870000]">BETECH</span><span className="mt-1 block text-[10px] font-bold tracking-[.3em]">SOLAR SOLUTIONS</span><span className="mt-1 block text-[10px] italic tracking-wider text-slate-500">Powering a Brighter Kenya</span></a>
        <nav aria-label="Customer account" className="flex flex-wrap items-center justify-end gap-2 text-sm font-semibold">
          <Link href="/account/orders" className="inline-flex min-h-10 items-center gap-2 rounded-lg px-3 text-slate-700 transition hover:bg-slate-100 hover:text-[#870000]"><PackageSearch size={18} aria-hidden="true" />Order history</Link>
          <Link href="/login/phone?callbackUrl=%2Faccount" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#870000] px-3 text-white transition hover:bg-[#690000]"><LogIn size={18} aria-hidden="true" />Log in</Link>
        </nav>
      </header>
      <div className="p-5 sm:p-8">
        <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Your receipt</h1>
        <p className="mt-2 text-lg text-slate-600">Thank you for choosing Betech.</p>
        <section aria-label="Payment summary" className="mt-5 rounded-xl border border-emerald-200 bg-[#eafaf0] p-5 sm:p-6">
          <h2 className="flex items-center gap-3 text-xl font-bold text-emerald-900"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">{paid ? <Check aria-hidden="true" /> : <Clock aria-hidden="true" />}</span>{receipt.status}</h2>
          <dl className="mt-5 grid gap-x-5 gap-y-3 text-sm sm:grid-cols-[140px_1fr] sm:text-base">
            <dt className="text-slate-600">Customer</dt><dd className="-mt-2 break-words font-semibold sm:mt-0">{receipt.customerName}</dd>
            <dt className="text-slate-600">Receipt number</dt><dd className="-mt-2 break-all sm:mt-0">{receipt.receiptNumber}</dd>
            <dt className="text-slate-600">Payment date</dt><dd className="-mt-2 sm:mt-0">{receipt.paymentDate}</dd>
          </dl>
          <dl className="mt-5 grid gap-4 border-t border-emerald-200 pt-5 sm:grid-cols-[1.3fr_1fr]">
            <div><dt className="text-sm text-slate-600">Amount paid</dt><dd className="mt-1 break-words text-3xl font-extrabold tracking-tight text-emerald-900 sm:text-4xl">{receiptMoney(receipt.paid)}</dd></div>
            <div className="sm:border-l sm:border-emerald-200 sm:pl-5"><dt className="text-sm text-slate-600">Outstanding balance</dt><dd className="mt-1 break-words text-2xl font-bold text-emerald-900">{receiptMoney(receipt.balance)}</dd></div>
          </dl>
          {receipt.project?.paymentTerm === "DEPOSIT_AND_BALANCE" && receipt.balance > 0 ? <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"><p className="font-bold">Deposit received: {receiptMoney(receipt.project.depositPaid)}</p><p className="mt-1">Project total: {receiptMoney(receipt.total)}. Remaining balance: {receiptMoney(receipt.balance)}.</p></div> : null}
        </section>
        <PurchaseSummary receipt={receipt} pdf={pdf} />
        {receipt.delivery ? <section aria-label="Delivery status" className={`mt-4 rounded-xl border p-4 text-sm ${deliveryFailed || deliveryCancelled ? "border-rose-200 bg-rose-50 text-rose-900" : "border-sky-200 bg-sky-50 text-sky-950"}`}>
          <p className="font-bold">Delivery: {receipt.delivery.status === "delivered" ? "Delivered" : receipt.delivery.status === "dispatched" ? "Dispatched" : deliveryCancelled ? "Cancelled" : deliveryFailed ? "Delivery failed" : "Pending"}</p>
          {deliveryCancelled ? <p className="mt-1">This order has been cancelled. It will not be dispatched. Please place a new order if you would still like the item.</p> : deliveryFailed ? <div className="mt-1 space-y-2"><p>We could not complete this delivery.</p><p>Please <Link className="font-semibold underline" href="/shop">place a new order</Link> or contact Betech Customer Care for assistance.</p></div> : receipt.delivery.status === "delivered" ? <p className="mt-1">Your order has been delivered. Thank you for choosing Betech Solar Solutions.</p> : <DeliveryMessage delivery={receipt.delivery} balance={receipt.balance} />}
        </section> : null}
        {receipt.project ? <ProjectStatusCard project={receipt.project} /> : null}
        {receipt.project && receipt.project.stage !== "CANCELLED" && receipt.balance > 0 && (receipt.project.paymentTerm !== "DEPOSIT_AND_BALANCE" || receipt.project.depositDueNow > 0) ? (
          <ProjectPaymentOptions token={token} balance={receipt.balance} amountDueNow={receipt.project.depositDueNow || receipt.balance} initialPhone={receipt.customerPhone} customerName={receipt.customerName} />
        ) : null}
        {receipt.delivery?.isRiderDelivery && receipt.delivery.paymentLabel === "Pay on delivery" && receipt.balance > 0 ? (
          <ProjectPaymentOptions token={token} balance={receipt.balance} initialPhone={receipt.customerPhone} customerName={receipt.customerName} paymentMode="delivery" />
        ) : null}
        {!receipt.project && !(receipt.delivery && !receipt.delivery.isRiderDelivery) && !(receipt.delivery?.isRiderDelivery && receipt.delivery.paymentLabel === "Pay on delivery") && receipt.balance > 0 ? (
          <PesapalPaymentButton token={token} balance={receipt.balance} />
        ) : null}
        {receipt.project ? <ProjectDocumentsCard project={receipt.project} token={token} documentsReady={projectDocumentsReady} /> : null}
        <section aria-labelledby="help-heading" className="mt-6 border-t border-slate-200 pt-5">
          <h2 id="help-heading" className="text-xl font-bold">Need help with your purchase?</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2"><a href={whatsapp} target="_blank" rel="noreferrer" className="receipt-secondary"><MessageCircle size={22} aria-hidden="true" />WhatsApp Support</a><a href={phone} className="receipt-secondary"><Phone size={21} aria-hidden="true" />Call Us</a></div>
          <a href="https://www.betech.co.ke/support/report-issue" rel="noreferrer" className="mx-auto mt-2 flex min-h-11 w-fit items-center text-sm font-medium text-[#870000] underline">Report an Issue</a>
        </section>
        <section aria-labelledby="review-heading" className="mt-3 flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-5">
          <div><h2 id="review-heading" className="text-xl font-bold">How was your experience?</h2><p className="mt-1 text-slate-600">Share feedback about your purchase.</p></div>
          {reviewUrl ? <a href={reviewUrl} rel="noreferrer" className="receipt-secondary max-sm:w-full"><Star size={22} aria-hidden="true" />Write a Review</a> : <p className="text-sm text-slate-600">Reviews are temporarily unavailable. Please try again later.</p>}
        </section>
        <ReceiptReferralCard token={token} offers={offers} />
        <footer className="mt-5 border-t border-slate-200 pt-3 text-sm text-slate-600">
          <div className="flex flex-wrap items-center justify-between gap-x-4"><nav aria-label="Receipt legal links" className="flex gap-5"><a href="https://www.betech.co.ke/p/terms" rel="noreferrer" className="inline-flex min-h-11 items-center text-[#870000]">Terms &amp; Conditions</a><a href="https://www.betech.co.ke/privacy" rel="noreferrer" className="inline-flex min-h-11 items-center text-[#870000]">Privacy</a></nav><p>Keep your receipt link private.</p></div>
          <p className="mt-3">© {new Date().getFullYear()} Betech Solar Solutions. All rights reserved.</p><p className="mt-1">Powering a Brighter Kenya.</p>
        </footer>
      </div>
    </article>
  </div>;
}

function DeliveryMessage({ delivery, balance }: { delivery: NonNullable<CustomerReceiptPresentation["delivery"]>; balance: number }) {
  const riderDelivery = delivery.isRiderDelivery;
  if (balance <= 0) return <div className="mt-1 space-y-2"><p><strong>Payment received in full.</strong> Your order is paid.</p><p>{riderDelivery ? "We are dispatching your order shortly. Our Betech delivery team will contact you shortly." : "Speedaf will confirm the collection point with you."}</p></div>;
  if (delivery.paymentLabel !== "Pay on delivery") return <p className="mt-1">{delivery.paymentLabel}. We will contact you with delivery arrangements once your order is ready.</p>;
  if (riderDelivery) return <div className="mt-1 space-y-2">{delivery.status === "dispatched" ? <p>Your order has been dispatched. Expect it within <strong>1–3 days</strong>.</p> : null}<p>You will pay <strong>{receiptMoney(balance)}</strong> when our rider delivers your order.</p><p>We are dispatching your order shortly. Our Betech delivery team will contact you shortly.</p>{delivery.servingAgentPhone ? <p>For help with your order, call or WhatsApp <strong>{delivery.servingAgentName}</strong> on <a className="font-semibold underline" href={`tel:${delivery.servingAgentPhone}`}>{delivery.servingAgentPhone}</a>.</p> : <p>For help with your order, call or WhatsApp Betech Customer Care on <a className="font-semibold underline" href="https://wa.me/254722151083">0722151083</a>.</p>}</div>;
  return <div className="mt-1 space-y-2"><p>You will pay <strong>{receiptMoney(balance)}</strong> when you collect your order.</p><p>Speedaf will confirm the collection point with you.</p>{delivery.speedafReceipts.length ? <SpeedafReceipts documents={delivery.speedafReceipts} /> : null}</div>;
}

function PurchaseSummary({ receipt, pdf }: { receipt: CustomerReceiptPresentation; pdf: string }) {
  return <section aria-labelledby="purchase-heading" className="mt-6">
    <h2 id="purchase-heading" className="text-xl font-bold">Purchase summary</h2>
    <ul className="mt-3 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50">
      {receipt.items.map(item => <li key={item.id} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between sm:gap-x-4"><div className="min-w-0"><p className="break-words font-medium">{item.name}</p><p className="mt-1 text-sm text-slate-600">Qty {item.quantity} × {receiptMoney(item.unitPrice)}</p></div><p className="font-semibold sm:shrink-0">{receiptMoney(item.lineTotal)}</p></li>)}
    </ul>
    <dl className="mt-3 rounded-xl border border-slate-200 bg-white p-4 text-sm sm:ml-auto sm:max-w-md">
      <div className="flex items-center justify-between gap-4"><dt className="text-slate-600">Item subtotal</dt><dd className="font-medium">{receiptMoney(receipt.subtotal)}</dd></div>
      {receipt.showDiscount ? <div className="mt-2 flex items-center justify-between gap-4 text-emerald-700"><dt>Discount</dt><dd className="font-medium">−{receiptMoney(receipt.discount)}</dd></div> : null}
      <div className="mt-3 flex items-center justify-between gap-4 border-t border-slate-200 pt-3 text-base font-bold text-slate-950"><dt>Final amount payable</dt><dd>{receiptMoney(receipt.total)}</dd></div>
    </dl>
    <div className="mt-4 grid gap-3 sm:grid-cols-2"><a href={pdf} target="_blank" rel="noreferrer" className="receipt-primary"><FileText size={21} aria-hidden="true" />View Receipt</a><a href={`${pdf}?download=1`} className="receipt-secondary"><Download size={21} aria-hidden="true" />Download PDF</a></div>
  </section>;
}

function ProjectDocumentsCard({ project, token, documentsReady }: { project: NonNullable<CustomerReceiptPresentation["project"]>; token: string; documentsReady: boolean }) {
  const completed = project.stage === "COMPLETED_POSTED";
  const documentBase = `/api/public/receipts/${encodeURIComponent(token)}/project-documents`;
  return <section aria-labelledby="project-documents-heading" className={`mt-6 rounded-xl border p-5 ${completed ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50"}`}>
    <div className="flex items-start gap-3"><span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${completed ? "bg-emerald-600" : "bg-amber-500"}`}>{completed ? <Award aria-hidden="true" /> : <ShieldCheck aria-hidden="true" />}</span><div><p className={`text-xs font-bold uppercase tracking-[0.16em] ${completed ? "text-emerald-800" : "text-amber-800"}`}>Project documents</p><h2 id="project-documents-heading" className="mt-1 text-xl font-bold text-slate-900">{completed ? "Your completion and warranty documents" : "Completion certificate and warranty"}</h2>{completed && documentsReady ? <p className="mt-1 text-sm leading-6 text-slate-700">Your certificate of completion and warranty are ready to view or download.</p> : completed ? <p className="mt-1 text-sm leading-6 text-slate-700">Your certificate of completion and warranty are being processed and will be ready here shortly.</p> : <p className="mt-1 text-sm leading-6 text-slate-700">Your certificate of completion and warranty will be ready for download here once this project is paid and marked completed by our technicians.</p>}</div></div>
    {completed && documentsReady ? <div className="mt-4 grid gap-3 sm:grid-cols-2"><ProjectDocumentActions label="Certificate of completion" url={`${documentBase}/completion`} /><ProjectDocumentActions label="Warranty certificate" url={`${documentBase}/warranty`} /></div> : completed ? <p className="mt-4 rounded-lg bg-white/80 p-3 text-sm text-slate-700">Your documents are being prepared. Please check again shortly.</p> : null}
  </section>;
}

function ProjectDocumentActions({ label, url }: { label: string; url: string }) {
  return <div className="rounded-lg border border-emerald-200 bg-white/80 p-3"><p className="font-semibold text-slate-900">{label}</p><div className="mt-3 flex flex-wrap gap-2"><a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-emerald-700 px-3 text-sm font-bold text-emerald-800"><FileText size={16} aria-hidden="true" />View</a><a href={`${url}?download=1`} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3 text-sm font-bold text-white"><Download size={16} aria-hidden="true" />Download</a></div></div>;
}

function SpeedafReceipts({ documents }: { documents: NonNullable<CustomerReceiptPresentation["delivery"]>["speedafReceipts"] }) {
  return <div>
    <p className="font-semibold">Speedaf receipts</p>
    {documents.map((document) => <div key={document.url} className="mt-2">
      <a className="underline" href={document.url} target="_blank" rel="noreferrer">{document.fileName}</a>
      {document.trackingNumbers.length ? <div className="mt-1 space-y-1">
        {document.trackingNumbers.map((trackingNumber) => <div key={trackingNumber} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200 bg-white/70 px-2.5 py-2">
          <span className="text-slate-700">Tracking: <strong className="font-mono text-sky-950">{trackingNumber}</strong></span>
          <a href="https://speedaf.com/cn-en/send-parcel" target="_blank" rel="noreferrer" className="font-semibold text-sky-800 underline underline-offset-2 hover:text-sky-950">Track your order ↗</a>
        </div>)}
        <p className="text-xs text-slate-600">Copy the tracking number, then paste it on the Speedaf tracking page.</p>
      </div> : null}
    </div>)}
  </div>;
}

const projectStages = [
  ["RECEIPT_CREATED", "Confirmed"],
  ["PROJECT_SCHEDULED", "Scheduled"],
  ["PROJECT_IN_PROGRESS", "In progress"],
  ["PROJECT_INSTALLED", "Installed"],
  ["COMPLETED_POSTED", "Completed"],
] as const;

function ProjectStatusCard({ project }: { project: NonNullable<CustomerReceiptPresentation["project"]> }) {
  const isCancelled = project.stage === "CANCELLED";
  const currentIndex = projectStages.findIndex(([stage]) => stage === project.stage);
  return <section aria-label="Project progress" className={`mt-6 rounded-xl border p-5 sm:p-6 ${isCancelled ? "border-rose-200 bg-rose-50" : "border-sky-200 bg-sky-50"}`}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className={`text-xs font-bold uppercase tracking-[0.16em] ${isCancelled ? "text-rose-700" : "text-sky-700"}`}>Installation project</p>
        <h2 className="mt-1 flex items-center gap-2 text-xl font-bold text-slate-900"><CircleDot className={isCancelled ? "text-rose-600" : "text-sky-600"} size={22} aria-hidden="true" />Project status: {project.stageLabel}</h2>
      </div>
      {project.scheduledDate ? <div className="flex items-center gap-2 rounded-lg bg-white/80 px-3 py-2 text-sm font-semibold text-slate-700"><CalendarDays size={18} className="text-sky-700" aria-hidden="true" />Installation date: {project.scheduledDate}</div> : null}
    </div>
    {!isCancelled ? <ol className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5">{projectStages.map(([stage, label], index) => {
      const complete = currentIndex >= index;
      return <li key={stage} className={`min-h-16 rounded-lg border p-3 text-xs font-bold ${complete ? "border-sky-300 bg-white text-sky-900" : "border-slate-200 bg-white/50 text-slate-500"}`}><span className="mb-2 flex h-5 w-5 items-center justify-center rounded-full bg-current/10">{complete ? <Check size={13} aria-hidden="true" /> : index + 1}</span>{label}</li>;
    })}</ol> : <p className="mt-3 text-sm text-rose-800">This project has been cancelled. Please contact Betech if you need assistance.</p>}
  </section>;
}
