import Swal from "sweetalert2";
import "sweetalert2/dist/sweetalert2.min.css";
import { icon } from "@fortawesome/fontawesome-svg-core";
import {
  faCircleCheck,
  faCircleExclamation,
  faCircleInfo,
  faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";

type NoticeKind = "success" | "error" | "info" | "warning";

const noticeTitles: Record<NoticeKind, string> = {
  success: "ดำเนินการสำเร็จ",
  error: "เกิดข้อผิดพลาด",
  info: "แจ้งให้ทราบ",
  warning: "โปรดตรวจสอบ",
};

const noticeIcons = {
  success: faCircleCheck,
  error: faCircleExclamation,
  info: faCircleInfo,
  warning: faTriangleExclamation,
};

function iconHtml(kind: NoticeKind): string {
  return icon(noticeIcons[kind], { styles: { width: "1em", height: "1em" } }).html.join("");
}

function showNotice(type: NoticeKind, message: unknown): void {
  void Swal.fire({
    title: noticeTitles[type],
    text: String(message ?? ""),
    iconHtml: iconHtml(type),
    position: "center",
    heightAuto: false,
    showCloseButton: true,
    showConfirmButton: true,
    confirmButtonText: "ตกลง",
    buttonsStyling: false,
    allowOutsideClick: true,
    customClass: {
      popup: "checksure-swal-popup",
      icon: `checksure-swal-icon checksure-swal-${type}`,
      title: "checksure-swal-title",
      htmlContainer: "checksure-swal-message",
      actions: "checksure-swal-actions",
      confirmButton: "checksure-swal-confirm",
      closeButton: "checksure-swal-close",
    },
  });
}

export async function confirmAction(
  message: string,
  title = "ยืนยันการดำเนินการ",
  confirmText = "ยืนยัน",
): Promise<boolean> {
  const result = await Swal.fire({
    title,
    text: message,
    iconHtml: iconHtml("warning"),
    position: "center",
    heightAuto: false,
    showCloseButton: true,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: "ยกเลิก",
    reverseButtons: true,
    buttonsStyling: false,
    allowOutsideClick: true,
    customClass: {
      popup: "checksure-swal-popup",
      icon: "checksure-swal-icon checksure-swal-warning",
      title: "checksure-swal-title",
      htmlContainer: "checksure-swal-message",
      actions: "checksure-swal-actions",
      confirmButton: "checksure-swal-confirm",
      cancelButton: "checksure-swal-cancel",
      closeButton: "checksure-swal-close",
    },
  });
  return result.isConfirmed;
}

export const toast = {
  success: (message: unknown) => showNotice("success", message),
  error: (message: unknown) => showNotice("error", message),
  info: (message: unknown) => showNotice("info", message),
  warning: (message: unknown) => showNotice("warning", message),
};
