// PLA-I2-10: the words of La corriente's stream (components/corriente/stream.tsx), in both languages (lib/i18n.ts).
// No "@/" imports: a test reads this file with node directly.
import { defineWords } from "./i18n.js";

/** The new-project button's data-control: an identifier, not words (kept here so the screen holds no Spanish). */
export const NEW_PROJECT_CONTROL = "nuevo-proyecto";

export const STREAM_WORDS = defineWords({
  es: {
    resuming: "Reanudando…",
    resume: "Reanudar",
    now: "Ahora",
    streamAria: "Proyectos: el trabajo de cada proyecto por etapa",
    noProjects: "Todavía no hay proyectos.",
    noProjectsWhy: "Agrega el primero: se le arma su equipo y empieza cuando fijes su meta.",
    newProject: "+ Agregar proyecto",
  },
  en: {
    resuming: "Resuming…",
    resume: "Resume",
    now: "Now",
    streamAria: "Projects: each project's work by stage",
    noProjects: "No projects yet.",
    noProjectsWhy: "Add the first one: it gets its team and starts once you set its goal.",
    newProject: "+ Add project",
  },
});
