"use client";

import { readApi, errorText } from "@/lib/clientError";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { canonicalJdKeywordKey, uniqueJdKeywords } from "@/lib/jd/keywords";
import {
  hasValidClaimPlacement,
  hasValidExperienceProjectSelection,
  projectsForExperience,
} from "@/lib/knowledge-base/project-links";
import type { KnowledgeBase, ResumeTrack } from "@/lib/knowledge-base/types";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import type { KnowledgeBaseEvidence } from "@/lib/types";

export interface ClaimResult {
  keywords: string[];
  where: string;
  oldText?: string;
  newText?: string;
  skillCategories: Record<string, string>;
}

const GENERAL = "general";

function experienceIdsForPlacement(value: string): string[] {
  const [kind, ...ids] = value.split("|");
  if (kind === "e") return ids.slice(0, 1);
  if (kind === "b") return ids;
  return [];
}

export function KeywordClaimer({
  track,
  missing,
  weak = [],
  evidenceReview = [],
  missingTitle,
  evidenceReviewTitle,
  claimed,
  onClaimed,
  onPendingChange,
  emptyText = "No missing keywords.",
  evidenceByKeyword = {},
}: {
  track: ResumeTrack;
  missing: string[];
  weak?: string[];
  evidenceReview?: string[];
  missingTitle?: string;
  evidenceReviewTitle?: string;
  claimed: string[];
  onClaimed: (results: ClaimResult[]) => void;
  onPendingChange?: (hasPendingSelection: boolean) => void;
  emptyText?: string;
  evidenceByKeyword?: Record<string, KnowledgeBaseEvidence[]>;
}) {
  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [placements, setPlacements] = useState<Record<string, string>>({});
  const [projectMappings, setProjectMappings] = useState<Record<string, Record<string, string[]>>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [needsContext, setNeedsContext] = useState<string[]>([]);
  const [unsupportedPlacements, setUnsupportedPlacements] = useState<Record<string, string[]>>({});
  const [configuring, setConfiguring] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/knowledge-base?track=${track}`)
      .then(async (res) => {
        const data = await readApi<KnowledgeBase>(res);
        if (!cancelled) setKb(visibleKnowledgeBase(data));
      })
      .catch((err) => {
        if (!cancelled) toast.error(errorText(err, "Could not load placement options."));
      });
    return () => {
      cancelled = true;
    };
  }, [track]);

  const groups = useMemo(() => {
    if (!kb) return [];
    const experienceOptions = kb.experience.map((entry, index) => {
      const title = Object.values(entry.titleVariants).find(Boolean);
      return {
        value: `e|${entry.id}`,
        label: `Experience ${index + 1} - ${title ? `${title} at ` : ""}${entry.company}`,
        internship: /intern|co-?op|apprentice/i.test(title ?? ""),
      };
    });
    return [
      {
        label: "Professional experience",
        options: experienceOptions.filter((option) => !option.internship),
      },
      {
        label: "Internships & co-ops",
        options: experienceOptions.filter((option) => option.internship),
      },
      ...(experienceOptions.length >= 2
        ? [
            {
              label: "Multiple placements",
              options: [
                {
                  value: `b|${kb.experience[0].id}|${kb.experience[1].id}`,
                  label: `Both most recent experiences - ${kb.experience[0].company} and ${kb.experience[1].company}`,
                  internship: false,
                },
                ...(experienceOptions.length > 2
                  ? [
                      {
                        value: `b|${kb.experience.map((entry) => entry.id).join("|")}`,
                        label: `All experiences (${experienceOptions.length})`,
                        internship: false,
                      },
                    ]
                  : []),
              ],
            },
          ]
        : []),
      {
        label: "Projects",
        options: kb.projects.map((project) => ({ value: `p|${project.id}`, label: project.name })),
      },
    ].filter((group) => group.options.length > 0);
  }, [kb]);

  const claimedSet = new Set(claimed.map(canonicalJdKeywordKey));
  const missingUnclaimed = uniqueJdKeywords(missing).filter(
    (keyword) => !claimedSet.has(canonicalJdKeywordKey(keyword))
  );
  const evidenceReviewUnclaimed = uniqueJdKeywords(evidenceReview).filter(
    (keyword) => !claimedSet.has(canonicalJdKeywordKey(keyword))
  );
  const unclaimed = uniqueJdKeywords([...missingUnclaimed, ...evidenceReviewUnclaimed]);
  const visibleClaimed = uniqueJdKeywords(claimed);
  const weakSet = new Set(weak.map(canonicalJdKeywordKey));
  const unclaimedKeys = new Set(unclaimed.map(canonicalJdKeywordKey));
  const chosen = selected.filter((keyword) => unclaimedKeys.has(canonicalJdKeywordKey(keyword)));
  const needsContextSet = new Set(needsContext.map((keyword) => keyword.toLowerCase()));

  function evidenceForKeyword(keyword: string): KnowledgeBaseEvidence[] {
    const key = canonicalJdKeywordKey(keyword);
    return evidenceByKeyword[keyword] ??
      Object.entries(evidenceByKeyword).find(([candidate]) => canonicalJdKeywordKey(candidate) === key)?.[1] ??
      [];
  }

  function hasKnowledgeBaseEvidence(keyword: string): boolean {
    return evidenceForKeyword(keyword).length > 0;
  }

  function hasValidProjectSelection(keyword: string, experienceId: string): boolean {
    return hasValidExperienceProjectSelection(
      kb?.projects ?? [],
      experienceId,
      projectMappings[keyword]?.[experienceId] ?? []
    );
  }

  function canSubmitSelection(): boolean {
    return Boolean(kb) && chosen.length > 0 && chosen.every((keyword) =>
      hasValidClaimPlacement(
        kb?.projects ?? [],
        placements[keyword],
        projectMappings[keyword] ?? {},
        hasKnowledgeBaseEvidence(keyword)
      )
    );
  }

  function hasRequiredContextForSelection(): boolean {
    return chosen.every(
      (keyword) =>
        !needsContextSet.has(keyword.toLowerCase()) ||
        Boolean(notes[keyword]?.trim())
    );
  }

  function missingProjectSelectionLabels(keyword: string): string[] {
    return experienceIdsForPlacement(placements[keyword] ?? "")
      .filter((experienceId) => {
        const hasLinkedProjects = projectsForExperience(kb?.projects ?? [], experienceId).length > 0;
        return hasLinkedProjects && !hasValidProjectSelection(keyword, experienceId);
      })
      .map((experienceId) => kb?.experience.find((entry) => entry.id === experienceId)?.company)
      .filter((company): company is string => Boolean(company));
  }

  function updateProjectSelection(keyword: string, experienceId: string, projectIds: string[]) {
    setProjectMappings((previous) => {
      const mapping = { ...(previous[keyword] ?? {}) };
      if (projectIds.length > 0) mapping[experienceId] = projectIds;
      else delete mapping[experienceId];
      return { ...previous, [keyword]: mapping };
    });
    setNeedsContext((previous) =>
      previous.filter((item) => item.toLowerCase() !== keyword.toLowerCase())
    );
    setUnsupportedPlacements((previous) => {
      const updated = { ...previous };
      delete updated[keyword.toLowerCase()];
      return updated;
    });
    setNotes((previous) => {
      const updated = { ...previous };
      delete updated[keyword];
      return updated;
    });
  }

  function toggle(keyword: string) {
    if (selected.includes(keyword)) {
      const next = selected.filter((item) => item !== keyword);
      setSelected(next);
      setPlacements((previous) => {
        const updated = { ...previous };
        delete updated[keyword];
        return updated;
      });
      setProjectMappings((previous) => {
        const updated = { ...previous };
        delete updated[keyword];
        return updated;
      });
      setNotes((previous) => {
        const updated = { ...previous };
        delete updated[keyword];
        return updated;
      });
      setNeedsContext((previous) =>
        previous.filter((item) => item.toLowerCase() !== keyword.toLowerCase())
      );
      setUnsupportedPlacements((previous) => {
        const updated = { ...previous };
        delete updated[keyword.toLowerCase()];
        return updated;
      });
      onPendingChange?.(next.length > 0);
      return;
    }
    if (selected.length >= 25) {
      toast.info("Select up to 25 keywords at a time.");
      return;
    }
    const next = [...selected, keyword];
    setSelected(next);
    onPendingChange?.(true);
  }

  function clearSelection() {
    setSelected([]);
    setPlacements({});
    setProjectMappings({});
    setNotes({});
    setNeedsContext([]);
    setUnsupportedPlacements({});
    setConfiguring(false);
    onPendingChange?.(false);
  }

  async function save() {
    if (!canSubmitSelection() || !hasRequiredContextForSelection()) return;
    const claims = chosen.flatMap((keyword) => {
      if (hasKnowledgeBaseEvidence(keyword)) {
        return [{ keyword, target: { type: "general" as const }, note: notes[keyword]?.trim() || undefined }];
      }
      const [kind, id] = placements[keyword].split("|");
      const buildExperienceClaim = (experienceId: string) => {
        const supportingProjectIds = projectMappings[keyword]?.[experienceId] ?? [];
        return {
          keyword,
          target: { type: "experience" as const, experienceId },
          supportingProjectIds,
          // Keep the first project for older API bundles that only accept one.
          supportingProjectId: supportingProjectIds[0],
          note: notes[keyword]?.trim() || undefined,
        };
      };
      const targets: (
        | { type: "experience"; experienceId: string }
        | { type: "project"; projectId: string }
        | { type: "general" }
      )[] =
        kind === "b"
          ? experienceIdsForPlacement(placements[keyword]).map((experienceId) => ({
              type: "experience" as const,
              experienceId,
            }))
          : [
              kind === "e"
                ? { type: "experience" as const, experienceId: id }
                : kind === "p"
                  ? { type: "project" as const, projectId: id }
                  : { type: "general" as const },
            ];
      return targets.map((target) =>
        target.type === "experience"
          ? buildExperienceClaim(target.experienceId)
          : { keyword, target, note: notes[keyword]?.trim() || undefined }
      );
    });

    setSaving(true);
    try {
      const res = await fetch("/api/claim-skill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claims, track }),
      });
      const data = await readApi<{
        results?: ClaimResult[];
        needsContext?: string[];
        unsupportedPlacements?: { keyword: string; placement: string }[];
      }>(res);
      const pendingKeywords = [...new Set(data.needsContext ?? [])];
      const placementMap = new Map<string, Set<string>>();
      for (const item of data.unsupportedPlacements ?? []) {
        const key = item.keyword.toLowerCase();
        const labels = placementMap.get(key) ?? new Set<string>();
        labels.add(item.placement);
        placementMap.set(key, labels);
      }
      setNeedsContext(pendingKeywords);
      setUnsupportedPlacements(
        Object.fromEntries([...placementMap].map(([keyword, labels]) => [keyword, [...labels]]))
      );

      const results = data.results ?? [];
      if (results.length > 0) {
        const savedKeywords = new Set(
          results.flatMap((result) => result.keywords).map((keyword) => keyword.toLowerCase())
        );
        if (pendingKeywords.length > 0) {
          const remaining = chosen.filter((keyword) => !savedKeywords.has(keyword.toLowerCase()));
          setSelected(remaining);
          setPlacements((previous) =>
            Object.fromEntries(Object.entries(previous).filter(([keyword]) => !savedKeywords.has(keyword.toLowerCase())))
          );
          setProjectMappings((previous) =>
            Object.fromEntries(Object.entries(previous).filter(([keyword]) => !savedKeywords.has(keyword.toLowerCase())))
          );
          setNotes((previous) =>
            Object.fromEntries(Object.entries(previous).filter(([keyword]) => !savedKeywords.has(keyword.toLowerCase())))
          );
          onPendingChange?.(remaining.length > 0);
        } else {
          clearSelection();
        }
        onClaimed(results);
      }

      if (pendingKeywords.length > 0) {
        toast.info(
          results.length > 0
            ? "Supported keywords were saved. Some remaining claims need a brief factual note before they can be saved; see the fields below."
            : "No keywords were saved yet. Some claims need a brief factual note before they can be saved; see the fields below."
        );
        return;
      }
      if (results.length === 0) {
        toast.error("No skills were saved. Please review the selected keywords and placements.");
        return;
      }
    } catch (err) {
      toast.error(errorText(err, "Could not save those skills."));
    } finally {
      setSaving(false);
    }
  }

  if (missing.length === 0 && evidenceReview.length === 0 && claimed.length === 0) {
    return <p className="text-sm text-muted-foreground">{emptyText}</p>;
  }

  return (
    <div className="flex flex-col gap-3">
      {missingUnclaimed.length > 0 && missingTitle && (
        <p className="text-xs font-medium text-muted-foreground">{missingTitle}</p>
      )}
      {(missingUnclaimed.length > 0 || visibleClaimed.length > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {missingUnclaimed.map((keyword) => {
            const isSelected = chosen.includes(keyword);
            return (
              <button
                key={keyword}
                type="button"
                aria-pressed={isSelected}
                onClick={() => toggle(keyword)}
                className={cn(
                  "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                  isSelected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-secondary text-secondary-foreground hover:border-primary"
                )}
              >
                {isSelected && "✓ "}
                {weakSet.has(canonicalJdKeywordKey(keyword)) && "Skills only: "}
                {keyword}
              </button>
            );
          })}
          {visibleClaimed.map((keyword) => (
            <span
              key={`done-${keyword}`}
              className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-xs text-foreground"
            >
              {"✓ "}
              {keyword}
            </span>
          ))}
        </div>
      )}

      {evidenceReviewUnclaimed.length > 0 && (
        <div className="flex flex-col gap-2">
          {evidenceReviewTitle && (
            <p className="text-xs font-medium text-muted-foreground">{evidenceReviewTitle}</p>
          )}
          {evidenceReviewUnclaimed.map((keyword) => {
            const matches = evidenceForKeyword(keyword);
            const isSelected = chosen.includes(keyword);
            return (
              <div key={`evidence-${keyword}`} className="rounded-md border border-border px-3 py-2">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => toggle(keyword)}
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-secondary text-secondary-foreground hover:border-primary"
                  )}
                >
                  {isSelected && "✓ "}
                  {keyword}
                </button>
                {matches.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm">
                      {matches.length} source{matches.length === 1 ? "" : "s"}
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2">
                      {matches.map((match) => (
                        <li key={match.id} className="text-xs">
                          <strong>{match.sourceLabel}</strong>
                          <span className="text-muted-foreground">
                            {" "}({match.sourceType.replace("-", " ")}{match.strength === "related" ? ", partial match" : ""})
                          </span>
                          <p className="mt-0.5 whitespace-pre-wrap">{match.text}</p>
                          {(match.relatedProjectLabels?.length ?? 0) > 0 && (
                            <p className="mt-0.5 text-muted-foreground">
                              Linked projects: {match.relatedProjectLabels?.join(", ")}
                            </p>
                          )}
                          {(match.relatedExperienceLabels?.length ?? 0) > 0 && (
                            <p className="mt-0.5 text-muted-foreground">
                              Linked experience: {match.relatedExperienceLabels?.join(", ")}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}

      {unclaimed.length > 0 && !configuring && (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => setConfiguring(true)} disabled={chosen.length === 0}>
            Add to My Resume &amp; Skills{chosen.length > 0 ? ` (${chosen.length})` : ""}
          </Button>
          {unclaimed.length > 1 && (
            <button
              type="button"
              className="text-xs text-muted-foreground underline"
              onClick={() => {
                const next =
                  chosen.length === Math.min(unclaimed.length, 25) ? [] : unclaimed.slice(0, 25);
                setSelected(next);
                onPendingChange?.(next.length > 0);
              }}
            >
              {chosen.length === Math.min(unclaimed.length, 25)
                ? "Clear selection"
                : unclaimed.length > 25
                  ? "Select up to 25"
                  : "Select all"}
            </button>
          )}
        </div>
      )}

      {configuring && chosen.length > 0 && (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
          <p className="text-sm">
            A keyword with an existing Knowledge Base source can be added to Skills without choosing a placement.
            Source presence alone does not confirm the keyword: if the source does not directly support it, add a brief
            factual note below. You can check the source details above.
          </p>
          {chosen.some((keyword) => !hasKnowledgeBaseEvidence(keyword)) && (
            <p className="text-xs text-muted-foreground">
              Context is optional when existing evidence supports the chosen placement. Select linked projects when
              available; if an experience has none, its own documented bullets can support the placement.
            </p>
          )}
          {chosen.map((keyword) => (
            <div key={keyword} className="flex flex-col gap-2 rounded-md bg-muted/40 p-2.5">
              <Label className="text-sm font-medium">{keyword}</Label>
              {hasKnowledgeBaseEvidence(keyword) ? (
                <p className="text-xs text-muted-foreground">
                  Potential source evidence was found. It will be checked for direct support; if it is only related, a
                  factual note is required. No placement is needed for this Skills claim.
                </p>
              ) : (
                <Select
                  value={placements[keyword] ?? ""}
                  onValueChange={(value) => {
                    setPlacements((previous) => ({ ...previous, [keyword]: String(value) }));
                    setProjectMappings((previous) => {
                      const updated = { ...previous };
                      delete updated[keyword];
                      return updated;
                    });
                    setNeedsContext((previous) =>
                      previous.filter((item) => item.toLowerCase() !== keyword.toLowerCase())
                    );
                    setUnsupportedPlacements((previous) => {
                      const updated = { ...previous };
                      delete updated[keyword.toLowerCase()];
                      return updated;
                    });
                    setNotes((previous) => {
                      const next = { ...previous };
                      delete next[keyword];
                      return next;
                    });
                  }}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {(value: string) =>
                        value === GENERAL
                          ? "Skills section"
                          : (groups.flatMap((group) => group.options).find((option) => option.value === value)?.label ??
                            "Choose a placement")
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent
                    alignItemWithTrigger={false}
                    className="max-h-[min(20rem,var(--available-height))] w-[min(24rem,calc(100vw-2rem))]"
                  >
                    <SelectGroup>
                      <SelectItem value={GENERAL}>Skills section</SelectItem>
                    </SelectGroup>
                    {groups.map((group) => (
                      <SelectGroup key={group.label}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {group.options.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {experienceIdsForPlacement(placements[keyword] ?? "").length > 0 && kb && (
                <div className="flex flex-col gap-2 rounded-md border border-border p-2.5">
                  <p className="text-xs text-muted-foreground">
                    Select supporting projects for experiences that have linked projects. Experiences without linked
                    projects can use their documented bullets as evidence.
                  </p>
                  {experienceIdsForPlacement(placements[keyword] ?? "").map((experienceId) => {
                    const experience = kb.experience.find((entry) => entry.id === experienceId);
                    const linkedProjects = projectsForExperience(kb.projects, experienceId);
                    const selectedProjects = projectMappings[keyword]?.[experienceId] ?? [];
                    const selectedProjectNames = selectedProjects
                      .map((id) => linkedProjects.find((project) => project.id === id)?.name)
                      .filter((name): name is string => Boolean(name));
                    const allProjectsSelected =
                      linkedProjects.length > 0 && selectedProjects.length === linkedProjects.length;
                    return (
                      <div key={experienceId} className="flex flex-col gap-1">
                        <Label className="text-xs">
                          Project linked to {experience?.company ?? "this experience"}
                        </Label>
                        {linkedProjects.length > 0 ? (
                          <DropdownMenu>
                            <DropdownMenuTrigger
                              render={
                                <Button type="button" variant="outline" className="w-full justify-between">
                                  <span className="truncate text-left">
                                    {selectedProjectNames.length === 0
                                      ? "Choose project(s)"
                                      : selectedProjectNames.length === 1
                                        ? selectedProjectNames[0]
                                        : `${selectedProjectNames.length} projects selected`}
                                  </span>
                                </Button>
                              }
                            />
                            <DropdownMenuContent
                              align="start"
                              className="w-[min(28rem,calc(100vw-2rem))] max-h-[min(20rem,var(--available-height))]"
                            >
                              {linkedProjects.length > 1 && (
                                <>
                                  <DropdownMenuCheckboxItem
                                    checked={allProjectsSelected}
                                    onCheckedChange={(checked) =>
                                      updateProjectSelection(
                                        keyword,
                                        experienceId,
                                        checked ? linkedProjects.map((project) => project.id) : []
                                      )
                                    }
                                  >
                                    Select all projects
                                  </DropdownMenuCheckboxItem>
                                  <DropdownMenuSeparator />
                                </>
                              )}
                              {linkedProjects.map((project) => (
                                <DropdownMenuCheckboxItem
                                  key={project.id}
                                  checked={selectedProjects.includes(project.id)}
                                  onCheckedChange={(checked) => {
                                    const nextSelected = new Set(selectedProjects);
                                    if (checked) nextSelected.add(project.id);
                                    else nextSelected.delete(project.id);
                                    updateProjectSelection(keyword, experienceId, [...nextSelected]);
                                  }}
                                >
                                  <span className="flex min-w-0 flex-col">
                                    <span className="truncate">{project.name}</span>
                                    {project.subtitle && (
                                      <span className="truncate text-xs text-muted-foreground">{project.subtitle}</span>
                                    )}
                                  </span>
                                </DropdownMenuCheckboxItem>
                              ))}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            No projects are linked here. This experience&apos;s documented bullets can still support the
                            placement; add a project only when you need project-specific evidence.
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {missingProjectSelectionLabels(keyword).length > 0 && (
                    <p className="text-xs text-destructive">
                      Choose a linked project for: {missingProjectSelectionLabels(keyword).join(", ")}.
                    </p>
                  )}
                </div>
              )}
              {weakSet.has(canonicalJdKeywordKey(keyword)) && !hasKnowledgeBaseEvidence(keyword) && (
                <p className="text-xs text-muted-foreground">
                  This keyword is already in your Skills knowledge base. Choose “Skills section” to use that evidence;
                  an experience placement needs evidence from that experience.
                </p>
              )}
              <div className="flex flex-col gap-1">
                {needsContextSet.has(keyword.toLowerCase()) ? (
                  <p role="alert" className="text-xs text-destructive">
                    {hasKnowledgeBaseEvidence(keyword)
                      ? "The listed source does not directly support this keyword. Add a brief factual note to confirm it; no placement is needed for this Skills claim."
                      : `No evidence was found in ${
                          (unsupportedPlacements[keyword.toLowerCase()] ?? []).join(", ") || "the chosen placement"
                        }. Add a brief factual note or choose a placement supported by your Knowledge Base.`}
                  </p>
                ) : hasKnowledgeBaseEvidence(keyword) ? (
                  <Label className="text-xs text-muted-foreground">
                    Optional factual note; required if the listed source does not directly support this keyword.
                  </Label>
                ) : (
                  <Label className="text-xs text-muted-foreground">
                    Optional context. Leave blank when the chosen placement already provides evidence.
                  </Label>
                )}
                <Input
                  value={notes[keyword] ?? ""}
                  maxLength={300}
                  aria-required={needsContextSet.has(keyword.toLowerCase())}
                  placeholder={
                    needsContextSet.has(keyword.toLowerCase())
                      ? "Brief factual context (required)"
                      : hasKnowledgeBaseEvidence(keyword)
                        ? "Add context if the source is only related"
                        : "Optional factual context"
                  }
                  onChange={(event) => {
                    setNotes((previous) => ({ ...previous, [keyword]: event.target.value }));
                  }}
                />
              </div>
            </div>
          ))}
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={save}
              disabled={
                saving ||
                !canSubmitSelection() ||
                !hasRequiredContextForSelection()
              }
            >
              {saving ? "Saving..." : "Confirm and incorporate"}
            </Button>
            <Button size="sm" variant="outline" onClick={clearSelection} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
