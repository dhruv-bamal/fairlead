import { Download } from "lucide-react";

const style = "inline-flex items-center gap-1.5 rounded-md border border-line bg-panel px-2.5 py-1.5 hover:bg-raised";
export const ResumeLinks = ({ id, upload }: { id: string; upload: boolean }) => (
  <span className="flex gap-2">
    {upload ? <a href={`/api/resumes/${id}`} download className={style}><Download size={13} aria-hidden /> Download</a>
      : (["pdf", "docx"] as const).map((f) => <a key={f} href={`/api/resumes/${id}?format=${f}`} download className={style}><Download size={13} aria-hidden /> {f === "pdf" ? "PDF" : "Word"}</a>)}
  </span>
);
