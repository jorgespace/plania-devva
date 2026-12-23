import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Btn } from "@/components/corriente/parts";
import { CheckIcon, InfoIcon, PageHead, RetryIcon, Status, WarnIcon } from "@/components/entrada/parts";
import { api } from "@/lib/api";
import { FALTA, fixParts, machineHeadline, type MachineCheckReading, type MachineItem } from "@/lib/falta";
import { words } from "@/lib/i18n";
import { localTime } from "@/lib/time";
import { revisandoLine } from "@/lib/revisando";

// PLA-I2-12: what this machine lacks to run Plania, the same items the install command prints
// (GET /api/machine-check, words in lib/falta.ts). Required items first, Chrome last as optional.
// Night look (boards Falta, FaltaLista): one glass card, a row per item with its mark and its state, the fix in an
// inset line under what is missing. Styles: entrada.css (en-).

const MARK = { ready: CheckIcon, missing: WarnIcon, optional: InfoIcon } as const;

/** A fix with its link made clickable. Kept in the old look: the first-delivery guide (home/guia-wizard) shows it. */
export function Fix({ fix }: { fix: string }) {
  const { before, url, after } = fixParts(fix);
  return (
    <p className="text-sm text-muted-foreground">
      {before}
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
          {url}
        </a>
      ) : null}
      {after}
    </p>
  );
}

/** The fix in the night look: an inset line under the item. */
function FixLine({ fix }: { fix: string }) {
  const { before, url, after } = fixParts(fix);
  return (
    <p className="en-inset en-fix" style={{ margin: 0 }}>
      <span>
        {before}
        {url ? (
          <a href={url} target="_blank" rel="noreferrer">
            {url}
          </a>
        ) : null}
        {after}
      </span>
    </p>
  );
}

function Row({ item }: { item: MachineItem }) {
  const w = words(FALTA);
  const Mark = MARK[item.state];
  return (
    <li className="en-item" data-item={item.id} data-state={item.state}>
      <span className={`en-item-mark ${item.state}`} role="img" aria-label={w.states[item.state]}>
        <Mark />
      </span>
      <div className="en-item-body">
        <div className="en-item-title">
          <b>{item.name}</b>
          <span aria-hidden className={`en-pill ${item.state}`}>
            {w.states[item.state]}
          </span>
          {/* An optional item that is there still says it is optional. */}
          {!item.required && item.state !== "optional" ? <span className="en-pill">{w.states.optional}</span> : null}
        </div>
        <span className="en-item-sentence">{item.sentence}</span>
        {item.fix ? <FixLine fix={item.fix} /> : null}
      </div>
    </li>
  );
}

const Head = ({ aside }: { aside?: React.ReactNode }) => {
  const w = words(FALTA);
  return <PageHead kicker={w.kicker} title={w.title} lead={<p>{w.lead}</p>} aside={aside} />;
};

// PLA-I2-2: firstStart reads the same check before there is a session (GET /api/first-start/machine-check).
export function FaltaPage({ firstStart = false }: { firstStart?: boolean } = {}) {
  const w = words(FALTA);
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  const read = firstStart ? api.firstStartMachineCheck : api.machineCheck;
  const key = firstStart ? ["first-start", "machine-check"] : ["machine-check"];
  const check = useQuery({ queryKey: key, queryFn: () => read(), staleTime: 60_000 });
  const again = async () => {
    setChecking(true);
    try {
      queryClient.setQueryData(key, await read(true));
    } catch {
      // The reading stays as it was; the page still offers to check again.
    } finally {
      setChecking(false);
    }
  };

  const body = check.isPending ? (
    <>
      <Head />
      {/* P3: the Claude test takes about ten seconds; say so instead of an empty card. */}
      <div className="en-card en-busy" role="status" aria-busy="true" data-revisando>
        <RetryIcon size={16} />
        <span>{revisandoLine()}</span>
      </div>
    </>
  ) : check.isError ? (
    <>
      <Head />
      <Status
        tone="red"
        icon={<WarnIcon size={16} />}
        action={
          <Btn small onClick={() => void again()} disabled={checking}>
            {w.again}
          </Btn>
        }
      >
        {w.failed}
      </Status>
    </>
  ) : (
    <FaltaView reading={check.data} checking={checking} onAgain={() => void again()} />
  );

  // On the first start the page around it is primer-arranque's; under the app bar it brings its own ground.
  if (firstStart) return body;
  return (
    <div className="en en-page">
      <div aria-hidden className="en-ground" />
      {body}
    </div>
  );
}

/** The reading, apart from the query, so a test renders it from the same items the install command prints. */
// againButton false: the caller draws its own.
export function FaltaView({ reading, checking = false, onAgain, againButton = true }: { reading: MachineCheckReading; checking?: boolean; onAgain?: () => void; againButton?: boolean }) {
  const w = words(FALTA);
  const missing = reading.items.some((i) => i.state === "missing");
  return (
    <>
      <Head
        aside={
          <>
            {againButton ? (
              <Btn onClick={onAgain} disabled={checking}>
                <RetryIcon spin={checking} />
                {w.again}
              </Btn>
            ) : null}
            <span className="en-time">{w.checkedAt(localTime(reading.checked_at))}</span>
          </>
        }
      />
      <p className={`en-headline ${missing ? "amber" : "green"}`}>{machineHeadline(reading.items)}</p>
      <ul className="en-card en-items">
        {reading.items.map((item) => (
          <Row key={item.id} item={item} />
        ))}
      </ul>
    </>
  );
}
