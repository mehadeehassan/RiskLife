export type ManagedUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: "donor" | "volunteer" | "admin";
  status: "active" | "blocked";
};

export type AccountAction =
  | { kind: "role"; user: ManagedUser; role: ManagedUser["role"] }
  | { kind: "status"; user: ManagedUser; status: "active" | "blocked" };

export type UserRowAction =
  | {
      kind: "role";
      role: ManagedUser["role"];
      label: "Make Donor" | "Make Volunteer" | "Make Admin";
      icon: "HeartHandshake" | "UsersRound" | "ShieldCheck";
      className: string;
    }
  | {
      kind: "status";
      status: "active" | "blocked";
      label: "Block" | "Unblock";
      icon: "Ban" | "UserRoundCheck";
      className: string;
    };

const roleBadges = {
  donor: {
    label: "Donor",
    className: "border border-sky-200 bg-sky-50 text-sky-900",
  },
  volunteer: {
    label: "Volunteer",
    className: "border border-violet-200 bg-violet-50 text-violet-900",
  },
  admin: {
    label: "Admin",
    className: "border border-amber-200 bg-amber-50 text-amber-950",
  },
} as const;

const statusBadges = {
  active: {
    label: "Active",
    className: "border border-emerald-200 bg-emerald-50 text-emerald-900",
  },
  blocked: {
    label: "Blocked",
    className: "border border-rose-200 bg-rose-50 text-rose-900",
  },
} as const;

const roleActionStyles = {
  donor: "border-sky-200 bg-sky-50 text-sky-900 hover:bg-sky-100 focus-visible:ring-sky-600",
  volunteer:
    "border-violet-200 bg-violet-50 text-violet-900 hover:bg-violet-100 focus-visible:ring-violet-600",
  admin:
    "border-amber-200 bg-amber-50 text-amber-950 hover:bg-amber-100 focus-visible:ring-amber-700",
} as const;

const statusActionStyles = {
  block:
    "border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100 focus-visible:ring-rose-600",
  unblock:
    "border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 focus-visible:ring-emerald-600",
} as const;

export function accountListView(
  loading: boolean,
  error: string,
  users: ManagedUser[] | undefined,
): "loading" | "error" | "empty" | "results" {
  if (loading) return "loading";
  if (error) return "error";
  return users?.length ? "results" : "empty";
}

export function roleBadgePresentation(role: ManagedUser["role"]) {
  return roleBadges[role];
}

export function statusBadgePresentation(status: ManagedUser["status"]) {
  return statusBadges[status];
}

function roleChangeOptions(current: ManagedUser["role"]) {
  return (["donor", "volunteer", "admin"] as const).filter((role) => role !== current);
}

export function userRowActions(
  user: ManagedUser,
  isSelf: boolean,
  activeAdminCount: number,
): UserRowAction[] {
  if (isSelf) return [];
  if (user.status === "blocked")
    return [{
      kind: "status",
      status: "active",
      label: "Unblock",
      icon: "UserRoundCheck",
      className: statusActionStyles.unblock,
    }];
  if (user.role === "admin" && activeAdminCount <= 1) return [];

  return [
    ...roleChangeOptions(user.role).map((role) => ({
      kind: "role" as const,
      role,
      label: role === "donor"
        ? ("Make Donor" as const)
        : role === "volunteer"
          ? ("Make Volunteer" as const)
          : ("Make Admin" as const),
      icon: role === "donor"
        ? ("HeartHandshake" as const)
        : role === "volunteer"
          ? ("UsersRound" as const)
          : ("ShieldCheck" as const),
      className: roleActionStyles[role],
    })),
    {
      kind: "status",
      status: "blocked",
      label: "Block",
      icon: "Ban",
      className: statusActionStyles.block,
    },
  ];
}

export function accountActionConfirmation(action: AccountAction) {
  if (action.kind === "role")
    return `Change ${action.user.name}'s role to ${action.role}? This updates the account's permissions.`;
  if (action.status === "blocked")
    return `Block ${action.user.name}? Their active sessions will be revoked and protected access denied.`;
  return `Unblock ${action.user.name}? They will need to sign in again to create a new session.`;
}
