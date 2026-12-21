import { requireDashboardUser } from "@/lib/server-session";
import { Profile } from "./profile";

export const metadata = { title: "My profile" };

export default async function ProfilePage() {
  const user = await requireDashboardUser();
  return <Profile key={user.id} user={user} />;
}
