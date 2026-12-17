// Application configuration
export interface AppConfig {
  code: string;                    // e.g., 'cdk'
  name: string | LocalizedLabel;   // e.g., 'Czech Digital Library' or { cs: '...', en: '...' }
  contactEmail: string;            // Contact email
  logo?: string;                   // URL to the app/library logo
  logoDark?: string;               // URL to the dark-theme variant; falls back to `logo` when omitted
  adminClientUrl?: string;         // URL to admin client app
}

// API configuration
export interface ApiConfig {
  baseUrl: string;          // API base URL
  citationUrl?: string;     // Citation service API URL
  georefUrl?: string;       // Georeference annotations API base URL (Allmaps annotations)
  aiProxyUrl?: string;      // AI proxy API base URL (TTS, translation, summaries)
}

// Internationalization configuration
export interface I18nConfig {
  defaultLanguage: string;          // e.g., 'cs'
  fallbackLanguage: string;         // e.g., 'en'
  supportedLanguages: string[];     // e.g., ['cs', 'en', 'sk', 'de', 'pl']
}

// Analytics integration
export interface AnalyticsConfig {
  provider?: string;      // e.g., 'ga4'
  enabled: boolean;
  measurementId?: string; // For Google Analytics
  matomoUrl?: string;
  matomoSiteId?: string;
}

// Google Maps integration
export interface GoogleMapsConfig {
  enabled: boolean;
  apiKey?: string;
}

// Integrations configuration
export interface IntegrationsConfig {
  clientId?: string;         // Anonymous visitor identifier for analytics and services
  analytics?: AnalyticsConfig;
  googleMaps?: GoogleMapsConfig;
}

// Map provider choice for the map-based search browser
export type MapProvider = 'allmaps' | 'google';

// Feature flags
export interface FeaturesConfig {
  keycloak: boolean;
  mapSearch: boolean;
  mapProvider?: MapProvider;
  georef: boolean;
  ai: boolean;
  folders: boolean;
  /**
   * Internal-testing-only multi-library switch. Opt-in (defaults to `false`
   * when omitted): the client is otherwise configured for a single Kramerius
   * via `api.baseUrl`. Not shipped in the default config files or docs.
   */
  librarySwitch?: boolean;
  /**
   * Shows the "Download history" item in the user menu. Unlike the other
   * feature flags, this defaults to `false` when omitted (the feature is
   * opt-in), so it must be read directly rather than via `isFeatureEnabled`.
   */
  showExportHistory?: boolean;
}

// UI configuration
export interface UiConfig {
  cookiebar: boolean;
}

// Document export configuration — toggles the formats offered in the
// export section of the metadata sidebar. When every format is disabled,
// the export tab is hidden entirely.
export interface ExportConfig {
  print: boolean;
  jpeg: boolean;
  pdf: boolean;
  epub: boolean;
  txt: boolean;
  /**
   * Enables the "enrich with AI" toggle in the email export dialog for EPUB
   * and TXT exports. Not a standalone export format — see `enrichWithAI`
   * exclusion from `ExportFormat`.
   */
  enrichWithAI?: boolean;
  /**
   * Library codes whose backend runs the public worker that generates the
   * whole-document PDF and the EPUB/TXT exports. Matched against the library
   * serving the document (on CDK the selected `cdk.collection` source).
   * Elsewhere EPUB/TXT are hidden and PDF falls back to `/pdf/selection`.
   */
  publicWorkerLibraries?: string[];
}

// Export format keys (excludes non-format settings like `enrichWithAI`)
export type ExportFormat = Exclude<keyof ExportConfig, 'enrichWithAI' | 'publicWorkerLibraries'>;

// Viewer mode type
export type ViewerMode = 'book' | 'single';

// Viewer controls configuration
export interface ViewerControlsConfig {
  zoomIn: boolean;
  zoomOut: boolean;
  fullscreen: boolean;
  fitToScreen: boolean;
  fitToWidth: boolean;
  scrollMode: boolean;
  bookMode: boolean;
  rotate: boolean;
  selectArea: boolean;
}

// Selection controls configuration
export interface SelectionControlsConfig {
  text: boolean;
  export: boolean;
  share: boolean;
  /** Read aloud, translate and summarise the selected area. */
  ai?: boolean;
}

// Viewer configuration
export interface ViewerConfig {
  defaultMode: ViewerMode;
  availableModes: ViewerMode[];
  rememberLastMode: boolean;
  /**
   * Max number of IIIF tiles the viewer loads in parallel (OpenSeadragon
   * `imageLoaderLimit`). 0 or missing = unlimited (OpenSeadragon default).
   */
  imageLoaderLimit?: number;
  controls?: ViewerControlsConfig;
  selectionControls?: SelectionControlsConfig;
}

// Search configuration
export interface SearchConfig {
  doctypes: string[];
  filters?: string[];
  /**
   * Optional Solr `facet.threads` value used to parallelize faceting across
   * fields. Omitted from the query when unset. Use -1 for one thread per
   * facet field, or a positive number to cap the thread count.
   */
  facetThreads?: number;
}

// License access type
export type LicenseAccessType = 'open' | 'terminal' | 'login';

// Localized label
export interface LocalizedLabel {
  [lang: string]: string;
}

// License actions configuration
export interface LicenseActionsConfig {
  pdf: boolean;
  print: boolean;
  jpeg: boolean;
  text: boolean;
  textMode: boolean;
  citation: boolean;
  metadata: boolean;
  share: boolean;
  selection: boolean;
  crop: boolean;
}

export interface LicenseMessagePage {
  key: 'unauthenticated' | 'unauthorized' | 'available';
  page: LocalizedLabel;
}

/**
 * Watermark configuration — drawn *onto* the scanned page in the IIIF viewer.
 *
 * The watermark is anchored to the image, not to the viewer window: it keeps its
 * place on the page and grows and shrinks with it as the reader zooms, the way a
 * stamp printed on the scan would. It is also clipped to the page, so the grey
 * area around a zoomed-out scan stays clean.
 *
 * ## Layout
 *
 * `rowCount` × `colCount` divide the **page itself** into equal cells, and one
 * watermark is centred in each. With the default 1×1 there is a single
 * watermark in the middle of the page.
 *
 * ## Sizing: what `scale` means
 *
 * **`scale` is the fraction of its cell's width that the watermark spans.**
 *
 *   - `scale: 1.0` — spans the full width of its cell
 *   - `scale: 0.5` — spans half the width of its cell
 *   - `scale: 0.25` — spans a quarter of the width of its cell
 *
 * With the default 1×1 grid a cell *is* the whole page, so `scale: 1.0` stretches
 * the watermark across the entire page width and `scale: 0.5` across half of it.
 * On a 3×3 grid each cell is a third of the page, so `scale: 1.0` makes each of
 * the nine watermarks a third of the page wide (they touch), and `scale: 0.5` a
 * sixth (they sit apart).
 *
 * This is deliberately independent of both the scan's resolution and the logo
 * file's pixel dimensions, so the same config renders the same relative size on
 * every document and the result can be predicted while writing the config.
 * (The previous client sized watermarks relative to a hard-coded 2000px
 * reference height, which made identical configs render at different sizes
 * depending on how large the scan happened to be.)
 *
 * For images the aspect ratio is preserved, with the height capped at the same
 * fraction of the cell height so a tall logo cannot outgrow its cell. For text,
 * the font is sized so the string spans `scale` of the cell width — so a long
 * string is set smaller than a short one in order to occupy the same width.
 */
export interface LicenseWatermarkConfig {
  type: 'image' | 'text';
  opacity?: number;           // 0–1, default 0.15
  rowCount?: number;          // grid rows over the page, default 3
  colCount?: number;          // grid columns over the page, default 3
  probability?: number;       // 0–100 chance per cell, default 100; rolled once per page
  rotation?: number;          // degrees, counter-clockwise; default 0 (upright)
  /**
   * Fraction of the cell width the watermark spans; default 1.0 (full cell width).
   * See the sizing notes above — applies to both image and text watermarks.
   */
  scale?: number;
  // Image mode
  logo?: string;              // URL to image
  // Text mode
  staticText?: string | LocalizedLabel; // localized text to display
  /**
   * Legacy text sizing in image pixels, used only when `scale` is absent.
   * Prefer `scale`, whose size is predictable across documents.
   */
  fontSize?: number;
  color?: string;             // CSS color, default 'rgba(0,0,0,0.5)'
}

// License bar configuration — shown in detail view when document has one of the listed licenses
export interface LicenseBarConfig {
  licenses: string[];      // license IDs that trigger the bar
  text: LocalizedLabel;    // localized bar text
  logo?: string;           // optional logo URL
  link?: string;           // optional URL opened on bar click
}

// "Provided by" entry shown in metadata section when a runtime license matches.
export interface LicenseProvidedByConfig {
  display: boolean;   // when false, license is excluded from the "provided under license" section
  imageUrl?: string;  // optional logo to render next to the license name
  url?: string;       // optional link target for the license name/logo
}

// Single license configuration
export interface LicenseConfig {
  id: string;
  accessType: LicenseAccessType;
  isOnline: boolean;
  label: LocalizedLabel;
  messagePages?: LicenseMessagePage[];
  instructionPage?: LocalizedLabel;
  actions: LicenseActionsConfig;
  bar?: LicenseBarConfig;       // optional info bar shown in detail view
  watermark?: LicenseWatermarkConfig; // optional watermark overlay in IIIF viewer
  providedBy?: LicenseProvidedByConfig; // when set, display this license in the metadata "provided under license" section
  /**
   * Source-scoped variant: id of the base license this entry overrides.
   * Present only on variants (`<base>__<source>`, e.g. `onsite__mzk`), which carry
   * per-member-library texts. Variants are excluded from every license list
   * (facets, ordering, access-type lookups) — see `license-variants.ts`.
   */
  base?: string;
}

// Licenses configuration (ordered array of license configs)
export type LicensesConfig = LicenseConfig[];

// Localized content — single URL or array of URLs per language
export interface LocalizedContent {
  [lang: string]: string | string[];
}

// Configurable content page
export interface PageConfig {
  id: string;
  label?: LocalizedLabel;
  content: LocalizedContent;
  showInHeader?: boolean;
}

// Home section link item
export interface HomepageLinkItem {
  label: string | LocalizedLabel;
  type?: string;
  url: string;
  icon?: string;
  count?: number;
}

// Suggested search tag item
export interface SuggestedSearchTagItem {
  text: string | LocalizedLabel;
  filter: string;
}

// Home section configuration
export interface HomepageSectionConfig {
  type: 'periodicals' | 'books' | 'genres' | 'document-types' | 'featured-documents' | 'link-tiles' | 'suggested-tags';
  title: string | LocalizedLabel;
  items?: Record<string, any>[];
  pids?: string[];
  hideIfEmpty?: boolean;
  visible?: boolean;
  comment?: string;
  sectionUrl?: string;
  buttonText?: string | LocalizedLabel;
  cardVariant?: 'default' | 'portrait';
  categories?: HomepageLinkItem[];
  showCount?: boolean;
  tags?: SuggestedSearchTagItem[];
  /** HTML anchor of the section: `/#<anchor>` scrolls to it, so a curated list can be linked. */
  anchor?: string;
}

// Footer configuration — localized HTML, one URL per language.
// Rendered as raw HTML (like content pages); resolved through the language
// fallback chain (e.g. sk → cs → en).
export type FooterConfig = LocalizedContent;

// Exclusive-reader locks (lock licenses): a reader idle for `idleTimeoutSec` is
// warned for the last `warningSec` and then loses the lock to the next reader.
export interface LocksConfig {
  idleTimeoutSec: number;
  warningSec: number;
}

// Root configuration interface
// Client-side precomputation of the backend's "cover and content" runtime license.
// The license is evaluated per page by the backend (`items/{pid}/info`), so a locked
// document only shows which preview pages are open after each one is opened. When this
// rule is configured, pages that match it are shown as unlocked straight away.
// It must mirror the rule active in the backend: leave it out where the backend does not
// open covers, otherwise covers would look unlocked while they are not (issue #121).
export interface CoverAndContentRuleConfig {
  pageTypes: string[];          // Solr `page.type` values the rule opens, e.g. 'frontCover' (case-insensitive)
  rootModels: string[];         // root models (title types) the rule applies to, e.g. 'monograph'
  excludedSources?: string[];   // CDK member libraries (cdk.collection) where it does not apply
}

export interface AppConfiguration {
  app: AppConfig;
  api: ApiConfig;
  i18n: I18nConfig;
  integrations?: IntegrationsConfig;
  features: FeaturesConfig;
  ui: UiConfig;
  export: ExportConfig;
  viewer: ViewerConfig;
  search?: SearchConfig;
  licenses: LicensesConfig;
  pages?: PageConfig[];
  homeSections?: HomepageSectionConfig[];
  homepageTitle?: LocalizedLabel;
  homepageSubtitle?: LocalizedLabel;
  footer?: FooterConfig;
  locks: LocksConfig;
  coverAndContentRule?: CoverAndContentRuleConfig;
}
