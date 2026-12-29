export const RESOURCE_SECTIONS = ["images", "volumes", "networks", "build-cache"] as const;
export type ResourceSection = (typeof RESOURCE_SECTIONS)[number];

export function parseResourceSection(value: string | undefined): ResourceSection {
  return RESOURCE_SECTIONS.find((section) => section === value) ?? "images";
}
