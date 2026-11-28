import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { LOCATION_REPORT_MS, LOCATION_REPORT_ON_THE_WAY_MS } from "@stayfix/contracts";
import { useEffect } from "react";
import { toast } from "sonner";

import { commands, failed, myLocationQuery } from "./api";
import { useMe } from "./session";


export function useLocationSharing() {
  const qc = useQueryClient();
  const who = useMe();
  const { data } = useQuery({ ...myLocationQuery(), enabled: !!who });
  const set = useMutation({
    mutationFn: (on: boolean) => commands.sharing(on),
    onSuccess: (d) => qc.setQueryData(myLocationQuery().queryKey, d),
    onError: (e) => toast.error(failed(e, "Nothing changed.")),
  });
  return { sharing: !!data?.sharing, onDuty: !!data?.onDuty, onTheWay: !!data?.onTheWay, onTheWayTo: data?.onTheWayTo ?? null, at: data?.at ?? null, set };
}

/** Mounted once: while sharing and on duty the phone's position goes to the api, more often while on the way to a guest. */
export function useLocationReporting() {
  const qc = useQueryClient();
  const who = useMe();
  const { data } = useQuery({
    ...myLocationQuery(),
    enabled: !!who,
    refetchInterval: (q) => (q.state.data?.sharing ? (q.state.data.onTheWay ? LOCATION_REPORT_ON_THE_WAY_MS : LOCATION_REPORT_MS) : false),
  });
  const on = !!data?.sharing && !!data?.onDuty;
  const every = data?.onTheWay ? LOCATION_REPORT_ON_THE_WAY_MS : LOCATION_REPORT_MS;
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
      { enableHighAccuracy: every === LOCATION_REPORT_ON_THE_WAY_MS, maximumAge: every },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, every, qc]);
}
