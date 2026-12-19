import * as SecureStore from "expo-secure-store";
import { io } from "socket.io-client";

export const API_URL = process.env.EXPO_PUBLIC_API_URL || "http://localhost:4000";

const ACCESS_TOKEN_KEY = "loopit_access_token";
const REFRESH_TOKEN_KEY = "loopit_refresh_token";
const PENDING_NAME_KEY = "loopit_pending_display_name";

let refreshInFlight: Promise<string | null> | null = null;

async function readAccessToken() {
  return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
}

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
    if (!refreshToken) return null;
    try {
      const response = await fetch(`${API_URL}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken })
      });
      const data = await response.json();
      if (!response.ok || !data.accessToken || !data.refreshToken) throw new Error("Session refresh failed");
      await setSession(data.accessToken, data.refreshToken);
      return data.accessToken as string;
    } catch {
      await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
      await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
      return null;
    }
  })();
  try { return await refreshInFlight; }
  finally { refreshInFlight = null; }
}

async function send(path: string, options: RequestInit, token: string | null) {
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return fetch(`${API_URL}${path}`, { ...options, headers });
}

export async function api(path: string, options: RequestInit = {}) {
  const token = await readAccessToken();
  let response = await send(path, options, token);
  const authPathsWithoutRefresh = [
    "/api/auth/login", "/api/auth/register", "/api/auth/recover",
    "/api/auth/refresh", "/api/auth/logout", "/api/auth/password"
  ];
  if (response.status === 401 && token && !authPathsWithoutRefresh.includes(path)) {
    const refreshed = await refreshAccessToken();
    if (refreshed) response = await send(path, options, refreshed);
  }
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

export async function setSession(accessToken: string, refreshToken: string) {
  await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken);
  await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, refreshToken);
}

export async function setPendingDisplayName(name: string) {
  await SecureStore.setItemAsync(PENDING_NAME_KEY, name);
}

export async function getPendingDisplayName() {
  return SecureStore.getItemAsync(PENDING_NAME_KEY);
}

export async function clearPendingDisplayName() {
  await SecureStore.deleteItemAsync(PENDING_NAME_KEY);
}

export async function clearSession() {
  await SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY);
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
  await SecureStore.deleteItemAsync(PENDING_NAME_KEY);
}

export async function logout() {
  const token = await readAccessToken();
  const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
  try {
    if (token || refreshToken) {
      await api("/api/auth/logout", {
        method: "POST",
        body: JSON.stringify({ refreshToken })
      });
    }
  } finally {
    await clearSession();
  }
}

export async function connectAuthenticatedSocket() {
  const token = await readAccessToken();
  if (!token) throw new Error("Sign in to connect to messaging");
  return io(API_URL, { auth: { token }, transports: ["websocket"] });
}

export async function savePushToken(token: string) {
  await SecureStore.setItemAsync("loopit_push_token", token);
}

export async function getPushToken() {
  return SecureStore.getItemAsync("loopit_push_token");
}

export async function deletePushToken() {
  await SecureStore.deleteItemAsync("loopit_push_token");
}

export function createIdempotencyKey() {
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const value = Number.parseInt(hex(), 16);
    return (character === "x" ? value : (value & 0x3) | 0x8).toString(16);
  });
}
