const serverOrigin = (import.meta.env.VITE_SERVER_URL || "").replace(/\/$/, "");
export function apiUrl(path) {
  return `${serverOrigin}${path}`;
}
export function signalUrl() {
  if (serverOrigin) return `${serverOrigin.replace(/^http/, "ws")}/signal`;
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/signal`;
}
