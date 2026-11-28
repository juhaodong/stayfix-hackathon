import type { PlaybookGroup } from "@stayfix/playbook";
import { BroomIcon, CalendarIcon, DangerIcon, DocumentIcon, EuroIcon, KeyIcon, RepairIcon, UsersIcon, type IconType } from "@stayfix/ui/compound/icon";

/** Each catalogue group's mark (Reicon), beside its heading only. */
export const GROUP_ICON: Record<PlaybookGroup, IconType> = {
  repair: RepairIcon,
  access: KeyIcon,
  money: EuroIcon,
  stay: CalendarIcon,
  info: DocumentIcon,
  handover: UsersIcon,
  safety: DangerIcon,
  between_stays: BroomIcon,
};
