import { useCallback, useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faBell, faBellSlash, faCircleCheck, faCircleInfo, faSpinner, faVial } from "@fortawesome/free-solid-svg-icons";
import { api, apiUrl } from "./api";
import { toast } from "./notice";

function decodeBase64Url(value: string): Uint8Array {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export function PushNotificationSettings() {
  const [supported, setSupported] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);

  useEffect(() => {
    const available = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    setSupported(available);
    if (!available) return;
    setPermission(Notification.permission);
    void (async () => {
      try {
        const key = await api<{ publicKey: string }>("/api/push/public-key");
        setConfigured(Boolean(key.publicKey));
        const registration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
        const subscription = await registration.pushManager.getSubscription();
        setEnabled(Boolean(subscription));
        if (subscription && key.publicKey) {
          const expected = decodeBase64Url(key.publicKey);
          const current = subscription.options.applicationServerKey;
          const actual = current ? new Uint8Array(current) : new Uint8Array();
          setNeedsRefresh(actual.length !== expected.length || actual.some((byte, index) => byte !== expected[index]));
        } else {
          setNeedsRefresh(false);
        }
      } catch {
        setConfigured(false);
        setEnabled(false);
        setNeedsRefresh(false);
      }
    })();
  }, []);

  const enable = useCallback(async () => {
    setBusy(true);
    try {
      if (!supported) throw new Error("เบราว์เซอร์นี้ยังไม่รองรับ Web Push");
      if (!configured) throw new Error("ระบบยังไม่ได้ตั้งค่า VAPID key กรุณาติดต่อผู้ดูแลระบบ");
      const key = await api<{ publicKey: string }>("/api/push/public-key");
      if (!key.publicKey) throw new Error("ระบบยังไม่ได้ตั้งค่ากุญแจ Web Push");
      const permissionResult = await Notification.requestPermission();
      setPermission(permissionResult);
      if (permissionResult !== "granted") throw new Error("คุณยังไม่ได้อนุญาตการแจ้งเตือนจากเบราว์เซอร์");
      const registration = await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL });
      await navigator.serviceWorker.ready;
      const expectedKey = decodeBase64Url(key.publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const current = subscription.options.applicationServerKey;
        const actual = current ? new Uint8Array(current) : new Uint8Array();
        const sameKey = actual.length === expectedKey.length && actual.every((byte, index) => byte === expectedKey[index]);
        if (!sameKey) {
          await api("/api/me/push-subscriptions", { method: "DELETE", body: JSON.stringify(subscription.toJSON()) });
          await subscription.unsubscribe();
          subscription = null;
        }
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKey as BufferSource,
        });
      }
      await api("/api/me/push-subscriptions", { method: "POST", body: JSON.stringify(subscription.toJSON()) });
      setEnabled(true);
      setNeedsRefresh(false);
      toast.success("ลงทะเบียนการแจ้งเตือนบนอุปกรณ์นี้แล้ว ระบบจะส่งแจ้งเตือนที่ยังไม่ได้อ่านให้เครื่องนี้ด้วย");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "เปิดการแจ้งเตือนไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }, [supported, configured]);

  const disable = useCallback(async () => {
    setBusy(true);
    try {
      const registration = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL);
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        await api("/api/me/push-subscriptions", { method: "DELETE", body: JSON.stringify(subscription.toJSON()) });
        await subscription.unsubscribe();
      }
      setEnabled(false);
      toast.success("ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ปิดการแจ้งเตือนไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }, []);

  const sendTest = useCallback(async () => {
    setTestBusy(true);
    try {
      const result = await api<{
        pushQueued: number;
        pushSent: number;
        pushPending: number;
        pushFailed: number;
        pushRetried: number;
        pushError: string | null;
      }>("/api/me/push-subscriptions/test", { method: "POST" });
      if (!result.pushQueued) {
        throw new Error("ไม่พบอุปกรณ์ที่สมัครรับ Push กรุณาอัปเดตกุญแจการแจ้งเตือนแล้วลองใหม่");
      }
      if (result.pushSent > 0) {
        toast.success("Push Service รับการแจ้งเตือนทดสอบแล้ว กรุณาตรวจสอบแถบแจ้งเตือนของโทรศัพท์");
      } else if (result.pushFailed > 0) {
        toast.error("ส่ง Web Push ไม่สำเร็จ: " + (result.pushError ?? "บริการ Push ปฏิเสธคำขอ กรุณาตรวจสอบสิทธิ์การแจ้งเตือนหรือสมัครอุปกรณ์ใหม่"));
      } else if (result.pushError || result.pushRetried > 0) {
        toast.error("บริการ Push ปฏิเสธการส่ง: " + (result.pushError ?? "การส่งยังไม่สำเร็จ กรุณาลองใหม่"));
      } else if (result.pushPending > 0) {
        toast.info("การแจ้งเตือนยังอยู่ในคิว กรุณารอสักครู่แล้วตรวจสอบอีกครั้ง");
      } else {
        toast.error("ไม่พบผลการส่ง Push จากอุปกรณ์นี้");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "ส่งการแจ้งเตือนทดสอบไม่สำเร็จ");
    } finally {
      setTestBusy(false);
    }
  }, []);

  return <section className="push-settings panel">
    <div className="push-settings-copy">
      <span className="push-settings-icon"><FontAwesomeIcon icon={faBell} /></span>
      <div>
        <strong>การแจ้งเตือนบนอุปกรณ์</strong>
        <p>{!supported ? "เบราว์เซอร์นี้ไม่รองรับ Web Push หรือไม่ได้เปิดผ่าน HTTPS" : !configured ? "ผู้ดูแลระบบยังไม่ได้ตั้งค่า VAPID keys สำหรับส่ง Web Push" : enabled ? "อุปกรณ์นี้พร้อมรับการแจ้งเตือนเมื่อมีการอัปเดตสถานะหรือข่าวสาร" : permission === "denied" ? "คุณปิดสิทธิ์การแจ้งเตือนในเบราว์เซอร์แล้ว" : "อนุญาตเพื่อรับแจ้งเตือนเมื่อรายงานได้รับการอนุมัติหรือมีข่าวสารใหม่"}</p>
      </div>
    </div>
    {!supported ? <span className="push-unavailable"><FontAwesomeIcon icon={faCircleInfo}/> ไม่รองรับ</span> : enabled && !needsRefresh
      ? <button className="button button-outline button-small" disabled={busy} onClick={() => void disable()}><FontAwesomeIcon icon={faBellSlash}/> ปิดการแจ้งเตือน</button>
      : <button className="button button-primary button-small" disabled={busy || permission === "denied" || !configured} onClick={() => void enable()}>{busy ? <FontAwesomeIcon icon={faSpinner} spin/> : <FontAwesomeIcon icon={faBell}/>} {needsRefresh ? "อัปเดตกุญแจการแจ้งเตือน" : "เปิดการแจ้งเตือน"}</button>}
    {enabled && needsRefresh && <span className="push-unavailable">ต้องอัปเดต subscription เพื่อรับแจ้งเตือน</span>}
    {enabled && !needsRefresh && <div className="push-settings-actions">
      <span className="push-enabled"><FontAwesomeIcon icon={faCircleCheck}/> เปิดใช้งาน</span>
      <button className="button button-outline button-small" disabled={testBusy} onClick={() => void sendTest()}>{testBusy ? <FontAwesomeIcon icon={faSpinner} spin/> : <FontAwesomeIcon icon={faVial}/>} ส่งทดสอบ</button>
    </div>}
  </section>;
}

export interface NotificationItem {
  id: string;
  notificationType: string;
  title: string;
  body: string;
  urlPath: string | null;
  imageUrl: string | null;
  createdAt: string;
  readAt: string | null;
}

export default function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ notifications: NotificationItem[] }>("/api/me/notifications");
      setItems(result.notifications);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "โหลดการแจ้งเตือนไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const openItem = async (item: NotificationItem) => {
    try {
      if (!item.readAt) {
        await api(`/api/me/notifications/${item.id}/read`, { method: "PATCH" });
        setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, readAt: new Date().toISOString() } : entry));
      }
      if (item.urlPath) window.location.assign(item.urlPath.startsWith("/") ? `${import.meta.env.BASE_URL.replace(/\/$/, "")}${item.urlPath}` : item.urlPath);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "เปิดการแจ้งเตือนไม่สำเร็จ");
    }
  };

  return <div className="page-stack">
    <div className="page-title-row"><div><div className="eyebrow">NOTIFICATIONS</div><h1>การแจ้งเตือน</h1><p>ติดตามสถานะรายงานและข่าวสารจาก CheckSure</p></div></div>
    <PushNotificationSettings/>
    <div className="notification-list">
      {loading ? <div className="panel loading-state">กำลังโหลดการแจ้งเตือน...</div> : items.length ? items.map((item) => <button type="button" key={item.id} className={`notification-item panel ${item.readAt ? "is-read" : "is-unread"}`} onClick={() => void openItem(item)}>
        {item.imageUrl && <img src={apiUrl(item.imageUrl)} alt="" className="notification-item-image" crossOrigin="use-credentials"/>}
        <span className="notification-item-content"><strong>{item.title}</strong><span>{item.body}</span><small>{new Date(item.createdAt).toLocaleString("th-TH")}</small></span>
        {!item.readAt && <span className="notification-unread-dot" aria-label="ยังไม่ได้อ่าน"/>}
      </button>) : <div className="panel"><div className="empty-state"><span className="empty-icon"><FontAwesomeIcon icon={faBell}/></span><strong>ยังไม่มีการแจ้งเตือน</strong><p>เมื่อมีการเปลี่ยนแปลงสถานะรายงานหรือประกาศใหม่ การแจ้งเตือนจะแสดงที่นี่</p></div></div>}
    </div>
  </div>;
}
