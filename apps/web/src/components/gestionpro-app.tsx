"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Activity, Archive, ArrowDownUp, BarChart3, Boxes, BriefcaseBusiness, Building2, ChevronDown,
  CircleDollarSign, ClipboardList, FileText, LayoutDashboard, LogOut, Package, Plus, RotateCcw,
  Search, Settings, ShieldCheck, ShoppingBag, Truck, UserRound, Users, Wallet, X,
} from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import {
  createRequestSchema, expenseSchema, inventoryAdjustmentSchema, loginSchema, moneyInput,
  partySchema, paymentSchema, productSchema, searchProducts, supplierBillSchema,
} from "@gestionpro/shared";
import { ApiError, api, dateLabel, extendedMinor, formatMinor, formatQuantity, minorToInput } from "../lib/api";

type User = { id: string; name: string; email: string; address?: string | null; roles: string[]; permissions: string[]; customerId: string | null };
type Session = { token: string; user: User };
type Product = { id: string; sku: string; name: string; description: string | null; unit: string; salePriceMinor: string; purchasePriceMinor: string; averageCostMinor: string; stockQuantityMilli: string; deletedAt: string | null };
type Party = { id: string; name: string; email: string | null; phone: string | null; address?: string | null; ledgerBalanceMinor: string; deletedAt: string | null };
type Line = { id?: string; productId: string; quantityMilli: string; unitPriceMinor?: string; unitCostMinor?: string; lineTotalMinor?: string; saleAmountMinor?: string; costAmountMinor?: string; product?: Product; productNameSnapshot?: string; skuSnapshot?: string };
type SalesRequest = { id: string; reference: string; status: string; customer: Party; customerId: string; createdAt: string; adminNote: string | null; lines: Line[]; deletedAt: string | null };
type Delivery = { id: string; reference: string; status: string; subtotalMinor: string; createdAt: string; customer: Party; lines: Line[]; requestId: string };
type Bill = { id: string; reference: string; status: string; supplier: Party; supplierId: string; totalMinor: string; createdAt: string; supplierReference: string | null; lines: Line[]; deletedAt: string | null };
type Expense = { id: string; reference: string; categoryId: string; description: string; amountMinor: string; incurredAt: string; status: string; deletedAt?: string | null; category: { name: string } };
type ProfitReport = { from: string; to: string; monthly: { month: string; salesMinor: string; costMinor: string; profitMinor: string }[]; totals: { salesMinor: string; costMinor: string; profitMinor: string }; expensesMinor: string; netProfitMinor: string; inventoryValueMinor: string; deliveryCount: number };
type LedgerEntry = { id: string; entryType: string; description: string; amountMinor: string; runningBalanceMinor: string; createdAt: string; sourceId?: string | null };
type PageMeta = { page: number; pageSize: 20 | 50 | 100; total: number; totalPages: number };
type NavKey = "overview" | "requests" | "deliveries" | "products" | "inventory" | "customers" | "suppliers" | "bills" | "client-accounts" | "supplier-accounts" | "expenses" | "reports" | "team" | "audit" | "profile";

const navigation: { key: NavKey; label: string; icon: typeof LayoutDashboard; adminOnly?: boolean; section: string }[] = [
  { key: "overview", label: "Vue d'ensemble", icon: LayoutDashboard, section: "Espace de travail" },
  { key: "requests", label: "Demandes de vente", icon: ClipboardList, section: "Ventes" },
  { key: "deliveries", label: "Ventes terminées", icon: ShoppingBag, section: "Ventes", adminOnly: true },
  { key: "products", label: "Produits", icon: Package, section: "Catalogue" },
  { key: "inventory", label: "Stock", icon: Boxes, section: "Catalogue", adminOnly: true },
  { key: "customers", label: "Clients", icon: Users, section: "Partenaires", adminOnly: true },
  { key: "suppliers", label: "Fournisseurs", icon: Truck, section: "Partenaires", adminOnly: true },
  { key: "bills", label: "Factures d'achat", icon: FileText, section: "Achats", adminOnly: true },
  { key: "client-accounts", label: "Comptes clients", icon: Wallet, section: "Finance", adminOnly: true },
  { key: "supplier-accounts", label: "Comptes fournisseurs", icon: Building2, section: "Finance", adminOnly: true },
  { key: "expenses", label: "Charges", icon: CircleDollarSign, section: "Finance", adminOnly: true },
  { key: "reports", label: "Rapports", icon: BarChart3, section: "Analyses", adminOnly: true },
  { key: "team", label: "Accès clients", icon: BriefcaseBusiness, section: "Administration", adminOnly: true },
  { key: "audit", label: "Historique", icon: ShieldCheck, section: "Administration", adminOnly: true },
  { key: "profile", label: "Mon profil", icon: UserRound, section: "Compte" },
];

const titles: Record<NavKey, [string, string]> = {
  overview: ["Bonjour", "Pilotez votre activité de distribution en un coup d'œil."],
  requests: ["Demandes de vente", "Examinez les commandes clients. Aucune demande ne réserve le stock."],
  deliveries: ["Ventes terminées", "Livraisons confirmées, mouvements de stock et coûts enregistrés."],
  products: ["Catalogue produits", "Gérez les articles, les prix et les coûts d'achat."],
  inventory: ["Stock", "Entrepôt unique, niveaux de stock et historique des mouvements."],
  customers: ["Clients", "Fiches clients et accès à leur espace."],
  suppliers: ["Fournisseurs", "Fiches fournisseurs et historique des achats."],
  bills: ["Factures d'achat", "Validez les factures pour ajouter le stock et mettre à jour le compte fournisseur."],
  "client-accounts": ["Comptes clients", "Soldes indépendants ; les paiements ne sont pas affectés aux ventes."],
  "supplier-accounts": ["Comptes fournisseurs", "Soldes indépendants ; les paiements ne sont pas affectés aux factures."],
  expenses: ["Charges", "Suivez les frais d'exploitation et leur historique."],
  reports: ["Résultats et rapports", "La marge utilise les coûts enregistrés lors de la confirmation des livraisons."],
  team: ["Accès clients", "Gérez les comptes de connexion des clients."],
  audit: ["Historique des actions", "Consultez les changements importants et leurs auteurs."],
  profile: ["Mon profil", "Modifiez vos informations de connexion et votre mot de passe."],
};

export default function GestionProApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState<NavKey>("overview");
  const [cache, setCache] = useState<Record<string, unknown>>({});
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [modal, setModal] = useState<{ mode: FormMode; title: string; context?: Record<string, string>; editBill?: Bill; initialValues?: Record<string, string> } | null>(null);
  const [reviewing, setReviewing] = useState<SalesRequest | null>(null);
  const [ledger, setLedger] = useState<{ kind: "customer" | "supplier"; party: Party; entries: LedgerEntry[]; balanceMinor: string; meta: PageMeta } | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<20 | 50 | 100>(20);
  const [pageMeta, setPageMeta] = useState<PageMeta | null>(null);
  const [inventoryStockQuantity, setInventoryStockQuantity] = useState("0");
  const viewRequestId = useRef(0);
  const [includeDeleted, setIncludeDeleted] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const [reportPeriod, setReportPeriod] = useState({ from: `${new Date().getFullYear()}-01-01`, to: today });
  const [viewingBill, setViewingBill] = useState<Bill | null>(null);
  const isAdmin = Boolean(session?.user.roles.includes("ADMIN"));

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => { setPage(1); }, [debouncedSearch]);

  useEffect(() => {
    const saved = sessionStorage.getItem("gestionpro-session");
    if (saved) {
      try { setSession(JSON.parse(saved) as Session); } catch { sessionStorage.removeItem("gestionpro-session"); }
    }
    setReady(true);
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      sessionStorage.removeItem("gestionpro-session");
      setSession(null);
      setCache({});
      setActive("overview");
      setNotice({ kind: "error", text: "Votre session a expiré. Veuillez vous reconnecter." });
    };
    window.addEventListener("gestionpro:unauthorized", handleUnauthorized);
    return () => window.removeEventListener("gestionpro:unauthorized", handleUnauthorized);
  }, []);

  useEffect(() => {
    if (session) void loadView(active, session.token);
    // Only fetch when the selected page changes or the session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, active, includeDeleted, page, pageSize, debouncedSearch]);

  async function loadView(view: NavKey, token = session?.token, period = reportPeriod) {
    if (!token) return;
    const requestId = ++viewRequestId.current;
    setLoading(true);
    try {
      const isPaged = isPaginatedView(view);
      const params = new URLSearchParams();
      if (includeDeleted && isAdmin) params.set("includeDeleted", "true");
      if (isPaged) {
        params.set("page", String(page));
        params.set("pageSize", String(pageSize));
        if (debouncedSearch) params.set("q", debouncedSearch);
      }
      const suffix = params.size ? `?${params}` : "";
      async function list<T>(path: string) {
        const response = await api<{ data: T[]; meta: PageMeta }>(path, token!);
        if (requestId === viewRequestId.current) {
          setPageMeta(response.meta);
          const lastPage = Math.max(1, response.meta.totalPages);
          if (response.meta.page > lastPage) setPage(lastPage);
        }
        return response.data;
      }
      let result: unknown;
      switch (view) {
        case "overview": result = (await api<{ data: unknown }>("/dashboard", token)).data; break;
        case "requests": result = await list<SalesRequest>(`/sales/requests${suffix}`); break;
        case "deliveries": result = await list<Delivery>(`/sales/deliveries${suffix}`); break;
        case "products": result = await list<Product>(`/products${suffix}`); break;
        case "inventory": {
          const response = await api<{ data: (Product & { quantityMilli?: string })[]; meta: PageMeta; summary: { stockQuantityMilli: string } }>(`/inventory/balance${suffix}`, token);
          if (requestId === viewRequestId.current) {
            setPageMeta(response.meta);
            setInventoryStockQuantity(response.summary.stockQuantityMilli);
            const lastPage = Math.max(1, response.meta.totalPages);
            if (response.meta.page > lastPage) setPage(lastPage);
          }
          result = response.data.map((row) => ({ ...row, stockQuantityMilli: row.stockQuantityMilli ?? row.quantityMilli ?? "0" }));
          break;
        }
        case "customers":
        case "client-accounts": result = await list<Party>(`/customers${suffix}`); break;
        case "suppliers":
        case "supplier-accounts": result = await list<Party>(`/suppliers${suffix}`); break;
        case "bills": result = await list<Bill>(`/supplier-bills${suffix}`); break;
        case "expenses": {
          const [expenses, categories] = await Promise.all([
            api<{ data: Expense[]; meta: PageMeta }>(`/expenses${suffix}`, token),
            api<{ data: { id: string; name: string; deletedAt?: string | null }[] }>(`/expense-categories?${new URLSearchParams({ page: "1", pageSize: "100", ...(includeDeleted ? { includeDeleted: "true" } : {}) })}`, token),
          ]);
          if (requestId === viewRequestId.current) {
            setPageMeta(expenses.meta);
            const lastPage = Math.max(1, expenses.meta.totalPages);
            if (expenses.meta.page > lastPage) setPage(lastPage);
          }
          result = { expenses: expenses.data, categories: categories.data };
          break;
        }
        case "reports": result = (await api<{ data: unknown }>(`/reports/profit?${new URLSearchParams(period)}`, token)).data; break;
        case "audit": result = await list<unknown>(`/audit-events${suffix}`); break;
        case "team": result = await list<unknown>(`/users${suffix}`); break;
        case "profile": result = (await api<{ user: User & { address: string | null } }>("/auth/me", token)).user; break;
      }
      if (requestId === viewRequestId.current) {
        setCache((current) => ({ ...current, [view]: result }));
        setNotice(null);
      }
    } catch (error) {
      if (requestId === viewRequestId.current) setNotice({ kind: "error", text: messageOf(error) });
    } finally {
      if (requestId === viewRequestId.current) setLoading(false);
    }
  }

  async function applyReportPeriod(period: { from: string; to: string }) {
    setReportPeriod(period);
    if (session) await loadView("reports", session.token, period);
  }

  async function ensureOptions(paths: string[]) {
    if (!session) return false;
    const next: Record<string, unknown> = {};
    let loaded = true;
    for (const path of paths) {
      const key = path === "/products" ? "products" : path === "/customers" ? "customers" : path === "/suppliers" ? "suppliers" : path === "/expense-categories" ? "categories" : "";
      if (!key) continue;
      try {
        const params = new URLSearchParams({ page: "1", pageSize: "100" });
        const firstPage = await api<{ data: unknown[]; meta: PageMeta }>(`${path}?${params}`, session.token);
        const options = [...firstPage.data];
        for (let currentPage = 2; currentPage <= firstPage.meta.totalPages; currentPage += 1) {
          params.set("page", String(currentPage));
          const nextPage = await api<{ data: unknown[] }>(`${path}?${params}`, session.token);
          options.push(...nextPage.data);
        }
        next[key] = options;
      }
      catch (error) { loaded = false; next[key] = []; setNotice({ kind: "error", text: messageOf(error) }); }
    }
    setCache((current) => ({ ...current, ...next }));
    return loaded;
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
    if (!await ensureOptions(paths)) return;
    setModal({ mode, title: createTitle(mode), ...(mode === "request" && isAdmin ? { context: { admin: "true" } } : {}) });
  }

  async function openPreparedCreate(mode: FormMode, title: string, context?: Record<string, string>) {
    const paths = mode === "request" ? ["/products", ...(context?.admin ? ["/customers"] : [])]
      : mode === "bill" ? ["/products", "/suppliers"]
        : mode === "adjustment" ? ["/products"]
          : mode === "user" ? ["/customers"]
            : mode === "expense" ? ["/expense-categories"] : [];
    if (!await ensureOptions(paths)) return;
    setModal({ mode, title, ...(context ? { context } : {}) });
  }

  async function openLedger(kind: "customer" | "supplier", party: Party) {
    if (!session) return;
    try {
      const params = new URLSearchParams({ page: "1", pageSize: "20" });
      const result = await api<{ data: LedgerEntry[]; balanceMinor: string; meta: PageMeta }>(`/${kind === "customer" ? "customers" : "suppliers"}/${party.id}/ledger?${params}`, session.token);
      setLedger({ kind, party, entries: result.data, balanceMinor: result.balanceMinor, meta: result.meta });
    } catch (error) { setNotice({ kind: "error", text: messageOf(error) }); }
  }

  async function changeLedgerPage(nextPage: number, nextPageSize: 20 | 50 | 100) {
    if (!session || !ledger) return;
    const params = new URLSearchParams({ page: String(nextPage), pageSize: String(nextPageSize) });
    try {
      const result = await api<{ data: LedgerEntry[]; balanceMinor: string; meta: PageMeta }>(`/${ledger.kind === "customer" ? "customers" : "suppliers"}/${ledger.party.id}/ledger?${params}`, session.token);
      setLedger({ ...ledger, entries: result.data, balanceMinor: result.balanceMinor, meta: result.meta });
    } catch (error) { setNotice({ kind: "error", text: messageOf(error) }); }
  }

  async function submitForm(mode: FormMode, values: Record<string, string>) {
    if (!session) return;
    const editId = modal?.context?.editId;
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
      case "user": path = "/users"; body = z.object({ name: z.string().trim().min(1), email: z.email(), address: z.string().trim().max(500).optional().or(z.literal("")), password: editId ? z.string().min(12).optional().or(z.literal("")) : z.string().min(12), confirmPassword: z.string().optional().or(z.literal("")), customerId: z.string().min(1) }).superRefine((value, issue) => { if (value.password !== value.confirmPassword) issue.addIssue({ code: "custom", path: ["confirmPassword"], message: "Les mots de passe ne correspondent pas" }); }).parse(values); break;
    }
    if (editId && ["product", "customer", "supplier", "expense", "user", "category"].includes(mode)) {
      path += `/${editId}`;
      method = "PATCH";
    }
    const label = mode === "client-payment" || mode === "supplier-payment" ? "Payment recorded" : `${createTitle(mode)} saved`;
    await act(() => api(path, session.token, { method, body: JSON.stringify(body) }), label);
  }

  async function submitMultiForm(mode: "request" | "bill", payload: unknown, billId?: string) {
    if (!session) return;
    const path = mode === "request" ? "/sales/requests" : "/supplier-bills";
    await act(() => api(billId ? `${path}/${billId}` : path, session.token, { method: billId ? "PATCH" : "POST", body: JSON.stringify(payload) }), mode === "request" ? "Demande envoyée" : billId ? "Facture mise à jour" : "Facture enregistrée");
  }

  async function action(path: string, method: string, body?: unknown, success = "Changes saved") {
    if (!session) return;
    await act(() => api(path, session.token, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), success);
  }

  async function saveProfile(values: { name: string; email: string; address: string; currentPassword: string; newPassword: string; confirmNewPassword: string }) {
    if (!session) return;
    const result = await api<{ user: User }>("/auth/me", session.token, { method: "PATCH", body: JSON.stringify(values) });
    const updated = { ...session, user: { ...session.user, ...result.user } };
    sessionStorage.setItem("gestionpro-session", JSON.stringify(updated));
    setSession(updated);
    setNotice({ kind: "success", text: values.newPassword ? "Mot de passe modifie. Reconnectez-vous avec le nouveau." : "Votre profil a ete mis a jour." });
    void loadView("profile", session.token);
  }

  function signOut() {
    viewRequestId.current += 1;
    sessionStorage.removeItem("gestionpro-session");
    setSession(null);
    setCache({});
    setActive("overview");
    setNotice(null);
  }

  if (!ready) return <div className="app-loading">Preparation de votre espace - </div>;
  if (!session) return <SignIn message={notice?.kind === "error" ? notice.text : ""} onSignedIn={(next) => { sessionStorage.setItem("gestionpro-session", JSON.stringify(next)); setSession(next); setNotice(null); }} />;

  const visibleNavigation = navigation.filter((item) => !item.adminOnly || isAdmin);
  const currentTitle = titles[active];
  const handleCreate = canCreate(active, isAdmin);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">G</div><div><strong>gestionpro</strong><span>Gestion de distribution</span></div></div>
        <div className="company-switch"><div className="company-avatar">GP</div><div><b>GestionPro Distribution</b><small>Compte professionnel</small></div><ChevronDown size={15} /></div>
        <nav className="main-nav">
          {([...new Set(visibleNavigation.map((item) => item.section))]).map((section) => (
            <div className="nav-section" key={section}>
              <span className="nav-heading">{section}</span>
              {visibleNavigation.filter((item) => item.section === section).map((item) => {
                const Icon = item.icon;
                return <button key={item.key} className={`nav-item ${active === item.key ? "selected" : ""}`} onClick={() => { setActive(item.key); setSearch(""); setDebouncedSearch(""); setPage(1); setPageMeta(null); setIncludeDeleted(false); }}><Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>{item.key === "requests" && active !== "requests" ? null : null}</button>;
              })}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="help-card"><div className="help-icon"><Settings size={17} /></div><div><b>Configuration</b><span>Parametres de l'entreprise</span></div></div><div className="user-profile"><div className="user-avatar">{session.user.name.slice(0, 1).toUpperCase()}</div><div className="user-info"><b>{session.user.name}</b><small>{isAdmin ? "Administrateur" : "Espace client"}</small></div><button className="icon-button on-dark" title="Se deconnecter" onClick={signOut}><LogOut size={16} /></button></div></div>
      </aside>

      <main className="main-area">
        <header className="topbar"><div className="breadcrumb"><span>GestionPro</span><span className="crumb-separator">/</span><b>{currentTitle[0]}</b></div><div className="topbar-actions"><label className="global-search"><Search size={15} /><input value={search} maxLength={200} onChange={(event) => setSearch(event.target.value)} placeholder="Rechercher dans cette page" /><kbd> -  K</kbd></label><div className="topbar-divider" /><button className="icon-button notification-button" aria-label="Activite"><Activity size={18} /><i /></button><div className="top-avatar">{session.user.name.slice(0, 1).toUpperCase()}</div></div></header>

        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">{active === "overview" ? "VUE D'ENSEMBLE" : currentTitle[0].toUpperCase()}</div><h1>{currentTitle[0]}</h1><p>{currentTitle[1]}</p></div><div className="heading-actions">{supportsArchive(active, isAdmin) && <label className="archive-toggle"><input type="checkbox" checked={includeDeleted} onChange={(event) => { setIncludeDeleted(event.target.checked); setPage(1); }} /><Archive size={14} /> Inclure les archives</label>}{handleCreate && <button className="primary-button" onClick={() => void openCreate()}><Plus size={17} />{createButton(active)}</button>}</div></div>
          {notice && <div className={`notice ${notice.kind}`}><span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Dismiss"><X size={15} /></button></div>}
          <div className="view-container">{loading && !cache[active] ? <div className="loading-panel"><span className="spinner" /> Chargement des donnees - </div> : <ViewContent
            active={active} data={cache[active]} isAdmin={isAdmin} search={debouncedSearch} pageMeta={pageMeta} inventoryStockQuantity={inventoryStockQuantity}
            onOpenCreate={openPreparedCreate}
            onAction={action} onReview={async (request) => { if (await ensureOptions(["/products"])) setReviewing(request); }} onOpenLedger={openLedger}
             onViewBill={setViewingBill} reportPeriod={reportPeriod} onApplyReportPeriod={applyReportPeriod}
            onEditBill={async (bill) => { if (await ensureOptions(["/products", "/suppliers"])) setModal({ mode: "bill", title: "Modifier la facture", editBill: bill }); }}
             onEditProduct={(product) => setModal({ mode: "product", title: "Modifier le produit", context: { editId: product.id }, initialValues: { sku: product.sku, name: product.name, description: product.description ?? "", unit: product.unit, salePrice: minorToInput(product.salePriceMinor), purchasePrice: minorToInput(product.purchasePriceMinor ?? "0") } })}
             onEditParty={(kind, party) => setModal({ mode: kind, title: kind === "customer" ? "Modifier le client" : "Modifier le fournisseur", context: { editId: party.id }, initialValues: { name: party.name, email: party.email ?? "", phone: party.phone ?? "", address: party.address ?? "" } })}
             onEditExpense={(expense) => { void ensureOptions(["/expense-categories"]).then((loaded) => { if (loaded) setModal({ mode: "expense", title: "Modifier la charge", context: { editId: expense.id }, initialValues: { categoryId: expense.categoryId, description: expense.description, amount: minorToInput(expense.amountMinor), incurredAt: expense.incurredAt.slice(0, 10) } }); }); }}
             onEditUser={async (user) => { if (await ensureOptions(["/customers"])) setModal({ mode: "user", title: "Modifier l'acces client", context: { editId: user.id }, initialValues: { name: user.name, email: user.email, address: user.address ?? "", customerId: user.customerId ?? "", password: "", confirmPassword: "" } }); }}
            onSaveProfile={saveProfile}
             onEditCategory={(category) => setModal({ mode: "category", title: "Modifier la categorie", context: { editId: category.id }, initialValues: { name: category.name } })}
            onRestore={(path) => void action(path, "POST", undefined, "Record restored")}
            onDelete={(path) => void action(path, "DELETE", undefined, "Record archived")}
            token={session.token} onReload={() => void loadView(active)}
          />}{isPaginatedView(active) && pageMeta && <PaginationControls meta={pageMeta} onPage={setPage} onPageSize={(value) => { setPageSize(value); setPage(1); }} />}</div>
        </div>
      </main>

      {modal && (modal.mode === "request" || modal.mode === "bill" ? <MultiLineModal
        mode={modal.mode} title={modal.title} context={modal.context} cache={cache} initialBill={modal.editBill}
        onClose={() => setModal(null)} onSubmit={(payload) => submitMultiForm(modal.mode as "request" | "bill", payload, modal.editBill?.id)}
      /> : <CreateModal
        mode={modal.mode} title={modal.title} context={modal.context} token={session.token} cache={cache}
        initialValues={modal.initialValues} onClose={() => setModal(null)} onSubmit={(values) => submitForm(modal.mode, values)}
        onCreateCategory={() => setModal({ mode: "category", title: "Add expense category" })}
      />)}
      {reviewing && <ReviewDialog request={reviewing} token={session.token} products={(cache.products as Product[] | undefined) ?? []} onClose={() => setReviewing(null)} onSaved={() => { setReviewing(null); void loadView("requests"); setNotice({ kind: "success", text: "Request reviewed and updated" }); }} />}
      {viewingBill && <BillDetailsDialog bill={viewingBill} onClose={() => setViewingBill(null)} />}
      {ledger && <LedgerDialog ledger={ledger} onPageChange={changeLedgerPage} onClose={() => setLedger(null)} onPayment={() => setModal({ mode: ledger.kind === "customer" ? "client-payment" : "supplier-payment", title: ledger.kind === "customer" ? "Record client payment" : "Record supplier payment", context: { partyId: ledger.party.id } })} onReverse={(entry) => { const reason = window.prompt("Reason for reversing this payment:"); if (reason && entry.sourceId) void action(`/${ledger.kind === "customer" ? "clients" : "suppliers"}/${ledger.party.id}/payments/${entry.sourceId}/reverse`, "POST", { reason }, "Payment reversed in the running account"); }} />}
    </div>
  );
}

function SignIn({ onSignedIn, message }: { onSignedIn: (session: Session) => void; message?: string }) {
  const [error, setError] = useState(message ?? "");
  const [busy, setBusy] = useState(false);
  const form = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  async function submit(values: z.infer<typeof loginSchema>) {
    setBusy(true); setError("");
    try {
      const result = await api<{ token: string; user: User }>("/auth/login", null, { method: "POST", body: JSON.stringify(values) });
      onSignedIn(result);
    } catch (reason) { setError(messageOf(reason)); } finally { setBusy(false); }
  }
  return <div className="login-layout"><div className="login-visual"><div className="login-brand"><div className="brand-mark">G</div><strong>gestionpro</strong></div><div className="login-illustration"><div className="orbit orbit-one" /><div className="orbit orbit-two" /><div className="dashboard-preview"><div className="preview-top"><i /><i /><i /><span>VUE D'ENSEMBLE</span></div><div className="preview-title">Bonjour et bienvenue</div><div className="preview-cards"><i /><i /><i /></div><div className="preview-chart"><span /><span /><span /><span /><span /><span /><span /></div></div></div><div className="login-copy"><span>LA DISTRIBUTION EN TOUTE SIMPLICITE</span><h2>Faites avancer<br />toute votre<br />activite.</h2><p>Commandes, stock et comptes dans un espace clair.</p></div></div><div className="login-panel"><div className="login-form-wrap"><div className="login-mobile-brand"><div className="brand-mark">G</div><strong>gestionpro</strong></div><div className="eyebrow">BIENVENUE</div><h1>Connectez-vous a votre espace</h1><p className="login-subtitle">Saisissez vos identifiants pour continuer.</p><form onSubmit={form.handleSubmit(submit)} className="form-stack"><FormField label="Adresse e-mail" error={form.formState.errors.email?.message}><input {...form.register("email")} type="email" placeholder="nom@entreprise.tn" autoComplete="username" /></FormField><FormField label="Mot de passe" error={form.formState.errors.password?.message}><input {...form.register("password")} type="password" placeholder="Saisissez votre mot de passe" autoComplete="current-password" /></FormField>{error && <div className="form-error">{error}</div>}<button className="primary-button full-width" disabled={busy}>{busy ? "Connexion..." : "Se connecter"}</button></form><div className="login-foot"><ShieldCheck size={15} />Acces securise a votre espace professionnel</div></div><span className="copyright"> -  {new Date().getFullYear()} GestionPro  -  Gestion de distribution</span></div></div>;
}

type FormMode = "product" | "customer" | "supplier" | "request" | "bill" | "client-payment" | "supplier-payment" | "expense" | "category" | "adjustment" | "user";
type SelectOption = { value: string; label: string };
type Field = { name: string; label: string; type?: string; required?: boolean; options?: SelectOption[]; placeholder?: string; hint?: string };

function MultiLineModal({ mode, title, context, cache, initialBill, onClose, onSubmit }: {
  mode: "request" | "bill";
  title: string;
  context?: Record<string, string> | undefined;
  cache: Record<string, unknown>;
  initialBill?: Bill | undefined;
  onClose: () => void;
  onSubmit: (payload: unknown) => Promise<void>;
}) {
  const products = ((cache.products as Product[] | undefined) ?? []).filter((product) => !product.deletedAt);
  const customers = ((cache.customers as Party[] | undefined) ?? []).filter((customer) => !customer.deletedAt);
  const suppliers = ((cache.suppliers as Party[] | undefined) ?? []).filter((supplier) => !supplier.deletedAt);
  const isAdminRequest = mode === "request" && Boolean(context?.admin);
  const [lines, setLines] = useState(() => initialBill
    ? initialBill.lines.map((line) => ({ productId: line.productId, quantity: formatQuantity(line.quantityMilli), unitValue: minorToInput(line.unitCostMinor ?? "0") }))
    : mode === "request" ? [{ productId: "", quantity: "1", unitValue: "0.000" }] : []);
  const [error, setError] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const matchingProducts = searchProducts(products, productSearch, lines.map((line) => line.productId), 30);
  const form = useForm<Record<string, string>>({ defaultValues: {
    customerId: "",
    supplierId: initialBill?.supplierId ?? "",
    supplierReference: initialBill?.supplierReference ?? "",
    note: "",
  } });

  function updateLine(index: number, key: "productId" | "quantity" | "unitValue", value: string) {
    setLines((current) => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      if (key === "productId") {
        const product = products.find((item) => item.id === value);
        return { ...line, productId: value, unitValue: minorToInput(mode === "request" ? product?.salePriceMinor ?? "0" : product?.purchasePriceMinor ?? "0") };
      }
      return { ...line, [key]: value };
    }));
  }

  function addBillProduct(product: Product) {
    setLines((current) => current.some((line) => line.productId === product.id) ? current : [...current, { productId: product.id, quantity: "1", unitValue: minorToInput(product.purchasePriceMinor ?? "0") }]);
    setProductSearch("");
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
    if (initialBill?.status === "VALIDATED" && !window.confirm("Cette facture est deja validee. La modification ajustera le stock restant et le compte fournisseur. Continuer ?")) return;
    try { await onSubmit(payload.data); } catch (reason) { setError(messageOf(reason)); }
  }

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card review-modal"><div className="modal-header"><div><span className="eyebrow">{mode === "request" ? "SALES WORKFLOW" : "PURCHASING"}</span><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Close"><X size={18} /></button></div><form className="modal-form" onSubmit={form.handleSubmit(submit)}>
    {mode === "request" && isAdminRequest && <FormField label="Client" required><select required {...form.register("customerId")}><option value="">Choisir un client...</option>{customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></FormField>}
    {mode === "bill" && <div className="modal-fields"><FormField label="Fournisseur" required><select required {...form.register("supplierId")}><option value="">Choisir un fournisseur...</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></FormField><FormField label="Référence de facture"><input {...form.register("supplierReference")} /></FormField></div>}
    <div className="review-lines">
      <div className="line-form-heading"><b>Lignes de produits</b><span>{lines.length} article(s)</span></div>
      {mode === "bill" && <div className="product-picker">
        <FormField label="Rechercher un produit">
          <input type="search" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Rechercher par nom ou reference..." autoComplete="off" />
        </FormField>
        {productSearch.trim() && <div className="product-search-results" role="listbox" aria-label="Produits correspondants">
          {matchingProducts.map((product) => <button key={product.id} type="button" role="option" aria-selected="false" className="product-search-result" onClick={() => addBillProduct(product)}>
            <span><strong>{product.name}</strong><small>{product.sku}</small></span><span>{formatMinor(product.purchasePriceMinor ?? "0")}</span>
          </button>)}
          {matchingProducts.length === 0 && <p className="muted-cell">Aucun autre produit correspondant.</p>}
        </div>}
      </div>}
      {lines.map((line, index) => {
        const product = products.find((item) => item.id === line.productId);
        return <div className="review-line" key={line.productId || index}>
          {mode === "request" ? <label>Produit<select value={line.productId} onChange={(event) => updateLine(index, "productId", event.target.value)} required><option value="">Choisir un produit...</option>{products.filter((item) => !item.deletedAt).map((item) => <option key={item.id} value={item.id}>{item.sku} - {item.name}</option>)}</select></label> : <div className="bill-line-product"><span>Produit</span><strong>{product?.name ?? "Produit archive"}</strong><small>{product?.sku ?? ""}</small></div>}
          <label>Quantite<input type="number" min="0.001" step="0.001" value={line.quantity} onChange={(event) => updateLine(index, "quantity", event.target.value)} required /></label>
          <label>{mode === "request" ? "Prix de vente" : "Cout d achat"}<input type="number" min="0" step="0.001" value={line.unitValue} onChange={(event) => updateLine(index, "unitValue", event.target.value)} required readOnly={mode === "request" && !isAdminRequest} /></label>
          <button className="icon-button remove-line" type="button" title="Supprimer la ligne" disabled={mode === "request" && lines.length === 1} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}><X size={15} /></button>
        </div>;
      })}
      {mode === "request" && <button className="text-button" type="button" onClick={() => setLines((current) => [...current, { productId: "", quantity: "1", unitValue: "0.000" }])}><Plus size={14} />Ajouter un produit</button>}
      {mode === "bill" && lines.length === 0 && <p className="muted-cell">Recherchez puis selectionnez les produits a ajouter a cette facture.</p>}
    </div>
    {mode === "request" && <FormField label="Note"><textarea {...form.register("note")} rows={3} placeholder="Optional delivery or order notes" /></FormField>}
    <p className="inline-note">{mode === "request" ? "La demande ne reserve pas le stock. Un administrateur verifie la commande avant la confirmation de livraison." : initialBill?.status === "VALIDATED" ? "La modification ajustera le stock et le solde du fournisseur par mouvements correctifs. Les couts des ventes historiques restent inchanges." : "La validation ajoute les quantites au stock. Le cout moyen ne change qu'apres une action explicite de l'administrateur."}</p>
    {error && <div className="form-error">{error}</div>}
    <div className="modal-footer"><button className="secondary-button" type="button" onClick={onClose}>Annuler</button><button className="primary-button" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? "Enregistrement..." : mode === "request" ? "Envoyer la demande" : initialBill ? "Enregistrer les modifications" : "Enregistrer la facture"}</button></div>
  </form></section></div>;
}

function CreateModal({ mode, title, context, cache, initialValues, onClose, onSubmit, onCreateCategory }: { mode: FormMode; title: string; context?: Record<string, string> | undefined; token: string; cache: Record<string, unknown>; initialValues?: Record<string, string> | undefined; onClose: () => void; onSubmit: (values: Record<string, string>) => Promise<void>; onCreateCategory: () => void }) {
  const products = (cache.products as Product[] | undefined) ?? [];
  const customers = (cache.customers as Party[] | undefined) ?? [];
  const suppliers = (cache.suppliers as Party[] | undefined) ?? [];
  const categories = ((cache.categories as { id: string; name: string; deletedAt?: string | null }[] | undefined) ?? []).filter((item) => !item.deletedAt);
  const fields: Field[] = useMemo(() => {
    const productOptions = products.filter((item) => !item.deletedAt).map((item) => ({ value: item.id, label: `${item.sku}  -  ${item.name}  -  ${formatMinor(item.salePriceMinor)}` }));
    const customerOptions = customers.filter((item) => !item.deletedAt).map((item) => ({ value: item.id, label: item.name }));
    const supplierOptions = suppliers.filter((item) => !item.deletedAt).map((item) => ({ value: item.id, label: item.name }));
    switch (mode) {
      case "product": return [{ name: "sku", label: "Reference", required: true }, { name: "name", label: "Nom du produit", required: true }, { name: "description", label: "Description" }, { name: "unit", label: "Unite", required: true }, { name: "salePrice", label: "Prix de vente (TND)", type: "number", required: true }, { name: "purchasePrice", label: "Prix d'achat (TND)", type: "number", required: true, hint: "Prix propose par defaut sur les nouvelles factures d'achat." }];
      case "customer": case "supplier": return [{ name: "name", label: "Nom de l'entreprise", required: true }, { name: "email", label: "E-mail", type: "email" }, { name: "phone", label: "Telephone" }, { name: "address", label: "Adresse" }];
      case "request": return [...(context?.admin ? [{ name: "customerId", label: "Client", type: "select", options: customerOptions, required: true }] : []), { name: "productId", label: "Produit", type: "select", options: productOptions, required: true }, { name: "quantity", label: "Quantite", type: "number", required: true, hint: "Jusqu'a trois decimales. Le stock n'est pas reserve." }, { name: "unitPrice", label: "Prix de vente (TND)", type: "number", required: true }, { name: "note", label: "Note" }];
      case "bill": return [{ name: "supplierId", label: "Fournisseur", type: "select", options: supplierOptions, required: true }, { name: "supplierReference", label: "Reference fournisseur" }, { name: "productId", label: "Produit", type: "select", options: productOptions, required: true }, { name: "quantity", label: "Quantite recue", type: "number", required: true }, { name: "unitCost", label: "Cout unitaire (TND)", type: "number", required: true }];
      case "client-payment": case "supplier-payment": return [{ name: "amount", label: "Montant (TND)", type: "number", required: true }, { name: "method", label: "Mode de paiement", type: "select", required: true, options: ["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"].map((value) => ({ value, label: ({ CASH: "Especes", BANK_TRANSFER: "Virement bancaire", CARD: "Carte", CHEQUE: "Cheque", OTHER: "Autre" } as Record<string, string>)[value] ?? value })) }, { name: "reference", label: "Reference du paiement" }, { name: "note", label: "Note" }];
      case "expense": return [{ name: "categoryId", label: "Categorie", type: "select", required: true, options: categories.map((item) => ({ value: item.id, label: item.name })) }, { name: "description", label: "Description", required: true }, { name: "amount", label: "Montant (TND)", type: "number", required: true }, { name: "incurredAt", label: "Date", type: "date" }];
      case "category": return [{ name: "name", label: "Nom de la categorie", required: true }];
      case "adjustment": return [{ name: "productId", label: "Produit", type: "select", options: productOptions, required: true }, { name: "quantityDelta", label: "Variation de stock", type: "number", required: true, hint: "Saisissez une valeur negative pour retirer du stock." }, { name: "reason", label: "Motif", required: true }];
      case "user": return [{ name: "name", label: "Nom complet", required: true }, { name: "email", label: "E-mail", type: "email", required: true }, { name: "address", label: "Adresse" }, { name: "password", label: context?.editId ? "Nouveau mot de passe (facultatif)" : "Mot de passe provisoire", type: "password", required: !context?.editId, hint: "12 caracteres minimum." }, { name: "confirmPassword", label: "Confirmer le mot de passe", type: "password", required: !context?.editId }, { name: "customerId", label: "Client associe", type: "select", options: customerOptions, required: true }];
    }
  }, [mode, products, customers, suppliers, categories, context]);
  const defaults = useMemo(() => Object.fromEntries(fields.map((field) => {
    const productId = fields.find((candidate) => candidate.name === "productId")?.options?.[0]?.value;
    const product = products.find((item) => item.id === productId);
    if (field.name === "unit") return [field.name, "unit"];
    if (field.name === "quantity" || field.name === "quantityDelta") return [field.name, "1"];
    if (field.name === "purchasePrice") return [field.name, "0.000"];
    if (field.name === "unitPrice") return [field.name, minorToInput(product?.salePriceMinor ?? "0")];
    if (field.name === "unitCost") return [field.name, minorToInput(product?.purchasePriceMinor ?? "0")];
    return [field.name, ""];
  })), [fields, products]);
  const form = useForm<Record<string, string>>({ defaultValues: initialValues ?? defaults });
  const [error, setError] = useState("");
  async function submit(values: Record<string, string>) {
    setError("");
    try { await onSubmit(values); } catch (reason) { setError(messageOf(reason)); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card"><div className="modal-header"><div><span className="eyebrow">ACTION</span><h2>{title}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fermer"><X size={18} /></button></div><form className="modal-form" onSubmit={form.handleSubmit(submit)}><div className="modal-fields">{fields.map((field) => <FormField key={field.name} label={field.label} required={field.required} hint={field.hint} error={form.formState.errors[field.name]?.message as string | undefined}>{field.type === "select" ? <select {...form.register(field.name)} required={field.required}><option value="">Selectionner...</option>{field.options?.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select> : <input {...form.register(field.name, field.name === "confirmPassword" ? { validate: (value) => !form.getValues("password") || value === form.getValues("password") || "Les mots de passe ne correspondent pas" } : {})} type={field.type ?? "text"} step={field.type === "number" ? "any" : undefined} placeholder={field.placeholder} required={field.required} />}</FormField>)}</div>{mode === "expense" && <button className="text-button" type="button" onClick={onCreateCategory}><Plus size={14} />Ajouter une categorie</button>}{(mode === "bill" || mode === "request") && <p className="inline-note">{mode === "bill" ? "La validation ajoute les quantites recues au stock, sans modifier le cout moyen." : "Votre demande sera examinee par un administrateur. Le stock n'est pas reserve."}</p>}{error && <div className="form-error">{error}</div>}<div className="modal-footer"><button className="secondary-button" type="button" onClick={onClose}>Annuler</button><button className="primary-button" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? "Enregistrement..." : initialValues ? "Enregistrer les modifications" : "Enregistrer"}</button></div></form></section></div>;
}

function ViewContent({ active, data, isAdmin, search, pageMeta, inventoryStockQuantity, onOpenCreate, onAction, onReview, onOpenLedger, onViewBill, reportPeriod, onApplyReportPeriod, onEditBill, onEditProduct, onEditParty, onEditExpense, onEditUser, onEditCategory, onRestore, onDelete, token, onReload, onSaveProfile }: {
  active: NavKey; data: unknown; isAdmin: boolean; search: string; pageMeta: PageMeta | null; inventoryStockQuantity: string; onOpenCreate: (mode: FormMode, title: string, context?: Record<string, string>) => void | Promise<void>;
  onAction: (path: string, method: string, body?: unknown, success?: string) => void; onReview: (request: SalesRequest) => void;
  onOpenLedger: (kind: "customer" | "supplier", party: Party) => void; onEditBill: (bill: Bill) => void | Promise<void>;
  onViewBill: (bill: Bill) => void; reportPeriod: { from: string; to: string }; onApplyReportPeriod: (period: { from: string; to: string }) => void | Promise<void>;
  onEditProduct: (product: Product) => void; onEditParty: (kind: "customer" | "supplier", party: Party) => void;
  onEditExpense: (expense: Expense) => void;
  onEditUser: (user: { id: string; name: string; email: string; address?: string | null; customerId: string | null }) => void | Promise<void>;
  onEditCategory: (category: { id: string; name: string }) => void;
  onRestore: (path: string) => void; onDelete: (path: string) => void; token: string; onReload: () => void;
  onSaveProfile: (values: { name: string; email: string; address: string; currentPassword: string; newPassword: string; confirmNewPassword: string }) => Promise<void>;
}) {
  if (!data) return <EmptyState title="Nothing to show yet" message="Add your first records to get started." />;
  switch (active) {
    case "overview": return <Overview data={data as Record<string, unknown>} />;
    case "products": return <ProductsView rows={data as Product[]} total={pageMeta?.total ?? 0} isAdmin={isAdmin} onEdit={onEditProduct} onRestore={onRestore} onDelete={onDelete} includeDeleted />;
    case "requests": return <RequestsView rows={data as SalesRequest[]} isAdmin={isAdmin} onReview={onReview} onConfirm={(id) => onAction(`/sales/requests/${id}/confirm`, "POST", undefined, "Delivery confirmed and stock updated")} onDelete={onDelete} onRestore={onRestore} />;
    case "deliveries": return <DeliveriesView rows={data as Delivery[]} onReverse={(id) => { const reason = window.prompt("Reason for reversing this delivery:"); if (reason) onAction(`/sales/deliveries/${id}/reverse`, "POST", { reason }, "Delivery reversed; stock and client ledger restored"); }} />;
    case "inventory": return <InventoryView rows={data as Product[]} search={search} totalCount={pageMeta?.total ?? 0} totalStockQuantity={inventoryStockQuantity} onCreate={() => onOpenCreate("adjustment", "Adjust stock")} token={token} onReload={onReload} onAction={onAction} />;
    case "customers": return <PartiesView kind="customer" rows={data as Party[]} onOpenLedger={onOpenLedger} onEdit={onEditParty} onDelete={onDelete} onRestore={onRestore} />;
    case "suppliers": return <PartiesView kind="supplier" rows={data as Party[]} onOpenLedger={onOpenLedger} onEdit={onEditParty} onDelete={onDelete} onRestore={onRestore} />;
    case "client-accounts": return <PartiesView kind="customer" accounts rows={data as Party[]} onOpenLedger={onOpenLedger} onDelete={onDelete} onRestore={onRestore} />;
    case "supplier-accounts": return <PartiesView kind="supplier" accounts rows={data as Party[]} onOpenLedger={onOpenLedger} onDelete={onDelete} onRestore={onRestore} />;
    case "bills": return <BillsView rows={data as Bill[]} onAction={onAction} onView={onViewBill} onEdit={onEditBill} onDelete={onDelete} onRestore={onRestore} />;
      case "expenses": {
      const payload = data as { expenses: Expense[]; categories: { id: string; name: string; deletedAt?: string | null }[] };
      return <ExpensesView rows={payload.expenses} categories={payload.categories} onAction={onAction} onEdit={(expense) => onEditExpense(expense)} onEditCategory={onEditCategory} onRestore={onRestore} onDelete={onDelete} onCreateCategory={() => onOpenCreate("category", "Ajouter une categorie")} />;
    }
    case "reports": return <ReportsView data={data as ProfitReport} period={reportPeriod} onApply={onApplyReportPeriod} />;
    case "team": return <TeamView rows={data as { id: string; name: string; email: string; address?: string | null; customerId: string | null; customer?: Party; roles: { role: { name: string } }[]; deletedAt?: string | null }[]} onEdit={onEditUser} onDelete={onDelete} onRestore={onRestore} />;
    case "audit": return <AuditView rows={data as { id: string; action: string; entityType: string; entityId: string; createdAt: string; actor?: { name: string; email: string } }[]} />;
    case "profile": return <ProfileView user={data as User & { address: string | null }} onSave={onSaveProfile} />;
  }
}

function ProfileView({ user, onSave }: { user: User & { address: string | null }; onSave: (values: { name: string; email: string; address: string; currentPassword: string; newPassword: string; confirmNewPassword: string }) => Promise<void> }) {
  const [error, setError] = useState("");
  const form = useForm<{ name: string; email: string; address: string; currentPassword: string; newPassword: string; confirmNewPassword: string }>({ defaultValues: { name: user.name, email: user.email, address: user.address ?? "", currentPassword: "", newPassword: "", confirmNewPassword: "" } });
  async function submit(values: { name: string; email: string; address: string; currentPassword: string; newPassword: string; confirmNewPassword: string }) {
    setError("");
    try { await onSave(values); form.reset({ ...values, currentPassword: "", newPassword: "", confirmNewPassword: "" }); }
    catch (reason) { setError(messageOf(reason)); }
  }
  return <section className="panel-card">
    <PanelHeader title="Informations du compte" subtitle="Le mot de passe actuel est requis pour confirmer les modifications." />
    <form className="modal-form" onSubmit={form.handleSubmit(submit)}>
      <div className="modal-fields">
        <FormField label="Nom complet" required><input {...form.register("name", { required: true })} required /></FormField>
        <FormField label="Adresse e-mail" required><input {...form.register("email", { required: true })} type="email" required /></FormField>
        <FormField label="Adresse"><input {...form.register("address")} /></FormField>
        <FormField label="Mot de passe actuel" required><input {...form.register("currentPassword", { required: true })} type="password" autoComplete="current-password" required /></FormField>
        <FormField label="Nouveau mot de passe" hint="Laissez vide pour conserver le mot de passe actuel. Minimum 12 caracteres si modifie." error={form.formState.errors.newPassword?.message}>
          <input {...form.register("newPassword", { minLength: { value: 12, message: "12 caracteres minimum." } })} type="password" autoComplete="new-password" />
        </FormField>
        <FormField label="Confirmer le nouveau mot de passe" error={form.formState.errors.confirmNewPassword?.message}>
          <input {...form.register("confirmNewPassword", { validate: (value) => !form.getValues("newPassword") || value === form.getValues("newPassword") || "Les nouveaux mots de passe ne correspondent pas" })} type="password" autoComplete="new-password" />
        </FormField>
      </div>
      {error && <div className="form-error">{error}</div>}
      <div className="modal-footer"><button className="primary-button" disabled={form.formState.isSubmitting}>{form.formState.isSubmitting ? "Enregistrement..." : "Enregistrer le profil"}</button></div>
    </form>
  </section>;
}

function Overview({ data }: { data: Record<string, unknown> }) {
  const admin = "salesMinor" in data;
  if (!admin) {
    const customer = data.customer as Party | null;
    const requests = (data.requests as SalesRequest[]) ?? [];
    return <><div className="metric-grid three"><Metric label="Solde du compte" value={formatMinor(customer?.ledgerBalanceMinor ?? "0")} icon={Wallet} tone="blue" /><Metric label="Demandes en cours" value={String(requests.filter((request) => ["PENDING", "REVIEWED"].includes(request.status)).length)} icon={ClipboardList} tone="amber" /><Metric label="Commandes passees" value={String(requests.length)} icon={ShoppingBag} tone="violet" /></div><section className="panel"><PanelHeader title="Demandes recentes" subtitle="Vos dernieres commandes" /><RequestsTable rows={requests.slice(0, 6)} clientMode /></section></>;
  }
  const requests = data.recentRequests as SalesRequest[];
  const open = data.openRequests as SalesRequest[];
  const stock = data.outOfStock as Product[];
  return <>
    <div className="metric-grid four"><Metric label="Ventes de la periode" value={formatMinor(data.salesMinor as string)} icon={CircleDollarSign} tone="blue" trend="Livraisons confirmees" /><Metric label="Demandes ouvertes" value={String(data.pendingRequests)} icon={ClipboardList} tone="amber" trend="A verifier par l'administrateur" /><Metric label="Produits" value={String(data.products)} icon={Package} tone="violet" trend="References actives" /><Metric label="Clients et fournisseurs" value={`${data.customers} / ${data.suppliers}`} icon={Building2} tone="green" trend="Partenaires actifs" /></div>
    <div className="overview-grid"><section className="panel"><PanelHeader title="Demandes a traiter" subtitle="Dernieres demandes clients" action={<span className="panel-count">{data.pendingRequests as number} en attente</span>} />{open.length ? <RequestsTable rows={open} compact /> : <EmptyState title="Tout est a jour" message="Aucune demande de vente en attente." />}</section><section className="panel stock-panel"><PanelHeader title="Surveillance du stock" subtitle="Produits a reapprovisionner" /><div className="stock-alert-list">{stock.length ? stock.slice(0, 5).map((product) => <div className="stock-alert" key={product.id}><div className="product-token">{product.name.slice(0, 1)}</div><div className="stock-name"><b>{product.name}</b><small>{product.sku}</small></div><span className="stock-zero">Rupture de stock</span></div>) : <div className="good-stock"><span> - </span><div><b>Stock disponible</b><small>Aucun produit en rupture</small></div></div>}</div><div className="stock-footnote">Le stock change lors de la validation des factures, des ajustements ou de la confirmation des livraisons.</div></section></div>
    <section className="panel"><PanelHeader title="Activite recente" subtitle="Dernieres demandes de vente" /><RequestsTable rows={requests} compact /></section>
  </>;
}

function Metric({ label, value, icon: Icon, tone, trend }: { label: string; value: string; icon: typeof Wallet; tone: string; trend?: string }) {
  return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={19} /></div><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong>{trend && <span className="metric-trend">{trend}</span>}</div>;
}

function ProductsView({ rows, total, isAdmin, onEdit, onRestore, onDelete, includeDeleted }: { rows: Product[]; total: number; isAdmin: boolean; onEdit: (product: Product) => void; onRestore: (path: string) => void; onDelete: (path: string) => void; includeDeleted: boolean }) {
  return <section className="panel"><PanelHeader title="Produits" subtitle={`${total} références au catalogue`} /><div className="table-wrap"><table><thead><tr><th>Produit</th><th>Référence</th><th>Prix de vente</th><th>Prix d'achat courant</th><th>Coût moyen</th><th>En stock</th><th>État</th>{isAdmin && <th />}</tr></thead><tbody>{rows.map((product) => <tr key={product.id}><td><div className="primary-cell"><span className="product-token">{product.name.slice(0, 1)}</span><div><b>{product.name}</b>{product.description && <small>{product.description}</small>}</div></div></td><td><span className="code-text">{product.sku}</span></td><td className="amount-cell">{formatMinor(product.salePriceMinor)}</td><td className="amount-cell">{formatMinor(product.purchasePriceMinor ?? "0")}</td><td className="amount-cell">{formatMinor(product.averageCostMinor)}</td><td><span className={`quantity-pill ${BigInt(product.stockQuantityMilli ?? "0") <= 0n ? "danger" : ""}`}>{formatQuantity(product.stockQuantityMilli ?? "0")} {product.unit}</span></td><td><StatusPill status={product.deletedAt ? "DELETED" : "ACTIVE"} /></td>{isAdmin && <td><div className="row-actions">{!product.deletedAt && <button className="text-button" onClick={() => onEdit(product)}>Modifier</button>}<RowAction onClick={() => product.deletedAt ? onRestore(`/products/${product.id}/restore`) : onDelete(`/products/${product.id}`)} label={product.deletedAt ? "Restaurer" : "Archiver"} icon={product.deletedAt ? RotateCcw : Archive} /></div></td>}</tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucun produit" message="Ajoutez un produit pour commencer à gérer votre catalogue." />}</div></section>;
}

function RequestsView({ rows, isAdmin, onReview, onConfirm, onDelete, onRestore }: { rows: SalesRequest[]; isAdmin: boolean; onReview: (request: SalesRequest) => void; onConfirm: (id: string) => void; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  return <section className="panel"><PanelHeader title="Demandes de vente" subtitle="Les demandes ne reservent pas le stock. Le stock est controle a la confirmation de livraison." /><div className="table-wrap"><table><thead><tr><th>Demande</th><th>Client</th><th>Articles</th><th>Date</th><th>Etat</th><th>Total demande</th><th>Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><span className="primary-text">{row.reference}</span></td><td>{row.customer?.name ?? " - "}</td><td>{formatQuantity(row.lines.reduce((sum, line) => sum + BigInt(line.quantityMilli), 0n))} articles</td><td>{dateLabel(row.createdAt)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : row.status} /></td><td className="amount-cell">{formatMinor(row.lines.reduce((sum, line) => sum + extendedMinor(line.quantityMilli, line.unitPriceMinor ?? "0"), 0n))}</td><td>{isAdmin && !row.deletedAt ? <div className="row-actions"><button className="text-button" onClick={() => onReview(row)}>Examiner</button>{row.status === "REVIEWED" && <button className="mini-primary" onClick={() => onConfirm(row.id)}>Confirmer la livraison</button>}</div> : row.deletedAt && isAdmin ? <RowAction label="Restaurer" icon={RotateCcw} onClick={() => onRestore(`/sales/requests/${row.id}/restore`)} /> : row.status === "PENDING" ? <RowAction label="Annuler" icon={X} onClick={() => onDelete(`/sales/requests/${row.id}`)} /> : null}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucune demande" message="Les nouvelles demandes clients apparaitront ici." />}</div></section>;
}

function RequestsTable({ rows, compact, clientMode }: { rows: SalesRequest[]; compact?: boolean; clientMode?: boolean }) {
  return <div className="table-wrap"><table><thead><tr><th>Demande</th>{!clientMode && <th>Client</th>}<th>Articles</th><th>Date</th><th>Etat</th></tr></thead><tbody>{rows.slice(0, compact ? 6 : undefined).map((row) => <tr key={row.id}><td><span className="primary-text">{row.reference}</span></td>{!clientMode && <td>{row.customer?.name ?? " - "}</td>}<td>{row.lines?.length ?? 0} produit(s)</td><td>{dateLabel(row.createdAt)}</td><td><StatusPill status={row.status} /></td></tr>)}</tbody></table>{rows.length === 0 && <div className="table-empty">Aucune demande recente.</div>}</div>;
}

function DeliveriesView({ rows, onReverse }: { rows: Delivery[]; onReverse: (id: string) => void }) {
  return <section className="panel"><PanelHeader title="Livraisons confirmees" subtitle="Chaque livraison conserve son historique de stock et de compte." /><div className="table-wrap"><table><thead><tr><th>Livraison</th><th>Client</th><th>Produits</th><th>Confirmation</th><th>Total vendu</th><th>Etat</th><th /></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b className="primary-text">{row.reference}</b><small className="sub-cell">Demande {row.requestId.slice(-7)}</small></td><td>{row.customer.name}</td><td>{row.lines.length} produit(s)</td><td>{dateLabel(row.createdAt)}</td><td className="amount-cell">{formatMinor(row.subtotalMinor)}</td><td><StatusPill status={row.status} /></td><td>{row.status === "CONFIRMED" && <button className="text-button danger-text" onClick={() => onReverse(row.id)}>Contrepasser</button>}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucune vente terminee" message="Les demandes confirmees apparaitront ici." />}</div></section>;
}

function InventoryView({ rows, search, totalCount, totalStockQuantity, onCreate, token, onReload, onAction }: { rows: Product[]; search: string; totalCount: number; totalStockQuantity: string; onCreate: () => void; token: string; onReload: () => void; onAction: (path: string, method: string, body?: unknown, success?: string) => void }) {
  const [movements, setMovements] = useState<{ id: string; movementType: string; quantityMilli: string; balanceAfterMilli: string; createdAt: string; product: { sku: string; name: string; unit: string }; note: string | null }[]>([]);
  const [movementPage, setMovementPage] = useState(1);
  const [movementPageSize, setMovementPageSize] = useState<20 | 50 | 100>(20);
  const [movementMeta, setMovementMeta] = useState<PageMeta | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const movementRequestId = useRef(0);
  useEffect(() => { setMovementPage(1); }, [search]);
  useEffect(() => {
    const requestId = ++movementRequestId.current;
    const params = new URLSearchParams({ page: String(movementPage), pageSize: String(movementPageSize) });
    if (search) params.set("q", search);
    void api<{ data: typeof movements; meta: PageMeta }>("/inventory/movements?" + params.toString(), token)
      .then((result) => { if (requestId === movementRequestId.current) { setMovements(result.data); setMovementMeta(result.meta); } })
      .catch(() => { if (requestId === movementRequestId.current) { setMovements([]); setMovementMeta(null); } });
  }, [token, movementPage, movementPageSize, search, refreshKey]);
  return <>
    <div className="inventory-summary"><div><span className="metric-label">Produits actifs</span><strong>{totalCount}</strong></div><div><span className="metric-label">Quantite totale en stock</span><strong>{formatQuantity(totalStockQuantity)}</strong></div><button className="primary-button" onClick={onCreate}><ArrowDownUp size={16} />Ajuster le stock</button></div>
    <section className="panel"><PanelHeader title="Niveau de stock" subtitle="Entrepot unique - quantites avec trois decimales" /><div className="table-wrap"><table><thead><tr><th>Produit</th><th>Reference</th><th>Quantite disponible</th><th>Cout moyen</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b>{row.name}</b></td><td className="code-text">{row.sku}</td><td><span className={"quantity-pill " + (BigInt(row.stockQuantityMilli) <= 0n ? "danger" : "")}>{formatQuantity(row.stockQuantityMilli)} {row.unit}</span></td><td>{formatMinor(row.averageCostMinor)}</td></tr>)}</tbody></table></div></section>
    <section className="panel"><PanelHeader title="Mouvements recents" subtitle="Achats, livraisons confirmees, contrepassations et ajustements" action={<button className="text-button" onClick={() => { setRefreshKey((value) => value + 1); onReload(); }}>Actualiser</button>} /><div className="table-wrap"><table><thead><tr><th>Produit</th><th>Mouvement</th><th>Variation</th><th>Solde apres</th><th>Date</th><th>Note</th></tr></thead><tbody>{movements.map((row) => <tr key={row.id}><td><b>{row.product.name}</b><small className="sub-cell">{row.product.sku}</small></td><td><StatusPill status={row.movementType} /></td><td className={row.quantityMilli.startsWith("-") ? "negative-value" : "positive-value"}>{formatQuantity(row.quantityMilli)} {row.product.unit}</td><td>{formatQuantity(row.balanceAfterMilli)} {row.product.unit}</td><td>{dateLabel(row.createdAt)}</td><td className="muted-cell">{row.note ?? "-"}{row.movementType === "STOCK_ADJUSTMENT" && <button className="text-button danger-text" onClick={() => { const reason = window.prompt("Motif de la contrepassation de cet ajustement :"); if (reason) onAction("/inventory/movements/" + row.id + "/reverse", "POST", { reason }, "Ajustement de stock contrepass?"); }}>Contrepasser</button>}</td></tr>)}</tbody></table>{movements.length === 0 && <div className="table-empty">Aucun mouvement de stock.</div>}</div>{movementMeta && <PaginationControls meta={movementMeta} onPage={setMovementPage} onPageSize={(size) => { setMovementPageSize(size); setMovementPage(1); }} />}</section>
  </>;
}

function PartiesView({ kind, rows, accounts, onOpenLedger, onEdit, onDelete, onRestore }: { kind: "customer" | "supplier"; rows: Party[]; accounts?: boolean; onOpenLedger: (kind: "customer" | "supplier", party: Party) => void; onEdit?: (kind: "customer" | "supplier", party: Party) => void; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  const label = kind === "customer" ? "Client" : "Fournisseur";
  return <section className="panel"><PanelHeader title={accounts ? `Comptes ${label.toLowerCase()}` : `${label} : repertoire`} subtitle={accounts ? "Les paiements sont enregistres au compte, sans affectation aux factures." : `${rows.length} fiche(s)`} /><div className="table-wrap"><table><thead><tr><th>{label}</th><th>Contact</th><th>Solde</th><th>Etat</th><th>Historique</th><th>Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><div className="primary-cell"><span className="party-token">{row.name.slice(0, 1)}</span><b>{row.name}</b></div></td><td><span>{row.email ?? row.phone ?? " - "}</span>{row.email && row.phone && <small className="sub-cell">{row.phone}</small>}</td><td className="amount-cell">{formatMinor(row.ledgerBalanceMinor)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : "ACTIVE"} /></td><td><button className="text-button" onClick={() => onOpenLedger(kind, row)}>Voir le compte</button></td><td><div className="row-actions">{!row.deletedAt && onEdit && <button className="text-button" onClick={() => onEdit(kind, row)}>Modifier</button>}{row.deletedAt ? <RowAction label="Restaurer" icon={RotateCcw} onClick={() => onRestore(`/${kind === "customer" ? "customers" : "suppliers"}/${row.id}/restore`)} /> : !accounts ? <RowAction label="Archiver" icon={Archive} onClick={() => onDelete(`/${kind === "customer" ? "customers" : "suppliers"}/${row.id}`)} /> : null}</div></td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title={`Aucun ${label.toLowerCase()}`} message={`Ajoutez une fiche ${label.toLowerCase()} pour commencer.`} />}</div></section>;
}

function BillsView({ rows, onAction, onView, onEdit, onDelete, onRestore }: { rows: Bill[]; onAction: (path: string, method: string, body?: unknown, success?: string) => void; onView: (bill: Bill) => void; onEdit: (bill: Bill) => void; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  return <section className="panel"><PanelHeader title="Factures fournisseurs" subtitle="Consultez les factures sans les modifier. La validation met a jour stock et compte fournisseur." /><div className="table-wrap"><table><thead><tr><th>Facture</th><th>Fournisseur</th><th>Reference</th><th>Articles</th><th>Date</th><th>Total</th><th>Etat</th><th>Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><b className="primary-text">{row.reference}</b></td><td>{row.supplier.name}</td><td>{row.supplierReference ?? " - "}</td><td>{row.lines.length} produit(s)</td><td>{dateLabel(row.createdAt)}</td><td className="amount-cell">{formatMinor(row.totalMinor)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : row.status} /></td><td><div className="row-actions"><button className="text-button" onClick={() => onView(row)}>Afficher</button>{row.status === "DRAFT" && !row.deletedAt ? <><button className="text-button" onClick={() => onEdit(row)}>Modifier</button><button className="text-button" onClick={() => onAction(`/supplier-bills/${row.id}/validate`, "POST", undefined, "Facture validee : stock et compte fournisseur mis a jour")}>Valider</button><RowAction label="Archiver" icon={Archive} onClick={() => onDelete(`/supplier-bills/${row.id}`)} /></> : row.deletedAt ? <RowAction label="Restaurer" icon={RotateCcw} onClick={() => onRestore(`/supplier-bills/${row.id}/restore`)} /> : row.status === "VALIDATED" ? <><button className="text-button" onClick={() => onEdit(row)}>Modifier</button><button className="text-button" onClick={() => onAction(`/supplier-bills/${row.id}/update-average-cost`, "POST", undefined, "Couts moyens mis a jour pour les produits concernes")}>Mettre a jour les couts moyens</button><button className="text-button danger-text" onClick={() => { const reason = window.prompt("Motif de l'annulation de cette facture :"); if (reason) onAction(`/supplier-bills/${row.id}/reverse`, "POST", { reason }, "Facture contrepassee"); }}>Contrepasser</button></> : null}</div></td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucune facture fournisseur" message="Creez une facture pour enregistrer une entree de stock." />}</div></section>;
}

function BillDetailsDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card review-modal"><div className="modal-header"><div><span className="eyebrow">DETAIL DE LA FACTURE</span><h2>{bill.reference}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fermer"><X size={18} /></button></div><div className="modal-fields"><div><small>Fournisseur</small><b>{bill.supplier.name}</b></div><div><small>Reference fournisseur</small><b>{bill.supplierReference ?? " - "}</b></div><div><small>Date</small><b>{dateLabel(bill.createdAt)}</b></div><div><small>Etat</small><StatusPill status={bill.deletedAt ? "DELETED" : bill.status} /></div></div><div className="table-wrap"><table><thead><tr><th>Produit</th><th>Quantite</th><th>Prix d'achat unitaire</th><th>Total ligne</th></tr></thead><tbody>{bill.lines.map((line) => <tr key={line.id ?? line.productId}><td>{line.product?.name ?? line.productNameSnapshot ?? line.productId}<small className="sub-cell">{line.product?.sku ?? line.skuSnapshot ?? ""}</small></td><td>{formatQuantity(line.quantityMilli)}</td><td className="amount-cell">{formatMinor(line.unitCostMinor ?? "0")}</td><td className="amount-cell">{formatMinor(line.lineTotalMinor ?? extendedMinor(line.quantityMilli, line.unitCostMinor ?? "0"))}</td></tr>)}</tbody></table></div><div className="ledger-balance"><span>Total facture</span><strong>{formatMinor(bill.totalMinor)}</strong></div><div className="modal-footer"><button className="secondary-button" onClick={onClose}>Fermer</button></div></section></div>;
}

function ExpensesView({ rows, categories, onAction, onEdit, onEditCategory, onRestore, onDelete, onCreateCategory }: { rows: Expense[]; categories: { id: string; name: string; deletedAt?: string | null }[]; onAction: (path: string, method: string, body?: unknown, success?: string) => void; onEdit: (expense: Expense) => void; onEditCategory: (category: { id: string; name: string }) => void; onRestore: (path: string) => void; onDelete: (path: string) => void; onCreateCategory: () => void }) {
  return <><section className="panel"><PanelHeader title="Categories de charges" subtitle="Classez les frais d'exploitation" action={<button className="text-button" onClick={onCreateCategory}><Plus size={14} /> Ajouter une categorie</button>} /><div className="category-pills">{categories.map((category) => <span className="category-chip" key={category.id}>{category.name}{category.deletedAt ? <RowAction label="Restaurer" icon={RotateCcw} onClick={() => onRestore(`/expense-categories/${category.id}/restore`)} /> : <><button className="text-button small" onClick={() => onEditCategory(category)}>Modifier</button><RowAction label="Archiver" icon={Archive} onClick={() => onDelete(`/expense-categories/${category.id}`)} /></>}</span>)}{!categories.length && <span className="muted-cell">Ajoutez une categorie pour commencer.</span>}</div></section><section className="panel"><PanelHeader title="Charges et frais" subtitle="Les charges restent tracables et peuvent etre modifiees ou contrepassées." /><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Charge</th><th>Categorie</th><th>Date</th><th>Montant</th><th>Etat</th><th>Actions</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td className="code-text">{row.reference}</td><td><b>{row.description}</b></td><td>{row.category?.name ?? " - "}</td><td>{dateLabel(row.incurredAt)}</td><td className="amount-cell">{formatMinor(row.amountMinor)}</td><td><StatusPill status={row.deletedAt ? "DELETED" : row.status} /></td><td><div className="row-actions">{row.deletedAt ? <RowAction label="Restaurer" icon={RotateCcw} onClick={() => onRestore(`/expenses/${row.id}/restore`)} /> : row.status === "POSTED" ? <><button className="text-button" onClick={() => onEdit(row)}>Modifier</button><button className="text-button danger-text" onClick={() => { const reason = window.prompt("Motif de la contrepassation :"); if (reason) onAction(`/expenses/${row.id}/reverse`, "POST", { reason }, "Charge contrepassée"); }}>Contrepasser</button></> : <RowAction label="Archiver" icon={Archive} onClick={() => onDelete(`/expenses/${row.id}`)} />}</div></td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucune charge" message="Saisissez vos frais de loyer, transport, services ou autres charges." />}</div></section></>;
}

function ReportsView({ data, period, onApply }: { data: ProfitReport; period: { from: string; to: string }; onApply: (period: { from: string; to: string }) => void | Promise<void> }) {
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  useEffect(() => { setFrom(period.from); setTo(period.to); }, [period.from, period.to]);
  const chartData = data.monthly.map((item) => ({ month: item.month, sales: Number(item.salesMinor) / 1000, profit: Number(item.profitMinor) / 1000 }));
  const validPeriod = Boolean(from && to && from <= to);
  return <><section className="panel"><PanelHeader title="Analyse par periode" subtitle="Les ventes, couts, marges et charges utilisent la periode selectionnee." /><div className="modal-fields"><FormField label="Du"><input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></FormField><FormField label="Au"><input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></FormField><button className="primary-button" disabled={!validPeriod} onClick={() => void onApply({ from, to })}>Appliquer la periode</button></div><p className="inline-note">La valeur du stock est un instantane actuel, calcule avec le cout moyen des produits.</p></section><div className="metric-grid four"><Metric label="Chiffre d'affaires" value={formatMinor(data.totals.salesMinor)} icon={CircleDollarSign} tone="blue" trend={`${data.deliveryCount} livraison(s)`} /><Metric label="Cout des marchandises" value={formatMinor(data.totals.costMinor)} icon={Package} tone="violet" /><Metric label="Marge brute" value={formatMinor(data.totals.profitMinor)} icon={BarChart3} tone="green" /><Metric label="Charges" value={formatMinor(data.expensesMinor)} icon={Wallet} tone="amber" /><Metric label="Resultat net" value={formatMinor(data.netProfitMinor)} icon={BarChart3} tone="green" /><Metric label="Valeur du stock actuel" value={formatMinor(data.inventoryValueMinor)} icon={Boxes} tone="blue" /></div><section className="panel chart-panel"><PanelHeader title="Ventes et marge brute" subtitle={`Du ${dateLabel(data.from)} au ${dateLabel(data.to)}. La marge utilise les couts enregistres a la livraison.`} />{chartData.length ? <div className="chart-wrap"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData} margin={{ top: 10, right: 10, left: 4, bottom: 0 }}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#edf0f4" /><XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "#8190a1", fontSize: 11 }} /><YAxis axisLine={false} tickLine={false} tick={{ fill: "#8190a1", fontSize: 11 }} tickFormatter={(value: number) => `TND ${value}`} /><Tooltip formatter={(value) => [new Intl.NumberFormat("en-US", { style: "currency", currency: "TND" }).format(Number(value)), ""]} contentStyle={{ borderRadius: 12, border: "1px solid #e9edf2", boxShadow: "0 8px 30px #1e293b12" }} /><Bar dataKey="sales" name="Ventes" fill="#84aaf8" radius={[5, 5, 0, 0]} /><Bar dataKey="profit" name="Marge brute" fill="#57b89b" radius={[5, 5, 0, 0]} /></BarChart></ResponsiveContainer></div> : <EmptyState title="Aucune vente sur cette periode" message="Aucune livraison confirmee ne correspond aux dates." />}</section></>;
}

function TeamView({ rows, onEdit, onDelete, onRestore }: { rows: { id: string; name: string; email: string; address?: string | null; customerId: string | null; customer?: Party; roles: { role: { name: string } }[]; deletedAt?: string | null }[]; onEdit: (user: { id: string; name: string; email: string; address?: string | null; customerId: string | null }) => void | Promise<void>; onDelete: (path: string) => void; onRestore: (path: string) => void }) {
  return <section className="panel"><PanelHeader title="Acces client" subtitle="Gerez les comptes de connexion des clients." /><div className="table-wrap"><table><thead><tr><th>Utilisateur</th><th>Client associe</th><th>Role</th><th>Etat</th><th>Actions</th></tr></thead><tbody>{rows.map((user) => <tr key={user.id}><td><div className="primary-cell"><span className="party-token">{user.name.slice(0, 1)}</span><div><b>{user.name}</b><small>{user.email}</small></div></div></td><td>{user.customer?.name ?? " - "}</td><td>{user.roles.map(({ role }) => role.name).join(", ")}</td><td><StatusPill status={user.deletedAt ? "DELETED" : "ACTIVE"} /></td><td><div className="row-actions">{user.deletedAt ? <RowAction label="Restaurer" icon={RotateCcw} onClick={() => onRestore(`/users/${user.id}/restore`)} /> : <><button className="text-button" onClick={() => onEdit(user)}>Modifier</button><RowAction label="Archiver" icon={Archive} onClick={() => onDelete(`/users/${user.id}`)} /></>}</div></td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucun compte client" message="Ajoutez un compte pour permettre les demandes de commande." />}</div></section>;
}

function AuditView({ rows }: { rows: { id: string; action: string; entityType: string; entityId: string; createdAt: string; actor?: { name: string; email: string } }[] }) {
  return <section className="panel"><PanelHeader title="Journal d'audit" subtitle="Historique inalterable des modifications et de leurs auteurs." /><div className="table-wrap"><table><thead><tr><th>Action</th><th>Objet</th><th>Auteur</th><th>Date et heure</th></tr></thead><tbody>{rows.map((row) => <tr key={row.id}><td><span className="audit-action"><span className="audit-dot" />{row.action.replaceAll("_", " ")}</span></td><td><b>{row.entityType}</b><small className="sub-cell">{row.entityId}</small></td><td>{row.actor?.name ?? "Systeme"}<small className="sub-cell">{row.actor?.email ?? ""}</small></td><td>{new Intl.DateTimeFormat("fr-TN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(row.createdAt))}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState title="Aucune action enregistree" message="Les actions importantes apparaitront ici." />}</div></section>;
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
  return <div className="modal-backdrop"><section className="modal-card review-modal"><div className="modal-header"><div><span className="eyebrow">EXAMEN ADMINISTRATEUR - {request.reference}</span><h2>Examiner et modifier la demande</h2></div><button className="icon-button" onClick={onClose}><X size={18} /></button></div><div className="review-client"><span className="party-token">{request.customer.name.slice(0, 1)}</span><div><b>{request.customer.name}</b><small>Envoyee le {dateLabel(request.createdAt)}</small></div></div><div className="review-lines">{lines.map((line, index) => <div className="review-line" key={`${request.id}-${index}`}><label>Produit<select value={line.productId} onChange={(event) => updateLine(index, "productId", event.target.value)}>{products.filter((product) => !product.deletedAt).map((product) => <option key={product.id} value={product.id}>{product.sku}  -  {product.name}</option>)}</select></label><label>Quantite<input type="number" step="0.001" value={line.quantity} onChange={(event) => updateLine(index, "quantity", event.target.value)} /></label><label>Prix (TND)<input type="number" step="0.001" value={line.unitPrice} onChange={(event) => updateLine(index, "unitPrice", event.target.value)} /></label><button className="icon-button remove-line" title="Supprimer la ligne" onClick={() => setLines((current) => current.filter((_, i) => i !== index))}><X size={15} /></button></div>)}<button className="text-button" onClick={() => setLines((current) => [...current, { productId: products.find((product) => !product.deletedAt)?.id ?? "", quantity: "1", unitPrice: "0.000" }])}><Plus size={14} />Ajouter un produit</button></div><FormField label="Note administrateur"><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Note facultative pour cette commande" /></FormField>{error && <div className="form-error">{error}</div>}<div className="inline-note">L'examen ne modifie pas le stock. Confirmez la livraison separement apres verification du stock.</div><div className="modal-footer"><button className="secondary-button" onClick={onClose}>Annuler</button><button className="primary-button" onClick={() => void save()} disabled={busy}>{busy ? "Enregistrement..." : "Enregistrer la demande"}</button></div></section></div>;
}

function LedgerDialog({ ledger, onPageChange, onClose, onPayment, onReverse }: { ledger: { kind: "customer" | "supplier"; party: Party; entries: LedgerEntry[]; balanceMinor: string; meta: PageMeta }; onPageChange: (page: number, size: 20 | 50 | 100) => void; onClose: () => void; onPayment: () => void; onReverse: (entry: LedgerEntry) => void }) {
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="modal-card ledger-modal"><div className="modal-header"><div><span className="eyebrow">{ledger.kind === "customer" ? "COMPTE CLIENT" : "COMPTE FOURNISSEUR"}</span><h2>{ledger.party.name}</h2></div><button className="icon-button" onClick={onClose} aria-label="Fermer"><X size={18} /></button></div><div className="ledger-balance"><span>Solde courant</span><strong>{formatMinor(ledger.balanceMinor)}</strong><small>Un solde client positif est a recevoir ; un solde fournisseur positif est a payer.</small></div><div className="ledger-table"><table><thead><tr><th>Date</th><th>Ecriture</th><th>Montant</th><th>Solde</th><th /></tr></thead><tbody>{ledger.entries.map((entry) => <tr key={entry.id}><td>{dateLabel(entry.createdAt)}</td><td><b>{entry.entryType}</b><small className="sub-cell">{entry.description}</small></td><td className={entry.amountMinor.startsWith("-") ? "negative-value" : "positive-value"}>{formatMinor(entry.amountMinor)}</td><td className="amount-cell">{formatMinor(entry.runningBalanceMinor)}</td><td>{entry.entryType === "PAYMENT" && entry.sourceId ? <button className="text-button danger-text" onClick={() => onReverse(entry)}>Contrepasser</button> : null}</td></tr>)}</tbody></table>{ledger.entries.length === 0 && <div className="table-empty">Aucune ecriture pour le moment.</div>}</div><PaginationControls meta={ledger.meta} onPage={(page) => onPageChange(page, ledger.meta.pageSize)} onPageSize={(size) => onPageChange(1, size)} /><div className="modal-footer"><button className="secondary-button" onClick={onClose}>Fermer</button><button className="primary-button" onClick={onPayment}><Wallet size={15} />Enregistrer un paiement</button></div></section></div>;
}

function PanelHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: React.ReactNode }) { return <div className="panel-header"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>; }
function FormField({ label, children, error, hint, required }: { label: string; children: React.ReactNode; error?: string | undefined; hint?: string | undefined; required?: boolean | undefined }) { return <label className="form-field"><span>{label}{required && <i>*</i>}</span>{children}{hint && <small className="field-hint">{hint}</small>}{error && <small className="field-error">{error}</small>}</label>; }
function StatusPill({ status }: { status: string }) { const kind = status.toLowerCase().replaceAll("_", "-"); const label: Record<string, string> = { ACTIVE: "Actif", DELETED: "Archive", DRAFT: "Brouillon", VALIDATED: "Validee", REVERSED: "Contrepassée", PENDING: "En attente", REVIEWED: "Verifiee", CONFIRMED: "Confirmee", POSTED: "Comptabilisee", CANCELLED: "Annulee", SUPPLIER_BILL: "Facture d'achat", SUPPLIER_BILL_REVERSAL: "Annulation facture", SALES_DELIVERY: "Livraison", STOCK_ADJUSTMENT: "Ajustement", REVERSAL: "Contrepassation" }; return <span className={`status-pill status-${kind}`}>{label[status] ?? status.replaceAll("_", " ").toLowerCase()}</span>; }
function RowAction({ label, icon: Icon, onClick }: { label: string; icon: typeof Archive; onClick: () => void }) { return <button className="icon-button row-action" title={label} aria-label={label} onClick={onClick}><Icon size={15} /></button>; }
function EmptyState({ title, message }: { title: string; message: string }) { return <div className="empty-state"><div className="empty-icon"><Package size={20} /></div><b>{title}</b><span>{message}</span></div>; }

function isPaginatedView(view: NavKey) { return ["requests", "deliveries", "products", "inventory", "customers", "suppliers", "client-accounts", "supplier-accounts", "bills", "expenses", "team", "audit"].includes(view); }
function PaginationControls({ meta, onPage, onPageSize }: { meta: PageMeta; onPage: (page: number) => void; onPageSize: (size: 20 | 50 | 100) => void }) {
  const start = meta.total === 0 ? 0 : (meta.page - 1) * meta.pageSize + 1;
  const end = Math.min(meta.page * meta.pageSize, meta.total);
  return <nav className="pagination-controls" aria-label="Pagination">
    <span>{start}–{end} sur {meta.total}</span>
    <label>Par page <select value={meta.pageSize} onChange={(event) => onPageSize(Number(event.target.value) as 20 | 50 | 100)}><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option></select></label>
    <button type="button" className="secondary-button" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Précédent</button>
    <span>Page {meta.page} sur {Math.max(1, meta.totalPages)}</span>
    <button type="button" className="secondary-button" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)}>Suivant</button>
  </nav>;
}
function createTitle(mode: FormMode) { return ({ product: "Ajouter un produit", customer: "Ajouter un client", supplier: "Ajouter un fournisseur", request: "Nouvelle demande", bill: "Nouvelle facture d'achat", "client-payment": "Paiement client", "supplier-payment": "Paiement fournisseur", expense: "Ajouter une charge", category: "Ajouter une categorie", adjustment: "Ajuster le stock", user: "Creer un acces client" })[mode]; }
function createButton(active: NavKey) { return ({ products: "Ajouter un produit", customers: "Ajouter un client", suppliers: "Ajouter un fournisseur", requests: "Nouvelle demande", bills: "Nouvelle facture", expenses: "Ajouter une charge", inventory: "Ajuster le stock", team: "Ajouter un acces" } as Partial<Record<NavKey, string>>)[active] ?? "Ajouter"; }
function canCreate(active: NavKey, admin: boolean) { if (active === "products" || active === "requests") return true; return admin && ["customers", "suppliers", "bills", "expenses", "inventory", "team"].includes(active); }
function supportsArchive(active: NavKey, admin: boolean) { return admin && ["products", "customers", "suppliers", "bills", "requests", "team", "expenses"].includes(active); }
function messageOf(error: unknown) {
  if (error instanceof ApiError) {
    const messages: Record<string, string> = {
      INVALID_CREDENTIALS: "Adresse e-mail ou mot de passe incorrect.",
      VALIDATION_ERROR: "Verifiez les champs saisis.",
      NOT_FOUND: "Cet element est introuvable ou a ete archive.",
      INVALID_STATE: "Cette action n'est pas autorisee pour l'etat actuel.",
      INSUFFICIENT_STOCK: "Le stock disponible est insuffisant.",
      STOCK_ALREADY_USED: "Le stock a deja ete utilise. Verifiez l'inventaire avant cette modification.",
      PRODUCT_HAS_STOCK: "Ajustez le stock a zero avant d'archiver ce produit.",
      EMAIL_IN_USE: "Cette adresse e-mail est deja utilisee.",
      INVALID_CURRENT_PASSWORD: "Le mot de passe actuel est incorrect.",
      PASSWORD_MISMATCH: "Les nouveaux mots de passe ne correspondent pas.",
      INVALID_CUSTOMER: "Choisissez un compte client actif.",
      POSTED_RECORD: "Contre-passez cette operation avant de la modifier ou de l'archiver.",
      INVALID_PARTY_OR_PRODUCT: "Choisissez un fournisseur et des produits actifs.",
      NO_PURCHASE_HISTORY: "Validez une facture d'achat pour ce produit avant de mettre a jour son cout moyen.",
    };
    return messages[error.code ?? ""] ?? error.message;
  }
  return error instanceof Error ? error.message : "Une erreur est survenue. Veuillez reessayer.";
}
