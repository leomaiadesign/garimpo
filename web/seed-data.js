// Default public client configuration for GitHub Pages deployment.
// Secrets (Spotify OAuth tokens and AI API keys) stay strictly in each visitor's browser localStorage.

export const DEFAULT_SPOTIFY_CLIENT_ID = "32ac42cd2c324ebb85cb675b7df48379";

export const SEED_HISTORY = {
  items: {},
};

export const SEED_AI_USAGE = {
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  lastCallTokens: 0,
};
