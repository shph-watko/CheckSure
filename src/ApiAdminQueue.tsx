import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faArrowRight, faBuilding, faCheck, faCircleInfo, faGlobe, faKey, faLock, faNetworkWired, faShieldHalved, faXmark } from "@fortawesome/free-solid-svg-icons";
import { toast } from "./notice";
import { api } from "./api";

type ApiApplication = {
  id: string;
  publicId: string;
  applicantEmail: string;
  organizationType: string;
  organizationName: string;
  registrationNumber: string;
  websiteUrl: string;
  contactName: string;
  contactTitle: string;
  contactEmail: string;
  contactPhone: string;
  purposeType: string;
  useCase: string;
  integrationPlan: string;
  estimatedDailyRequests: number;
  requestedScopes: string[];
  allowedOrigin: string | null;
  allowedIps: string[];
  privacyPolicyUrl: string;
  termsUrl: string | null;
  retentionDays: number;
  hasAccessControls: boolean;
  noSoleAutomatedDecision: boolean;
  dataProtectionNotes: string;
  status: string;
  adminNote: string | null;
  applicantResponse: string | null;
  createdAt: string;
};

const organizationLabels: Record<string, string> = {
  company: "บริษัท / นิติบุคคล", store: "ร้านค้าออนไลน์", marketplace: "Marketplace",
  financial: "ธุรกิจการเงิน", government: "หน่วยงานภาครัฐ", nonprofit: "องค์กรไม่แสวงหากำไร",
  developer: "ผู้พัฒนาระบบ", other: "อื่น ๆ",
};
const purposeLabels: Record<string, string> = {
  checkout: "ตรวจสอบก่อนรับชำระเงิน", marketplace: "คัดกรองในแพลตฟอร์ม",
  risk_review: "ประเมินความเสี่ยง", internal_ops: "ใช้ภายในองค์กร", research: "งานวิจัย", other: "อื่น ๆ",
};

function ReviewCard({ item, onReviewed }: { item: ApiApplication; onReviewed: () => void }) {
  const [note, setNote] = useState(item.adminNote ?? "");
  const [rate, setRate] = useState("30");
  const [daily, setDaily] = useState("1000");
  const [days, setDays] = useState("365");
  const [busy, setBusy] = useState(false);

  const decide = async (decision: "approved" | "rejected" | "need_more_info") => {
    setBusy(true);
    try {
      const result = await api<{ ok: boolean; keyCreated: boolean }>(`/api/admin/api-applications/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          decision,
          adminNote: note.trim(),
          rateLimitPerMinute: Number(rate),
          dailyLimit: Number(daily),
          expiresInDays: Number(days),
        }),
      });
      if (decision === "approved" && result.keyCreated) toast.success("อนุมัติคำร้องและสร้าง API key จริงแล้ว ผู้ยื่นสามารถเปิดเผย key ได้ครั้งเดียว");
      else if (decision === "rejected") toast.success("บันทึกผลไม่อนุมัติแล้ว");
      else toast.success("ส่งคำขอข้อมูลเพิ่มเติมแล้ว");
      onReviewed();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "บันทึกผลการพิจารณาไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return <article className="panel queue-card api-admin-card">
    <div className="queue-top"><span className="report-id">{item.publicId}</span><span className={`api-status ${item.status}`}>{item.status === "need_more_info" ? "รอข้อมูลเพิ่มเติม" : "รอตรวจสอบ"}</span></div>
    <div className="api-admin-org"><span className="api-admin-org-icon"><FontAwesomeIcon icon={faBuilding} /></span><div><h3>{item.organizationName}</h3><p>{organizationLabels[item.organizationType] ?? item.organizationType} · <a href={item.websiteUrl} target="_blank" rel="noreferrer">{item.websiteUrl}</a></p></div></div>
    <div className="api-admin-facts">
      <div><span>ผู้ยื่นคำร้อง</span><strong>{item.applicantEmail}</strong></div>
      <div><span>ผู้ประสานงาน</span><strong>{item.contactName} · {item.contactTitle}</strong></div>
      <div><span>ช่องทางติดต่อ</span><strong>{item.contactEmail} · {item.contactPhone}</strong></div>
      <div><span>เลขทะเบียน</span><strong>{item.registrationNumber || "ไม่ได้ระบุ"}</strong></div>
      <div><span>วัตถุประสงค์</span><strong>{purposeLabels[item.purposeType] ?? item.purposeType}</strong></div>
      <div><span>ปริมาณที่คาดการณ์</span><strong>{item.estimatedDailyRequests.toLocaleString("th-TH")} คำขอ/วัน</strong></div>
      <div><span>Scope ที่ขอ</span><strong>{item.requestedScopes.join(", ")}</strong></div>
      <div><span>ระยะเวลาเก็บข้อมูล</span><strong>{item.retentionDays === 0 ? "ไม่จัดเก็บ" : `${item.retentionDays} วัน`}</strong></div>
      <div><span>Allowed Origin</span><strong>{item.allowedOrigin || "ไม่จำกัด Origin (server-to-server)"}</strong></div>
      <div><span>IP Allowlist</span><strong>{item.allowedIps.length ? item.allowedIps.join(", ") : "ไม่ได้ระบุ"}</strong></div>
    </div>
    {item.applicantResponse && <div className="api-admin-note"><strong>ข้อมูลเพิ่มเติมจากผู้ยื่น</strong><p>{item.applicantResponse}</p></div>}
    <div className="api-admin-description"><strong>กรณีใช้งาน</strong><p>{item.useCase}</p><strong>แผนเชื่อมต่อ</strong><p>{item.integrationPlan}</p><strong>มาตรการคุ้มครองข้อมูล</strong><p>{item.dataProtectionNotes}</p></div>
    <div className="api-admin-links"><a href={item.privacyPolicyUrl} target="_blank" rel="noreferrer"><FontAwesomeIcon icon={faShieldHalved} /> Privacy Policy <FontAwesomeIcon icon={faArrowRight} /></a>{item.termsUrl && <a href={item.termsUrl} target="_blank" rel="noreferrer"><FontAwesomeIcon icon={faGlobe} /> Terms <FontAwesomeIcon icon={faArrowRight} /></a>}</div>
    <div className="api-review-controls">
      <div className="api-form-grid">
        <label className="api-field"><span>Rate limit / นาที</span><input type="number" min="1" max="600" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
        <label className="api-field"><span>Daily quota / วัน</span><input type="number" min="1" max="1000000" value={daily} onChange={(e) => setDaily(e.target.value)} /></label>
        <label className="api-field"><span>อายุ API key (วัน)</span><input type="number" min="30" max="730" value={days} onChange={(e) => setDays(e.target.value)} /></label>
        <label className="api-field full"><span>หมายเหตุจากผู้ดูแล / เงื่อนไขการอนุมัติ</span><textarea rows={2} maxLength={1500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="ระบุเหตุผล เงื่อนไข หรือข้อมูลที่ต้องการเพิ่มเติม" /></label>
      </div>
      <div className="queue-actions">
        <button className="button button-primary button-small" disabled={busy} onClick={() => void decide("approved")}><FontAwesomeIcon icon={faKey} /> อนุมัติและออก API key</button>
        <button className="button button-outline button-small" disabled={busy} onClick={() => void decide("need_more_info")}><FontAwesomeIcon icon={faCircleInfo} /> ขอข้อมูลเพิ่ม</button>
        <button className="button button-quiet button-small" disabled={busy} onClick={() => void decide("rejected")}><FontAwesomeIcon icon={faXmark} /> ไม่อนุมัติ</button>
      </div>
      <p className="api-admin-security"><FontAwesomeIcon icon={faLock} /> ระบบเก็บ key hash สำหรับตรวจสอบ และเข้ารหัส key ชั่วคราวเพื่อให้เจ้าของเปิดดูได้ครั้งเดียว</p>
    </div>
  </article>;
}

export default function ApiAdminQueue() {
  const [items, setItems] = useState<ApiApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ applications: ApiApplication[] }>("/api/admin/api-applications");
      setItems(result.applications);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "โหลดคำร้อง API ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  return <div className="admin-queue api-admin-queue">
    {loading ? <div className="loading-state">กำลังโหลดคำร้อง API...</div> : items.length ? items.map((item) => <ReviewCard key={item.id} item={item} onReviewed={() => void load()} />) : <div className="panel"><div className="empty-state"><span className="empty-icon"><FontAwesomeIcon icon={faCheck} /></span><strong>ไม่มีคำร้อง API ที่รอพิจารณา</strong><p>คำร้องจากร้านค้า บริษัท และพาร์ตเนอร์จะแสดงที่นี่</p></div></div>}
  </div>;
}
