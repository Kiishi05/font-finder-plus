// All icons come from Hugeicons (free stroke-rounded set, MIT licence).
export {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Bookmark02Icon,
  Cancel01Icon,
  ContrastIcon,
  Copy01Icon,
  FigmaIcon,
  Delete02Icon,
  KeyboardIcon,
  PencilEdit01Icon,
  PinIcon,
  PlusSignIcon,
  Search01Icon,
  Settings02Icon,
  SourceCodeIcon,
  TextAlignCenterIcon,
  TextAlignLeftIcon,
  Tick02Icon,
  Target02Icon,
  GridViewIcon,
  Menu01Icon,
  ArrowUpRight01Icon,
  Cursor01Icon,
  Mouse01Icon,
  Cancel01Icon as CloseIcon,
  FolderAddIcon,
  Download01Icon,
  Share08Icon,
  Upload01Icon,
  DashboardSquare01Icon,
  Camera01Icon,
  RotateClockwiseIcon,
  PerspectiveIcon,
  ImageUploadIcon,
  ScanImageIcon,
  ImageCropIcon,
  ArrowReloadHorizontalIcon,
  StopCircleIcon,
  LanguageSquareIcon,
  Clock01Icon,
  PauseIcon,
  PlayIcon,
} from '@hugeicons/core-free-icons';

export type IconNode = readonly (readonly [string, Record<string, string | number>])[];

const camelToKebab = (s: string) => s.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());

/** Render an icon as an SVG string (for the content script, which has no React). */
export function iconSvg(icon: unknown, size = 16, strokeWidth = 1.5, filled = false): string {
  const nodes = icon as IconNode;
  const inner = nodes
    .map(([tag, attrs]) => {
      const a = Object.entries(attrs)
        .filter(([k]) => k !== 'key')
        .map(([k, v]) => {
          const name = camelToKebab(k);
          const val = name === 'stroke-width' ? strokeWidth : v;
          return `${name}="${val}"`;
        })
        .join(' ');
      if (filled && tag === 'path') return `<${tag} ${a} fill="currentColor"></${tag}>`;
      return `<${tag} ${a}></${tag}>`;
    })
    .join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${inner}</svg>`;
}

// settings icons
export { ViewIcon, ViewOffIcon } from '@hugeicons/core-free-icons';
// image icons
export { InformationCircleIcon, ImageNotFound01Icon } from '@hugeicons/core-free-icons';
// end image icons
// system icons
export { RefreshIcon as SysRefreshIcon, TextFontIcon as SysTextFontIcon } from '@hugeicons/core-free-icons';
// library icons
export {
  MoreHorizontalIcon as LibMoreIcon,
  FilterHorizontalIcon as LibFilterIcon,
  Edit02Icon as LibEditIcon,
  BookmarkAdd02Icon as LibBookmarkAddIcon,
  Folder01Icon as LibFolderIcon,
} from '@hugeicons/core-free-icons';
// Page tab icons
export {
  AlertCircleIcon,
  ArrowRight02Icon,
  CursorPointer01Icon,
  FileLockedIcon,
  MoreHorizontalIcon,
  PuzzleIcon,
  SearchRemoveIcon,
  WifiDisconnected01Icon,
} from '@hugeicons/core-free-icons';
// Dock and modern panel icons
export { SidebarRightIcon, RulerIcon, CursorPointer02Icon, WifiError01Icon, File01Icon, Settings01Icon } from '@hugeicons/core-free-icons';
// Image tab (redesign) icons
export {
  Cancel01Icon as ImgCloseIcon,
  CropIcon as ImgCropIcon,
  Image02Icon as ImgFileIcon,
  Undo02Icon as ImgResetIcon,
  StraightEdgeIcon as ImgStraightenIcon,
  Sun03Icon as ImgSunIcon,
} from '@hugeicons/core-free-icons';
// end Image tab (redesign) icons
// System tab redesign and Use with my fonts icons
export {
  MagicWand01Icon as SysMagicIcon,
  ClipboardPasteIcon as SysClipboardIcon,
  ArrowReloadHorizontalIcon as SysArrowReloadIcon,
  Undo02Icon as SysUndoIcon,
  Edit02Icon as SysEditIcon,
  ComputerIcon as SysComputerIcon,
} from '@hugeicons/core-free-icons';
// end System tab redesign icons
export { Globe02Icon } from '@hugeicons/core-free-icons';
