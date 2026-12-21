export interface Agent {
  browsers: Browsers;
  documentation: Documentation;
}

export interface Browsers {
  get(id: string): Promise<Browser>;
  getDefault(): Promise<Browser>;
  getForUrl(url: string): Promise<Browser>;
  list(): Promise<Array<{ family?: string; id: string; metadata?: { codexSessionId?: string; extensionInstanceId?: string }; name: string; profileName?: string; type: "iab" | "extension" | "cdp" | "mcpapps" }>>;
}

export interface Browser {
  browserId: string;
  capabilities: BrowserCapabilityCollection;
  tabs: Tabs;
  user: BrowserUser;
  documentation(): Promise<string>;
  history(options?: BrowserHistoryOptions): Promise<Array<BrowserHistoryEntry>>;
  listWindows(): Promise<Array<BrowserWindowInfo>>;
  nameSession(name: string): Promise<void>;
}

export interface BrowserUser {
  claimTab(tab: string | BrowserUserTabInfo): Promise<Tab>;
  getTabContext(tab?: string | BrowserUserTabInfo): Promise<BrowserUserTabContext>;
  openTabs(): Promise<Array<BrowserUserTabInfo>>;
}

export interface Tabs {
  content(options: TabsContentOptions): Promise<Array<TabsContentResult>>;
  get(id: string): Promise<Tab>;
  list(): Promise<Array<TabInfo>>;
  "new"(): Promise<Tab>;
  selected(): Promise<undefined | Tab>;
}

export interface Tab {
  ax: AXAPI;
  capabilities: TabCapabilityCollection;
  clipboard: TabClipboardAPI;
  content: ContentAPI;
  cua: CUAAPI;
  dev: TabDevAPI;
  dom_cua: DomCUAAPI;
  id: string;
  playwright: PlaywrightAPI;
  windowId?: string;
  back(): Promise<void>;
  close(): Promise<void>;
  forward(): Promise<void>;
  getJsDialog(): Promise<undefined | Dialog>;
  goto(url: string): Promise<void>;
  markDeliverable(): Promise<void>;
  markHandoff(): Promise<void>;
  reload(): Promise<void>;
  requestUserTakeover(reason?: "authentication" | "captcha" | "user_requested" | "other"): Promise<void>;
  screenshot(options?: ScreenshotOptions): Promise<Uint8Array>;
  title(): Promise<undefined | string>;
  url(): Promise<undefined | string>;
}

export interface AXAPI {
  click(target: number | AXPoint, options?: AXClickOptions): Promise<void>;
  drag(from: AXPoint, to: AXPoint): Promise<void>;
  get(mode?: "state", options?: AXStateOptions): Promise<string>;
  get(mode: "screenshot"): Promise<Uint8Array>;
  get(mode: "both", options?: AXStateOptions): Promise<{ screenshot?: Uint8Array; state: string }>;
  move(target: number | AXPoint): Promise<void>;
  paste(elementIndex: null | number, text: string, options?: AXPasteOptions): Promise<void>;
  performSecondaryAction(elementIndex: number, action: string): Promise<void>;
  pressKey(elementIndex: null | number, key: string, options?: AXPressKeyOptions): Promise<void>;
  scroll(target: number | AXPoint, direction: AXDirection, pages?: number): Promise<void>;
  selectText(elementIndex: number, text: string, options?: AXSelectTextOptions): Promise<void>;
  setValue(elementIndex: number, value: string): Promise<void>;
  snapshot(): Promise<{ snapshotId: string; state: string }>;
  typeText(elementIndex: null | number, text: string): Promise<void>;
  write(mode?: "state", options?: AXStateOptions): Promise<void>;
  write(mode: "screenshot"): Promise<void>;
  write(mode: "both", options?: AXStateOptions): Promise<void>;
}

export interface ContentAPI {
  export(): Promise<string>;
  exportGsuite(type: "pdf" | "md" | "xlsx" | "csv" | "docx" | "pptx"): Promise<string>;
  exportYouTubeTranscript(): Promise<string | { status: "ad_playing" } | { message: string; status: "login_required" }>;
}

export interface CUAAPI {
  click(options: ClickOptions): Promise<void>;
  double_click(options: DoubleClickOptions): Promise<void>;
  downloadMedia(options: CuaDownloadMediaOptions): Promise<void>;
  drag(options: DragOptions): Promise<void>;
  keypress(options: KeypressOptions): Promise<void>;
  move(options: MoveOptions): Promise<void>;
  scroll(options: ScrollOptions): Promise<void>;
  type(options: TypeOptions): Promise<void>;
}

export interface DomCUAAPI {
  click(options: DomClickOptions): Promise<void>;
  double_click(options: DomClickOptions): Promise<void>;
  downloadMedia(options: DomDownloadMediaOptions): Promise<void>;
  get_visible_dom(): Promise<unknown>;
  keypress(options: DomKeypressOptions): Promise<void>;
  scroll(options: DomScrollOptions): Promise<void>;
  type(options: DomTypeOptions): Promise<void>;
}

export interface PlaywrightAPI {
  domSnapshot(): Promise<string>;
  elementInfo(options: ElementInfoOptions): Promise<Array<ElementInfo>>;
  elementScreenshot(options: ElementScreenshotOptions): Promise<Uint8Array>;
  evaluate<TResult, TArg>(pageFunction: PlaywrightEvaluateFunction<TArg, TResult>, arg?: TArg, options?: PlaywrightEvaluateOptions): Promise<TResult>;
  expectNavigation<T>(action: () => Promise<T>, options?: { timeout?: number; url?: string; waitUntil?: LoadState }): Promise<T>;
  frameLocator(frameSelector: string): PlaywrightFrameLocator;
  getByLabel(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  getByPlaceholder(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  getByRole(role: string, options?: { exact?: boolean; name?: TextMatcher }): PlaywrightLocator;
  getByTestId(testId: TextMatcher): PlaywrightLocator;
  getByText(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  locator(selector: string): PlaywrightLocator;
  waitForEvent(event: "download", options?: WaitForEventOptions): Promise<PlaywrightDownload>;
  waitForEvent(event: "filechooser", options?: WaitForEventOptions): Promise<PlaywrightFileChooser>;
  waitForLoadState(options?: PageWaitForLoadStateOptions): Promise<void>;
  waitForTimeout(timeoutMs: number): Promise<void>;
  waitForURL(url: string, options?: PageWaitForURLOptions): Promise<void>;
}

export interface PlaywrightFrameLocator {
  frameLocator(frameSelector: string): PlaywrightFrameLocator;
  getByLabel(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  getByPlaceholder(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  getByRole(role: string, options?: { exact?: boolean; name?: TextMatcher }): PlaywrightLocator;
  getByTestId(testId: TextMatcher): PlaywrightLocator;
  getByText(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  locator(selector: string): PlaywrightLocator;
}

export interface PlaywrightLocator {
  all(): Promise<Array<PlaywrightLocator>>;
  allTextContents(options?: { timeout?: number }): Promise<Array<string>>;
  and(locator: PlaywrightLocator): PlaywrightLocator;
  check(options?: LocatorCheckOptions): Promise<void>;
  click(options?: LocatorClickOptions): Promise<void>;
  count(): Promise<number>;
  dblclick(options?: LocatorClickOptions): Promise<void>;
  downloadMedia(options?: LocatorDownloadMediaOptions): Promise<string>;
  evaluate<TResult, TArg>(pageFunction: LocatorEvaluateFunction<TArg, TResult>, arg?: TArg, options?: PlaywrightEvaluateOptions): Promise<TResult>;
  evaluateAll<TResult, TArg>(pageFunction: LocatorEvaluateAllFunction<TArg, TResult>, arg?: TArg, options?: PlaywrightEvaluateOptions): Promise<TResult>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  filter(options?: LocatorFilterOptions): PlaywrightLocator;
  first(): PlaywrightLocator;
  getAttribute(name: string, options?: { timeout?: number }): Promise<null | string>;
  getByLabel(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  getByPlaceholder(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  getByRole(role: string, options?: { exact?: boolean; name?: TextMatcher }): PlaywrightLocator;
  getByTestId(testId: TextMatcher): PlaywrightLocator;
  getByText(text: TextMatcher, options?: { exact?: boolean }): PlaywrightLocator;
  innerText(options?: { timeout?: number }): Promise<string>;
  isEnabled(): Promise<boolean>;
  isVisible(): Promise<boolean>;
  last(): PlaywrightLocator;
  locator(selector: string, options?: LocatorLocatorOptions): PlaywrightLocator;
  nth(index: number): PlaywrightLocator;
  or(locator: PlaywrightLocator): PlaywrightLocator;
  press(value: string, options?: { timeout?: number }): Promise<void>;
  pressSequentially(value: string, options?: LocatorPressSequentiallyOptions): Promise<void>;
  selectOption(value: SelectOptionInput | Array<SelectOptionInput>, options?: { timeout?: number }): Promise<void>;
  setChecked(checked: boolean, options?: LocatorCheckOptions): Promise<void>;
  textContent(options?: { timeout?: number }): Promise<null | string>;
  type(value: string, options?: { timeout?: number }): Promise<void>;
  uncheck(options?: LocatorCheckOptions): Promise<void>;
  waitFor(options?: LocatorWaitForOptions): Promise<void>;
}

export interface PlaywrightDownload {
  path(options?: { timeout?: number }): Promise<null | string>;
}

export interface PlaywrightFileChooser {
  isMultiple(): boolean;
  setFiles(files: FileChooserFiles, options?: { timeout?: number }): Promise<void>;
}

export interface TabClipboardAPI {
  read(): Promise<Array<TabClipboardItem>>;
  readText(): Promise<string>;
  write(items: Array<TabClipboardItem>): Promise<void>;
  writeText(text: string): Promise<void>;
}

export interface TabDevAPI {
  logs(options?: TabDevLogsOptions): Promise<Array<TabDevLogEntry>>;
}

export interface AlertDialog {
  type: "alert";
  dismiss(): Promise<void>;
}

export interface BeforeUnloadDialog {
  type: "beforeunload";
  dismiss(): Promise<void>;
}

export interface BrowserAuthTabCapability {
  info: CapabilityInfo;
  id: string;
  documentation(): Promise<string>;
  fillCredentials(options: { fields: Array<{ element_index: number; label: "other" | "password" | "email" | "phone" | "username" | "otp" }>; handle: string; resume?: undefined; snapshot_id?: string; submit?: { element_index: number } } | { fields: Array<{ element_index: number; label: "other" | "password" | "email" | "phone" | "username" | "otp" }>; handle?: undefined; resume: true; snapshot_id?: string; submit?: { element_index: number } }): Promise<{ credential_handle?: string; handle?: string; locator_error?: { field_id: string; reason: "not_user_visible" }; reason?: "user_took_over"; selected_option?: string; status: "unknown" | "unavailable" | "page_changed" | "declined" | "submitted" | "origin_changed" | "submission_failed" | "locator_invalid" | "cancelled" | "expired" | "submission_timed_out" | "filled"; submission_diagnostics?: { attempt_events?: Array<{ field_index?: number; kind: "prompt_completed" | "field_fill_started" | "field_fill_completed" | "field_fill_uncertain" | "url_changed" | "document_changed" | "frame_changed" | "reinspection_started" | "reinspection_succeeded" | "reinspection_failed" | "site_request" | "site_navigation" | "site_submission_verified" | "submit_started" | "attempt_completed"; method?: "other" | "get" | "post"; origin_relation?: "other" | "same" | "cross"; outcome?: "unavailable" | "page_changed" | "submitted" | "origin_changed" | "submission_failed" | "locator_invalid" | "prompt_changed"; phase: "prompt" | "settled" | "filling" | "before_submit" | "submitting"; reinspection?: number; request_class?: "main_document" | "background"; sequence: number }>; dropped_attempt_events?: number; first_rejection?: { outcome: "origin_changed" | "submission_failed"; reason: "other" | "request_url_invalid" | "request_scheme" | "request_origin" | "paused_iframe" | "iframe_origin" | "child_frame_origin"; request_class: "other" | "main_document" | "background"; submission_phase: "pending" | "settled" | "not_applicable" }; request_id: string; schema_version: 1; submission_mode: "ordinary" | "private"; terminal_rejection?: { outcome: "origin_changed" | "submission_failed"; reason: "other" | "request_url_invalid" | "request_scheme" | "request_origin" | "paused_iframe" | "iframe_origin" | "child_frame_origin"; request_class: "other" | "main_document" | "background"; submission_phase: "pending" | "settled" | "not_applicable" } } }>;
  request(options: BrowserAuthRequestOptions): Promise<{ credential_handle?: string; locator_error?: { field_id: string; reason: "not_user_visible" }; reason?: "user_took_over"; selected_option?: string; status: "unknown" | "unavailable" | "page_changed" | "declined" | "submitted" | "origin_changed" | "submission_failed" | "locator_invalid" | "cancelled" | "expired"; submission_diagnostics?: { attempt_events?: Array<{ field_index?: number; kind: "prompt_completed" | "field_fill_started" | "field_fill_completed" | "field_fill_uncertain" | "url_changed" | "document_changed" | "frame_changed" | "reinspection_started" | "reinspection_succeeded" | "reinspection_failed" | "site_request" | "site_navigation" | "site_submission_verified" | "submit_started" | "attempt_completed"; method?: "other" | "get" | "post"; origin_relation?: "other" | "same" | "cross"; outcome?: "unavailable" | "page_changed" | "submitted" | "origin_changed" | "submission_failed" | "locator_invalid" | "prompt_changed"; phase: "prompt" | "settled" | "filling" | "before_submit" | "submitting"; reinspection?: number; request_class?: "main_document" | "background"; sequence: number }>; dropped_attempt_events?: number; first_rejection?: { outcome: "origin_changed" | "submission_failed"; reason: "other" | "request_url_invalid" | "request_scheme" | "request_origin" | "paused_iframe" | "iframe_origin" | "child_frame_origin"; request_class: "other" | "main_document" | "background"; submission_phase: "pending" | "settled" | "not_applicable" }; request_id: string; schema_version: 1; submission_mode: "ordinary" | "private"; terminal_rejection?: { outcome: "origin_changed" | "submission_failed"; reason: "other" | "request_url_invalid" | "request_scheme" | "request_origin" | "paused_iframe" | "iframe_origin" | "child_frame_origin"; request_class: "other" | "main_document" | "background"; submission_phase: "pending" | "settled" | "not_applicable" } } }>;
  requestCredentials(request: { element_index: number; type: "username_password"; usernameType: "email" | "phone" | "username" } | { element_index: number; type: "password"; username?: string } | { otpHandle: string; type: "otp" }): Promise<{ handle: string; status: "ready" } | { status: "unavailable" | "page_changed" | "declined" | "origin_changed" | "locator_invalid" | "cancelled" | "expired" }>;
}

export interface ConfirmDialog {
  type: "confirm";
  accept(): Promise<void>;
  dismiss(): Promise<void>;
}

export interface Documentation {
  get(name: string): Promise<string>;
}

export interface PromptDialog {
  type: "prompt";
  accept(text: string): Promise<void>;
  dismiss(): Promise<void>;
}

export type BrowserCapabilityCollection = {
  get(id: string): Promise<unknown>;
  list(): Promise<Array<{ id: string; description: string }>>;
};

export interface BrowserHistoryOptions {
  from?: string | Date;
  limit?: number;
  queries?: Array<string>;
  to?: string | Date;
}

export interface BrowserHistoryEntry {
  dateVisited: string;
  title?: string;
  url: string;
}

export interface BrowserWindowInfo {
  id: string;
  name?: string;
  tabs: Array<Partial<Pick<TabInfo, "id" | "url" | "title">> & { active: boolean; claimStatus?: "unclaimed" | "thisSession" | "otherSession" }>;
}

export interface BrowserUserTabInfo {
  id: string;
  lastOpened?: string;
  providerTabId?: string;
  tabGroup?: string;
  title?: string;
  url?: string;
}

export type BrowserUserTabContext = { fileId: string; fileName: string; kind: "library_file"; libraryFileId: string; mimeType: string; title: string; url: string } | { kind: "text"; text: string; title: string; truncated: boolean; url: string } | { data: Uint8Array; fileName: string; kind: "document"; mimeType: string; title: string; url: string };

export interface TabsContentOptions {
  contentType: TabsContentType;
  timeoutMs?: number;
  urls: Array<string>;
}

export interface TabsContentResult {
  content: null | string;
  title: null | string;
  url: string;
}

export interface TabInfo {
  id: string;
  providerTabId?: string;
  title?: string;
  url?: string;
}

export type TabCapabilityCollection = {
  get(id: string): Promise<unknown>;
  list(): Promise<Array<{ id: string; description: string }>>;
};

export type Dialog = AlertDialog | BeforeUnloadDialog | ConfirmDialog | PromptDialog;

export type ScreenshotOptions = {
  clip?: ClipRect;
  fullPage?: boolean;
};

export type AXPoint = [unknown, unknown];

export type AXClickOptions = {
  clickCount?: number;
  duration?: number;
  key?: string;
  mouseButton?: AXMouseButton;
};

export type AXStateOptions = {
  disableDiffing?: boolean;
};

export type AXPasteOptions = {
  format?: "text" | "md" | "html";
};

export type AXPressKeyOptions = {
  duration?: number;
};

export type AXDirection = "up" | "down" | "left" | "right" | "u" | "d" | "l" | "r";

export type AXSelectTextOptions = {
  prefix?: string;
  selectionType?: AXSelectionType;
  suffix?: string;
};

export type ClickOptions = {
  button?: number;
  keypress?: Array<string>;
  x: number;
  y: number;
};

export type DoubleClickOptions = {
  keypress?: Array<string>;
  x: number;
  y: number;
};

export type CuaDownloadMediaOptions = {
  timeoutMs?: number;
  x: number;
  y: number;
};

export type DragOptions = {
  keys?: Array<string>;
  path: Array<{ x: number; y: number }>;
};

export type KeypressOptions = {
  duration?: number;
  keys: Array<string>;
};

export type MoveOptions = {
  keys?: Array<string>;
  x: number;
  y: number;
};

export type ScrollOptions = {
  keypress?: Array<string>;
  scrollX: number;
  scrollY: number;
  x: number;
  y: number;
};

export type TypeOptions = {
  text: string;
};

export type DomClickOptions = {
  node_id: string;
};

export type DomDownloadMediaOptions = {
  node_id: string;
  timeoutMs?: number;
};

export type DomKeypressOptions = {
  keys: Array<string>;
};

export type DomScrollOptions = {
  node_id?: string;
  x: number;
  y: number;
};

export type DomTypeOptions = {
  text: string;
};

export type ElementInfoOptions = {
  includeNonInteractable?: boolean;
  x: number;
  y: number;
};

export type ElementInfo = {
  ariaName?: string | null;
  boundingBox?: ElementInfoRect | null;
  nodeId?: number | null;
  preview: string;
  role?: string | null;
  selector: ElementInfoSelector;
  tagName: string;
  testId?: string | null;
  visibleText?: string | null;
};

export type ElementScreenshotOptions = {
  includeNonInteractable?: boolean;
  x: number;
  y: number;
};

export type PlaywrightEvaluateFunction<TArg, TResult> = string | ((arg: TArg) => TResult | Promise<TResult>);

export type PlaywrightEvaluateOptions = {
  timeout?: number;
};

export type LoadState = "load" | "domcontentloaded" | "networkidle";

export type TextMatcher = string | RegExp;

export type WaitForEventOptions = {
  timeout?: number;
};

export type PageWaitForLoadStateOptions = {
  state?: LoadState;
  timeout?: number;
};

export type PageWaitForURLOptions = {
  timeout?: number;
  waitUntil?: WaitUntil;
};

export type LocatorCheckOptions = {
  force?: boolean;
  timeout?: number;
};

export type LocatorClickOptions = {
  button?: MouseButton;
  force?: boolean;
  modifiers?: Array<KeyboardModifier>;
  timeout?: number;
};

export type LocatorDownloadMediaOptions = {
  timeout?: number;
};

export type LocatorEvaluateFunction<TArg, TResult> = string | ((element: Element, arg: TArg) => TResult | Promise<TResult>);

export type LocatorEvaluateAllFunction<TArg, TResult> = string | ((elements: Array<Element>, arg: TArg) => TResult | Promise<TResult>);

export type LocatorFilterOptions = {
  has?: PlaywrightLocator;
  hasNot?: PlaywrightLocator;
  hasNotText?: TextMatcher;
  hasText?: TextMatcher;
  visible?: boolean;
};

export type LocatorLocatorOptions = {
  has?: PlaywrightLocator;
  hasNot?: PlaywrightLocator;
  hasNotText?: TextMatcher;
  hasText?: TextMatcher;
};

export type LocatorPressSequentiallyOptions = {
  timeout?: number;
};

export type SelectOptionInput = string | SelectOptionDescriptor;

export type LocatorWaitForOptions = {
  state?: WaitForState;
  timeout?: number;
};

export type FileChooserFiles = string | Array<string>;

export type TabClipboardItem = {
  entries: Array<TabClipboardEntry>;
  presentationStyle?: "unspecified" | "inline" | "attachment";
};

export interface TabDevLogsOptions {
  filter?: string;
  levels?: Array<"error" | "debug" | "info" | "log" | "warn" | "warning">;
  limit?: number;
}

export interface TabDevLogEntry {
  level: "error" | "debug" | "info" | "log" | "warn";
  message: string;
  timestamp: string;
  url?: string;
}

export interface CapabilityInfo {
  description: string;
  id: string;
}

export type BrowserAuthRequestOptions = Omit<BrowserAuthHandoffOptions, "fields" | "options" | "submit"> & { fields: Array<BrowserAuthRequestField>; options?: Array<BrowserAuthRequestOption>; submit?: BrowserAuthRequestSubmit };

export type TabsContentType = "html" | "text" | "domSnapshot";

export type ClipRect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

export type AXMouseButton = "left" | "right" | "middle" | "l" | "r" | "m";

export type AXSelectionType = "text" | "cursor_before" | "cursor_after";

export type ElementInfoRect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

export type ElementInfoSelector = {
  candidates: Array<string>;
  frameSelectors?: Array<string>;
  primary?: string | null;
};

export type WaitUntil = LoadState | "commit";

export type MouseButton = "left" | "right" | "middle";

export type KeyboardModifier = "Alt" | "Control" | "ControlOrMeta" | "Meta" | "Shift";

export type SelectOptionDescriptor = {
  index?: number;
  label?: string;
  value?: string;
};

export type WaitForState = "attached" | "detached" | "visible" | "hidden";

export type TabClipboardEntry = {
  base64?: string;
  mimeType: string;
  text?: string;
};

export type BrowserAuthHandoffOptions = { origin: string; fields: BrowserAuthField[]; options?: BrowserAuthOption[]; submit?: BrowserAuthSubmit; account_identifier?: string; qr_code?: true; otpHandle?: string };

export type BrowserAuthRequestField = Omit<BrowserAuthField, "selector"> & { selector: BrowserAuthSelector };

export type BrowserAuthRequestOption = Omit<BrowserAuthOption, "selector"> & { selector?: BrowserAuthSelector };

export type BrowserAuthRequestSubmit = Omit<BrowserAuthSubmit, "selector"> & { selector: BrowserAuthSelector };

export type BrowserAuthField = { id: string; label: string; type: string; required: boolean; selector: string; autocomplete?: string | null };

export type BrowserAuthSelector = string | PlaywrightLocator;

export type BrowserAuthOption = { id: string; label: string; selector?: string; field_ids?: string[] };

export type BrowserAuthSubmit = { selector: string; action: "click" | "press_enter" };
