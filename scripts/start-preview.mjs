// Starts the API and website against the real Supabase project, for private testing.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

const env = { ...process.env };
env.SUPABASE_URL ||= "https://ddotwfribqyhoapebkxv.supabase.co";
// Publishable keys are public by design; secrets are never stored in the repository.
env.SUPABASE_PUBLISHABLE_KEY ||= "sb_publishable_7Vf7sj5OE3CFDVrUz9i1yA_drEDhy3T";

const missing = ["DATABASE_URL", "DATABASE_SSL_CA"].filter((name) => !env[name]);
if (missing.length) {
  console.error(`Missing: ${missing.join(", ")}. Add them as Codespaces secrets (docs/PREVIEW.md), then restart the codespace.`);
  process.exit(1);
}

const settings = await fetch(`${env.SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY } });
if (!settings.ok || (await settings.json()).mailer_autoconfirm !== false) {
  console.error("Could not verify that 'Confirm email' is enabled in Supabase Auth. Not starting.");
  process.exit(1);
}

const origins = ["http://localhost:5173"];
if (env.CODESPACE_NAME) {
  origins.unshift(`https://${env.CODESPACE_NAME}-5173.${env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || "app.github.dev"}`);
}
Object.assign(env, {
  SUPABASE_AUTH_ENABLED: "true",
  SUPABASE_EMAIL_CONFIRMATION_REQUIRED: "true",
  SUPABASE_SESSION_SECRET: env.SUPABASE_SESSION_SECRET || randomBytes(48).toString("hex"),
  SUPABASE_WEB_REDIRECT_URL: env.SUPABASE_WEB_REDIRECT_URL || `${origins[0]}/auth/callback`,
  SUPABASE_WEB_RECOVERY_REDIRECT_URL: env.SUPABASE_WEB_RECOVERY_REDIRECT_URL || `${origins[0]}/auth/callback`,
  WEB_ORIGIN: origins.join(","),
  PORT: "4000",
  VITE_API_URL: ""
});
if (env.SUPABASE_SECRET_KEY) {
  env.SUPABASE_MEDIA_BUCKET ||= "videos-private";
  env.SUPABASE_MEDIA_MAX_FILE_BYTES ||= "157286400";
  env.SUPABASE_IMAGE_BUCKET ||= "post-media-private";
  env.SUPABASE_IMAGE_MAX_FILE_BYTES ||= "26214400";
  env.SUPABASE_MEDIA_PRIVATE_BUCKET_CONFIRMED ||= "true";
}

const children = ["dev", "dev:web"].map((script) => spawn("npm", ["run", script], { env, stdio: "inherit" }));
for (const child of children) {
  child.on("exit", (code) => {
    for (const other of children) other.kill();
    process.exitCode = code || 0;
  });
}
console.log(`\nLOOPIT preview: ${origins[0]}\n`);
