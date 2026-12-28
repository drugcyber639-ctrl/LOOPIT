// One origin for the browser: /api is forwarded to the API, so the session cookie stays same-site.
export default {
  server: {
    proxy: { "/api": "http://localhost:4000" },
    allowedHosts: [".app.github.dev"]
  }
};
