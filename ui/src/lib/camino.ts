// PLA-I68-2: Camino's pure logic and words, tested without a browser (test/i68-2-camino.test.ts). The door reads one
// payload (camino-types.ts) and everything the owner sees is computed here: the path strip, the findings by severity
// with one fix each, the sections and their dots, the setup list of a project that does not publish yet, the
// connection cards and the service catalog. Every value says where it came from (GitHub, Plania, this machine).
import { defineWords, getLanguage, words, type Language } from "./i18n.js";
import type { Badge, CaminoRead, ProviderId } from "./camino-types.js";
import { COMMITS_PAGE_WORDS } from "./camino-commits-words.js";
import { acceptableId, acceptedNow, acceptFp, detectedWhen, entornosWords, envFocus, missingFromRecord, notLiveYet, recordDisagrees, varsTable } from "./camino-entornos.js";
import { pruebasWords } from "./camino-pruebas-words.js";
import { refusalLine } from "./key-refusal.js";
import { openWarnings } from "./camino-flujos.js";

export type Sev = "bad" | "warn" | "info" | "ok";
type Pair = readonly [string, string];
export type SectionId = "resumen" | "conn" | "propuestas" | "codigo" | "commits" | "ci" | "hist" | "add-env" | `env:${string}`;
/** Despliegue redesign: «+ Agregar entorno» opens as a stop of its own, with the form in the pane. */
export const ADD_ENV = "add-env" as const satisfies SectionId;
/** A fix: open a section (go), read GitHub again (recheck), or open the project's Ajustes at a section (ajustes).
 * PLA-132: no finding sends the owner to Ajustes any more; the release step and the code live here. */
// PLA-158 (F-25): focus is the part of the section to land on (an anchor in it, e.g. an environment's database).
// PLA-I91-2: act "create-branch" stages a create_branch change (branch from `from`) in the change set.
export type Fix = { label: string; go?: SectionId; act?: "recheck" | "create-branch"; ajustes?: string; focus?: string; branch?: string; from?: string };
export type Finding = { id: string; sev: Sev; sec: SectionId; title: string; detail: string; fix: Fix | null };

export const SEV_ORDER: Record<Sev, number> = { bad: 0, warn: 1, info: 2, ok: 3 };

export type ServiceInfo = { id: ProviderId; name: string; kind: "server" | "db"; badge: Badge; paid: string | null; keyed: boolean; does: string[]; token: string };

export const CAMINO_WORDS = defineWords({
  es: {
    door: "Despliegue",
    toFix: (n: number) => `${n} POR RESOLVER`,
    clear: "LISTO",
    title: (p: string) => `Camino de ${p}`,
    lead: "Cómo llega el código de este proyecto a la gente. Solo configuración: publicar, migrar y fusionar siguen en Publicar.",
    checkedAgo: (ago: string) => `Comprobado ${ago}`,
    neverChecked: "Todavía sin comprobar",
    checking: "Comprobando…",
    recheck: "Volver a comprobar",
    ready: { bad: (n: number) => (n === 1 ? "1 cosa bloquea" : `${n} cosas bloquean`), warn: "Funciona, con avisos", ok: "Todo en orden", unread: "No se pudo comprobar", taller: "Taller no puede empezar", more: (n: number) => `${n} por resolver` },
    sections: {
      resumen: "Todo el camino",
      conn: "Conexiones y llaves",
      propuestas: "Propuestas",
      codigo: "Repositorio y ramas",
      commits: "Commits",
      ci: "Pruebas",
      hist: "Historial",
      envs: "Entornos",
    },
    sub: {
      resumenSetup: "Lista para empezar",
      resumen: "Lo que pide atención",
      conn: (n: number) => `${n} ${n === 1 ? "conexión" : "conexiones"}`,
      propuestas: (open: number) => (open ? `${open} ${open === 1 ? "abierta" : "abiertas"}` : "Ninguna abierta"),
      hist: (n: number) => `${n} ${n === 1 ? "cambio" : "cambios"}`,
      envOff: "Apagado",
      noServer: "sin servidor",
    },
    models: { trunk: "Una rama principal", integ: "Rama de integración", tags: "Versiones por etiqueta" },
    resumen: {
      lead: "El camino de este proyecto y lo que Plania encontró, de lo que bloquea a lo que está bien.",
      leadSetup: "Este proyecto todavía no se publica. Lo que falta para un camino sano, en orden.",
      attention: (n: number) => `Por resolver · ${n}`,
      know: (n: number) => `Para saber · ${n}`,
      bySeverity: "Ordenado por gravedad",
      good: "Bien",
      seeAll: (n: number) => "Ver las " + n,
      seeLess: "Ver menos",
      nothing: "Nada pide atención.",
      foot: "Solo tú cambias el camino. Los agentes lo leen y pueden proponer cambios; te llegan a Bandeja.",
      setup: "Para empezar",
      open: "Abrir",
    },
    // PLA-I70-47: each section opens with the recommendation and one button; the detail waits behind «Modo experto».
    expert: {
      title: "Modo experto",
      hint: "Tablas, interruptores y edición paso a paso",
      recTitle: "Recomendado para este proyecto",
      already: "ya está así",
      use: "Usar lo recomendado",
      done: "Ya está así",
      // PLA-I89-3: each sentence says exactly what «Usar lo recomendado» sets on GitHub for this project's shape.
      codigo: {
        rule: (b: string) => `Proteger ${b}: solo entra por propuesta y no se puede borrar`,
        mergeTrunk: (pub: string) => `Cada propuesta entra a ${pub} como un solo commit con el título de la propuesta, y su rama se borra al fusionar`,
        mergeInteg: (integ: string, pub: string) => `Cada propuesta de ticket entra a ${integ} como un solo commit con el título de la propuesta y su rama se borra al fusionar; ${pub} sigue aceptando el commit de fusión al publicar`,
        mergeNoRules: (integ: string) => `Plania fusiona cada propuesta de ticket en ${integ} como un solo commit con el título de la propuesta (GitHub no lo exige en este repo), y su rama se borra al fusionar`,
        githubDiffers: "en GitHub todavía no",
        bypass: {
          never: (b: string) => `Nadie puede saltarse la regla de ${b}, tampoco tú: todo entra por propuesta, y publicar también.`,
          pull_requests_only: (b: string) => `Tú puedes saltarte la regla de ${b} solo al fusionar una propuesta; empujar directo no se puede.`,
          always: (b: string) => `Tú puedes saltarte la regla de ${b}: GitHub te deja empujar directo.`,
          exempt: (b: string) => `La regla de ${b} no te aplica: GitHub te deja empujar directo.`,
          unknown: (b: string) => `${b} solo acepta propuestas. No se pudo leer si tú puedes saltarte la regla: vuelve a comprobar.`,
        },
      },
      commits: { conv: (n: string) => `Escribir los commits con el formato ${n}`, ai: "Quitar la línea de coautor de IA antes de subir" },
      ci: { none: "Crear un flujo de pruebas con los scripts del proyecto", have: (n: number) => `Ya corren ${n} ${n === 1 ? "flujo" : "flujos"} de pruebas: revisa en Modo experto cuáles se exigen`, require: (names: string, b: string) => `Exigir ${names} para entrar a ${b}` },
      env: { sql: "Revisar el SQL antes de migrar", approve: "Pedir tu aprobación si una migración borra datos", backup: "Copia de la base antes de migrar", health: "Comprobar que abre después de publicar", when: "Migrar en su propio paso, antes de recibir visitas", pickDb: (e: string) => `Elige la base de datos de ${e}` },
    },
    // PLA-I91-2: Resumen's live path, from the owner's work to the people who use the app.
    live: {
      title: "De tu trabajo a la gente",
      work: "Tu trabajo",
      proposal: "Propuesta",
      tests: "Pruebas",
      people: "La gente",
      legend: { live: "corre", blocked: "bloqueado", idle: "sin uso" },
      from: (b: string) => `sale de ${b}`,
      open: (n: number) => (n ? `${n} ${n === 1 ? "abierta" : "abiertas"}` : "ninguna abierta"),
      into: (b: string) => `entra a ${b}`,
      flows: (n: number) => (n ? `${n} ${n === 1 ? "flujo" : "flujos"}` : "ninguna"),
      required: "exigidas",
      notRequired: "no exigidas",
      protectedYes: "protegida",
      protectedNo: "sin proteger",
      published: "rama publicada",
      noEnv: "sin entorno",
      notLive: "aún no publica",
      noAddress: "sin dirección",
      noRepo: "sin repositorio",
      unread: "sin leer",
      aria: (label: string, state: string) => `${label}: ${state}. Abrir`,
      state: { ok: "bien", warn: "con avisos", bad: "bloquea", info: "bien", off: "sin uso" },
    },
    sevWord: { bad: "Bloquea", warn: "Aviso", info: "Para saber", ok: "Bien" },
    good: (n: number) => (n === 1 ? "1 cosa está bien" : `${n} cosas están bien`),
    strip: {
      code: "Código",
      tests: "Pruebas",
      noRepo: "sin repositorio",
      none: "ninguna",
      unread: "sin leer",
      required: "exigidas",
      notRequired: "no exigidas",
      public: "público",
      private: "privado",
      off: "apagado",
    },
    setup: {
      repo: "Repositorio en GitHub",
      roles: "Qué significa cada rama",
      tests: "Pruebas que corren en cada propuesta",
      commits: "Cómo se escriben los commits",
      where: "Dónde se publicará",
      noneYet: "Ninguna todavía",
      noConvention: "Sin convención",
      later: "Más adelante",
      onEach: "En cada propuesta",
    },
    f: {
      noRepo: ["Sin repositorio en GitHub", "Sin repositorio, Plania no puede leer ramas, pruebas ni propuestas."] as Pair,
      noToken: ["Plania no tiene llave de GitHub", "Sin llave no lee ramas, reglas, pruebas ni corridas. Guarda una en Conexiones y llaves."] as Pair,
      unauthorized: ["GitHub rechazó la llave", "La llave venció o no tiene acceso a este repositorio."] as Pair,
      notFound: (r: string) => [`GitHub no encuentra ${r}`, "El nombre cambió, el repo se borró o la llave no lo ve."] as Pair,
      network: ["No se pudo leer GitHub", "La red falló al comprobar y todavía no hay una lectura anterior. Vuelve a comprobar en un momento."] as Pair,
      stale: (ago: string) => ["GitHub no respondió", `Lo que ves es la última lectura buena, de hace ${ago}. Mientras tanto no se ofrece crear nada.`] as Pair,
      unprotected: (b: string) => [`${b} no está protegida`, "Se puede empujar directo o borrarla, sin propuesta ni pruebas. En un repo público las reglas son gratis."] as Pair,
      noRulesPlan: ["GitHub no protege ramas en este repo", "Es privado en el plan gratis. Plania hará cumplir tus reglas en sus propias fusiones; GitHub no impide un empujón directo."] as Pair,
      pubMissing: (b: string) => [`La rama publicada ${b} no existe en GitHub`, "Publicar y Taller la esperan. Elige la rama real en Repositorio y ramas."] as Pair,
      integMissing: (b: string) => [`La rama de integración ${b} no existe en GitHub`, "Las entregas se fusionan ahí. Elige una rama real o quita la integración."] as Pair,
      folderMissing: (f: string) => [`La carpeta ${f} no existe`, "Taller parte de esa carpeta. Elige un clon de este repo en Repositorio y ramas."] as Pair,
      folderNotClone: (f: string) => [`${f} no es un clon de este repo`, "Su origen es otro repositorio o no tiene. Taller trabajaría sobre el código equivocado."] as Pair,
      noWorkflows: ["No hay pruebas en GitHub", "Nada revisa una propuesta antes de fusionarla. Plania puede proponer un flujo con tus scripts."] as Pair,
      ghostCheck: (r: string, state: string) => [`La regla «${r}» exige una prueba que nadie produce`, `Está ${state}. Si se enciende, ninguna propuesta se podrá fusionar.`] as Pair,
      nothingRequired: (b: string) => [`Nada exige pruebas en verde para entrar a ${b}`, "Hoy una propuesta en rojo se puede fusionar."] as Pair,
      // PLA-I78-4/6: GitHub's security, read on its own.
      alertsOff: ["Alertas de seguridad apagadas", "GitHub no avisa cuando un paquete que usas tiene un fallo conocido. En un repo público son gratis."] as Pair,
      secUnread: (why: string) => ["No se pudo leer la seguridad del repo", why] as Pair,
      openAlerts: (n: number, critical: number, high: number) => [`${n} ${n === 1 ? "alerta de seguridad abierta" : "alertas de seguridad abiertas"}`, `${critical} ${critical === 1 ? "crítica" : "críticas"}, ${high} ${high === 1 ? "alta" : "altas"}. Publicar avisa mientras haya críticas o altas.`] as Pair,
      wfWarnings: (n: number) => [`${n} ${n === 1 ? "aviso" : "avisos"} en los flujos de pruebas`, "Cada uno tiene su arreglo, o se puede aceptar el riesgo con un motivo."] as Pair,
      envBehind: (e: string, commit: string, head: string, b: string) => [`${e}: el registro no coincide con ${b}`, `El registro dice ${commit}; ${b} ya está en ${head}.`] as Pair,
      envCount: (e: string, last: number, listLast: number, names: number) => [`${e}: las migraciones no cuadran`, `El registro dice que llegó hasta la ${String(last).padStart(4, "0")}, pero su lista (${names}) termina en la ${String(listLast).padStart(4, "0")}.`] as Pair,
      envMissing: (e: string, n: number, first: string) => [`${e}: ${n === 1 ? "falta 1 migración" : `faltan ${n} migraciones`}`, `Están en el código de su rama y no en el registro: ${first}${n > 3 ? "…" : ""}.`] as Pair,
      prodUnset: ["Nadie dijo quién migra la base de producción", "Una publicación con migraciones espera hasta que lo digas."] as Pair,
      prodNoDb: (e: string) => [`Elige la base de datos de ${e}`, "Es el dato que falta para saber quién migra. Una publicación con migraciones espera hasta entonces."] as Pair,
      noteStale: ["La nota del proyecto está vieja", "Algo cambió después de escribirla. Los agentes la leen al empezar."] as Pair,
      aiTrailers: (n: number, of: number, chosen: boolean) => [`${n} de ${of} commits llevan coautor de IA`, chosen ? "Tu regla no lo permite. Plania quitará esa línea antes de subir." : "Todavía no elegiste una regla de commits, y por defecto no se permite. Plania quitará esa línea antes de subir."] as Pair,
      noConvention: ["Elige una convención de commits", "Los agentes escriben como quieren hasta que elijas una."] as Pair,
      commitsRule: (n: number, of: number) => ["Elige cómo se escriben los commits", `Los agentes escriben como quieren, y ${n} de ${of} commits llevan coautor de IA. Plania ya quita esa línea antes de subir.`] as Pair,
      startMissing: (b: string) => [`La rama de trabajo ${b} no existe en GitHub`, "Taller corta cada ticket desde ahí: sin ella no puede empezar. Créala o elige otra en Repositorio y ramas."] as Pair,
      ghSession: ["Plania usa tu sesión de gh, con control total de tus repos", "Más seguro: una llave solo para este repo, o la app de Plania en GitHub con los repos que elijas."] as Pair,
      keyFailed: (s: string) => [`La llave de ${s} no pasó la última prueba`, "El servicio la rechazó. Cámbiala en Conexiones y llaves."] as Pair,
      keyExpired: (s: string) => [`La llave de ${s} venció`, "Plania ya no puede usarla."] as Pair,
      keyExpiring: (s: string, d: number) => [`La llave de ${s} vence en ${d} ${d === 1 ? "día" : "días"}`, "Cámbiala antes de que venza."] as Pair,
      whenDiffers: (e: string, saved: string, seen: string, file: string) => [`${e} dice «${saved}», pero el código migra «${seen}»`, `Lo vi en ${file}. Publicar lee lo que dice aquí: corrígelo para que diga lo que pasa.`] as Pair,
      byHand: (e: string) => [`${e} se migra a mano`, "Alguien tiene que acordarse en cada publicación. Si es a propósito, acéptalo con una razón."] as Pair,
      buildNoLock: (e: string) => [`${e} migra al construir la versión, sin candado`, "Dos construcciones a la vez migrarían a la vez, y si la construcción falla después de migrar queda la base nueva con código viejo. Si solo una rama construye aquí, acéptalo con una razón."] as Pair,
      accepted: (title: string) => `Aceptado: ${title}`,
      startMigrates: (e: string, file: string, line: string) => [`${e} migra al arrancar la app`, `${file}: ${line}. Cada reinicio o copia de la app migraría a la vez; mejor en la construcción o a mano.`] as Pair,
      noSqlReview: (e: string) => [`${e}: nadie revisa el SQL antes de migrar`, "squawk avisa si una migración borra datos o bloquea tablas. Es gratis."] as Pair,
      noHealth: (e: string) => [`${e} no tiene cómo comprobar que abre`, "Sin una dirección de salud ni páginas que abrir, nada avisa si una publicación rompe la app."] as Pair,
      missingVars: (e: string, n: number, list: string) => [`${e}: ${n === 1 ? "falta 1 variable" : `faltan ${n} variables`}`, list] as Pair,
      publicRepo: "Repo público: reglas de GitHub y minutos de Actions gratis",
      fakeData: (e: string) => `${e} usa datos falsos`,
      allGood: "GitHub, la carpeta y las llaves responden",
    },
    fix: {
      code: "Abrir Repositorio y ramas",
      conn: "Conectar",
      connChange: "Cambiar la llave",
      recheck: "Volver a leer",
      ci: "Abrir Pruebas",
      deps: "Abrir Actualizaciones",
      alertsOn: "Encender alertas",
      createBranch: "Crear la rama",
      createLabel: (b: string, from: string) => "Crear la rama " + b + " desde " + from,
      staged: "En tus cambios",
      alertsSee: "Ver las alertas",
      env: "Abrir el entorno",
      commits: "Elegir",
      who: "Decir quién migra",
      pickDb: "Elegir la base",
      see: "Ver",
      /** Despliegue redesign (DesReglas): the AI line finding opens Commits by name. */
      openCommits: "Abrir Commits",
    },
    conn: {
      lead: "Cada cuenta que Plania usa para este proyecto: cómo se conectó, qué puede hacer, qué le falta y cuándo vence. Las llaves viven en el llavero de esta Mac; nunca entran a la base de Plania, a git ni a una corrida de un agente.",
      leadFile: "Cada cuenta que Plania usa para este proyecto: cómo se conectó, qué puede hacer, qué le falta y cuándo vence. Las llaves viven en un archivo que solo tu usuario puede leer; nunca entran a la base de Plania, a git ni a una corrida de un agente.",
      connected: "conectado",
      notConnected: "sin conectar",
      how: "Cómo",
      can: "Puede",
      expires: "Vence",
      lastUse: "Último uso",
      neverExpires: "No vence",
      keychain: (l4: string) => `Llave en el llavero de esta Mac · ••••${l4}`,
      file: (l4: string) => `Llave en un archivo protegido · ••••${l4}`,
      ghSession: "Tu sesión de gh (gh auth token)",
      ghEnv: (v: string) => `La variable ${v}`,
      ghFile: "El archivo ~/.config/plania/github-token",
      onlyProject: "Solo lo que la llave abre",
      allRepos: (scopes: string) => `${scopes}: control total de todos tus repos`,
      scopes: (scopes: string) => scopes,
      test: "Probar",
      testing: "Probando…",
      change: "Cambiar",
      connect: "Conectar",
      remove: "Quitar",
      paste: "Pega la llave",
      save: "Guardar y probar",
      saving: "Probando…",
      keyNote: "Se guarda solo si el servicio la acepta. Solo Plania la usa; los agentes nunca la ven. Después solo se muestran los últimos 4 caracteres.",
      // PLA-133: the GitHub key's variable, moved here from Ajustes › Avanzado.
      keyEnv: "O la llave en una variable",
      keyEnvHint: "El nombre de la variable que la guarda en esta Mac. Plania la usa en vez de la sesión de gh para leer sus propuestas y pruebas. Nunca la llave misma.",
      keyEnvLabel: "Variable de la llave de GitHub",
      keyEnvNone: "ninguna",
      keyEnvBad: "Va el NOMBRE de la variable (mayúsculas, números y _), nunca la llave.",
      works: "Responde",
      // PLA-I70-22: one Spanish sentence; the service's own words (often English) are behind «Detalle».
      rejected: (status: number | null) => `El servicio rechazó la llave${status ? ` (${status})` : ""}. No se guardó.`,
      // PLA-I89-1: Neon asks for an organization: the key is fine.
      orgMissing: "La llave está bien, pero Neon pide una organización y Plania no encontró ninguna que esta llave abra. No se guardó. En Neon, entra a tu organización y crea ahí la llave (Configuración de la organización › Llaves de API), y pégala aquí.",
      orgPick: "Esta llave abre varias organizaciones de Neon. ¿Con cuál trabaja Plania?",
      orgSave: "Guardar con esta",
      orgChoose: "Esta llave abre varias organizaciones de Neon. Pulsa «Cambiar» y vuelve a pegarla para elegir una.",
      org: "Organización",
      detail: "Detalle",
      invalid: "Esa llave tiene espacios, comillas o una etiqueta. Pega solo la llave.",
      storeFailed: "El llavero no la guardó. Nada cambió.",
      unreachable: "No se pudo llegar al servicio. Intenta de nuevo.",
      addTitle: "Agregar una conexión",
      addHint: "Nativo: por su API · Detectado: solo lectura · Manual: tu comando con una lista",
      servers: "Servicios",
      dbs: "Bases de datos",
      manualNote: "¿No está el tuyo? Los de línea punteada no llevan llave: se eligen dentro de un entorno. Con «Manual» escribes ahí el comando que despliega, el que vuelve atrás y qué comprobar; Plania lo guarda y lo muestra, nunca lo corre.",
      paid: "de pago",
      badge: { native: "Nativo", detected: "Detectado", manual: "Manual" } as Record<Badge, string>,
      detectedHow: "Leído de esta Mac, sin llave",
      localDbs: (n: number) => `${n} ${n === 1 ? "base" : "bases"} en el Postgres de esta Mac`,
      macHow: "Corre en esta Mac",
      ghWorks: ["Leer ramas, propuestas y corridas", "Abrir propuestas que corren el CI nuevo", "Encender y apagar flujos"],
      ghNeedsAdmin: "Crear reglas de GitHub necesita permiso de administración",
      ghAdmin: "Tienes permiso de administración en este repo",
      providerWorks: "Leer y probar con su API",
      providerMore: "Sin llave, Plania solo ve lo que GitHub reporta",
      account: "Cuenta",
      rejectedChip: "rechazada",
      expiredChip: "vencida",
      expiresIn: (n: number) => `vence en ${n} ${n === 1 ? "día" : "días"}`,
      ghRefused: (src: string) => `${src}: GitHub no la aceptó. Cámbiala o quítala.`,
      releasesHow: "Usa tu conexión de GitHub, sin llave aparte",
      removeAsk: (used: string) => `Si quitas esta llave, Plania pierde el acceso a: ${used}. Se puede volver a poner.`,
      removeNone: "Nada de este proyecto usa esta llave ahora.",
      removeYes: "Sí, quitar la llave",
      cancel: "Cancelar",
      usedGithub: "las ramas, pruebas y propuestas de GitHub",
    },
    prop: {
      lead: "Las propuestas (PR) de este proyecto, agrupadas por la rama a la que entran.",
      into: (b: string) => `Hacia ${b}`,
      noBase: "Sin rama destino",
      open: "abierta",
      merged: "fusionada",
      closed: "cerrada",
      none: "Ninguna propuesta en los últimos 30 días.",
      noneSay: "Cuando tú o un agente abran una propuesta, aparece aquí con su rama, sus pruebas y si ya entró.",
      ci: { success: "pruebas ✓", failure: "pruebas ✗", pending: "pruebas corriendo", none: "sin pruebas" } as Record<string, string>,
      openOnGithub: "Abrir en GitHub",
    },
    hist: {
      lead: "Cada cambio del camino: quién, dónde y cómo se deshace. También los cambios hechos fuera de Plania que Plania detectó.",
      when: "Cuándo",
      who: "Quién",
      what: "Qué",
      where: "Dónde",
      undo: "Cómo se deshace",
      undoBtn: "Deshacer",
      undoStaged: "En el cambio: revisa y aplica",
      none: "Todavía no hay cambios.",
      noneSay: "Cuando apliques un cambio desde Despliegue, o alguien cambie el camino fuera de Plania, aparece aquí con quién fue y cómo se deshace.",
      table: "Tabla de cambios",
      whoOwner: "Tú",
      whoOutside: "Fuera de Plania",
      dest: { plania: "Plania", proveedor: "Servicio", github: "GitHub", pr: "Propuesta", llavero: "Llavero" } as Record<string, string>,
    },
    runs: { branch: (b: string) => `Rama ${b}`, pr: "Cada propuesta", promote: (e: string) => `El build de ${e}`, tags: (p: string) => `Etiquetas ${p}`, none: "Todavía nada" },
    soon: "Esta sección llega en el siguiente paso.",
    readError: "el camino de este proyecto",
    reading: "Leyendo el camino…",
    addEnv: "+ Agregar entorno",
    ago: { now: "hace un momento", min: (n: number) => `hace ${n} min`, h: (n: number) => `hace ${n} h`, d: (n: number) => `hace ${n} ${n === 1 ? "día" : "días"}` },
    sources: { github: "de GitHub", plania: "de Plania", mac: "de esta Mac", camino: "de tu configuración", settings: "de la configuración anterior", default: "por defecto" } as Record<string, string>,
  },
  en: {
    door: "Deploy",
    toFix: (n: number) => `${n} TO FIX`,
    clear: "READY",
    title: (p: string) => `${p}'s path`,
    lead: "How this project's code reaches people. Configuration only: releasing, migrating and merging stay in Release.",
    checkedAgo: (ago: string) => `Checked ${ago}`,
    neverChecked: "Not checked yet",
    checking: "Checking…",
    recheck: "Check again",
    ready: { bad: (n: number) => (n === 1 ? "1 thing blocks" : `${n} things block`), warn: "Works, with warnings", ok: "All in order", unread: "Could not check", taller: "Taller cannot start", more: (n: number) => `${n} to fix` },
    sections: {
      resumen: "The whole path",
      conn: "Connections and keys",
      propuestas: "Pull requests",
      codigo: "Repository and branches",
      commits: "Commits",
      ci: "Tests",
      hist: "History",
      envs: "Environments",
    },
    sub: {
      resumenSetup: "Getting started",
      resumen: "What needs attention",
      conn: (n: number) => `${n} ${n === 1 ? "connection" : "connections"}`,
      propuestas: (open: number) => (open ? `${open} open` : "None open"),
      hist: (n: number) => `${n} ${n === 1 ? "change" : "changes"}`,
      envOff: "Off",
      noServer: "no server",
    },
    models: { trunk: "One main branch", integ: "Integration branch", tags: "Versions by tag" },
    resumen: {
      lead: "This project's path and what Plania found, from what blocks to what is fine.",
      leadSetup: "This project is not released yet. What is missing for a healthy path, in order.",
      attention: (n: number) => `To fix · ${n}`,
      know: (n: number) => `Good to know · ${n}`,
      bySeverity: "By severity",
      good: "Fine",
      seeAll: (n: number) => "See all " + n,
      seeLess: "See less",
      nothing: "Nothing needs attention.",
      foot: "Only you change the path. Agents read it and may propose changes; they reach your Inbox.",
      setup: "To get started",
      open: "Open",
    },
    expert: {
      title: "Expert mode",
      hint: "Tables, switches and step-by-step editing",
      recTitle: "Recommended for this project",
      already: "already so",
      use: "Use the recommended",
      done: "Already like this",
      codigo: {
        rule: (b: string) => `Protect ${b}: only through a PR and it cannot be deleted`,
        mergeTrunk: (pub: string) => `Each PR enters ${pub} as a single commit titled as the PR, and its branch is deleted on merge`,
        mergeInteg: (integ: string, pub: string) => `Each ticket PR enters ${integ} as a single commit titled as the PR and its branch is deleted on merge; ${pub} still takes the merge commit on release`,
        mergeNoRules: (integ: string) => `Plania merges each ticket PR into ${integ} as a single commit titled as the PR (GitHub does not enforce it in this repo), and its branch is deleted on merge`,
        githubDiffers: "not yet on GitHub",
        bypass: {
          never: (b: string) => `Nobody can skip the rule on ${b}, you included: everything goes through a PR, releasing too.`,
          pull_requests_only: (b: string) => `You can skip the rule on ${b} only when merging a PR; pushing directly is refused.`,
          always: (b: string) => `You can skip the rule on ${b}: GitHub lets you push directly.`,
          exempt: (b: string) => `The rule on ${b} does not apply to you: GitHub lets you push directly.`,
          unknown: (b: string) => `${b} takes PRs only. Whether you can skip the rule could not be read: check again.`,
        },
      },
      commits: { conv: (n: string) => `Write commits in the ${n} format`, ai: "Strip the AI co-author line before pushing" },
      ci: { none: "Create a test workflow from the project's scripts", have: (n: number) => `${n} test ${n === 1 ? "workflow" : "workflows"} already run: see Expert mode for which ones are required`, require: (names: string, b: string) => `Require ${names} to enter ${b}` },
      env: { sql: "Review the SQL before migrating", approve: "Ask for your approval when a migration deletes data", backup: "Back up the database before migrating", health: "Check that it opens after releasing", when: "Migrate in its own step, before it takes traffic", pickDb: (e: string) => `Pick ${e}'s database` },
    },
    live: {
      title: "From your work to people",
      work: "Your work",
      proposal: "Proposal",
      tests: "Tests",
      people: "People",
      legend: { live: "flows", blocked: "blocked", idle: "unused" },
      from: (b: string) => `starts from ${b}`,
      open: (n: number) => (n ? `${n} open` : "none open"),
      into: (b: string) => `goes into ${b}`,
      flows: (n: number) => (n ? `${n} ${n === 1 ? "workflow" : "workflows"}` : "none"),
      required: "required",
      notRequired: "not required",
      protectedYes: "protected",
      protectedNo: "unprotected",
      published: "published branch",
      noEnv: "no environment",
      notLive: "not released yet",
      noAddress: "no address",
      noRepo: "no repository",
      unread: "not read",
      aria: (label: string, state: string) => `${label}: ${state}. Open`,
      state: { ok: "fine", warn: "with warnings", bad: "blocks", info: "fine", off: "unused" },
    },
    sevWord: { bad: "Blocks", warn: "Warning", info: "Good to know", ok: "Fine" },
    good: (n: number) => (n === 1 ? "1 thing is fine" : `${n} things are fine`),
    strip: {
      code: "Code",
      tests: "Tests",
      noRepo: "no repository",
      none: "none",
      unread: "not read",
      required: "required",
      notRequired: "not required",
      public: "public",
      private: "private",
      off: "off",
    },
    setup: {
      repo: "Repository on GitHub",
      roles: "What each branch means",
      tests: "Tests that run on every PR",
      commits: "How commits are written",
      where: "Where it will be released",
      noneYet: "None yet",
      noConvention: "No convention",
      later: "Later",
      onEach: "On every PR",
    },
    f: {
      noRepo: ["No repository on GitHub", "Without a repository, Plania cannot read branches, tests or PRs."] as Pair,
      noToken: ["Plania has no GitHub key", "Without a key it reads no branches, rules, tests or runs. Save one in Connections and keys."] as Pair,
      unauthorized: ["GitHub refused the key", "The key expired or has no access to this repository."] as Pair,
      notFound: (r: string) => [`GitHub cannot find ${r}`, "The name changed, the repo was deleted, or the key cannot see it."] as Pair,
      network: ["GitHub could not be read", "The network failed while checking and there is no earlier read yet. Check again in a moment."] as Pair,
      stale: (ago: string) => ["GitHub did not answer", `What you see is the last good read, from ${ago} ago. Nothing is offered to create in the meantime.`] as Pair,
      unprotected: (b: string) => [`${b} is not protected`, "Anyone can push to it or delete it, with no PR and no tests. On a public repo rules are free."] as Pair,
      noRulesPlan: ["GitHub does not protect branches on this repo", "It is private on the free plan. Plania will enforce your rules on its own merges; GitHub does not stop a direct push."] as Pair,
      pubMissing: (b: string) => [`The published branch ${b} does not exist on GitHub`, "Release and Taller expect it. Pick the real branch in Repository and branches."] as Pair,
      integMissing: (b: string) => [`The integration branch ${b} does not exist on GitHub`, "Deliveries merge there. Pick a real branch or drop integration."] as Pair,
      folderMissing: (f: string) => [`The folder ${f} does not exist`, "Taller starts from that folder. Pick a clone of this repo in Repository and branches."] as Pair,
      folderNotClone: (f: string) => [`${f} is not a clone of this repo`, "Its origin is another repository, or none. Taller would work on the wrong code."] as Pair,
      noWorkflows: ["No tests on GitHub", "Nothing checks a PR before it merges. Plania can propose a workflow with your scripts."] as Pair,
      ghostCheck: (r: string, state: string) => [`The rule «${r}» requires a check nobody produces`, `It is ${state}. If it is turned on, no PR can merge.`] as Pair,
      nothingRequired: (b: string) => [`Nothing requires green tests to enter ${b}`, "Today a red PR can be merged."] as Pair,
      alertsOff: ["Security alerts are off", "GitHub does not warn when a package you use has a known flaw. On a public repo they are free."] as Pair,
      secUnread: (why: string) => ["The repo's security could not be read", why] as Pair,
      openAlerts: (n: number, critical: number, high: number) => [`${n} open security ${n === 1 ? "alert" : "alerts"}`, `${critical} critical, ${high} high. Publishing warns while there are critical or high ones.`] as Pair,
      wfWarnings: (n: number) => [`${n} ${n === 1 ? "warning" : "warnings"} in the test workflows`, "Each has its fix, or the risk can be accepted with a reason."] as Pair,
      envBehind: (e: string, commit: string, head: string, b: string) => [`${e}: the record does not match ${b}`, `The record says ${commit}; ${b} is already at ${head}.`] as Pair,
      envCount: (e: string, last: number, listLast: number, names: number) => [`${e}: the migrations do not add up`, `The record says it reached ${String(last).padStart(4, "0")}, but its list (${names}) ends at ${String(listLast).padStart(4, "0")}.`] as Pair,
      envMissing: (e: string, n: number, first: string) => [`${e}: ${n} ${n === 1 ? "migration" : "migrations"} missing`, `In its branch's code and not in the record: ${first}${n > 3 ? "…" : ""}.`] as Pair,
      prodUnset: ["Nobody said who migrates the production database", "A release with migrations waits until you say."] as Pair,
      prodNoDb: (e: string) => [`Pick ${e}'s database`, "It is the one thing missing to know who migrates. A release with migrations waits until then."] as Pair,
      noteStale: ["The project's note is stale", "Something changed after it was written. Agents read it when they start."] as Pair,
      aiTrailers: (n: number, of: number, chosen: boolean) => [`${n} of ${of} commits carry an AI co-author`, chosen ? "Your rule does not allow it. Plania will strip that line before pushing." : "You have not picked a commit rule yet, and by default it is not allowed. Plania will strip that line before pushing."] as Pair,
      noConvention: ["Pick a commit convention", "Agents write as they like until you pick one."] as Pair,
      commitsRule: (n: number, of: number) => ["Pick how commits are written", `Agents write as they like, and ${n} of ${of} commits carry an AI co-author. Plania already strips that line before pushing.`] as Pair,
      startMissing: (b: string) => [`The working branch ${b} does not exist on GitHub`, "Taller cuts every ticket from it: without it, it cannot start. Create it or pick another in Repository and branches."] as Pair,
      ghSession: ["Plania uses your gh session, with full control of your repos", "Safer: a key for this repo only, or Plania's GitHub app with the repos you pick."] as Pair,
      keyFailed: (s: string) => [`The ${s} key failed its last test`, "The service refused it. Change it in Connections and keys."] as Pair,
      keyExpired: (s: string) => [`The ${s} key expired`, "Plania can no longer use it."] as Pair,
      keyExpiring: (s: string, d: number) => [`The ${s} key expires in ${d} ${d === 1 ? "day" : "days"}`, "Change it before it expires."] as Pair,
      whenDiffers: (e: string, saved: string, seen: string, file: string) => [`${e} says «${saved}», but the code migrates «${seen}»`, `Seen in ${file}. Release reads what this says: fix it so it says what happens.`] as Pair,
      byHand: (e: string) => [`${e} is migrated by hand`, "Someone has to remember on every release. If it is on purpose, accept it with a reason."] as Pair,
      buildNoLock: (e: string) => [`${e} migrates inside the build with no lock`, "Two builds at once would migrate at once, and a build that fails after migrating leaves a new schema with old code. If only one branch builds here, accept it with a reason."] as Pair,
      accepted: (title: string) => `Accepted: ${title}`,
      startMigrates: (e: string, file: string, line: string) => [`${e} migrates when the app starts`, `${file}: ${line}. Every restart or copy of the app would migrate at once; better in the build or by hand.`] as Pair,
      noSqlReview: (e: string) => [`${e}: nobody reviews the SQL before migrating`, "squawk warns when a migration deletes data or locks tables. It is free."] as Pair,
      noHealth: (e: string) => [`${e} has no way to check it opens`, "With no health address and no pages to open, nothing warns when a release breaks the app."] as Pair,
      missingVars: (e: string, n: number, list: string) => [`${e}: ${n} ${n === 1 ? "variable" : "variables"} missing`, list] as Pair,
      publicRepo: "Public repo: GitHub rules and Actions minutes are free",
      fakeData: (e: string) => `${e} uses fake data`,
      allGood: "GitHub, the folder and the keys answer",
    },
    fix: {
      code: "Open Repository and branches",
      conn: "Connect",
      connChange: "Change the key",
      recheck: "Read again",
      ci: "Open Tests",
      alertsOn: "Turn on alerts",
      createBranch: "Create the branch",
      createLabel: (b: string, from: string) => "Create the branch " + b + " from " + from,
      staged: "In your changes",
      alertsSee: "See the alerts",
      deps: "Open Updates",
      env: "Open the environment",
      commits: "Pick",
      who: "Say who migrates",
      pickDb: "Pick the database",
      see: "See",
      openCommits: "Open Commits",
    },
    conn: {
      lead: "Every account Plania uses for this project: how it was connected, what it can do, what it lacks and when it expires. Keys live in this Mac's keychain; they never enter Plania's database, git or an agent's run.",
      leadFile: "Every account Plania uses for this project: how it was connected, what it can do, what it lacks and when it expires. Keys live in a file only your user can read; they never enter Plania's database, git or an agent's run.",
      connected: "connected",
      notConnected: "not connected",
      how: "How",
      can: "Can",
      expires: "Expires",
      lastUse: "Last used",
      neverExpires: "Never",
      keychain: (l4: string) => `Key in this Mac's keychain · ••••${l4}`,
      file: (l4: string) => `Key in a protected file · ••••${l4}`,
      ghSession: "Your gh session (gh auth token)",
      ghEnv: (v: string) => `The variable ${v}`,
      ghFile: "The file ~/.config/plania/github-token",
      onlyProject: "Only what the key opens",
      allRepos: (scopes: string) => `${scopes}: full control of all your repos`,
      scopes: (scopes: string) => scopes,
      test: "Test",
      testing: "Testing…",
      change: "Change",
      connect: "Connect",
      remove: "Remove",
      paste: "Paste the key",
      save: "Save and test",
      saving: "Testing…",
      keyNote: "It is saved only if the service accepts it. Only Plania uses it; agents never see it. Afterwards only its last 4 characters show.",
      keyEnv: "Or the key in a variable",
      keyEnvHint: "The name of the variable that holds it on this Mac. Plania uses it instead of the gh session to read its PRs and checks. Never the key itself.",
      keyEnvLabel: "Variable of the GitHub key",
      keyEnvNone: "none",
      keyEnvBad: "The variable's NAME goes here (capitals, digits and _), never the key.",
      works: "Answers",
      rejected: (status: number | null) => `The service refused the key${status ? ` (${status})` : ""}. Not saved.`,
      orgMissing: "The key is fine, but Neon asks for an organization and Plania found none this key opens. Not saved. In Neon, open your organization and create the key there (Organization settings › API keys), then paste it here.",
      orgPick: "This key opens several Neon organizations. Which one does Plania work in?",
      orgSave: "Save with this one",
      orgChoose: "This key opens several Neon organizations. Press «Change» and paste it again to pick one.",
      org: "Organization",
      detail: "Detail",
      invalid: "That key has spaces, quotes or a label. Paste just the key.",
      storeFailed: "The keychain did not save it. Nothing changed.",
      unreachable: "The service could not be reached. Try again.",
      addTitle: "Add a connection",
      addHint: "Native: through its API · Detected: read-only · Manual: your command with a checklist",
      servers: "Services",
      dbs: "Databases",
      manualNote: "Yours is not here? The dashed ones take no key: you pick them inside an environment. With «Manual» you write there the deploy command, the rollback command and what to check; Plania keeps and shows them, it never runs them.",
      paid: "paid",
      badge: { native: "Native", detected: "Detected", manual: "Manual" } as Record<Badge, string>,
      detectedHow: "Read from this Mac, no key",
      localDbs: (n: number) => `${n} ${n === 1 ? "database" : "databases"} on this Mac's Postgres`,
      macHow: "Runs on this Mac",
      ghWorks: ["Read branches, PRs and runs", "Open PRs that run the new CI", "Turn workflows on and off"],
      ghNeedsAdmin: "Creating GitHub rules needs admin permission",
      ghAdmin: "You have admin permission on this repo",
      providerWorks: "Read and test through its API",
      providerMore: "Without a key, Plania only sees what GitHub reports",
      account: "Account",
      rejectedChip: "refused",
      expiredChip: "expired",
      expiresIn: (n: number) => `expires in ${n} ${n === 1 ? "day" : "days"}`,
      ghRefused: (src: string) => `${src}: GitHub did not accept it. Change it or remove it.`,
      releasesHow: "Uses your GitHub connection, no separate key",
      removeAsk: (used: string) => `If you remove this key, Plania loses access to: ${used}. You can put it back.`,
      removeNone: "Nothing in this project uses this key right now.",
      removeYes: "Yes, remove the key",
      cancel: "Cancel",
      usedGithub: "GitHub branches, tests and proposals",
    },
    prop: {
      lead: "This project's pull requests, grouped by the branch they go into.",
      into: (b: string) => `Into ${b}`,
      noBase: "No target branch",
      open: "open",
      merged: "merged",
      closed: "closed",
      none: "No pull requests in the last 30 days.",
      noneSay: "When you or an agent open a pull request, it shows here with its branch, its checks and whether it went in.",
      ci: { success: "tests ✓", failure: "tests ✗", pending: "tests running", none: "no tests" } as Record<string, string>,
      openOnGithub: "Open on GitHub",
    },
    hist: {
      lead: "Every change to the path: who, where and how to undo it. Also changes made outside Plania that Plania noticed.",
      when: "When",
      who: "Who",
      what: "What",
      where: "Where",
      undo: "How to undo",
      undoBtn: "Undo",
      undoStaged: "In the change: review and apply",
      none: "No changes yet.",
      noneSay: "When you apply a change from Despliegue, or someone changes the path outside Plania, it shows here with who did it and how to undo it.",
      table: "Changes table",
      whoOwner: "You",
      whoOutside: "Outside Plania",
      dest: { plania: "Plania", proveedor: "Service", github: "GitHub", pr: "PR", llavero: "Keychain" } as Record<string, string>,
    },
    runs: { branch: (b: string) => `Branch ${b}`, pr: "Each PR", promote: (e: string) => `${e}'s build`, tags: (p: string) => `Tags ${p}`, none: "Nothing yet" },
    soon: "This section arrives in the next step.",
    readError: "this project's path",
    reading: "Reading the path…",
    addEnv: "+ Add an environment",
    ago: { now: "just now", min: (n: number) => `${n} min ago`, h: (n: number) => `${n} h ago`, d: (n: number) => `${n} ${n === 1 ? "day" : "days"} ago` },
    sources: { github: "from GitHub", plania: "from Plania", mac: "from this Mac", camino: "from your setup", settings: "from earlier settings", default: "default" } as Record<string, string>,
  },
});

export const caminoWords = (language: Language = getLanguage()) => words(CAMINO_WORDS, language);
type W = ReturnType<typeof caminoWords>;

export function agoText(iso: string | null, now: Date, w: W = caminoWords()): string | null {
  if (!iso) return null;
  const s = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 1000);
  if (s < 60) return w.ago.now;
  if (s < 3600) return w.ago.min(Math.floor(s / 60));
  if (s < 86_400) return w.ago.h(Math.floor(s / 3600));
  return w.ago.d(Math.floor(s / 86_400));
}

// ---- the catalog (from the research: what each service does through its API, and what costs money)
const SERVICES: Pick<ServiceInfo, "id" | "kind" | "badge">[] = [
  { id: "vercel", kind: "server", badge: "native" },
  { id: "netlify", kind: "server", badge: "native" },
  { id: "render", kind: "server", badge: "native" },
  { id: "railway", kind: "server", badge: "native" },
  { id: "fly", kind: "server", badge: "native" },
  { id: "cloudflare", kind: "server", badge: "native" },
  { id: "github_releases", kind: "server", badge: "native" },
  { id: "mac_service", kind: "server", badge: "manual" },
  { id: "own_server", kind: "server", badge: "manual" },
  { id: "neon", kind: "db", badge: "native" },
  { id: "supabase", kind: "db", badge: "native" },
  { id: "planetscale", kind: "db", badge: "native" },
  { id: "postgres", kind: "db", badge: "manual" },
  { id: "mysql", kind: "db", badge: "manual" },
  { id: "local_postgres", kind: "db", badge: "detected" },
];
type ServiceWords = Record<string, Pick<ServiceInfo, "name" | "paid" | "does" | "token">>;
export const CATALOG_WORDS = defineWords({
  es: {
    vercel: { name: "Vercel", paid: null, does: ["Ver cada despliegue", "Volver atrás al instante (solo dominios; las variables no vuelven)", "Leer nombres de variables"], token: "Token con vencimiento" },
    netlify: { name: "Netlify", paid: null, does: ["Ver cada despliegue", "Volver atrás (restaurar un despliegue)", "Leer nombres de variables"], token: "Token personal con vencimiento" },
    render: { name: "Render", paid: "Previas por propuesta: plan Pro", does: ["Ver cada despliegue", "Volver atrás con build y variables"], token: "Llave de API" },
    railway: { name: "Railway", paid: null, does: ["Ver cada despliegue", "Volver atrás si el servicio lo permite"], token: "Token de cuenta" },
    fly: { name: "Fly.io", paid: null, does: ["Ver cada versión", "Volver atrás: redesplegar la imagen anterior"], token: "Token de despliegue con vencimiento" },
    cloudflare: { name: "Cloudflare", paid: null, does: ["Ver versiones", "Volver atrás entre las últimas 100 versiones"], token: "Token con permisos y vencimiento" },
    github_releases: { name: "GitHub Releases", paid: null, does: ["Publicar una versión por etiqueta", "Marcar la anterior como la última"], token: "Tu conexión de GitHub" },
    mac_service: { name: "Servicio en esta Mac", paid: null, does: ["Reiniciar con tu comando", "Volver atrás si guardas la versión anterior"], token: "Sin llave: corre en esta Mac" },
    own_server: { name: "Servidor propio", paid: null, does: ["Desplegar con tu comando", "Volver atrás con tu comando"], token: "Tu propio acceso" },
    neon: { name: "Neon", paid: null, does: ["Copia antes de migrar (rama)", "Restaurar en segundos"], token: "Llave de API" },
    supabase: { name: "Supabase", paid: "Copias automáticas y ramas: planes de pago", does: ["Leer el estado de migraciones"], token: "Token de acceso" },
    planetscale: { name: "PlanetScale", paid: "Sin plan gratis", does: ["Copias cada 12 h", "Cambios por solicitud revisable"], token: "Token de servicio (id:token)" },
    postgres: { name: "Postgres", paid: null, does: ["Copia con pg_dump en esta Mac", "Restaurar con pg_restore"], token: "Un usuario que solo migra" },
    mysql: { name: "MySQL", paid: null, does: ["Copia con mysqldump", "Restaurar esa copia"], token: "Un usuario que solo migra" },
    local_postgres: { name: "Postgres local", paid: null, does: ["Copia antes de migrar", "Restaurar esa copia"], token: "Sin llave: esta Mac" },
  } as ServiceWords,
  en: {
    vercel: { name: "Vercel", paid: null, does: ["See each deployment", "Instant rollback (domains only; variables do not roll back)", "Read variable names"], token: "Token with an expiry" },
    netlify: { name: "Netlify", paid: null, does: ["See each deployment", "Roll back (restore a deployment)", "Read variable names"], token: "Personal token with an expiry" },
    render: { name: "Render", paid: "PR previews: Pro plan", does: ["See each deployment", "Roll back with build and variables"], token: "API key" },
    railway: { name: "Railway", paid: null, does: ["See each deployment", "Roll back when the service allows it"], token: "Account token" },
    fly: { name: "Fly.io", paid: null, does: ["See each release", "Roll back: redeploy the previous image"], token: "Deploy token with an expiry" },
    cloudflare: { name: "Cloudflare", paid: null, does: ["See versions", "Roll back among the last 100 versions"], token: "Token with permissions and an expiry" },
    github_releases: { name: "GitHub Releases", paid: null, does: ["Publish a version per tag", "Mark the previous one as latest"], token: "Your GitHub connection" },
    mac_service: { name: "Service on this Mac", paid: null, does: ["Restart with your command", "Roll back if you keep the previous version"], token: "No key: runs on this Mac" },
    own_server: { name: "Own server", paid: null, does: ["Deploy with your command", "Roll back with your command"], token: "Your own access" },
    neon: { name: "Neon", paid: null, does: ["Backup before migrating (a branch)", "Restore in seconds"], token: "API key" },
    supabase: { name: "Supabase", paid: "Automatic backups and branches: paid plans", does: ["Read the migration state"], token: "Access token" },
    planetscale: { name: "PlanetScale", paid: "No free plan", does: ["Backups every 12 h", "Changes through reviewable requests"], token: "Service token (id:token)" },
    postgres: { name: "Postgres", paid: null, does: ["Backup with pg_dump on this Mac", "Restore with pg_restore"], token: "A user that only migrates" },
    mysql: { name: "MySQL", paid: null, does: ["Backup with mysqldump", "Restore that backup"], token: "A user that only migrates" },
    local_postgres: { name: "Local Postgres", paid: null, does: ["Backup before migrating", "Restore that backup"], token: "No key: this Mac" },
  },
});
/** The services a key can be saved for (src/camino/providers.ts KEYED). */
export const KEYED: ProviderId[] = ["github", "vercel", "netlify", "render", "railway", "fly", "cloudflare", "neon", "supabase", "planetscale"];

export function catalog(language: Language = getLanguage()): ServiceInfo[] {
  const w = words(CATALOG_WORDS, language);
  return SERVICES.map((s) => ({ ...s, ...w[s.id]!, keyed: KEYED.includes(s.id) }));
}
export const serviceName = (id: ProviderId, language: Language = getLanguage()): string =>
  id === "github" ? "GitHub" : (catalog(language).find((s) => s.id === id)?.name ?? id);

// ---- reading the payload
const gh = (r: CaminoRead) => (r.discovery?.github.ok ? r.discovery.github : null);
/** PLA-I70-32: a folder as the owner knows it: «~/…» for the home folder, never «/Users/name/…». The full path goes in a tooltip. */
export const tidyPath = (p: string | null | undefined): string => (p ?? "").replace(/^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[/\\]|$)/, "~");

/** PLA-I70-3: the GitHub read on screen is an old one because the last try failed; nothing may be created from it. */
export const githubStale = (r: CaminoRead): boolean => !!gh(r)?.stale;
/** PLA-I70-3: the last try at reading GitHub failed (no read at all, or an old one kept). */
export const githubUnread = (F: Finding[]): boolean => F.some((f) => f.id === "network" || f.id === "stale");
const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "—");

/** PLA-I70-4: where a proposal Camino opens goes: the integration branch only under the integration model, else the published one. */
export const baseBranch = (r: CaminoRead): string => (r.config.model === "integ" ? (r.config.branches.integration ?? r.config.branches.published) : r.config.branches.published);
/** The branches a proposal can land on, in order, without duplicates. */
export const baseBranches = (r: CaminoRead): string[] => [...new Set([r.config.model === "integ" ? r.config.branches.integration : null, r.config.branches.published].filter((b): b is string => !!b))];

/** The project does not publish yet: no release step and no production environment. */
export const isSetup = (r: CaminoRead): boolean => !r.settings.release && !r.config.envs.some((e) => e.kind === "produccion" || e.kind === "versiones");

/** PLA-I70-10: a GitHub token exists and GitHub took it (or the repo is not chosen yet), as opposed to none or a refused one. */
export function githubConnected(r: CaminoRead): boolean {
  const d = r.discovery?.github;
  if (!d) return !!r.config.connections.github;
  return d.ok || (!!d.source && d.error !== "unauthorized");
}
/** The token was tried and GitHub refused it. */
export const githubRefused = (r: CaminoRead): boolean => {
  const d = r.discovery?.github;
  return !!d && !d.ok && d.error === "unauthorized";
};

/** PLA-I70-40: whether a ruleset's branch list covers a branch (by name, ~DEFAULT_BRANCH or ~ALL), the one match findings and the strip share. */
export const ruleCovers = (branches: string[], branch: string, defaultBranch: string): boolean => branches.some((b) => b === branch || (b === "~DEFAULT_BRANCH" && defaultBranch === branch) || b === "~ALL");

/** Whether the published branch is protected on GitHub: by Plania's or anyone's ruleset, or classic protection. */
export function protectedOn(r: CaminoRead, branch: string): boolean {
  const g = gh(r);
  if (!g) return false;
  if (g.branches.find((b) => b.name === branch)?.protected) return true;
  return g.rules.list.some((x) => x.enforcement === "active" && x.target === "branch" && ruleCovers(x.branches, branch, g.repo.default_branch));
}

/** PLA-I70-34: how many cards are actually connected (GitHub taken, a saved key, or read from this Mac), not how many are listed. */
export const connectedCount = (r: CaminoRead): number => cards(r).filter((c) => c.saved || (c.id === "github" && githubConnected(r)) || c.via === "detected").length;

/** The connection cards, in order: GitHub, every saved key, the services the environments name, then detected ones. */
export type Card = { id: ProviderId; badge: Badge; saved: boolean; via: "key" | "session" | "env" | "file" | "detected" | "mac" | null };
export function cards(r: CaminoRead): Card[] {
  const out: Card[] = [];
  const add = (c: Card) => {
    if (!out.some((x) => x.id === c.id)) out.push(c);
  };
  const g = r.discovery?.github;
  const src = g && g.ok ? g.token.source : null;
  add({ id: "github", badge: "native", saved: !!r.config.connections.github, via: r.config.connections.github ? "key" : src === "gh auth token" ? "session" : src && src.startsWith("~") ? "file" : src ? "env" : null });
  for (const id of Object.keys(r.config.connections) as ProviderId[]) if (id !== "github") add({ id, badge: "native", saved: true, via: "key" });
  for (const e of r.config.envs) {
    for (const id of [e.server.provider, e.database?.provider]) {
      if (!id || id === "github") continue;
      const info = catalog("es").find((s) => s.id === id);
      if (!info) continue;
      add({ id, badge: info.badge, saved: !!r.config.connections[id], via: info.badge === "detected" ? "detected" : info.badge === "manual" ? "mac" : r.config.connections[id] ? "key" : null });
    }
  }
  if (r.settings.vercel) add({ id: "vercel", badge: "native", saved: !!r.config.connections.vercel, via: r.config.connections.vercel ? "key" : null });
  if (r.discovery?.mac.postgres?.ok) add({ id: "local_postgres", badge: "detected", saved: false, via: "detected" });
  return out;
}

// ---- findings
export function findings(r: CaminoRead, now: Date, language: Language = getLanguage()): Finding[] {
  const w = caminoWords(language);
  const F: Finding[] = [];
  const add = (id: string, sev: Sev, sec: SectionId, [title, detail]: readonly [string, string], fix: Fix | null = null) => F.push({ id, sev, sec, title, detail, fix });
  const c = r.config;
  const pub = c.branches.published;
  const integ = c.model === "integ" ? c.branches.integration : null;
  const d = r.discovery;
  const g = gh(r);

  // GitHub reachable at all
  if (!r.settings.repo && !r.settings.no_code) add("no-repo", "warn", "codigo", w.f.noRepo, { label: w.fix.code, go: "codigo" });
  else if (d && !d.github.ok) {
    const e = d.github.error;
    if (e === "no_token") add("no-token", "bad", "conn", w.f.noToken, { label: w.fix.conn, go: "conn" });
    else if (e === "unauthorized") add("unauthorized", "bad", "conn", w.f.unauthorized, { label: w.fix.connChange, go: "conn" });
    else if (e === "not_found") add("not-found", "bad", "codigo", w.f.notFound(r.settings.repo ?? ""), { label: w.fix.code, go: "codigo" });
    else if (e === "network") add("network", "warn", "resumen", w.f.network, { label: w.fix.recheck, act: "recheck" });
  }
  // PLA-I70-3: the last good read is kept when GitHub does not answer; say so, with its age.
  if (g?.stale) add("stale", "warn", "resumen", w.f.stale(agoText(g.stale.since, now, w) ?? ""), { label: w.fix.recheck, act: "recheck" });

  if (g) {
    const names = g.branches.map((b) => b.name);
    if (!names.includes(pub)) add("pub-missing", "bad", "codigo", w.f.pubMissing(pub), { label: w.fix.code, go: "codigo" });
    else if (!g.rules.available && g.rules.reason === "plan") add("no-rules-plan", "warn", "codigo", w.f.noRulesPlan, { label: w.fix.code, go: "codigo" });
    else if (!protectedOn(r, pub)) add(`unprotected:${pub}`, "warn", "codigo", w.f.unprotected(pub), { label: w.fix.code, go: "codigo" });
    if (integ && !names.includes(integ)) add("integ-missing", "warn", "codigo", w.f.integMissing(integ), { label: w.fix.code, go: "codigo" });
    // PLA-I91-2: every ticket's worktree is cut from origin/<working branch> (src/runner/start-branch.ts): without it Taller cannot start.
    const start = r.settings.no_code ? null : (r.settings.start_branch ?? r.settings.start_default ?? null);
    if (start && !names.includes(start) && start !== integ) add("start-missing", "bad", "codigo", w.f.startMissing(start), { label: w.fix.createBranch, act: "create-branch", branch: start, from: integ && names.includes(integ) ? integ : g.repo.default_branch, go: "codigo", focus: "rama-de-trabajo" });

    if (!g.workflows.length) add("no-workflows", "warn", "ci", w.f.noWorkflows, { label: w.fix.ci, go: "ci" });
    const seen = new Set(g.checks.map((x) => x.name));
    for (const rs of g.rules.list) {
      const ghost = rs.required_checks.filter((n) => !seen.has(n));
      if (ghost.length) add(`ghost:${rs.name}`, "warn", "ci", w.f.ghostCheck(rs.name, rs.enforcement === "active" ? (language === "en" ? "on" : "encendida") : language === "en" ? "off" : "apagada"), { label: w.fix.ci, go: "ci" });
    }
    const requiredByRule = g.rules.list.some((rs) => rs.enforcement === "active" && rs.required_checks.length && ruleCovers(rs.branches, pub, g.repo.default_branch));
    if (g.workflows.length && !requiredByRule && !(c.required_checks[pub]?.length)) add(`nothing-required:${pub}`, "warn", "ci", w.f.nothingRequired(pub), { label: w.fix.ci, go: "ci" });
    // PLA-I78-10: workflow warnings count here until fixed or accepted; an unused or kept workflow's do not.
    const wfw = openWarnings(r, now);
    if (wfw.length) add("wf-warnings", "warn", "ci", w.f.wfWarnings(wfw.length), { label: w.fix.ci, go: "ci" });
    // PLA-I78-4/6: alerts off where they are free, the permission that is missing, open alerts by severity.
    const sec = g.security;
    if (sec) {
      const unread = [sec.alerts, sec.fixes].find((x) => x.state === "unknown");
      const why = unread ? pruebasWords(language).deps.reason[unread.reason ?? "error"] : "";
      if (unread) add("sec-unread", "warn", "conn", w.f.secUnread(why), { label: w.fix.deps, go: "ci", focus: "ci-deps" });
      // PLA-I91-2: the button lands on the alerts switch itself, not on the tab.
      else if (sec.alerts.state === "off" && !g.repo.private) add("alerts-off", "warn", "ci", w.f.alertsOff, { label: w.fix.alertsOn, go: "ci", focus: "ci-deps.alerts" });
      const o = sec.open;
      const n = o ? o.critical + o.high + o.medium + o.low : 0;
      if (o && n) add("open-alerts", o.critical + o.high ? "warn" : "info", "ci", w.f.openAlerts(n, o.critical, o.high), { label: w.fix.alertsSee, go: "ci", focus: "ci-deps" });
    }

    // commits
    const ai = g.commits.filter((x) => /^co-authored-by:.*\b(claude|anthropic|copilot|chatgpt|openai|gpt|cursor|codex|gemini|devin)\b/im.test(x.message)).length;
    // PLA-I91-2: no rule at all and AI trailers are one thing to do (pick the rule), so one finding.
    if (ai && !c.commits.ai && !c.commits.convention && c.source.commits !== "camino") add("commits-rule", "warn", "commits", w.f.commitsRule(ai, g.commits.length), { label: w.fix.commits, go: "commits" });
    else {
      if (ai && !c.commits.ai) add("ai-trailers", "warn", "commits", w.f.aiTrailers(ai, g.commits.length, c.source.commits === "camino"), { label: w.fix.openCommits, go: "commits" });
      if (!c.commits.convention && g.commits.length) add("no-convention", "info", "commits", w.f.noConvention, { label: w.fix.commits, go: "commits" });
    }

    if (!c.connections.github && g.token.source === "gh auth token" && (g.token.scopes ?? []).includes("repo")) add("gh-session", "info", "conn", w.f.ghSession, { label: w.fix.see, go: "conn" });
    if (!g.repo.private) add("public-repo", "ok", "ci", [w.f.publicRepo, ""]);
  }

  // the folder on this Mac
  const folder = d?.mac.folder;
  if (folder && r.settings.repo) {
    if (!folder.exists) add("folder-missing", "warn", "codigo", w.f.folderMissing(tidyPath(folder.path)), { label: w.fix.code, go: "codigo" });
    else if (folder.matches === false || !folder.clone) add("folder-not-clone", "warn", "codigo", w.f.folderNotClone(tidyPath(folder.path)), { label: w.fix.code, go: "codigo" });
  }

  // environments: Plania's record against GitHub and the code
  for (const e of c.envs) {
    // PLA-I79-10: a production with no server is not published anywhere: nothing about it can be wrong yet.
    if (notLiveYet(e, r.plania.envs)) continue;
    const rec = e.record ? r.plania.envs.find((x) => x.env === e.record) : null;
    const sec: SectionId = `env:${e.id}`;
    if (rec && g && e.runs.kind === "branch") {
      const head = g.branches.find((b) => b.name === (e.runs as { branch: string }).branch)?.sha;
      if (rec.commit && head && !head.startsWith(rec.commit) && !rec.commit.startsWith(head)) add(`env-behind:${e.id}`, "info", sec, w.f.envBehind(e.name, short(rec.commit), short(head), (e.runs as { branch: string }).branch), { label: w.fix.env, go: sec });
    }
    // PLA-I79-4: the record keeps the highest number reached (0000–0037 is 37) next to its list (38 names): those add up.
    // «No cuadran» is when the list ends somewhere else; «faltan» compares the code's names on this branch with it.
    const off = rec ? recordDisagrees(rec) : null;
    const branchFacts = e.runs.kind === "branch" ? d?.repo?.[e.runs.branch] : null;
    const codeNames = branchFacts?.ok ? (branchFacts.migrations?.names ?? []) : [];
    const missing = rec && codeNames.length ? missingFromRecord(rec, codeNames) : [];
    if (off) add(`env-count:${e.id}`, "info", sec, w.f.envCount(e.name, off.last, off.listLast, off.names), { label: w.fix.env, go: sec });
    else if (missing.length && e.kind === "produccion") add(`env-missing:${e.id}`, "info", sec, w.f.envMissing(e.name, missing.length, missing.slice(0, 3).join(", ")), { label: w.fix.env, go: sec });
    // PLA-I79-1: good news only when the owner said so; Plania's guess is never news.
    if (e.database?.data === "falsos" && !e.assumed?.includes("data") && e.kind !== "produccion") add(`fake:${e.id}`, "ok", sec, [w.f.fakeData(e.name), ""]);
    // PLA-I68-6: production's database and checks.
    const fix = { label: w.fix.env, go: sec } as Fix;
    if (e.kind === "produccion" && e.database?.provider) {
      // PLA-I79-2: the saved moment against what the branch's code does, naming the file.
      const seen = detectedWhen(e, r);
      if (seen?.file && seen.value !== e.database.migrate_when) add(`when-differs:${e.id}`, "warn", sec, w.f.whenDiffers(e.name, entornosWords(language).whenOpts[e.database.migrate_when].name, entornosWords(language).whenOpts[seen.value].name, seen.file), { ...fix, focus: envFocus(e.id, "cuando") });
      // PLA-I79-3: a deliberate choice the owner accepted with a reason shows that reason instead of a warning, until
      // its 90 days end or what it accepted stops being true.
      const deliberate = (kind: "build-lock" | "by-hand", pair: readonly [string, string]) => {
        const id = acceptableId(kind, e.id);
        const a = acceptedNow(c.accepted, id, acceptFp(kind, e, c.envs, seen?.value ?? null), now);
        if (a) add(id, "info", sec, [w.f.accepted(pair[0]), entornosWords(language).accept.line(a.reason, a.until.slice(0, 10))], fix);
        else add(id, "warn", sec, pair, fix);
      };
      if (e.database.migrate_when === "mano") deliberate("by-hand", w.f.byHand(e.name));
      if (e.database.migrate_when === "build") deliberate("build-lock", w.f.buildNoLock(e.name));
      if (!e.database.sql_review) add(`sql:${e.id}`, "info", sec, w.f.noSqlReview(e.name), fix);
    }
    // PLA-I79-3: «Al arrancar la app» is never a choice; when the code does it, that is a warning.
    const facts = e.runs.kind === "branch" ? d?.repo?.[e.runs.branch] : null;
    if (facts?.ok && facts.migrate_in.start && e.database) add(`start-migrates:${e.id}`, "warn", sec, w.f.startMigrates(e.name, facts.migrate_in.start.file, facts.migrate_in.start.line), fix);
    if (e.kind === "produccion" && e.runs.kind !== "none" && e.server.provider && e.server.provider !== "mac_service" && !e.health.url && !e.health.pages.length) add(`health:${e.id}`, "warn", sec, w.f.noHealth(e.name), fix);
    // PLA-I79-8: the names the code needs (not test-only, platform or optional) against the ones ticked as set.
    if (e.kind === "produccion" && e.vars.length) {
      const miss = varsTable(e, r, e.vars).filter((x) => x.kind === "needed" && x.present === false).map((x) => x.name);
      if (miss.length) add(`vars:${e.id}`, "warn", sec, w.f.missingVars(e.name, miss.length, miss.join(", ")), fix);
    }
  }
  // PLA-132: who migrates production, read as Publicar reads it (src/mcp/release-plan.ts): the saved production
  // environment first, then the older setting. The fix opens that environment.
  if (r.settings.release) {
    const rel = r.settings.release;
    const prodEnv = c.envs.find((e) => e.record === rel.env) ?? c.envs.find((e) => e.kind === "produccion") ?? null;
    const fromEnv = prodEnv && c.source.envs === "camino" ? (!prodEnv.database ? "none" : prodEnv.database.provider ? prodEnv.database.migrate_when : null) : null;
    // PLA-158 (F-25): when the environment has a database but no service, that is the one field missing: say it, and land on it.
    const noDb = !!prodEnv?.database && !prodEnv.database.provider;
    if (!fromEnv && !rel.prod_migrations && !(prodEnv && notLiveYet(prodEnv, r.plania.envs)))
      add("prod-unset", "info", "resumen", noDb ? w.f.prodNoDb(prodEnv!.name) : w.f.prodUnset, prodEnv ? { label: noDb ? w.fix.pickDb : w.fix.who, go: `env:${prodEnv.id}`, focus: envFocus(prodEnv.id, noDb ? "base" : "cuando") } : undefined);
  }

  // Plania's own note
  if (r.plania.note_stale) add("note-stale", "info", "resumen", w.f.noteStale);

  // keys
  for (const [id, m] of Object.entries(c.connections) as [ProviderId, NonNullable<CaminoRead["config"]["connections"][ProviderId]>][]) {
    const name = serviceName(id, language);
    // PLA-I92-11: the detail says the most likely cause (expired, no access to the team) when the service told it.
    if (m.test && !m.test.ok) add(`key-failed:${id}`, "bad", "conn", m.test.cause ? [w.f.keyFailed(name)[0], refusalLine(name, m.test.cause, language)] : w.f.keyFailed(name), { label: w.fix.connChange, go: "conn" });
    else if (m.expires_at) {
      const days = Math.ceil((new Date(m.expires_at).getTime() - now.getTime()) / 86_400_000);
      if (days <= 0) add(`key-expired:${id}`, "bad", "conn", w.f.keyExpired(name), { label: w.fix.connChange, go: "conn" });
      else if (days <= 14) add(`key-expiring:${id}`, "warn", "conn", w.f.keyExpiring(name, days), { label: w.fix.connChange, go: "conn" });
    }
  }
  if (g && !F.some((f) => f.sev === "bad")) add("all-good", "ok", "conn", [w.f.allGood, ""]);
  return F.sort((a, b) => SEV_ORDER[a.sev] - SEV_ORDER[b.sev]);
}

/** The worst severity among a section's findings (env:x matches env sections; ok when there are none). */
export function worst(F: Finding[], sec: SectionId): Sev {
  const f = F.filter((x) => x.sec === sec);
  return f.some((x) => x.sev === "bad") ? "bad" : f.some((x) => x.sev === "warn") ? "warn" : "ok";
}

/** The door's word in the project bar and its dot: N POR RESOLVER (bad + warn) or LISTO. */
export function doorState(F: Finding[], language: Language = getLanguage()): { dot: Sev; text: string; n: number } {
  const w = caminoWords(language);
  const n = F.filter((f) => f.sev === "bad" || f.sev === "warn").length;
  return { dot: F.some((f) => f.sev === "bad") ? "bad" : n ? "warn" : "ok", text: n ? w.toFix(n) : w.clear, n };
}

/** The pill on the page head: how many block, and how many to improve. */
export function readyLine(F: Finding[], language: Language = getLanguage()): { dot: Sev; text: string; more: string | null } {
  const w = caminoWords(language);
  const bad = F.filter((f) => f.sev === "bad").length;
  const warn = F.filter((f) => f.sev === "warn").length;
  // PLA-I70-3: never green when GitHub could not be read.
  if (!bad && githubUnread(F)) return { dot: "warn", text: w.ready.unread, more: warn > 1 ? w.ready.more(warn - 1) : null };
  // PLA-I91-1: one term, «por resolver», counts what blocks and what warns, as the door's word and Resumen do.
  return { dot: bad ? "bad" : warn ? "warn" : "ok", text: bad ? w.ready.bad(bad) : warn ? w.ready.warn : w.ready.ok, more: bad + warn ? w.ready.more(bad + warn) : null };
}

// ---- sections and the path strip
/** PLA-I91-1: `n` is the section's count chip in the path menu: what blocks plus what warns there. */
export type Section = { id: SectionId; name: string; sub: string; dot: Sev | "off"; n: number };
export function sections(r: CaminoRead, F: Finding[], language: Language = getLanguage()): { main: Section[]; envs: Section[]; hist: Section } {
  const w = caminoWords(language);
  const g = gh(r);
  const dot = (id: SectionId): Sev => worst(F, id);
  const count = (id: SectionId) => F.filter((f) => f.sec === id && (f.sev === "bad" || f.sev === "warn")).length;
  const open = r.proposals.filter((p) => p.state === "open").length;
  const resumenDot: Sev = F.some((f) => f.sev === "bad") ? "bad" : F.some((f) => f.sev === "warn") ? "warn" : "ok";
  const nWorkflows = g?.workflows.length ?? 0;
  const conv = r.config.commits.convention;
  // PLA-I91-1: the menu is the path in journey order: accounts, the repo, commits, proposals, tests, then each environment.
  const main: Section[] = [
    { id: "resumen", name: w.sections.resumen, sub: isSetup(r) ? w.sub.resumenSetup : w.sub.resumen, dot: resumenDot, n: F.filter((f) => f.sev === "bad" || f.sev === "warn").length },
    { id: "conn", name: w.sections.conn, sub: w.sub.conn(connectedCount(r)), dot: dot("conn"), n: count("conn") },
    { id: "codigo", name: w.sections.codigo, sub: w.models[r.config.model], dot: dot("codigo"), n: count("codigo") },
    { id: "commits", name: w.sections.commits, sub: conv ? words(COMMITS_PAGE_WORDS, language).conventions[conv].name : w.setup.noConvention, dot: dot("commits"), n: count("commits") },
    { id: "propuestas", name: w.sections.propuestas, sub: w.sub.propuestas(open), dot: "ok", n: 0 },
    { id: "ci", name: w.sections.ci, sub: nWorkflows ? `${nWorkflows} ${language === "en" ? (nWorkflows === 1 ? "workflow" : "workflows") : nWorkflows === 1 ? "flujo" : "flujos"}` : w.setup.noneYet, dot: dot("ci"), n: count("ci") },
  ];
  const envs: Section[] = r.config.envs.map((e) => ({
    id: `env:${e.id}` as SectionId,
    name: e.name,
    // PLA-I79-10: a production with no server says so instead of a branch it does not run yet.
    sub: notLiveYet(e, r.plania.envs) ? entornosWords(language).notLive : `${runsText(e.runs, language)} · ${e.server.provider ? serviceName(e.server.provider, language) : w.sub.noServer}`,
    dot: notLiveYet(e, r.plania.envs) ? "off" : dot(`env:${e.id}`),
    n: notLiveYet(e, r.plania.envs) ? 0 : count(`env:${e.id}`),
  }));
  return { main, envs, hist: { id: "hist", name: w.sections.hist, sub: w.sub.hist(r.history.length), dot: "off", n: 0 } };
}

export function runsText(runs: CaminoRead["config"]["envs"][number]["runs"], language: Language = getLanguage()): string {
  const w = caminoWords(language).runs;
  switch (runs.kind) {
    case "branch":
      return w.branch(runs.branch);
    case "pr":
      return w.pr;
    case "promote":
      return w.promote(runs.from);
    case "tags":
      return w.tags(runs.pattern);
    default:
      return w.none;
  }
}

export type StripNode = { go: SectionId; title: string; sub: string; meta: string; dot: Sev | "off"; off: boolean };
export function strip(r: CaminoRead, F: Finding[], language: Language = getLanguage()): StripNode[] {
  const w = caminoWords(language);
  const g = gh(r);
  const pub = r.config.branches.published;
  const repo = r.settings.repo?.split("/")[1];
  const required = !!r.config.required_checks[pub]?.length || !!g?.rules.list.some((x) => x.enforcement === "active" && x.required_checks.length && ruleCovers(x.branches, pub, g.repo.default_branch));
  const nodes: StripNode[] = [
    { go: "codigo", title: w.strip.code, sub: repo ? `${repo} · ${w.models[r.config.model].toLowerCase()}` : w.strip.noRepo, meta: g ? (g.repo.private ? w.strip.private : w.strip.public) : "", dot: g || !r.settings.repo ? worst(F, "codigo") : "off", off: false },
    // PLA-I70-38: with no GitHub read the strip says «sin leer» in grey, not «ninguna · no exigidas» with a green dot.
    g
      ? { go: "ci", title: w.strip.tests, sub: g.workflows.length ? g.workflows.map((x) => x.name).join(" · ") : w.strip.none, meta: required ? w.strip.required : w.strip.notRequired, dot: worst(F, "ci"), off: false }
      : { go: "ci", title: w.strip.tests, sub: w.strip.unread, meta: "", dot: "off", off: true },
  ];
  for (const e of r.config.envs) {
    const off = e.runs.kind === "none";
    nodes.push({
      go: `env:${e.id}`,
      title: e.name,
      sub: off ? w.strip.off : `${e.server.provider ? serviceName(e.server.provider, language) : w.sub.noServer}${e.database?.provider ? ` · ${serviceName(e.database.provider, language)}` : ""}`,
      meta: runsText(e.runs, language),
      dot: off ? "off" : worst(F, `env:${e.id}`),
      off,
    });
  }
  return nodes;
}

/** PLA-I91-2: Resumen's live path, six stops from the owner's work to the people using the app, and the five
 * segments between them: blocked (a side blocks), idle (a side is not in use yet) or live (changes flow). */
export type LiveStop = { key: "work" | "proposal" | "tests" | "main" | "prod" | "people"; label: string; l1: string; l2: string; mono: boolean; state: Sev | "off"; go: SectionId | null };
export type LiveSeg = "live" | "blocked" | "idle";
export function livePath(r: CaminoRead, F: Finding[], language: Language = getLanguage()): { stops: LiveStop[]; segs: LiveSeg[] } {
  const w = caminoWords(language);
  const L = w.live;
  const g = gh(r);
  const c = r.config;
  const pub = c.branches.published;
  const integ = c.model === "integ" ? c.branches.integration : null;
  const of = (ids: (id: string) => boolean): Sev => {
    const f = F.filter((x) => ids(x.id));
    return f.some((x) => x.sev === "bad") ? "bad" : f.some((x) => x.sev === "warn") ? "warn" : "ok";
  };
  const noRead = !g;
  const open = r.proposals.filter((p) => p.state === "open").length;
  const required = !!c.required_checks[pub]?.length || !!g?.rules.list.some((x) => x.enforcement === "active" && x.required_checks.length && ruleCovers(x.branches, pub, g.repo.default_branch));
  const prod = c.envs.find((e) => e.kind === "produccion") ?? c.envs.find((e) => e.kind === "versiones") ?? null;
  const prodOff = !prod || prod.runs.kind === "none" || notLiveYet(prod, r.plania.envs);
  const work = ["start-missing", "integ-missing", "folder-missing", "folder-not-clone", "no-token", "unauthorized", "not-found", "no-repo"];
  const stops: LiveStop[] = [
    { key: "work", label: L.work, l1: c.branches.work_pattern || "—", l2: L.from(r.settings.start_branch ?? r.settings.start_default ?? integ ?? pub), mono: true, state: !r.settings.repo ? "off" : of((id) => work.includes(id)), go: "codigo" },
    { key: "proposal", label: L.proposal, l1: L.open(open), l2: L.into(integ ?? pub), mono: false, state: noRead ? "off" : "ok", go: "propuestas" },
    { key: "tests", label: L.tests, l1: noRead ? L.unread : L.flows(g.workflows.length), l2: noRead ? "" : required ? L.required : L.notRequired, mono: false, state: noRead ? "off" : worst(F, "ci"), go: "ci" },
    { key: "main", label: pub, l1: L.published, l2: noRead ? L.unread : protectedOn(r, pub) ? L.protectedYes : L.protectedNo, mono: true, state: noRead ? "off" : of((id) => id === "pub-missing" || id === "no-rules-plan" || id === `unprotected:${pub}`), go: "codigo" },
    { key: "prod", label: prod?.name ?? L.noEnv, l1: !prod ? L.noEnv : prodOff ? L.notLive : prod.server.provider ? serviceName(prod.server.provider, language) : w.sub.noServer, l2: prod && !prodOff ? runsText(prod.runs, language) : "", mono: false, state: prodOff ? "off" : worst(F, `env:${prod!.id}`), go: prod ? `env:${prod.id}` : null },
    { key: "people", label: L.people, l1: prod?.url && !prodOff ? prod.url.replace(/^https?:\/\//, "").replace(/\/$/, "") : L.noAddress, l2: "", mono: !!(prod?.url && !prodOff), state: prodOff ? "off" : prod?.url ? "ok" : "warn", go: prod ? `env:${prod.id}` : null },
  ];
  const segs: LiveSeg[] = stops.slice(1).map((b, i) => {
    const a = stops[i]!;
    return a.state === "bad" || b.state === "bad" ? "blocked" : a.state === "off" || b.state === "off" ? "idle" : "live";
  });
  return { stops, segs };
}

/** The setup list of a project that does not publish yet: each line done (✓), missing (○) or later (—). */
export type SetupItem = { mark: "✓" | "○" | "—"; title: string; sub: string; go: SectionId; /** PLA-I70-37: with no environment yet, «Abrir» opens the «+ Agregar entorno» form instead. */ addEnv?: boolean };
export function setupList(r: CaminoRead, language: Language = getLanguage()): SetupItem[] {
  const w = caminoWords(language);
  const g = gh(r);
  const c = r.config;
  return [
    { mark: r.settings.repo && g ? "✓" : "○", title: w.setup.repo, sub: r.settings.repo ?? w.setup.noneYet, go: "codigo" },
    { mark: c.source.branches === "camino" || c.source.branches === "settings" ? "✓" : "○", title: w.setup.roles, sub: [c.branches.work_pattern, c.model === "integ" ? c.branches.integration : null, c.branches.published].filter(Boolean).join(" → "), go: "codigo" },
    { mark: g?.workflows.length ? "✓" : "○", title: w.setup.tests, sub: g?.workflows.length ? w.setup.onEach : w.setup.noneYet, go: "ci" },
    { mark: c.commits.convention ? "✓" : "○", title: w.setup.commits, sub: c.commits.convention ? words(COMMITS_PAGE_WORDS, language).conventions[c.commits.convention].name : w.setup.noConvention, go: "commits" },
    { mark: "—", title: w.setup.where, sub: w.setup.later, go: c.envs[0] ? `env:${c.envs[0].id}` : "resumen", addEnv: !c.envs[0] },
  ];
}

/** The branch prefix Camino opens a file's proposal on (src/camino/changes.ts file_pr): camino/<file>-<time>. */
export const proposalBranchPrefix = (path: string): string => `camino/${path.replace(/^\.github\//, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase().slice(0, 40)}-`;
/** PLA-I70-26: the open proposal Camino made for a file, if one is still open. */
export const openProposalFor = (r: CaminoRead, path: string): CaminoRead["proposals"][number] | null =>
  r.proposals.find((p) => p.state === "open" && !!p.head_branch && p.head_branch.startsWith(proposalBranchPrefix(path))) ?? null;

/** Proposals grouped by the branch they go into: the published branch first, then integration, then the rest. */
export function proposalGroups(r: CaminoRead): { base: string | null; items: CaminoRead["proposals"] }[] {
  const order = [r.config.branches.published, r.config.branches.integration];
  const by = new Map<string | null, CaminoRead["proposals"]>();
  for (const p of r.proposals) by.set(p.base_branch, [...(by.get(p.base_branch) ?? []), p]);
  const rank = (b: string | null) => {
    const i = order.indexOf(b ?? "");
    return i < 0 ? (b ? 10 : 20) : i;
  };
  return [...by.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || String(a).localeCompare(String(b)))
    .map(([base, items]) => ({ base, items: [...items].sort((x, y) => Number(y.state === "open") - Number(x.state === "open") || y.updated_at.localeCompare(x.updated_at)) }));
}

// PLA-I89-1: the Neon organizations a key opens, as the server sent them with CAMINO_NEON_ORG_CHOICE, read defensively
// (only entries with an id; the name falls back to the id) and sorted by name for the card's pick-one list.
export type NeonOrgOption = { id: string; name: string };
export function neonOrgOptions(raw: unknown): NeonOrgOption[] {
  if (!Array.isArray(raw)) return [];
  const out: NeonOrgOption[] = [];
  for (const o of raw as { id?: unknown; name?: unknown }[]) {
    if (!o || typeof o.id !== "string" || !o.id) continue;
    out.push({ id: o.id, name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : o.id });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
