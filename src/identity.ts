export type Identity = Readonly<{
  audience: "anonymous" | "team" | "customer" | "service";
  userId?: string;
  email?: string;
  name?: string;
  groups: readonly string[];
  roles: readonly string[];
  requestId: string;
}>;

const list = (v: string | undefined) => (v ?? "").split(",").filter(Boolean);

export const identity = (h: (name: string) => string | undefined): Identity => ({
  audience: (h("x-whisk-audience") as Identity["audience"]) ?? "anonymous",
  userId: h("x-whisk-user-id"),
  email: h("x-whisk-email"),
  name: h("x-whisk-name"),
  groups: list(h("x-whisk-groups")),
  roles: list(h("x-whisk-roles")),
  requestId: h("x-whisk-request-id") ?? "",
});

export const authorName = (id: Identity) => id.name || id.email || "staff";
export const canPost = (id: Identity) => id.audience === "team";
export const canAdmin = (id: Identity) => canPost(id) && (id.roles.includes("owner") || id.roles.includes("admin") || id.groups.includes("status-admins"));

const GUEST: Identity = {
  audience: "team",
  userId: "demo-guest",
  email: "guest@example.com",
  name: "Guest",
  groups: ["status-admins"],
  roles: ["member"],
  requestId: "",
};

export const withGuest = (demo: boolean, id: Identity, hasCookie: boolean): Identity =>
  demo && id.audience !== "team" && hasCookie ? { ...GUEST, requestId: id.requestId } : id;

export const isGuest = (demo: boolean, id: Identity) => demo && id.userId === GUEST.userId;

export const hasGuestPass = (plain: string | undefined, secured: string | undefined) => plain === "1" || secured === "1";
