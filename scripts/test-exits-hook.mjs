// PLA-332: loaded with --import by scripts/test-exits.mjs, which runs one test file directly. Once every test in
// the file has finished, an unref'd timer starts: it does not keep the process alive, so it only fires when something
// the tests opened still does. Then it names what is open and exits 3.
import { after } from "node:test";

const WAIT_MS = Number(process.env.EXIT_WAIT_S ?? 20) * 1000;
after(() => {
  setTimeout(() => {
    const open = process.getActiveResourcesInfo().filter((r) => r !== "PipeWrap" && r !== "TTYWrap");
    console.error(`PLA-332 STUCK ${WAIT_MS / 1000} s after the last test; still open: ${open.join(", ") || "(unknown)"}`);
    process.exit(3);
  }, WAIT_MS).unref();
});
