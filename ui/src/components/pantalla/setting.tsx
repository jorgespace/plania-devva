// PLA-I3-17: the screen setting on the client: one query the router and the shell read, and the switch in the shell's
// «…» menu (the owner's own screen, like push and the theme). Unknown or unreadable is Compañía.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MonitorSmartphoneIcon } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { screenApi } from "@/lib/api";
import { words } from "@/lib/i18n";
import { isNewScreen, type Screen } from "@/lib/pantalla";
import { PANTALLA_WORDS } from "@/lib/pantalla-words";

export const SETTING_QUERY = ["screen-setting"] as const;

/** The stored choice; null while it is being read. */
export function useScreenSetting(): Screen | null {
  const q = useQuery({ queryKey: SETTING_QUERY, queryFn: screenApi.setting, staleTime: 60_000, retry: false });
  if (q.isPending) return null;
  return q.data?.screen ?? "compania";
}

export function ScreenSwitch() {
  const w = words(PANTALLA_WORDS);
  const client = useQueryClient();
  const screen = useScreenSetting();
  const on = isNewScreen(screen);
  const set = useMutation({
    mutationFn: (next: Screen) => screenApi.setSetting(next),
    onSuccess: (r) => client.setQueryData(SETTING_QUERY, r),
  });
  return (
    <DropdownMenuItem
      onSelect={(e) => {
        e.preventDefault();
        if (screen && !set.isPending) set.mutate(on ? "compania" : "nueva");
      }}
      disabled={!screen || set.isPending}
      className="flex-wrap"
      data-control="pantalla-nueva"
    >
      <MonitorSmartphoneIcon />
      <span className="flex-1">{w.switchLabel}</span>
      <Switch checked={on} tabIndex={-1} aria-hidden className="pointer-events-none" />
      <span className="basis-full pl-6 text-xs text-muted-foreground">{w.switchHint}</span>
    </DropdownMenuItem>
  );
}
