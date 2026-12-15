// Scoped to /notifications/ only. No fetch handler, storage, push, or payload.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const pages = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const existing = pages.find(
        (p) =>
          new URL(p.url).origin === self.location.origin &&
          new URL(p.url).pathname === "/",
      );
      if (existing) await existing.focus();
      else await self.clients.openWindow("/");
    })(),
  );
});
