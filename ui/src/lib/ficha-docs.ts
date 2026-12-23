// PLA-I106-3: the stage docs by the names the screen uses. The server titles them «Idea», «Research», «Design» and
// «Plan»; the ficha says «Investigación» and «Diseño» wherever it names one (a page's doc link, Historial, Resumen's
// «Lo último»). Pure, tested without a browser (test/i106-3-paradas.test.ts).
import { words } from "./i18n.js";
import { FICHA_PARADAS_WORDS } from "./ficha-paradas-words.js";

/** A stage doc as the screen names it. Any other title stays as written. */
export const docName = (title: string): string => (words(FICHA_PARADAS_WORDS).docNames as Record<string, string>)[title.trim()] ?? title;
/** The same inside a sentence the server wrote, where the name stands between quotes (angle or curly ones, written
 *  below by their code points so this file holds no screen words). */
export const docNamesIn = (text: string): string => text.replace(/([\u00ab\u201c"])([^\u00ab\u00bb\u201c\u201d"]{1,40})([\u00bb\u201d"])/g, (m, a: string, name: string, z: string) => (docName(name) === name ? m : `${a}${docName(name)}${z}`));
