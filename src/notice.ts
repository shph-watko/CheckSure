import Swal from "sweetalert2";
import "sweetalert2/dist/sweetalert2.min.css";

type NoticeKind = "success" | "error" | "info" | "warning";

const titles: Record<NoticeKind, string> = {
  success: "ดำเนินการสำเร็จ",
  error: "เกิดข้อผิดพลาด",
  info: "แจ้งให้ทราบ",
  warning: "โปรดตรวจสอบ",
};

function showNotice(type: NoticeKind, message: unknown): void {
  const text = String(message ?? "");
  void Swal.fire({
    icon: type,
    title: titles[type],
    text,
    position: "center",
    heightAuto: false,
    showCloseButton: true,
    showConfirmButton: true,
    confirmButtonText: "ตกลง",
    buttonsStyling: false,
    allowOutsideClick: true,
    customClass: {
      popup: "checksure-swal-popup",
      icon: "checksure-swal-icon",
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
    icon: "warning",
    title,
    text: message,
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
      icon: "checksure-swal-icon",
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
