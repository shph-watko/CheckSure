import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faBell, faBullhorn, faFileLines, faImage, faPenToSquare, faRotate,
  faSave, faTrashCan, faXmark, faUsers, faPaperclip,
} from "@fortawesome/free-solid-svg-icons";
import { api, apiUrl } from "./api";
import { confirmAction, toast } from "./notice";
import { RichTextEditor, type UploadedEditorialMedia } from "./RichTextEditor";
import { PushNotificationSettings } from "./NotificationsPage";

type Mode = "articles" | "announcements" | "notifications";
type DocumentValue = JSONContent;

interface ContentItem {
  id: string;
  slug?: string;
  title: string;
  summary?: string;
  category?: string;
  body_json?: string | JSONContent | null;
  body_markdown?: string | null;
  is_published?: number;
  status?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  show_on_home?: number;
  published_at?: string | null;
  updated_at?: string;
}
interface AdminUser { id: string; email: string; display_name: string }
interface PastNotification {
  id: string;
  title: string;
  body: string;
  target_type: string;
  created_at: string;
  recipient_count: number;
  push_total: number;
  push_sent: number;
  push_pending: number;
  push_failed: number;
}
interface AdminPushStatus {
  vapidConfigured: boolean;
  subscribedDevices: number;
  pending: number;
  sent: number;
  failed: number;
}
interface MediaResponse { media: UploadedEditorialMedia }

const EMPTY_DOC: DocumentValue = { type: "doc", content: [{ type: "paragraph" }] };

function readDoc(value: ContentItem["body_json"], markdown?: string | null): DocumentValue {
  if (value && typeof value === "object" && "type" in value) return value as DocumentValue;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as DocumentValue;
      if (parsed && parsed.type === "doc") return parsed;
    } catch { /* older markdown content is converted below */ }
  }
  const text = (markdown ?? "").trim();
  if (!text) return EMPTY_DOC;
  return {
    type: "doc",
    content: text.split(/\n\s*\n/).map((paragraph) => ({
      type: "paragraph",
      content: [{ type: "text", text: paragraph.replace(/\n/g, " ") }],
    })),
  };
}

function localDateTime(value?: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function isoDateTime(value: string): string | null {
  return value ? new Date(value).toISOString() : null;
}

function AdminField({ label, children, full = false }: { label: string; children: ReactNode; full?: boolean }) {
  return <label className={"admin-content-field" + (full ? " full" : "")}><span>{label}</span>{children}</label>;
}

export default function AdminContentManager({ mode }: { mode: Mode }) {
  const isArticles = mode === "articles";
  const isAnnouncements = mode === "announcements";
  const [items, setItems] = useState<ContentItem[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [history, setHistory] = useState<PastNotification[]>([]);
  const [pushStatus, setPushStatus] = useState<AdminPushStatus | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState("ความรู้ทั่วไป");
  const [status, setStatus] = useState("draft");
  const [showOnHome, setShowOnHome] = useState(true);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [bodyJson, setBodyJson] = useState<DocumentValue>(EMPTY_DOC);
  const [busy, setBusy] = useState(false);

  const [noticeText, setNoticeText] = useState("");
  const [targetType, setTargetType] = useState<"all" | "selected">("all");
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [imageMediaId, setImageMediaId] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      if (isArticles) {
        const response = await api<{ articles: ContentItem[] }>("/api/admin/articles");
        setItems(response.articles);
      } else if (isAnnouncements) {
        const response = await api<{ announcements: ContentItem[] }>("/api/admin/announcements");
        setItems(response.announcements);
      } else {
        const [n, u, push] = await Promise.all([
          api<{ notifications: PastNotification[] }>("/api/admin/notifications"),
          api<{ users: AdminUser[] }>("/api/admin/users"),
          api<AdminPushStatus>("/api/admin/push/status"),
        ]);
        setHistory(n.notifications);
        setUsers(u.users);
        setPushStatus(push);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "โหลดข้อมูลไม่สำเร็จ");
    }
  }, [isArticles, isAnnouncements]);

  useEffect(() => { void load(); }, [load]);

  const filteredUsers = useMemo(() => {
    const q = userQuery.trim().toLowerCase();
    if (!q) return users;
    return users.filter((user) => (user.display_name + " " + user.email).toLowerCase().includes(q));
  }, [users, userQuery]);

  const resetEditor = () => {
    setSelectedId(null);
    setTitle("");
    setSlug("");
    setSummary("");
    setCategory("ความรู้ทั่วไป");
    setStatus("draft");
    setShowOnHome(true);
    setStartsAt("");
    setEndsAt("");
    setBodyJson(EMPTY_DOC);
  };

  const editItem = (item: ContentItem) => {
    setSelectedId(item.id);
    setTitle(item.title);
    setSlug(item.slug ?? "");
    setSummary(item.summary ?? "");
    setCategory(item.category ?? "ความรู้ทั่วไป");
    setStatus(item.status ?? (item.is_published ? "published" : "draft"));
    setShowOnHome(item.show_on_home !== 0);
    setStartsAt(localDateTime(item.starts_at));
    setEndsAt(localDateTime(item.ends_at));
    setBodyJson(readDoc(item.body_json, item.body_markdown));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const uploadMedia = async (file: File): Promise<UploadedEditorialMedia> => {
    const form = new FormData();
    form.append("file", file);
    const response = await api<MediaResponse>("/api/admin/media", { method: "POST", body: form });
    return response.media;
  };

  const saveContent = async () => {
    if (title.trim().length < 5) {
      toast.error("กรุณากรอกชื่อเรื่องอย่างน้อย 5 ตัวอักษร");
      return;
    }
    if (isArticles && !/^[a-z0-9-]{3,100}$/.test(slug)) {
      toast.error("Slug ใช้ a-z, 0-9 และขีดกลาง 3–100 ตัวอักษร");
      return;
    }
    setBusy(true);
    try {
      if (isArticles) {
        const payload = {
          slug, title: title.trim(), summary: summary.trim(), category: category.trim(),
          bodyJson, isPublished: status === "published",
        };
        if (selectedId) {
          await api("/api/admin/articles/" + selectedId, { method: "PATCH", body: JSON.stringify(payload) });
        } else {
          await api("/api/admin/articles", { method: "POST", body: JSON.stringify(payload) });
        }
      } else {
        const payload = {
          title: title.trim(), summary: summary.trim(), bodyJson, status,
          startsAt: isoDateTime(startsAt), endsAt: isoDateTime(endsAt), showOnHome,
        };
        if (selectedId) {
          await api("/api/admin/announcements/" + selectedId, { method: "PATCH", body: JSON.stringify(payload) });
        } else {
          await api("/api/admin/announcements", { method: "POST", body: JSON.stringify(payload) });
        }
      }
      toast.success(selectedId ? "บันทึกการแก้ไขแล้ว" : "สร้างเนื้อหาแล้ว");
      resetEditor();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "บันทึกเนื้อหาไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const deleteItem = async (item: ContentItem) => {
    const confirmed = await confirmAction(
      "การลบเนื้อหานี้ไม่สามารถย้อนกลับได้",
      "ยืนยันการลบเนื้อหา",
      "ลบเนื้อหา",
    );
    if (!confirmed) return;
    try {
      const endpoint = isArticles ? "/api/admin/articles/" : "/api/admin/announcements/";
      await api(endpoint + item.id, { method: "DELETE" });
      toast.success("ลบเนื้อหาแล้ว");
      if (selectedId === item.id) resetEditor();
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ลบเนื้อหาไม่สำเร็จ");
    }
  };

  const uploadNotificationImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      if (!file.type.startsWith("image/")) throw new Error("กรุณาเลือกไฟล์รูปภาพ");
      const media = await uploadMedia(file);
      setImageMediaId(media.id);
      setImagePreview(apiUrl(media.url));
      toast.success("อัปโหลดรูปภาพประกอบแล้ว");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "อัปโหลดรูปภาพไม่สำเร็จ");
    }
    event.target.value = "";
  };

  const retryPush = async (notificationId: string) => {
    setRetryingId(notificationId);
    try {
      const result = await api<{ pending: number; failed: number; message: string }>(
        "/api/admin/notifications/" + notificationId + "/retry",
        { method: "POST" },
      );
      if (result.pending > 0) toast.success("เข้าคิวส่งซ้ำ " + result.pending.toLocaleString("th-TH") + " อุปกรณ์แล้ว");
      else toast.info(result.message);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งซ้ำไม่สำเร็จ");
    } finally {
      setRetryingId(null);
    }
  };

  const sendNotification = async () => {
    if (title.trim().length < 3 || noticeText.trim().length < 3) {
      toast.error("กรุณากรอกหัวข้อและข้อความแจ้งเตือน");
      return;
    }
    if (targetType === "selected" && selectedUsers.length === 0) {
      toast.error("กรุณาเลือกผู้รับอย่างน้อยหนึ่งคน");
      return;
    }
    setBusy(true);
    try {
      const response = await api<{
        recipientCount: number;
        push: { queued: number };
      }>("/api/admin/notifications", {
        method: "POST",
        body: JSON.stringify({
          title: title.trim(),
          body: noticeText.trim(),
          urlPath: "/notifications",
          targetType,
          userIds: targetType === "selected" ? selectedUsers : [],
          imageMediaId,
        }),
      });
      const result = response.push;
      toast.success(
        "ส่ง Inbox ถึง " + response.recipientCount.toLocaleString("th-TH") +
        " บัญชีแล้ว · เข้าคิว Web Push " + result.queued.toLocaleString("th-TH") + " อุปกรณ์",
      );
      setTitle("");
      setNoticeText("");
      setSelectedUsers([]);
      setImageMediaId(null);
      setImagePreview(null);
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งการแจ้งเตือนไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  if (mode === "notifications") {
    return <div className="admin-communications">
      <PushNotificationSettings />
      <section className="panel admin-push-status">
        <div className="admin-push-status-head">
          <strong>สถานะระบบ Web Push</strong>
          <span className={pushStatus?.vapidConfigured ? "status-pill green" : "status-pill red"}>
            {pushStatus?.vapidConfigured ? "VAPID พร้อมใช้งาน" : "ยังไม่ได้ตั้งค่า VAPID"}
          </span>
        </div>
        <div className="admin-push-status-grid">
          <span><b>{(pushStatus?.subscribedDevices ?? 0).toLocaleString("th-TH")}</b> อุปกรณ์ที่สมัคร</span>
          <span><b>{(pushStatus?.pending ?? 0).toLocaleString("th-TH")}</b> รอส่ง</span>
          <span><b>{(pushStatus?.sent ?? 0).toLocaleString("th-TH")}</b> ส่งถึงบริการ Push แล้ว</span>
          <span><b>{(pushStatus?.failed ?? 0).toLocaleString("th-TH")}</b> ล้มเหลว</span>
        </div>
        <p>การส่ง Push จะแสดงบนอุปกรณ์ที่เปิดอนุญาตการแจ้งเตือนและสมัครรับไว้เท่านั้น สมาชิกที่ยังไม่สมัครจะได้รับข้อความใน Inbox ภายในเว็บไซต์</p>
      </section>
      <section className="panel admin-editor-panel">
        <div className="admin-editor-heading">
          <div><span className="eyebrow">SEND NOTICE</span><h3><FontAwesomeIcon icon={faBell}/> สร้างการแจ้งเตือน</h3><p>ส่งเข้า Inbox ของสมาชิก และส่ง Web Push ไปยังอุปกรณ์ที่อนุญาตแล้ว</p></div>
        </div>
        <div className="admin-content-grid">
          <AdminField label="หัวข้อการแจ้งเตือน" full><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="เช่น รายงานของคุณได้รับการอนุมัติ"/></AdminField>
          <AdminField label="ข้อความ" full><textarea rows={3} maxLength={500} value={noticeText} onChange={(event) => setNoticeText(event.target.value)} placeholder="รายละเอียดแจ้งเตือนสั้น ๆ"/></AdminField>
          <AdminField label="กลุ่มผู้รับ"><select value={targetType} onChange={(event) => setTargetType(event.target.value as "all" | "selected")}><option value="all">สมาชิกทั้งหมด</option><option value="selected">เลือกสมาชิกเอง</option></select></AdminField>
          <AdminField label="รูปภาพประกอบ" full>
            <div className="admin-media-picker">
              <label className="button button-outline button-small"><FontAwesomeIcon icon={faImage}/> เลือกรูปภาพ<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void uploadNotificationImage(event)}/></label>
              <small>JPG, PNG หรือ WebP · ไม่เกิน 10 MB</small>
            </div>
            {imagePreview && <div className="admin-notification-image-preview"><img src={imagePreview} alt="ตัวอย่างรูปแจ้งเตือน" crossOrigin="use-credentials"/><button type="button" className="button button-quiet button-small" onClick={() => { setImageMediaId(null); setImagePreview(null); }}>นำรูปออก</button></div>}
          </AdminField>
        </div>
        {targetType === "selected" && <div className="admin-recipient-picker">
          <div className="recipient-picker-head"><strong>เลือกผู้รับ ({selectedUsers.length})</strong><input value={userQuery} onChange={(event) => setUserQuery(event.target.value)} placeholder="ค้นหาชื่อหรืออีเมล"/></div>
          <div className="recipient-list">{filteredUsers.map((user) => <label key={user.id}><input type="checkbox" checked={selectedUsers.includes(user.id)} onChange={(event) => setSelectedUsers((current) => event.target.checked ? [...current, user.id] : current.filter((id) => id !== user.id))}/><span><strong>{user.display_name}</strong><small>{user.email}</small></span></label>)}</div>
        </div>}
        <div className="admin-editor-actions"><button type="button" className="button button-primary" disabled={busy} onClick={() => void sendNotification()}>{busy ? "กำลังส่ง..." : <><FontAwesomeIcon icon={faBell}/> ส่งการแจ้งเตือน</>}</button></div>
      </section>
      <section className="admin-history-section">
        <div className="section-heading"><h3>ประวัติการแจ้งเตือน</h3><button className="button button-outline button-small" onClick={() => void load()}><FontAwesomeIcon icon={faRotate}/> รีเฟรช</button></div>
        <div className="admin-content-list">{history.map((item) => <div className="panel admin-content-row admin-notification-history-row" key={item.id}>
          <div className="admin-content-row-copy">
            <strong>{item.title}</strong><p>{item.body}</p>
            <small>{item.target_type === "all" ? "สมาชิกทั้งหมด" : item.recipient_count + " บัญชี"} · {new Date(item.created_at).toLocaleString("th-TH")}</small>
            <div className="push-delivery-summary">
              <span><b>{item.recipient_count.toLocaleString("th-TH")}</b> Inbox</span>
              <span><b>{item.push_total.toLocaleString("th-TH")}</b> อุปกรณ์ที่เข้าคิว</span>
              <span className="push-delivery-sent"><b>{item.push_sent.toLocaleString("th-TH")}</b> ส่งถึงบริการ Push แล้ว</span>
              <span className="push-delivery-pending"><b>{item.push_pending.toLocaleString("th-TH")}</b> รอส่ง</span>
              <span className="push-delivery-failed"><b>{item.push_failed.toLocaleString("th-TH")}</b> ล้มเหลว</span>
            </div>
            {item.push_total === 0 && <div className="push-delivery-help">ยังไม่มีอุปกรณ์ที่สมัครรับ Web Push ในกลุ่มผู้รับนี้ การแจ้งเตือนยังอยู่ใน Inbox เท่านั้น</div>}
            {(item.push_failed > 0 || item.push_total === 0) && <button type="button" className="button button-outline button-small push-retry-button" disabled={retryingId === item.id} onClick={() => void retryPush(item.id)}>
              <FontAwesomeIcon icon={faRotate}/> {retryingId === item.id ? "กำลังส่งซ้ำ..." : item.push_total === 0 ? "ส่ง Push ไปยังอุปกรณ์ที่สมัครตอนนี้" : "ส่งซ้ำรายการที่ล้มเหลว"}
            </button>}
          </div>
        </div>)}</div>
      </section>
    </div>;
  }

  return <div className="admin-communications">
    <section className="panel admin-editor-panel">
      <div className="admin-editor-heading">
        <div>
          <span className="eyebrow">{isArticles ? "KNOWLEDGE MANAGEMENT" : "HOMEPAGE ANNOUNCEMENT"}</span>
          <h3><FontAwesomeIcon icon={isArticles ? faFileLines : faBullhorn}/> {selectedId ? "แก้ไขเนื้อหา" : isArticles ? "เพิ่มข่าวสาร / ความรู้" : "สร้างประกาศหน้าแรก"}</h3>
          <p>จัดรูปแบบเหมือนโปรแกรมเอกสาร พร้อมภาพและไฟล์แนบ</p>
        </div>
        {selectedId && <button className="button button-outline button-small" onClick={resetEditor}><FontAwesomeIcon icon={faXmark}/> ยกเลิกการแก้ไข</button>}
      </div>
      <div className="admin-content-grid">
        <AdminField label="ชื่อเรื่อง" full><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={180} placeholder="หัวข้อเนื้อหา"/></AdminField>
        <AdminField label="คำโปรย / สรุป" full><textarea rows={2} value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={300} placeholder="คำอธิบายสั้น ๆ"/></AdminField>
        {isArticles && <>
          <AdminField label="Slug (URL)"><input value={slug} onChange={(event) => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} maxLength={100} placeholder="how-to-check"/></AdminField>
          <AdminField label="หมวดหมู่"><input value={category} onChange={(event) => setCategory(event.target.value)} maxLength={60}/></AdminField>
          <AdminField label="สถานะ"><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="draft">ฉบับร่าง</option><option value="published">เผยแพร่</option></select></AdminField>
        </>}
        {isAnnouncements && <>
          <AdminField label="สถานะ"><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="draft">ฉบับร่าง</option><option value="published">เผยแพร่</option><option value="archived">เก็บเข้าคลัง</option></select></AdminField>
          <AdminField label="เริ่มแสดง"><input type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)}/></AdminField>
          <AdminField label="สิ้นสุดการแสดง"><input type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)}/></AdminField>
          <AdminField label="แสดงบนหน้าแรก"><select value={showOnHome ? "yes" : "no"} onChange={(event) => setShowOnHome(event.target.value === "yes")}><option value="yes">แสดง</option><option value="no">ไม่แสดง</option></select></AdminField>
        </>}
      </div>
      <div className="admin-rich-editor-label"><strong>เนื้อหา</strong><small>รองรับหัวข้อ ตัวหนา ตัวเอียง สีข้อความ การจัดแนว รายการ ตาราง รูปภาพ และไฟล์แนบ</small></div>
      <RichTextEditor value={bodyJson} onChange={setBodyJson} onUploadMedia={uploadMedia}/>
      <div className="admin-editor-actions"><button type="button" className="button button-primary" disabled={busy} onClick={() => void saveContent()}>{busy ? "กำลังบันทึก..." : <><FontAwesomeIcon icon={faSave}/> {selectedId ? "บันทึกการแก้ไข" : "บันทึกเนื้อหา"}</>}</button></div>
    </section>
    <section className="admin-history-section">
      <div className="section-heading"><h3>{isArticles ? "ข่าวสารและความรู้ทั้งหมด" : "ประกาศทั้งหมด"}</h3><button className="button button-outline button-small" onClick={() => void load()}><FontAwesomeIcon icon={faRotate}/> รีเฟรช</button></div>
      <div className="admin-content-list">{items.map((item) => <div className="panel admin-content-row" key={item.id}>
        <div className="admin-content-row-copy"><strong>{item.title}</strong><p>{item.summary}</p><small>{isArticles ? item.slug : item.show_on_home ? "แสดงหน้าแรก" : "ไม่แสดงหน้าแรก"} · {isArticles ? item.is_published ? "เผยแพร่" : "ฉบับร่าง" : item.status}</small></div>
        <div className="admin-content-row-actions"><button className="button button-outline button-small" onClick={() => editItem(item)}><FontAwesomeIcon icon={faPenToSquare}/> แก้ไข</button><button className="button button-quiet button-small danger-action" onClick={() => void deleteItem(item)}><FontAwesomeIcon icon={faTrashCan}/> ลบ</button></div>
      </div>)}</div>
    </section>
  </div>;
}
