import type { Defect, Track } from "@/lib/api/client";

// Roll coordinates → pixels of the raw video frame (PLAN.md §6.1 step 5, inverse mapping). Boxes stay
// attached to the moving fabric because they are stored in roll coordinates and projected per frame:
//   y = along_cm × px_per_cm − roll_y_top_px[f] + view_y      x = across_cm × px_per_cm + fabric_x0_px[f] + view_x

export const YARD_CM = 91.44;

export type Box = { x0: number; y0: number; x1: number; y1: number };

/** The frame the video shows at ``mediaTime`` (seconds). */
export function frameAt(track: Track, mediaTime: number): number {
  const f = Math.round(mediaTime * track.fps);
  return Math.min(Math.max(f, 0), track.frame_count - 1);
}

/** Seek position for a frame: a little after its start, so the browser lands on that frame. */
export function timeOf(track: Track, frame: number): number {
  return (frame + 0.25) / track.fps;
}

/** Raw video width/height (the view region plus the simulator's label bar). */
export function rawSize(track: Track, video?: HTMLVideoElement | null): { w: number; h: number } {
  const [vx, , vw, vh] = track.view_region;
  const w = vx + vw;
  const ratio = video && video.videoWidth ? video.videoHeight / video.videoWidth : (vh + 36) / w;
  return { w, h: Math.round(w * ratio) };
}

/** The latest strip that contains the requested row (relative to the current strip). */
export function stripFrameAt(track: Track, frame: number, row: number): number | null {
  const target = track.roll_y_top_px[frame] + row;
  const height = track.view_region[3];
  for (let f = frame; f >= 0; f--) {
    const top = track.roll_y_top_px[f];
    if (top <= target && target < top + height) return f;
  }
  return null;
}

export function defectBox(d: Pick<Defect, "start_yd" | "end_yd" | "across_start_cm" | "across_end_cm">, track: Track, frame: number, historyPx = 0): Box {
  const ppc = track.px_per_cm;
  const [vx, vy] = track.view_region;
  const top = track.roll_y_top_px[frame];
  const y0 = d.start_yd * YARD_CM * ppc - top;
  const y1 = d.end_yd * YARD_CM * ppc - top;
  // In the composite view the box may sit on an older strip with a different fabric edge.
  const row = (y0 + y1) / 2;
  const xFrame = historyPx > 0 && row < 0 && row >= -historyPx ? stripFrameAt(track, frame, row) ?? frame : frame;
  const x0f = track.fabric_x0_px[xFrame];
  return {
    x0: d.across_start_cm * ppc + x0f + vx,
    x1: d.across_end_cm * ppc + x0f + vx,
    y0: y0 + vy,
    y1: y1 + vy,
  };
}

/** A line-scan camera's frames: strips far wider than high (each frame is the next strip of fabric). */
export function isLineScan(track: Track): boolean {
  const [, , vw, vh] = track.view_region;
  return vw > 4 * vh;
}

/** Is any part of the box inside the camera view (excluding the label bar)? */
export function inView(b: Box, track: Track): boolean {
  const [vx, vy, vw, vh] = track.view_region;
  return b.x1 >= vx && b.x0 <= vx + vw && b.y1 >= vy && b.y0 <= vy + vh;
}

/** Middle of the view along the roll, in yards: where the inspector is looking. */
export function viewCentreYd(track: Track, frame: number): number {
  return (track.top_yd[frame] + track.bottom_yd[frame]) / 2;
}

/** Find the frame that puts a roll position closest to the middle of the visible fabric. */
export function frameForYard(track: Track, yards: number, historyPx: number): number {
  const target = yards * YARD_CM * track.px_per_cm;
  const height = track.view_region[3];
  let best = 0;
  let bestEdge = Infinity;
  let bestCentre = Infinity;
  for (let f = 0; f < track.frame_count; f++) {
    const top = track.roll_y_top_px[f] - historyPx;
    const bottom = track.roll_y_top_px[f] + height;
    const edge = Math.max(top - target, target - bottom, 0);
    const centre = Math.abs(target - (top + bottom) / 2);
    if (edge < bestEdge || (edge === bestEdge && centre < bestCentre)) {
      best = f;
      bestEdge = edge;
      bestCentre = centre;
    }
  }
  return best;
}
