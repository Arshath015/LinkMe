"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { CommonLoader } from "@/components/common-loader";

export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const previousPathname = useRef(pathname);
  const [transitioning, setTransitioning] = useState(false);

  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    setTransitioning(true);
    const timeout = window.setTimeout(() => setTransitioning(false), 360);
    return () => window.clearTimeout(timeout);
  }, [pathname]);

  const loader = transitioning && typeof document !== "undefined"
    ? createPortal(<CommonLoader />, document.body)
    : null;

  return (
    <>
      <div className="page-transition h-full flex-1">{children}</div>
      {loader}
    </>
  );
}
