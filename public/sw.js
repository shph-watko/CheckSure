self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch {
    payload = { title: "CheckSure", body: event.data?.text() || "มีการแจ้งเตือนใหม่" };
  }
  const title = typeof payload.title === "string" ? payload.title : "CheckSure";
  const scope = self.registration.scope;
  const target = (() => {
    try {
      const requested = typeof payload.url === "string" ? payload.url : scope;
      const scopeUrl = new URL(scope);
      const basePath = scopeUrl.pathname.endsWith("/") ? scopeUrl.pathname : scopeUrl.pathname + "/";
      const normalized = requested.startsWith("/") && basePath !== "/" && !requested.startsWith(basePath)
        ? basePath + requested.replace(/^\\/+/, "")
        : requested;
      const url = new URL(normalized, scopeUrl);
      return url.origin === self.location.origin ? url.href : scope;
    } catch { return scope; }
  })();
  const options = {
    body: typeof payload.body === "string" ? payload.body : "",
    icon: new URL("icon.svg", scope).href,
    badge: new URL("icon.svg", scope).href,
    tag: typeof payload.notificationId === "string" ? payload.notificationId : "checksure-update",
    renotify: false,
    data: { url: target },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data?.url;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.location.origin) && "focus" in client) {
        await client.focus();
        if (target && "navigate" in client) await client.navigate(target);
        return;
      }
    }
    if (target) await self.clients.openWindow(target);
  })());
});
