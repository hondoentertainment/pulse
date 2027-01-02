/**
 * Figma AI Enhance 2026-09 chrome. Near-black page, #17171a cards, cyan CTAs.
 */
export const UX_PAGE = 'bg-background text-foreground';
export const UX_SURFACE = 'bg-card';
export const UX_RAISED = 'bg-muted';
export const UX_HAIRLINE = 'border-border';
export const UX_META = 'text-[13px] text-muted-foreground';
export const UX_NAME = 'font-bold tracking-tight text-foreground';
export const UX_BODY = 'text-[15px] leading-5 text-foreground';
export const UX_PILL_IDLE = 'border border-border bg-card text-muted-foreground';
/** Selected filter chips use the cyan signal tint. */
export const UX_PILL_ACTIVE =
  'border border-[rgba(115,209,255,0.55)] bg-[rgba(115,209,255,0.18)] text-accent';
export const UX_CTA =
  'h-12 w-full rounded-[14px] bg-primary text-[15px] font-semibold text-primary-foreground hover:bg-primary/90';
export const UX_CTA_INVERT =
  'h-12 w-full rounded-[14px] border border-border bg-card text-[15px] font-semibold text-foreground hover:bg-muted';
export const UX_CARD = 'rounded-2xl border border-border bg-card shadow-none';
export const UX_FAB =
  'fixed right-4 z-[60] bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] flex h-14 w-14 items-center justify-center rounded-full bg-primary text-[28px] font-bold leading-none text-primary-foreground shadow-[0_8px_24px_rgba(115,209,255,0.28)]';
export const UX_TIMELINE_ROW = 'flex w-full gap-3 border-b border-border px-0 py-3 text-left';

export type MapHomeSurface = 'tonight' | 'live' | 'map';
