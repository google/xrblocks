/**
 * Prompt construction for generating and iteratively editing pixel-aligned
 * 4-angle orthographic asset sheets and strips using Gemini Nano Banana 3.
 */

export const MULTI_VIEW_SHEET_SYSTEM_INSTRUCTION =
  'You are a technical 3D asset lookdev renderer generating mathematically ' +
  'aligned orthographic turnaround sheets for 3D mesh reconstruction. ' +
  'Follow the exact grid layout with zero borders, zero padding lines, zero ' +
  'text labels, and pixel-perfect registration across views and maps.';

export const MULTI_VIEW_PERCEPTION_SYSTEM_INSTRUCTION =
  'You are a dense 3D perception renderer converting an orthographic 4-view ' +
  'turnaround strip into pixel-locked geometry maps. Preserve the exact ' +
  '4-column layout, object scale, position, and silhouettes pixel-for-pixel.';

export const MULTI_VIEW_EDIT_SYSTEM_INSTRUCTION =
  'You are a technical 3D asset lookdev editor updating an orthographic 4-view ' +
  'turnaround asset. Preserve the exact 4-column layout, camera angles, scale, ' +
  'and unchanged regions while applying the requested edit consistently across ' +
  'all four angles.';

/**
 * Sanitizes and trims a user prompt before embedding it into a generation or
 * edit prompt.
 */
export function normalizeObjectPrompt(prompt: string): string {
  const cleaned = prompt
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    throw new Error('Describe an object to generate.');
  }
  return cleaned.slice(0, 300);
}

const FOUR_COLUMN_SPEC = [
  'Columns from left to right (90-degree orthographic turntable steps around the vertical Y axis):',
  '- Column 1: Front view (0 degrees, facing straight toward the camera).',
  '- Column 2: Right side profile (90 degrees, viewing from the right side so the front of the object points toward the LEFT edge of the cell).',
  '- Column 3: Back view (180 degrees, directly opposite the front view).',
  '- Column 4: Left side profile (270 degrees, viewing from the left side so the front of the object points toward the RIGHT edge of the cell).',
];

/**
 * Single-pass prompt: 4-column x 3-row (`4:3`) sheet containing albedo, depth,
 * and camera-space normal maps in a single 2K PNG.
 */
export function buildMultiViewSheetPrompt(objectDescription: string): string {
  const subject = normalizeObjectPrompt(objectDescription);
  return [
    `Render a precise 4-column by 3-row orthographic 3D turnaround sheet of a single isolated 3D object: ${subject}.`,
    'The full 4:3 image is divided into exactly 12 equal square cells (4 columns wide by 3 rows tall) with NO grid lines, NO borders, NO margins, NO frames, NO watermarks, and NO text labels anywhere.',
    'All 4 columns use identical orthographic projection (zero perspective distortion), identical object scale, and identical vertical alignment (top and bottom of the object sit at the exact same vertical height across all 4 columns, filling about 82% of each cell centered cleanly inside its cell).',
    ...FOUR_COLUMN_SPEC,
    'Rows from top to bottom (each row MUST align pixel-for-pixel with the silhouette of the same column above and below it):',
    '- Row 1 (top): Clean flat-lit diffuse albedo color texture on a solid uniform neutral gray (#808080) background. Even shadowless studio illumination with no cast shadows, no ground plane, no reflections, and rich surface detail.',
    '- Row 2 (middle): Orthographic linear grayscale depth map on a pure solid black (#000000) background. Pure white (#FFFFFF) for the surface point closest to that camera, smooth continuous dark-gray shading for farther visible surfaces, and pure black (#000000) for all background pixels.',
    '- Row 3 (bottom): Camera-space OpenGL 3D surface normal map on a pure solid black (#000000) background. Standard camera-space RGB normal encoding where R encodes +X right (red on right-facing slopes, cyan on left-facing), G encodes +Y up (green on upward slopes, magenta on downward), and B encodes +Z toward the camera (neutral front-facing surface is periwinkle #8080FF).',
    'Keep the object solid, cohesive, and geometrically consistent across all four angles so it can be fused directly into a watertight 3D mesh.',
  ].join('\n');
}

/**
 * Two-pass Step 1 prompt: 4-column x 1-row (`4:1`) transparent RGBA albedo
 * turnaround strip at 2K (`4096x1024`, i.e., `1024x1024` per angle).
 */
export function buildMultiViewAlbedoStripPrompt(
  objectDescription: string
): string {
  const subject = normalizeObjectPrompt(objectDescription);
  return [
    `Render a precise 4-column by 1-row orthographic 3D turnaround strip of a single isolated 3D object: ${subject}.`,
    'The full 4:1 image is divided into exactly 4 equal square cells side-by-side with NO grid lines, NO borders, NO margins, NO ground plane, NO cast shadows, NO watermarks, and NO text labels.',
    'All 4 views use identical orthographic projection (zero perspective distortion), identical object scale, and identical vertical alignment (top and bottom of the object sit at the exact same height across all 4 cells, filling about 82% of each square cell centered cleanly).',
    ...FOUR_COLUMN_SPEC,
    'Render clean flat-lit diffuse albedo color (even shadowless studio lighting, rich surface detail, cohesive solid geometry across all 4 views) on a clean transparent background.',
  ].join('\n');
}

/**
 * Two-pass Step 2a prompt: converts a 4-view albedo strip into a pixel-locked
 * orthographic linear grayscale depth map strip (`4:1`).
 */
export function buildDepthFromAlbedoStripPrompt(): string {
  return [
    'Convert this exact 4-view orthographic turnaround strip into a pixel-aligned orthographic linear grayscale DEPTH MAP strip with the EXACT same 4-column layout, object scale, position, and silhouettes.',
    'Do not move, resize, crop, or alter the silhouette of any of the 4 views.',
    'Pure white (#FFFFFF) for the surface closest to the camera in each view, smooth continuous gray shading for farther visible surfaces, and pure solid black (#000000) for all background pixels.',
    'Zero grid lines, zero text, zero borders.',
  ].join('\n');
}

/**
 * Two-pass Step 2b prompt: converts a 4-view albedo strip into a pixel-locked
 * camera-space OpenGL 3D surface normal map strip (`4:1`).
 */
export function buildNormalFromAlbedoStripPrompt(): string {
  return [
    'Convert this exact 4-view orthographic turnaround strip into a pixel-aligned camera-space OpenGL 3D SURFACE NORMAL MAP strip with the EXACT same 4-column layout, object scale, position, and silhouettes.',
    'Do not move, resize, crop, or alter the silhouette of any of the 4 views.',
    'Standard OpenGL camera-space RGB normal encoding on a pure solid black (#000000) background: R = +X right, G = +Y up, B = +Z toward camera (neutral front-facing surface is periwinkle #8080FF).',
    'Zero grid lines, zero text, zero borders.',
  ].join('\n');
}

/**
 * Iterative edit prompt for updating an existing 4-view transparent albedo
 * strip while locking pose, scale, and unchanged details across all 4 angles.
 */
export function buildMultiViewAlbedoEditPrompt(
  editInstruction: string
): string {
  const edit = normalizeObjectPrompt(editInstruction);
  return [
    `Edit this exact 4-column orthographic turnaround strip: ${edit}.`,
    'Keep the exact 4-column layout (Front, Right, Back, Left), identical camera projection, identical scale, identical vertical alignment, and clean transparent background.',
    'Keep unchanged parts of the object locked and apply the requested modification consistently across all four angles so the updated object stays geometrically coherent in 3D.',
    'Zero grid lines, zero borders, zero text labels.',
  ].join('\n');
}

/**
 * Iterative edit prompt for updating an existing single-pass 4x3 sheet directly
 * across albedo, depth, and normal rows.
 */
export function buildMultiViewSheetEditPrompt(editInstruction: string): string {
  const edit = normalizeObjectPrompt(editInstruction);
  return [
    `Edit this exact 4-column by 3-row orthographic turnaround sheet: ${edit}.`,
    'Keep the exact 12-cell layout (Columns: Front, Right, Back, Left; Row 1: Albedo on #808080, Row 2: Depth on #000000, Row 3: OpenGL Normals on #000000), identical scale, identical alignment, and zero grid lines or text.',
    'Update Row 1 (albedo), Row 2 (depth), and Row 3 (normal) consistently across all four views while keeping unchanged parts locked.',
  ].join('\n');
}
