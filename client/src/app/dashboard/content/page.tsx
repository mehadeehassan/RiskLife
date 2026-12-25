import { redirect } from "next/navigation";
import { requireDashboardUser } from "@/lib/server-session";
import { HomeContentEditor } from "./home-content-editor";

export default async function ContentPage() {
  const user = await requireDashboardUser();
  if (user.role !== "admin") redirect("/dashboard");
  return <HomeContentEditor />;
}
