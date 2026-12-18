import dotenv from "dotenv";
import path from "node:path";

dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });
dotenv.config();

const jwtSecret = process.env.JWT_SECRET;

export const config = {
  jwtSecret,
  mediaRoot: path.resolve(process.env.MEDIA_ROOT || "./data/media"),
  maxUploadBytes: Number(process.env.MEDIA_MAX_FILE_BYTES || 104857600),
  dailyUploadBytes: Number(process.env.MEDIA_DAILY_QUOTA_BYTES || 524288000),
  creatorEarningsCentsPerCoin: Number(process.env.CREATOR_EARNINGS_CENTS_PER_COIN || 0)
};

export function getJwtSecret() {
  const secret = process.env.JWT_SECRET || jwtSecret;
  if (!secret || secret.length < 32 || /replace-with|change-me|example/i.test(secret)) {
    throw new Error("JWT_SECRET must be a non-placeholder value of at least 32 characters");
  }
  return secret;
}

export function validateConfig() {
  getJwtSecret();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
}

if (!Number.isSafeInteger(config.maxUploadBytes) || config.maxUploadBytes <= 0 ||
    !Number.isSafeInteger(config.dailyUploadBytes) || config.dailyUploadBytes < config.maxUploadBytes) {
  throw new Error("Media size and quota settings must be valid positive byte counts");
}

if (!Number.isSafeInteger(config.creatorEarningsCentsPerCoin) || config.creatorEarningsCentsPerCoin < 0) {
  throw new Error("CREATOR_EARNINGS_CENTS_PER_COIN must be a non-negative integer");
}
