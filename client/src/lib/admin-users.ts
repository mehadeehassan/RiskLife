export type ManagedUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: "donor" | "volunteer" | "admin";
  status: "active" | "blocked";
};

export type AccountAction =
  | { kind: "role"; user: ManagedUser; role: "volunteer" | "admin" }
  | { kind: "status"; user: ManagedUser; status: "active" | "blocked" };

export type UserRowAction =
  | { kind: "role"; role: "volunteer" | "admin"; label: "Make Volunteer" | "Make Admin" }
  | { kind: "status"; status: "active" | "blocked"; label: "Block" | "Unblock" };

export function accountListView(
  loading: boolean,
  error: string,
  users: ManagedUser[] | undefined,
): "loading" | "error" | "empty" | "results" {
  if (loading) return "loading";
  if (error) return "error";
  return users?.length ? "results" : "empty";
}

export function promotionOptions(user: Pick<ManagedUser, "role" | "status">) {
  if (user.status !== "active") return [];
  if (user.role === "donor") return ["volunteer", "admin"] as const;
  if (user.role === "volunteer") return ["admin"] as const;
  return [];
}

export function userRowActions(user: ManagedUser, isSelf: boolean): UserRowAction[] {
  if (isSelf) return [];
  if (user.status === "blocked")
    return [{ kind: "status", status: "active", label: "Unblock" }];

  return [
    ...promotionOptions(user).map((role) => ({
      kind: "role" as const,
      role,
      label: role === "admin" ? ("Make Admin" as const) : ("Make Volunteer" as const),
    })),
    { kind: "status", status: "blocked", label: "Block" },
  ];
}

export function accountActionConfirmation(action: AccountAction) {
  if (action.kind === "role")
    return `Promote ${action.user.name} to ${action.role}? This gives the account additional permissions.`;
  if (action.status === "blocked")
    return `Block ${action.user.name}? Their active sessions will be revoked and protected access denied.`;
  return `Unblock ${action.user.name}? They will need to sign in again to create a new session.`;
}
