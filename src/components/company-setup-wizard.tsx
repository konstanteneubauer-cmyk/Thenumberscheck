import "./cleaning-sites.css";
import { cleaningIndustry, cleaningSite } from "@/lib/cleaning-sites";
import { clearSaveNotice, showSaved } from "@/lib/save-notice";
import { MetricItemEditor, MetricUnitEditor, useItemDrafts } from "@/components/metric-item-editor";
import { useQueryClient } from "@tanstack/react-query";
import { CompanyLink, useAdminCompanyView } from "@/components/admin-company-view";
import { MaterialPriceFields, UtilityPriceFields } from "@/components/utility-price-fields";
import { changeMaterialUnit, enableMetricGroups } from "@/lib/setup";
import { postalOptions, resolvedPostalCode } from "@/lib/postal-codes";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SettingsHeader } from "@/components/settings-header";
import { StaffSection } from "@/components/jobs/staff";
import {
  CompanyRegionFields,
  CountControl,
  useRegionPlan,
} from "@/components/company-region-fields";
import { CompanyOrganizationPreview } from "@/components/company-organization-preview";
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  ChartNoAxesColumnIncreasing,
  Check,
  ChevronRight,
  Droplets,
  Info,
  Layers,
  LogOut,
  MapPin,
  Network,
  Package,
  Plus,
  Sparkles,
  Store,
  Trash2,
  Users,
  Zap,
} from "lucide-react";
import { AppShell, SetupProgress } from "@/components/app-shell";
import { BrandMonogram } from "@/components/brand-logo";
import { Button } from "@/components/ui/button";
import { industries } from "@/lib/demo";
import {
  customItem,
  defaultMetrics,
  denominatorsFor,
  emptyBranch,
  groupLabels,
  type MetricGroup,
} from "@/lib/setup";
import {
  materialKey,
  previewBranchRemoval,
  removePlannedBranch,
  uniqueMetricIds,
  saveCompanyBranch,
  saveBranchSettings,
  saveCompanyStep1,
  saveCompanyStep2Complete,
  saveCompanyStep2Draft,
  saveCompanyStep3Complete,
  withMetricSection,
  type MetricSection,
  validateCompanyStep1,
  validateCompanyBranches,
  setupStepFor,
  type CompanySetupBranch,
  type CompanySetupMetricConfig,
  type CompanySetupMetricItem,
  type CompanySetupState,
} from "@/lib/company-setup";

const metricIcons = { strom: Zap, wasser: Droplets, betriebsmittel: Package, zusatz: Sparkles };

export function CompanySetupWizard({
  state,
  initialStep,
  onStateChange,
  onCompleted,
  onSignOut,
  signingOut = false,
}: {
  state: CompanySetupState;
  initialStep?: 1 | 2 | 3 | undefined;
  onStateChange: (next: CompanySetupState) => void;
  onCompleted: (next: CompanySetupState) => void;
  onSignOut: () => void;
  signingOut?: boolean | undefined;
}) {
  const [step, setStep] = useState<1 | 2 | 3>(() =>
    setupStepFor(state, initialStep ?? state.currentStep),
  );

  // Step 1 local form state
  const [name, setName] = useState(state.companyName);
  const [industry, setIndustry] = useState(state.industry);
  const plan = useRegionPlan(state);
  const branchCountInput = plan.branchInput;
  const [useRegional, setUseRegional] = useState(state.useRegionalManagers);
  const [useBranchManagers, setUseBranchManagers] = useState(state.useBranchManagers);
  const [step1Errors, setStep1Errors] = useState<
    Partial<Record<"name" | "industry" | "branches", string>>
  >({});

  // Step 2 local form state
  const [branches, setBranches] = useState<CompanySetupBranch[]>(state.branches);
  // An extra card is not one of the planned slots, even if some slots are still unnamed.
  const addedCards = useRef(new Set<string>());
  const isCleaning = state.industry === cleaningIndustry;
  const warehouses = state.branches.filter(
    (b) => b.persisted && b.cleaningSite?.kind === "warehouse",
  );
  const countLabel =
    industry === cleaningIndustry ? "Anzahl Ihrer Einsatzorte, Lager und Büros" : "Anzahl Ihrer Standorte";
  const [otherLabel, setOtherLabel] = useState(state.otherCapacityLabel);
  const [plannedCount, setPlannedCount] = useState<number>(
    state.plannedBranchCount ?? Math.max(1, state.branches.length),
  );
  const [step2Errors, setStep2Errors] = useState<Record<string, Record<string, string>>>({});
  const [branchFeedback, setBranchFeedback] = useState<{
    id: string;
    text: string;
    error?: boolean;
  } | null>(null);

  const [removeId, setRemoveId] = useState<string | null>(null);
  const removedRegions =
    removeId && state.branches.some((branch) => branch.id === removeId)
      ? previewBranchRemoval(state, removeId).removed
      : [];

  // Step 3 local form state
  const [metrics, setMetrics] = useState<CompanySetupMetricConfig>(() =>
    enableMetricGroups(state.metrics ?? defaultMetrics(state.industry || industries[0]!)),
  );
  const drafts = useItemDrafts();
  const submittingMetrics = useRef(false);
  const [editingPerson, setEditingPerson] = useState(false);
  const lastSectionSave = useRef<CompanySetupState | null>(null);
  const previousState = useRef(state);
  const [sectionFeedback, setSectionFeedback] = useState<{
    section: MetricSection;
    status: "saving" | "error";
    message?: string;
  } | null>(null);
  const queryClient = useQueryClient();
  function refreshLocations() {
    for (const key of ["tnc-jobs", "tnc-job-calendar"])
      void queryClient.invalidateQueries({ queryKey: [key, state.companyId] });
    for (const key of ["comparison-settings", "reading-sites"])
      void queryClient.invalidateQueries({
        queryKey: [key],
        predicate: (query) => query.queryKey[2] === state.companyId,
      });
  }
  const [step3Error, setStep3Error] = useState<string | null>(null);

  // Shared submission feedback
  const [saving, setSaving] = useState(false);
  const view = useAdminCompanyView();
  const readOnly = !!view;
  const showRates = !view || (view.canReadJobs && view.companyId === state.companyId);
  const editsDisabled = saving || readOnly;
  const [saveError, setSaveError] = useState("");
  const [companySaved, setCompanySaved] = useState(false);

  useLayoutEffect(() => {
    const previous = previousState.current;
    previousState.current = state;
    // A section save refreshes only that editor. Keep other unsaved form values.
    if (state === lastSectionSave.current) return;
    setName(state.companyName);
    setIndustry(state.industry);
    setUseRegional(state.useRegionalManagers);
    setUseBranchManagers(state.useBranchManagers);
    setBranches(state.branches);
    setOtherLabel(state.otherCapacityLabel);
    setPlannedCount(
      state.setupCompleted
        ? state.branches.length
        : (state.plannedBranchCount ?? Math.max(1, state.branches.length)),
    );
    // Returning through company/branch saves must not replace the local metric draft.
    if (previous.companyId !== state.companyId || previous.metrics !== state.metrics) {
      setMetrics(
        enableMetricGroups(state.metrics ?? defaultMetrics(state.industry || industries[0]!)),
      );
    }
  }, [state]);

  const handleStepSelect = (target: 1 | 2 | 3) => {
    if (saving) return;
    if (!readOnly && step === 2 && target === 1) {
      void saveStep2DraftOnly(true);
      return;
    }
    setSaveError("");
    setCompanySaved(false);
    setStep(target);
  };

  const clearCompanyFeedback = () => {
    setSaveError("");
    setCompanySaved(false);
  };

  const submitStep1 = async (event: FormEvent) => {
    event.preventDefault();
    if (editsDisabled) return;
    clearSaveNotice();
    const errs = validateCompanyStep1({ name, industry, branches: branchCountInput });
    if (!errs.branches && Number(branchCountInput) < plan.minimum) {
      errs.branches =
        "Bereits erfasste Standorte bleiben erhalten. Bitte geben Sie mindestens " +
        plan.minimum +
        " Standorte ein.";
    }
    setStep1Errors(errs);
    setSaveError("");
    setCompanySaved(false);
    if (Object.keys(errs).length > 0 || ((state.setupCompleted || useRegional) && plan.error))
      return;

    setSaving(true);
    try {
      const next = await saveCompanyStep1(state, {
        name: name.trim(),
        industry,
        plannedBranchCount: Number(branchCountInput.trim()),
        // A pending 'Ja' survives unrelated edits. Explicitly clearing previously
        // assigned regions still switches the feature off.
        useRegionalManagers: state.setupCompleted
          ? plan.regions.length > 0 || (useRegional && !state.regions?.length)
          : useRegional,
        organization: { branches: plan.branches, regions: plan.regions },
        useBranchManagers,
      });
      onStateChange(next);
      setBranches(next.branches);
      setPlannedCount(next.plannedBranchCount ?? next.branches.length);
      if (state.setupCompleted) {
        void queryClient.invalidateQueries({
          queryKey: ["comparison-settings"],
          predicate: (query) => query.queryKey[2] === state.companyId,
        });
        setCompanySaved(true);
        showSaved();
      } else {
        if (!state.industry && !next.metrics)
          setMetrics(enableMetricGroups(defaultMetrics(next.industry)));
        setStep(2);
      }
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : "Die Unternehmensdaten konnten nicht gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  };

  const updateBranch = (id: string, patch: Partial<CompanySetupBranch>) => {
    setBranchFeedback((previous) => (previous?.id === id ? null : previous));
    setBranches((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    setStep2Errors((prev) => {
      const { [id]: _removed, ...rest } = prev;
      return rest;
    });
    setCompanySaved(false);
    setSaveError("");
  };

  const saveBranchCard = async (branch: CompanySetupBranch) => {
    if (editsDisabled) return;
    clearSaveNotice();
    const issues = validateCompanyBranches([branch], state.industry, otherLabel);
    setStep2Errors((previous) => {
      const { [branch.id]: _branch, _label, ...rest } = previous;
      return { ...rest, ...issues };
    });
    if (Object.keys(issues).length) {
      setBranchFeedback({
        id: branch.id,
        error: true,
        text: "Bitte die markierten Angaben prüfen.",
      });
      return;
    }
    setSaving(true);
    let feedbackId = branch.id;
    setBranchFeedback({ id: branch.id, text: "Wird gespeichert …" });
    try {
      const saved = await saveCompanyBranch(state, branch);
      feedbackId = saved.id;
      const next = branches.map((item) => (item.id === branch.id ? saved : item));
      // Keep the new database ID even if the separate settings update needs a retry.
      setBranches(next);
      // A second new card can still be an unsaved draft. Don't count it as a new location.
      const planned = (state.plannedBranchCount ?? 0) + (addedCards.current.has(branch.id) ? 1 : 0);
      const savedCount = state.setupCompleted
        ? Math.max(next.filter((item) => item.persisted).length, Math.min(planned, plannedCount))
        : plannedCount;
      const setupRevision = await saveBranchSettings(state, savedCount, otherLabel);
      addedCards.current.delete(branch.id);
      refreshLocations();
      // Keep other edits local. A later plan removal must not submit them.
      const savedState = {
        ...state,
        setupRevision,
        hasSavedSetupRow: Boolean(setupRevision) || state.hasSavedSetupRow,
        branches: state.branches.some((item) => item.id === branch.id)
          ? state.branches.map((item) => (item.id === branch.id ? saved : item))
          : [...state.branches, saved],
        plannedBranchCount: savedCount,
        otherCapacityLabel: otherLabel.trim(),
      };
      lastSectionSave.current = savedState;
      onStateChange(savedState);
      setBranchFeedback(null);
      showSaved();
    } catch (error) {
      setBranchFeedback({
        id: feedbackId,
        error: true,
        text: error instanceof Error ? error.message : "Speichern fehlgeschlagen.",
      });
    } finally {
      setSaving(false);
    }
  };

  const addBranchCard = () => {
    const draft = { ...emptyBranch(), persisted: false };
    if (state.setupCompleted) addedCards.current.add(draft.id);
    const nextBranches: CompanySetupBranch[] = [...branches, draft];
    setBranches(nextBranches);
    setPlannedCount(nextBranches.length);
    setCompanySaved(false);
    setSaveError("");
  };

  const removeBranchCard = async (id: string) => {
    const target = branches.find((b) => b.id === id);
    if (editsDisabled || !target || target.persisted) return;
    clearSaveNotice();
    setSaveError("");
    setCompanySaved(false);
    setSaving(true);
    try {
      if (state.branches.some((branch) => branch.id === id)) {
        const saved = await removePlannedBranch(state, id);
        lastSectionSave.current = saved;
        onStateChange(saved);
        void queryClient.invalidateQueries({
          queryKey: ["comparison-settings"],
          predicate: (query) => query.queryKey[2] === state.companyId,
        });
        showSaved();
      }
      addedCards.current.delete(id);
      const remaining = branches.filter((branch) => branch.id !== id);
      setBranches(remaining);
      setPlannedCount(Math.min(plannedCount, remaining.length));
      setStep2Errors(({ [id]: _removed, ...rest }) => rest);
      setRemoveId(null);
    } catch (error) {
      setBranchFeedback({
        id,
        error: true,
        text: error instanceof Error ? error.message : "Entfernen fehlgeschlagen.",
      });
    } finally {
      setSaving(false);
    }
  };

  const saveStep2DraftOnly = async (goBackToStep1 = false) => {
    if (editsDisabled) return;
    clearSaveNotice();
    setSaving(true);
    setSaveError("");
    setCompanySaved(false);
    try {
      const next = await saveCompanyStep2Draft(
        state,
        branches,
        otherLabel,
        plannedCount,
        setBranches,
      );
      onStateChange(next);
      if (goBackToStep1) {
        setStep(1);
      } else {
        showSaved();
      }
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Der Entwurf konnte nicht gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  };

  const submitStep2 = async () => {
    if (editsDisabled || branches.length !== plannedCount) return;
    const found = validateCompanyBranches(branches, state.industry, otherLabel);
    setStep2Errors(found);
    setSaveError("");
    setCompanySaved(false);
    if (Object.keys(found).length > 0) {
      document
        .querySelector(".setup-field [aria-invalid=true]")
        ?.scrollIntoView?.({ block: "center" });
      return;
    }

    setSaving(true);
    try {
      const next = await saveCompanyStep2Complete(state, branches, otherLabel, setBranches);
      refreshLocations();
      onStateChange(next);
      setBranches(next.branches);
      setPlannedCount(next.branches.length);
      setStep(3);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Die Standorte konnten nicht gespeichert werden.",
      );
    } finally {
      setSaving(false);
    }
  };

  const setMetricItems = (fn: (items: CompanySetupMetricItem[]) => CompanySetupMetricItem[]) => {
    setMetrics((prev) => ({ ...prev, items: fn(prev.items) }));
    setStep3Error(null);
    setSaveError("");
  };

  const applyIndustryDefaults = () => {
    const defaults = defaultMetrics(state.industry);
    setMetrics((prev) => {
      // General supplies are independent of the industry. Keep any edits
      // made before the first save, including prices and disabled items.
      const preserved = prev.items.filter(
        (i) => i.group === "betriebsmittel" || i.custom || i.materialId || i.tariff || i.pastPrices,
      );
      const preservedKeys = new Set(preserved.map(materialKey));
      const freshDefaults = defaults.items.filter((i) => !preservedKeys.has(materialKey(i)));
      return {
        ...prev,
        industry: state.industry,
        items: uniqueMetricIds([...freshDefaults, ...preserved]),
      };
    });
  };

  const submitStep3 = async (section?: MetricSection) => {
    if (editsDisabled || submittingMetrics.current) return;
    clearSaveNotice();
    const itemGroup = section === "betriebsmittel" || section === "zusatz" ? section : undefined;
    const pending = section && !itemGroup ? [] : drafts.pendingItems(itemGroup);
    const showError = (message: string) => {
      if (section) setSectionFeedback({ section, status: "error", message });
      else setStep3Error(message);
    };
    setStep3Error(null);
    setSaveError("");
    setSectionFeedback(null);
    if (!pending) {
      showError("Bitte Artikel und Einheit vollständig angeben.");
      return;
    }
    const config = { ...metrics, items: [...metrics.items, ...pending] };

    submittingMetrics.current = true;
    setSaving(true);
    if (section) setSectionFeedback({ section, status: "saving" });
    try {
      const next = await saveCompanyStep3Complete(state, config, section);
      void queryClient.invalidateQueries({
        queryKey: ["comparison-settings"],
        predicate: (query) => query.queryKey[2] === state.companyId,
      });
      void queryClient.invalidateQueries({ queryKey: ["reading-sites"] });
      void queryClient.invalidateQueries({ queryKey: ["stock-advice", state.companyId] });
      void queryClient.invalidateQueries({
        queryKey: ["dashboard-priorities"],
        predicate: (query) => query.queryKey[2] === state.companyId,
      });
      if (section) {
        lastSectionSave.current = next;
        const saved = next.metrics;
        if (saved) setMetrics((prev) => withMetricSection(prev, saved, section));
        if (itemGroup) drafts.reset(itemGroup);
        setSectionFeedback(null);
      } else {
        drafts.reset();
        if (next.metrics) setMetrics(next.metrics);
      }
      onStateChange(next);
      if (!state.setupCompleted && !section) {
        onCompleted(next);
      } else {
        showSaved();
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Die Kennzahlen konnten nicht gespeichert werden.";
      showError(message);
    } finally {
      submittingMetrics.current = false;
      setSaving(false);
    }
  };

  const sectionSaveButton = (section: MetricSection) => {
    if (!state.setupCompleted) return null;
    const feedback = sectionFeedback?.section === section ? sectionFeedback : null;
    const title =
      section === "readingWeekday" ? "Wöchentlicher Ablesetag" : groupLabels[section].title;
    const label = feedback?.status === "saving" ? "Wird gespeichert …" : "Änderungen speichern";
    return (
      <>
        <Button
          type="button"
          variant="gold"
          className="ml-auto max-sm:w-full"
          disabled={editsDisabled}
          aria-label={label + " · " + title}
          onClick={() => void submitStep3(section)}
        >
          {label}
        </Button>
        {feedback?.status === "error" && (
          <span className="field-error basis-full text-right" role="alert">
            {feedback.message}
          </span>
        )}
      </>
    );
  };

  const processSteps = [
    { icon: Building2, title: "Unternehmen anlegen", text: "Grunddaten erfassen." },
    {
      icon: Store,
      title: isCleaning ? "Einsatzorte, Lager und Büros" : "Standorte erfassen",
      text: "Standorte und Vergleichsgrößen hinterlegen.",
    },
    {
      icon: ChartNoAxesColumnIncreasing,
      title: "Kennzahlen festlegen",
      text: "Verbrauchswerte bestimmen.",
    },
  ];

  const denominators = denominatorsFor(state.industry || industry, otherLabel);
  const branchCountMismatch = branches.length !== plannedCount;
  const industryChanged = Boolean(state.industry) && metrics.industry !== state.industry;

  return (
    <AppShell setup={!state.setupCompleted}>
      {state.setupCompleted ? (
        <SettingsHeader
          companyName={state.companyName}
          page={
            step === 1
              ? "Unternehmen bearbeiten"
              : step === 2
                ? isCleaning
                  ? "Einsatzorte, Lager und Büros verwalten"
                  : "Standorte verwalten"
                : "Kennzahlen festlegen"
          }
        />
      ) : (
        <>
          <div className="setup-top">
            <span className="prototype-label">
              <span />
              {state.companyName} · Unternehmensleitung
            </span>
            <div className="setup-top-actions">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={signingOut}
                onClick={onSignOut}
              >
                <LogOut size={15} aria-hidden="true" />
                {signingOut ? "Wird abgemeldet …" : "Abmelden"}
              </Button>
            </div>
          </div>
          <SetupProgress current={step} onSelectStep={handleStepSelect} />
        </>
      )}

      {step === 1 && (
        <div className={state.setupCompleted ? "company-edit" : "contents"}>
          {!state.setupCompleted && (
            <header className="welcome-heading">
              <BrandMonogram />
              <h1>Willkommen bei TheNumbersCheck</h1>
              <p>
                <span />
                Richten Sie Ihr Unternehmen in wenigen Schritten ein.
                <span />
              </p>
            </header>
          )}

          <form
            className="setup-form"
            onSubmit={submitStep1}
            noValidate
            onChange={clearCompanyFeedback}
            onClick={(event) => {
              if ((event.target as Element).closest("button[type=button]")) clearCompanyFeedback();
            }}
          >
            <div className="form-fields">
              <div className="form-row">
                <Building2 className="field-icon" />
                <label htmlFor="tnc-company">
                  Unternehmensname <span className="required">*</span>
                </label>
                <div className="field-control">
                  <input
                    id="tnc-company"
                    placeholder="z. B. FitLife Studios GmbH"
                    maxLength={120}
                    value={name}
                    disabled={editsDisabled}
                    onChange={(e) => {
                      setName(e.target.value);
                      setStep1Errors((p) => ({ ...p, name: "" }));
                    }}
                    aria-invalid={!!step1Errors.name}
                    aria-describedby={step1Errors.name ? "error-tnc-name" : undefined}
                  />
                  {step1Errors.name && (
                    <p id="error-tnc-name" className="field-error">
                      {step1Errors.name}
                    </p>
                  )}
                </div>
              </div>

              <div className="form-row">
                <Layers className="field-icon" />
                <label htmlFor="tnc-industry">
                  Branche
                  {!state.setupCompleted && (
                    <>
                      {" "}
                      /<br />
                      Unternehmensart
                    </>
                  )}{" "}
                  <span className="required">*</span>
                </label>
                <div className="field-control">
                  <select
                    id="tnc-industry"
                    value={industry}
                    disabled={editsDisabled}
                    onChange={(e) => {
                      setIndustry(e.target.value);
                      setStep1Errors((p) => ({ ...p, industry: "" }));
                    }}
                    aria-invalid={!!step1Errors.industry}
                  >
                    <option value="">Bitte auswählen</option>
                    {industries.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                  {step1Errors.industry && <p className="field-error">{step1Errors.industry}</p>}
                </div>
              </div>

              {state.setupCompleted ? (
                <>
                  <div className="form-row">
                    <MapPin className="field-icon" />
                    <label htmlFor="tnc-branches">
                      {industry === cleaningIndustry ? countLabel : "Anzahl der Standorte"}
                    </label>
                    <div className="field-control">
                      <CountControl
                        id="tnc-branches"
                        label={industry === cleaningIndustry ? countLabel : "Anzahl der Standorte"}
                        value={plan.branchInput}
                        min={plan.minimum}
                        max={plan.maximum}
                        disabled={editsDisabled}
                        onChange={plan.changeBranches}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="form-row">
                    <MapPin className="field-icon" />
                    <label htmlFor="tnc-branches">
                      {countLabel} <span className="required">*</span>
                    </label>
                    <div className="field-control">
                      <input
                        id="tnc-branches"
                        type="number"
                        min={plan.minimum}
                        step="1"
                        placeholder="z. B. 3"
                        value={branchCountInput}
                        disabled={editsDisabled}
                        onChange={(e) => {
                          plan.changeBranches(e.target.value);
                          setStep1Errors((p) => ({ ...p, branches: "" }));
                        }}
                        aria-invalid={!!step1Errors.branches}
                      />
                      {step1Errors.branches && (
                        <p className="field-error">{step1Errors.branches}</p>
                      )}
                    </div>
                  </div>

                  <div className="form-row">
                    <Users className="field-icon" />
                    <span className="field-label" id="tnc-regional-label">
                      Möchten Sie
                      <br />
                      Regionalleitungen einsetzen?
                    </span>
                    <div className="segmented" role="group" aria-labelledby="tnc-regional-label">
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={editsDisabled}
                        aria-pressed={useRegional}
                        className={useRegional ? "selected" : ""}
                        onClick={() => setUseRegional(true)}
                      >
                        {useRegional ? <Check /> : <span className="radio-dot" />}Ja
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={editsDisabled}
                        aria-pressed={!useRegional}
                        className={!useRegional ? "selected" : ""}
                        onClick={() => setUseRegional(false)}
                      >
                        {!useRegional ? <Check /> : <span className="radio-dot" />}Nein
                      </Button>
                    </div>
                  </div>
                </>
              )}

              {(state.setupCompleted || useRegional) && (
                <div className="form-row">
                  <Network className="field-icon" />
                  <label htmlFor="tnc-regions">Anzahl der Regionalleitungen</label>
                  <div className="field-control">
                    <CountControl
                      id="tnc-regions"
                      label="Anzahl der Regionalleitungen"
                      value={plan.regionInput}
                      min={0}
                      max={plan.branches.length}
                      disabled={editsDisabled}
                      onChange={plan.changeRegions}
                    />
                  </div>
                </div>
              )}

              <div className="form-row">
                <Users className="field-icon" />
                <span className="field-label" id="tnc-branchmgr-label">
                  {!state.setupCompleted && (
                    <>
                      Möchten Sie
                      <br />
                    </>
                  )}
                  Standortleitungen einsetzen?
                </span>
                <div className="segmented" role="group" aria-labelledby="tnc-branchmgr-label">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={editsDisabled}
                    aria-pressed={useBranchManagers}
                    className={useBranchManagers ? "selected" : ""}
                    onClick={() => setUseBranchManagers(true)}
                  >
                    {useBranchManagers ? <Check /> : <span className="radio-dot" />}Ja
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={editsDisabled}
                    aria-pressed={!useBranchManagers}
                    className={!useBranchManagers ? "selected" : ""}
                    onClick={() => setUseBranchManagers(false)}
                  >
                    {!useBranchManagers ? <Check /> : <span className="radio-dot" />}Nein
                  </Button>
                </div>
              </div>
            </div>

            {useRegional && !plan.regions.length && (
              <p className="setup-hint" role="status">
                <Info size={16} />
                Noch keine Region angelegt. Geben Sie die Anzahl der Regionalleitungen ein und
                ordnen Sie die Standorte zu. Dies ist auch später unter „Unternehmen bearbeiten“
                möglich.
                {state.setupCompleted && !state.regions?.length && (
                  <Button
                    type="button"
                    variant="link"
                    disabled={editsDisabled}
                    onClick={() => setUseRegional(false)}
                  >
                    Ohne Regionen fortfahren
                  </Button>
                )}
              </p>
            )}
            {(state.setupCompleted || useRegional) && (
              <CompanyRegionFields
                disabled={editsDisabled}
                plan={plan}
                onEdit={clearCompanyFeedback}
              />
            )}

            {saveError && (
              <p className="field-error" role="alert">
                {saveError}
              </p>
            )}

            {state.setupCompleted ? (
              <div className="org-save">
                <Button variant="gold" type="submit" disabled={editsDisabled} aria-busy={saving}>
                  {saving ? "Wird gespeichert …" : "Speichern"}
                </Button>
                {companySaved && state.branches.some((branch) => !branch.persisted) && (
                  <CompanyLink to="/filialen" className="underline">
                    Geplante Standorte bearbeiten
                  </CompanyLink>
                )}
              </div>
            ) : (
              <Button
                variant="gold"
                className="setup-submit"
                type="submit"
                disabled={editsDisabled}
              >
                {saving
                  ? "Wird gespeichert …"
                  : state.hasSavedSetupRow
                    ? "Speichern und weiter"
                    : "Einrichtung starten"}
                <ArrowRight />
              </Button>
            )}

            {!state.setupCompleted && (
              <div className="form-footnote">
                * Pflichtfelder · Ihre Angaben werden zentral für Ihr Unternehmen gespeichert.
              </div>
            )}
          </form>

          {state.setupCompleted ? (
            <CompanyOrganizationPreview plan={plan} branchManagers={useBranchManagers} />
          ) : (
            <div className="process-steps">
              {processSteps.map((ps, index) => (
                <div className="process-item" key={ps.title}>
                  <div className="process-card">
                    <div className="step-icon">
                      <ps.icon />
                    </div>
                    <h2>
                      <span>{index + 1}</span>
                      {ps.title}
                    </h2>
                    <p>{ps.text}</p>
                  </div>
                  {index < 2 && <ChevronRight className="step-arrow" />}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {step === 2 && (
        <>
          {state.setupCompleted ? (
            <h2 className="setup-heading border-l-2 border-gold pl-3 font-heading font-bold text-foreground [overflow-wrap:anywhere]">
              Branche <span className="mx-1 text-gold">·</span> {state.industry}
            </h2>
          ) : (
            <>
              <div className="page-heading setup-heading">
                <h1>{isCleaning ? "Einsatzorte, Lager und Büros erfassen" : "Standorte erfassen"}</h1>
                <p>
                  {state.companyName} · {state.industry}
                </p>
              </div>
              <p className="setup-hint">
                <Info size={16} />
                Bitte nur Gesamtzahlen eintragen – keine Angaben zu einzelnen Personen.
              </p>
            </>
          )}

          {branchCountMismatch && (
            <p className="setup-hint" role="alert">
              <Info size={16} />
              Sie haben {branches.length} Standorte erfasst, für das Unternehmen sind {plannedCount}{" "}
              angegeben. Entfernen Sie überzählige Entwürfe oder passen Sie die Standortanzahl in
              den Unternehmensdaten an.
            </p>
          )}

          {!state.setupCompleted && (state.useRegionalManagers || state.useBranchManagers) && (
            <p className="setup-hint">
              <Info size={16} />
              {state.useRegionalManagers && !state.regions?.length
                ? "Die Regionszuordnung ist noch offen. Legen Sie die Regionen unter „Unternehmen bearbeiten“ an."
                : "Leitungen können Sie nach der Einrichtung separat einladen."}
            </p>
          )}

          {isCleaning && (
            <p className="setup-hint">
              Legen Sie die Einsatzorte bei Ihrer Kundschaft an. Eigene Lager oder Büroräume können Sie
              bei Bedarf hinzufügen.
            </p>
          )}

          {state.industry === "Sonstige Branche" && (
            <div className="setup-card">
              <div className="setup-field">
                <label htmlFor="tnc-other-label">
                  Bezeichnung Ihrer Vergleichsgröße <span className="required">*</span>
                </label>
                <input
                  id="tnc-other-label"
                  placeholder="z. B. Arbeitsplätze"
                  value={otherLabel}
                  maxLength={40}
                  disabled={editsDisabled}
                  aria-invalid={!!step2Errors["_label"]}
                  onChange={(e) => {
                    setOtherLabel(e.target.value);
                    setStep2Errors(({ _label: _x, ...rest }) => rest);
                  }}
                />
                {step2Errors["_label"] && (
                  <p className="field-error">{step2Errors["_label"]["otherLabel"]}</p>
                )}
              </div>
            </div>
          )}

          <div className="setup-cards">
            {branches.map((branch, index) => {
              const err = step2Errors[branch.id] ?? {};
              const codes = postalOptions(branch.city);
              const postal = resolvedPostalCode(branch.city, branch.postalCode);
              const fid = (k: string) => `tnc-${branch.id}-${k}`;
              return (
                <article
                  className="setup-card"
                  key={branch.id}
                  aria-label={`Standort ${index + 1}`}
                >
                  <div className="setup-card-head flex-wrap">
                    <span className="branch-pin">
                      <MapPin />
                    </span>
                    <h2>Standort {index + 1}</h2>
                    {!branch.persisted && branches.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="remove-button"
                        disabled={editsDisabled}
                        onClick={() => setRemoveId(branch.id)}
                      >
                        <Trash2 />
                        Entfernen
                      </Button>
                    )}
                    <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
                      {branchFeedback?.id === branch.id && (
                        <span
                          role={branchFeedback.error ? "alert" : "status"}
                          className={
                            branchFeedback.error ? "field-error" : "text-sm text-muted-foreground"
                          }
                        >
                          {branchFeedback.text}
                        </span>
                      )}
                      <Button
                        type="button"
                        variant="gold"
                        className="max-sm:w-full"
                        disabled={editsDisabled}
                        onClick={() => void saveBranchCard(branch)}
                      >
                        Standort speichern
                      </Button>
                    </div>
                  </div>

                  {removeId === branch.id && !branch.persisted && (
                    <div className="confirm-box" role="alertdialog" aria-label="Standort entfernen">
                      <p>
                        „{branch.name || `Standort ${index + 1}`}“ mit allen Angaben entfernen?
                        {removedRegions.length === 1 &&
                          ` Damit entfällt auch die leere Region „${removedRegions[0]!.name}“.`}
                        {removedRegions.length > 1 &&
                          ` Damit entfallen auch diese leeren Regionen (${removedRegions.map((region) => region.name).join(", ")}).`}
                      </p>
                      <div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={editsDisabled}
                          onClick={() => setRemoveId(null)}
                        >
                          Abbrechen
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          disabled={editsDisabled}
                          onClick={() => void removeBranchCard(branch.id)}
                        >
                          Ja, entfernen
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="setup-grid">
                    {isCleaning && (
                      <fieldset className="cleaning-use">
                        <legend>Art des Standorts</legend>
                        <div>
                          {(["customer", "warehouse"] as const).map((kind) => (
                            <label key={kind}>
                              <input
                                type="radio"
                                name={fid("use")}
                                disabled={editsDisabled}
                                checked={cleaningSite(branch.cleaningSite).kind === kind}
                                onChange={() =>
                                  updateBranch(branch.id, { cleaningSite: cleaningSite({ kind }) })
                                }
                              />
                              {kind === "customer"
                                ? "Einsatzort bei der Kundschaft"
                                : "Eigenes Lager / eigene Büroräume"}
                            </label>
                          ))}
                        </div>
                        {branch.cleaningSite?.kind === "warehouse" ? (
                          <fieldset>
                            <legend>Welche Zähler möchten Sie hier ablesen?</legend>
                            <div>
                              {(["strom", "wasser"] as const).map((m) => (
                                <label key={m}>
                                  <input
                                    type="checkbox"
                                    disabled={editsDisabled}
                                    checked={branch.cleaningSite?.[m] === true}
                                    onChange={(ev) =>
                                      updateBranch(branch.id, {
                                        cleaningSite: {
                                          ...cleaningSite(branch.cleaningSite),
                                          [m]: ev.target.checked,
                                        },
                                      })
                                    }
                                  />
                                  {m === "strom" ? "Strom" : "Wasser"}
                                </label>
                              ))}
                            </div>
                          </fieldset>
                        ) : (
                          <p>
                            Hier planen Sie Einsätze. Für diesen Ort sind keine Ablesungen erforderlich.
                          </p>
                        )}
                      </fieldset>
                    )}
                    <WizardField
                      id={fid("name")}
                      label={
                        isCleaning
                          ? branch.cleaningSite?.kind === "warehouse"
                            ? "Name des Lagers oder Büros"
                            : "Name des Einsatzorts"
                          : "Standortname"
                      }
                      error={err["name"]}
                    >
                      <input
                        id={fid("name")}
                        placeholder={
                          isCleaning
                            ? branch.cleaningSite?.kind === "warehouse"
                              ? "z. B. Zentrallager oder Büro Thale"
                              : "z. B. Arztpraxis Innenstadt"
                            : "z. B. Standort Innenstadt"
                        }
                        maxLength={80}
                        value={branch.name}
                        readOnly={branch.persisted}
                        disabled={editsDisabled || branch.persisted}
                        aria-invalid={!!err["name"]}
                        onChange={(ev) => updateBranch(branch.id, { name: ev.target.value })}
                      />
                    </WizardField>

                    <WizardField id={fid("city")} label="Ort" error={err["city"]}>
                      <input
                        id={fid("city")}
                        placeholder="z. B. Magdeburg"
                        maxLength={80}
                        value={branch.city}
                        disabled={editsDisabled}
                        aria-invalid={!!err["city"]}
                        onChange={(ev) =>
                          updateBranch(branch.id, { city: ev.target.value, postalCode: "" })
                        }
                      />
                    </WizardField>

                    <WizardField
                      id={fid("postal")}
                      label="PLZ"
                      optional={codes.length === 0}
                      error={err["postal"]}
                    >
                      {codes.length > 1 ? (
                        <Select
                          value={postal}
                          disabled={editsDisabled}
                          onValueChange={(postalCode) => updateBranch(branch.id, { postalCode })}
                        >
                          <SelectTrigger
                            id={fid("postal")}
                            aria-label="PLZ"
                            aria-invalid={!!err["postal"]}
                            className="branch-select-trigger"
                          >
                            <SelectValue placeholder="PLZ auswählen" />
                          </SelectTrigger>
                          <SelectContent className="branch-select-menu" align="start">
                            {codes.map((code) => (
                              <SelectItem key={code} value={code}>
                                {code}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <input
                          id={fid("postal")}
                          aria-invalid={!!err["postal"]}
                          inputMode="numeric"
                          maxLength={5}
                          value={codes.length === 1 ? postal : (branch.postalCode ?? "")}
                          readOnly={codes.length === 1}
                          disabled={editsDisabled}
                          onChange={(ev) =>
                            updateBranch(branch.id, {
                              postalCode: ev.target.value.replace(/\D/g, ""),
                            })
                          }
                        />
                      )}
                    </WizardField>

                    <WizardField
                      id={fid("area")}
                      label={
                        isCleaning && branch.cleaningSite?.kind !== "warehouse"
                          ? "Fläche in m² (Einsatzort)"
                          : "Fläche in m²"
                      }
                      optional={isCleaning && branch.cleaningSite?.kind !== "warehouse"}
                      error={err["area"]}
                    >
                      <input
                        id={fid("area")}
                        inputMode="decimal"
                        placeholder="z. B. 450"
                        value={branch.area}
                        disabled={editsDisabled}
                        aria-invalid={!!err["area"]}
                        onChange={(ev) => updateBranch(branch.id, { area: ev.target.value })}
                      />
                    </WizardField>

                    {!isCleaning &&
                      denominators.map((d) => (
                        <WizardField
                          key={d.key}
                          id={fid(d.key)}
                          label={d.label}
                          optional={d.optional}
                          error={err[d.key]}
                        >
                          <input
                            id={fid(d.key)}
                            inputMode="numeric"
                            placeholder="z. B. 120"
                            value={branch.counts[d.key] ?? ""}
                            disabled={editsDisabled}
                            aria-invalid={!!err[d.key]}
                            onChange={(ev) =>
                              updateBranch(branch.id, {
                                counts: { ...branch.counts, [d.key]: ev.target.value },
                              })
                            }
                          />
                        </WizardField>
                      ))}
                  </div>
                </article>
              );
            })}
          </div>

          <div className={state.setupCompleted ? "mt-6 flex justify-center" : undefined}>
            <Button
              type="button"
              variant={state.setupCompleted ? "gold" : "outline"}
              className={state.setupCompleted ? "max-w-full" : "add-button"}
              disabled={editsDisabled}
              onClick={addBranchCard}
            >
              <Plus aria-hidden="true" />
              {isCleaning ? "Standort hinzufügen" : "Weiteren Standort hinzufügen"}
            </Button>
          </div>

          {Object.keys(step2Errors).length > 0 && (
            <p className="field-error" role="alert">
              Bitte prüfen Sie die markierten Angaben.
            </p>
          )}
          {saveError && (
            <p className="field-error" role="alert">
              {saveError}
            </p>
          )}

          {!state.setupCompleted && (
            <div className="setup-actions">
              <Button
                type="button"
                variant="outline"
                disabled={saving}
                onClick={() => handleStepSelect(1)}
              >
                <ArrowLeft />
                Zurück
              </Button>
              <Button
                type="button"
                variant="gold"
                disabled={editsDisabled}
                onClick={() => void saveStep2DraftOnly(false)}
              >
                {saving ? "Wird gespeichert …" : "Entwurf speichern"}
              </Button>
              <Button
                type="button"
                variant="gold"
                className="setup-submit"
                disabled={editsDisabled || branchCountMismatch}
                onClick={() => void submitStep2()}
              >
                {saving ? "Wird gespeichert …" : "Weiter: Kennzahlen festlegen"}
                <ArrowRight />
              </Button>
            </div>
          )}

          <p className="form-footnote">
            Ihre Standortangaben werden zentral für Ihr Unternehmen gespeichert.
          </p>
        </>
      )}

      {step === 3 && (
        <>
          <div className="page-heading setup-heading">
            {!state.setupCompleted && <h1>Kennzahlen festlegen</h1>}
            <p>
              {readOnly
                ? `Artikel, Einheiten${showRates ? ", Preise und Personalkosten" : " und Preise"} des Unternehmens.`
                : "Legen Sie Artikel, Einheiten, Preise und Personalkosten fest."}{" "}
              Abgeschlossene Monate bleiben unverändert.
            </p>
          </div>

          {industryChanged && (
            <p className="setup-hint">
              <Info size={16} />
              Ihre Branche wurde geändert.{" "}
              <Button
                type="button"
                variant="link"
                className="inline-link"
                disabled={editsDisabled}
                onClick={applyIndustryDefaults}
              >
                Vorschläge für {state.industry} übernehmen
              </Button>
            </p>
          )}

          <div className="metric-groups">
            {isCleaning && (
              <p className="setup-hint">
                Für eigene Lager und Büroräume können Sie Strom und Wasser einzeln einschalten.{" "}
                <Button
                  variant="link"
                  type="button"
                  disabled={editsDisabled}
                  onClick={() => setStep(2)}
                >
                  Einsatzorte, Lager und Büros verwalten
                </Button>
              </p>
            )}
            {(!isCleaning || warehouses.length > 0) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label htmlFor="reading-weekday" className="font-semibold">
                  Wöchentlicher Ablesetag
                </label>
                <Select
                  disabled={editsDisabled}
                  value={String(metrics.readingWeekday ?? 1)}
                  onValueChange={(value) => {
                    setSectionFeedback(null);
                    setMetrics((prev) => ({ ...prev, readingWeekday: Number(value) }));
                  }}
                >
                  <SelectTrigger id="reading-weekday" className="branch-select-trigger">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="branch-select-menu" align="start">
                    {[
                      "Montag",
                      "Dienstag",
                      "Mittwoch",
                      "Donnerstag",
                      "Freitag",
                      "Samstag",
                      "Sonntag",
                    ].map((day, i) => (
                      <SelectItem key={day} value={String(i + 1)}>
                        {day}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span className="text-sm">
                  {isCleaning
                    ? "Gilt für aktivierte Zähler und Bestände in Ihren Lagern und Büroräumen."
                    : "Gilt für Zähler und Bestände an allen Standorten."}
                </span>
                {sectionSaveButton("readingWeekday")}
              </div>
            )}
            {showRates && (
              <StaffSection
                key={state.companyId}
                companyId={state.companyId}
                setup
                onEditingChange={setEditingPerson}
              />
            )}
            {(Object.keys(groupLabels) as MetricGroup[]).map((g) => {
              if (
                isCleaning &&
                (g === "strom" || g === "wasser") &&
                !warehouses.some((b) => b.cleaningSite?.[g])
              )
                return null;
              const Icon = metricIcons[g];
              const on = metrics.groups[g];
              const list = metrics.items.filter((i) => i.group === g);
              return (
                <section
                  key={g}
                  className={`setup-card metric-group ${on ? "on" : ""}`}
                  onChangeCapture={() => {
                    if (sectionFeedback?.section === g) setSectionFeedback(null);
                  }}
                >
                  <div className="setup-card-head flex-wrap">
                    <span className="branch-pin">
                      <Icon />
                    </span>
                    <div className="min-w-[min(12rem,calc(100%-56px))] [overflow-wrap:anywhere]">
                      <h2>{groupLabels[g].title}</h2>
                      <p>{groupLabels[g].text}</p>
                    </div>
                    {sectionSaveButton(g)}
                  </div>

                  {(g === "strom" || g === "wasser") && (
                    <UtilityPriceFields
                      utility={g}
                      prices={metrics.prices}
                      branches={
                        isCleaning
                          ? warehouses.filter((b) => b.cleaningSite?.[g])
                          : branches.filter((b) => b.persisted)
                      }
                      disabled={editsDisabled}
                      onChange={(prices) => setMetrics((prev) => ({ ...prev, prices }))}
                    />
                  )}
                  {(g === "betriebsmittel" || g === "zusatz") && (
                    <div className="metric-items">
                      {list.length === 0 && (
                        <p className="muted">Noch keine Artikel – fügen Sie unten einen hinzu.</p>
                      )}
                      {list.map((i) => {
                        const locked = Boolean(i.materialId);
                        return (
                          <div key={i.id} className="metric-item">
                            <input
                              type="checkbox"
                              aria-label={`${i.name} erfassen`}
                              checked={i.active}
                              disabled={editsDisabled}
                              onChange={() =>
                                setMetricItems((items) =>
                                  items.map((x) =>
                                    x.id === i.id ? { ...x, active: !x.active } : x,
                                  ),
                                )
                              }
                            />
                            <span>{i.name}</span>
                            <MetricUnitEditor
                              item={i}
                              disabled={editsDisabled}
                              onChange={(unit) =>
                                setMetricItems((items) =>
                                  items.map((x) =>
                                    x.id === i.id ? changeMaterialUnit(x, unit) : x,
                                  ),
                                )
                              }
                            />
                            {i.custom && !locked && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                disabled={editsDisabled}
                                aria-label={`${i.name} entfernen`}
                                onClick={() =>
                                  setMetricItems((items) => items.filter((x) => x.id !== i.id))
                                }
                              >
                                <Trash2 />
                              </Button>
                            )}
                            {i.active && i.unit.trim() && (
                              <MaterialPriceFields
                                item={i}
                                disabled={editsDisabled}
                                branches={
                                  isCleaning ? warehouses : branches.filter((b) => b.persisted)
                                }
                                update={(tariff) =>
                                  setMetricItems((items) =>
                                    items.map((item) =>
                                      item.id === i.id ? { ...item, tariff } : item,
                                    ),
                                  )
                                }
                              />
                            )}
                          </div>
                        );
                      })}
                      <MetricItemEditor
                        {...drafts.editor(g)}
                        disabled={editsDisabled}
                        onAdd={(itemName, unit) =>
                          setMetricItems((items) => [...items, customItem(g, itemName, unit)])
                        }
                      />
                    </div>
                  )}
                </section>
              );
            })}
          </div>

          <p className="setup-hint">
            <Info size={16} />
            Sie legen für jeden Artikel die Einheit fest, zum Beispiel Rollen, Flaschen oder
            Kartons. Frühere Zählungen behalten ihre Einheit. Bei einem Wechsel gilt der Preis der
            gewählten Einheit.
          </p>

          {step3Error && (
            <p className="field-error" role="alert">
              {step3Error}
            </p>
          )}
          {saveError && (
            <p className="field-error" role="alert">
              {saveError}
            </p>
          )}

          {editingPerson && (
            <p className="setup-hint">
              Bitte speichern Sie zuerst die Person oder schließen Sie die Eingabe mit „Abbrechen“.
            </p>
          )}
          <div className="setup-actions">
            <Button
              type="button"
              variant="outline"
              disabled={saving || editingPerson}
              onClick={() => setStep(2)}
            >
              <ArrowLeft />
              Zurück
            </Button>
            <Button
              type="button"
              variant="gold"
              className="setup-submit"
              disabled={editsDisabled || editingPerson}
              onClick={() => void submitStep3()}
            >
              {saving && sectionFeedback?.status !== "saving"
                ? "Wird gespeichert …"
                : state.setupCompleted
                  ? "Alle Änderungen speichern"
                  : "Einrichtung abschließen"}
              <Check />
            </Button>
          </div>

          <p className="form-footnote">
            Ihre Kennzahlen werden zentral für Ihr Unternehmen gespeichert.
          </p>
        </>
      )}
    </AppShell>
  );
}

function WizardField({
  id,
  label,
  error,
  optional,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  optional?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <div className="setup-field">
      <label htmlFor={id}>
        {label}
        {!optional && <span className="required"> *</span>}
      </label>
      {children}
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}