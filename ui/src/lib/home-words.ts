// PLA-I2-10: the words of Inicio's page shell, in both languages. No "@/" imports.
import { defineWords } from "./i18n.js";

export const HOME_PAGE = defineWords({
  es: {
    failed: "No se pudieron cargar los proyectos.",
    // The page's head in the night look (boards Inicio, InicioPrimera): the kicker and the greeting.
    kicker: "Inicio",
    greeting: "Hola.",
    welcome: "Te damos la bienvenida a Plania",
    ask: "Pedir",
    loading: "Cargando los proyectos",
  },
  en: {
    failed: "The projects could not be loaded.",
    kicker: "Home",
    greeting: "Hello.",
    welcome: "Welcome to Plania",
    ask: "Ask",
    loading: "Loading the projects",
  },
});
