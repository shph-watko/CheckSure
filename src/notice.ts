export type NoticeType = "success" | "error" | "info" | "warning";

export interface NoticePayload {
  type: NoticeType;
  message: string;
}

function publish(type: NoticeType, message: unknown): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<NoticePayload>("checksure:notice", {
    detail: { type, message: String(message ?? "") },
  }));
}

// Shared notification API for every page. The app shell renders the actual
// centered dialog, so actions across the site use one consistent interaction.
export const toast = {
  success: (message: unknown) => publish("success", message),
  error: (message: unknown) => publish("error", message),
  info: (message: unknown) => publish("info", message),
  warning: (message: unknown) => publish("warning", message),
};
