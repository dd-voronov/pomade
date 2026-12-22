// An app with a backend and no frame. The spec process speaks for it, with the app's own key
// (fixtures/socket-client.ts); this process only runs.
const alive = setInterval(() => {}, 60_000)
process.on('SIGTERM', () => {
  clearInterval(alive)
  process.exit(0)
})
