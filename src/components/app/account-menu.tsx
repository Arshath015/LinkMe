"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { LogOut, Trash2, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { readApi, readJsonSafely } from "@/lib/clientError";

interface AccountSummary {
  fullName: string;
  email: string;
}

export function AccountMenu({
  compact = false,
  showDeleteProfile = false,
  avatarVersion = 0,
  hasProfilePhoto,
}: {
  compact?: boolean;
  showDeleteProfile?: boolean;
  avatarVersion?: number;
  hasProfilePhoto?: boolean;
}) {
  const router = useRouter();
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [avatarFailureVersion, setAvatarFailureVersion] = useState<number | null>(null);
  const [profilePhotoAvailable, setProfilePhotoAvailable] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2>(1);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/account")
      .then(async (response) => {
        if (!response.ok) return;
        const data = await readJsonSafely<{ account?: AccountSummary }>(response);
        if (!cancelled && data.account) setAccount(data.account);
      })
      .catch(() => {
        if (!cancelled) setAccount(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (hasProfilePhoto !== undefined) return;
    let cancelled = false;
    fetch("/api/knowledge-base/personal")
      .then(async (response) => {
        const info = await readApi<{
          photoMimeType?: string | null;
          gulf?: { photoAsset?: string };
        }>(response);
        if (!cancelled) {
          setProfilePhotoAvailable(Boolean(info.photoMimeType || info.gulf?.photoAsset));
        }
      })
      .catch(() => {
        if (!cancelled) setProfilePhotoAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasProfilePhoto]);

  async function signOut() {
    setSigningOut(true);
    try {
      const response = await fetch("/api/logout", { method: "POST" });
      const data = await readApi<{ ok: boolean }>(response);
      if (!data.ok) throw new Error("Could not sign out.");
      window.location.replace("/login");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not sign out.");
      setSigningOut(false);
    }
  }

  function openDeleteDialog() {
    setDeleteStep(1);
    setConfirmation("");
    setDeleteOpen(true);
  }

  async function deleteProfile() {
    if (!account || confirmation !== account.email) return;
    setDeleting(true);
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      await readApi(response);
      router.replace("/login");
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete the account.");
      setDeleting(false);
    }
  }

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2">
      {account && (
        <>
          {(hasProfilePhoto ?? profilePhotoAvailable) && avatarFailureVersion !== avatarVersion ? (
            <Image
              key={avatarVersion}
              src={`/api/knowledge-base/photo?v=${avatarVersion}`}
              alt=""
              aria-hidden="true"
              width={32}
              height={32}
              unoptimized
              className="workspace-account-avatar object-cover"
              onError={() => setAvatarFailureVersion(avatarVersion)}
            />
          ) : (
            <span className="workspace-account-avatar" aria-hidden="true">
              <UserRound className="size-4" />
            </span>
          )}
          <div
            className={cn("workspace-account-name min-w-0 text-right", compact ? "max-w-20" : "max-w-40")}
            title={`${account.fullName} (${account.email})`}
          >
            <p className="truncate text-sm font-medium">
              {compact ? account.fullName.split(/\s+/)[0] : account.fullName}
            </p>
            {!compact && <p className="truncate text-xs text-muted-foreground">{account.email}</p>}
          </div>
        </>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Sign out"
        title="Sign out"
        disabled={signingOut}
        onClick={() => void signOut()}
      >
        <LogOut className="size-4" />
      </Button>
      {showDeleteProfile && account && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Delete profile"
            title="Delete profile"
            onClick={openDeleteDialog}
          >
            <Trash2 className="size-4 text-destructive" />
          </Button>
          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{deleteStep === 1 ? "Delete your profile?" : "Confirm permanent deletion"}</DialogTitle>
                <DialogDescription>
                  {deleteStep === 1
                    ? "This permanently deletes your account, Knowledge Bases, generated history, and uploaded files. This cannot be undone."
                    : `Type ${account.email} to permanently delete this profile.`}
                </DialogDescription>
              </DialogHeader>
              {deleteStep === 2 && account && (
                <div className="space-y-2">
                  <Label htmlFor="delete-profile-confirmation">Email confirmation</Label>
                  <Input
                    id="delete-profile-confirmation"
                    value={confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                    autoComplete="off"
                    autoFocus
                  />
                </div>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)} disabled={deleting}>
                  Cancel
                </Button>
                {deleteStep === 1 ? (
                  <Button type="button" variant="destructive" onClick={() => setDeleteStep(2)}>
                    Continue
                  </Button>
                ) : (
                  <Button type="button" variant="destructive" onClick={() => void deleteProfile()} disabled={deleting || confirmation !== account?.email}>
                    {deleting ? "Deleting..." : "Delete profile permanently"}
                  </Button>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
