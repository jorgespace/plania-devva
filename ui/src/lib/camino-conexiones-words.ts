// PLA-I91-3: the words of Despliegue › «Conexiones y llaves» redrawn: permission chips, the all-repos warning, the
// key variable behind «Usar una variable», and the service catalog as tiles with one line saying the mode.
import { defineWords, getLanguage, words, type Language } from "./i18n.js";

export const CONEXIONES_WORDS = defineWords({
  es: {
    scopes: "Permisos",
    allRepos: "Esta llave puede tocar todos tus repos. Una llave solo para este repo es más segura.",
    useVar: "Usar una variable",
    hideVar: "Ocultar la variable",
    mode: { native: "Por API", manual: "Manual", detected: "En esta Mac" } as Record<"native" | "manual" | "detected", string>,
    paid: "De pago",
    added: "En tus conexiones",
    add: (name: string) => "Agregar " + name,
    servers: "Dónde vive la app",
    dbs: "Base de datos",
    addHint: "Por API: Plania lo lee y lo cambia · Manual: tú das los comandos, Plania nunca los corre",
  },
  en: {
    scopes: "Permissions",
    allRepos: "This key can touch all your repos. A key for this repo only is safer.",
    useVar: "Use a variable",
    hideVar: "Hide the variable",
    mode: { native: "By API", manual: "Manual", detected: "On this Mac" },
    paid: "Paid",
    added: "In your connections",
    add: (name: string) => "Add " + name,
    servers: "Where the app lives",
    dbs: "Database",
    addHint: "By API: Plania reads and changes it · Manual: you give the commands, Plania never runs them",
  },
});
export const conexionesWords = (language: Language = getLanguage()) => words(CONEXIONES_WORDS, language);
