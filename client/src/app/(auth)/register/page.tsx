import { redirect } from "next/navigation";
import { AuthFrame } from "@/components/auth-frame";
import { getIdentity } from "@/lib/server-session";
import { RegistrationForm } from "./registration-form";
import { SiteFooter } from "@/components/site-footer";

export const metadata = { title: "Register as a donor" };

export default async function RegisterPage() {
  if ((await getIdentity()).state === "active") redirect("/dashboard");
  return (
    <>
      <AuthFrame>
        <RegistrationForm />
      </AuthFrame>
      <SiteFooter user={null} />
    </>
  );
}
