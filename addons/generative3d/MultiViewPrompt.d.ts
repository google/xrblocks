//#region src/addons/generative3d/MultiViewPrompt.d.ts
/**
 * Prompt construction for generating and iteratively editing pixel-aligned
 * 4-angle orthographic asset sheets and strips using Gemini Nano Banana 3.
 */
export declare const MULTI_VIEW_SHEET_SYSTEM_INSTRUCTION: string;
export declare const MULTI_VIEW_PERCEPTION_SYSTEM_INSTRUCTION: string;
export declare const MULTI_VIEW_EDIT_SYSTEM_INSTRUCTION: string;
/**
 * Sanitizes and trims a user prompt before embedding it into a generation or
 * edit prompt.
 */
export declare function normalizeObjectPrompt(prompt: string): string;
/**
 * Single-pass prompt: 4-column x 3-row (`4:3`) sheet containing albedo, depth,
 * and camera-space normal maps in a single 2K PNG.
 */
export declare function buildMultiViewSheetPrompt(objectDescription: string): string;
/**
 * Two-pass Step 1 prompt: 4-column x 1-row (`4:1`) transparent RGBA albedo
 * turnaround strip at 2K (`4096x1024`, i.e., `1024x1024` per angle).
 */
export declare function buildMultiViewAlbedoStripPrompt(objectDescription: string): string;
/**
 * Two-pass Step 2a prompt: converts a 4-view albedo strip into a pixel-locked
 * orthographic linear grayscale depth map strip (`4:1`).
 */
export declare function buildDepthFromAlbedoStripPrompt(): string;
/**
 * Two-pass Step 2b prompt: converts a 4-view albedo strip into a pixel-locked
 * camera-space OpenGL 3D surface normal map strip (`4:1`).
 */
export declare function buildNormalFromAlbedoStripPrompt(): string;
/**
 * Iterative edit prompt for updating an existing 4-view transparent albedo
 * strip while locking pose, scale, and unchanged details across all 4 angles.
 */
export declare function buildMultiViewAlbedoEditPrompt(editInstruction: string): string;
/**
 * Iterative edit prompt for updating an existing single-pass 4x3 sheet directly
 * across albedo, depth, and normal rows.
 */
export declare function buildMultiViewSheetEditPrompt(editInstruction: string): string;
//#endregion