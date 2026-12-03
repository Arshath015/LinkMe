"use client";

import { useEffect } from "react";

export function WorkspaceEffects() {
  useEffect(() => {
    const root = document.documentElement;
    const updatePointer = (event: PointerEvent) => {
      root.style.setProperty("--cursor-x", `${event.clientX}px`);
      root.style.setProperty("--cursor-y", `${event.clientY}px`);
      document.querySelectorAll<HTMLElement>(".workspace-shell").forEach((workspace) => {
        workspace.style.setProperty("--cursor-x", `${event.clientX}px`);
        workspace.style.setProperty("--cursor-y", `${event.clientY}px`);
      });
    };
    window.addEventListener("pointermove", updatePointer, { passive: true });
    return () => window.removeEventListener("pointermove", updatePointer);
  }, []);

  return (
    <div className="workspace-effects" aria-hidden="true">
      <div className="workspace-orb workspace-orb-one" />
      <div className="workspace-orb workspace-orb-two" />
      <div className="workspace-grid" />
      <div className="workspace-cursor-glow" />
    </div>
  );
}
