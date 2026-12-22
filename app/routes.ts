import { index, type RouteConfig, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("add", "routes/add.tsx"),
  route("me", "routes/me.tsx"),
  route("admin", "routes/admin.tsx"),
  route("privacy", "routes/privacy.tsx"),
  route("terms", "routes/terms.tsx"),
  route("contact", "routes/contact.tsx"),
  route("auth/google", "routes/auth.google.ts"),
  route("auth/google/callback", "routes/auth.google.callback.ts"),
  route("auth/logout", "routes/auth.logout.ts"),
  route("api/benches", "routes/api.benches.ts"),
  route("api/benches/:id", "routes/api.benches.detail.ts"),
  route("api/benches/:id/report", "routes/api.benches.report.ts"),
  route("api/benches/:id/visit", "routes/api.benches.visit.ts"),
  route("api/benches/:id/missing", "routes/api.benches.missing.ts"),
  route("photos/:key/:size", "routes/photos.ts"),
] satisfies RouteConfig;
