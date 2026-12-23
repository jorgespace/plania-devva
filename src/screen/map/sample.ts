// PLA-I110-1: a small sample app's map (a shop), for tests and the demo server, so the Mapa door has something real to
// draw before the reader (PLA-I110-2) exists. Shaped like a real app: a home page, a menu bar, a part opened from a tab,
// screens that arrive from outside, one used by few, and pieces several screens share.
import type { MapInput } from "./store.js";

export const SAMPLE_MAP: MapInput = {
  status: "ok",
  framework: "next-app",
  commit: "0000000000000000000000000000000000000000",
  home: "/",
  parts: [
    { key: "inicio", name: "Inicio", place: "inicio", menuOrder: 0 },
    { key: "buscar", name: "Buscar", place: "barra", menuOrder: 1 },
    { key: "cesta", name: "Cesta", place: "barra", menuOrder: 2 },
    { key: "cuenta", name: "Cuenta", place: "barra", menuOrder: 3 },
    { key: "producto", name: "Producto", place: "abre", menuOrder: null },
    { key: "entrar", name: "Entrar", place: "fuera", menuOrder: null },
    { key: "admin", name: "Administración", place: "pocos", menuOrder: null },
  ],
  screens: [
    { route: "/", file: "src/app/page.tsx", part: "inicio", files: ["src/app/page.tsx", "src/components/tarjeta.tsx", "src/components/cabecera.tsx"] },
    { route: "/buscar", file: "src/app/buscar/page.tsx", part: "buscar", files: ["src/app/buscar/page.tsx", "src/components/tarjeta.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"] },
    { route: "/producto/[id]", file: "src/app/producto/[id]/page.tsx", part: "producto", files: ["src/app/producto/[id]/page.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"] },
    { route: "/producto/[id]/opiniones", file: "src/app/producto/[id]/opiniones/page.tsx", part: "producto", files: ["src/app/producto/[id]/opiniones/page.tsx", "src/components/cabecera.tsx"] },
    { route: "/cesta", file: "src/app/cesta/page.tsx", part: "cesta", files: ["src/app/cesta/page.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"] },
    { route: "/cuenta", file: "src/app/cuenta/page.tsx", part: "cuenta", files: ["src/app/cuenta/page.tsx", "src/components/cabecera.tsx"] },
    { route: "/cuenta/pedidos", file: "src/app/cuenta/pedidos/page.tsx", part: "cuenta", files: ["src/app/cuenta/pedidos/page.tsx", "src/components/cabecera.tsx", "src/lib/precio.ts"] },
    { route: "/entrar", file: "src/app/entrar/page.tsx", part: "entrar", files: ["src/app/entrar/page.tsx"] },
    { route: "/admin", file: "src/app/admin/page.tsx", part: "admin", files: ["src/app/admin/page.tsx"] },
  ],
  links: [
    { from: "/", to: "/producto/[id]" },
    { from: "/buscar", to: "/producto/[id]" },
    { from: "/producto/[id]", to: "/producto/[id]/opiniones" },
    { from: "/producto/[id]", to: "/cesta" },
    { from: "/cesta", to: "/cuenta/pedidos" },
    { from: "/cuenta", to: "/cuenta/pedidos" },
  ],
  pieces: [
    { file: "src/components/cabecera.tsx", name: "Cabecera", routes: ["/", "/buscar", "/producto/[id]", "/producto/[id]/opiniones", "/cesta", "/cuenta", "/cuenta/pedidos"] },
    { file: "src/components/tarjeta.tsx", name: "Tarjeta de producto", routes: ["/", "/buscar"] },
  ],
};

// PLA-I110-3: a larger sample (a reading club's app, 11 parts, 65 screens) so the door's drawing is checked on an app
// of a real size: a big part opened from a tab, one opened from the home page, two corners from outside, one for few.
const club = {
  inicio: { name: "Inicio", place: "inicio", order: 0, routes: ["/"] },
  parati: { name: "Para ti", place: "barra", order: 1, routes: ["/para-ti"] },
  buscar: { name: "Buscar y fichas", place: "barra", order: 2, routes: ["/buscar", "/libros/[id]", "/libros/nuevo", "/autores/[id]"] },
  estantes: {
    name: "Estantes",
    place: "barra",
    order: 3,
    routes: ["/estantes", "/estantes/[id]", "/estantes/nuevo", "/estantes/[id]/editar", "/estantes/[id]/juntos", "/estantes/[id]/miembros", "/diario", "/leidos", "/pendientes"],
  },
  clubes: { name: "Clubes", place: "barra", order: 4, routes: ["/clubes", "/clubes/cerca", "/clubes/mejores/[year]", "/clubes/proximos"] },
  perfil: { name: "Perfil", place: "barra", order: 5, routes: ["/perfil", "/perfil/conexiones", "/perfil/gusto", "/perfil/universo"] },
  juegos: {
    name: "Juegos",
    place: "abre",
    order: null,
    routes: [
      "/juegos", "/juegos/bingo", "/juegos/cuadricula", "/juegos/detalle", "/juegos/duelos", "/juegos/estrenos", "/juegos/liga", "/juegos/linea",
      "/juegos/adivina", "/juegos/adivina/diaria", "/juegos/adivina/grupo", "/juegos/porras", "/juegos/porras/[premio]", "/juegos/porras/[premio]/boleta",
      "/juegos/porras/[premio]/grupos", "/juegos/porras/grupo/[id]", "/juegos/porras/unirse/[token]", "/juegos/reparto", "/juegos/retar", "/juegos/retos/[id]",
      "/juegos/tanda", "/reto/[token]",
    ],
  },
  juntos: { name: "Leer juntos", place: "abre", order: null, routes: ["/juntos", "/juntos/elegir", "/juntos/espera", "/juntos/resultado", "/juntos/sala/[token]", "/unirse-sala/[token]", "/avisos-sala"] },
  compartir: { name: "Compartir", place: "fuera", order: null, routes: ["/compartir/libro/[token]", "/compartir/estante/[token]", "/compartir/resena/[token]", "/compartir/afinidad/[token]", "/unirse/[token]"] },
  entrar: { name: "Entrar", place: "fuera", order: null, routes: ["/entrar", "/registro", "/bienvenida", "/permiso", "/conector"] },
  admin: { name: "Administración", place: "pocos", order: null, routes: ["/admin", "/admin/porras", "/admin/porras/[premio]"] },
} as const;
type ClubKey = keyof typeof club;
// Links between parts as [from, to, how many]: each makes that many links from the first part's screens to the second's.
const clubLinks: [ClubKey, ClubKey, number][] = [
  ["perfil", "juegos", 16], ["juegos", "perfil", 15], ["estantes", "buscar", 15], ["buscar", "estantes", 14], ["clubes", "estantes", 15], ["estantes", "clubes", 14],
  ["inicio", "juegos", 14], ["juegos", "inicio", 14], ["estantes", "juegos", 9], ["juegos", "estantes", 8], ["juntos", "inicio", 3], ["inicio", "juntos", 3],
  ["juegos", "juegos", 30], ["estantes", "estantes", 10], ["parati", "buscar", 1],
];
const clubPairs = (from: readonly string[], to: readonly string[], n: number) => {
  const out: { from: string; to: string }[] = [];
  for (let i = 0; out.length < n && i < from.length * to.length; i++) {
    const f = from[i % from.length]!;
    const t = to[Math.floor(i / from.length) % to.length]!;
    if (f !== t && !out.some((x) => x.from === f && x.to === t)) out.push({ from: f, to: t });
  }
  return out;
};
// Pieces: the sheet that rises from below in 30 screens, the page header in 25, the game clock in 15.
const allClub = Object.values(club).flatMap((p) => [...p.routes]);
export const SAMPLE_MAP_LARGE: MapInput = {
  status: "ok",
  framework: "next-app",
  commit: "1111111111111111111111111111111111111111",
  home: "/",
  parts: Object.entries(club).map(([key, p]) => ({ key, name: p.name, place: p.place, menuOrder: p.order })),
  screens: Object.entries(club).flatMap(([key, p]) =>
    p.routes.map((route) => {
      const file = `src/app${route === "/" ? "" : route}/page.tsx`;
      return { route, file, part: key, files: [file, "src/components/cabecera.tsx", ...(allClub.indexOf(route) % 2 ? ["src/components/hoja.tsx"] : [])] };
    }),
  ),
  links: clubLinks.flatMap(([a, b, n]) => clubPairs(club[a].routes, club[b].routes, n)),
  pieces: [
    { file: "src/components/hoja.tsx", name: "La hoja que sube desde abajo", routes: allClub.filter((_, i) => i % 2) },
    { file: "src/components/cabecera.tsx", name: "La cabecera de página", routes: allClub.slice(0, 25) },
    { file: "src/components/reloj.tsx", name: "El reloj en aro", routes: club.juegos.routes.slice(0, 15) },
  ],
};
