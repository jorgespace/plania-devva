// PLA-334: the note a step carries when Plania takes it from the product owner's run and gives it to Taller, in both
// languages. The owner reads it on the step's card and in its history; Taller reads it when it takes the step. No keys,
// no branch names. No "@/" imports: the server and node tests import wording modules directly.
import { defineWords } from "./i18n.js";

const list = (files: readonly string[]): string => `${files.slice(0, 8).join(", ")}${files.length > 8 ? ", …" : ""}`;

export const PO_ENTREGA = defineWords({
  es: {
    /** The PO's run found the request needs code and typed the step as code. */
    needsCode: "El PO vio que este pedido necesita cambiar el código de la app. Él no escribe código: pasa a Taller, que lo construye, lo prueba y te lo entrega.",
    /** The PO's run changed the app's files, which it cannot deliver. */
    leftFiles: (files: readonly string[]) =>
      `El PO cambió archivos de la app, y él no puede entregarlos: pasa a Taller con esos cambios, que los revisa, los prueba y te los entrega. No tienes que darle permiso a nadie. Archivos: ${list(files)}.`,
  },
  en: {
    needsCode: "The PO saw that this request needs a change to the app's code. It does not write code: it goes to Taller, who builds it, tests it and delivers it to you.",
    leftFiles: (files: readonly string[]) =>
      `The PO changed files of the app, which it cannot deliver: it goes to Taller with those changes, who reviews them, tests them and delivers them to you. You do not need to give anyone permission. Files: ${list(files)}.`,
  },
});
