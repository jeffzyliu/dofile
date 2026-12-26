const inputs: Record<PickerKind, HTMLInputElement | null> = { files: null, folder: null };

type PickerKind = "files" | "folder";

export function setPicker(kind: PickerKind, input: HTMLInputElement | null) {
  inputs[kind] = input;
}

export const pickUpload = (kind: PickerKind) => inputs[kind]?.click();
