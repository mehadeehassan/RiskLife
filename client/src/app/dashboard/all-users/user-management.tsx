"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, ShieldCheck, ShieldOff } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/fields";
import {
  accountActionConfirmation,
  accountListView,
  userRowActions,
  type AccountAction,
  type ManagedUser,
} from "@/lib/admin-users";
import { authClient } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";

type UserPage = { items: ManagedUser[]; page: number; pageSize: number; total: number };

const pageSize = 10;

async function request(path: string, init?: RequestInit) {
  const session = await authClient.token();
  if (!session.data?.token) throw new Error("Your session has expired. Sign in again.");
  const response = await fetch(apiBase + path, {
    ...init,
    headers: {
      Authorization: "Bearer " + session.data.token,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
    signal: init?.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(8000)])
      : AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(
      typeof body?.error === "string" ? body.error : "The request failed. Please try again.",
    );
  }
  return response.json();
}

function AccountStatusBadge({ user }: { user: ManagedUser }) {
  return (
    <Badge
      className={
        user.status === "active"
          ? "border border-emerald-200 bg-emerald-50 text-emerald-800"
          : "border border-rose-200 bg-rose-100 text-wine"
      }
    >
      {user.status === "active" ? "Active" : "Blocked"}
    </Badge>
  );
}

function RoleStatus({ user }: { user: ManagedUser }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Badge className="capitalize">{user.role}</Badge>
      <AccountStatusBadge user={user} />
    </div>
  );
}

function UserIdentity({ user }: { user: ManagedUser }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Avatar user={user} className="size-11 border border-border bg-blush/60 text-wine" />
      <div className="min-w-0">
        <p className="break-words font-semibold text-foreground">{user.name}</p>
        <p className="break-all text-sm text-muted-foreground">{user.email}</p>
      </div>
    </div>
  );
}

export function UserManagement({ adminId }: { adminId: string }) {
  const [filter, setFilter] = useState<"all" | "active" | "blocked">("active");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<UserPage>();
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [pendingAction, setPendingAction] = useState<AccountAction>();
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadUsers() {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (filter !== "all") params.set("status", filter);
      try {
        const body = (await request("/users?" + params, {
          signal: controller.signal,
        })) as UserPage;
        if (
          !Array.isArray(body.items) ||
          body.items.some((user) => !user.id || !user.name || !user.email) ||
          body.page !== page ||
          body.pageSize !== pageSize ||
          !Number.isSafeInteger(body.total)
        )
          throw new Error("The server returned an invalid user list.");
        if (!controller.signal.aborted) setResult(body);
      } catch (error) {
        if (!controller.signal.aborted)
          setLoadError(error instanceof Error ? error.message : "Could not load users.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadUsers();
    return () => controller.abort();
  }, [attempt, filter, page]);

  useEffect(() => {
    if (pendingAction) dialog.current?.showModal();
    else if (dialog.current?.open) dialog.current.close();
  }, [pendingAction]);

  function chooseFilter(value: "all" | "active" | "blocked") {
    setLoading(true);
    setLoadError("");
    setFilter(value);
    setPage(1);
    setNotice("");
  }

  function promote(user: ManagedUser, role: "volunteer" | "admin") {
    setActionError("");
    setPendingAction({ kind: "role", user, role });
  }

  function toggleStatus(user: ManagedUser, status: "active" | "blocked") {
    setActionError("");
    setPendingAction({ kind: "status", user, status });
  }

  async function confirmAction() {
    if (!pendingAction || submitting) return;
    setSubmitting(true);
    setActionError("");
    try {
      const path = `/users/${encodeURIComponent(pendingAction.user.id)}/${pendingAction.kind}`;
      const value = pendingAction.kind === "role"
        ? { role: pendingAction.role }
        : { status: pendingAction.status };
      const updated = (await request(path, {
        method: "PATCH",
        body: JSON.stringify(value),
      })) as ManagedUser;
      setResult((current) =>
        current
          ? {
              ...current,
              items: current.items.map((user) => (user.id === updated.id ? updated : user)),
            }
          : current,
      );
      setNotice(
        pendingAction.kind === "role"
          ? `${updated.name} is now a ${updated.role}.`
          : `${updated.name}'s account is ${updated.status}.`,
      );
      setPendingAction(undefined);
      setActionError("");
      if (filter !== "all" && updated.status !== filter) {
        setResult((current) =>
          current
            ? {
                ...current,
                items: current.items.filter((user) => user.id !== updated.id),
                total: Math.max(0, current.total - 1),
              }
            : current,
        );
        if (result && result.items.length === 1 && page > 1) {
          setLoading(true);
          setPage((current) => current - 1);
        }
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The action failed. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function renderActions(user: ManagedUser) {
    const self = user.id === adminId;
    const actions = userRowActions(user, self);
    return (
      <div
        role="group"
        aria-label={`Actions for ${user.name}`}
        className="flex flex-wrap gap-2"
      >
        {actions.map((action) => (
          <Button
            key={`${action.kind}-${action.kind === "role" ? action.role : action.status}`}
            variant={
              action.kind === "status" && action.status === "blocked"
                ? "destructive"
                : "outline"
            }
            size="sm"
            className="min-h-10"
            aria-label={`${action.label} ${user.name}`}
            onClick={() => {
              if (action.kind === "role") promote(user, action.role);
              else toggleStatus(user, action.status);
            }}
          >
            {action.kind === "status" &&
              (action.status === "blocked" ? (
                <ShieldOff aria-hidden="true" />
              ) : (
                <ShieldCheck aria-hidden="true" />
              ))}
            {action.label}
          </Button>
        ))}
        {self && <span className="self-center text-sm text-muted-foreground">You (current admin)</span>}
      </div>
    );
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total / pageSize)) : 1;
  const view = accountListView(loading, loadError, result?.items);

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden border-rose-100 bg-gradient-to-br from-card via-card to-blush/40">
        <p className="eyebrow">Community accounts</p>
        <h2 className="display mt-2 text-3xl text-wine sm:text-4xl">All users</h2>
        <p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">
          Review account roles and access. Role changes only promote eligible accounts.
        </p>
      </Card>

      <Card className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="w-full max-w-xs">
            <label className="mb-2 block text-sm font-semibold" htmlFor="account-status-filter">
              Filter by account status
            </label>
            <NativeSelect
              id="account-status-filter"
              value={filter}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "active" || value === "blocked" || value === "all")
                  chooseFilter(value);
              }}
            >
              <option value="active">Active accounts</option>
              <option value="blocked">Blocked accounts</option>
              <option value="all">All accounts</option>
            </NativeSelect>
          </div>
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {loading ? "Loading accounts…" : `${result?.total ?? 0} ${result?.total === 1 ? "account" : "accounts"}`}
          </p>
        </div>

        {notice && (
          <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
            {notice}
          </p>
        )}

        {view === "loading" && (
          <div role="status" aria-label="Loading users" className="space-y-3">
            {[0, 1, 2].map((item) => (
              <div key={item} className="h-20 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
            ))}
          </div>
        )}

        {view === "error" && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-destructive/30 bg-destructive/5 p-4">
            <span className="flex items-center gap-2 text-sm"><AlertCircle aria-hidden="true" /> {loadError}</span>
            <Button
              variant="outline"
              onClick={() => {
                setLoading(true);
                setLoadError("");
                setAttempt((current) => current + 1);
              }}
            >
              Retry
            </Button>
          </div>
        )}

        {view === "empty" && (
          <div className="rounded-2xl border border-dashed border-border bg-background/50 px-5 py-10 text-center">
            <p className="display text-2xl text-wine">No accounts found</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {filter === "all" ? "There are no accounts to display." : `No ${filter} accounts match this view.`}
            </p>
          </div>
        )}

        {view === "results" && result && (
          <>
            <div className="space-y-3 md:hidden">
              {result.items.map((user) => (
                <article key={user.id} className="space-y-4 rounded-2xl border border-border bg-background/70 p-4">
                  <UserIdentity user={user} />
                  <RoleStatus user={user} />
                  {renderActions(user)}
                </article>
              ))}
            </div>
            <div className="hidden overflow-x-auto rounded-2xl border border-border md:block">
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <caption className="sr-only">User accounts and administrator actions</caption>
                <thead className="bg-blush/50 text-wine">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">User</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Role</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {result.items.map((user) => (
                    <tr key={user.id}>
                      <td className="px-4 py-4"><UserIdentity user={user} /></td>
                      <td className="px-4 py-4"><Badge className="capitalize">{user.role}</Badge></td>
                      <td className="px-4 py-4"><AccountStatusBadge user={user} /></td>
                      <td className="px-4 py-4">{renderActions(user)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <p className="text-sm text-muted-foreground">Page {page} of {totalPages}</p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Previous page"
                  disabled={page <= 1 || loading}
                  onClick={() => {
                    setLoading(true);
                    setLoadError("");
                    setPage((current) => Math.max(1, current - 1));
                  }}
                >
                  <ChevronLeft aria-hidden="true" /> Previous
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Next page"
                  disabled={page >= totalPages || loading}
                  onClick={() => {
                    setLoading(true);
                    setLoadError("");
                    setPage((current) => Math.min(totalPages, current + 1));
                  }}
                >
                  Next <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      <dialog
        ref={dialog}
        aria-labelledby="user-action-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!submitting) setPendingAction(undefined);
        }}
        onClick={(event) => {
          if (event.target === dialog.current && !submitting) setPendingAction(undefined);
        }}
        className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-3xl border border-rose-100 bg-card p-0 text-card-foreground shadow-2xl backdrop:bg-wine/40"
      >
        {pendingAction && (
          <div className="space-y-5 p-6 sm:p-8">
            <div>
              <p className="eyebrow">Confirm account change</p>
              <h2 id="user-action-title" className="display mt-2 text-2xl text-wine">
                {pendingAction.kind === "role"
                  ? `Promote ${pendingAction.user.name}`
                  : pendingAction.status === "blocked"
                    ? `Block ${pendingAction.user.name}`
                    : `Unblock ${pendingAction.user.name}`}
              </h2>
              <p className="mt-3 leading-relaxed text-muted-foreground">
                {accountActionConfirmation(pendingAction)}
              </p>
            </div>
            {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="outline" disabled={submitting} onClick={() => setPendingAction(undefined)}>
                Cancel
              </Button>
              <Button
                variant={pendingAction.kind === "status" && pendingAction.status === "blocked" ? "destructive" : "primary"}
                disabled={submitting}
                onClick={() => void confirmAction()}
              >
                {submitting ? "Saving…" : "Confirm"}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
