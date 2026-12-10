// Shared data shapes for every phase. Fields for later phases are optional so
// records created now stay valid when those phases land.

export type Classification = 'serif' | 'sans' | 'mono' | 'display' | 'script' | 'unknown';

export type SourceKind =
  | 'google' // fonts.gstatic.com / fonts.googleapis.com
  | 'adobe' // use.typekit.net / p.typekit.net
  | 'bunny' // fonts.bunny.net
  | 'self-hosted' // same site as the page
  | 'cdn' // another host
  | 'embedded' // data: URI inside CSS
  | 'script' // added with the FontFace API, no URL visible
  | 'system' // installed on this computer, not a web font
  | 'image' // named in an image (a social post), no file
  | 'unknown';

export type LicenseType = 'OFL' | 'APACHE' | 'UFL' | 'free-other' | 'system' | 'commercial' | 'unknown';

export type Role = 'heading' | 'body' | 'button' | 'link' | 'nav' | 'code' | 'caption';

export const ROLES: Role[] = ['heading', 'body', 'button', 'link', 'nav', 'code', 'caption'];

/** One @font-face that belongs to a family. */
export interface FaceFile {
  url: string | null;
  format: string | null;
  weight: string;
  style: string;
  unicodeRange: string | null;
  status?: FontFaceLoadStatus;
}

export interface TypeSample {
  fontSize: number;
  fontWeight: string;
  fontStyle: string;
  lineHeight: string;
  letterSpacing: string;
  color: string;
}

/** A font actually rendered on the page, with how it is used. */
export interface PageFontUsage {
  key: string;
  family: string;
  /** Readable name (build-tool renames cleaned up). */
  displayName: string;
  /** The matching Google Fonts family, if this font is in the Google Fonts catalogue. */
  catalogFamily: string | null;
  kind: 'web' | 'local' | 'generic';
  genericName?: string;
  source: SourceKind;
  sourceHost?: string | null;
  files: FaceFile[];
  declaredStacks: string[];
  roles: Partial<Record<Role, number>>;
  elementCount: number;
  /** Separate fonts that are weights of this one family (e.g. "k-calibre-medium", "k-calibre-bold"). */
  memberFamilies?: string[];
  /** Style names taken from those fonts' names ("Medium", "Bold Italic"). */
  styleNames?: string[];
  /** How many of those elements cannot be seen right now (closed menus, fading-in text, screen-reader text). */
  hiddenCount: number;
  /** In the site's styles but not drawn yet: its text loads further down the page. */
  laterOnPage?: boolean;
  weights: string[];
  styles: string[];
  sizes: number[];
  sample: TypeSample;
  /** Families named earlier in the CSS that never loaded and fell back to this one. */
  fellBackFrom: string[];
  classification: Classification;
  licenseType: LicenseType;
  designers: string[];
}

export interface NotLoadedFont {
  family: string;
  /** failed: declared as a web font but it did not load. missing: not a web font here and not installed. */
  reason: 'failed' | 'missing';
  fellBackTo: string;
  count: number;
}

export interface PageScan {
  url: string;
  host: string;
  title: string;
  scannedAt: number;
  elementCount: number;
  truncated: boolean;
  fonts: PageFontUsage[];
  notLoaded: NotLoadedFont[];
  /** Icon fonts (they draw symbols, not text). Named here, left out of the list. */
  iconFonts: string[];
  /** Words drawn as pictures (SVG or images), which have no font to read. */
  pictureText?: { count: number; examples: string[] };
}

/** What the hover tooltip shows for one element. */
export interface ElementFontInfo {
  /** For showing the size in rem and em. */
  rootSize?: number;
  parentSize?: number;
  family: string;
  displayName: string;
  catalogFamily: string | null;
  kind: 'web' | 'local' | 'generic';
  genericName?: string;
  source: SourceKind;
  sourceHost?: string | null;
  declared: string[];
  fellBackFrom: string[];
  role: Role;
  tag: string;
  weight: string;
  style: string;
  fontSize: number;
  lineHeight: string;
  letterSpacing: string;
  color: string;
  capHeight: number | null;
  xHeight: number | null;
  licenseType: LicenseType;
  classification: Classification;
}

/** Facts read from the font file itself. */
export interface ParsedFontFile {
  format: string;
  familyName: string | null;
  subfamilyName: string | null;
  fullName: string | null;
  version: string | null;
  manufacturer: string | null;
  designer: string | null;
  vendorUrl: string | null;
  designerUrl: string | null;
  licenseDescription: string | null;
  licenseUrl: string | null;
  copyright: string | null;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number | null;
  xHeight: number | null;
  glyphCount: number;
  characterCount: number;
  /** Every Unicode code point the file has a glyph for (sorted). */
  codepoints?: number[];
  /** Measured proportions (see shape.ts). Null when the file lacks the letters needed. */
  shape?: import('./shape').Shape | null;
  isFixedPitch: boolean;
  panose: number[] | null;
  familyClass: number | null;
  weightClass: number | null;
  axes: { tag: string; name: string; min: number; max: number; default: number }[];
  classification: Classification;
  byteLength: number;
}

// ---------- Database records ----------

export interface FontRecord {
  id: string; // `${family}::${source}`
  family: string;
  displayName?: string;
  catalogFamily?: string | null;
  source: SourceKind;
  sourceHost?: string | null;
  classification: Classification;
  licenseType: LicenseType;
  designers: string[];
  foundry?: string | null;
  fileUrl?: string | null;
  format?: string | null;
  parsed?: ParsedFontFile | null;
  fileError?: string | null;
  declaredStack?: string | null;
  kind?: 'web' | 'local' | 'generic';
  genericName?: string;
  files?: FaceFile[];
  // Phase 2+
  coverage?: Record<string, { score: number; missing: string[] }> | null;
  updatedAt: number;
}

export interface SavedFont {
  id?: number;
  fontId: string;
  collectionIds: number[];
  notes: string;
  sitesSeen: string[];
  sample?: TypeSample | null;
  createdAt: number;
  updatedAt: number;
}

export interface Collection {
  id?: number;
  name: string;
  color: string;
  createdAt: number;
}

export interface Specimen {
  id?: number;
  fontId: string;
  screenshotIds: number[];
  pairing: string | null;
  notes: string;
  createdAt: number;
}

export interface Screenshot {
  id?: number;
  blob: Blob;
  pageUrl: string;
  createdAt: number;
}

export interface FontFile {
  url: string;
  bytes: ArrayBuffer;
  size: number;
  fetchedAt: number;
}

export interface ImageJob {
  id?: number;
  /** The cropped, prepared image the letters were read from. */
  image: Blob;
  createdAt: number;
  ocrText?: string;
  /** Closest matches, best first. */
  results?: { family: string; bold: boolean; score: number; reason: string }[];
  /** Where the image came from. */
  source?: 'page' | 'upload' | 'paste' | 'image';
  pageUrl?: string;
}

/** One distinct text style on a page (System tab). */
export interface TextStyle {
  id: string;
  /** Key of the font in the page scan. */
  fontKey: string;
  family: string;
  displayName: string;
  declared: string[];
  size: number;
  /** Line height in px, or null for "normal". */
  lineHeight: number | null;
  weight: string;
  style: string;
  /** Letter spacing in px (0 for normal). */
  letterSpacing: number;
  transform: string;
  tags: Record<string, number>;
  roles: Partial<Record<Role, number>>;
  count: number;
  sample: string;
  /** Space after a paragraph of this style (its most common bottom margin, px). */
  paragraphSpacing?: number;
}

export interface ReadabilityIssue {
  id: string;
  level: 'fail' | 'warn' | 'tip';
  title: string;
  detail: string;
  count: number;
  sample: string;
}

export interface DevFace {
  family: string;
  weight: string;
  style: string;
  status: string;
  display: string;
  url: string | null;
  format: string | null;
  unicodeRange: string | null;
}

export interface DevResource {
  url: string;
  bytes: number | null;
  ms: number;
}

export interface DevInfo {
  faces: DevFace[];
  resources: DevResource[];
  preloads: string[];
  googleCss: string[];
}

/** What the readability checks measured, whether or not they passed. */
export interface SystemMeasures {
  /** Lowest text contrast found (WCAG ratio) and its colours. */
  contrast: { ratio: number; text: string } | null;
  /** Smallest visible text, px. */
  smallest: number | null;
  /** Typical characters per line in paragraphs (the median). */
  perLine: number | null;
  /** Lightest weight used for text under 16px. */
  thinnest: number | null;
  /** Smallest letter spacing on all-caps text, em. Null when there is no all-caps text. */
  capsSpacing: number | null;
}

export interface SystemScan {
  styles: TextStyle[];
  issues: ReadabilityIssue[];
  dev: DevInfo;
  /** Older content scripts may not send it. */
  measures?: SystemMeasures;
  /** Width of the page when checked, in CSS px (the side panel makes it narrower). */
  viewportWidth?: number;
}

/** A specimen board: a set of saved fonts shown together (Library, Boards). */
export interface Board {
  id?: number;
  name: string;
  fontIds: string[];
  text: string;
  theme: 'light' | 'dark';
  createdAt: number;
  updatedAt: number;
}

/** A font seen on a site (Fonts I've seen). One record per font per site. */
export interface SeenFont {
  /** host|font key */
  id: string;
  host: string;
  /** The font's key in the page scan. */
  key: string;
  family: string;
  displayName: string;
  catalogFamily: string | null;
  kind: 'web' | 'local' | 'generic';
  classification: Classification;
  licenseType: LicenseType;
  roles: string[];
  firstSeen: number;
  lastSeen: number;
  /** How many times it was seen (one per page read). */
  visits: number;
  /** The last few pages it was on. */
  pages: { url: string; title: string }[];
}
