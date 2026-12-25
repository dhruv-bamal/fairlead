"use client";
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from "@dnd-kit/core";
import { STAGE_IDS, STAGES, stageLabel, type Stage } from "@fairlead/core";
import clsx from "clsx";
import { useOptimistic, useState, useTransition } from "react";
import { toast } from "sonner";
import { updateApplication } from "@/lib/actions";
import type { Job } from "@/lib/data";
import { dayLabel, today } from "@/lib/format";
import { useJobParam } from "./jobs-view";
import { JobSheet } from "./job-sheet";
import { Button } from "./ui";

type Move = { id: string; stage: Stage; board_rank: number };
/** Pointer position decides for the mouse; overlap decides for the keyboard. Cards win over their column. */
const collide: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const found = hits.length ? hits : rectIntersection(args);
  const cards = found.filter((c) => !STAGE_IDS.includes(c.id as Stage));
  return cards.length ? cards : found;
};

export function BoardView({ jobs, profileVersion }: { jobs: Job[]; profileVersion: number | null }) {
  const [items, move] = useOptimistic(jobs, (list: Job[], m: Move) => list.map((j) => (j.application.id === m.id ? { ...j, application: { ...j.application, stage: m.stage, board_rank: m.board_rank } } : j)));
  const [, start] = useTransition();
  const [dragging, setDragging] = useState<string | null>(null);
  const [showEmpty, setShowEmpty] = useState(true);
  const [selected, open] = useJobParam();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));
  const column = (stage: Stage) => items.filter((j) => j.application.stage === stage).sort((a, b) => b.application.board_rank - a.application.board_rank);

  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over || over.id === active.id) return;
    const card = items.find((j) => j.application.id === active.id)!;
    const target = items.find((j) => j.application.id === over.id);
    const stage = target?.application.stage ?? (over.id as Stage);
    const list = column(stage).filter((j) => j !== card);
    const at = target ? list.indexOf(target) : 0;
    const above = list[at - 1]?.application.board_rank;
    const below = list[at]?.application.board_rank;
    const board_rank = above == null ? (below ?? 0) + 1000 : below == null ? above - 1000 : (above + below) / 2;
    if (!target && stage === card.application.stage) return;
    start(async () => {
      move({ id: card.application.id, stage, board_rank });
      const r = await updateApplication(card.application.id, { stage, board_rank });
      if (!r.ok) toast.error(r.message);
    });
  };
  const active = items.find((j) => j.application.id === dragging);

  return (
    <div className="flex h-full flex-col">
      <div className="px-6 pt-4"><Button tone="ghost" aria-pressed={!showEmpty} onClick={() => setShowEmpty(!showEmpty)}>{showEmpty ? "Hide empty stages" : "Show all stages"}</Button></div>
      <DndContext id="board" sensors={sensors} collisionDetection={collide} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={drop}
        accessibility={{ announcements: {
          onDragStart: () => "Picked up. Use the arrow keys to move, space to drop, escape to cancel.",
          onDragOver: ({ over }) => (over ? `Over ${STAGE_IDS.includes(over.id as Stage) ? stageLabel(String(over.id)) : "a card"}` : undefined),
          onDragEnd: ({ over }) => (over ? "Dropped." : "Not moved."), onDragCancel: () => "Cancelled.",
        } }}>
        <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-6 pt-3 pb-6">
          {STAGES.map(([id, label]) => {
            const cards = column(id);
            return showEmpty || cards.length || dragging ? <Column key={id} id={id} label={label} cards={cards} onOpen={open} /> : null;
          })}
        </div>
        <DragOverlay dropAnimation={null}>{active && <div className="w-60 rounded-md border border-accent bg-panel p-3 shadow-lg"><CardBody job={active} /></div>}</DragOverlay>
      </DndContext>
      <JobSheet job={jobs.find((j) => j.id === selected) ?? null} profileVersion={profileVersion} onClose={() => open(null)} />
    </div>
  );
}

function Column({ id, label, cards, onOpen }: { id: Stage; label: string; cards: Job[]; onOpen: (id: string) => void }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <section ref={setNodeRef} aria-label={label} className={clsx("flex w-64 shrink-0 flex-col rounded-lg border p-2", isOver ? "border-accent bg-raised" : "border-transparent bg-raised/60")}>
      <h2 className="flex items-center justify-between px-1.5 pt-0.5 pb-2"><span className="font-medium">{label}</span><span className="text-xs text-muted tabular-nums">{cards.length}</span></h2>
      <div className="min-h-16 flex-1 space-y-2 overflow-y-auto">{cards.map((j) => <Card key={j.application.id} job={j} onOpen={onOpen} />)}</div>
    </section>
  );
}

function Card({ job, onOpen }: { job: Job; onOpen: (id: string) => void }) {
  const { attributes, listeners, setNodeRef: drag, isDragging } = useDraggable({ id: job.application.id });
  const { setNodeRef: dropOn, isOver } = useDroppable({ id: job.application.id });
  return (
    <div ref={(n) => { drag(n); dropOn(n); }} {...attributes} {...listeners} aria-label={`${job.title}, ${job.company.name}`}
      onClick={() => onOpen(job.id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(job.id); else listeners?.onKeyDown?.(e); }}
      className={clsx("cursor-grab touch-none rounded-md border bg-panel p-3 hover:border-muted", isDragging ? "opacity-40" : "", isOver && !isDragging ? "border-t-accent border-t-2" : "border-line")}>
      <CardBody job={job} />
    </div>
  );
}

function CardBody({ job }: { job: Job }) {
  const { next_action, next_action_due: due } = job.application;
  return (
    <>
      <p className="line-clamp-2 leading-snug font-medium">{job.title}</p>
      <p className="mt-1 flex items-center justify-between gap-2 text-xs text-muted"><span className="truncate">{job.company.name}</span>{job.match && <span className="text-ink tabular-nums" title="Match score">{job.match.score}</span>}</p>
      {next_action && <p className={clsx("mt-2 border-t border-line pt-2 text-xs", due && due < today() ? "text-bad" : "text-muted")}>{due && `${due < today() ? "Overdue " : ""}${dayLabel(due)}: `}{next_action}</p>}
    </>
  );
}
