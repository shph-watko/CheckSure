import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowRight, faBuilding, faCheck, faClipboardCheck, faGaugeHigh,
  faCode, faCopy, faKey, faLock, faNetworkWired, faRotate,
  faShieldHalved, faTrashCan, faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";
import { toast } from "./notice";
import { api, API_BASE_URL, type User } from "./api";

type Application = {
  publicId: string;
  organizationName: string;
  organizationType: string;
  status: string;
  adminNote: string | null;
  applicantResponse: string | null;
  createdAt: string;
  key: null | {
    id: string;
    prefix: string;
    canReveal: boolean;
    rateLimitPerMinute: number;
    dailyLimit: number;
    expiresAt: string;
    revokedAt: string | null;
    lastUsedAt: string | null;
  };
};

const statusLabels: Record<string, string> = {
  pending: "รอตรวจสอบ",
  need_more_info: "รอข้อมูลเพิ่มเติม",
  approved: "อนุมัติแล้ว",
  rejected: "ไม่อนุมัติ",
};

const organizationTypes = [
  ["company", "บริษัท / นิติบุคคล"],
  ["store", "ร้านค้าออนไลน์"],
  ["marketplace", "แพลตฟอร์ม / Marketplace"],
  ["financial", "ธุรกิจการเงิน / ประกัน"],
  ["government", "หน่วยงานภาครัฐ"],
  ["nonprofit", "องค์กรไม่แสวงหากำไร"],
  ["developer", "ผู้พัฒนาระบบ / ผู้ให้บริการเทคโนโลยี"],
  ["other", "อื่น ๆ"],
];

const purposeTypes = [
  ["checkout", "ตรวจสอบก่อนรับชำระเงิน"],
  ["marketplace", "ระบบคัดกรองผู้ซื้อหรือผู้ขายในแพลตฟอร์ม"],
  ["risk_review", "ประเมินความเสี่ยงก่อนทำธุรกรรม"],
  ["internal_ops", "ใช้ภายในองค์กรหรือทีมป้องกันทุจริต"],
  ["research", "งานวิจัย / วิเคราะห์แนวโน้ม"],
  ["other", "อื่น ๆ"],
];

const initialForm = {
  organizationType: "company",
  organizationName: "",
  registrationNumber: "",
  websiteUrl: "",
  contactName: "",
  contactTitle: "",
  contactEmail: "",
  contactPhone: "",
  purposeType: "checkout",
  useCase: "",
  integrationPlan: "",
  estimatedDailyRequests: "1000",
  allowedOrigin: "",
  allowedIps: "",
  privacyPolicyUrl: "",
  termsUrl: "",
  retentionDays: "30",
  hasAccessControls: false,
  noSoleAutomatedDecision: false,
  dataProtectionNotes: "",
};

function Field({ label, hint, children, full = false }: { label: string; hint?: string; children: ReactNode; full?: boolean }) {
  return <label className={`api-field ${full ? "full" : ""}`}><span>{label}{hint && <small>{hint}</small>}</span>{children}</label>;
}

function CheckRow({ checked, onChange, children }: { checked: boolean; onChange: (value: boolean) => void; children: React.ReactNode }) {
  return <label className="api-check"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} /><span>{children}</span></label>;
}

export default function ApiProgramPage({ user, onLogin }: { user: User | null; onLogin: () => void }) {
  const [form, setForm] = useState({ ...initialForm });
  const [applications, setApplications] = useState<Application[]>([]);
  const [busy, setBusy] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [responseDrafts, setResponseDrafts] = useState<Record<string, string>>({});
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      const result = await api<{ applications: Application[] }>("/api/me/api-applications");
      setApplications(result.applications);
      if (result.applications.length === 0) setShowForm(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ไม่สามารถโหลดคำร้อง API ได้");
    }
  }, [user]);

  useEffect(() => { void load(); }, [load]);

  const update = (name: keyof typeof initialForm, value: string | boolean) => {
    setForm((previous) => ({ ...previous, [name]: value }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const origin = form.allowedOrigin.trim() ? new URL(form.allowedOrigin.trim()).origin : null;
      const allowedIps = form.allowedIps.split(/[\\s,;]+/).map((value) => value.trim()).filter(Boolean);
      await api("/api/me/api-applications", {
        method: "POST",
        body: JSON.stringify({
          organizationType: form.organizationType,
          organizationName: form.organizationName.trim(),
          registrationNumber: form.registrationNumber.trim(),
          websiteUrl: form.websiteUrl.trim(),
          contactName: form.contactName.trim(),
          contactTitle: form.contactTitle.trim(),
          contactEmail: form.contactEmail.trim(),
          contactPhone: form.contactPhone.trim(),
          purposeType: form.purposeType,
          useCase: form.useCase.trim(),
          integrationPlan: form.integrationPlan.trim(),
          estimatedDailyRequests: Number(form.estimatedDailyRequests),
          allowedOrigin: origin,
          allowedIps,
          privacyPolicyUrl: form.privacyPolicyUrl.trim(),
          termsUrl: form.termsUrl.trim() || null,
          retentionDays: Number(form.retentionDays),
          hasAccessControls: form.hasAccessControls,
          noSoleAutomatedDecision: form.noSoleAutomatedDecision,
          dataProtectionNotes: form.dataProtectionNotes.trim(),
        }),
      });
      toast.success("ส่งคำร้องขอ API แล้ว");
      setForm({ ...initialForm });
      setShowForm(false);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งคำร้องไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const sendAdditionalInfo = async (publicId: string) => {
    const response = (responseDrafts[publicId] ?? "").trim();
    if (response.length < 30) {
      toast.error("กรุณากรอกข้อมูลเพิ่มเติมอย่างน้อย 30 ตัวอักษร");
      return;
    }
    try {
      await api(`/api/me/api-applications/${encodeURIComponent(publicId)}/respond`, {
        method: "PATCH",
        body: JSON.stringify({ response }),
      });
      setResponseDrafts((previous) => ({ ...previous, [publicId]: "" }));
      toast.success("ส่งข้อมูลเพิ่มเติมกลับไปยังทีมงานแล้ว");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งข้อมูลเพิ่มเติมไม่สำเร็จ");
    }
  };

  const revealKey = async (id: string) => {
    try {
      const result = await api<{ apiKey: string }>(`/api/me/api-keys/${id}/reveal`, { method: "POST" });
      setRevealed((previous) => ({ ...previous, [id]: result.apiKey }));
      toast.success("เปิดเผย API key แล้ว กรุณาบันทึกทันที");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "เปิดเผย API key ไม่สำเร็จ");
    }
  };

  const revokeKey = async (id: string) => {
    if (!window.confirm("ยืนยันเพิกถอน API key นี้? ระบบที่ใช้ key นี้จะเรียก API ไม่ได้ทันที")) return;
    try {
      await api(`/api/me/api-keys/${id}/revoke`, { method: "POST" });
      setRevealed((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
      toast.success("เพิกถอน API key แล้ว");
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "เพิกถอน API key ไม่สำเร็จ");
    }
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success("คัดลอกแล้ว");
    } catch {
      toast.error("คัดลอกอัตโนมัติไม่ได้ กรุณาเลือกและคัดลอกข้อความ");
    }
  };

  if (!user) {
    return <div className="page-stack">
      <div className="api-hero">
        <div className="api-hero-kicker">CHECKSURE API PROGRAM</div>
        <div className="api-hero-copy"><h1>เชื่อมต่อข้อมูลตรวจสอบ<br />เข้ากับระบบขององค์กร</h1><p>สำหรับร้านค้า แพลตฟอร์ม และบริษัทที่ต้องการตรวจสอบสัญญาณความเสี่ยงก่อนทำธุรกรรม ผ่าน API ที่มีการอนุมัติและกำหนดสิทธิ์เป็นรายองค์กร</p></div>
        <div className="api-hero-mark"><FontAwesomeIcon icon={faCode} /></div>
      </div>
      <div className="api-login panel"><FontAwesomeIcon icon={faLock} /><div><strong>ต้องเข้าสู่ระบบก่อนยื่นคำร้อง</strong><p>ใช้บัญชี Google เพื่อผูกคำร้องและ API key เข้ากับผู้รับผิดชอบ</p></div><button className="button button-primary" onClick={onLogin}>เข้าสู่ระบบ</button></div>
    </div>;
  }

  const hasPending = applications.some((item) => ["pending", "need_more_info"].includes(item.status));
  return <div className="page-stack api-program-page">
    <section className="api-hero">
      <div className="api-hero-kicker">CHECKSURE API PROGRAM / PARTNER ACCESS</div>
      <div className="api-hero-copy"><h1>เชื่อมต่อการตรวจสอบ<br />กับระบบของคุณ</h1><p>API สำหรับร้านค้า บริษัท และแพลตฟอร์มที่ต้องการนำสัญญาณรายงานที่ผ่านการตรวจสอบไปใช้ประกอบการประเมินความเสี่ยงอย่างรับผิดชอบ</p>
        <div className="api-hero-meta"><span><FontAwesomeIcon icon={faShieldHalved} /> ตรวจสอบสิทธิ์ทุกคำขอ</span><span><FontAwesomeIcon icon={faKey} /> API key แยกรายองค์กร</span><span><FontAwesomeIcon icon={faGaugeHigh} /> จำกัดอัตราการเรียกใช้</span></div>
      </div>
      <div className="api-hero-mark"><FontAwesomeIcon icon={faCode} /></div>
    </section>

    <div className="api-program-intro">
      <div><div className="eyebrow">PARTNER ACCESS</div><h2>คำร้องและสิทธิ์การเชื่อมต่อ</h2><p>ทีมงานจะตรวจสอบวัตถุประสงค์ การใช้ข้อมูล และมาตรการคุ้มครองข้อมูลก่อนอนุมัติใช้งาน</p></div>
      <div className="api-scope-stamp"><span>AVAILABLE SCOPE</span><strong>check:subjects</strong><small>ตรวจสอบสัญญาณรายงานแบบสรุป</small></div>
    </div>

    {applications.map((item) => <section className="panel api-application-card" key={item.publicId}>
      <div className="api-application-top"><div><span className="api-reference">{item.publicId}</span><h3>{item.organizationName}</h3><small>ยื่นเมื่อ {new Date(item.createdAt).toLocaleString("th-TH")}</small></div><span className={`api-status ${item.status}`}>{statusLabels[item.status] ?? item.status}</span></div>
      {item.adminNote && <div className="api-admin-note"><strong>ข้อความจากทีมงาน</strong><p>{item.adminNote}</p></div>}
      {item.status === "need_more_info" && <div className="api-response-box">
        <strong>ทีมงานขอข้อมูลเพิ่มเติม</strong>
        {item.applicantResponse && <p>ข้อมูลที่เคยส่ง: {item.applicantResponse}</p>}
        <textarea rows={3} minLength={30} maxLength={2000} value={responseDrafts[item.publicId] ?? ""} onChange={(e) => setResponseDrafts((previous) => ({ ...previous, [item.publicId]: e.target.value }))} placeholder="กรอกข้อมูลหรือคำชี้แจงเพิ่มเติม อย่างน้อย 30 ตัวอักษร" />
        <button className="button button-primary button-small" onClick={() => void sendAdditionalInfo(item.publicId)}>ส่งข้อมูลเพิ่มเติม</button>
      </div>}
      {item.key && <div className="api-key-summary">
        <div className="api-key-heading"><FontAwesomeIcon icon={faKey} /><div><strong>API key สำหรับองค์กร</strong><small>{item.key.prefix}•••••••• · {item.key.revokedAt ? "เพิกถอนแล้ว" : "สถานะพร้อมใช้งาน"}</small></div></div>
        <div className="api-key-facts"><span>{item.key.rateLimitPerMinute} คำขอ/นาที</span><span>{item.key.dailyLimit.toLocaleString("th-TH")} คำขอ/วัน</span><span>หมดอายุ {new Date(item.key.expiresAt).toLocaleDateString("th-TH")}</span></div>
        {revealed[item.key.id] && <div className="api-secret-reveal"><span>รหัสลับของคุณ (แสดงครั้งเดียว)</span><code>{revealed[item.key.id]}</code><button className="button button-outline button-small" onClick={() => void copy(revealed[item.key!.id])}><FontAwesomeIcon icon={faCopy} /> คัดลอก API key</button></div>}
        {!item.key.revokedAt && <div className="api-key-actions">
          {item.key.canReveal && !revealed[item.key.id] && <button className="button button-primary button-small" onClick={() => void revealKey(item.key!.id)}><FontAwesomeIcon icon={faKey} /> เปิดเผย API key ครั้งเดียว</button>}
          {!item.key.canReveal && !revealed[item.key.id] && <span className="api-once-note">key ถูกส่งออกให้ดูแล้ว หากทำหายให้เพิกถอนและยื่นคำร้องใหม่</span>}
          <button className="button button-quiet button-small" onClick={() => void revokeKey(item.key!.id)}><FontAwesomeIcon icon={faTrashCan} /> เพิกถอน key</button>
        </div>}
        {item.key.revokedAt && <p className="api-revoked-note">API key นี้ถูกเพิกถอนแล้ว และไม่สามารถเรียกใช้งานได้</p>}
      </div>}
    </section>)}

    {!hasPending && <div className="api-application-action"><div><strong>{applications.length ? "ต้องการเชื่อมต่อระบบเพิ่มเติม?" : "เริ่มต้นยื่นคำร้อง API"}</strong><p>คำร้องหนึ่งรายการจะครอบคลุมองค์กรและระบบที่ระบุไว้ในแบบฟอร์ม</p></div><button className="button button-primary" onClick={() => setShowForm((value) => !value)}><FontAwesomeIcon icon={faClipboardCheck} /> {showForm ? "ปิดแบบฟอร์ม" : "ยื่นคำร้องขอ API"}</button></div>}

    {showForm && !hasPending && <form className="panel api-request-form" onSubmit={submit}>
      <div className="api-form-heading"><div><span className="eyebrow">APPLICATION FORM / 01</span><h2>ข้อมูลผู้ยื่นและองค์กร</h2><p>ข้อมูลติดต่อและเลขทะเบียนจะถูกเข้ารหัสก่อนจัดเก็บ</p></div><span className="api-form-tag"><FontAwesomeIcon icon={faLock} /> SECURE SUBMISSION</span></div>
      <div className="api-form-grid">
        <Field label="ประเภทองค์กร"><select value={form.organizationType} onChange={(e) => update("organizationType", e.target.value)}>{organizationTypes.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="ชื่อองค์กร / ชื่อร้านค้า"><input value={form.organizationName} onChange={(e) => update("organizationName", e.target.value)} minLength={3} maxLength={180} required /></Field>
        <Field label="เลขทะเบียนนิติบุคคล / เลขทะเบียนพาณิชย์" hint="ไม่บังคับสำหรับผู้ประกอบการรายย่อย"><input value={form.registrationNumber} onChange={(e) => update("registrationNumber", e.target.value)} maxLength={100} /></Field>
        <Field label="เว็บไซต์องค์กร"><input type="url" value={form.websiteUrl} onChange={(e) => update("websiteUrl", e.target.value)} placeholder="https://example.co.th" pattern="https://.+" required /></Field>
        <Field label="ชื่อผู้ประสานงาน"><input value={form.contactName} onChange={(e) => update("contactName", e.target.value)} minLength={2} maxLength={120} required /></Field>
        <Field label="ตำแหน่ง / ฝ่ายงาน"><input value={form.contactTitle} onChange={(e) => update("contactTitle", e.target.value)} maxLength={120} required /></Field>
        <Field label="อีเมลติดต่อ"><input type="email" value={form.contactEmail} onChange={(e) => update("contactEmail", e.target.value)} maxLength={254} required /></Field>
        <Field label="เบอร์โทรศัพท์ติดต่อ"><input type="tel" value={form.contactPhone} onChange={(e) => update("contactPhone", e.target.value)} minLength={8} maxLength={30} required /></Field>
      </div>

      <div className="api-form-heading"><div><span className="eyebrow">APPLICATION FORM / 02</span><h2>วัตถุประสงค์และรูปแบบการใช้งาน</h2><p>อธิบายให้ชัดว่าระบบจะเรียกตรวจสอบเมื่อใด และใครเป็นผู้ใช้ผลลัพธ์</p></div></div>
      <div className="api-form-grid">
        <Field label="วัตถุประสงค์หลัก"><select value={form.purposeType} onChange={(e) => update("purposeType", e.target.value)}>{purposeTypes.map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
        <Field label="จำนวนคำขอโดยประมาณต่อวัน"><select value={form.estimatedDailyRequests} onChange={(e) => update("estimatedDailyRequests", e.target.value)}><option value="100">ไม่เกิน 100</option><option value="1000">100–1,000</option><option value="10000">1,001–10,000</option><option value="100000">10,001–100,000</option><option value="500000">100,001–500,000</option><option value="1000000">มากกว่า 500,000</option></select></Field>
        <Field label="รายละเอียดกรณีใช้งาน" hint="อย่างน้อย 50 ตัวอักษร" full><textarea value={form.useCase} onChange={(e) => update("useCase", e.target.value)} minLength={50} maxLength={3000} rows={4} placeholder="เช่น ตรวจสอบข้อมูลก่อนผู้ซื้อกดยืนยันชำระเงิน แสดงสัญญาณเตือนให้เจ้าหน้าที่ตรวจสอบเพิ่มเติม..." required /></Field>
        <Field label="แผนการเชื่อมต่อทางเทคนิค" hint="อย่างน้อย 30 ตัวอักษร" full><textarea value={form.integrationPlan} onChange={(e) => update("integrationPlan", e.target.value)} minLength={30} maxLength={2000} rows={3} placeholder="ระบบ backend ที่จะเรียก API, จุดที่เรียกใช้, การเก็บ API key ใน Secret Manager..." required /></Field>
      </div>

      <div className="api-form-heading"><div><span className="eyebrow">APPLICATION FORM / 03</span><h2>ความปลอดภัยและการคุ้มครองข้อมูล</h2><p>ข้อมูลส่วนนี้ใช้ประเมินความพร้อมในการรับผิดชอบข้อมูลที่ได้รับจาก API</p></div></div>
      <div className="api-form-grid">
        <Field label="Privacy Policy URL"><input type="url" value={form.privacyPolicyUrl} onChange={(e) => update("privacyPolicyUrl", e.target.value)} placeholder="https://example.co.th/privacy" pattern="https://.+" required /></Field>
        <Field label="ข้อกำหนดการให้บริการ (Terms URL)" hint="ไม่บังคับ"><input type="url" value={form.termsUrl} onChange={(e) => update("termsUrl", e.target.value)} placeholder="https://example.co.th/terms" pattern="https://.+" /></Field>
        <Field label="ระยะเวลาเก็บข้อมูลที่ได้จาก API"><select value={form.retentionDays} onChange={(e) => update("retentionDays", e.target.value)}><option value="0">ไม่จัดเก็บ (ประมวลผลทันที)</option><option value="7">ไม่เกิน 7 วัน</option><option value="30">ไม่เกิน 30 วัน</option><option value="90">ไม่เกิน 90 วัน</option><option value="180">ไม่เกิน 180 วัน</option><option value="365">ไม่เกิน 365 วัน</option></select></Field>
        <Field label="Allowed Origin (ถ้ามี)" hint="ระบุ origin เต็ม เช่น https://shop.example.com"><input type="url" value={form.allowedOrigin} onChange={(e) => update("allowedOrigin", e.target.value)} placeholder="https://shop.example.com" pattern="https://.+" /></Field>
        <Field label="IP Allowlist (ถ้ามี)" hint="ใส่ IP คั่นด้วย comma หรือขึ้นบรรทัดใหม่" full><textarea value={form.allowedIps} onChange={(e) => update("allowedIps", e.target.value)} rows={2} placeholder="203.0.113.10, 2001:db8::10" /></Field>
        <Field label="มาตรการคุ้มครองข้อมูลและการจัดเก็บ key" hint="อย่างน้อย 30 ตัวอักษร" full><textarea value={form.dataProtectionNotes} onChange={(e) => update("dataProtectionNotes", e.target.value)} minLength={30} maxLength={2000} rows={3} placeholder="อธิบายการควบคุมสิทธิ์ การจัดเก็บ API key ในระบบฝั่ง server การเข้ารหัส และการจำกัดผู้เข้าถึง..." required /></Field>
      </div>
      <div className="api-confirmations">
        <CheckRow checked={form.hasAccessControls} onChange={(v) => update("hasAccessControls", v)}>องค์กรมีการควบคุมสิทธิ์ผู้เข้าถึงข้อมูล จำกัดบุคลากรตามหน้าที่ และเก็บ API key ไว้ฝั่ง server ใน Secret Manager หรือระบบจัดเก็บความลับที่เหมาะสม</CheckRow>
        <CheckRow checked={form.noSoleAutomatedDecision} onChange={(v) => update("noSoleAutomatedDecision", v)}>จะไม่ใช้ผล API เป็นเหตุผลเดียวในการปฏิเสธ ระงับ หรือกล่าวหาบุคคล โดยไม่มีการตรวจสอบเพิ่มเติมจากมนุษย์</CheckRow>
      </div>
      <div className="api-form-submit"><p><FontAwesomeIcon icon={faLock} /> ข้อมูลติดต่อและเลขทะเบียนถูกเข้ารหัส ส่วนข้อมูลการใช้งานจะให้เฉพาะผู้ดูแลที่ได้รับสิทธิ์</p><button className="button button-primary" type="submit" disabled={busy || !form.hasAccessControls || !form.noSoleAutomatedDecision}>{busy ? "กำลังส่งคำร้อง..." : "ส่งคำร้องเพื่อพิจารณา"} <FontAwesomeIcon icon={faArrowRight} /></button></div>
    </form>}

    <section className="api-docs panel">
      <div className="api-docs-heading"><div><span className="eyebrow">INTEGRATION GUIDE</span><h2>รูปแบบ API ที่เปิดให้ใช้งาน</h2><p>ใช้จาก backend ขององค์กรเท่านั้น ไม่ควรฝัง API key ในเว็บไซต์หรือแอปฝั่งผู้ใช้</p></div><span className="api-docs-method">POST</span></div>
      <div className="api-endpoint"><span>ENDPOINT</span><code>{(API_BASE_URL || window.location.origin)}/api/v1/check</code></div>
      <pre className="api-code"><code>{`curl -X POST "${(API_BASE_URL || window.location.origin)}/api/v1/check" \\\n  -H "Authorization: Bearer cs_live_YOUR_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"subjectType":"bank_account","subjectValue":"1234567890"}'`}</code></pre>
      <div className="api-docs-foot"><span><FontAwesomeIcon icon={faNetworkWired} /> Scope: check:subjects</span><span><FontAwesomeIcon icon={faRotate} /> Rate limit ตามที่อนุมัติ</span><span><FontAwesomeIcon icon={faLock} /> Bearer token authentication</span></div>
      <div className="api-disclaimer"><FontAwesomeIcon icon={faTriangleExclamation} /><p>ผลลัพธ์เป็นเพียงสัญญาณจากรายงานที่ผ่านการตรวจสอบและเผยแพร่ ไม่ใช่การยืนยันว่าบุคคลใดกระทำผิด หรือรับรองว่าบุคคลที่ไม่พบข้อมูลมีความปลอดภัย</p></div>
    </section>
  </div>;
}
