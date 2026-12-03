import Image from "next/image";
import type { ComponentProps } from "react";

import brandIcon from "@/app/icon.png";
import { cn } from "@/lib/utils";

type LinkMeLogoProps = Omit<ComponentProps<typeof Image>, "alt" | "className" | "src"> & {
  className?: string;
  label?: string;
};

export function LinkMeLogo({ className, label = "LinkMe", ...props }: LinkMeLogoProps) {
  return (
    <Image src={brandIcon} alt={label} className={cn("linkme-logo-mark", className)} {...props} />
  );
}
