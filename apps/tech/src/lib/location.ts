import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";

import { commands, failed, myLocationQuery } from "./api";
import { useMe } from "./session";

export const REPORT_EVERY_MS = 60_000;

export function useLocationSharing() {
  const qc = useQueryClient();
  const who = useMe();
  const { data } = useQuery({ ...myLocationQuery(), enabled: !!who });
  const set = useMutation({
    mutationFn: (on: boolean) => commands.sharing(on),
    onSuccess: (d) => qc.setQueryData(myLocationQuery().queryKey, d),
    onError: (e) => toast.error(failed(e, "Nothing changed.")),
  });
  return { sharing: !!data?.sharing, onDuty: !!data?.onDuty, at: data?.at ?? null, set };
}

/** Mounted once: while sharing and on duty the phone's position goes to the api. */
export function useLocationReporting() {
  const qc = useQueryClient();
  const who = useMe();
  const { data } = useQuery({
    ...myLocationQuery(),
    enabled: !!who,
    refetchInterval: (q) => (q.state.data?.sharing ? REPORT_EVERY_MS : false),
  });
  const on = !!data?.sharing && !!data?.onDuty;
  const every = REPORT_EVERY_MS;
  useEffect(() => {
    if (!on || typeof navigator === "undefined" || !navigator.geolocation) return;
    let last = 0;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (Date.now() - last < every) return;
        last = Date.now();
        void commands
          .report({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy })
          .then((d) => qc.setQueryData(myLocationQuery().queryKey, d))
          .catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: false, maximumAge: every },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, every, qc]);
}
