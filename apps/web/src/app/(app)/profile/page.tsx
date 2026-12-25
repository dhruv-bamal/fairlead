import { profileSchema } from "@fairlead/core";
import { ProfileForm } from "@/components/profile-form";
import { Page } from "@/components/ui";
import { requireOwner } from "@/lib/auth";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const db = await requireOwner();
  const { data } = await db.from("profile").select("data").maybeSingle();
  return <Page title="Profile"><ProfileForm initial={profileSchema.parse(data?.data ?? { name: "" })} /></Page>;
}
