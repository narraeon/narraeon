import {
  builtinOrchestrationKeys,
  builtinOrchestrationTemplates,
  isBuiltinOrchestrationKey,
} from "../shared/builtin-orchestration-templates.ts";
import {
  packageOrchestrationPath,
  readPackageOrchestrationRecommendation,
} from "../shared/package-orchestration.ts";
import { ObjectPreferencesPanel } from "./ObjectPreferencesPanel.tsx";
import { objectPreferenceIssues } from "./objectPreferenceIssues.ts";
import { useObjectPreferences } from "./useObjectPreferences.ts";
import { SillyTavernContentImport } from "./SillyTavernContentImport.tsx";
import type { ProtagonistTemplate } from "../protocol/protagonistTemplates.ts";
import {
  WorldBackupExportButton,
  WorldBackupImportButton,
} from "./WorldArchiveControls.tsx";
import { PackageScriptPermissionControl } from "./PackageScriptPermissionControl.tsx";
import {
  MediaWorkspaceProvider,
  MediaGalleryButton,
} from "./MediaWorkspace.tsx";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { maxPortableContentArchiveBytes } from "../protocol/contentTree.ts";
import type { SampleContentPackageId } from "../protocol/sampleContentPackages.ts";
import type { Gameplay, ResolutionScheme } from "../protocol/gameplay.ts";
import type { ModelConnectionLibraryView } from "../protocol/modelConnections.ts";
import {
  defaultAppReadingPreferences,
  type AppLocale,
  type AppPreferences,
} from "../protocol/appPreferences.ts";
import type { V1SettingImprovementOverview } from "../protocol/v1.ts";
import { RuntimeRequestError, type RuntimeClient } from "./runtimeClient.ts";
import { createClientId } from "./ClientId.ts";
import { useReadTarget } from "./useReadTarget.ts";
import { SyncNotice } from "./SyncNotice.tsx";
import {
  failureFeedbackTone,
  hasUnconfirmedOutcome,
  readAfterCommit,
} from "./RequestOutcome.ts";
import { compareWorldActivity } from "../shared/world-activity-order.ts";
import { saveFile } from "./androidBridge.ts";
import {
  saveProtagonistCustomization,
  type ProtagonistCustomization,
} from "./ProtagonistCustomization.ts";
import { WorldCreation, type CreatedWorldReceipt } from "./WorldCreation.ts";
import { setWebLocale, uiText } from "./i18n.ts";
import { WorkspaceHeader, type WorkspaceScreen } from "./WorkspaceHeader.tsx";
import { CreateContentPackageDialog } from "./CreateContentPackageDialog.tsx";
import { CreateWorldScreen } from "./CreateWorldScreen.tsx";
import {
  DismissibleNotice,
  type FeedbackMessage,
  type FeedbackTone,
} from "./DismissibleNotice.tsx";
import {
  ConfirmationDialog,
  type ConfirmationRequest,
} from "./ConfirmationDialog.tsx";
import {
  HomeScreen,
  type HomeWorld,
  type HomeContentPackage,
} from "./HomeScreen.tsx";
import { ImageConnectionScreen } from "./ImageConnectionScreen.tsx";
import { ModelConnectionScreen } from "./ModelConnectionScreen.tsx";
import { PlayPresetScreen } from "./PlayPresetScreen.tsx";
import type { OrchestrationSurface } from "../protocol/orchestrationSession.ts";
import type { PromptRoleOrderTarget } from "../protocol/promptRoleOrder.ts";
import { PromptPreviewScreen } from "./PromptPreviewScreen.tsx";
import { SettingImprovementPanel } from "./SettingImprovementPanel.tsx";
import {
  authoringConversationActions,
  useAuthoringWorkspace,
} from "./useAuthoringWorkspace.ts";
import { WorldPage } from "./WorldPage.tsx";
import {
  readOrchestrationAiWorkbench,
  saveOrchestrationAiWorkbench,
  type OrchestrationAiWorkbenchDraft,
} from "./orchestration-ai-workbench.ts";
import {
  idleWorkspaceNavigation,
  parseWorkspaceHash,
  readBrowserWorkspaceEntry,
  returnToBrowserWorkspaceEntry,
  sameBrowserWorkspaceEntry,
  workspaceHash,
  writeBrowserWorkspaceEntry,
  type BrowserWorkspaceEntry,
  type CreationSelection,
  type WorkspaceLocation,
  type WorkspaceNavigationProtection,
} from "./WorkspaceLocation.ts";

interface Workspace {
  scope?: "orchestration";
  preferences: AppPreferences;
  contentPackages: HomeContentPackage[];
  playPresets: PlayPresetLibrary;
  worlds: HomeWorld[];
  storageNotices: { surface: string; message: string }[];
  model: ModelConnectionLibraryView;
}

interface PlayPresetLibrary {
  schemaVersion: 2;
  presets: {
    id: string;
    name: string;
    revision: string;
    files: Record<string, string>;
    validation: { status: "valid" } | { status: "invalid"; message: string };
  }[];
}

type Screen = WorkspaceScreen;
type WorkspaceReadScope = "full" | "orchestration";
type LeaveIntent =
  | { kind: "browser"; entry: BrowserWorkspaceEntry }
  | { kind: "program"; navigate: () => void };

interface ModelSettingsVisit {
  origin: BrowserWorkspaceEntry;
  settings: BrowserWorkspaceEntry;
  world?: true;
  orchestration?: true;
}

export function App({ client }: { client: RuntimeClient }): React.JSX.Element {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const workspaceReceiptVersion = useRef(0);
  const workspaceReadScope = useRef<WorkspaceReadScope>("full");
  const workspaceHasInstances = useRef(false);
  const currentWorkspace = useEffectEvent(() => workspace);

  const [location, setLocation] = useState<WorkspaceLocation>({
    screen: "home",
  });
  const { screen } = location;
  const worldId = location.screen === "world" ? location.worldId : "";
  const selectedPresetId =
    location.screen === "plays" ? (location.presetId ?? "") : "";
  const lastEditedPresetId = useRef("");
  const locationRef = useRef<WorkspaceLocation>(location);
  useEffect(() => {
    if (selectedPresetId) lastEditedPresetId.current = selectedPresetId;
  }, [selectedPresetId]);
  const browserEntry = useRef<BrowserWorkspaceEntry | null>(null);
  const leaveIntent = useRef<LeaveIntent | null>(null);
  const [leaveConfirmation, setLeaveConfirmation] =
    useState<ConfirmationRequest<null> | null>(null);
  const [promptOrderNavigation, setPromptOrderNavigation] = useState<{
    id: string;
    surface: OrchestrationSurface;
    target: PromptRoleOrderTarget | undefined;
  } | null>(null);
  const [orchestrationAiEditing, setOrchestrationAiEditing] =
    useState<OrchestrationAiWorkbenchDraft | null>(
      readOrchestrationAiWorkbench,
    );
  useEffect(() => {
    saveOrchestrationAiWorkbench(orchestrationAiEditing);
  }, [orchestrationAiEditing]);
  const [presetPageVersion, setPresetPageVersion] = useState(0);
  const presetPageInstanceRef = useRef(0);
  const [creationPackageId, setCreationPackageId] = useState("");
  const selected =
    location.screen === "content" ? location.packageId : creationPackageId;
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const modelSettingsVisit = useRef<ModelSettingsVisit | null>(null);
  const [confirmedModelVisit, setConfirmedModelVisit] =
    useState<ModelSettingsVisit | null>(null);
  const [creatingWorld, setCreatingWorld] = useState(false);
  const creatingWorldRef = useRef(false);
  const [deletingPackage, setDeletingPackage] = useState(false);
  const deletingPackageRef = useRef(false);
  const renamingPackageRef = useRef(false);
  const copyingPackageRef = useRef(false);
  const packageCopyAttempt = useRef<{
    origin: WorkspaceLocation;
    packageId: string;
    operationId: string;
  } | null>(null);
  const [creationSyncFailed, setCreationSyncFailed] = useState(false);
  const [creationSyncError, setCreationSyncError] = useState<unknown>();
  const [worldCreation] = useState(
    () =>
      new WorldCreation((failed, error) => {
        setCreationSyncFailed(failed);
        setCreationSyncError(failed ? error : undefined);
      }),
  );
  const [packageDialogOpen, setPackageDialogOpen] = useState(false);
  const packageDialogOpener = useRef<HTMLElement>(null);
  const focusCreatedPage = useRef(false);
  const focusCreatedPageTitle = useCallback(
    (title: HTMLHeadingElement | null) => {
      if (title === null || !focusCreatedPage.current) return;
      focusCreatedPage.current = false;
      title.focus();
    },
    [],
  );
  const [creatingPackage, setCreatingPackage] = useState(false);
  const [childNavigation, setChildNavigation] =
    useState<WorkspaceNavigationProtection>(idleWorkspaceNavigation);
  const [playPresetNavigation, setPlayPresetNavigation] =
    useState<WorkspaceNavigationProtection>(idleWorkspaceNavigation);
  const [pendingModelAction, setPendingModelAction] = useState<string | null>(
    null,
  );
  const [modelDraftDirty, setModelDraftDirty] = useState(false);
  const [promptPreviewPlayPreset, setPromptPreviewPlayPreset] = useState<{
    presetId: string;
    revision: string;
  } | null>(null);
  const [importArchive, setImportArchive] = useState<File | null>(null);
  const [importPending, setImportPending] = useState(false);
  const [samplePending, setSamplePending] = useState(false);
  const samplePendingRef = useRef(false);
  const [archivePending, setArchivePending] = useState(false);
  const {
    workspace: authoringWorkspace,
    state: authoring,
    conversation,
  } = useAuthoringWorkspace(client, "setting", selected, screen === "content");
  const filesDirty = screen === "content" && authoring.dirty;
  const files = authoring.files;
  const packageDetail = authoring.target?.packageDetail ?? null;
  const [playReader, setPlayReader] = useState<HTMLElement | null>(null);
  const [workspaceRoot, setWorkspaceRoot] = useState<HTMLDivElement | null>(
    null,
  );
  const [newProtagonist, setNewProtagonist] = useState<{
    worldId: string;
    customization: ProtagonistCustomization;
  } | null>(null);
  const clearNewProtagonist = useCallback(() => setNewProtagonist(null), []);
  const [notice, saveNotice] = useState<FeedbackMessage | null>({
    text: uiText("正在读取工作区…"),
    tone: "info",
  });
  const setNotice = useCallback((text: string, tone: FeedbackTone = "info") => {
    saveNotice(text ? { text, tone } : null);
  }, []);
  const [playerViewPermissionRevision, setPlayerViewPermissionRevision] =
    useState(0);
  const [modelNotice, setModelNotice] = useState<FeedbackMessage | null>(null);
  const [localeSaving, setLocaleSaving] = useState(false);
  const [localeRejection, setLocaleRejection] = useState<string | null>(null);
  const filesDirtyRef = useRef(filesDirty);
  filesDirtyRef.current = filesDirty;
  const packageOpenRequest = useRef(0);
  const navigationProtection = useRef(idleWorkspaceNavigation);
  const navigationDirty =
    filesDirty ||
    playPresetNavigation.dirty ||
    modelDraftDirty ||
    childNavigation.dirty;
  const navigationBusy =
    (screen === "content" && authoring.view?.runStatus === "running") ||
    importPending ||
    archivePending ||
    samplePending ||
    creatingWorld ||
    deletingPackage ||
    creatingPackage ||
    playPresetNavigation.busy ||
    (modelDraftDirty && pendingModelAction !== null) ||
    childNavigation.busy;
  const navigationLocked = navigationDirty || navigationBusy;
  navigationProtection.current = {
    dirty: navigationDirty,
    busy: navigationBusy,
  };

  function switchLocation(
    next: WorkspaceLocation,
    mode?: "replace",
    {
      creation,
      modelSetup,
    }: {
      creation?: CreationSelection;
      modelSetup?: Omit<ModelSettingsVisit, "settings">;
    } = {},
  ): void {
    const previous = locationRef.current;
    const hash = workspaceHash(next);
    const entry = readBrowserWorkspaceEntry();
    const modelVisit = modelSettingsVisit.current;
    if (
      modelVisit !== null &&
      (next.screen !== "model" ||
        !sameBrowserWorkspaceEntry(modelVisit.settings, entry))
    )
      modelSettingsVisit.current = null;
    packageOpenRequest.current += 1;
    if (previous.screen !== next.screen) presetPageInstanceRef.current += 1;
    if (next.screen !== "plays") setPromptOrderNavigation(null);
    if (workspaceHash(previous) !== hash) {
      setNotice("");
      worldCreation.clear();
      authoringWorkspace.close();
    }
    locationRef.current = next;
    if (next.screen === "content") setCreationPackageId(next.packageId);
    const creationSelection =
      next.screen === "create"
        ? (creation ?? { packageId: selected, templateId: "" })
        : undefined;
    if (creationSelection !== undefined) {
      setCreationPackageId(creationSelection.packageId);
      setSelectedTemplateId(creationSelection.templateId);
    }
    setLocation(next);
    const replace = mode === "replace" || previous.screen === next.screen;
    const position = entry.position ?? browserEntry.current?.position ?? 0;
    browserEntry.current = writeBrowserWorkspaceEntry(
      hash,
      replace ? "replace" : "push",
      replace ? position : position + 1,
      creationSelection,
    );
    if (modelSetup !== undefined)
      modelSettingsVisit.current = {
        ...modelSetup,
        settings: browserEntry.current,
      };
    workspaceTargetForEntry(browserEntry.current);
  }

  function cancelBrowserNavigation(destination: BrowserWorkspaceEntry): void {
    const original = browserEntry.current;
    if (original === null) return;
    workspaceTargetForEntry(original);
    if (!returnToBrowserWorkspaceEntry(original, destination))
      setNotice(
        uiText("浏览器无法恢复旧历史地址，当前页面的修改仍在。"),
        "warning",
      );
  }

  function askToLeave(intent: LeaveIntent): void {
    leaveIntent.current = intent;
    const opener = document.activeElement;
    setLeaveConfirmation(
      (current) =>
        current ?? {
          action: null,
          message: uiText("此页有未保存的修改。要放弃修改并离开吗？"),
          confirmLabel: uiText("放弃并离开"),
          opener: opener instanceof HTMLElement ? opener : null,
        },
    );
  }

  function clearLeave(): void {
    leaveIntent.current = null;
    setLeaveConfirmation(null);
  }

  function blockBrowserNavigation(entry: BrowserWorkspaceEntry): boolean {
    if (navigationProtection.current.busy || creatingWorldRef.current) {
      clearLeave();
      setNotice(
        uiText("当前操作仍在进行，请等它结束后再切换页面。"),
        "warning",
      );
      cancelBrowserNavigation(entry);
      return true;
    }
    if (navigationProtection.current.dirty) {
      askToLeave({ kind: "browser", entry });
      return true;
    }
    return false;
  }

  function restoreAddress(
    next: Workspace,
    {
      entry,
      discard = false,
    }: { entry?: BrowserWorkspaceEntry; discard?: boolean } = {},
  ): void {
    const target = parseWorkspaceHash(entry?.hash ?? window.location.hash);
    let failure = "";
    if (target === null) failure = uiText("找不到该页面。");
    else if (
      target.screen === "world" &&
      !next.worlds.some(({ worldId }) => worldId === target.worldId)
    )
      failure = uiText("找不到该世界。");
    else if (
      target.screen === "content" &&
      !next.contentPackages.some(({ localId }) => localId === target.packageId)
    )
      failure = uiText("找不到该内容包。");
    else if (
      target.screen === "plays" &&
      target.presetId !== undefined &&
      !next.playPresets.presets.some(({ id }) => id === target.presetId)
    )
      failure = uiText("找不到该玩法。");
    if (failure || target === null) {
      switchLocation({ screen: "home" }, "replace");
      setNotice(failure, "warning");
    } else if (target.screen === "content" && !discard) {
      void openPackage(target.packageId, "replace", entry);
    } else if (target.screen === "plays") {
      const current = locationRef.current;
      if (current.screen === "plays" && current.presetId !== target.presetId) {
        presetPageInstanceRef.current += 1;
        setPresetPageVersion((version) => version + 1);
      }
      switchLocation(target, "replace");
    } else if (target.screen === "preview" && !next.model.configured) {
      switchLocation({ screen: "model" }, "replace");
      setNotice(uiText("请先保存并启用一份模型配置。"), "warning");
    } else if (target.screen === "create") {
      const saved = (entry ?? readBrowserWorkspaceEntry()).creationSelection;
      const packageId = saved?.packageId ?? selected;
      const exists = next.contentPackages.some(
        ({ localId }) => localId === packageId,
      );
      switchLocation(target, "replace", {
        creation: {
          packageId: exists
            ? packageId
            : saved === undefined
              ? (next.contentPackages[0]?.localId ?? "")
              : "",
          templateId: saved?.templateId ?? "",
        },
      });
      if (saved?.packageId && !exists)
        setNotice(uiText("找不到该内容包。"), "warning");
    } else {
      if (target.screen === "preview") setPromptPreviewPlayPreset(null);
      switchLocation(target, "replace");
    }
  }

  const restoreInitialAddress = useEffectEvent((next: Workspace) => {
    restoreAddress(next);
  });
  const restoreBrowserAddress = useEffectEvent(
    (entry: BrowserWorkspaceEntry, refreshSameEntry = false) => {
      const version = ++packageOpenRequest.current;
      const original = browserEntry.current;
      if (original !== null && sameBrowserWorkspaceEntry(entry, original)) {
        browserEntry.current = entry;
        if (leaveIntent.current?.kind === "browser") clearLeave();
        if (
          !refreshSameEntry ||
          navigationProtection.current.busy ||
          navigationProtection.current.dirty
        )
          return;
      } else if (blockBrowserNavigation(entry)) {
        return;
      }
      // Recheck local identities: another tab may have deleted the target.
      const receiptVersion = workspaceReceiptVersion.current;
      const target = workspaceTargetForEntry(entry);
      void target.read().then((next) => {
        if (
          version !== packageOpenRequest.current ||
          !sameBrowserWorkspaceEntry(entry, readBrowserWorkspaceEntry())
        )
          return;
        if (
          (original === null || !sameBrowserWorkspaceEntry(entry, original)) &&
          blockBrowserNavigation(entry)
        )
          return;
        const latest =
          next ??
          (receiptVersion !== workspaceReceiptVersion.current
            ? currentWorkspace()
            : null);
        if (latest !== null) restoreAddress(latest, { entry });
        else cancelBrowserNavigation(entry);
      });
    },
  );

  useEffect(() => {
    let lastPop: BrowserWorkspaceEntry | null = null;
    const onPopState = (event: PopStateEvent) => {
      let entry = readBrowserWorkspaceEntry();
      if (entry.position === undefined) {
        const previous = browserEntry.current;
        // A growing stack identifies a new hash entry. Never guess the direction
        // of travel to an unmarked legacy entry without a browser-provided key.
        if (
          previous?.position !== undefined &&
          (!event.isTrusted || entry.historyLength > previous.historyLength)
        )
          entry = writeBrowserWorkspaceEntry(
            entry.hash,
            "replace",
            previous.position + (event.isTrusted ? 1 : 0),
            entry.creationSelection,
          );
      }
      lastPop = entry;
      restoreBrowserAddress(entry, !event.isTrusted);
    };
    const onHashChange = (event: HashChangeEvent) => {
      const entry = readBrowserWorkspaceEntry();
      if (new URL(event.newURL).hash !== entry.hash) return;
      if (lastPop === null || !sameBrowserWorkspaceEntry(lastPop, entry))
        restoreBrowserAddress(entry);
    };
    window.addEventListener("popstate", onPopState);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      window.removeEventListener("popstate", onPopState);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, []);

  // Editors report their draft state in layout effects, so the browser
  // guard is installed before the input event finishes.
  useLayoutEffect(() => {
    if (!navigationDirty) return;
    function onBeforeUnload(event: BeforeUnloadEvent): void {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [navigationDirty]);
  const {
    target: workspaceTarget,
    syncFailed,
    syncError: workspaceSyncError,
  } = useReadTarget(
    useCallback(
      () =>
        client.request<Workspace>({
          type: "workspace.read",
          ...(workspaceReadScope.current === "orchestration"
            ? { scope: "orchestration" }
            : {}),
        }),
      [client],
    ),
    useCallback(
      (next: Workspace) => {
        setWebLocale(next.preferences.locale);
        if (next.scope === "orchestration") {
          setWorkspace((current) =>
            current === null
              ? next
              : {
                  ...next,
                  contentPackages: current.contentPackages,
                  worlds: current.worlds,
                },
          );
          setNotice("");
          return;
        }
        workspaceHasInstances.current = true;
        setWorkspace(next);
        setCreationPackageId((current) => {
          const location = locationRef.current;
          if (location.screen === "create") return current;
          return next.contentPackages.some(({ localId }) => localId === current)
            ? current
            : (next.contentPackages[0]?.localId ?? "");
        });
        setNotice("");
      },
      [setNotice],
    ),
  );
  const workspaceTargetForScope = useCallback(
    (scope: WorkspaceReadScope) => {
      if (workspaceReadScope.current !== scope) {
        workspaceReadScope.current = scope;
        workspaceTarget.retarget();
      }
      return workspaceTarget;
    },
    [workspaceTarget],
  );
  const workspaceTargetForEntry = useCallback(
    (entry = readBrowserWorkspaceEntry()) => {
      const screen = parseWorkspaceHash(entry.hash)?.screen;
      const visit = modelSettingsVisit.current;
      return workspaceTargetForScope(
        screen === "plays" ||
          (screen === "model" &&
            visit?.orchestration &&
            sameBrowserWorkspaceEntry(visit.settings, entry))
          ? "orchestration"
          : "full",
      );
    },
    [workspaceTargetForScope],
  );
  async function refresh(): Promise<void> {
    await workspaceTargetForEntry().read();
  }

  function recoverWorkspace(): Promise<Workspace | null> {
    return workspaceTargetForEntry().recover();
  }

  function updateWorkspace(update: (current: Workspace) => Workspace): void {
    workspaceReceiptVersion.current++;
    workspaceTarget.accept({ complete: false });
    setWorkspace((current) => (current === null ? null : update(current)));
  }

  async function quickSelectModel(connectionId: string): Promise<boolean> {
    if (pendingModelAction !== null || modelDraftDirty) return false;
    setPendingModelAction("quick-select");
    try {
      const model = await client.request<ModelConnectionLibraryView>({
        type: "model.select",
        connectionId,
      });
      updateWorkspace((current) => ({ ...current, model }));
      return true;
    } catch (error: unknown) {
      const recovered = await recoverWorkspace();
      if (recovered?.model.activeConnectionId === connectionId) return true;
      throw error;
    } finally {
      setPendingModelAction(null);
    }
  }

  function acceptPackage({
    localId,
    title,
    gameplay,
    status,
  }: HomeContentPackage): void {
    const summary = { localId, title, gameplay, status };
    updateWorkspace((current) => ({
      ...current,
      contentPackages: [
        ...current.contentPackages.filter((item) => item.localId !== localId),
        summary,
      ].sort((left, right) => left.localId.localeCompare(right.localId)),
    }));
  }

  function acceptWorld(world: HomeWorld): void {
    updateWorkspace((current) => ({
      ...current,
      worlds: [
        ...current.worlds.filter((item) => item.worldId !== world.worldId),
        world,
      ].sort(compareWorldActivity),
    }));
  }

  useEffect(() => {
    let previous: typeof packageDetail = null;
    return authoringWorkspace.subscribe(() => {
      const detail = authoringWorkspace.getSnapshot().target?.packageDetail;
      if (detail === undefined || detail === previous) return;
      previous = detail;
      workspaceReceiptVersion.current++;
      workspaceTarget.accept({ complete: false });
      setWorkspace((current) =>
        current === null
          ? null
          : {
              ...current,
              contentPackages: current.contentPackages.map((item) =>
                item.localId === detail.localId
                  ? {
                      ...item,
                      title: detail.title,
                      gameplay: detail.gameplay,
                      status: detail.status,
                    }
                  : item,
              ),
            },
      );
    });
  }, [authoringWorkspace, workspaceTarget]);

  useEffect(() => {
    let active = true;
    const target = workspaceTargetForEntry();
    const read = target.read();
    void read.then((next) => {
      if (active && next !== null) restoreInitialAddress(next);
    });
    return () => {
      active = false;
      packageOpenRequest.current += 1;
      presetPageInstanceRef.current += 1;
    };
  }, [workspaceTargetForEntry]);

  const reconcileVisibleResource = useEffectEvent(() => {
    if (
      workspace === null ||
      window.location.hash !== workspaceHash(locationRef.current) ||
      navigationProtection.current.dirty ||
      navigationProtection.current.busy ||
      creatingWorldRef.current
    )
      return;
    const location = locationRef.current;
    const missingPackage =
      (location.screen === "content" ||
        (location.screen === "create" && selected !== "")) &&
      !workspace.contentPackages.some(
        ({ localId }) =>
          localId ===
          (location.screen === "content" ? location.packageId : selected),
      );
    const missingWorld =
      location.screen === "world" &&
      !workspace.worlds.some((world) => world.worldId === location.worldId);
    const missingPreset =
      location.screen === "plays" &&
      location.presetId !== undefined &&
      !workspace.playPresets.presets.some(({ id }) => id === location.presetId);
    if (!missingPackage && !missingWorld && !missingPreset) return;
    switchLocation({ screen: "home" }, "replace");
    setCreationPackageId(workspace.contentPackages[0]?.localId ?? "");
    setNotice(
      uiText(
        missingPackage
          ? "找不到该内容包。"
          : missingWorld
            ? "找不到该世界。"
            : "找不到该玩法。",
      ),
      "warning",
    );
  });
  useEffect(() => {
    reconcileVisibleResource();
  }, [workspace, screen, selected, navigationLocked, creatingWorld]);

  async function saveLocale(locale: AppLocale): Promise<void> {
    if (
      workspace === null ||
      workspace.preferences.locale === locale ||
      localeSaving ||
      navigationProtection.current.busy
    )
      return;
    setLocaleSaving(true);
    setLocaleRejection(null);
    try {
      const preferences = await workspaceTarget.command(() =>
        client.request<AppPreferences>({
          type: "preferences.save",
          locale,
        }),
      );
      setWebLocale(preferences.locale);
      updateWorkspace((current) => ({ ...current, preferences }));
      await readAfterCommit(refresh);
      setNotice(uiText("界面语言已保存。"), "success");
    } catch (error: unknown) {
      if (error instanceof RuntimeRequestError && error.kind === "runtime")
        setLocaleRejection(error.message);
      else report(error);
    } finally {
      setLocaleSaving(false);
    }
  }

  function openPackage(
    packageId: string,
    mode?: "replace",
    entry?: BrowserWorkspaceEntry,
  ): void {
    if (entry !== undefined) {
      if (
        !sameBrowserWorkspaceEntry(entry, readBrowserWorkspaceEntry()) ||
        blockBrowserNavigation(entry)
      )
        return;
    } else if (navigationProtection.current.busy || creatingWorldRef.current)
      return;
    const accept = () => switchLocation({ screen: "content", packageId }, mode);
    if (entry === undefined && navigationProtection.current.dirty)
      askToLeave({ kind: "program", navigate: accept });
    else accept();
  }

  function openPackageDialog(opener?: HTMLElement): void {
    const focused = document.activeElement;
    packageDialogOpener.current =
      opener ?? (focused instanceof HTMLElement ? focused : null);
    setPackageDialogOpen(true);
  }

  /** The creation dialog keeps itself open and shows the error when Runtime refuses the package. */
  async function createPackage(
    gameplay: Gameplay,
    templateKey: string,
  ): Promise<void> {
    setCreatingPackage(true);
    try {
      const created = await client.request<HomeContentPackage>({
        type: "content.create",
        gameplay,
        templateKey,
      });
      setPackageDialogOpen(false);
      acceptPackage(created);
      focusCreatedPage.current = true;
      switchLocation({ screen: "content", packageId: created.localId });
    } catch (error) {
      await recoverWorkspace();
      throw error;
    } finally {
      setCreatingPackage(false);
    }
  }

  async function setPackageScheme(
    scheme: ResolutionScheme | null,
  ): Promise<void> {
    try {
      // File drafts stay closed until the saved tree is re-read, so none can be saved over the scheme.
      await authoringWorkspace.holdDraftsWhile(async () => {
        await client.request({
          type: "content.gameplay.set",
          packageId: selected,
          scheme,
        });
      });
      if (location === locationRef.current)
        setNotice(uiText("判定工具已保存；已有世界保持原工具。"), "success");
    } catch (error: unknown) {
      report(error);
    }
  }

  async function setPackageOrchestration(
    templateKey: string | null,
  ): Promise<void> {
    try {
      await authoringWorkspace.holdDraftsWhile(async () => {
        await client.request({
          type: "content.orchestration.set",
          packageId: selected,
          templateKey,
        });
      });
    } catch (error) {
      report(error);
    }
  }

  async function createSamplePackage(
    sampleId: SampleContentPackageId,
  ): Promise<void> {
    if (workspace === null || samplePendingRef.current || importPending) return;
    samplePendingRef.current = true;
    setSamplePending(true);
    try {
      const created = await workspaceTarget.command(() =>
        client.request<HomeContentPackage>({
          type: "content.create-sample",
          locale: workspace.preferences.locale,
          sampleId,
        }),
      );
      acceptPackage(created);
      focusCreatedPage.current = true;
      switchLocation({ screen: "create" }, undefined, {
        creation: { packageId: created.localId, templateId: "" },
      });
    } finally {
      samplePendingRef.current = false;
      setSamplePending(false);
    }
  }

  async function contentCommand(
    type: "content.copy" | "content.delete",
    packageId = selected,
  ): Promise<void> {
    const origin = locationRef.current;
    const copying = type === "content.copy";
    if (copying && copyingPackageRef.current) return;
    if (copying) copyingPackageRef.current = true;
    const deletingFromEditor =
      origin.screen === "content" && type === "content.delete";
    if (deletingFromEditor) {
      if (
        origin.packageId !== packageId ||
        deletingPackageRef.current ||
        navigationProtection.current.dirty ||
        navigationProtection.current.busy ||
        creatingWorldRef.current
      )
        return;
      deletingPackageRef.current = true;
      setDeletingPackage(true);
    }
    try {
      if (type === "content.copy") {
        const previous = packageCopyAttempt.current;
        const operationId =
          previous?.origin === origin && previous.packageId === packageId
            ? previous.operationId
            : createClientId("copy-package");
        packageCopyAttempt.current = { origin, packageId, operationId };
        const result = await client.request<HomeContentPackage>({
          type,
          packageId,
          operationId,
        });
        packageCopyAttempt.current = null;
        acceptPackage(result);
      } else {
        await client.request({ type, packageId });
        updateWorkspace((current) => ({
          ...current,
          contentPackages: current.contentPackages.filter(
            (item) => item.localId !== packageId,
          ),
        }));
        setCreationPackageId((id) =>
          id === packageId
            ? (workspace?.contentPackages.find(
                (item) => item.localId !== packageId,
              )?.localId ?? "")
            : id,
        );
      }
      if (
        locationRef.current === origin &&
        !navigationProtection.current.dirty &&
        (deletingFromEditor || !navigationProtection.current.busy)
      )
        switchLocation({ screen: "home" });
    } catch (error: unknown) {
      if (copying && !hasUnconfirmedOutcome(error))
        packageCopyAttempt.current = null;
      await recoverWorkspace();
      report(error);
    } finally {
      if (copying) copyingPackageRef.current = false;
      if (deletingFromEditor) {
        deletingPackageRef.current = false;
        setDeletingPackage(false);
      }
    }
  }

  async function renamePackage(
    title: string,
    packageId = selected,
    expectedTitle?: string,
  ): Promise<boolean> {
    const origin = locationRef.current;
    const inEditor =
      origin.screen === "content" && origin.packageId === packageId;
    const editing = authoringWorkspace.getSnapshot();
    if (
      renamingPackageRef.current ||
      (inEditor &&
        (creatingWorldRef.current ||
          deletingPackageRef.current ||
          editing.dirty ||
          editing.draftsLocked ||
          editing.loading ||
          editing.savingFiles ||
          editing.view?.runStatus === "running"))
    )
      return false;
    renamingPackageRef.current = true;
    try {
      const rename = async (): Promise<void> => {
        const receipt = await client.request<HomeContentPackage>({
          type: "content.rename",
          packageId,
          name: title,
          ...(expectedTitle === undefined ? {} : { expectedTitle }),
        });
        acceptPackage(receipt);
      };
      if (inEditor) await authoringWorkspace.holdDraftsWhile(rename);
      else await rename();
      if (origin === locationRef.current)
        setNotice(uiText("内容包已重命名。"), "success");
      return true;
    } catch (error: unknown) {
      const recovered = await recoverWorkspace();
      if (
        hasUnconfirmedOutcome(error) &&
        recovered?.contentPackages.some(
          (item) => item.localId === packageId && item.title === title,
        )
      ) {
        if (origin === locationRef.current)
          setNotice(uiText("内容包已重命名。"), "success");
        return true;
      }
      if (
        expectedTitle !== undefined &&
        error instanceof RuntimeRequestError &&
        error.protocolCode === "operation_conflict"
      ) {
        if (origin === locationRef.current)
          setNotice(uiText("内容包书名已在别处更改。"), "warning");
      } else report(error);
      return false;
    } finally {
      renamingPackageRef.current = false;
    }
  }

  async function importPackage(): Promise<void> {
    if (importArchive === null || importPending) return;
    if (importArchive.size > maxPortableContentArchiveBytes) {
      setNotice(uiText("内容包 ZIP 自身大小超过安全上限。"), "warning");
      return;
    }
    setImportPending(true);
    try {
      const archiveBase64 = await readFileAsBase64(importArchive);
      const imported = await client.request<HomeContentPackage>({
        type: "content.import",
        receipt: "summary",
        archiveBase64,
        title: contentPackageTitleFromArchiveName(importArchive.name),
      });
      setImportArchive(null);
      acceptPackage(imported);
      switchLocation({ screen: "content", packageId: imported.localId });
      setNotice(
        uiText("已将内容包导入为独立副本，现有内容包未被覆盖。"),
        "success",
      );
    } catch (error: unknown) {
      await recoverWorkspace();
      report(error);
    } finally {
      setImportPending(false);
    }
  }

  async function exportPackage(): Promise<void> {
    try {
      const exported = await client.request<{
        fileName: string;
        base64: string;
      }>({ type: "content.export", packageId: selected });
      const bytes = Uint8Array.from(atob(exported.base64), (character) =>
        character.charCodeAt(0),
      );
      await saveFile(exported.fileName, {
        blob: new Blob([bytes], { type: "application/zip" }),
      });
    } catch (error: unknown) {
      await Promise.all([recoverWorkspace(), authoringWorkspace.refresh()]);
      report(error);
    }
  }

  function openPromptPreview(target?: {
    presetId: string;
    revision: string;
  }): void {
    setPromptPreviewPlayPreset(target ?? null);
    if (workspace?.model.configured !== true) {
      switchLocation({ screen: "model" });
      setNotice(uiText("请先保存并启用一份模型配置。"), "warning");
      return;
    }
    switchLocation({ screen: "preview" });
  }

  function changeCreationSelection(selection: CreationSelection): void {
    const entry = readBrowserWorkspaceEntry();
    if (locationRef.current.screen !== "create" || entry.hash !== "#/create")
      return;
    if (selection.packageId !== selected) worldCreation.clear();
    setCreationPackageId(selection.packageId);
    setSelectedTemplateId(selection.templateId);
    browserEntry.current = writeBrowserWorkspaceEntry(
      entry.hash,
      "replace",
      entry.position ?? 0,
      selection,
    );
  }

  function configureModelForCreation(): void {
    if (
      locationRef.current.screen !== "create" ||
      workspace?.model.configured !== false ||
      navigationLocked
    )
      return;
    openModelSetup();
  }

  function openModelSetup(fromOrchestration = false): void {
    const origin = readBrowserWorkspaceEntry();
    const current = locationRef.current;
    if (origin.hash !== workspaceHash(current)) return;
    switchLocation({ screen: "model" }, undefined, {
      modelSetup: {
        origin,
        ...(current.screen === "world" ? { world: true } : {}),
        ...(fromOrchestration && current.screen === "plays"
          ? { orchestration: true }
          : {}),
      },
    });
  }

  useEffect(() => {
    if (confirmedModelVisit === null) return;
    const stillInSettings =
      modelSettingsVisit.current === confirmedModelVisit &&
      locationRef.current.screen === "model" &&
      sameBrowserWorkspaceEntry(
        confirmedModelVisit.settings,
        readBrowserWorkspaceEntry(),
      );
    if (stillInSettings && (navigationLocked || pendingModelAction !== null))
      return;
    setConfirmedModelVisit(null);
    if (!stillInSettings || workspace?.model.configured !== true) return;
    // Traverse to the originating entry so browser Back and Forward
    // keep their original destinations. The normal restore path revalidates it.
    returnToBrowserWorkspaceEntry(
      confirmedModelVisit.origin,
      confirmedModelVisit.settings,
    );
  }, [
    confirmedModelVisit,
    navigationLocked,
    pendingModelAction,
    workspace?.model.configured,
  ]);

  const creationOverviewVisible = screen === "create" || screen === "content";
  const {
    target: creationOverviewTarget,
    syncFailed: creationOverviewFailed,
    syncError: creationOverviewError,
  } = useReadTarget(
    useCallback(
      () =>
        creationOverviewVisible
          ? client.request<V1SettingImprovementOverview>({
              type: "setting-improvement.overview",
              packageId: selected,
            })
          : Promise.resolve(null),
      [client, selected, creationOverviewVisible],
    ),
    useCallback(() => undefined, []),
  );

  async function createWorld(template?: ProtagonistTemplate): Promise<void> {
    if (
      creatingWorldRef.current ||
      renamingPackageRef.current ||
      filesDirtyRef.current ||
      authoring.view?.runStatus === "running"
    )
      return;
    const source =
      packageDetail?.localId === selected
        ? packageDetail
        : workspace?.contentPackages.find(
            ({ localId }) => localId === selected,
          );
    if (
      source?.status !== "usable" ||
      (screen === "content" && authoring.loading)
    )
      return;
    creatingWorldRef.current = true;
    setCreatingWorld(true);
    const packageId = selected;
    try {
      const authoring = await creationOverviewTarget.read();
      if (authoring === null) return;
      if (
        authoring.latest?.runStatus === "running" ||
        authoring.history.some((session) => session.runStatus === "running")
      ) {
        setNotice(
          uiText("正在编辑这份内容包，请在回复完成后创建世界。"),
          "warning",
        );
        return;
      }
      const created = await worldCreation.create(
        client,
        { packageId },
        packageDetail?.localId === packageId
          ? packageDetail.treeRevision
          : undefined,
        template,
      );
      acceptCreatedWorld(created);
    } catch (error: unknown) {
      await recoverWorkspace();
      report(error);
    } finally {
      creatingWorldRef.current = false;
      setCreatingWorld(false);
    }
  }

  function acceptCreatedWorld({
    world,
    customization,
  }: CreatedWorldReceipt): void {
    if (customization !== null) {
      saveProtagonistCustomization(world.worldId, customization);
      setNewProtagonist({ worldId: world.worldId, customization });
    }
    acceptWorld(world);
    openWorld(world.worldId);
  }

  async function rereadCreation(): Promise<void> {
    const created = await worldCreation.recover();
    if (created !== null) acceptCreatedWorld(created);
  }

  const restoreCreation = useEffectEvent(async () => {
    const created = await worldCreation.restore(client);
    if (created !== null) acceptCreatedWorld(created);
  });

  const creationLocation =
    screen === "create" ? "#/create" : screen === "content" ? selected : null;
  useEffect(() => {
    if (creationLocation !== null) void restoreCreation();
  }, [creationLocation]);

  function openWorld(id: string): void {
    switchLocation({ screen: "world", worldId: id });
  }

  async function renameWorld(worldId: string, name: string): Promise<void> {
    const renamed = await workspaceTarget.command(() =>
      client.request<HomeWorld>({
        type: "world.rename",
        worldId,
        name,
      }),
    );
    acceptWorld(renamed);
    if (location === locationRef.current)
      setNotice(
        uiText("世界已重命名为“{name}”。", { name: renamed.title }),
        "success",
      );
  }

  async function deleteWorld(world: HomeWorld): Promise<void> {
    try {
      await client.request({ type: "world.delete", worldId: world.worldId });
      updateWorkspace((current) => ({
        ...current,
        worlds: current.worlds.filter((item) => item.worldId !== world.worldId),
      }));
      if (location === locationRef.current)
        setNotice(uiText("世界已从本机删除。"), "success");
    } catch (error: unknown) {
      await recoverWorkspace();
      report(error);
    }
  }

  function report(error: unknown): void {
    if (location !== locationRef.current) return;
    setNotice(
      error instanceof Error ? error.message : uiText("操作失败"),
      failureFeedbackTone(error),
    );
  }

  const objectPreferences = useObjectPreferences(
    client,
    screen === "world" ? "world" : "package",
    screen === "world" ? worldId : screen === "content" ? selected : "",
    workspace?.model,
    workspace?.playPresets,
    JSON.stringify([
      packageDetail?.gameplay,
      packageDetail?.files.find(({ path }) => path === packageOrchestrationPath)
        ?.contents,
    ]),
  );

  if (workspace === null)
    return (
      <main className="center-card" role="status">
        {syncFailed ? (
          <SyncNotice
            failed
            reason={workspaceSyncError}
            onRead={async () => {
              const next = await recoverWorkspace();
              if (next !== null) restoreAddress(next);
            }}
          />
        ) : (
          notice?.text
        )}
      </main>
    );

  const selectedPackage = workspace.contentPackages.find(
    ({ localId }) => localId === selected,
  );
  const selectedPackageDetail =
    packageDetail?.localId === selected ? packageDetail : null;
  const selectedPackageName =
    selectedPackage?.title ?? selectedPackageDetail?.title ?? selected;
  const selectedGameplay =
    selectedPackageDetail?.gameplay ?? selectedPackage?.gameplay;
  const selectedWorld = workspace.worlds.find(
    (world) => world.worldId === worldId,
  );
  const activeModel = workspace.model.connections.find(
    ({ id }) => id === workspace.model.activeConnectionId,
  );
  const objectChoice = objectPreferences.view;
  // Effective object settings and the model-library receipt share Runtime's
  // configuration publication watermark. A later global change supersedes
  // an earlier object read; a freshly read object belongs to the new Runtime.
  const objectStamp = objectChoice?.viewStamp;
  const modelStamp = workspace.model.viewStamp;
  const configurationPublication =
    objectStamp !== undefined &&
    (objectStamp.instance !== modelStamp?.instance ||
      objectStamp.version >= modelStamp.version)
      ? objectStamp
      : modelStamp;
  const objectModel = workspace.model.connections.find(
    ({ id }) => id === objectChoice?.connection.id,
  );
  const objectIssue = objectPreferences.pending
    ? objectPreferences.syncFailed
      ? uiText("暂时无法同步有效模型配置，请重新加载。")
      : uiText("正在同步有效模型配置，请稍候。")
    : objectPreferenceIssues(objectChoice).join(" ") || undefined;
  const objectConfigurationKey = JSON.stringify([
    objectPreferences.revision,
    objectChoice,
    objectModel,
  ]);
  const objectModelConfigured =
    !objectPreferences.pending &&
    objectChoice?.connection.available === true &&
    objectChoice.preset.revision !== null;
  let recommendedKey: string | undefined;
  try {
    recommendedKey = readPackageOrchestrationRecommendation(
      selectedPackageDetail?.files ?? [],
    );
  } catch {
    /* the existing content diagnostics describe invalid metadata */
  }
  const objectSettings = (
    <>
      {screen === "content" && selected !== "" && (
        <details className="object-preferences" key={selected}>
          <summary>{uiText("内容包推荐玩法")}</summary>
          <p className="field-note">
            {uiText("随内容包分享；仅影响设定完善和新建世界，不改变已有世界。")}
          </p>
          <label>
            {uiText("推荐内置模板")}
            <select
              value={recommendedKey ?? ""}
              disabled={
                selectedPackageDetail === null ||
                filesDirty ||
                authoring.draftsLocked ||
                authoring.loading
              }
              onChange={(event) =>
                void setPackageOrchestration(event.currentTarget.value || null)
              }
            >
              <option value="">
                {uiText(
                  selectedPackageDetail === null ? "正在加载…" : "使用默认玩法",
                )}
              </option>
              {recommendedKey !== undefined &&
                !isBuiltinOrchestrationKey(recommendedKey) && (
                  <option value={recommendedKey}>
                    {recommendedKey} ({uiText("未知模板")})
                  </option>
                )}
              {builtinOrchestrationKeys.map((key) => (
                <option key={key} value={key}>
                  {
                    builtinOrchestrationTemplates[key].labels[
                      workspace.preferences.locale
                    ]
                  }
                </option>
              ))}
            </select>
          </label>
        </details>
      )}
      <ObjectPreferencesPanel
        key={screen === "world" ? worldId : selected}
        preferences={objectPreferences}
        kind={screen === "world" ? "world" : "package"}
        presets={workspace.playPresets}
        model={workspace.model}
        surfaces={screen === "world" ? ["play"] : ["play", "author"]}
      />
    </>
  );

  function navigate(next: Screen, opener?: HTMLElement): void {
    if (navigationBusy || creatingWorldRef.current || next === screen) return;
    if (navigationDirty)
      askToLeave({
        kind: "program",
        navigate: () => performNavigation(next, true, opener),
      });
    else performNavigation(next, false, opener);
  }

  function openPromptOrder(
    surface: OrchestrationSurface,
    target?: PromptRoleOrderTarget,
  ): void {
    if (navigationBusy || creatingWorldRef.current) return;
    const source = locationRef.current;
    void client
      .request<PlayPresetLibrary>({ type: "play.read" })
      .then((library) => {
        if (
          source !== locationRef.current ||
          navigationProtection.current.busy ||
          creatingWorldRef.current
        )
          return;
        const id = target?.id ?? objectChoice?.preset.id;
        if (id == null || !library.presets.some((preset) => preset.id === id)) {
          setNotice(uiText("找不到该玩法。"), "warning");
          return;
        }
        const open = () => {
          if (source !== locationRef.current) return;
          updateWorkspace((current) => ({ ...current, playPresets: library }));
          setPromptOrderNavigation({ id, surface, target });
          setOrchestrationAiEditing(null);
          switchLocation({ screen: "plays", presetId: id });
        };
        if (navigationProtection.current.dirty)
          askToLeave({ kind: "program", navigate: open });
        else open();
      })
      .catch((error: unknown) => {
        if (source === locationRef.current) report(error);
      });
  }

  function performNavigation(
    next: Screen,
    discard = false,
    opener?: HTMLElement,
  ): void {
    packageOpenRequest.current += 1;
    if (
      !workspaceHasInstances.current &&
      (next === "content" || next === "create" || next === "preview")
    ) {
      const version = packageOpenRequest.current;
      void workspaceTargetForScope("full")
        .recover()
        .then((loaded) => {
          if (loaded !== null && packageOpenRequest.current === version) {
            if (next === "content") {
              const packageId = loaded.contentPackages[0]?.localId;
              if (packageId === undefined) openPackageDialog(opener);
              else void openPackage(packageId);
            } else if (next === "create") {
              switchLocation({ screen: "create" });
            } else openPromptPreview();
          }
        });
      return;
    }
    if (next === "content") {
      if (selectedPackage === undefined) openPackageDialog(opener);
      else if (discard)
        switchLocation({
          screen: "content",
          packageId: selectedPackage.localId,
        });
      else void openPackage(selectedPackage.localId);
    } else if (next === "preview") openPromptPreview();
    else if (next === "plays") {
      const choices = workspace?.playPresets.presets ?? [];
      const selected =
        choices.find(({ id }) => id === lastEditedPresetId.current) ??
        choices[0];
      switchLocation({
        screen: "plays",
        ...(selected ? { presetId: selected.id } : {}),
      });
    } else if (next === "world") openWorld(worldId);
    else if (
      next === "model" &&
      screen === "world" &&
      !workspace?.model.configured
    )
      openModelSetup();
    else {
      switchLocation({ screen: next });
      if (next === "home" || next === "library") void refresh().catch(report);
    }
  }

  function decideLeave(confirmed: boolean): void {
    const intent = leaveIntent.current;
    clearLeave();
    if (intent === null) return;
    const busy = navigationProtection.current.busy || creatingWorldRef.current;
    if (intent.kind === "program") {
      if (confirmed && !busy) intent.navigate();
      return;
    }
    const destination = readBrowserWorkspaceEntry();
    if (!sameBrowserWorkspaceEntry(destination, intent.entry)) return;
    if (!confirmed || busy) {
      cancelBrowserNavigation(destination);
      return;
    }
    if (workspace === null) return;
    if (
      workspaceHasInstances.current ||
      parseWorkspaceHash(destination.hash)?.screen === "plays"
    ) {
      restoreAddress(workspace, { entry: destination, discard: true });
      if (locationRef.current.screen !== "home") void refresh().catch(report);
      return;
    }
    // A direct workbench visit has no package/world index. Load the destination
    // before validating a browser entry that has just passed the leave guard.
    const version = ++packageOpenRequest.current;
    const target = workspaceTargetForEntry(destination);
    void target.read().then((loaded) => {
      if (
        loaded !== null &&
        version === packageOpenRequest.current &&
        sameBrowserWorkspaceEntry(destination, readBrowserWorkspaceEntry())
      )
        restoreAddress(loaded, { entry: destination, discard: true });
      else if (version === packageOpenRequest.current)
        cancelBrowserNavigation(destination);
    });
  }

  // Async preset actions retain this instance even after a later page mounts.
  const presetPageInstance = presetPageInstanceRef.current;
  const modelVisit = modelSettingsVisit.current;
  const worldContent =
    screen === "world" ? (
      <MediaWorkspaceProvider
        key={worldId}
        owner={{ kind: "world", id: worldId }}
        client={client}
        modelConfigured={objectModelConfigured}
        onConfigureImages={() => navigate("images")}
      >
        <WorldPage
          showWorkspaceBack={false}
          onPlayReaderChange={setPlayReader}
          backgroundHost={workspaceRoot}
          {...(newProtagonist?.worldId === worldId
            ? { initialProtagonistCustomization: newProtagonist.customization }
            : {})}
          key={worldId}
          client={client}
          worldId={worldId}
          worldTitle={selectedWorld?.title ?? uiText("未命名世界")}
          modelConfigured={objectModelConfigured}
          objectSettings={objectSettings}
          revisionObjectSettings={
            <ObjectPreferencesPanel
              key={worldId}
              preferences={objectPreferences}
              kind="world"
              presets={workspace.playPresets}
              model={workspace.model}
              surfaces={["author"]}
            />
          }
          playBehavior={objectChoice?.playBehavior}
          objectConfigurationIssue={objectIssue}
          configurationKey={objectConfigurationKey}
          {...(configurationPublication === undefined
            ? {}
            : { configurationPublication })}
          configurationPending={
            objectPreferences.pending || pendingModelAction !== null
          }
          onBack={() => navigate("home")}
          onConfigureModel={() => navigate("model")}
          onViewPromptOrder={openPromptOrder}
          onProtagonistCustomizationFinished={clearNewProtagonist}
          onNavigationProtectionChange={setChildNavigation}
          onRenameWorld={(name) => renameWorld(worldId, name)}
          onRecoverWorkspace={() => recoverWorkspace()}
          initialReadingPreferences={
            workspace.preferences.reading ?? defaultAppReadingPreferences
          }
          onReadingPreferencesChange={(reading) =>
            updateWorkspace((current) => ({
              ...current,
              preferences: { ...current.preferences, reading },
            }))
          }
          onOpenWorld={async (nextWorldId) => {
            workspaceTarget.accept({ complete: false });
            openWorld(nextWorldId);
            await readAfterCommit(refresh).catch(report);
          }}
        />
      </MediaWorkspaceProvider>
    ) : null;

  const authoringContent =
    screen === "content" ? (
      <MediaWorkspaceProvider
        key={selected}
        owner={{ kind: "package", id: selected }}
        client={client}
        modelConfigured={objectModelConfigured}
        onConfigureImages={() => navigate("images")}
      >
        <SettingImprovementPanel
          showWorkspaceBack={false}
          key={selected}
          draftOwnerId={selected}
          packageName={selectedPackageName}
          playBackgrounds={<MediaGalleryButton />}
          titleRef={focusCreatedPageTitle}
          modelConfigured={objectModelConfigured}
          objectSettings={objectSettings}
          objectConfigurationIssue={objectIssue}
          configurationKey={objectConfigurationKey}
          {...(configurationPublication === undefined
            ? {}
            : { configurationPublication })}
          configurationPending={
            objectPreferences.pending || pendingModelAction !== null
          }
          onRecoverWorkspace={() => recoverWorkspace()}
          {...(selectedGameplay === undefined
            ? {}
            : {
                packageGameplay: {
                  gameplay: selectedGameplay,
                  onChangeScheme: setPackageScheme,
                },
              })}
          hasUnsavedFileDraft={filesDirty}
          draftsLocked={authoring.draftsLocked || deletingPackage}
          loading={authoring.loading || creatingWorld}
          onCreateWorld={() => void createWorld()}
          titleSuggestion={{
            packageId: selected,
            onSave: (title, expectedTitle) =>
              renamePackage(title, selected, expectedTitle),
          }}
          onNavigationProtectionChange={setChildNavigation}
          conversation={conversation}
          onViewPromptOrder={(target) =>
            openPromptOrder("authorPrompts", target)
          }
          conversationActions={authoringConversationActions(
            authoringWorkspace,
            () => setNotice(""),
          )}
          notice={notice?.text ?? authoring.notice}
          noticeTone={notice?.tone ?? "success"}
          savedFiles={authoring.serverFiles}
          contentEditor={{
            previewPlayerViews: (files) =>
              client.request({
                type: "player-view.preview",
                target: { kind: "package", id: selected },
                files,
              }),
            permissionRevision: playerViewPermissionRevision,
            scriptPermission: (
              <PackageScriptPermissionControl
                key={selected}
                client={client}
                kind="content"
                id={selected}
                dirty={filesDirty}
                onChange={() =>
                  setPlayerViewPermissionRevision((revision) => revision + 1)
                }
              />
            ),
            files,
            status:
              selectedPackageDetail?.status ??
              selectedPackage?.status ??
              "needs_repair",
            issues: selectedPackageDetail?.issues ?? [],
            dirty: filesDirty,
            saving: authoring.savingFiles,
            conflict: authoring.conflict,
            onFilesChange: (nextFiles) =>
              authoringWorkspace.editFiles(nextFiles),
            onSave: () => {
              setNotice("");
              void authoringWorkspace.saveFiles();
            },
            onLoadLatest: () => {
              setNotice("");
              authoringWorkspace.loadLatest();
            },
            onReset: () => {
              setNotice("");
              authoringWorkspace.resetFiles();
            },
            onCopy: () => void contentCommand("content.copy"),
            onExport: () => void exportPackage(),
            onDelete: () => void contentCommand("content.delete", selected),
            title: selectedPackageName,
            onRename: (name) => void renamePackage(name),
          }}
          onConfigureModel={() => navigate("model")}
          onBack={() => navigate("home")}
        />
      </MediaWorkspaceProvider>
    ) : null;

  return (
    <div
      className="workspace-shell"
      data-screen={screen}
      ref={setWorkspaceRoot}
    >
      <WorkspaceHeader
        screen={screen}
        playReader={screen === "world" ? playReader : null}
        locale={workspace.preferences.locale}
        localeSaving={localeSaving}
        navigationLocked={navigationBusy}
        model={workspace.model}
        modelBusy={pendingModelAction !== null || modelDraftDirty}
        onSelectModel={quickSelectModel}
        onNavigate={navigate}
        onLocaleChange={(locale) => void saveLocale(locale)}
      />
      {leaveConfirmation !== null && (
        <ConfirmationDialog
          request={leaveConfirmation}
          onDecision={decideLeave}
        />
      )}
      {packageDialogOpen ? (
        <CreateContentPackageDialog
          pending={creatingPackage}
          opener={packageDialogOpener}
          onCancel={() => setPackageDialogOpen(false)}
          onCreate={createPackage}
        />
      ) : null}
      <div className="workspace-body">
        <SyncNotice
          failed={
            syncFailed ||
            objectPreferences.syncFailed ||
            creationOverviewFailed ||
            creationSyncFailed
          }
          reason={
            (creationSyncFailed ? creationSyncError : undefined) ??
            (creationOverviewFailed ? creationOverviewError : undefined) ??
            (objectPreferences.syncFailed
              ? objectPreferences.syncError
              : undefined) ??
            workspaceSyncError
          }
          onRead={() =>
            Promise.all([
              syncFailed ? recoverWorkspace() : undefined,
              objectPreferences.syncFailed
                ? objectPreferences.reload()
                : undefined,
              creationOverviewFailed
                ? creationOverviewTarget.recover()
                : undefined,
              creationSyncFailed ? rereadCreation() : undefined,
            ])
          }
        />
        {localeRejection !== null && (
          <DismissibleNotice
            tone="error"
            text={localeRejection}
            onDismiss={() => setLocaleRejection(null)}
          />
        )}
        {worldContent}
        {authoringContent}
        {screen === "content" && modelNotice && (
          <div className="workspace-feedback">
            <DismissibleNotice
              text={modelNotice.text}
              tone={modelNotice.tone}
              onDismiss={() => setModelNotice(null)}
            />
          </div>
        )}
        {screen !== "content" &&
          (notice !== null ||
            modelNotice !== null ||
            workspace.storageNotices.length > 0) && (
            <div className="workspace-feedback">
              {notice && (
                <DismissibleNotice
                  text={notice.text}
                  tone={notice.tone}
                  onDismiss={() => setNotice("")}
                />
              )}
              {modelNotice && (
                <DismissibleNotice
                  text={modelNotice.text}
                  tone={modelNotice.tone}
                  onDismiss={() => setModelNotice(null)}
                />
              )}
              {workspace.storageNotices.map((item) => (
                <p
                  role="alert"
                  className="feedback-message feedback-warning"
                  key={item.surface}
                >
                  {item.message}
                </p>
              ))}
            </div>
          )}
        {(screen === "home" || screen === "library") && (
          <HomeScreen
            libraryOnly={screen === "library"}
            worldLibrary={{
              worlds: workspace.worlds,
              renderWorldBackupExport: (world) => (
                <WorldBackupExportButton
                  client={client}
                  worldId={world.worldId}
                  label="导出备份"
                  disabled={importPending || archivePending || samplePending}
                  onBusyChange={setArchivePending}
                  onFailure={() => recoverWorkspace()}
                />
              ),
              onCreateWorld: () => navigate("create"),
              onOpenWorld: openWorld,
              onRenameWorld: async (world, name) => {
                try {
                  await renameWorld(world.worldId, name);
                  return true;
                } catch (error) {
                  report(error);
                  return false;
                }
              },
              onDeleteWorld: (world) => void deleteWorld(world),
            }}
            contentLibrary={{
              contentPackages: workspace.contentPackages,
              samplePending,
              onCreatePackage: openPackageDialog,
              onCreateSamplePackage: createSamplePackage,
              onOpenPackage: (packageId) => void openPackage(packageId),
              onRenamePackage: (item, name) =>
                renamePackage(name, item.localId),
              onDeletePackage: (item) =>
                void contentCommand("content.delete", item.localId),
            }}
            imports={{
              worldBackupImport: (
                <WorldBackupImportButton
                  client={client}
                  disabled={importPending || samplePending || archivePending}
                  onBusyChange={setArchivePending}
                  onImported={acceptWorld}
                  onFailure={() => recoverWorkspace()}
                />
              ),
              sillyTavernContentImport: (
                <SillyTavernContentImport
                  client={client}
                  onFailure={() => recoverWorkspace()}
                  onImported={(receipt) => {
                    acceptPackage(receipt);
                    switchLocation({
                      screen: "content",
                      packageId: receipt.localId,
                    });
                  }}
                />
              ),
              importArchive,
              importPending: importPending || archivePending,
              onImportArchiveChange: (archive) => {
                setImportArchive(archive);
                setNotice("");
              },
              onImportPackage: () => void importPackage(),
            }}
            model={{
              modelConfigured: workspace.model.configured,
              onConfigureModel: () => navigate("model"),
            }}
            onOpenPlayPresets={() => navigate("plays")}
          />
        )}
        {screen === "plays" && (
          <PlayPresetScreen
            key={presetPageVersion}
            client={client}
            initialLibrary={workspace.playPresets}
            modelConnection={activeModel}
            {...(modelStamp === undefined
              ? {}
              : { configurationPublication: modelStamp })}
            configurationPending={pendingModelAction !== null}
            onRecoverWorkspace={() => recoverWorkspace()}
            onEditModelConnection={() => navigate("model")}
            aiEditing={orchestrationAiEditing}
            onAiEditingChange={setOrchestrationAiEditing}
            onConfigureAiModel={() => {
              if (screen === "plays" && !navigationLocked) openModelSetup(true);
            }}
            initialSelectedId={selectedPresetId}
            promptOrderNavigation={promptOrderNavigation}
            onSelectionChange={(presetId) => {
              if (
                locationRef.current.screen !== "plays" ||
                window.location.hash !== workspaceHash(locationRef.current) ||
                presetPageInstanceRef.current !== presetPageInstance
              )
                return;
              if (presetId !== promptOrderNavigation?.id)
                setPromptOrderNavigation(null);
              switchLocation(
                { screen: "plays", ...(presetId ? { presetId } : {}) },
                "replace",
              );
            }}
            onLibraryChange={(playPresets) => {
              if (presetPageInstanceRef.current !== presetPageInstance) {
                // A receipt from a retired editor was applied to its old library.
                void readAfterCommit(refresh).catch(report);
                return;
              }
              updateWorkspace((current) => ({ ...current, playPresets }));
            }}
            onNavigationProtectionChange={setPlayPresetNavigation}
          />
        )}
        {screen === "images" && (
          <ImageConnectionScreen
            client={client}
            onBack={() => navigate("model")}
            onProtectionChange={setChildNavigation}
          />
        )}
        {screen === "model" && (
          <ModelConnectionScreen
            client={client}
            library={workspace.model}
            {...(modelVisit === null
              ? { onOpenImages: () => navigate("images") }
              : {})}
            {...(modelVisit?.world === undefined
              ? {}
              : {
                  onReturnToWorld: () =>
                    returnToBrowserWorkspaceEntry(
                      modelVisit.origin,
                      modelVisit.settings,
                    ),
                })}
            {...(modelVisit?.orchestration === undefined
              ? {}
              : {
                  onReturnToOrchestration: () =>
                    returnToBrowserWorkspaceEntry(
                      modelVisit.origin,
                      modelVisit.settings,
                    ),
                })}
            onLibraryChange={(model) =>
              updateWorkspace((current) => ({ ...current, model }))
            }
            setup={modelVisit !== null}
            onConnectionActivated={() => {
              if (
                modelVisit !== null &&
                modelSettingsVisit.current === modelVisit
              )
                setConfirmedModelVisit(modelVisit);
            }}
            onNotice={(text, global, tone = "info") => {
              if (global === true) {
                setNotice("");
                setModelNotice(text ? { text, tone } : null);
              } else if (location === locationRef.current) {
                setModelNotice(null);
                setNotice(text, tone);
              }
            }}
            onDirtyChange={setModelDraftDirty}
            pendingState={[pendingModelAction, setPendingModelAction]}
          />
        )}
        {screen === "create" && (
          <CreateWorldScreen
            client={client}
            titleRef={focusCreatedPageTitle}
            packages={workspace.contentPackages}
            selectedId={selected}
            selectedTemplateId={selectedTemplateId}
            pending={creatingWorld}
            modelConfigured={workspace.model.configured}
            onSelect={(packageId) =>
              changeCreationSelection({
                packageId,
                templateId: packageId === selected ? selectedTemplateId : "",
              })
            }
            onTemplateSelect={(templateId) =>
              changeCreationSelection({ packageId: selected, templateId })
            }
            onCreate={(template) => void createWorld(template)}
            onNavigationProtectionChange={setChildNavigation}
            onEdit={(opener) => navigate("content", opener)}
            onConfigureModel={configureModelForCreation}
          />
        )}
        {screen === "preview" && (
          <PromptPreviewScreen
            client={client}
            packages={workspace.contentPackages}
            initialPackageId={selected}
            playPresets={workspace.playPresets}
            model={workspace.model}
            onPackageSelect={setCreationPackageId}
            {...(promptPreviewPlayPreset === null
              ? {}
              : { playPresetTarget: promptPreviewPlayPreset })}
          />
        )}
      </div>
    </div>
  );
}

async function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("error", () =>
      reject(
        reader.error ?? new Error("Unable to read the content package ZIP"),
      ),
    );
    reader.addEventListener("abort", () =>
      reject(new Error("Reading the content package ZIP was cancelled")),
    );
    reader.addEventListener("load", () => {
      if (typeof reader.result !== "string") {
        reject(new Error("The content package ZIP read result is invalid"));
        return;
      }
      const marker = ";base64,";
      const markerIndex = reader.result.indexOf(marker);
      if (markerIndex < 0) {
        reject(
          new Error("The content package ZIP could not be encoded for upload"),
        );
        return;
      }
      resolve(reader.result.slice(markerIndex + marker.length));
    });
    reader.readAsDataURL(file);
  });
}

function contentPackageTitleFromArchiveName(fileName: string): string {
  const normalized = fileName
    .replace(/\.zip$/iu, "")
    .replace(/[\r\n]+/gu, " ")
    .trim();
  const limited = Array.from(normalized).slice(0, 160).join("");
  return limited.length > 0 ? limited : uiText("导入的内容包");
}
