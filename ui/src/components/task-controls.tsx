// PLA-I80-3: the old list's controls (the ?pagina page and its side sheet) are El mando now: the status as a label and
// the same menu as La corriente, read from the one action registry (lib/mando.ts). Its own status dropdown, priority
// dropdown and reason dialogs are gone, so both screens offer the same moves with the same rules and reasons.
import { StatusLabel } from "@/components/task-row";
import { useCorrienteActs } from "@/components/corriente/acts";
import { Mando } from "@/components/corriente/mando";
import { linkTo } from "@/lib/corriente";
import type { TaskRow as Row } from "@/lib/types";

// What the controls need from a task: a list row and the side panel's full task both have it.
type TaskRow = Pick<Row, "key" | "title" | "kind" | "status">;

export function TaskControls({ slug, task }: { slug: string; task: TaskRow }) {
  const acts = useCorrienteActs();
  const href = linkTo({ slug, tab: "todo", ver: { kind: task.kind === "initiative" ? "iniciativa" : task.kind === "idea" ? "idea" : "paso", key: task.key } });
  return (
    <span className="cor-portal cor-mando-host" data-task-controls={task.key}>
      <StatusLabel status={task.status} />
      <Mando slug={slug} k={task.key} title={task.title} href={href} acts={acts} />
    </span>
  );
}
