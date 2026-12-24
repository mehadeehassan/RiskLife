import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/auth-frame";
import { Logout } from "@/components/logout";
import { Card } from "@/components/ui/card";
import { dashboardPath } from "@/lib/dashboard-path";
import { getIdentity } from "@/lib/server-session";
import { LoginForm } from "./login-form";
import { SiteFooter } from "@/components/site-footer";

export const metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, reason } = await searchParams;
  const destination = dashboardPath(next);
  const identity = await getIdentity();
  if (identity.state === "active") redirect(destination);
  const expired = identity.state === "expired" || reason === "expired";

  return (
    <>
    <AuthFrame login>
      <Card className="rounded-2xl sm:p-8 lg:mx-auto lg:w-full lg:max-w-lg">
        {identity.state === "blocked" ? (
          <div className="space-y-5">
            <h2 className="text-2xl font-bold">Access denied</h2>
            <p role="alert">This account is blocked. Contact an administrator for help.</p>
            <Logout />
          </div>
        ) : (
          <LoginForm
            destination={destination}
            notice={
              identity.state === "unavailable" || reason === "unavailable"
                ? "unavailable"
                : expired
                  ? "expired"
                  : reason === "logout"
                    ? "logout"
                    : undefined
            }
          />
        )}
      </Card>
    </AuthFrame>
    <SiteFooter user={null} />
    </>
  );
}
