import type { MyLocation } from "@stayfix/contracts";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";

import { actionFailed, api, ME } from "./api";

/**
 * A technician's own location sharing. Their choice, off until they turn it on in their
 * menu. While it is on and they are on duty, this browser (the console at phone width, which
 * technicians use) tells the api where it is about once a minute while the tab is open; the api keeps
 * only the latest position, and only while they are on duty (their hours, on duty, a job). Only their team and its
 * leads see it, on the Board's map.
 */
export const REPORT_EVERY_MS = 60_000;

export const myLocationQuery = () =>
  queryOptions({
    queryKey: ["my-location", ME.id],
    queryFn: ({ signal }) => api<MyLocation>("/me/location", { signal }),
  });

/** Only people on a team (a technician) share a location. */
export const mayShareLocation = !!ME.team && ME.team !== "guest_communication";

export function useLocationSharing() {
  const qc = useQueryClient();
  const { data } = useQuery({ ...myLocationQuery(), enabled: mayShareLocation });
  const set = useMutation({
    mutationFn: (on: boolean) => api<MyLocation>("/me/location/sharing", { method: "PUT", body: JSON.stringify({ on }) }),
    onSuccess: (d) => {
      qc.setQueryData(myLocationQuery().queryKey, d);
      toast.success(d.sharing ? "Your team sees where you are while you are on duty." : "Your team no longer sees where you are.");
    },
    onError: (e) => toast.error(actionFailed(e, { not: "Nothing changed.", unsure: "We could not confirm the change." })),
  });
  return { sharing: !!data?.sharing, onDuty: !!data?.onDuty, set };
}

/** While sharing is on: report the position about once a minute (mount once, in the root layout). */
export function useLocationReporting() {
  const qc = useQueryClient();
  // Asked again every minute: when they go off duty the api says so, and reporting stops here.
  const { data } = useQuery({ ...myLocationQuery(), enabled: mayShareLocation, refetchInterval: (q) => (q.state.data?.sharing ? REPORT_EVERY_MS : false) });
  // Only while sharing (their choice) and on duty: off duty nothing is sent and the api keeps nothing.
  const on = !!data?.sharing && !!data?.onDuty;
  useEffect(() => {
    if (!on || typeof navigator === "undefined" || !navigator.geolocation) return;
    let last = 0;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        if (Date.now() - last < REPORT_EVERY_MS) return;
        last = Date.now();
        // The answer says whether they are still on duty: off duty, reporting stops at once (not a minute later).
        void api<MyLocation>("/me/location", { method: "POST", body: JSON.stringify({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }) })
          .then((d) => qc.setQueryData(myLocationQuery().queryKey, d))
          .catch(() => {
          // The next position tries again; the map says when it was last seen.
        });
      },
      () => {
        // Refused or unavailable: nothing is sent, the map keeps the last position until it is too old.
      },
      { enableHighAccuracy: false, maximumAge: REPORT_EVERY_MS },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [on, qc]);
}
