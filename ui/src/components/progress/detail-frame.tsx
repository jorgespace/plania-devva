import { useLayoutEffect, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { IconBack } from "@/components/bp-night";
import { words } from "@/lib/i18n";
import { PROGRESS_WORDS } from "@/lib/progress-words";

// The list remembers its scroll. A detail opens at the top. Back returns to the same place.
export const useProgressScroll = () => {
  const location = useLocation();
  useLayoutEffect(() => {
    if (location.pathname !== "/progreso") {
      window.scrollTo(0, 0);
      return;
    }
    const saved = Number(sessionStorage.getItem("progreso-scroll") ?? "0");
    window.scrollTo(0, Number.isFinite(saved) ? saved : 0);
    return () => sessionStorage.setItem("progreso-scroll", String(window.scrollY));
  }, [location.key, location.pathname]);
};

/** «Volver» (or another word) over a detail: back in history when there is one, else to Progreso. Night look. */
export const DetailBack = ({ label, side }: { label?: string; side?: ReactNode }) => {
  const w = words(PROGRESS_WORDS);
  const navigate = useNavigate();
  const handleBack = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate("/progreso");
  };
  return (
    <div className="bp-back-row">
      <button type="button" onClick={handleBack} className="bp-back">
        <IconBack />
        {label ?? w.back}
      </button>
      {side ? (
        <>
          <span className="bp-grow" />
          {side}
        </>
      ) : null}
    </div>
  );
};
