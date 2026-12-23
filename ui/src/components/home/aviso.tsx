import type { ReactNode } from "react";
import { CircleAlertIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// The first-delivery wizard's one way to say something is wrong or left to do: a card with an icon, a short title and,
// when it helps, one or two lines and an action. Three tones, by whose move it is:
//   bad    it failed or stops the work (a check that could not run, a refused project, a missing requirement)
//   owner  the owner's to do, and nothing else is orange on the step (DESIGN.md, the Owner's Light Rule)
//   info   worth knowing, nothing to do now (an optional requirement)
// A failure is an alert (read out at once); the others are a status the reader reaches in order.
export type AvisoTono = "bad" | "owner" | "info";

const ICONO = { bad: CircleAlertIcon, owner: TriangleAlertIcon, info: InfoIcon } as const;

export function Aviso({ tono, titulo, children, accion, className, ...data }: { tono: AvisoTono; titulo: ReactNode; children?: ReactNode; accion?: ReactNode; className?: string } & Record<`data-${string}`, string | number | boolean | undefined>) {
  const Icono = ICONO[tono];
  return (
    <div
      role={tono === "bad" ? "alert" : "status"}
      className={cn(
        "grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-xl border p-3 text-sm",
        tono === "bad" && "border-destructive/40 bg-destructive/5",
        tono === "owner" && "border-status-owner/40 bg-status-owner/5",
        tono === "info" && "border-border bg-muted/40",
        className,
      )}
      data-aviso={tono}
      {...data}
    >
      <Icono aria-hidden className={cn("mt-px size-5", tono === "bad" ? "text-destructive" : tono === "owner" ? "text-ink-owner" : "text-muted-foreground")} />
      <p className="font-medium text-pretty">{titulo}</p>
      {children ? <div className="col-start-2 grid gap-1 text-pretty text-muted-foreground">{children}</div> : null}
      {accion ? <div className="col-start-2 pt-1.5">{accion}</div> : null}
    </div>
  );
}
