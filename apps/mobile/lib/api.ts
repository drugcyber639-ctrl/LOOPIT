import * as SecureStore from "expo-secure-store";
import { io } from "socket.io-client";

export const API_URL = process.env.EXPO_PUBLIC_API_URL || "http://localhost:4000";

export async function api(path: string, options: RequestInit = {}) {
  const token = await SecureStore.getItemAsync("loopit_token");
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (!(options.body instanceof FormData)) headers.set("Content-Type", "application/json");

  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}

export async function setSession(token: string) {
  await SecureStore.setItemAsync("loopit_token", token);
}

export async function clearSession() {
  const pushToken = await SecureStore.getItemAsync("loopit_push_token");
  if (pushToken) {
    await api("/api/push/register", { method: "DELETE", body: JSON.stringify({ token: pushToken }) });
    await SecureStore.deleteItemAsync("loopit_push_token");
  }
  await SecureStore.deleteItemAsync("loopit_token");
}

export async function connectAuthenticatedSocket() {
  const token = await SecureStore.getItemAsync("loopit_token");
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
