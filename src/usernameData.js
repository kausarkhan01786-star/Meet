export function normalizeUsername(value) {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/^@/, "")
    : "";
}

export function isValidUsername(value) {
  const username = normalizeUsername(value);
  return /^[a-z0-9](?:[a-z0-9._]{1,22}[a-z0-9])$/.test(username);
}

export function createUsernameBase(displayName, email = "") {
  const fromName =
    typeof displayName === "string"
      ? displayName
          .normalize("NFKD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ".")
          .replace(/^\.+|\.+$/g, "")
          .slice(0, 24)
          .replace(/[._]+$/g, "")
      : "";
  if (isValidUsername(fromName)) return fromName;
  const emailName = normalizeUsername(email.split("@")[0])
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9._]/g, "")
    .slice(0, 24)
    .replace(/[._]+$/g, "");
  if (isValidUsername(emailName)) return emailName;
  return "meeting.user";
}
