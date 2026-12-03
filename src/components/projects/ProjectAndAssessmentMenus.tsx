import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  FileBarChart2,
  FolderOpen,
  History,
  MoreVertical,
  Pencil,
  Play,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import { Input } from '@/components/ui/Input';
import type { AssessmentRecord, ProjectSummary } from '@/types/accessibility';

interface ProjectOverflowMenuProps {
  project: ProjectSummary;
  onOpenProject: (project: ProjectSummary) => void;
  onViewHistory: (project: ProjectSummary) => void;
  onRenameProject: (project: ProjectSummary) => void;
  onDeleteProject: (project: ProjectSummary) => void;
}

export function ProjectOverflowMenu({
  project,
  onOpenProject,
  onViewHistory,
  onRenameProject,
  onDeleteProject,
}: ProjectOverflowMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`More actions for project ${project.name}`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="h-8 w-8 shrink-0 text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
        >
          <MoreVertical className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onClick={(e) => e.stopPropagation()}
        aria-label={`Project actions for ${project.name}`}
      >
        <DropdownMenuItem onSelect={() => onOpenProject(project)}>
          <FolderOpen className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
          Open Project
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onViewHistory(project)}>
          <History className="h-3.5 w-3.5 text-sky-300" aria-hidden="true" />
          View Assessment History
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onRenameProject(project)}>
          <Pencil className="h-3.5 w-3.5 text-slate-300" aria-hidden="true" />
          Rename Project
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => onDeleteProject(project)}
          className="text-rose-300 focus:bg-rose-500/15 focus:text-rose-200"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Delete Project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface AssessmentOverflowMenuProps {
  assessment: AssessmentRecord;
  onOpenAssessment: (assessment: AssessmentRecord) => void;
  onViewIssues: (assessment: AssessmentRecord) => void;
  onViewInsights: (assessment: AssessmentRecord) => void;
  onViewReport: (assessment: AssessmentRecord) => void;
  onDeleteAssessment: (assessment: AssessmentRecord) => void;
}

export function AssessmentOverflowMenu({
  assessment,
  onOpenAssessment,
  onViewIssues,
  onViewInsights,
  onViewReport,
  onDeleteAssessment,
}: AssessmentOverflowMenuProps) {
  const reportAvailable =
    assessment.status !== 'queued' && assessment.status !== 'running';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`More actions for assessment ${assessment.targetLabel}`}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="h-8 w-8 shrink-0 text-slate-400 hover:bg-slate-800/80 hover:text-slate-100"
        >
          <MoreVertical className="h-4 w-4" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onClick={(e) => e.stopPropagation()}
        aria-label={`Assessment actions for ${assessment.targetLabel}`}
      >
        <DropdownMenuItem onSelect={() => onOpenAssessment(assessment)}>
          <Play className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
          Open Assessment
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onViewIssues(assessment)}>
          <ShieldAlert className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
          View Issues
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onViewInsights(assessment)}>
          <Sparkles className="h-3.5 w-3.5 text-violet-300" aria-hidden="true" />
          View AI Insights
        </DropdownMenuItem>
        {reportAvailable && (
          <DropdownMenuItem onSelect={() => onViewReport(assessment)}>
            <FileBarChart2 className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
            View Report
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => onDeleteAssessment(assessment)}
          className="text-rose-300 focus:bg-rose-500/15 focus:text-rose-200"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Delete Assessment
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface DeleteProjectDialogProps {
  project: ProjectSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmDelete: (project: ProjectSummary) => Promise<{ ok: boolean; error?: string }>;
}

const PERMANENT_PROJECT_DELETE_ITEMS = [
  'The project record and configuration',
  'All associated assessment runs',
  'Accessibility findings and captured DOM evidence',
  'AI insights',
  'Interaction contract results',
  'Screen-reader snapshots',
  'Repair proposals and associated developer decisions',
  'Verification runs',
  'Generated reports and associated uploaded project files',
  'Related project-specific activity data',
];

export function DeleteProjectDialog({
  project,
  open,
  onOpenChange,
  onConfirmDelete,
}: DeleteProjectDialogProps) {
  const [typedName, setTypedName] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTypedName('');
      setError(null);
      setDeleting(false);
    }
  }, [open, project?.id]);

  if (!project) return null;

  const exactMatch = typedName === project.name;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!exactMatch || deleting) return;
    setDeleting(true);
    setError(null);
    const res = await onConfirmDelete(project);
    setDeleting(false);
    if (res.ok) {
      onOpenChange(false);
    } else {
      setError(res.error ?? 'Failed to permanently delete project.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!deleting ? onOpenChange(next) : undefined)}>
      <DialogContent className="max-w-lg border-rose-500/40">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-rose-200">
            <Trash2 className="h-4 w-4 text-rose-400" aria-hidden="true" />
            Permanently Delete Project
          </DialogTitle>
          <DialogDescription>
            This action is irreversible and removes all project data from PostgreSQL and storage.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4 text-xs">
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-rose-100">
            <p className="font-semibold">Permanent deletion will permanently remove:</p>
            <ul className="mt-2 grid list-disc gap-1 pl-4 text-rose-200/90 sm:grid-cols-2">
              {PERMANENT_PROJECT_DELETE_ITEMS.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          <div>
            <label
              htmlFor="confirm-delete-project-name"
              className="mb-1.5 block text-xs font-medium text-slate-200"
            >
              Type exact project name{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-rose-200">
                {project.name}
              </code>{' '}
              to enable permanent deletion:
            </label>
            <Input
              id="confirm-delete-project-name"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              placeholder={project.name}
              autoComplete="off"
              disabled={deleting}
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 p-3 text-xs text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={deleting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={deleting}
              disabled={!exactMatch || deleting}
              className="border-rose-500 bg-rose-600 text-white hover:bg-rose-700"
            >
              Permanently Delete Project
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface DeleteAssessmentDialogProps {
  assessment: AssessmentRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmDelete: (assessment: AssessmentRecord) => Promise<{ ok: boolean; error?: string }>;
}

export function DeleteAssessmentDialog({
  assessment,
  open,
  onOpenChange,
  onConfirmDelete,
}: DeleteAssessmentDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDeleting(false);
      setError(null);
    }
  }, [open, assessment?.id]);

  if (!assessment) return null;

  const isRunning = assessment.status === 'queued' || assessment.status === 'running';

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(null);
    const res = await onConfirmDelete(assessment);
    setDeleting(false);
    if (res.ok) {
      onOpenChange(false);
    } else {
      setError(res.error ?? 'Failed to permanently delete assessment.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!deleting ? onOpenChange(next) : undefined)}>
      <DialogContent className="max-w-md border-rose-500/40">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-rose-200">
            <Trash2 className="h-4 w-4 text-rose-400" aria-hidden="true" />
            Permanently Delete Assessment Run
          </DialogTitle>
          <DialogDescription>
            This permanently deletes only assessment run{' '}
            <code className="font-mono text-slate-200">{assessment.id.slice(0, 8)}</code> ({assessment.targetLabel}).
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 space-y-4 text-xs">
          <div className="rounded-lg border border-slate-800 bg-[#060913]/80 p-3 text-slate-300 space-y-1.5">
            <p>
              Removes this run&apos;s accessibility findings, AI insights, interaction contract results,
              screen-reader snapshot, repair proposals/decisions, verification runs, and associated
              archive/report files.
            </p>
            <p className="text-emerald-300">
              Your parent project and all other assessment runs will remain untouched.
            </p>
          </div>

          {isRunning && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                This assessment is currently {assessment.status}. Wait for completion before deleting.
              </span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 p-3 text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={deleting}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              loading={deleting}
              disabled={isRunning || deleting}
              onClick={() => void handleDelete()}
              className="border-rose-500 bg-rose-600 text-white hover:bg-rose-700"
            >
              Delete Assessment
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface RenameProjectDialogProps {
  project: ProjectSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmRename: (project: ProjectSummary, newName: string) => Promise<{ ok: boolean; error?: string }>;
}

export function RenameProjectDialog({
  project,
  open,
  onOpenChange,
  onConfirmRename,
}: RenameProjectDialogProps) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open && project) {
      setName(project.name);
      setError(null);
      setSaving(false);
    }
  }, [open, project]);

  if (!project) return null;

  const trimmed = name.trim();
  const canSave = trimmed.length > 0 && trimmed !== project.name && !saving;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const res = await onConfirmRename(project, trimmed);
    setSaving(false);
    if (res.ok) {
      onOpenChange(false);
    } else {
      setError(res.error ?? 'Failed to rename project.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (!saving ? onOpenChange(next) : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Rename Project</DialogTitle>
          <DialogDescription>
            Update the display name for this project without altering its URL identity or assessment history.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4 text-xs">
          <div>
            <label htmlFor="rename-project-input" className="mb-1.5 block text-xs font-medium text-slate-200">
              Project Name
            </label>
            <Input
              id="rename-project-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              disabled={saving}
            />
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 p-3 text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={saving} disabled={!canSave}>
              Save Name
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
