"use client";

import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Activity, Archive, ArrowDownUp, BarChart3, Boxes, BriefcaseBusiness, Building2, ChevronDown,
  CircleDollarSign, ClipboardList, FileText, LayoutDashboard, LogOut, Package, Plus, RotateCcw,
  Search, Settings, ShieldCheck, ShoppingBag, Truck, Users, Wallet, X,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  createRequestSchema, expenseSchema, inventoryAdjustmentSchema, loginSchema, moneyInput,
  partySchema, paymentSchema, productSchema, supplierBillSchema,
} from "@gestionpro/shared";
import { ApiError, api, dateLabel, extendedMinor, formatMinor, formatQuantity, minorToInput } from "../lib/api";

type User = { id: string; name: string; email: string; roles: string[]; permissions: string[]; customerId: string | null };
type Session = { token: string; user: User };
type Product = { id: string; sku: string; name: string; description: string | null; unit: string; salePriceMinor: string; averageCostMinor: string; stockQuantityMilli: string; deletedAt: string | null };
type Party = { id: string; name: string; email: string | null; phone: string | null; ledgerBalanceMinor: string; deletedAt: string | null };
type Line = { id?: string; productId: string; quantityMilli: string; unitPriceMinor?: string; unitCostMinor?: string; saleAmountMinor?: string; costAmountMinor?: string; product?: Product; productNameSnapshot?: string; skuSnapshot?: string };
type SalesRequest = { id: string; reference: string; status: string; customer: Party; customerId: string; createdAt: string; adminNote: string | null; lines: Line[]; deletedAt: string | null };
type Delivery = { id: string; reference: string; status: string; subtotalMinor: string; createdAt: string; customer: Party; lines: Line[]; requestId: string };
type Bill = { id: string; reference: string; status: string; supplier: Party; totalMinor: string; createdAt: string; supplierReference: string | null; lines: Line[]; deletedAt: string | null };
type Expense = { id: string; reference: string; description: string; amountMinor: string; incurredAt: string; status: string; category: { name: string } };
type LedgerEntry = { id: string; entryType: string; description: string; amountMinor: string; runningBalanceMinor: string; createdAt: string; sourceId?: string | null };
type NavKey = "overview" | "requests" | "deliveries" | "products" | "inventory" | "customers" | "suppliers" | "bills" | "client-accounts" | "supplier-accounts" | "expenses" | "reports" | "team" | "audit";

const navigation: { key: NavKey; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean; section: string }[] = [
  { key: "overview", label: "Overview", icon: LayoutDashboard, section: "Workspace" },
  { key: "requests", label: "Sales requests", icon: ClipboardList, section: "Sales" },
  { key: "deliveries", label: "Completed sales", icon: ShoppingBag, section: "Sales", adminOnly: true },
  { key: "products", label: "Products", icon: Package, section: "Catalog" },
  { key: "inventory", label: "Inventory", icon: Boxes, section: "Catalog", adminOnly: true },
  { key: "customers", label: "Clients", icon: Users, section: "Partners", adminOnly: true },
  { key: "suppliers", label: "Suppliers", icon: Truck, section: "Partners", adminOnly: true },
  { key: "bills", label: "Purchase bills", icon: FileText, section: "Purchasing", adminOnly: true },
  { key: "client-accounts", label: "Client accounts", icon: Wallet, section: "Finance", adminOnly: true },
  { key: "supplier-accounts", label: "Supplier accounts", icon: Building2, section: "Finance", adminOnly: true },
  { key: "expenses", label: "Expenses", icon: CircleDollarSign, section: "Finance", adminOnly: true },
  { key: "reports", label: "Reports", icon: BarChart3, section: "Insights", adminOnly: true },
  { key: "team", label: "Portal users", icon: BriefcaseBusiness, section: "Administration", adminOnly: true },
  { key: "audit", label: "Audit history", icon: ShieldCheck, section: "Administration", adminOnly: true },
];

const titles: Record<NavKey, [string, string]> = {
  overview: ["Good morning", "A clear view of your distribution business."],
  requests: ["Sales requests", "Review incoming client orders. Requests do not reserve stock."],
  deliveries: ["Completed sales", "Confirmed deliveries, stock movements, and cost snapshots."],
  products: ["Product catalog", "Manage items, prices, and cost history."],
  inventory: ["Inventory", "One warehouse  -  live stock balance and movement history."],
  customers: ["Clients", "Client records and portal account access."],
  suppliers: ["Suppliers", "Supplier records and purchase relationships."],
  bills: ["Purchase bills", "Validate supplier bills to add stock and update the supplier account."],
  "client-accounts": ["Client accounts", "Independent running balances; payments are not allocated to sales."],
  "supplier-accounts": ["Supplier accounts", "Independent running balances; payments are not allocated to bills."],
  expenses: ["Expenses & charges", "Record operating charges and preserve their reversal history."],
  reports: ["Profit & reporting", "Profit uses the purchase-cost snapshots captured at delivery confirmation."],
  team: ["Portal users", "Manage client sign-in accounts."],
  audit: ["Audit history", "A timestamped record of business-critical changes."],
};

export default function GestionProApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState<NavKey>("overview");
  const [cache, setCache] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [modal, setModal] = useState<{ mode: FormMode; title: string; context?: Record<string, string> } | null>(null);
  const [reviewing, setReviewing] = useState<SalesRequest | null>(null);
  const [ledger, setLedger] = useState<{ kind: "customer" | "supplier"; party: Party; entries: LedgerEntry[]; balanceMinor: string } | null>(null);
  const [search, setSearch] = useState("");
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const isAdmin = Boolean(session?.user.roles.includes("ADMIN"));

  useEffect(() => {
    const saved = sessionStorage.getItem("gestionpro-session");
    if (saved) {
      try { setSession(JSON.parse(saved) as Session); } catch { sessionStorage.removeItem("gestionpro-session"); }
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (session) void loadView(active, session.token);
    // Only fetch when the selected page changes or the session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, active, includeDeleted]);

  async function loadView(view: NavKey, token = session?.token) {
    if (!token) return;
    setLoading(true);
    try {
      const suffix = includeDeleted ? "?includeDeleted=true" : "";
      let result: unknown;
      switch (view) {
        case "overview": result = (await api<{ data: unknown }>("/dashboard", token)).data; break;
        case "requests": result = (await api<{ data: SalesRequest[] }>(`/sales/requests${suffix}`, token)).data; break;
        case "deliveries": result = (await api<{ data: Delivery[] }>("/sales/deliveries", token)).data; break;
        case "products": result = (await api<{ data: Product[] }>(`/products${suffix}`, token)).data; break;
        case "inventory": result = (await api<{ data: Product[] }>("/inventory/balance", token)).data; break;
        case "customers":
        case "client-accounts": result = (await api<{ data: Party[] }>(`/customers${suffix}`, token)).data; break;
        case "suppliers":
        case "supplier-accounts": result = (await api<{ data: Party[] }>(`/suppliers${suffix}`, token)).data; break;
        case "bills": result = (await api<{ data: Bill[] }>(`/supplier-bills${suffix}`, token)).data; break;
        case "expenses": {
          const [expenses, categories] = await Promise.all([
            api<{ data: Expense[] }>("/expenses", token),
            api<{ data: { id: string; name: string }[] }>("/expense-categories", token),
          ]);
          result = { expenses: expenses.data, categories: categories.data };
          break;
        }
        case "reports": result = (await api<{ data: unknown }>("/reports/profit", token)).data; break;
        case "audit": result = (await api<{ data: unknown[]; total: number }>("/audit-events", token)).data; break;
        case "team": result = (await api<{ data: unknown[] }>("/users", token)).data; break;
      }
      setCache((current) => ({ ...current, [view]: result }));
      setNotice(null);
    } catch (error) {
      setNotice({ kind: "error", text: messageOf(error) });
    } finally {
      setLoading(false);
    }
  }

  async function ensureOptions(paths: string[]) {
    if (!session) return;
    const next: Record<string, unknown> = {};
    for (const path of paths) {
      const key = path === "/products" ? "products" : path === "/customers" ? "customers" : path === "/suppliers" ? "suppliers" : path === "/expense-categories" ? "categories" : "";
      if (!key) continue;
      try { next[key] = (await api<{ data: unknown[] }>(path, session.token)).data; } catch { next[key] = []; }
    }
    setCache((current) => ({ ...current, ...next }));
  }

  async function act(action: () => Promise<unknown>, success: string) {
    try {
      await action();
      setModal(null);
      setReviewing(null);
      setLedger(null);
      setNotice({ kind: "success", text: success });
      await loadView(active);
      if (active === "client-accounts" || active === "supplier-accounts") await loadView(active);
    } catch (error) {
      setNotice({ kind: "error", text: messageOf(error) });
      throw error;
    }
  }

  async function openCreate() {
    const modeByPage: Partial<Record<NavKey, FormMode>> = {
      products: "product", customers: "customer", suppliers: "supplier", requests: "request", bills: "bill", expenses: "expense", inventory: "adjustment", team: "user",
    };
    const mode = modeByPage[active];
    if (!mode) return;
    const paths = mode === "request" ? ["/products", "/customers"]
      : mode === "bill" ? ["/products", "/suppliers"]
        : mode === "expense" ? ["/expense-categories"]
          : mode === "adjustment" ? ["/products"]
            : mode === "user" ? ["/customers"] : [];
    await ensureOptions(paths);
    setModal({ mode, title: createTitle(mode), ...(mode === "request" && isAdmin ? { context: { admin: "true" } } : {}) });
  }

  async function openLedger(kind: "customer" | "supplier", party: Party) {
    if (!session) return;
    try {
      const result = await api<{ data: LedgerEntry[]; balanceMinor: string }>(`/${kind === "customer" ? "customers" : "suppliers"}/${party.id}/ledger`, session.token);
      setLedger({ kind, party, entries: result.data, balanceMinor: result.balanceMinor });
    } catch (error) { setNotice({ kind: "error", text: messageOf(error) }); }
  }

  async function submitForm(mode: FormMode, values: Record<string, string>) {
    if (!session) return;
    let path = "";
    let method = "POST";
    let body: unknown;
    switch (mode) {
      case "product": path = "/products"; body = productSchema.parse(values); break;
      case "customer": path = "/customers"; body = partySchema.parse(values); break;
      case "supplier": path = "/suppliers"; body = partySchema.parse(values); break;
      case "request": path = "/sales/requests"; body = createRequestSchema.parse({ customerId: values.customerId || undefined, note: values.note, lines: [{ productId: values.productId, quantity: values.quantity, unitPrice: values.unitPrice || "0" }] }); break;
      case "bill": path = "/supplier-bills"; body = supplierBillSchema.parse({ supplierId: values.supplierId, supplierReference: values.supplierReference, lines: [{ productId: values.productId, quantity: values.quantity, unitCost: values.unitCost }] }); break;
      case "client-payment": path = `/clients/${modal?.context?.partyId}/payments`; body = paymentSchema.parse(values); break;
      case "supplier-payment": path = `/suppliers/${modal?.context?.partyId}/payments`; body = paymentSchema.parse(values); break;
      case "expense": path = "/expenses"; body = expenseSchema.parse({ ...values, incurredAt: values.incurredAt ? new Date(values.incurredAt).toISOString() : undefined }); break;
      case "category": path = "/expense-categories"; body = { name: values.name?.trim() }; break;
      case "adjustment": path = "/inventory/adjustments"; body = inventoryAdjustmentSchema.parse(values); break;
      case "user": path = "/users"; body = z.object({ name: z.string().trim().min(1), email: z.email(), password: z.string().min(12), customerId: z.string().min(1) }).parse(values); break;
    }
    const label = mode === "client-payment" || mode === "supplier-payment" ? "Payment recorded" : `${createTitle(mode)} saved`;
    await act(() => api(path, session.token, { method, body: JSON.stringify(body) }), label);
  }

  async function submitMultiForm(mode: "request" | "bill", payload: unknown) {
    if (!session) return;
    const path = mode === "request" ? "/sales/requests" : "/supplier-bills";
    await act(() => api(path, session.token, { method: "POST", body: JSON.stringify(payload) }), mode === "request" ? "Sales request submitted" : "Purchase bill saved");
  }

  async function action(path: string, method: string, body?: unknown, success = "Changes saved") {
    if (!session) return;
    await act(() => api(path, session.token, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), success);
  }

  function signOut() {
    sessionStorage.removeItem("gestionpro-session");
    setSession(null);
    setCache({});
    setActive("overview");
  }

  if (!ready) return <div className="app-loading">Preparing your workspace - </div>;
  if (!session) return <SignIn onSignedIn={(next) => { sessionStorage.setItem("gestionpro-session", JSON.stringify(next)); setSession(next); }} />;

  const visibleNavigation = navigation.filter((item) => !item.adminOnly || isAdmin);
  const currentTitle = titles[active];
  const handleCreate = canCreate(active, isAdmin);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">G</div><div><strong>gestionpro</strong><span>Wholesale workspace</span></div></div>
        <div className="company-switch"><div className="company-avatar">GP</div><div><b>GestionPro Distribution</b><small>Business account</small></div><ChevronDown size={15} /></div>
        <nav className="main-nav">
          {([...new Set(visibleNavigation.map((item) => item.section))]).map((section) => (
            <div className="nav-section" key={section}>
              <span className="nav-heading">{section}</span>
              {visibleNavigation.filter((item) => item.section === section).map((item) => {
                const Icon = item.icon;
                return <button key={item.key} className={`nav-item ${active === item.key ? "selected" : ""}`} onClick={() => { setActive(item.key); setSearch(""); setIncludeDeleted(false); }}><Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>{item.key === "requests" && active !== "requests" ? null : null}</button>;
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><Settings size={17} /></div><div><b>Workspace setup</b><span>Configure your business</span></div></div><div className="user-profile"><div className="user-avatar">{session.user.name.slice(0, 1).toUpperCase()}</div><div className="user-info"><b>{session.user.name}</b><small>{isAdmin ? "Administrator" : "Client portal"}</small></div><button className="icon-button on-dark" title="Sign out" onClick={signOut}><LogOut size={16} /></button></div></div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="breadcrumb"><span>GestionPro</span><span className="crumb-separator">/</span><b>{currentTitle[0]}</b></div><div className="topbar-actions"><label className="global-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search this page" /><kbd> -  K</kbd></label><div className="topbar-divider" /><button className="icon-button notification-button" aria-label="Activity"><Activity size={18} /><i /></button><div className="top-avatar">{session.user.name.slice(0, 1).toUpperCase()}</div></div></header>

        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">{active === "overview" ? "BUSINESS OVERVIEW" : currentTitle[0].toUpperCase()}</div><h1>{currentTitle[0]}</h1><p>{currentTitle[1]}</p></div><div className="heading-actions">{supportsArchive(active, isAdmin) && <label className="archive-toggle"><input type="checkbox" checked={includeDeleted} onChange={(event) => setIncludeDeleted(event.target.checked)} /><Archive size={14} /> Include deleted</label>}{handleCreate && <button className="primary-button" onClick={() => void openCreate()}><Plus size={17} />{createButton(active)}</button>}</div></div>
          {notice && <div className={`notice ${notice.kind}`}><span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Dismiss"><X size={15} /></button></div>}
          <div className="view-container">{loading && !cache[active] ? <div className="loading-panel"><span className="spinner" /> Loading workspace data - </div> : <ViewContent
            active={active} data={cache[active]} isAdmin={isAdmin} search={search}
            onOpenCreate={async (mode, title, context) => { await ensureOptions(mode === "request" ? ["/products", ...(context?.admin ? ["/customers"] : [])] : mode === "bill" ? ["/products", "/suppliers"] : mode === "adjustment" ? ["/products"] : mode === "user" ? ["/customers"] : mode === "expense" ? ["/expense-categories"] : []); setModal({ mode, title, ...(context ? { context } : {}) }); }}
            onAction={action} onReview={setReviewing} onOpenLedger={openLedger}
            onAverageCost={(id) => void action(`/products/${id}/average-cost/update`, "POST", undefined, "Average purchase cost updated")}
            onRestore={(path) => void action(path, "POST", undefined, "Record restored")}
            onDelete={(path) => void action(path, "DELETE", undefined, "Record archived")}
            token={session.token} onReload={() => void loadView(active)}
          />}</div>
        </div>
      </main>

      {modal && (modal.mode === "request" || modal.mode === "bill" ? <MultiLineModal
        mode={modal.mode} title={modal.title} context={modal.context} cache={cache}
        onClose={() => setModal(null)} onSubmit={(payload) => submitMultiForm(modal.mode as "request" | "bill", payload)}
      /> : <CreateModal
        mode={modal.mode} title={modal.title} context={modal.context} token={session.token} cache={cache}
        onClose={() => setModal(null)} onSubmit={(values) => submitForm(modal.mode, values)}
        onCreateCategory={() => setModal({ mode: "category", title: "Add expense category" })}
      />)}
      {reviewing && <ReviewDialog request={reviewing} token={session.token} products={(cache.products as Product[] | undefined) ?? []} onClose={() => setReviewing(null)} onSaved={() => { setReviewing(null); void loadView("requests"); setNotice({ kind: "success", text: "Request reviewed and updated" }); }} />}
      {ledger && <LedgerDialog ledger={ledger} onClose={() => setLedger(null)} onPayment={() => setModal({ mode: ledger.kind === "customer" ? "client-payment" : "supplier-payment", title: ledger.kind === "customer" ? "Record client payment" : "Record supplier payment", context: { partyId: ledger.party.id } })} onReverse={(entry) => { const reason = window.prompt("Reason for reversing this payment:"); if (reason && entry.sourceId) void action(`/${ledger.kind === "customer" ? "clients" : "suppliers"}/${ledger.party.id}/payments/${entry.sourceId}/reverse`, "POST", { reason }, "Payment reversed in the running account"); }} />}
    </div>
  );
}

function SignIn({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  async function submit(values: z.infer<typeof loginSchema>) {
    setBusy(true); setError("");
    try {
      const result = await api<{ token: string; user: User }>("/auth/login", null, { method: "POST", body: JSON.stringify(values) });
      onSignedIn(result);
    } catch (reason) { setError(messageOf(reason)); } finally { setBusy(false); }
  }
  return <div className="login-layout"><div className="login-visual"><div className="login-brand"><div className="brand-mark">G</div><strong>gestionpro</strong></div><div className="login-illustration"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="dashboard-preview"><div className="preview-top"><i /><i /><i /><span>BUSINESS OVERVIEW</span></div><div className="preview-title">Good morning, team</div><div className="preview-cards"><i /><i /><i /></div><div className="preview-chart"><span /><span /><span /><span /><span /><span /><span /></div></div></div><div className="login-copy"><span>MADE FOR WHOLESALE</span><h2>Keep every part<br />of your business<br />moving forward.</h2><p>Orders, stock and accounts, all in one clear workspace.</p></div></div><div className="login-panel"><div className="login-form-wrap"><div className="login-mobile-brand"><div className="brand-mark">G</div><strong>gestionpro</strong></div><div className="eyebrow">WELCOME BACK</div><h1>Sign in to your workspace</h1><p className="login-subtitle">Enter your account details to continue.</p><form onSubmit={form.handleSubmit(submit)} className="form-stack"><FormField label="Email address" error={form.formState.errors.email?.message}><input {...form.register("email")} type="email" placeholder="name@company.com" autoComplete="username" /></FormField><FormField label="Password" error={form.formState.errors.password?.message}><input {...form.register("password")} type="password" placeholder="Enter your password" autoComplete="current-password" /></FormField>{error && <div className="form-error">{error}</div>}<button className="primary-button full-width" disabled={busy}>{busy ? "Signing in - " : "Sign in"}<span> - </span></button></form><div className="login-foot"><ShieldCheck size={15} />Secure access to your business account</div></div><span className="copyright"> -  {new Date().getFullYear()} GestionPro  -  Distribution management</span></div></div>;
}

type FormMode = "product" | "customer" | "supplier" | "request" | "bill" | "client-payment" | "supplier-payment" | "expense" | "category" | "adjustment" | "user";
type SelectOption = { value: string; label: string };
type Field = { name: string; label: string; type?: string; required?: boolean; options?: SelectOption[]; placeholder?: string; hint?: string };

function MultiLineModal({ mode, title, context, cache, onClose, onSubmit }: {
  mode: "request" | "bill";
  title: string;
  context?: Record<string, string> | undefined;
  cache: Record<string, unknown>;
  onClose: () => void;
  onSubmit: (payload: unknown) => Promise<void>;
}) {
  const products = ((cache.products as Product[] | undefined) ?? []).filter((product) => !product.deletedAt);
  const customers = ((cache.customers as Party[] | undefined) ?? []).filter((customer) => !customer.deletedAt);
  const suppliers = ((cache.suppliers as Party[] | undefined) ?? []).filter((supplier) => !supplier.deletedAt);
  const isAdminRequest = mode === "request" && Boolean(context?.admin);
  const firstProduct = products[0];
  const [lines, setLines] = useState(() => [{
    productId: firstProduct?.id ?? "",
    quantity: "1",
    unitValue: minorToInput(mode === "request" ? firstProduct?.salePriceMinor ?? "0" : firstProduct?.averageCostMinor ?? "0"),
  }]);
  const [error, setError] = useState("");
  const form = useForm<Record<string, string>>({ defaultValues: {
    customerId: customers[0]?.id ?? "",
    supplierId: suppliers[0]?.id ?? "",
    supplierReference: "",
    note: "",
  } });

  function updateLine(index: number, key: "productId" | "quantity" | "unitValue", value: string) {
    setLines((current) => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      if (key === "productId") {
        const product = products.find((item) => item.id === value);
        return { ...line, productId: value, unitValue: minorToInput(mode === "request" ? product?.salePriceMinor ?? "0" : product?.averageCostMinor ?? "0") };
      }
      return { ...line, [key]: value };
    }));
  }

  async function submit(values: Record<string, string>) {
    setError("");
    if (new Set(lines.map((line) => line.productId)).size !== lines.length) {
      setError("Choose each product only once. Combine quantities on a single line.");
      return;
    }
    const payload = mode === "request"
      ? createRequestSchema.safeParse({
          ...(isAdminRequest ? { customerId: values.customerId } : {}),
          note: values.note,
          lines: lines.map((line) => ({
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: isAdminRequest ? line.unitValue : minorToInput(products.find((product) => product.id === line.productId)?.salePriceMinor ?? "0"),
          })),
        })
      : supplierBillSchema.safeParse({
          supplierId: values.supplierId,
          supplierReference: values.supplierReference,
          lines: lines.map((line) => ({ productId: line.productId, quantity: line.quantity, unitCost: line.unitValue })),
        });
    if (!payload.success) {
      setError(payload.error.issues[0]?.message ?? "Check the product lines and required fields.");
      return;
    }
    try { await onSubmit(payload.data); } catch (reason) { setError(messageOf(reason)); }
  }

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card review-modal"><div className="modal-header"><div><span className="eyebrow">{mode === "request" ? "SALES WORKFLOW" : "PURCHASING"}</span><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><form className="modal-form" onSubmit={form.handleSubmit(submit)}>
    {mode === "request" && isAdminRequest && <FormField label="Client" required><select {...form.register("customerId")}><option value="">Select a client...</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></FormField>}
    {mode === "bill" && <div className="modal-fields"><FormField label="Supplier" required><select {...form.register("supplierId")}><option value="">Select a supplier...</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></FormField><FormField label="Supplier bill reference"><input {...form.register("supplierReference")} /></FormField></div>}
    <div className="review-lines"><div className="line-form-heading"><b>Product lines</b><span>{lines.length} {lines.length === 1 ? "item" : "items"}</span></div>{lines.map((line, index) => <div className="review-line" key={`create-${index}`}><label>Product<select value={line.productId} onChange={(event) => updateLine(index, "productId", event.target.value)} required><option value="">Select product...</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} - {product.name}</option>)}</select></label><label>Quantity<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={(event) => updateLine(index, "quantity", event.target.value)} required /></label><label>{mode === "request" ? "Sale price" : "Purchase cost"}<input type="number" min="0" step="0.01" value={line.unitValue} onChange={(event) => updateLine(index, "unitValue", event.target.value)} required readOnly={mode === "request" && !isAdminRequest} /></label><button className="icon-button remove-line" type="button" title="Remove line" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}><X size={15} /></button></div>)}<button className="text-button" type="button" onClick={() => setLines((current) => [...current, { productId: "", quantity: "1", unitValue: "0.00" }])}><Plus size={14} />Add product line</button></div>
    {mode === "request" && <FormField label="Note"><textarea {...form.register("note")} rows={3} placeholder="Optional delivery or order notes" /></FormField>}
    <p className="inline-note">{mode === "request" ? "Requests do not reserve stock. An administrator reviews the full order before confirming delivery." : "Bill validation adds all listed quantities to stock. Average purchase cost changes only after an administrator explicitly updates it."}</p>
    {error && <div className="form-error">{error}</div>}
    <div className="modal-footer"><button className="secondary-button" type="button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? "Saving..." : mode === "request" ? "Submit request" : "Save purchase bill"}</button></div>
  </form></section></div>;
}

function CreateModal({ mode, title, context, cache, onClose, onSubmit, onCreateCategory }: { mode: FormMode; title: string; context?: Record<string, string> | undefined; token: string; cache: Record<string, unknown>; onClose: () => void; onSubmit: (values: Record<string, string>) => Promise<void>; onCreateCategory: () => void }) {
  const products = (cache.products as Product[] | undefined) ?? [];
  const customers = (cache.customers as Party[] | undefined) ?? [];
  const suppliers = (cache.suppliers as Party[] | undefined) ?? [];
  const categories = (cache.categories as { id: string; name: string }[] | undefined) ?? [];
  const fields: Field[] = useMemo(() => {
    const productOptions = products.filter((item) => !item.deletedAt).map((item) => ({ value: item.id, label: `${item.sku}  -  ${item.name}  -  ${formatMinor(item.salePriceMinor)}` }));
    const customerOptions = customers.filter((item) => !item.deletedAt).map((item) => ({ value: item.id, label: item.name }));
    const supplierOptions = suppliers.filter((item) => !item.deletedAt).map((item) => ({ value: item.id, label: item.name }));
    switch (mode) {
      case "product": return [{ name: "sku", label: "SKU", required: true }, { name: "name", label: "Product name", required: true }, { name: "description", label: "Description" }, { name: "unit", label: "Unit", required: true }, { name: "salePrice", label: "Sale price ( - )", type: "number", required: true, hint: "Enter a decimal amount, for example 12.50." }];
      case "customer": case "supplier": return [{ name: "name", label: "Business name", required: true }, { name: "email", label: "Email", type: "email" }, { name: "phone", label: "Phone" }, { name: "address", label: "Address" }];
      case "request": return [...(context?.admin ? [{ name: "customerId", label: "Client", type: "select", options: customerOptions, required: true }] : []), { name: "productId", label: "Product", type: "select", options: productOptions, required: true }, { name: "quantity", label: "Quantity", type: "number", required: true, hint: "Decimal quantities up to three places. This request does not reserve stock." }, { name: "unitPrice", label: "Displayed sale price ( - )", type: "number", required: true }, { name: "note", label: "Note" }];
      case "bill": return [{ name: "supplierId", label: "Supplier", type: "select", options: supplierOptions, required: true }, { name: "supplierReference", label: "Supplier bill reference" }, { name: "productId", label: "Product", type: "select", options: productOptions, required: true }, { name: "quantity", label: "Quantity received", type: "number", required: true }, { name: "unitCost", label: "Purchase unit cost ( - )", type: "number", required: true }];
      case "client-payment": case "supplier-payment": return [{ name: "amount", label: "Payment amount ( - )", type: "number", required: true }, { name: "method", label: "Payment method", type: "select", required: true, options: ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"].map((value) => ({ value, label: value.replaceAll("_", " ") })) }, { name: "reference", label: "Payment reference" }, { name: "note", label: "Note" }];
      case "expense": return [{ name: "categoryId", label: "Category", type: "select", required: true, options: categories.map((item) => ({ value: item.id, label: item.name })) }, { name: "description", label: "Description", required: true }, { name: "amount", label: "Amount ( - )", type: "number", required: true }, { name: "incurredAt", label: "Date", type: "date" }];
      case "category": return [{ name: "name", label: "Category name", required: true }];
      case "adjustment": return [{ name: "productId", label: "Product", type: "select", options: productOptions, required: true }, { name: "quantityDelta", label: "Quantity change", type: "number", required: true, hint: "Use a negative value to remove stock." }, { name: "reason", label: "Reason", required: true }];
      case "user": return [{ name: "name", label: "Full name", required: true }, { name: "email", label: "Email", type: "email", required: true }, { name: "password", label: "Temporary password", type: "password", required: true, hint: "At least 12 characters." }, { name: "customerId", label: "Linked client", type: "select", options: customerOptions, required: true }];
    }
  }, [mode, products, customers, suppliers, categories, context]);
  const defaults = useMemo(() => Object.fromEntries(fields.map((field) => {
    const productId = fields.find((candidate) => candidate.name === "productId")?.options?.[0]?.value;
    const product = products.find((item) => item.id === productId);
    if (field.name === "unit") return [field.name, "unit"];
    if (field.name === "quantity" || field.name === "quantityDelta") return [field.name, "1"];
    if (field.name === "unitPrice") return [field.name, minorToInput(product?.salePriceMinor ?? "0")];
    if (field.name === "unitCost") return [field.name, minorToInput(product?.averageCostMinor ?? "0")];
    return [field.name, field.type === "select" ? field.options?.[0]?.value ?? "" : ""];
  })), [fields, products]);
  const form = useForm<Record<string, string>>({ defaultValues: defaults });
  const [error, setError] = useState("");
  async function submit(values: Record<string, string>) {
    setError("");
    try { await onSubmit(values); } catch (reason) { setError(messageOf(reason)); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card"><div className="modal-header"><div><span className="eyebrow">WORKSPACE ACTION</span><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><form className="modal-form" onSubmit={form.handleSubmit(submit)}><div className="modal-fields">{fields.map((field) => <FormField key={field.name} label={field.label} required={field.required} hint={field.hint} error={form.formState.errors[field.name]?.message as string | undefined}>{field.type === "select" ? <select {...form.register(field.name)} required={field.required}><option value="">Select - </option>{field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <input {...form.register(field.name)} type={field.type ?? "text"} step={field.type === "number" ? "any" : undefined} placeholder={field.placeholder} required={field.required} />}</FormField>)}</div>{mode === "expense" && <button className="text-button" type="button" onClick={onCreateCategory}><Plus size={14} />Add a category</button>}{(mode === "bill" || mode === "request") && <p className="inline-note">{mode === "bill" ? "Bill validation adds received quantities to stock. It does not update average purchase cost." : "Your administrator will review this request. Stock is not reserved until delivery confirmation."}</p>}{error && <div className="form-error">{error}</div>}<div className="modal-footer"><button className="secondary-button" type="button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? "Saving - " : "Save"}</button></div></form></section></div>;
}

function ViewContent({ active, data, isAdmin, search, onOpenCreate, onAction, onReview, onOpenLedger, onAverageCost, onRestore, onDelete, token, onReload }: {
  active: NavKey; data: unknown; isAdmin: boolean; search: string; onOpenCreate: (mode: FormMode, title: string, context?: Record<string, string>) => void | Promise<void>;
  onAction: (path: string, method: string, body?: unknown, success?: string) => void; onReview: (request: SalesRequest) => void;
  onOpenLedger: (kind: "customer" | "supplier", party: Party) => void; onAverageCost: (id: string) => void;
  onRestore: (path: string) => void; onDelete: (path: string) => void; token: string; onReload: () => void;
}) {
  if (!data) return <EmptyState title="Nothing to show yet" message="Add your first records to get started." />;
  switch (active) {
    case "overview": return <Overview data={data as Record<string, unknown>} />;
    case "products": return <ProductsView rows={filterRows(data as Product[], search, (row) => `${row.sku} ${row.name}`)} isAdmin={isAdmin} onAverageCost={onAverageCost} onRestore={onRestore} onDelete={onDelete} includeDeleted />;
    case "requests": return <RequestsView rows={filterRows(data as SalesRequest[], search, (row) => `${row.reference} ${row.customer?.name ?? ""} ${row.status}`)} isAdmin={isAdmin} onReview={onReview} onConfirm={(id) => onAction(`/sales/requests/${id}/confirm`, "POST", undefined, "Delivery confirmed and stock updated")} onDelete={onDelete} onRestore={onRestore} />;
    case "deliveries": return <DeliveriesView rows={filterRows(data as Delivery[], search, (row) => `${row.reference} ${row.customer?.name ?? ""}`)} onReverse={(id) => { const reason = window.prompt("Reason for reversing this delivery:"); if (reason) onAction(`/sales/deliveries/${id}/reverse`, "POST", { reason }, "Delivery reversed; stock and client ledger restored"); }} />;
    case "inventory": return <InventoryView rows={filterRows(data as Product[], search, (row) => `${row.sku} ${row.name}`)} onCreate={() => onOpenCreate("adjustment", "Adjust stock")} token={token} onReload={onReload} onAction={onAction} />;
    case "customers": return <PartiesView kind="customer" rows={filterRows(data as Party[], search, (row) => `${row.name} ${row.email ?? ""}`)} onOpenLedger={onOpenLedger} onDelete={onDelete} onRestore={onRestore} />;
    case "suppliers": return <PartiesView kind="supplier" rows={filterRows(data as Party[], search, (row) => `${row.name} ${row.email ?? ""}`)} onOpenLedger={onOpenLedger} onDelete={onDelete} onRestore={onRestore} />;
    case "client-accounts": return <PartiesView kind="customer" accounts rows={filterRows(data as Party[], search, (row) => `${row.name} ${row.email ?? ""}`)} onOpenLedger={onOpenLedger} onDelete={onDelete} onRestore={onRestore} />;
    case "supplier-accounts": return <PartiesView kind="supplier" accounts rows={filterRows(data as Party[], search, (row) => `${row.name} ${row.email ?? ""}`)} onOpenLedger={onOpenLedger} onDelete={onDelete} onRestore={onRestore} />;
    case "bills": return <BillsView rows={filterRows(data as Bill[], search, (row) => `${row.reference} ${row.supplier?.name ?? ""} ${row.status}`)} onAction={onAction} onDelete={onDelete} onRestore={onRestore} />;
    case "expenses": {
      const payload = data as { expenses: Expense[]; categories: { id: string; name: string }[] };
      return <ExpensesView rows={filterRows(payload.expenses, search, (row) => `${row.reference} ${row.description} ${row.category?.name ?? ""}`)} categories={payload.categories} onAction={onAction} onCreateCategory={() => onOpenCreate("category", "Add expense category")} />;
    }
    case "reports": return <ReportsView data={data as { monthly: { month: string; salesMinor: string; costMinor: string; profitMinor: string }[]; totals: { salesMinor: string; costMinor: string; profitMinor: string }; expensesMinor: string }} />;
    case "team": return <TeamView rows={filterRows(data as { id: string; name: string; email: string; customer?: Party; roles: { role: { name: string } }[] }[], search, (row) => `${row.name} ${row.email} ${row.customer?.name ?? ""}`)} onDelete={onDelete} onRestore={onRestore} />;
    case "audit": return <AuditView rows={(data as { id: string; action: string; entityType: string; entityId: string; createdAt: string; actor?: { name: string; email: string } }[]).filter((row) => `${row.action} ${row.entityType} ${row.actor?.name ?? ""}`.toLowerCase().includes(search.toLowerCase()))} />;
  }
}

function Overview({ data }: { data: Record<string, unknown> }) {
  const admin = "salesMinor" in data;
  if (!admin) {
    const customer = data.customer as Party | null;
    const requests = (data.requests as SalesRequest[]) ?? [];
    return <><div className="metric-grid three"><Metric label="Account balance" value={formatMinor(customer?.ledgerBalanceMinor ?? "0")} icon={Wallet} tone="blue" /><Metric label="Open requests" value={String(requests.filter((request) => ["PENDING", "REVIEWED"].includes(request.status)).length)} icon={ClipboardList} tone="amber" /><Metric label="Orders placed" value={String(requests.length)} icon={ShoppingBag} tone="violet" /></div><section className="panel"><PanelHeader title="Recent requests" subtitle="Your latest order activity" /><RequestsTable rows={requests.slice(0, 6)} clientMode /></section></>;
  }
  const requests = data.recentRequests as SalesRequest[];
  const open = data.openRequests as SalesRequest[];
  const stock = data.outOfStock as Product[];
  return <>
    <div className="metric-grid four"><Metric label="Sales this period" value={formatMinor(data.salesMinor as string)} icon={CircleDollarSign} tone="blue" trend="Confirmed delivery value" /><Metric label="Open requests" value={String(data.pendingRequests)} icon={ClipboardList} tone="amber" trend="Awaiting administrator review" /><Metric label="Products" value={String(data.products)} icon={Package} tone="violet" trend="Active catalog items" /><Metric label="Clients & suppliers" value={`${data.customers} / ${data.suppliers}`} icon={Building2} tone="green" trend="Active business partners" /></div>
    <div className="overview-grid"><section className="panel"><PanelHeader title="Request queue" subtitle="The latest client requests" action={<span className="panel-count">{data.pendingRequests as number} open</span>} />{open.length ? <RequestsTable rows={open} compact /> : <EmptyState title="All caught up" message="No order requests are waiting for review." />}</section><section className="panel stock-panel"><PanelHeader title="Stock attention" subtitle="Products that need a restock" /><div className="stock-alert-list">{stock.length ? stock.slice(0, 5).map((product) => <div className="stock-alert" key={product.id}><div className="product-token">{product.name.slice(0, 1)}</div><div className="stock-name"><b>{product.name}</b><small>{product.sku}</small></div><span className="stock-zero">Out of stock</span></div>) : <div className="good-stock"><span> - </span><div><b>Stock looks good</b><small>No out-of-stock products right now</small></div></div>}</div><div className="stock-footnote">Stock only changes when bills are validated, adjustments are posted, or deliveries are confirmed.</div></section></div>
    <section className="panel"><PanelHeader title="Recent activity" subtitle="Latest requests across your business" /><RequestsTable rows={requests} compact /></section>
  </>;
}

function Metric({ label, value, icon: Icon, tone, trend }: { label: string; value: string; icon: typeof Wallet; tone: string; trend?: string }) {
  return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={19} /></div><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong>{trend && <span className="metric-trend">{trend}</span>}</div>;
}

function ProductsView({ rows, isAdmin, onAverageCost, onRestore, onDelete, includeDeleted }: { rows: Product[]; isAdmin: boolean; onAverageCost: (id: string) => void; onRestore: (path: string) => void; onDelete: (path: string) => void; includeDeleted: boolean }) {
  return <section className="panel"><PanelHeader title="Products" subtitle={`${rows.length} catalog records`} /><div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th>Sale price</th><th>Avg purchase cost</th><th>On hand</th><th>Status</th>{isAdmin && <th />}</tr></thead><tbody>{rows.map((product) => <tr key={product.id}><td><div className="primary-cell"><span className="product-token">{product.name.slice(0, 1)}</span><div><b>{product.name}</b>{product.description && <small>{product.description}</small>}</div></div></td><td><span className="code-text">{product.sku}</span></td><td className="amount-cell">{formatMinor(product.salePriceMinor)}</td><td><div className="amount-cell">{formatMinor(product.averageCostMinor)}</div>{isAdmin && <button className="text-button small" onClick={() => onAverageCost(product.id)}>Update average cost</button>}</td><td><span className={`quantity-pill ${BigInt(product.stockQuantityMilli) <= 0n ? "danger" : ""}`}>{formatQuantity(product.stockQuantityMilli)} {product.unit}</span></td><td><StatusPill status={product.deletedAt ? "DELETED" : "ACTIVE"} /></td>{isAdmin && <td><RowAction onClick={() => product.deletedAt ? onRestore(`/products/${product.id}/restore`) : onDelete(`/products/${product.id}`)} label={product.deletedAt ? "Restore" : "Delete"} icon={product.deletedAt ? RotateCcw : Archive} /></td>}</tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No products found" message="Create a product to begin managing your catalog." />}</div></section>;
}

function RequestsView({ rows, isAdmin, onReview, onConfirm, onDelete, onRestore }: { rows: SalesRequest[]; isAdmin: boolean; onReview: (request: SalesRequest) => void; onConfirm: (id: string) => void; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  return <section className="panel"><PanelHeader title="Order requests" subtitle="Requests never reserve stock. Inventory is checked when a delivery is confirmed." /><div className="table-wrap"><table><thead><tr><th>Request</th><th>Client</th><th>Items</th><th>Requested</th><th>Status</th><th>Request total</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><span className="primary-text">{row.reference}</span></td><td>{row.customer?.name ?? " - "}</td><td>{formatQuantity(row.lines.reduce((sum, line) => sum + BigInt(line.quantityMilli), 0n))} items</td><td>{dateLabel(row.createdAt)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : row.status} /></td><td className="amount-cell">{formatMinor(row.lines.reduce((sum, line) => sum + extendedMinor(line.quantityMilli, line.unitPriceMinor ?? "0"), 0n))}</td><td>{isAdmin && !row.deletedAt ? <div className="row-actions"><button className="text-button" onClick={() => onReview(row)}>Review</button>{row.status === "REVIEWED" && <button className="mini-primary" onClick={() => onConfirm(row.id)}>Confirm delivery</button>}</div> : row.deletedAt && isAdmin ? <RowAction label="Restore" icon={RotateCcw} onClick={() => onRestore(`/sales/requests/${row.id}/restore`)} /> : row.status === "PENDING" ? <RowAction label="Cancel" icon={X} onClick={() => onDelete(`/sales/requests/${row.id}`)} /> : null}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No order requests" message="New client requests will appear here." />}</div></section>;
}

function RequestsTable({ rows, compact, clientMode }: { rows: SalesRequest[]; compact?: boolean; clientMode?: boolean }) {
  return <div className="table-wrap"><table><thead><tr><th>Request</th>{!clientMode && <th>Client</th>}<th>Items</th><th>Date</th><th>Status</th></tr></thead><tbody>{rows.slice(0, compact ? 6 : undefined).map((row) => <tr key={row.id}><td><span className="primary-text">{row.reference}</span></td>{!clientMode && <td>{row.customer?.name ?? " - "}</td>}<td>{row.lines?.length ?? 0} products</td><td>{dateLabel(row.createdAt)}</td><td><StatusPill status={row.status} /></td></tr>)}</tbody></table>{rows.length === 0 && <div className="table-empty">No recent requests.</div>}</div>;
}

function DeliveriesView({ rows, onReverse }: { rows: Delivery[]; onReverse: (id: string) => void }) {
  return <section className="panel"><PanelHeader title="Confirmed deliveries" subtitle="Each row has its own stock and account history." /><div className="table-wrap"><table><thead><tr><th>Delivery</th><th>Client</th><th>Products</th><th>Confirmed</th><th>Sale total</th><th>Status</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b className="primary-text">{row.reference}</b><small className="sub-cell">Request {row.requestId.slice(-7)}</small></td><td>{row.customer.name}</td><td>{row.lines.length} products</td><td>{dateLabel(row.createdAt)}</td><td className="amount-cell">{formatMinor(row.subtotalMinor)}</td><td><StatusPill status={row.status} /></td><td>{row.status === "CONFIRMED" && <button className="text-button danger-text" onClick={() => onReverse(row.id)}>Reverse</button>}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No completed sales yet" message="Confirmed client requests appear here." />}</div></section>;
}

function InventoryView({ rows, onCreate, token, onReload, onAction }: { rows: Product[]; onCreate: () => void; token: string; onReload: () => void; onAction: (path: string, method: string, body?: unknown, success?: string) => void }) {
  const [movements, setMovements] = useState<{ id: string; movementType: string; quantityMilli: string; balanceAfterMilli: string; createdAt: string; product: { sku: string; name: string; unit: string }; note: string | null }[]>([]);
  useEffect(() => { void api<{ data: typeof movements }>("/inventory/movements", token).then((result) => setMovements(result.data)).catch(() => setMovements([])); }, [token, rows]);
  return <><div className="inventory-summary"><div><span className="metric-label">Active products</span><strong>{rows.length}</strong></div><div><span className="metric-label">Total units on hand</span><strong>{formatQuantity(rows.reduce((sum, row) => sum + BigInt(row.stockQuantityMilli), 0n))}</strong></div><button className="primary-button" onClick={onCreate}><ArrowDownUp size={16} />Adjust stock</button></div><section className="panel"><PanelHeader title="Stock balance" subtitle="Single warehouse  -  quantities use three decimal places" /><div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th>Available quantity</th><th>Average cost</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b>{row.name}</b></td><td className="code-text">{row.sku}</td><td><span className={`quantity-pill ${BigInt(row.stockQuantityMilli) <= 0n ? "danger" : ""}`}>{formatQuantity(row.stockQuantityMilli)} {row.unit}</span></td><td>{formatMinor(row.averageCostMinor)}</td></tr>)}</tbody></table></div></section><section className="panel"><PanelHeader title="Recent stock movements" subtitle="Purchases, confirmed deliveries, reversals and adjustments" action={<button className="text-button" onClick={onReload}>Refresh</button>} /><div className="table-wrap"><table><thead><tr><th>Product</th><th>Movement</th><th>Quantity change</th><th>Balance after</th><th>Date</th><th>Note</th></tr></thead><tbody>{movements.slice(0, 30).map((row) => <tr key={row.id}><td><b>{row.product.name}</b><small className="sub-cell">{row.product.sku}</small></td><td><StatusPill status={row.movementType} /></td><td className={row.quantityMilli.startsWith("-") ? "negative-value" : "positive-value"}>{formatQuantity(row.quantityMilli)} {row.product.unit}</td><td>{formatQuantity(row.balanceAfterMilli)} {row.product.unit}</td><td>{dateLabel(row.createdAt)}</td><td className="muted-cell">{row.note ?? "-"}{row.movementType === "STOCK_ADJUSTMENT" && <button className="text-button danger-text" onClick={() => { const reason = window.prompt("Reason for reversing this adjustment:"); if (reason) onAction(`/inventory/movements/${row.id}/reverse`, "POST", { reason }, "Stock adjustment reversed"); }}>Reverse</button>}</td></tr>)}</tbody></table>{movements.length === 0 && <div className="table-empty">No stock movements recorded.</div>}</div></section></>;
}

function PartiesView({ kind, rows, accounts, onOpenLedger, onDelete, onRestore }: { kind: "customer" | "supplier"; rows: Party[]; accounts?: boolean; onOpenLedger: (kind: "customer" | "supplier", party: Party) => void; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  const label = kind === "customer" ? "Client" : "Supplier";
  return <section className="panel"><PanelHeader title={accounts ? `${label} running accounts` : `${label} directory`} subtitle={accounts ? "Payments are account entries, not invoice allocations." : `${rows.length} business records`} /><div className="table-wrap"><table><thead><tr><th>{label}</th><th>Contact</th><th>Current balance</th><th>Status</th><th>Account history</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><div className="primary-cell"><span className="party-token">{row.name.slice(0, 1)}</span><b>{row.name}</b></div></td><td><span>{row.email ?? row.phone ?? " - "}</span>{row.email && row.phone && <small className="sub-cell">{row.phone}</small>}</td><td className="amount-cell">{formatMinor(row.ledgerBalanceMinor)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : "ACTIVE"} /></td><td><button className="text-button" onClick={() => onOpenLedger(kind, row)}>View ledger</button></td><td>{row.deletedAt ? <RowAction label="Restore" icon={RotateCcw} onClick={() => onRestore(`/${kind === "customer" ? "customers" : "suppliers"}/${row.id}/restore`)} /> : <RowAction label="Delete" icon={Archive} onClick={() => onDelete(`/${kind === "customer" ? "customers" : "suppliers"}/${row.id}`)} />}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title={`No ${label.toLowerCase()} records`} message={`Add a ${label.toLowerCase()} to begin.`} />}</div></section>;
}

function BillsView({ rows, onAction, onDelete, onRestore }: { rows: Bill[]; onAction: (path: string, method: string, body?: unknown, success?: string) => void; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  return <section className="panel"><PanelHeader title="Supplier bills" subtitle="Bill validation increases stock and supplier payable. Average cost updates only when requested." /><div className="table-wrap"><table><thead><tr><th>Bill</th><th>Supplier</th><th>Supplier ref.</th><th>Items</th><th>Date</th><th>Total</th><th>Status</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b className="primary-text">{row.reference}</b></td><td>{row.supplier.name}</td><td>{row.supplierReference ?? " - "}</td><td>{row.lines.length} products</td><td>{dateLabel(row.createdAt)}</td><td className="amount-cell">{formatMinor(row.totalMinor)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : row.status} /></td><td><div className="row-actions">{row.status === "DRAFT" && !row.deletedAt ? <><button className="text-button" onClick={() => onAction(`/supplier-bills/${row.id}/validate`, "POST", undefined, "Bill validated; stock and supplier account updated")}>Validate</button><RowAction label="Delete" icon={Archive} onClick={() => onDelete(`/supplier-bills/${row.id}`)} /></> : row.deletedAt ? <RowAction label="Restore" icon={RotateCcw} onClick={() => onRestore(`/supplier-bills/${row.id}/restore`)} /> : row.status === "VALIDATED" ? <button className="text-button danger-text" onClick={() => { const reason = window.prompt("Reason for reversing this bill:"); if (reason) onAction(`/supplier-bills/${row.id}/reverse`, "POST", { reason }, "Bill reversed"); }}>Reverse</button> : null}</div></td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No supplier bills" message="Create a bill to receive stock and track supplier balances." />}</div></section>;
}

function ExpensesView({ rows, categories, onAction, onCreateCategory }: { rows: Expense[]; categories: { id: string; name: string }[]; onAction: (path: string, method: string, body?: unknown, success?: string) => void; onCreateCategory: () => void }) {
  return <><section className="panel"><PanelHeader title="Expense categories" subtitle="Organize operating costs" action={<button className="text-button" onClick={onCreateCategory}><Plus size={14} /> Add category</button>} /><div className="category-pills">{categories.map((category) => <span className="category-chip" key={category.id}>{category.name}</span>)}{!categories.length && <span className="muted-cell">Add your first category.</span>}</div></section><section className="panel"><PanelHeader title="Expenses and charges" subtitle="Posted charges remain auditable and can be reversed with a reason." /><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Expense</th><th>Category</th><th>Date</th><th>Amount</th><th>Status</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td className="code-text">{row.reference}</td><td><b>{row.description}</b></td><td>{row.category?.name ?? " - "}</td><td>{dateLabel(row.incurredAt)}</td><td className="amount-cell">{formatMinor(row.amountMinor)}</td><td><StatusPill status={row.status} /></td><td>{row.status === "POSTED" && <button className="text-button danger-text" onClick={() => { const reason = window.prompt("Reason for reversing this expense:"); if (reason) onAction(`/expenses/${row.id}/reverse`, "POST", { reason }, "Expense reversed"); }}>Reverse</button>}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No expenses recorded" message="Record rent, utilities, transport, fees or other charges." />}</div></section></>;
}

function ReportsView({ data }: { data: { monthly: { month: string; salesMinor: string; costMinor: string; profitMinor: string }[]; totals: { salesMinor: string; costMinor: string; profitMinor: string }; expensesMinor: string } }) {
  const chartData = data.monthly.map((item) => ({ month: item.month, sales: Number(item.salesMinor) / 100, profit: Number(item.profitMinor) / 100 }));
  return <><div className="metric-grid four"><Metric label="Sales" value={formatMinor(data.totals.salesMinor)} icon={CircleDollarSign} tone="blue" /><Metric label="Cost of goods" value={formatMinor(data.totals.costMinor)} icon={Package} tone="violet" /><Metric label="Gross profit" value={formatMinor(data.totals.profitMinor)} icon={BarChart3} tone="green" /><Metric label="Expenses" value={formatMinor(data.expensesMinor)} icon={Wallet} tone="amber" /></div><section className="panel chart-panel"><PanelHeader title="Sales and gross profit" subtitle="Monthly totals from confirmed deliveries, based on saved cost snapshots" />{chartData.length ? <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} margin={{ top: 10, right: 10, left: 4, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#edf0f4" /><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#8190a1", fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: "#8190a1", fontSize: 11 }} tickFormatter={(value: number) => `EUR ${value}`} /><Tooltip formatter={(value) => [new Intl.NumberFormat("en-GB", { style: "currency", currency: "EUR" }).format(Number(value)), ""]} contentStyle={{ borderRadius: 12, border: "1px solid #e9edf2", boxShadow: "0 8px 30px #1e293b12" }} /><Bar dataKey="sales" name="Sales" fill="#84aaf8" radius={[5, 5, 0, 0]} /><Bar dataKey="profit" name="Gross profit" fill="#57b89b" radius={[5, 5, 0, 0]} /></BarChart></ResponsiveContainer></div> : <EmptyState title="No sales to chart" message="Confirm a delivery to create profit history." />}</section></>;
}

function TeamView({ rows, onDelete, onRestore }: { rows: { id: string; name: string; email: string; customer?: Party; roles: { role: { name: string } }[]; deletedAt?: string | null }[]; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  return <section className="panel"><PanelHeader title="Client portal access" subtitle="Create and manage client sign-in access." /><div className="table-wrap"><table><thead><tr><th>User</th><th>Linked client</th><th>Access role</th><th>Status</th><th /></tr></thead><tbody>{rows.map((user) => <tr key={user.id}><td><div className="primary-cell"><span className="party-token">{user.name.slice(0, 1)}</span><div><b>{user.name}</b><small>{user.email}</small></div></div></td><td>{user.customer?.name ?? " - "}</td><td>{user.roles.map(({ role }) => role.name).join(", ")}</td><td><StatusPill status={user.deletedAt ? "DELETED" : "ACTIVE"} /></td><td>{user.deletedAt ? <RowAction label="Restore" icon={RotateCcw} onClick={() => onRestore(`/users/${user.id}/restore`)} /> : <RowAction label="Delete" icon={Archive} onClick={() => onDelete(`/users/${user.id}`)} />}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No client users" message="Add a client portal user to enable client order requests." />}</div></section>;
}

function AuditView({ rows }: { rows: { id: string; action: string; entityType: string; entityId: string; createdAt: string; actor?: { name: string; email: string } }[] }) {
  return <section className="panel"><PanelHeader title="Audit events" subtitle="The log is append-only and records who made each business change." /><div className="table-wrap"><table><thead><tr><th>Action</th><th>Record</th><th>Performed by</th><th>Date and time</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><span className="audit-action"><span className="audit-dot" />{row.action.replaceAll("_", " ")}</span></td><td><b>{row.entityType}</b><small className="sub-cell">{row.entityId}</small></td><td>{row.actor?.name ?? "System"}<small className="sub-cell">{row.actor?.email ?? ""}</small></td><td>{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(row.createdAt))}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="No audit events" message="Important actions will appear here." />}</div></section>;
}

function ReviewDialog({ request, products, token, onClose, onSaved }: { request: SalesRequest; products: Product[]; token: string; onClose: () => void; onSaved: () => void }) {
  const [lines, setLines] = useState(request.lines.map((line) => ({ productId: line.productId, quantity: formatQuantity(line.quantityMilli), unitPrice: minorToInput(line.unitPriceMinor ?? "0") })));
  const [note, setNote] = useState(request.adminNote ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  function updateLine(index: number, key: "productId" | "quantity" | "unitPrice", value: string) { setLines((current) => current.map((line, i) => i === index ? { ...line, [key]: value } : line)); }
  async function save() {
    setBusy(true); setError("");
    const parsed = z.object({ lines: createRequestSchema.shape.lines, note: z.string().max(1000).optional() }).safeParse({ lines, note });
    if (!parsed.success) { setError("Check each product, quantity and price. Quantities must be positive."); setBusy(false); return; }
    try {
      await api(`/sales/requests/${request.id}/review`, token, { method: "PATCH", body: JSON.stringify(parsed.data) });
      onSaved();
    } catch (reason) { setError(messageOf(reason)); } finally { setBusy(false); }
  }
  return <div className="modal-backdrop"><section className="modal-card review-modal"><div className="modal-header"><div><span className="eyebrow">ADMIN REVIEW  -  {request.reference}</span><h2>Review and adjust request</h2></div><button className="icon-button" onClick={onClose}><X size={18} /></button></div><div className="review-client"><span className="party-token">{request.customer.name.slice(0, 1)}</span><div><b>{request.customer.name}</b><small>Submitted {dateLabel(request.createdAt)}</small></div></div><div className="review-lines">{lines.map((line, index) => <div className="review-line" key={`${request.id}-${index}`}><label>Product<select value={line.productId} onChange={(event) => updateLine(index, "productId", event.target.value)}>{products.filter((product) => !product.deletedAt).map((product) => <option key={product.id} value={product.id}>{product.sku}  -  {product.name}</option>)}</select></label><label>Qty<input type="number" step="0.001" value={line.quantity} onChange={(event) => updateLine(index, "quantity", event.target.value)} /></label><label>Price ( - )<input type="number" step="0.01" value={line.unitPrice} onChange={(event) => updateLine(index, "unitPrice", event.target.value)} /></label><button className="icon-button remove-line" title="Remove line" onClick={() => setLines((current) => current.filter((_, i) => i !== index))}><X size={15} /></button></div>)}<button className="text-button" onClick={() => setLines((current) => [...current, { productId: products.find((product) => !product.deletedAt)?.id ?? "", quantity: "1", unitPrice: "0.00" }])}><Plus size={14} />Add product line</button></div><FormField label="Admin note"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Optional notes for this order" /></FormField>{error && <div className="form-error">{error}</div>}<div className="inline-note">Reviewing does not affect stock. Confirm delivery separately after stock availability is checked.</div><div className="modal-footer"><button className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" onClick={() => void save()} disabled={busy}>{busy ? "Saving - " : "Save reviewed request"}</button></div></section></div>;
}

function LedgerDialog({ ledger, onClose, onPayment, onReverse }: { ledger: { kind: "customer" | "supplier"; party: Party; entries: LedgerEntry[]; balanceMinor: string }; onClose: () => void; onPayment: () => void; onReverse: (entry: LedgerEntry) => void }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card ledger-modal"><div className="modal-header"><div><span className="eyebrow">{ledger.kind === "customer" ? "CLIENT ACCOUNT" : "SUPPLIER ACCOUNT"}</span><h2>{ledger.party.name}</h2></div><button className="icon-button" onClick={onClose}><X size={18} /></button></div><div className="ledger-balance"><span>Current running balance</span><strong>{formatMinor(ledger.balanceMinor)}</strong><small>Positive client balances are receivable; positive supplier balances are payable.</small></div><div className="ledger-table"><table><thead><tr><th>Date</th><th>Entry</th><th>Amount</th><th>Balance</th></tr></thead><tbody>{ledger.entries.map((entry) => <tr key={entry.id}><td>{dateLabel(entry.createdAt)}</td><td><b>{entry.entryType}</b><small className="sub-cell">{entry.description}</small></td><td className={entry.amountMinor.startsWith("-") ? "negative-value" : "positive-value"}>{formatMinor(entry.amountMinor)}</td><td className="amount-cell">{formatMinor(entry.runningBalanceMinor)}</td><td>{entry.entryType === "PAYMENT" && entry.sourceId ? <button className="text-button danger-text" onClick={() => onReverse(entry)}>Reverse</button> : null}</td></tr>)}</tbody></table>{ledger.entries.length === 0 && <div className="table-empty">No account entries yet.</div>}</div><div className="modal-footer"><button className="secondary-button" onClick={onClose}>Close</button><button className="primary-button" onClick={onPayment}><Wallet size={15} />Record payment</button></div></section></div>;
}

function PanelHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) { return <div className="panel-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>; }
function FormField({ label, children, error, hint, required }: { label: string; children: React.ReactNode; error?: string | undefined; hint?: string | undefined; required?: boolean | undefined }) { return <label className="form-field"><span>{label}{required && <i>*</i>}</span>{children}{hint && <small className="field-hint">{hint}</small>}{error && <small className="field-error">{error}</small>}</label>; }
function StatusPill({ status }: { status: string }) { const kind = status.toLowerCase().replaceAll("_", "-"); return <span className={`status-pill status-${kind}`}>{status.replaceAll("_", " ").toLowerCase()}</span>; }
function RowAction({ label, icon: Icon, onClick }: { label: string; icon: typeof Archive; onClick: () => void }) { return <button className="icon-button row-action" title={label} aria-label={label} onClick={onClick}><Icon size={15} /></button>; }
function EmptyState({ title, message }: { title: string; message: string }) { return <div className="empty-state"><div className="empty-icon"><Package size={20} /></div><b>{title}</b><span>{message}</span></div>; }

function filterRows<T>(rows: T[], search: string, getText: (row: T) => string): T[] { const value = search.trim().toLowerCase(); return value ? rows.filter((row) => getText(row).toLowerCase().includes(value)) : rows; }
function createTitle(mode: FormMode) { return ({ product: "Add product", customer: "Add client", supplier: "Add supplier", request: "Create sales request", bill: "Create purchase bill", "client-payment": "Record client payment", "supplier-payment": "Record supplier payment", expense: "Record expense", category: "Add expense category", adjustment: "Adjust stock", user: "Create client portal user" })[mode]; }
function createButton(active: NavKey) { return ({ products: "Add product", customers: "Add client", suppliers: "Add supplier", requests: "New request", bills: "New purchase bill", expenses: "Add expense", inventory: "Adjust stock", team: "Add portal user" } as Partial<Record<NavKey, string>>)[active] ?? "Add record"; }
function canCreate(active: NavKey, admin: boolean) { if (active === "products" || active === "requests") return true; return admin && ["customers", "suppliers", "bills", "expenses", "inventory", "team"].includes(active); }
function supportsArchive(active: NavKey, admin: boolean) { return admin && ["products", "customers", "suppliers", "bills", "requests", "team"].includes(active); }
function messageOf(error: unknown) { return error instanceof ApiError ? error.message : error instanceof Error ? error.message : "Something went wrong. Please try again."; }
