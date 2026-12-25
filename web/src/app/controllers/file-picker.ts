// The two hidden file inputs of the Files pane (views/files/index.tsx), which "Upload files" and "Upload a folder" press
// from any menu.
const inputs: Record<PickerKind, HTMLInputElement | null> = { files: null, folder: null };

export type PickerKind = "files" | "folder";

/** The Files pane's input for `kind`, or null when it is unmounted. */
export function setPicker(kind: PickerKind, input: HTMLInputElement | null) {
  inputs[kind] = input;
}

/** Open the browser's own file dialog. */
export const pickUpload = (kind: PickerKind) => inputs[kind]?.click();
