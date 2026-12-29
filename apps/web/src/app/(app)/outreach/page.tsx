import { OutreachView } from "@/components/outreach-view";
import { getContacts, getOutreach } from "@/lib/data";
import { today } from "@/lib/format";

export const metadata = { title: "Outreach" };

export default async function OutreachPage() {
  const [messages, contacts] = await Promise.all([getOutreach(), getContacts()]);
  return <OutreachView messages={messages} contacts={contacts} now={today()} />;
}
