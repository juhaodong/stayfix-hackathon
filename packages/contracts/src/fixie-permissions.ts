import { z } from "zod";

/** What Fixie may do in an apartment on its own; without a permission it hands the guest to a colleague. */
export const FixiePermission = z.enum([
  "late_check_out",
  "refunds",
  "book_technician",
  "share_codes",
  "open_door",
  "device_heating",
  "device_lights",
  "device_blinds",
  "nearby_places",
  "message_first",
]);
export type FixiePermission = z.infer<typeof FixiePermission>;

/** Every permission is on unless a layer says otherwise, except opening the door remotely. */
export const FIXIE_DEFAULTS: Record<FixiePermission, boolean> = {
  late_check_out: true,
  refunds: true,
  book_technician: true,
  share_codes: true,
  open_door: false,
  device_heating: true,
  device_lights: true,
  device_blinds: true,
  nearby_places: true,
  message_first: true,
};

/** A smart device in an apartment Fixie can set for the guest (no vendor behind it). */
export const DeviceKind = z.enum(["heating", "lights", "blinds"]);
export type DeviceKind = z.infer<typeof DeviceKind>;
export const Device = z.object({ id: z.string(), kind: DeviceKind, name: z.string() });
export type Device = z.infer<typeof Device>;
export const DEVICE_PERMISSION: Record<DeviceKind, FixiePermission> = { heating: "device_heating", lights: "device_lights", blinds: "device_blinds" };

/** One layer's own choices (property, building or apartment); absent keys inherit from the layer above. */
export const FixieLayer = z.object({
  permissions: z.partialRecord(FixiePermission, z.boolean()).default({}),
  /** The most Fixie may refund on its own, in euros; null or absent: the manager's limit as before. */
  refundMaxEur: z.number().int().positive().nullable().optional(),
});
export type FixieLayer = z.infer<typeof FixieLayer>;

export const FixieSource = z.enum(["unit", "building", "property", "default"]);
export type FixieSource = z.infer<typeof FixieSource>;

/** What Fixie may do in one apartment, each value with the layer it comes from. */
export const FixieRules = z.object({
  permissions: z.record(FixiePermission, z.object({ on: z.boolean(), from: FixieSource })),
  refundMaxEur: z.object({ value: z.number().nullable(), from: FixieSource }),
  devices: z.array(Device),
});
export type FixieRules = z.infer<typeof FixieRules>;

/** `GET /apartments/:code/fixie`: the rules, who may change them, and the changes made. */
export const ApartmentFixieView = z.object({
  rules: FixieRules,
  mayEdit: z.boolean(),
  changes: z.array(z.object({ at: z.iso.datetime(), who: z.string(), text: z.string() })),
});
export type ApartmentFixieView = z.infer<typeof ApartmentFixieView>;

/** `PATCH /apartments/:code/fixie`: one permission on this apartment (null: as the building or property says), or the refund maximum. */
export const PatchApartmentFixie = z.union([
  z.object({ permission: FixiePermission, on: z.boolean().nullable() }),
  z.object({ refundMaxEur: z.number().int().positive().nullable() }),
]);
export type PatchApartmentFixie = z.infer<typeof PatchApartmentFixie>;

/** The words every surface names a permission by. */
export const FIXIE_PERMISSION_LABEL: Record<FixiePermission, string> = {
  late_check_out: "Grant a late check-out",
  refunds: "Decide refunds",
  book_technician: "Book a technician directly",
  share_codes: "Share door, key box and Wi-Fi codes",
  open_door: "Open the door remotely",
  device_heating: "Set the heating",
  device_lights: "Switch the lights",
  device_blinds: "Open and close the blinds",
  nearby_places: "Suggest places nearby",
  message_first: "Message the guest first",
};

/** The groups the console and the owner portal list the permissions in. */
export const FIXIE_PERMISSION_GROUPS: { title: string; permissions: FixiePermission[] }[] = [
  { title: "Stay changes", permissions: ["late_check_out"] },
  { title: "Money", permissions: ["refunds"] },
  { title: "Access", permissions: ["share_codes", "open_door", "book_technician"] },
  { title: "Devices", permissions: ["device_heating", "device_lights", "device_blinds"] },
  { title: "Talking to the guest", permissions: ["message_first", "nearby_places"] },
];

/** Resolves an apartment's rules: the apartment's own value wins, then the building's, then the property's, then the default. */
export function fixieRulesOf(layers: { unit?: FixieLayer | null; building?: FixieLayer | null; property?: FixieLayer | null }, devices: Device[] = []): FixieRules {
  const order: [Exclude<FixieSource, "default">, FixieLayer | null | undefined][] = [
    ["unit", layers.unit],
    ["building", layers.building],
    ["property", layers.property],
  ];
  const permissions = Object.fromEntries(
    FixiePermission.options.map((p) => {
      const hit = order.find(([, l]) => typeof l?.permissions?.[p] === "boolean");
      return [p, hit ? { on: hit[1]!.permissions[p]!, from: hit[0] } : { on: FIXIE_DEFAULTS[p], from: "default" as const }];
    }),
  ) as FixieRules["permissions"];
  const max = order.find(([, l]) => l?.refundMaxEur !== undefined && l?.refundMaxEur !== null);
  return { permissions, refundMaxEur: max ? { value: max[1]!.refundMaxEur!, from: max[0] } : { value: null, from: "default" }, devices };
}
