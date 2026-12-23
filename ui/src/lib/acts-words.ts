// PLA-I2-10: the words of La corriente's calls (ui/src/components/corriente/acts.ts).
import { defineWords } from "./i18n.js";

export const ACTS_WORDS = defineWords({
  es: {
    sleepy: "No se pudo. Si la máquina está dormida, intenta al despertar.",
    steerRefusal: {
      PROJECT_PAUSED: "El proyecto está en pausa: reanúdalo primero.",
      COMPANY_PAUSED: "La compañía está detenida.",
      RUN_NOT_LIVE: "Esa corrida ya terminó.",
      NOT_READY: "Ese ya no está listo.",
      // PLA-I107-3: a way out of a stuck step the server refused (src/api/destrabar.ts); the ficha reads again.
      NOT_STUCK: "Este paso ya no está atorado; la ficha ya se actualizó.",
      SALIDA_NO_APLICA: "Esa salida ya no aplica a este paso; la ficha ya se actualizó.",
      SEAT_NOT_FOUND: "Este proyecto no tiene ese puesto en su equipo.",
    } as Record<string, string>,
    decisionRefusal: {
      NOT_COMBINABLE: "Esas opciones no van juntas.",
      ALREADY_ACTED: "Ya actuaste sobre esto.",
      CHECKS_OPEN: "El paso tiene checks abiertos.",
      NOT_IN_REVIEW: "Ya no está en revisión.",
      MERGE_FAILED: "No se pudo fusionar: revisa el PR.",
      MERGE_CONFLICT: "Choca con lo último que aceptaste: volvió a Taller para ponerla al día y te llega otra vez.",
      BASE_NOT_SANDBOX: "El cambio no apunta a la copia de prueba.",
      OWNER_CODE: "Publicar se hace en Bandeja, con tu código.",
      INVALID_ACTION: "Eso no se puede hacer aquí. Recarga la página y vuelve a intentarlo.",
      PR_NOT_OPEN: "El PR está cerrado sin fusionar: pide ajuste o que Taller abra otro.",
      NO_TICKET: "El mensaje no enlaza un paso.",
    } as Record<string, string>,
    start: {
      queued: "Quedó en fila: arranca en cuanto haya lugar.",
      busy: "Ya está trabajando.",
      idle: "No tiene nada listo para empezar.",
      held: "No pudo arrancar: el uso de Claude está al límite.",
      fail: "No pudo arrancar. Míralo en Máquinas.",
    } as Record<string, string>,
    notStarted: "No arrancó.",
    failedCode: (code: string) => `No se pudo (${code}).`,
    decisionFailed: (code: string) => `No se pudo (${code}). Recarga la página: puede que ya haya cambiado.`,
    planAsked: "Se lo pediste al PO.",
    autoAcceptOn: "Las entregas con pruebas en verde se aprueban solas, solo a la copia de prueba.",
    autoAcceptOff: "Vuelves a aprobar cada entrega.",
    autoInvisibleOn: "Las entregas que no cambian la pantalla se aprueban solas.",
    autoInvisibleOff: "Vuelves a aprobar también lo que no se ve.",
    // PLA-356: Despertar while Claude is signed out.
    signedOut: "No la desperté: Claude no tiene la sesión iniciada.",
    signedInAgain: "Ya entré: despertar",
    resendQueued: "Se lo mandaste al PO otra vez.",
    resendBusy: "El PO está ocupado; lo toma al terminar.",
    resendOff: "Los avisos están apagados; lo ve en su próximo turno.",
    requestClosed: "Pedido cerrado.",
    noteSent: "Se lo dijiste; lo lee en su siguiente paso",
    decisionChanged: "La idea vuelve al PO con tu respuesta.",
    decisionKept: "Quedó decidido. Nada se detiene.",
    imageFailed: "Una imagen no subió.",
    toReady: "Pasó a Lista: arranca cuando le toque.",
    // PLA-301
    started: "Arrancó: Taller toma el primer paso en cuanto pueda.",
    notInBacklog: "Ya no está en Backlog.",
    postponed: "Aplazada: no arranca hasta que la pases a Lista.",
    held: "En espera: sus pasos no arrancan hasta que la reanudes.",
    notReady: "Ya no está lista para empezar.",
    stale: "Cambió mientras la veías: vuelve a intentarlo.",
    initiativeClosed: "Iniciativa cerrada: ya está en Hecho.",
    // PLA-201
    entregado: "Entregado: ya puedes verlo y aprobarlo.",
    // PLA-I107-3
    destrabado: { taller: "Listo: lo tiene Taller.", po: "Listo: volvió al PO.", yo: "Listo: queda a tu nombre.", descartar: "Descartado." } as Record<string, string>,
    childrenOpen: "Todavía no se puede cerrar: le quedan pasos abiertos.",
  },
  en: {
    sleepy: "That didn't work. If the machine is asleep, try again when it wakes.",
    steerRefusal: {
      PROJECT_PAUSED: "The project is paused: resume it first.",
      COMPANY_PAUSED: "The company is stopped.",
      RUN_NOT_LIVE: "That run already ended.",
      NOT_READY: "That one is no longer ready.",
      NOT_STUCK: "This step is not stuck any more; the page has been updated.",
      SALIDA_NO_APLICA: "That way out no longer applies to this step; the page has been updated.",
      SEAT_NOT_FOUND: "This project has no such seat on its team.",
    },
    decisionRefusal: {
      NOT_COMBINABLE: "Those options don't go together.",
      ALREADY_ACTED: "You already acted on this.",
      CHECKS_OPEN: "The step has open checks.",
      NOT_IN_REVIEW: "It is no longer in review.",
      MERGE_FAILED: "It could not be merged: look at the PR.",
      MERGE_CONFLICT: "It clashes with the last thing you accepted: it went back to Taller to catch up and will reach you again.",
      BASE_NOT_SANDBOX: "The change does not point at the test copy.",
      OWNER_CODE: "Publishing is done in Inbox, with your code.",
      INVALID_ACTION: "That can't be done here. Reload the page and try again.",
      PR_NOT_OPEN: "The PR was closed without merging: ask for changes or have Taller open another.",
      NO_TICKET: "The message doesn't link to a step.",
    },
    start: {
      queued: "Queued: it starts as soon as there is room.",
      busy: "It is already working.",
      idle: "It has nothing ready to start.",
      held: "It couldn't start: Claude usage is at its limit.",
      fail: "It couldn't start. See Machines.",
    },
    notStarted: "It didn't start.",
    failedCode: (code: string) => `That didn't work (${code}).`,
    decisionFailed: (code: string) => `That didn't work (${code}). Reload the page: it may have changed already.`,
    planAsked: "You asked the PO.",
    autoAcceptOn: "Deliveries with green tests are approved on their own, only to the test copy.",
    autoAcceptOff: "You approve each delivery again.",
    autoInvisibleOn: "Deliveries that don't change the screen are approved on their own.",
    autoInvisibleOff: "You approve what can't be seen again too.",
    signedOut: "Not woken: Claude is not signed in.",
    signedInAgain: "I signed in: wake it",
    resendQueued: "You sent it to the PO again.",
    resendBusy: "The PO is busy; it takes it when done.",
    resendOff: "Notices are off; it sees it on its next turn.",
    requestClosed: "Request closed.",
    noteSent: "You told it; it reads it on its next step",
    decisionChanged: "The idea goes back to the PO with your answer.",
    decisionKept: "It's decided. Nothing stops.",
    imageFailed: "An image didn't upload.",
    toReady: "Moved to Ready: it starts when its turn comes.",
    started: "Started: Taller takes the first step as soon as it can.",
    notInBacklog: "It is no longer in Backlog.",
    postponed: "Postponed: it does not start until you move it to Ready.",
    held: "On hold: its steps do not start until you resume it.",
    notReady: "It is no longer ready to start.",
    stale: "It changed while you were looking: try again.",
    initiativeClosed: "Initiative closed: it is in Done now.",
    entregado: "Delivered: you can look at it and approve it now.",
    destrabado: { taller: "Done: Taller has it.", po: "Done: it is back with the PO.", yo: "Done: it is yours now.", descartar: "Dropped." },
    childrenOpen: "It can't be closed yet: it still has open steps.",
  },
});

/** PLA-326: what the owner reads when a decision is refused. A code with its own words keeps them; any other refusal
 *  that carries the server's plain sentence (hint, already in the install's language) says it; only a refusal with
 *  neither falls back to the code. A STACK_ORDER read «No se pudo (STACK_ORDER)» while its hint named the step. */
export function decisionRefusalText(code: string, detail: Record<string, unknown> | undefined, w: { decisionRefusal: Record<string, string>; decisionFailed: (code: string) => string }): string {
  const known = w.decisionRefusal[code];
  if (known) return known;
  const hint = detail?.hint;
  return typeof hint === "string" && hint.trim() ? hint.trim() : w.decisionFailed(code);
}
