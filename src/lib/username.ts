/** Normalize the school-local part of a ChapChap handle before validation. */
export function normalizeSchoolUsername(value: string): string {
  return value.trim().toLowerCase()
}

/** Migration 003's handle rule, including its 63-character PostgreSQL limit. */
export function isValidSchoolUsername(value: string): boolean {
  return value.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value)
}
