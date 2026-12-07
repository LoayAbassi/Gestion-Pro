import "dotenv/config";

const developmentSecret = "local-only-change-this-jwt-secret-before-deploying";

export function getJwtSecret() {
  const value = process.env.JWT_SECRET ?? (process.env.NODE_ENV === "production" ? "" : developmentSecret);
  if (value.length < 32) {
    throw new Error("JWT_SECRET must be set to at least 32 characters before starting the API.");
  }
  if (process.env.NODE_ENV !== "production" && !process.env.JWT_SECRET) {
    console.warn("Using a development-only JWT secret. Set JWT_SECRET before deployment.");
  }
  return new TextEncoder().encode(value);
}
