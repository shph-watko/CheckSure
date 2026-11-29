import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BrowserRouter, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowRight, faBars, faBell, faBookOpen, faCheck, faChevronDown,
  faCircleCheck, faCircleExclamation, faClock, faDatabase, faFilter, faGaugeHigh, faHouse,
  faMagnifyingGlass, faPenToSquare, faPlus, faRightFromBracket, faShieldHalved,
  faTriangleExclamation, faUser, faUserCheck, faUsers, faXmark, faCloudArrowUp,
  faLock, faFileLines, faScaleBalanced, faCircleInfo, faPaperPlane, faCode, faBullhorn,
} from "@fortawesome/free-solid-svg-icons";
import { faGoogle } from "@fortawesome/free-brands-svg-icons";
import { toast } from "./notice";
import { api, apiUrl, type Report, type User } from "./api";
import ApiProgramPage from "./ApiProgramPage";
import ApiAdminQueue from "./ApiAdminQueue";
import AdminContentManager from "./AdminContentManager";
import NotificationsPage, { PushNotificationSettings } from "./NotificationsPage";
import { RichTextViewer } from "./RichTextEditor";

function Icon({ icon, className = "" }: { icon: any; className?: string }) {
  return <FontAwesomeIcon icon={icon} className={className} aria-hidden="true" />;
}

function GoogleLoginDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (value: boolean) => void }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content login-dialog">
          <Dialog.Close className="dialog-close" aria-label="ปิด"><Icon icon={faXmark} /></Dialog.Close>
          <div className="login-mark" aria-hidden="true">C</div>
          <Dialog.Title className="dialog-title">เข้าสู่ระบบ CheckSure</Dialog.Title>
          <Dialog.Description className="dialog-description">
            ใช้บัญชี Google เพื่อส่งรายงาน ติดตามสถานะ และจัดการข้อมูลของคุณ
          </Dialog.Description>
          <a className="google-button" href={apiUrl("/api/auth/google")}>
            <Icon icon={faGoogle} />
            <span>เข้าใช้งานด้วย Google</span>
          </a>
          <p className="login-footnote"><Icon icon={faLock} /> ไม่มีการขอหรือจัดเก็บรหัสผ่าน Google ของคุณ</p>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function StatusPill({ status }: { status?: string }) {
  const map: Record<string, { label: string; tone: string }> = {
    published: { label: "เผยแพร่แล้ว", tone: "green" },
    pending: { label: "รอตรวจสอบ", tone: "amber" },
    disputed: { label: "อยู่ระหว่างอุทธรณ์", tone: "violet" },
    rejected: { label: "ไม่ผ่านการพิจารณา", tone: "red" },
    removed: { label: "นำออกจากระบบ", tone: "muted" },
    accepted: { label: "รับคำอุทธรณ์", tone: "green" },
    need_more_info: { label: "ขอข้อมูลเพิ่มเติม", tone: "amber" },
  };
  const info = map[status ?? ""] ?? { label: status ?? "ไม่ทราบสถานะ", tone: "muted" };
  return <span className={`status-pill ${info.tone}`}>{info.label}</span>;
}

function PageTitle({ eyebrow, title, detail, action }: { eyebrow?: string; title: string; detail?: string; action?: ReactNode }) {
  return (
    <div className="page-title-row">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {detail && <p>{detail}</p>}
      </div>
      {action}
    </div>
  );
}

function EmptyState({ icon = faCircleCheck, title, detail }: { icon?: any; title: string; detail?: string }) {
  return <div className="empty-state"><div className="empty-icon"><Icon icon={icon} /></div><strong>{title}</strong>{detail && <p>{detail}</p>}</div>;
}

function Shell() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const refreshUser = useCallback(async () => {
    try {
      const result = await api<{ user: User | null }>("/api/auth/me");
      setUser(result.user);
    } catch {
      setUser(null);
    } finally {
      setAuthReady(true);
    }
  }, []);

  useEffect(() => { void refreshUser(); }, [refreshUser]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("login") === "success") {
      toast.success("เข้าสู่ระบบด้วย Google สำเร็จ");
      void refreshUser();
      navigate(location.pathname, { replace: true });
    }
    const authError = params.get("auth");
    if (authError) {
      toast.error(authError === "unverified" ? "บัญชี Google ยังไม่ได้ยืนยันอีเมล" : "ไม่สามารถเข้าสู่ระบบได้ กรุณาลองอีกครั้ง");
      navigate(location.pathname, { replace: true });
    }
  }, [location.pathname, location.search, navigate, refreshUser]);

  const logout = async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
      setUser(null);
      toast.success("ออกจากระบบแล้ว");
      navigate("/");
    } catch {
      toast.error("ไม่สามารถออกจากระบบได้");
    }
  };

  const navigation = [
    { to: "/", label: "หน้าแรก", icon: faHouse, end: true },
    { to: "/check", label: "ตรวจสอบข้อมูล", icon: faMagnifyingGlass },
    { to: "/report", label: "รายงานเหตุการณ์", icon: faPenToSquare },
    { to: "/database", label: "ฐานข้อมูลรายงาน", icon: faDatabase },
    { to: "/appeals", label: "ชี้แจง / อุทธรณ์", icon: faScaleBalanced },
    { to: "/knowledge", label: "ข่าวสารและความรู้", icon: faBookOpen },
  ];

  return (
    <div className="app-shell">
      <header className="topbar">
        <NavLink to="/" className="brand">
          <span className="brand-symbol" aria-hidden="true">C</span>
          <span><strong>CheckSure</strong><small>เช็กชัวร์ ก่อนซื้อ ก่อนขาย</small></span>
        </NavLink>
        <div className="topbar-right">
          <span className="topbar-tag">ศูนย์ตรวจสอบข้อมูลการซื้อขายออนไลน์</span>
          {user ? (
            <div className="user-menu">
              <button className="user-chip" onClick={() => navigate("/account")}>
                {user.avatar_url ? <img src={user.avatar_url} alt="" /> : <span className="avatar-fallback"><Icon icon={faUser} /></span>}
                <span className="user-chip-name">{user.display_name}</span>
                <Icon icon={faChevronDown} className="tiny-icon" />
              </button>
              <button className="icon-button logout-button" onClick={logout} aria-label="ออกจากระบบ" title="ออกจากระบบ"><Icon icon={faRightFromBracket} /></button>
            </div>
          ) : (
            <button className="button button-dark button-small" onClick={() => setLoginOpen(true)} disabled={!authReady}>
              <Icon icon={faGoogle} /> เข้าใช้งาน
            </button>
          )}
        </div>
      </header>

      <div className="layout-body">

        <main className="main-content">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/check" element={<CheckPage onLogin={() => setLoginOpen(true)} user={user} />} />
            <Route path="/report" element={<ReportPage user={user} onLogin={() => setLoginOpen(true)} />} />
            <Route path="/database" element={<DatabasePage />} />
            <Route path="/reports/:publicId" element={<ReportDetailPage />} />
            <Route path="/appeals" element={<AppealsPage user={user} onLogin={() => setLoginOpen(true)} />} />
            <Route path="/knowledge" element={<KnowledgePage />} />
            <Route path="/knowledge/:slug" element={<ArticlePage />} />
            <Route path="/account" element={<AccountPage user={user} onLogin={() => setLoginOpen(true)} />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/api-access" element={<ApiProgramPage user={user} onLogin={() => setLoginOpen(true)} />} />
            <Route path="/admin" element={<AdminPage user={user} />} />
            <Route path="*" element={<EmptyState title="ไม่พบหน้าที่ต้องการ" detail="ตรวจสอบ URL หรือกลับไปยังหน้าแรก" />} />
          </Routes>
          <footer className="site-footer">
            <span>© {new Date().getFullYear()} CheckSure</span>
            <span>เช็กข้อมูลอย่างรอบคอบ ใช้ข้อมูลอย่างเป็นธรรม</span>
            <a href="mailto:contact@checksure.example">ติดต่อทีมงาน</a>
          </footer>
        </main>
      </div>
      <nav className="app-bottom-nav" aria-label="เมนูหลัก">
        <NavLink to="/" end className={({ isActive }) => `bottom-nav-item ${isActive ? "active" : ""}`}><Icon icon={faHouse} /><span>หน้าหลัก</span></NavLink>
        <NavLink to="/check" className={({ isActive }) => `bottom-nav-item ${isActive ? "active" : ""}`}><Icon icon={faMagnifyingGlass} /><span>ตรวจสอบ</span></NavLink>
        <NavLink to="/report" className={({ isActive }) => `bottom-nav-item bottom-nav-action ${isActive ? "active" : ""}`}><Icon icon={faPenToSquare} /><span>รายงาน</span></NavLink>
        <NavLink to="/database" className={({ isActive }) => `bottom-nav-item ${isActive ? "active" : ""}`}><Icon icon={faDatabase} /><span>ฐานข้อมูล</span></NavLink>
        <NavLink to="/api-access" className={({ isActive }) => `bottom-nav-item ${isActive ? "active" : ""}`}><Icon icon={faCode} /><span>ขอใช้ API</span></NavLink>
      </nav>
      <GoogleLoginDialog open={loginOpen} onOpenChange={setLoginOpen} />
    </div>
  );
}

function HomePage() {
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [expandedAnnouncement, setExpandedAnnouncement] = useState<string | null>(null);
  const [stats, setStats] = useState<{ reports: number; sellers: number; buyers: number; latest: Report[] } | null>(null);
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  useEffect(() => { api<typeof stats>("/api/stats").then((value) => setStats(value)).catch(() => setStats({ reports: 0, sellers: 0, buyers: 0, latest: [] })); }, []);
  useEffect(() => { api<{ announcements: any[] }>("/api/announcements").then((value) => setAnnouncements(value.announcements)).catch(() => setAnnouncements([])); }, []);
  const submitSearch = (event: FormEvent) => {
    event.preventDefault();
    navigate(`/check?q=${encodeURIComponent(query)}`);
  };
  return (
    <div className="page-stack">
      {announcements.length > 0 && <section className="home-announcements" aria-label="ประกาศจาก CheckSure">
        <div className="home-announcements-heading"><span className="home-announcements-label"><Icon icon={faBullhorn}/> ประกาศจาก CheckSure</span><span>{announcements.length} รายการ</span></div>
        {announcements.map((item) => {
          let document: any = null;
          try { document = typeof item.body_json === "string" ? JSON.parse(item.body_json) : item.body_json; } catch { document = null; }
          const expanded = expandedAnnouncement === item.id;
          return <article className="home-announcement-item" key={item.id}>
            <button type="button" className="home-announcement-toggle" onClick={() => setExpandedAnnouncement(expanded ? null : item.id)}>
              <span><strong>{item.title}</strong>{item.summary && <small>{item.summary}</small>}</span>
              <Icon icon={expanded ? faChevronDown : faArrowRight}/>
            </button>
            {expanded && document && <div className="home-announcement-body"><RichTextViewer content={document}/></div>}
          </article>;
        })}
      </section>}
      <section className="home-intro">
        <div className="hero-copy">
          <div className="hero-kicker">CHECKSURE <span>/</span> ตรวจสอบก่อนทำธุรกรรม</div>
          <h1>เช็กให้ชัวร์<br /><span>ก่อนซื้อ ก่อนขาย</span></h1>
          <p>ตรวจสอบข้อมูลผู้ซื้อและผู้ขาย พร้อมรายงานเหตุการณ์ซื้อขายออนไลน์ เพื่อช่วยให้ทุกการตัดสินใจรอบคอบขึ้น</p>
          <form className="hero-search" onSubmit={submitSearch}>
            <Icon icon={faMagnifyingGlass} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ค้นหาเลขบัญชี เบอร์โทร ชื่อร้านค้า..." aria-label="ค้นหาข้อมูล" />
            <button type="submit" disabled={query.trim().length < 3}>ตรวจสอบ <Icon icon={faArrowRight} /></button>
          </form>
          <div className="hero-helper"><Icon icon={faCircleInfo} /> ค้นหาได้โดยไม่ต้องเข้าสู่ระบบ · ผลลัพธ์แสดงเฉพาะรายงานที่ผ่านการตรวจสอบ</div>
        </div>
      </section>

      <div className="section-heading"><div><div className="eyebrow">OVERVIEW</div><h2>ภาพรวมฐานข้อมูล</h2></div><span className="muted-text">นับเฉพาะรายงานที่ผ่านการตรวจสอบแล้ว</span></div>
      <div className="stats-grid">
        <StatCard icon={faDatabase} label="รายงานที่เผยแพร่" value={stats?.reports} tone="green" />
        <StatCard icon={faUsers} label="รายงานเกี่ยวกับผู้ขาย" value={stats?.sellers} tone="blue" />
        <StatCard icon={faUserCheck} label="รายงานเกี่ยวกับผู้ซื้อ" value={stats?.buyers} tone="amber" />
      </div>

      <div className="section-heading"><div><div className="eyebrow">LATEST REPORTS</div><h2>รายงานล่าสุด</h2></div><NavLink className="text-link" to="/database">ดูฐานข้อมูลทั้งหมด <Icon icon={faArrowRight} /></NavLink></div>
      <div className="panel report-list-panel">
        {stats?.latest?.length ? stats.latest.map((report) => <ReportListRow key={report.public_id} report={report} />) : <EmptyState title="ยังไม่มีรายงานที่เผยแพร่" detail="รายงานใหม่จะปรากฏหลังผ่านกระบวนการตรวจสอบ" />}
      </div>

      <div className="section-heading"><div><div className="eyebrow">HOW IT WORKS</div><h2>ใช้งาน CheckSure อย่างไร</h2></div></div>
      <div className="steps-grid">
        <StepCard number="01" icon={faMagnifyingGlass} title="ตรวจสอบก่อน" detail="ค้นหาข้อมูลผู้ซื้อหรือผู้ขายก่อนเริ่มทำธุรกรรม" />
        <StepCard number="02" icon={faCircleCheck} title="ส่งรายงานเมื่อพบปัญหา" detail="แนบรายละเอียดและหลักฐานเพื่อให้ทีมงานพิจารณา" />
        <StepCard number="03" icon={faShieldHalved} title="เผยแพร่อย่างเป็นธรรม" detail="ข้อมูลจะแสดงต่อสาธารณะหลังผ่านการกลั่นกรองเท่านั้น" />
      </div>
      <div className="notice-box"><Icon icon={faTriangleExclamation} /><div><strong>ข้อควรทราบเกี่ยวกับผลการค้นหา</strong><p>การไม่พบรายงานไม่ได้ยืนยันว่าบุคคลหรือร้านค้านั้นปลอดภัย และรายงานที่เผยแพร่เป็นข้อมูลประกอบการตัดสินใจ ไม่ใช่คำตัดสินทางกฎหมาย</p></div></div>
    </div>
  );
}

function StatCard({ icon, label, value, tone }: { icon: any; label: string; value?: number; tone: string }) {
  return <div className="stat-card"><div className={`stat-icon ${tone}`}><Icon icon={icon} /></div><div><div className="stat-label">{label}</div><div className="stat-value">{value === undefined ? "—" : value.toLocaleString("th-TH")}</div></div></div>;
}

function StepCard({ number, icon, title, detail }: { number: string; icon: any; title: string; detail: string }) {
  return <div className="step-card"><div className="step-top"><span>{number}</span><Icon icon={icon} /></div><strong>{title}</strong><p>{detail}</p></div>;
}

function ReportListRow({ report }: { report: Report }) {
  const navigate = useNavigate();
  return <button type="button" className="report-row report-row-button" onClick={() => navigate(`/reports/${report.public_id}`)}><div className="report-type-icon"><Icon icon={report.subject_role === "seller" ? faUsers : faUserCheck} /></div><div className="report-row-main"><div className="report-row-title"><strong>{report.masked_value ?? "ข้อมูลถูกปกปิด"}</strong><span className="report-id">{report.public_id}</span></div><p>{report.category}</p><small>{report.public_summary || "รายงานผ่านการตรวจสอบแล้ว"}</small></div><div className="report-row-meta"><StatusPill status="published" /><small>{new Date(report.created_at).toLocaleDateString("th-TH")}</small></div></button>;
}

function ReportDetailPage() {
  const { publicId = "" } = useParams();
  const [detail, setDetail] = useState<any>(null);
  const [notFound, setNotFound] = useState(false);
  useEffect(() => {
    api<{ report: any; relatedPublishedReports: number }>(`/api/reports/${encodeURIComponent(publicId)}`)
      .then((result) => setDetail(result)).catch(() => setNotFound(true));
  }, [publicId]);
  return <div className="page-stack"><NavLink to="/database" className="back-link">← กลับไปฐานข้อมูลรายงาน</NavLink>{detail ? <div className="panel report-detail-panel"><div className="report-detail-top"><div><span className="eyebrow">PUBLISHED REPORT</span><h1>{detail.report.public_id}</h1><p>รายงานที่ผ่านการตรวจสอบและอนุญาตให้เผยแพร่</p></div><StatusPill status="published" /></div><div className="detail-facts"><div><span>ประเภทผู้ถูกรายงาน</span><strong>{detail.report.subject_role === "seller" ? "ผู้ขาย" : "ผู้ซื้อ"}</strong></div><div><span>ข้อมูลที่ค้นพบ</span><strong>{detail.report.masked_value || "ปกปิดข้อมูล"}</strong></div><div><span>หมวดหมู่เหตุการณ์</span><strong>{detail.report.category}</strong></div><div><span>วันที่รับรายงาน</span><strong>{new Date(detail.report.created_at).toLocaleDateString("th-TH")}</strong></div><div><span>จำนวนรายงานที่เผยแพร่ตรงกัน</span><strong>{detail.relatedPublishedReports}</strong></div><div><span>มูลค่าความเสียหายที่แจ้ง</span><strong>{detail.report.loss_amount ? `${Number(detail.report.loss_amount).toLocaleString("th-TH")} บาท` : "ไม่ได้ระบุ"}</strong></div></div><div className="public-summary"><h2>สรุปข้อมูลที่ผ่านการตรวจสอบ</h2><p>{detail.report.public_summary}</p></div><div className="notice-box"><Icon icon={faCircleInfo} /><div><strong>ข้อมูลนี้เป็นข้อมูลประกอบการตัดสินใจ</strong><p>รายงานไม่ใช่คำตัดสินทางกฎหมาย ผู้เกี่ยวข้องสามารถยื่นคำชี้แจงหรืออุทธรณ์เพื่อขอทบทวนได้</p></div></div><div className="detail-actions"><NavLink to="/appeals" className="button button-outline">ชี้แจง / อุทธรณ์</NavLink><NavLink to="/check" className="button button-primary">ตรวจสอบข้อมูลอื่น <Icon icon={faArrowRight} /></NavLink></div></div> : notFound ? <EmptyState title="ไม่พบรายงานนี้" detail="รายงานอาจยังไม่ผ่านการตรวจสอบ ถูกนำออก หรือไม่มีอยู่ในฐานข้อมูลสาธารณะ" /> : <div className="loading-state"><span className="spinner" /> กำลังโหลดรายงาน</div>}</div>;
}

function CheckPage({ onLogin, user }: { onLogin: () => void; user: User | null }) {
  const [query, setQuery] = useState(new URLSearchParams(window.location.search).get("q") ?? "");
  const [results, setResults] = useState<Report[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const search = async (event?: FormEvent) => {
    event?.preventDefault();
    if (query.trim().length < 3) { toast.error("กรุณากรอกข้อมูลอย่างน้อย 3 ตัวอักษร"); return; }
    setLoading(true); setSearched(true);
    try {
      const data = await api<{ results: Report[] }>(`/api/reports/search?q=${encodeURIComponent(query.trim())}`);
      setResults(data.results);
    } catch (error) { toast.error(error instanceof Error ? error.message : "ค้นหาไม่สำเร็จ"); setResults([]); }
    finally { setLoading(false); }
  };
  useEffect(() => { if (new URLSearchParams(window.location.search).get("q")) void search(); }, []);
  return (
    <div className="page-stack">
      <PageTitle eyebrow="CHECK INFORMATION" title="ตรวจสอบข้อมูล" detail="ค้นหาข้อมูลที่เกี่ยวข้องกับรายงานที่ผ่านการตรวจสอบแล้ว" />
      <div className="search-panel panel">
        <form className="search-form" onSubmit={search}>
          <div className="search-input-wrap"><Icon icon={faMagnifyingGlass} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="เลขบัญชี เบอร์โทร ชื่อร้านค้า หรือ URL" aria-label="ข้อมูลสำหรับค้นหา" /></div>
          <button type="submit" className="button button-primary" disabled={loading}>{loading ? <span className="spinner" /> : <Icon icon={faMagnifyingGlass} />} ตรวจสอบข้อมูล</button>
        </form>
        <div className="search-hints"><span>ตัวอย่างประเภทข้อมูล</span><span>เลขบัญชีธนาคาร</span><span>เบอร์โทรศัพท์</span><span>ชื่อร้านค้า</span><span>Facebook / Instagram / TikTok</span></div>
      </div>
      {searched && !loading && results?.length === 0 && <div className="result-banner neutral"><Icon icon={faCircleInfo} /><div><strong>ไม่พบรายงานที่เผยแพร่ตรงกับข้อมูลนี้</strong><p>ไม่ได้หมายความว่าข้อมูลนี้ปลอดภัยหรือไม่เคยมีปัญหา รายงานที่อยู่ระหว่างตรวจสอบจะไม่แสดงต่อสาธารณะ</p></div></div>}
      {results && results.length > 0 && <div className="results-section"><div className="section-heading"><div><div className="eyebrow">SEARCH RESULTS</div><h2>พบ {results.length} รายการที่เผยแพร่</h2></div></div><div className="panel report-list-panel">{results.map((item) => <ReportListRow key={item.public_id} report={item} />)}</div></div>}
      <div className="notice-box"><Icon icon={faLock} /><div><strong>การปกป้องข้อมูลส่วนบุคคล</strong><p>CheckSure ใช้การค้นหาแบบจับคู่ข้อมูล และแสดงข้อมูลส่วนบุคคลในรูปแบบปกปิดบางส่วน ไม่เปิดเผยหลักฐานดิบต่อสาธารณะ</p></div></div>
    </div>
  );
}

function LoginGate({ onLogin, title, detail }: { onLogin: () => void; title: string; detail: string }) {
  return <div className="gate-card panel"><div className="gate-icon"><Icon icon={faLock} /></div><h2>{title}</h2><p>{detail}</p><button className="button button-dark" onClick={onLogin}><Icon icon={faGoogle} /> เข้าใช้งานด้วย Google</button><small>รองรับเฉพาะบัญชี Google เท่านั้น</small></div>;
}

function ReportPage({ user, onLogin }: { user: User | null; onLogin: () => void }) {
  const [form, setForm] = useState({
    subjectRole: "seller",
    category: "ไม่ส่งสินค้า / ไม่ชำระเงิน",
    subjectType: "bank_account",
    subjectValue: "",
    description: "",
    lossAmount: "",
    occurredOn: "",
    platform: "",
    orderNumber: "",
    productName: "",
    productDescription: "",
    listingUrl: "",
    contactChannel: "",
    contactName: "",
    paymentMethod: "",
    bankName: "",
    transferDate: "",
    shippingCompany: "",
    trackingNumber: "",
    contactAttempts: "",
    responseSummary: "",
    policeReportNumber: "",
    additionalNotes: "",
  });
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const set = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const addFiles = (selected: FileList | null) => {
    if (!selected) return;
    const next = Array.from(selected);
    const accepted: File[] = [];
    for (const file of next) {
      if (!["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(file.type)) {
        toast.error("ไฟล์ " + file.name + " ไม่รองรับ");
        continue;
      }
      if (file.size > 8 * 1024 * 1024) {
        toast.error("ไฟล์ " + file.name + " มีขนาดเกิน 8 MB");
        continue;
      }
      accepted.push(file);
    }
    setFiles((current) => [...current, ...accepted].slice(0, 6));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) { onLogin(); return; }
    if (files.length > 6) { toast.error("แนบหลักฐานได้ไม่เกิน 6 ไฟล์"); return; }
    setSubmitting(true);
    try {
      const result = await api<{ publicId: string; message: string }>("/api/reports", {
        method: "POST",
        body: JSON.stringify({
          subjectRole: form.subjectRole,
          category: form.category,
          subjectType: form.subjectType,
          subjectValue: form.subjectValue,
          description: form.description,
          lossAmount: form.lossAmount ? Number(form.lossAmount) : null,
          occurredOn: form.occurredOn || null,
          additionalDetails: {
            platform: form.platform,
            orderNumber: form.orderNumber,
            productName: form.productName,
            productDescription: form.productDescription,
            listingUrl: form.listingUrl,
            contactChannel: form.contactChannel,
            contactName: form.contactName,
            paymentMethod: form.paymentMethod,
            bankName: form.bankName,
            transferDate: form.transferDate,
            shippingCompany: form.shippingCompany,
            trackingNumber: form.trackingNumber,
            contactAttempts: form.contactAttempts,
            responseSummary: form.responseSummary,
            policeReportNumber: form.policeReportNumber,
            additionalNotes: form.additionalNotes,
          },
        }),
      });
      let uploaded = 0;
      for (const file of files) {
        const data = new FormData();
        data.append("file", file);
        await api("/api/reports/" + result.publicId + "/evidence", { method: "POST", body: data });
        uploaded += 1;
      }
      toast.success("ส่งรายงาน " + result.publicId + " พร้อมหลักฐาน " + uploaded + " ไฟล์แล้ว");
      setForm({
        subjectRole: "seller", category: "ไม่ส่งสินค้า / ไม่ชำระเงิน", subjectType: "bank_account",
        subjectValue: "", description: "", lossAmount: "", occurredOn: "", platform: "", orderNumber: "",
        productName: "", productDescription: "", listingUrl: "", contactChannel: "", contactName: "",
        paymentMethod: "", bankName: "", transferDate: "", shippingCompany: "", trackingNumber: "",
        contactAttempts: "", responseSummary: "", policeReportNumber: "", additionalNotes: "",
      });
      setFiles([]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งรายงานไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  };

  if (!user) return <div className="page-stack"><PageTitle eyebrow="SUBMIT A REPORT" title="รายงานเหตุการณ์" detail="ช่วยให้ชุมชนซื้อขายออนไลน์มีข้อมูลประกอบการตัดสินใจ" /><LoginGate onLogin={onLogin} title="เข้าสู่ระบบก่อนส่งรายงาน" detail="ใช้บัญชี Google เพื่อส่งรายงาน แนบหลักฐาน และติดตามผลการตรวจสอบ" /></div>;

  return (
    <div className="page-stack">
      <PageTitle eyebrow="SUBMIT A REPORT" title="รายงานเหตุการณ์" detail="กรอกรายละเอียดตามข้อเท็จจริงเพื่อช่วยให้ทีมงานตรวจสอบได้ครบถ้วน" />
      <div className="form-layout report-form-layout">
        <form className="panel form-panel report-form" onSubmit={submit}>
          <div className="form-section-title"><span className="form-step">01</span><div><strong>ฝ่ายที่เกี่ยวข้อง</strong><p>ระบุว่ารายงานนี้เกี่ยวกับผู้ซื้อหรือผู้ขาย</p></div></div>
          <div className="choice-grid">
            <button type="button" onClick={() => set("subjectRole", "seller")} className={"choice-card " + (form.subjectRole === "seller" ? "selected" : "")}><Icon icon={faUsers} /><strong>ผู้ขาย</strong><span>ร้านค้า / ผู้จำหน่ายสินค้า</span></button>
            <button type="button" onClick={() => set("subjectRole", "buyer")} className={"choice-card " + (form.subjectRole === "buyer" ? "selected" : "")}><Icon icon={faUserCheck} /><strong>ผู้ซื้อ</strong><span>ลูกค้า / ผู้สั่งซื้อสินค้า</span></button>
          </div>

          <div className="form-section-title"><span className="form-step">02</span><div><strong>ข้อมูลที่ต้องการให้ตรวจสอบ</strong><p>เลือกข้อมูลหลักที่ใช้ระบุตัวตนเป้าหมาย</p></div></div>
          <div className="field-grid">
            <label className="field"><span>ประเภทข้อมูล <b>*</b></span><select value={form.subjectType} onChange={(event) => set("subjectType", event.target.value)}><option value="bank_account">เลขบัญชีธนาคาร</option><option value="phone">เบอร์โทรศัพท์</option><option value="promptpay">หมายเลขพร้อมเพย์</option><option value="seller_name">ชื่อบุคคล / ชื่อร้านค้า</option><option value="social_url">Facebook / Instagram / TikTok URL</option><option value="website">เว็บไซต์</option><option value="other">อื่น ๆ</option></select></label>
            <label className="field"><span>ข้อมูลสำหรับตรวจสอบ <b>*</b></span><input value={form.subjectValue} onChange={(event) => set("subjectValue", event.target.value)} required minLength={3} maxLength={180} placeholder="เลขบัญชี เบอร์โทร หรือชื่อร้านค้า" /></label>
            <label className="field full"><span>ลักษณะเหตุการณ์ <b>*</b></span><select value={form.category} onChange={(event) => set("category", event.target.value)}><option>ไม่ส่งสินค้า / ไม่ชำระเงิน</option><option>ส่งสินค้าไม่ตรงปก</option><option>สินค้าปลอม / ไม่ตรงรายละเอียด</option><option>ปลอมสลิป / แจ้งโอนเท็จ</option><option>เรียกเก็บเงินเพิ่ม / หลอกโอนซ้ำ</option><option>ปิดร้าน / ติดต่อไม่ได้</option><option>ข่มขู่ / กลั่นแกล้ง</option><option>แอบอ้างตัวตน / ใช้บัญชีผู้อื่น</option><option>หลอกให้ลงทุน / รับสมัครงาน</option><option>อื่น ๆ</option></select></label>
          </div>

          <div className="form-section-title"><span className="form-step">03</span><div><strong>รายละเอียดธุรกรรม</strong><p>ข้อมูลประกอบช่วยให้ทีมงานเชื่อมโยงเหตุการณ์และหลักฐานได้ง่ายขึ้น</p></div></div>
          <div className="field-grid">
            <label className="field"><span>แพลตฟอร์มที่เกิดเหตุ</span><select value={form.platform} onChange={(event) => set("platform", event.target.value)}><option value="">ไม่ได้ระบุ</option><option>Facebook</option><option>LINE</option><option>Instagram</option><option>TikTok</option><option>Shopee</option><option>Lazada</option><option>เว็บไซต์ร้านค้า</option><option>Marketplace อื่น ๆ</option><option>นอกแพลตฟอร์ม</option></select></label>
            <label className="field"><span>เลขคำสั่งซื้อ / เลขอ้างอิง</span><input value={form.orderNumber} onChange={(event) => set("orderNumber", event.target.value)} maxLength={120} placeholder="ถ้ามี" /></label>
            <label className="field"><span>ชื่อสินค้า / บริการ</span><input value={form.productName} onChange={(event) => set("productName", event.target.value)} maxLength={180} placeholder="ชื่อสินค้าหรือบริการ" /></label>
            <label className="field"><span>ลิงก์ประกาศขาย / โปรไฟล์</span><input type="url" value={form.listingUrl} onChange={(event) => set("listingUrl", event.target.value)} maxLength={500} placeholder="https://..." /></label>
            <label className="field"><span>ช่องทางติดต่อ</span><input value={form.contactChannel} onChange={(event) => set("contactChannel", event.target.value)} maxLength={100} placeholder="เช่น LINE ID / Facebook" /></label>
            <label className="field"><span>ชื่อที่ใช้ติดต่อ (ถ้าทราบ)</span><input value={form.contactName} onChange={(event) => set("contactName", event.target.value)} maxLength={120} /></label>
            <label className="field full"><span>รายละเอียดสินค้า / ข้อตกลง</span><textarea rows={3} value={form.productDescription} onChange={(event) => set("productDescription", event.target.value)} maxLength={1200} placeholder="รายละเอียดที่ตกลง ราคา เงื่อนไขการจัดส่ง หรือข้อความโฆษณาที่เกี่ยวข้อง" /></label>
          </div>

          <div className="form-section-title"><span className="form-step">04</span><div><strong>การชำระเงินและความเสียหาย</strong><p>ระบุเฉพาะข้อมูลที่เกี่ยวข้องและตรวจสอบได้</p></div></div>
          <div className="field-grid">
            <label className="field"><span>วิธีชำระเงิน</span><select value={form.paymentMethod} onChange={(event) => set("paymentMethod", event.target.value)}><option value="">ไม่ได้ระบุ</option><option>โอนผ่านธนาคาร</option><option>พร้อมเพย์</option><option>บัตรเครดิต / เดบิต</option><option>กระเป๋าเงินอิเล็กทรอนิกส์</option><option>เก็บเงินปลายทาง</option><option>เงินสด</option><option>อื่น ๆ</option></select></label>
            <label className="field"><span>ธนาคาร / ผู้ให้บริการ (ถ้ามี)</span><input value={form.bankName} onChange={(event) => set("bankName", event.target.value)} maxLength={120} /></label>
            <label className="field"><span>มูลค่าความเสียหาย (บาท)</span><input type="number" min="0" max="100000000" value={form.lossAmount} onChange={(event) => set("lossAmount", event.target.value)} placeholder="เช่น 1500" /></label>
            <label className="field"><span>วันที่โอน / ชำระเงิน</span><input type="date" value={form.transferDate} onChange={(event) => set("transferDate", event.target.value)} /></label>
            <label className="field"><span>วันที่เกิดเหตุ</span><input type="date" value={form.occurredOn} onChange={(event) => set("occurredOn", event.target.value)} /></label>
          </div>

          <div className="form-section-title"><span className="form-step">05</span><div><strong>การจัดส่งและการติดตาม</strong><p>กรอกเมื่อเหตุการณ์เกี่ยวข้องกับการส่งสินค้า</p></div></div>
          <div className="field-grid">
            <label className="field"><span>บริษัทขนส่ง</span><input value={form.shippingCompany} onChange={(event) => set("shippingCompany", event.target.value)} maxLength={100} placeholder="เช่น ไปรษณีย์ไทย / Kerry" /></label>
            <label className="field"><span>เลขพัสดุ</span><input value={form.trackingNumber} onChange={(event) => set("trackingNumber", event.target.value)} maxLength={120} /></label>
            <label className="field full"><span>ความพยายามในการติดต่อ</span><textarea rows={3} value={form.contactAttempts} onChange={(event) => set("contactAttempts", event.target.value)} maxLength={2000} placeholder="ติดต่อผ่านช่องทางใด เมื่อใด และได้รับการตอบกลับอย่างไร" /></label>
            <label className="field full"><span>ผลที่เกิดขึ้น / คำตอบจากอีกฝ่าย</span><textarea rows={3} value={form.responseSummary} onChange={(event) => set("responseSummary", event.target.value)} maxLength={2000} /></label>
          </div>

          <div className="form-section-title"><span className="form-step">06</span><div><strong>หลักฐานและเอกสารประกอบ</strong><p>เพิ่มภาพหน้าจอ แชต สลิป เอกสาร หรือ PDF ได้สูงสุด 6 ไฟล์ (ไม่เกิน 8 MB ต่อไฟล์)</p></div></div>
          <div className="upload-zone report-upload-zone">
            <input type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(event) => { addFiles(event.target.files); event.target.value = ""; }} />
            <span className="upload-icon"><Icon icon={faCloudArrowUp} /></span>
            <strong>เลือกไฟล์หลักฐาน</strong>
            <small>JPG, PNG, WebP หรือ PDF · รวมไม่เกิน 6 ไฟล์</small>
          </div>
          {files.length > 0 && <div className="report-file-list">{files.map((file, index) => <div className="report-file-row" key={file.name + file.size + index}><Icon icon={faFileLines}/><span>{file.name}<small>{(file.size / 1024 / 1024).toFixed(2)} MB</small></span><button type="button" className="icon-button" aria-label="นำไฟล์ออก" onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}><Icon icon={faXmark}/></button></div>)}</div>}

          <div className="form-section-title"><span className="form-step">07</span><div><strong>ข้อมูลเพิ่มเติม</strong><p>เลขบันทึกประจำวันหรือข้อมูลอื่นที่ช่วยยืนยันลำดับเหตุการณ์</p></div></div>
          <div className="field-grid">
            <label className="field"><span>เลขรับแจ้ง / เลขบันทึกประจำวัน</span><input value={form.policeReportNumber} onChange={(event) => set("policeReportNumber", event.target.value)} maxLength={100} /></label>
            <label className="field"><span>ข้อมูลอื่น ๆ</span><input value={form.additionalNotes} onChange={(event) => set("additionalNotes", event.target.value)} maxLength={2000} /></label>
            <label className="field full"><span>คำอธิบายเหตุการณ์โดยละเอียด <b>*</b></span><textarea rows={7} value={form.description} onChange={(event) => set("description", event.target.value)} minLength={30} maxLength={5000} required placeholder="เรียงลำดับเหตุการณ์ตั้งแต่เริ่มติดต่อ ตกลงซื้อขาย ชำระเงิน จนเกิดปัญหา (อย่างน้อย 30 ตัวอักษร)" /><small className="field-hint">{form.description.length}/5,000 ตัวอักษร · ข้อมูลนี้เป็นความลับระหว่างการตรวจสอบ</small></label>
          </div>
          <div className="consent-note"><Icon icon={faCircleInfo} /><span>รายงานจะไม่ถูกเผยแพร่ทันที ทีมงานตรวจสอบข้อเท็จจริงและปกปิดข้อมูลส่วนบุคคลก่อนพิจารณา การส่งรายงานโดยเจตนาให้ข้อมูลเท็จอาจสร้างความเสียหายแก่ผู้อื่น</span></div>
          <button className="button button-primary submit-button" type="submit" disabled={submitting}>{submitting ? <span className="spinner" /> : <Icon icon={faPaperPlane} />} ส่งรายงานเพื่อให้ตรวจสอบ</button>
        </form>
        <aside className="form-aside">
          <div className="aside-card"><Icon icon={faShieldHalved} /><strong>หลักฐานของคุณเป็นส่วนตัว</strong><p>ไฟล์หลักฐานอยู่ในพื้นที่จัดเก็บแบบ private และแอดมินที่ได้รับสิทธิ์เท่านั้นจึงเปิดดูได้</p></div>
          <div className="aside-card"><Icon icon={faScaleBalanced} /><strong>รายงานอย่างเป็นธรรม</strong><p>กรุณารายงานเฉพาะเหตุการณ์ที่เกิดขึ้นจริง แยกข้อเท็จจริงจากความเห็น และหลีกเลี่ยงการเผยแพร่ข้อมูลส่วนตัวที่ไม่จำเป็น</p></div>
          <div className="aside-card"><Icon icon={faClock} /><strong>ขั้นตอนการตรวจสอบ</strong><p>หลังส่งรายงาน สถานะจะเป็น “รอตรวจสอบ” และคุณจะได้รับแจ้งเมื่อทีมงานพิจารณาแล้ว</p></div>
        </aside>
      </div>
    </div>
  );
}

function DatabasePage() {
  const [reports, setReports] = useState<Report[]>([]);
  const [role, setRole] = useState("all");
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try { const result = await api<{ reports: Report[] }>(`/api/reports?limit=50${role === "all" ? "" : `&role=${role}`}`); setReports(result.reports); }
    catch (error) { toast.error(error instanceof Error ? error.message : "โหลดข้อมูลไม่สำเร็จ"); }
    finally { setLoading(false); }
  }, [role]);
  useEffect(() => { void load(); }, [load]);
  return (
    <div className="page-stack">
      <PageTitle eyebrow="REPORT DATABASE" title="ฐานข้อมูลรายงาน" detail="รายการเหตุการณ์ที่ผ่านการตรวจสอบและได้รับอนุญาตให้เผยแพร่" />
      <div className="toolbar-panel panel">
        <div className="filter-label"><Icon icon={faFilter} /><span>ตัวกรอง</span></div>
        <div className="segmented-control" role="group" aria-label="กรองตามประเภทผู้ถูกรายงาน">
          <button type="button" aria-pressed={role === "all"} className={role === "all" ? "selected" : ""} onClick={() => setRole("all")}>ทั้งหมด</button>
          <button type="button" aria-pressed={role === "seller"} className={role === "seller" ? "selected" : ""} onClick={() => setRole("seller")}>ผู้ขาย</button>
          <button type="button" aria-pressed={role === "buyer"} className={role === "buyer" ? "selected" : ""} onClick={() => setRole("buyer")}>ผู้ซื้อ</button>
        </div>
        <span className="muted-text filter-sort"><Icon icon={faClock}/> เรียงตามวันที่ล่าสุด</span>
      </div>
      <div className="panel report-list-panel">{loading ? <div className="loading-state"><span className="spinner" /> กำลังโหลดข้อมูล</div> : reports.length ? reports.map((report) => <ReportListRow key={report.public_id} report={report} />) : <EmptyState title="ยังไม่มีข้อมูลในหมวดนี้" detail="รายงานจะแสดงหลังผ่านการตรวจสอบแล้ว" />}</div>
      <div className="notice-box"><Icon icon={faCircleInfo} /><div><strong>ความหมายของฐานข้อมูลนี้</strong><p>รายการในหน้านี้เป็นรายงานที่ผ่านการพิจารณาให้เผยแพร่ ไม่ใช่คำวินิจฉัยว่าบุคคลใดมีความผิด และผู้ถูกรายงานสามารถยื่นคำชี้แจงหรืออุทธรณ์ได้</p></div></div>
    </div>
  );
}

function AppealsPage({ user, onLogin }: { user: User | null; onLogin: () => void }) {
  const [publicId, setPublicId] = useState("");
  const [explanation, setExplanation] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!user) { onLogin(); return; }
    setBusy(true);
    try {
      const result = await api<{ publicId: string }>(`/api/reports/${encodeURIComponent(publicId.trim())}/appeals`, { method: "POST", body: JSON.stringify({ explanation }) });
      toast.success(`ส่งคำอุทธรณ์ ${result.publicId} แล้ว`); setPublicId(""); setExplanation("");
    } catch (error) { toast.error(error instanceof Error ? error.message : "ส่งคำอุทธรณ์ไม่สำเร็จ"); }
    finally { setBusy(false); }
  };
  return (
    <div className="page-stack">
      <PageTitle eyebrow="RESPONSE & APPEAL" title="ชี้แจง / อุทธรณ์" detail="ช่องทางให้ผู้เกี่ยวข้องชี้แจงข้อมูลหรือขอทบทวนรายงาน" />
      {!user ? <LoginGate onLogin={onLogin} title="เข้าสู่ระบบเพื่อยื่นคำชี้แจง" detail="ใช้บัญชี Google เพื่อยื่นอุทธรณ์และติดตามผลการพิจารณา" /> : (
        <div className="form-layout">
          <form className="panel form-panel" onSubmit={submit}>
            <div className="form-section-title"><span className="form-step">01</span><div><strong>ระบุหมายเลขรายงาน</strong><p>กรอกหมายเลขรายงานที่ต้องการชี้แจง เช่น CS-20261129-ABC123</p></div></div>
            <label className="field"><span>หมายเลขรายงาน <b>*</b></span><input required value={publicId} onChange={(event) => setPublicId(event.target.value.toUpperCase())} placeholder="CS-YYYYMMDD-XXXXXX" /></label>
            <div className="form-section-title"><span className="form-step">02</span><div><strong>รายละเอียดคำชี้แจง</strong><p>อธิบายข้อเท็จจริงและเหตุผลที่ต้องการให้ทบทวน</p></div></div>
            <label className="field"><span>คำชี้แจง <b>*</b></span><textarea rows={7} required minLength={30} maxLength={5000} value={explanation} onChange={(event) => setExplanation(event.target.value)} placeholder="โปรดอธิบายข้อเท็จจริง พร้อมระบุข้อมูลที่ต้องการให้ทีมงานทบทวน" /><small className="field-hint">{explanation.length}/5,000 ตัวอักษร · คำชี้แจงจะถูกเก็บเป็นความลับ</small></label>
            <div className="consent-note"><Icon icon={faCircleInfo} /><span>เมื่อมีคำอุทธรณ์ รายงานที่เกี่ยวข้องจะถูกซ่อนชั่วคราวระหว่างการตรวจสอบ เพื่อรักษาความเป็นธรรมให้ทุกฝ่าย</span></div>
            <button className="button button-primary submit-button" disabled={busy || publicId.trim().length < 5 || explanation.trim().length < 30}>{busy ? <span className="spinner" /> : <Icon icon={faPaperPlane} />} ส่งคำอุทธรณ์</button>
          </form>
          <aside className="form-aside"><div className="aside-card"><Icon icon={faScaleBalanced} /><strong>สิทธิในการชี้แจง</strong><p>ผู้ที่เกี่ยวข้องสามารถชี้แจงข้อเท็จจริงและส่งหลักฐานประกอบการพิจารณาได้</p></div><div className="aside-card"><Icon icon={faClock} /><strong>ตรวจสอบอย่างเป็นกลาง</strong><p>ทีมงานจะตรวจสอบข้อมูลทั้งสองฝ่ายก่อนสรุปผลและปรับปรุงสถานะรายงาน</p></div></aside>
        </div>
      )}
    </div>
  );
}

interface Article { slug: string; title: string; summary: string; category: string; published_at: string }
function KnowledgePage() {
  const [articles, setArticles] = useState<Article[]>([]);
  useEffect(() => { api<{ articles: Article[] }>("/api/knowledge").then((result) => setArticles(result.articles)).catch(() => setArticles([])); }, []);
  return <div className="page-stack"><PageTitle eyebrow="KNOWLEDGE CENTER" title="ข่าวสารและความรู้" detail="แนวทางป้องกันภัยและรับมือปัญหาการซื้อขายออนไลน์" /><div className="article-grid">{articles.map((article, index) => <NavLink to={`/knowledge/${article.slug}`} className="article-card panel" key={article.slug}><div className={`article-art art-${index % 3}`}><Icon icon={index % 3 === 0 ? faShieldHalved : index % 3 === 1 ? faFileLines : faTriangleExclamation} /></div><div className="article-content"><span className="article-category">{article.category}</span><h3>{article.title}</h3><p>{article.summary}</p><span className="text-link">อ่านเพิ่มเติม <Icon icon={faArrowRight} /></span></div></NavLink>)}</div>{articles.length === 0 && <EmptyState icon={faBookOpen} title="ยังไม่มีบทความ" detail="บทความความรู้จะปรากฏที่นี่เมื่อผู้ดูแลเผยแพร่" />}</div>;
}

function ArticlePage() {
  const { slug = "" } = useParams();
  const [article, setArticle] = useState<any>(null);
  useEffect(() => { api<{ article: any }>("/api/knowledge/" + encodeURIComponent(slug)).then((result) => setArticle(result.article)).catch(() => setArticle(null)); }, [slug]);
  const document = (() => {
    if (!article?.body_json) return null;
    try { return typeof article.body_json === "string" ? JSON.parse(article.body_json) : article.body_json; }
    catch { return null; }
  })();
  return <div className="page-stack">
    <NavLink to="/knowledge" className="back-link">← กลับไปหน้าความรู้</NavLink>
    {article ? <article className="panel article-detail">
      <span className="article-category">{article.category}</span>
      <h1>{article.title}</h1>
      <p className="article-lead">{article.summary}</p>
      {document ? <RichTextViewer content={document}/> : <div className="article-body">{String(article.body_markdown ?? "").split("\n\n").map((paragraph: string, index: number) => <p key={index}>{paragraph}</p>)}</div>}
    </article> : <EmptyState icon={faBookOpen} title="ไม่พบบทความ"/>}
  </div>;
}

function AccountPage({ user, onLogin }: { user: User | null; onLogin: () => void }) {
  const [reports, setReports] = useState<any[]>([]);
  const [appeals, setAppeals] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [showAlertForm, setShowAlertForm] = useState(false);
  const [alertType, setAlertType] = useState("bank_account");
  const [alertValue, setAlertValue] = useState("");
  const load = useCallback(async () => {
    if (!user) return;
    try {
      const [r, a, w] = await Promise.all([
        api<{ reports: any[] }>("/api/me/reports"), api<{ appeals: any[] }>("/api/me/appeals"), api<{ alerts: any[] }>("/api/me/alerts"),
      ]);
      setReports(r.reports); setAppeals(a.appeals); setAlerts(w.alerts);
    } catch (error) { toast.error(error instanceof Error ? error.message : "โหลดข้อมูลบัญชีไม่สำเร็จ"); }
  }, [user]);
  useEffect(() => { void load(); }, [load]);
  const saveAlert = async (event: FormEvent) => {
    event.preventDefault();
    try { await api("/api/me/alerts", { method: "POST", body: JSON.stringify({ subjectType: alertType, subjectValue: alertValue }) }); toast.success("บันทึกข้อมูลสำหรับติดตามแล้ว"); setAlertValue(""); setShowAlertForm(false); void load(); }
    catch (error) { toast.error(error instanceof Error ? error.message : "บันทึกไม่สำเร็จ"); }
  };
  const removeAlert = async (id: string) => {
    try { await api(`/api/me/alerts/${id}`, { method: "DELETE" }); toast.success("ลบการติดตามแล้ว"); void load(); }
    catch { toast.error("ไม่สามารถลบข้อมูลได้"); }
  };
  if (!user) return <div className="page-stack"><PageTitle eyebrow="MY ACCOUNT" title="บัญชีของฉัน" detail="จัดการข้อมูลและติดตามสถานะการใช้งาน" /><LoginGate onLogin={onLogin} title="เข้าสู่ระบบเพื่อดูบัญชีของคุณ" detail="ดูประวัติรายงาน คำอุทธรณ์ และข้อมูลที่บันทึกเพื่อติดตาม" /></div>;
  return (
    <div className="page-stack">
      <PageTitle eyebrow="MY ACCOUNT" title="บัญชีของฉัน" detail="จัดการข้อมูลและติดตามสถานะการใช้งาน" />
      <div className="profile-panel panel"><div className="profile-avatar">{user.avatar_url ? <img src={user.avatar_url} alt="" /> : <Icon icon={faUser} />}</div><div className="profile-details"><strong>{user.display_name}</strong><span>{user.email}</span><small><Icon icon={faCircleCheck} /> ยืนยันตัวตนผ่าน Google แล้ว</small></div><span className="verified-label">Google account</span></div>
      <div className="account-grid"><div className="panel account-stat"><span>รายงานของฉัน</span><strong>{reports.length}</strong><small>รายการทั้งหมด</small></div><div className="panel account-stat"><span>คำอุทธรณ์</span><strong>{appeals.length}</strong><small>รายการทั้งหมด</small></div><div className="panel account-stat"><span>รายการติดตาม</span><strong>{alerts.length}</strong><small>ข้อมูลที่บันทึกไว้</small></div></div>
      <div className="section-heading"><div><div className="eyebrow">MY REPORTS</div><h2>รายงานของฉัน</h2></div><NavLink to="/report" className="button button-outline button-small"><Icon icon={faPlus} /> ส่งรายงานใหม่</NavLink></div>
      <div className="panel report-list-panel">{reports.length ? reports.map((report) => <div className="report-row" key={report.public_id}><div className="report-type-icon"><Icon icon={faFileLines} /></div><div className="report-row-main"><strong>{report.public_id}</strong><p>{report.category} · {report.masked_value}</p><small>{new Date(report.created_at).toLocaleDateString("th-TH")}</small></div><StatusPill status={report.status} /></div>) : <EmptyState title="ยังไม่มีรายงานที่ส่ง" detail="รายงานที่คุณส่งจะปรากฏในส่วนนี้" />}</div>
      <div className="section-heading"><div><div className="eyebrow">MY APPEALS</div><h2>คำชี้แจงและอุทธรณ์</h2></div></div>
      <div className="panel report-list-panel">{appeals.length ? appeals.map((appeal) => <div className="report-row" key={appeal.public_id}><div className="report-type-icon"><Icon icon={faScaleBalanced} /></div><div className="report-row-main"><strong>{appeal.public_id}</strong><p>รายงานที่เกี่ยวข้อง: {appeal.report_public_id}</p><small>{new Date(appeal.created_at).toLocaleDateString("th-TH")}</small></div><StatusPill status={appeal.status} /></div>) : <EmptyState title="ไม่มีคำอุทธรณ์" detail="คำอุทธรณ์ที่คุณยื่นจะปรากฏที่นี่" />}</div>
      <div className="section-heading"><div><div className="eyebrow">SCAM ALERT WATCHLIST</div><h2>ข้อมูลที่ติดตาม</h2></div><button className="button button-outline button-small" onClick={() => setShowAlertForm((value) => !value)}><Icon icon={faPlus} /> เพิ่มข้อมูลติดตาม</button></div>
      {showAlertForm && <form className="panel inline-form" onSubmit={saveAlert}><label className="field"><span>ประเภทข้อมูล</span><select value={alertType} onChange={(event) => setAlertType(event.target.value)}><option value="bank_account">เลขบัญชีธนาคาร</option><option value="phone">เบอร์โทรศัพท์</option><option value="promptpay">พร้อมเพย์</option><option value="seller_name">ชื่อร้านค้า</option><option value="social_url">Social URL</option><option value="website">เว็บไซต์</option></select></label><label className="field"><span>ข้อมูลที่ต้องการติดตาม</span><input value={alertValue} onChange={(event) => setAlertValue(event.target.value)} minLength={3} required /></label><button className="button button-primary" type="submit">บันทึก</button></form>}
      <div className="panel report-list-panel">{alerts.length ? alerts.map((alert) => <div className="report-row" key={alert.id}><div className="report-type-icon"><Icon icon={faBell} /></div><div className="report-row-main"><strong>{alert.masked_value}</strong><p>รายงานที่เผยแพร่ตรงกัน {alert.matching_reports} รายการ</p></div><button className="icon-button danger-icon" onClick={() => void removeAlert(alert.id)} aria-label="ลบรายการติดตาม"><Icon icon={faXmark} /></button></div>) : <EmptyState icon={faBell} title="ยังไม่มีข้อมูลที่ติดตาม" detail="บันทึกเลขบัญชีหรือข้อมูลที่ต้องการกลับมาตรวจสอบได้" />}</div>
      <div className="section-heading"><div><div className="eyebrow">MORE SERVICES</div><h2>บริการอื่น ๆ</h2></div></div>
      <PushNotificationSettings/>
      <div className="account-service-grid">
        <NavLink to="/appeals" className="account-service-link"><Icon icon={faScaleBalanced} /><span><strong>ชี้แจงและอุทธรณ์</strong><small>ยื่นคำชี้แจงหรือโต้แย้งรายงาน</small></span><Icon icon={faArrowRight} /></NavLink>
        <NavLink to="/knowledge" className="account-service-link"><Icon icon={faBookOpen} /><span><strong>ข่าวสารและความรู้</strong><small>แนวทางป้องกันภัยซื้อขายออนไลน์</small></span><Icon icon={faArrowRight} /></NavLink>
        <NavLink to="/notifications" className="account-service-link"><Icon icon={faBell} /><span><strong>การแจ้งเตือน</strong><small>ติดตามสถานะรายงานและข่าวสาร</small></span><Icon icon={faArrowRight} /></NavLink>
        {user.isAdmin && <NavLink to="/admin" className="account-service-link"><Icon icon={faGaugeHigh} /><span><strong>จัดการระบบ</strong><small>ตรวจสอบรายงานและคำร้อง API</small></span><Icon icon={faArrowRight} /></NavLink>}
      </div>
    </div>
  );
}

function AdminPage({ user }: { user: User | null }) {
  const [summary, setSummary] = useState<any>(null);
  const [reports, setReports] = useState<any[]>([]);
  const [appeals, setAppeals] = useState<any[]>([]);
  const [tab, setTab] = useState("reports");
  const [reviewItem, setReviewItem] = useState<any>(null);
  const [publicSummary, setPublicSummary] = useState("");
  const [moderationNote, setModerationNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!user?.isAdmin) return;
    try {
      const [summaryResult, reportsResult, appealsResult] = await Promise.all([
        api<any>("/api/admin/summary"),
        api<{ reports: any[] }>("/api/admin/reports?status=pending"),
        api<{ appeals: any[] }>("/api/admin/appeals"),
      ]);
      setSummary(summaryResult);
      setReports(reportsResult.reports);
      setAppeals(appealsResult.appeals);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ไม่สามารถโหลดข้อมูลผู้ดูแลได้");
    }
  }, [user]);
  useEffect(() => { void load(); }, [load]);

  if (!user) return <div className="page-stack"><PageTitle eyebrow="ADMIN CONSOLE" title="จัดการระบบ"/><EmptyState icon={faLock} title="เข้าสู่ระบบก่อนใช้งาน" detail="ส่วนผู้ดูแลต้องใช้บัญชี Google ที่ได้รับสิทธิ์"/></div>;
  if (!user.isAdmin) return <div className="page-stack"><PageTitle eyebrow="ADMIN CONSOLE" title="จัดการระบบ"/><EmptyState icon={faLock} title="ไม่มีสิทธิ์เข้าถึง" detail="บัญชีนี้ไม่ได้รับอนุญาตให้ใช้งานระบบผู้ดูแล"/></div>;

  const review = async (status: "published" | "rejected") => {
    if (!reviewItem) return;
    setBusy(true);
    try {
      await api("/api/admin/reports/" + reviewItem.id, {
        method: "PATCH",
        body: JSON.stringify({ status, publicSummary, moderationNote }),
      });
      toast.success(status === "published" ? "อนุมัติและเผยแพร่รายงานแล้ว พร้อมแจ้งเจ้าของรายงาน" : "ปฏิเสธรายงานแล้ว พร้อมแจ้งเจ้าของรายงาน");
      setReviewItem(null);
      setPublicSummary("");
      setModerationNote("");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "บันทึกผลการตรวจสอบไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const reviewAppeal = async (id: string, status: string) => {
    try {
      await api("/api/admin/appeals/" + id, { method: "PATCH", body: JSON.stringify({ status }) });
      toast.success("อัปเดตผลอุทธรณ์แล้ว พร้อมส่งการแจ้งเตือน");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "อัปเดตไม่สำเร็จ");
    }
  };

  const detailLabels: Record<string, string> = {
    platform: "แพลตฟอร์ม", orderNumber: "เลขคำสั่งซื้อ", productName: "สินค้า / บริการ",
    productDescription: "รายละเอียดสินค้า", listingUrl: "ลิงก์ประกาศ", contactChannel: "ช่องทางติดต่อ",
    contactName: "ชื่อที่ใช้ติดต่อ", paymentMethod: "วิธีชำระเงิน", bankName: "ธนาคาร / ผู้ให้บริการ",
    transferDate: "วันที่โอน", shippingCompany: "บริษัทขนส่ง", trackingNumber: "เลขพัสดุ",
    contactAttempts: "ความพยายามในการติดต่อ", responseSummary: "คำตอบจากอีกฝ่าย",
    policeReportNumber: "เลขบันทึกประจำวัน", additionalNotes: "ข้อมูลอื่น",
  };

  const detailFields = reviewItem?.additionalDetails && typeof reviewItem.additionalDetails === "object"
    ? Object.entries(reviewItem.additionalDetails as Record<string, unknown>).filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== "")
    : [];

  return (
    <div className="page-stack">
      <PageTitle eyebrow="ADMIN CONSOLE" title="จัดการระบบ" detail="ตรวจสอบรายงาน อุทธรณ์ คำร้อง API และสื่อสารกับสมาชิก" action={<span className="admin-secure"><Icon icon={faLock}/> ADMIN ACCESS</span>}/>
      <div className="admin-stat-grid">
        <StatCard icon={faClock} label="รายงานรอตรวจสอบ" value={summary?.pendingReports} tone="amber"/>
        <StatCard icon={faScaleBalanced} label="อุทธรณ์ที่รอพิจารณา" value={summary?.pendingAppeals} tone="violet"/>
        <StatCard icon={faCircleCheck} label="รายงานที่เผยแพร่" value={summary?.publishedReports} tone="green"/>
        <StatCard icon={faUsers} label="สมาชิกทั้งหมด" value={summary?.members} tone="blue"/>
      </div>
      <div className="admin-tabs admin-tabs-wrap">
        <button className={tab === "reports" ? "active" : ""} onClick={() => setTab("reports")}>รายงาน <span>{reports.length}</span></button>
        <button className={tab === "appeals" ? "active" : ""} onClick={() => setTab("appeals")}>คำอุทธรณ์ <span>{appeals.length}</span></button>
        <button className={tab === "api" ? "active" : ""} onClick={() => setTab("api")}>คำร้อง API</button>
        <button className={tab === "articles" ? "active" : ""} onClick={() => setTab("articles")}>ข่าวสาร / ความรู้</button>
        <button className={tab === "announcements" ? "active" : ""} onClick={() => setTab("announcements")}>ประกาศหน้าแรก</button>
        <button className={tab === "notifications" ? "active" : ""} onClick={() => setTab("notifications")}>แจ้งเตือน</button>
      </div>

      {tab === "api" ? <ApiAdminQueue/>
        : tab === "articles" ? <AdminContentManager mode="articles"/>
        : tab === "announcements" ? <AdminContentManager mode="announcements"/>
        : tab === "notifications" ? <AdminContentManager mode="notifications"/>
        : tab === "reports" ? (
          <div className="admin-queue">
            {reports.length ? reports.map((item) => <div className="panel queue-card" key={item.id}>
              <div className="queue-top"><span className="report-id">{item.publicId}</span><StatusPill status="pending"/></div>
              <h3>{item.subjectRole === "seller" ? "รายงานผู้ขาย" : "รายงานผู้ซื้อ"} · {item.category}</h3>
              <div className="queue-meta"><span>ข้อมูล: {item.subjectValue}</span><span>ผู้รายงาน: {item.reporterEmail}</span><span>หลักฐาน: {item.evidenceCount} ไฟล์</span></div>
              <p className="queue-description">{item.description}</p>
              <button className="button button-primary button-small" onClick={() => { setReviewItem(item); setPublicSummary(""); setModerationNote(""); }}>ตรวจสอบรายงาน <Icon icon={faArrowRight}/></button>
            </div>) : <EmptyState title="ไม่มีรายงานที่รอตรวจสอบ" detail="รายงานใหม่จะแสดงที่นี่เมื่อสมาชิกส่งเข้าระบบ"/>}
          </div>
        ) : (
          <div className="admin-queue">
            {appeals.length ? appeals.map((item) => <div className="panel queue-card" key={item.id}>
              <div className="queue-top"><span className="report-id">{item.publicId}</span><StatusPill status={item.status}/></div>
              <h3>อุทธรณ์รายงาน {item.reportPublicId}</h3>
              <p className="queue-description">{item.explanation}</p>
              <div className="queue-meta"><span>ผู้ยื่น: {item.appellantEmail}</span><span>{new Date(item.createdAt).toLocaleString("th-TH")}</span></div>
              <div className="queue-actions">
                <button className="button button-primary button-small" onClick={() => void reviewAppeal(item.id, "accepted")}>รับอุทธรณ์ / นำรายงานออก</button>
                <button className="button button-outline button-small" onClick={() => void reviewAppeal(item.id, "rejected")}>ปฏิเสธอุทธรณ์</button>
                <button className="button button-quiet button-small" onClick={() => void reviewAppeal(item.id, "need_more_info")}>ขอข้อมูลเพิ่ม</button>
              </div>
            </div>) : <EmptyState title="ไม่มีคำอุทธรณ์ที่รอพิจารณา"/>}
          </div>
        )}

      <Dialog.Root open={Boolean(reviewItem)} onOpenChange={(open) => !open && setReviewItem(null)}>
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay"/>
          <Dialog.Content className="dialog-content review-dialog">
            <Dialog.Close className="dialog-close" aria-label="ปิด"><Icon icon={faXmark}/></Dialog.Close>
            <Dialog.Title className="dialog-title">ตรวจสอบรายงาน {reviewItem?.publicId}</Dialog.Title>
            <Dialog.Description className="dialog-description">ตรวจสอบรายละเอียดและไฟล์หลักฐานก่อนพิจารณาเผยแพร่</Dialog.Description>
            {reviewItem && <div className="review-detail">
              <div><b>ข้อมูลเป้าหมาย:</b> {reviewItem.subjectValue}</div>
              <div><b>หมวดหมู่:</b> {reviewItem.category}</div>
              <div><b>คำอธิบาย:</b><p>{reviewItem.description}</p></div>
              <div><b>ผู้รายงาน:</b> {reviewItem.reporterEmail}</div>
              <div><b>มูลค่าความเสียหาย:</b> {reviewItem.lossAmount ? Number(reviewItem.lossAmount).toLocaleString("th-TH") + " บาท" : "ไม่ได้ระบุ"}</div>
              <div><b>วันที่เกิดเหตุ:</b> {reviewItem.occurredOn || "ไม่ได้ระบุ"}</div>
              {detailFields.length > 0 && <div className="admin-report-extra"><b>ข้อมูลเพิ่มเติม</b><div className="admin-report-extra-grid">{detailFields.map(([key,value]) => <div key={key}><small>{detailLabels[key] || key}</small><strong>{String(value)}</strong></div>)}</div></div>}
              <div className="admin-evidence-section">
                <b>หลักฐานที่แนบ ({reviewItem.evidence?.length ?? reviewItem.evidenceCount ?? 0} ไฟล์)</b>
                <div className="admin-evidence-grid">
                  {(reviewItem.evidence ?? []).map((evidence: any) => {
                    const fileUrl = apiUrl("/api/admin/evidence/" + evidence.id);
                    const isImage = typeof evidence.contentType === "string" && evidence.contentType.startsWith("image/");
                    const isPdf = evidence.contentType === "application/pdf";
                    return <article className="admin-evidence-card" key={evidence.id}>
                      {isImage ? <a href={fileUrl} target="_blank" rel="noreferrer" className="admin-evidence-preview-link"><img src={fileUrl} alt={evidence.originalName} crossOrigin="use-credentials"/></a>
                        : isPdf ? <iframe title={evidence.originalName} src={fileUrl} className="admin-evidence-pdf"/>
                        : <div className="admin-evidence-file-icon"><Icon icon={faFileLines}/></div>}
                      <div className="admin-evidence-meta"><strong>{evidence.originalName}</strong><small>{(Number(evidence.byteSize || 0) / 1024 / 1024).toFixed(2)} MB</small><a href={fileUrl} target="_blank" rel="noreferrer">{isPdf || isImage ? "เปิดไฟล์" : "ดาวน์โหลดไฟล์"} <Icon icon={faArrowRight}/></a></div>
                    </article>;
                  })}
                </div>
                {(!reviewItem.evidence || reviewItem.evidence.length === 0) && <span className="muted-text">ไม่มีไฟล์หลักฐานแนบ</span>}
              </div>
              <small>การเปิดดูหลักฐานถูกจำกัดสิทธิ์แอดมินและบันทึกในประวัติการตรวจสอบ</small>
            </div>}
            <label className="field"><span>สรุปสาธารณะ (ต้องกรอกก่อนเผยแพร่)</span><textarea rows={4} value={publicSummary} onChange={(event) => setPublicSummary(event.target.value)} placeholder="สรุปเฉพาะข้อเท็จจริงที่ผ่านการตรวจข้อมูลส่วนบุคคลแล้ว"/></label>
            <label className="field"><span>บันทึกภายใน (ไม่แสดงต่อสาธารณะ)</span><textarea rows={2} value={moderationNote} onChange={(event) => setModerationNote(event.target.value)} placeholder="หมายเหตุสำหรับทีมงาน"/></label>
            <div className="dialog-actions">
              <button className="button button-outline" onClick={() => void review("rejected")} disabled={busy}>ปฏิเสธรายงาน</button>
              <button className="button button-primary" onClick={() => void review("published")} disabled={busy || publicSummary.trim().length < 20}>{busy ? <span className="spinner"/> : <Icon icon={faCheck}/>} อนุมัติและเผยแพร่</button>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}


function App() {
  return <BrowserRouter basename={import.meta.env.BASE_URL}><Shell /></BrowserRouter>;
}

export default App;
