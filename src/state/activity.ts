// PLA-I83-5: event types that are not activity. The loop in shadow writes loop.diff rows into the events log for the
// owner's sessions to read with list_events; they are not something that happened in a project. The screen's feeds,
// activity bars, "last activity" times, get_resume's recent list and readiness's quiet check leave them out, so turning
// shadow on changes nothing the owner sees and no project looks busy because of it (pinned default: no screen words).

export const LOOP_DIFF_EVENT = "loop.diff";
export const NOT_ACTIVITY = [LOOP_DIFF_EVENT] as const;

// Whether an event of this type is activity.
export const isActivity = (type: string): boolean => !(NOT_ACTIVITY as readonly string[]).includes(type);
