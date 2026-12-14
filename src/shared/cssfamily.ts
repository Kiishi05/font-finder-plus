// How to ask the browser for a font by name. Fonts built into the computer are
// often known by a name the browser does not accept: Apple's San Francisco is
// only reached through `system-ui`. Asking for "San Francisco" draws the
// fallback (Times) instead, which then gets measured and matched by mistake.

const SYSTEM_KEYWORDS: [RegExp, string][] = [
  [/^(?:san francisco|sf pro(?: (?:text|display))?|sf ui(?: (?:text|display))?|\.?sf ns(?: text| display)?|-apple-system|blinkmacsystemfont|system-ui|ui-sans-serif)$/i, 'system-ui, -apple-system, BlinkMacSystemFont'],
  [/^sf pro rounded$|^ui-rounded$/i, 'ui-rounded, "SF Pro Rounded"'],
  [/^(?:sf mono|ui-monospace)$/i, 'ui-monospace, "SF Mono"'],
  [/^(?:new york|ui-serif)$/i, 'ui-serif, "New York"'],
];

/** The CSS font-family value that draws this font (a quoted name, or a system keyword). */
export function cssFamily(name: string): string {
  const t = name.replace(/"/g, '').trim();
  const hit = SYSTEM_KEYWORDS.find(([re]) => re.test(t));
  return hit ? hit[1] : `"${t}"`;
}

/**
 * Can this computer draw the font? Compared against the "nothing" font: when the
 * widths are the same, the font is missing and only empty boxes would be drawn.
 */
export function canDraw(name: string, notdef = '"FFP NotDef"'): boolean {
  try {
    const c = document.createElement('canvas').getContext('2d');
    if (!c) return true;
    const text = 'abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ 0123456789';
    c.font = `40px ${notdef}`;
    const none = c.measureText(text).width;
    c.font = `40px ${cssFamily(name)}, ${notdef}`;
    return Math.abs(c.measureText(text).width - none) > 0.5;
  } catch {
    return true;
  }
}
