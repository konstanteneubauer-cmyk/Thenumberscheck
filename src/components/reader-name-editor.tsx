import { useRef, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Save } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { readerName, renameTeamReader, type TeamReader } from "@/lib/team-access";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";

export function ReaderNameEditor({
  companyId,
  reader,
  close,
  refresh,
}: {
  companyId: string;
  reader: TeamReader;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const cache = useQueryClient();
  const original = readerName(reader);
  const [name, setName] = useState(original);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const clean = name.trim();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy.current || !clean || clean === original) return;
    busy.current = true;
    setSaving(true);
    setError("");
    clearSaveNotice();
    try {
      await renameTeamReader(companyId, reader, clean);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Speichern fehlgeschlagen.");
      void refresh();
      return;
    } finally {
      busy.current = false;
      setSaving(false);
    }
    void cache.invalidateQueries({ queryKey: ["tnc-jobs", companyId] });
    void refresh();
    showSaved();
    close();
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Pencil size={19} /> Name bearbeiten
          </DialogTitle>
          <DialogDescription>
            Ablesezugang für {reader.branch_name}
            {reader.alias && " · " + reader.alias}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={submit}>
          <label className="grid gap-2">
            Name
            <Input
              autoFocus
              required
              autoComplete="off"
              maxLength={120}
              value={name}
              disabled={saving}
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
            />
          </label>
          {error && (
            <p role="alert" className="field-error">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={close}>
              Abbrechen
            </Button>
            <Button type="submit" variant="gold" disabled={saving || !clean || clean === original}>
              <Save />
              {saving ? "Wird gespeichert …" : "Speichern"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
