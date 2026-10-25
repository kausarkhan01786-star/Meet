export function normalizeContactEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function isValidContactEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeContactEmail(value));
}

export function getConnectionId(firstUid, secondUid) {
  return [firstUid, secondUid].sort().join(":");
}

export function isConnectionAlreadyPresent(connectionSnapshots, email) {
  const normalizedEmail = normalizeContactEmail(email);
  return connectionSnapshots.some(
    (snapshot) =>
      normalizeContactEmail(snapshot.toEmailLower) === normalizedEmail &&
      snapshot.status === "pending",
  );
}
