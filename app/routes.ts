import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("add", "routes/add.tsx"),
  route("me", "routes/me.tsx"),
  route("admin", "routes/admin.tsx"),
] satisfies RouteConfig;
