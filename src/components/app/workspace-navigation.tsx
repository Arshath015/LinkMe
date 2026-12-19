"use client";

import Link from "next/link";
import { useTheme } from "next-themes";
import { useState, type ReactNode } from "react";
import {
  Bell,
  Briefcase,
  FileText,
  History,
  Layers3,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Sun,
  UserRound,
} from "lucide-react";
import { AccountMenu } from "@/components/app/account-menu";
import { GroqUsageRing } from "@/components/app/groq-usage-ring";
import { LinkMeLogo } from "@/components/brand/linkme-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type WorkspacePage = "generator" | "knowledge-base" | "my-resumes" | "career-intelligence";

const navigationItems = [
  { href: "/", label: "Resume Generator", icon: FileText, page: "generator" },
  { href: "/knowledge-base", label: "Knowledge Base", icon: Layers3, page: "knowledge-base" },
  { href: "/my-resumes", label: "My Resumes", icon: History, page: "my-resumes" },
  { href: "/career-intelligence", label: "Career Intelligence", icon: Briefcase, page: "career-intelligence" },
] as const;

export function WorkspaceNavigation({
  activePage,
  showDeleteProfile = false,
  avatarVersion = 0,
  hasProfilePhoto,
}: {
  activePage: WorkspacePage;
  showDeleteProfile?: boolean;
  avatarVersion?: number;
  hasProfilePhoto?: boolean;
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);

  return (
    <aside className={cn("workspace-nav", collapsed && "is-collapsed")} aria-label="Workspace navigation">
      <div className="workspace-nav-brand-row">
        <Link href="/" className="workspace-nav-brand" aria-label="LinkMe home">
          <LinkMeLogo aria-hidden="true" label="" className="workspace-nav-brand-icon" />
          <span className="workspace-nav-brand-name">LinkMe</span>
        </Link>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="workspace-nav-collapse"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed
            ? <PanelLeftOpen aria-hidden="true" size={18} />
            : <PanelLeftClose aria-hidden="true" size={18} />}
        </Button>
      </div>

      <nav className="workspace-nav-links" aria-label="Primary">
        {navigationItems.map((item) => {
          const Icon = item.icon;
          const isActive = "page" in item && item.page === activePage;
          return (
            <Link
              key={item.label}
              href={item.href}
              aria-label={item.label}
              aria-current={isActive ? "page" : undefined}
              title={item.label}
              className={cn("workspace-nav-link", isActive && "is-active")}
            >
              <Icon aria-hidden="true" />
              <span className="workspace-nav-label">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <GroqUsageRing />

      <div className="workspace-nav-footer">
        <div className="workspace-nav-account">
          <div id="workspace-account" tabIndex={-1} className="workspace-nav-account-menu">
            <AccountMenu
              compact
              showDeleteProfile={showDeleteProfile}
              avatarVersion={avatarVersion}
              hasProfilePhoto={hasProfilePhoto}
            />
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="workspace-nav-theme"
            aria-label={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={resolvedTheme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
          >
            <Sun aria-hidden="true" className="hidden dark:block" />
            <Moon aria-hidden="true" className="block dark:hidden" />
          </Button>
        </div>
      </div>
    </aside>
  );
}

export function WorkspaceHeader({
  title,
  subtitle,
  searchValue,
  onSearchChange,
  searchPlaceholder,
  actions,
  className,
  showAccountActions = true,
}: {
  title: string;
  subtitle: string;
  searchValue?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  actions?: ReactNode;
  className?: string;
  showAccountActions?: boolean;
}) {
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  function focusProfile() {
    const profile = document.getElementById("workspace-account");
    profile?.focus({ preventScroll: true });
    profile?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }

  return (
    <header id="workspace-home" className={cn("workspace-header", className)}>
      <div className="workspace-header-title">
        <p className="workspace-breadcrumb">
          <span>Workspace</span>
          <span aria-hidden="true">/</span>
          <strong>{title}</strong>
        </p>
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
      </div>
      <div className="workspace-header-actions">
        {onSearchChange && searchPlaceholder && (
          <label className="workspace-search">
            <Search aria-hidden="true" />
            <Input
              type="search"
              value={searchValue ?? ""}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
            />
          </label>
        )}
        {actions}
        {showAccountActions && (
          <>
            <div className="workspace-header-popover">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                title="Notifications"
                onClick={() => setNotificationsOpen((open) => !open)}
              >
                <Bell aria-hidden="true" />
              </Button>
              {notificationsOpen && (
                <div className="workspace-notifications" role="status">
                  <strong>Notifications</strong>
                  <p>You’re all caught up.</p>
                </div>
              )}
            </div>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Go to profile and account actions"
              title="Profile"
              onClick={focusProfile}
            >
              <UserRound aria-hidden="true" />
            </Button>
          </>
        )}
      </div>
    </header>
  );
}
