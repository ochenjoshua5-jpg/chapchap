export function formatUploadSize(bytes: number) {
  const megabytes = bytes / 1_000_000
  return megabytes >= 1
    ? `${Number(megabytes.toFixed(1))} MB`
    : `${Math.round(bytes / 1_000)} KB`
}
