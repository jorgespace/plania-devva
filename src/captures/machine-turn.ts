// PLA-308: which projects have a QA lane running its checks right now (tests, build, its own photos). QA already
// waits for El Probador (PLA-I87-18); this is the other way round: a photo pass that would start while QA loads the
// machine waits for it, and the quiet retry of a pass the machine broke only runs when no QA lane is checking. In a
// real run both started within seconds of each other, the delivery's copy never answered (then closed while
// starting), and a delivery that was fine sat four days without photos. Kept here so El Probador can read it without
// importing the QA lane (which imports El Probador).
const checking = new Map<string, number>();

/** Counts `work` as a QA lane checking `slug` until it settles. */
export function trackQaChecks<T>(slug: string, work: Promise<T>): Promise<T> {
  checking.set(slug, (checking.get(slug) ?? 0) + 1);
  const done = () => {
    const n = (checking.get(slug) ?? 1) - 1;
    if (n > 0) checking.set(slug, n);
    else checking.delete(slug);
  };
  return work.finally(done);
}

/** Tests: forget every lane counted. */
export function resetMachineTurn(): void {
  checking.clear();
}
