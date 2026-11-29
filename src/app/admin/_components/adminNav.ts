// src/app/admin/_components/adminNav.ts
import { Package, Store, Receipt, FileText, Truck, Layers, Settings, BarChart3, LifeBuoy, WalletCards, HeartHandshake, Users, PhoneCall, MessageSquareWarning } from "lucide-react";

export type AdminNavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  countKey?: string;
  children?: Array<{
    href: string;
    label: string;
    countKey?: string;
  }>;
};

export const NAV: AdminNavItem[] = [
  { href: "/admin", label: "Overview", icon: Receipt },
  { href: "/admin/attendants", label: "Staffs", icon: Store },
  {
    href: "/admin/branches",
    label: "Branches",
    icon: Store,
    children: [
      { href: "/admin/branches", label: "Open a branch" },
      { href: "/admin/shops", label: "Manage branches" },
    ],
  },
  {
    href: "/admin/agents",
    label: "Agents",
    icon: Users,
    children: [
      { href: "/admin/agents", label: "All Agents" },
      { href: "/admin/agents/pending-sales", label: "Sales" },
      { href: "/admin/agents/commissions", label: "Commissions" },
      { href: "/admin/agents/payouts", label: "Payouts" },
      { href: "/admin/agents/fraud", label: "Fraud & Risk" },
    ],
  },
  {
    href: "/admin/orders",
    label: "Orders",
    icon: Package,
    countKey: "orders",
    children: [
      { href: "/admin/orders", label: "Jumia Orders", countKey: "orders" },
    ],
  },
  {
    href: "/admin/receipts",
    label: "Receipts",
    icon: WalletCards,
    children: [
      { href: "/admin/receipts", label: "Receipts" },
      { href: "/admin/pod", label: "POD Delivery Centre" },
      { href: "/admin/pos-management", label: "Catalogue" },
      { href: "/admin/product-contributors/withdrawals", label: "Contributor withdrawals" },
      { href: "/admin/customers", label: "Customers" },
      { href: "/admin/settings/shop-images", label: "Shop Images" },
      { href: "/admin/marketing-report?impersonateId=cmimxqf9t0003v5mcjdq8x61p", label: "SalesOps" },
      { href: "/admin/reviews-referrals", label: "Customer Reviews", countKey: "customerReviews" },
      { href: "/admin/returns", label: "Projects", countKey: "projects" },
      { href: "/admin/lipa-pole-pole", label: "Lipa Pole Pole" },
      { href: "/admin/receipts/missing-buying", label: "Pending Pricing", countKey: "pendingPricing" },
      { href: "/admin/receipts?tab=website-orders", label: "Website Orders", countKey: "websiteOrders" },
      { href: "/admin/mpesa-payments", label: "M-Pesa Payments" },
      { href: "/admin/mpesa-refunds", label: "M-Pesa Refunds" },
      { href: "/admin/quotation-center", label: "Quotation Center", countKey: "quotationCenter" },
      { href: "/admin/quotation-center/site-visits", label: "Site Visits", countKey: "siteVisits" },
    ],
  },
  { href: "/admin/online/summary", label: "Jumia Activities", icon: Truck },
  {
    href: "/admin/communications/voice",
    label: "Voice Calls",
    icon: PhoneCall,
    children: [
      { href: "/admin/communications/voice", label: "Operations Center" },
      { href: "/admin/communications/voice/settings", label: "Softphone Settings" },
    ],
  },
  { href: "/admin/catalog", label: "Catalog", icon: Layers },
  { href: "/admin/marketing-report", label: "Marketing report", icon: BarChart3 },
  { href: "/admin/support-report", label: "Support report", icon: LifeBuoy },
  { href: "/admin/complaints", label: "Complaints & Issues", icon: MessageSquareWarning },
  { href: "/admin/wellness", label: "Wellness", icon: HeartHandshake, countKey: "wellness" },
  { href: "/admin/reports", label: "Reports", icon: FileText },
  { href: "/admin/settings", label: "Settings", icon: Settings },
];
