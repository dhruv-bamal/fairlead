import { InboxView } from "@/components/inbox-view";
import { getInbox } from "@/lib/data";

export const metadata = { title: "Inbox" };

export default async function InboxPage() {
  return <InboxView inbox={await getInbox()} />;
}
