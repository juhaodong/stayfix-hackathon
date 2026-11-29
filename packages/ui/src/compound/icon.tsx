import type { CSSProperties, HTMLAttributes } from "react"
import {
  AlertTriangle,
  ChartBar,
  ChartLine,
  Filter,
  Gps,
  Minus,
  Map as MapGlyph,
  RowVertical,
  List as ListGlyph,
  Sliders,
  Broom,
  Danger,
  EuroCircle,
  ArrowDoorIn,
  ArrowDown,
  ArrowUp,
  Bell,
  BookOpen,
  Buildings,
  Bulb,
  Calendar,
  Call,
  CalendarDays,
  Camera,
  ChatRound,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Document,
  Download,
  Globe,
  Hashtag,
  Home,
  Hourglass,
  House,
  Image,
  InfoCircle,
  Kanban,
  Key,
  Lifebuoy,
  Loader,
  Location,
  Lock,
  Microphone,
  Maximize,
  Minimize,
  Monitor,
  Moon,
  Pause3,
  Plus,
  Record,
  Search,
  Send,
  ShieldCheck,
  SidebarLeft,
  SidebarLeft2,
  SidebarRight2,
  Sledgehammer,
  SortV,
  Stop,
  Truck,
  User,
  Users,
  Wifi,
  WifiOff,
  X,
  XCircle,
  Bolt,
  Cursor,
  Drop,
  Eye,
  Fire,
  Flame,
  MedicalKit,
  Pen,
  RotateLeft,
  RotateRight,
  Router,
  Tag,
  Thermometer,
  Trash,
  Undo,
  Washer,
  type IconComponent,
} from "reicon-react"

import { cn } from "../lib/utils"

/**
 * Every icon in StayFix goes through here (DESIGN.md §4): a Reicon glyph, Outline weight, 18px, with
 * a 1.5px line, centred in a transparent 24×24px box.
 *
 * Reicon's outline glyphs are mostly filled shapes (the outline of a 1.5-unit stroke in a 24-unit
 * viewBox), some are real strokes. Its `strokeWidth` prop handles both: it re-strokes the stroked
 * ones and adds a hairline stroke around the filled ones, in viewBox units. At 18px one unit is
 * 0.75px, so 2 units draw a 1.5px line on screen.
 *
 * The box and the glyph are sized with inline styles so that a caller's `size-*` class or a
 * component's `[&_svg]:size-4` cannot shrink them; `className` positions and colours the box (the
 * glyph uses `currentColor`).
 */
const BOX = 24
const GLYPH = 18
const STROKE = (1.5 * 24) / GLYPH // 2 viewBox units = 1.5px at 18px

const boxStyle: CSSProperties = { width: BOX, height: BOX, minWidth: BOX }
const glyphStyle: CSSProperties = { width: GLYPH, height: GLYPH }

export type IconProps = Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  /** Say what the icon means when nothing next to it does; otherwise it is hidden from screen readers. */
  label?: string
}
export type IconType = (props: IconProps) => React.JSX.Element

export function Icon({ glyph: Glyph, label, className, style, ...props }: IconProps & { glyph: IconComponent }) {
  return (
    <span
      data-slot="icon"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn("inline-flex shrink-0 items-center justify-center", className)}
      style={{ ...boxStyle, ...style }}
      {...props}
    >
      <Glyph size={GLYPH} weight="Outline" strokeWidth={STROKE} style={glyphStyle} aria-hidden="true" focusable="false" />
    </span>
  )
}

const make = (glyph: IconComponent, name: string): IconType => {
  const C = (props: IconProps) => <Icon glyph={glyph} {...props} />
  C.displayName = name
  return C
}

/* The kit's icons, named for what they show. The Reicon glyph behind each is on the right. */
export const AlertIcon = /* @__PURE__ */ make(AlertTriangle, "AlertIcon")
export const ArrowDownIcon = /* @__PURE__ */ make(ArrowDown, "ArrowDownIcon")
export const ArrowUpIcon = /* @__PURE__ */ make(ArrowUp, "ArrowUpIcon")
export const BellIcon = /* @__PURE__ */ make(Bell, "BellIcon")
export const BookOpenIcon = /* @__PURE__ */ make(BookOpen, "BookOpenIcon")
export const BuildingIcon = /* @__PURE__ */ make(Buildings, "BuildingIcon")
export const CalendarIcon = /* @__PURE__ */ make(Calendar, "CalendarIcon")
export const CalendarRangeIcon = /* @__PURE__ */ make(CalendarDays, "CalendarRangeIcon")
export const CameraIcon = /* @__PURE__ */ make(Camera, "CameraIcon")
export const PhoneIcon = /* @__PURE__ */ make(Call, "PhoneIcon")
export const ChatIcon = /* @__PURE__ */ make(ChatRound, "ChatIcon")
export const CheckCircleIcon = /* @__PURE__ */ make(CheckCircle, "CheckCircleIcon")
export const CheckIcon = /* @__PURE__ */ make(Check, "CheckIcon")
export const ChevronDownIcon = /* @__PURE__ */ make(ChevronDown, "ChevronDownIcon")
export const ChevronLeftIcon = /* @__PURE__ */ make(ChevronLeft, "ChevronLeftIcon")
export const ChevronRightIcon = /* @__PURE__ */ make(ChevronRight, "ChevronRightIcon")
export const ChevronUpIcon = /* @__PURE__ */ make(ChevronUp, "ChevronUpIcon")
export const CircleIcon = /* @__PURE__ */ make(Record, "CircleIcon")
export const ClockIcon = /* @__PURE__ */ make(Clock, "ClockIcon")
export const CloseIcon = /* @__PURE__ */ make(X, "CloseIcon")
export const CopyIcon = /* @__PURE__ */ make(Copy, "CopyIcon")
export const DocumentIcon = /* @__PURE__ */ make(Document, "DocumentIcon")
export const DoorIcon = /* @__PURE__ */ make(ArrowDoorIn, "DoorIcon")
export const DownloadIcon = /* @__PURE__ */ make(Download, "DownloadIcon")
export const EnterIcon = /* @__PURE__ */ make(Send, "EnterIcon")
export const ErrorIcon = /* @__PURE__ */ make(XCircle, "ErrorIcon")
export const ExpandIcon = /* @__PURE__ */ make(Maximize, "ExpandIcon")
export const CollapseIcon = /* @__PURE__ */ make(Minimize, "CollapseIcon")
export const GlobeIcon = /* @__PURE__ */ make(Globe, "GlobeIcon")
export const HashIcon = /* @__PURE__ */ make(Hashtag, "HashIcon")
export const HomeIcon = /* @__PURE__ */ make(Home, "HomeIcon")
export const HourglassIcon = /* @__PURE__ */ make(Hourglass, "HourglassIcon")
export const HouseIcon = /* @__PURE__ */ make(House, "HouseIcon")
export const IdeaIcon = /* @__PURE__ */ make(Bulb, "IdeaIcon")
export const ImageIcon = /* @__PURE__ */ make(Image, "ImageIcon")
export const InfoIcon = /* @__PURE__ */ make(InfoCircle, "InfoIcon")
export const BoardIcon = /* @__PURE__ */ make(Kanban, "BoardIcon")
/** The Board's top bar: Filter, Display, a job's priority, the Lanes and Map modes. */
export const FilterIcon = /* @__PURE__ */ make(Filter, "FilterIcon")
export const SlidersIcon = /* @__PURE__ */ make(Sliders, "SlidersIcon")
export const LanesIcon = /* @__PURE__ */ make(RowVertical, "LanesIcon")
export const ListIcon = /* @__PURE__ */ make(ListGlyph, "ListIcon")
export const PriorityIcon = /* @__PURE__ */ make(ChartBar, "PriorityIcon")
export const InsightsIcon = /* @__PURE__ */ make(ChartLine, "InsightsIcon")
export const MapIcon = /* @__PURE__ */ make(MapGlyph, "MapIcon")
/** Where a technician is, shared (the sharing bar). */
export const LocateIcon = /* @__PURE__ */ make(Gps, "LocateIcon")
export const MinusIcon = /* @__PURE__ */ make(Minus, "MinusIcon")
export const KeyIcon = /* @__PURE__ */ make(Key, "KeyIcon")
export const LifebuoyIcon = /* @__PURE__ */ make(Lifebuoy, "LifebuoyIcon")
export const BroomIcon = /* @__PURE__ */ make(Broom, "BroomIcon")
export const DangerIcon = /* @__PURE__ */ make(Danger, "DangerIcon")
export const EuroIcon = /* @__PURE__ */ make(EuroCircle, "EuroIcon")
export const LoaderIcon = /* @__PURE__ */ make(Loader, "LoaderIcon")
export const LockIcon = /* @__PURE__ */ make(Lock, "LockIcon")
export const MapPinIcon = /* @__PURE__ */ make(Location, "MapPinIcon")
export const MicrophoneIcon = /* @__PURE__ */ make(Microphone, "MicrophoneIcon")
export const MonitorIcon = /* @__PURE__ */ make(Monitor, "MonitorIcon")
export const MoonIcon = /* @__PURE__ */ make(Moon, "MoonIcon")
export const PauseIcon = /* @__PURE__ */ make(Pause3, "PauseIcon")
export const PlusIcon = /* @__PURE__ */ make(Plus, "PlusIcon")
export const RepairIcon = /* @__PURE__ */ make(Sledgehammer, "RepairIcon")
export const SearchIcon = /* @__PURE__ */ make(Search, "SearchIcon")
export const ShieldCheckIcon = /* @__PURE__ */ make(ShieldCheck, "ShieldCheckIcon")
export const SidebarIcon = /* @__PURE__ */ make(SidebarLeft, "SidebarIcon")
/** A panel with a chevron to the left: hide the list beside it. */
export const PanelHideIcon = /* @__PURE__ */ make(SidebarLeft2, "PanelHideIcon")
/** A panel with a chevron to the right: show the list again. */
export const PanelShowIcon = /* @__PURE__ */ make(SidebarRight2, "PanelShowIcon")
export const SortIcon = /* @__PURE__ */ make(SortV, "SortIcon")
export const StopIcon = /* @__PURE__ */ make(Stop, "StopIcon")
export const TruckIcon = /* @__PURE__ */ make(Truck, "TruckIcon")
export const UserIcon = /* @__PURE__ */ make(User, "UserIcon")
export const UsersIcon = /* @__PURE__ */ make(Users, "UsersIcon")
export const WifiIcon = /* @__PURE__ */ make(Wifi, "WifiIcon")
export const WifiOffIcon = /* @__PURE__ */ make(WifiOff, "WifiOffIcon")
// The floor plan's markers and its editor.
export const BoltIcon = /* @__PURE__ */ make(Bolt, "BoltIcon")
export const DropIcon = /* @__PURE__ */ make(Drop, "DropIcon")
export const FlameIcon = /* @__PURE__ */ make(Flame, "FlameIcon")
export const ThermometerIcon = /* @__PURE__ */ make(Thermometer, "ThermometerIcon")
export const RouterIcon = /* @__PURE__ */ make(Router, "RouterIcon")
export const WasherIcon = /* @__PURE__ */ make(Washer, "WasherIcon")
export const TrashIcon = /* @__PURE__ */ make(Trash, "TrashIcon")
export const FireIcon = /* @__PURE__ */ make(Fire, "FireIcon")
export const MedicalKitIcon = /* @__PURE__ */ make(MedicalKit, "MedicalKitIcon")
export const TagIcon = /* @__PURE__ */ make(Tag, "TagIcon")
export const EyeIcon = /* @__PURE__ */ make(Eye, "EyeIcon")
export const PenIcon = /* @__PURE__ */ make(Pen, "PenIcon")
export const UndoIcon = /* @__PURE__ */ make(Undo, "UndoIcon")
export const RotateLeftIcon = /* @__PURE__ */ make(RotateLeft, "RotateLeftIcon")
export const RotateRightIcon = /* @__PURE__ */ make(RotateRight, "RotateRightIcon")
export const CursorIcon = /* @__PURE__ */ make(Cursor, "CursorIcon")
