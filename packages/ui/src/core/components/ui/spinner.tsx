import { cn } from "cn"
import { LoaderIcon, type IconProps } from "@stayfix/ui/compound/icon"

function Spinner({ className, ...props }: IconProps) {
  return <LoaderIcon data-slot="spinner" role="status" label="Loading" className={cn("animate-spin", className)} {...props} />
}

export { Spinner }
