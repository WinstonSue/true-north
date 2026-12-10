/** Publish the authenticated local transport after the CLI commits readiness. */
export const inject = ['appReady', 'connection', 'webServer']

export function apply(ctx) {
  ctx.effect(() => ctx.appReady.onReady(() => {
    const url = ctx.connection.authenticatedUrl(ctx.webServer.getOrigin())
    process.stdout.write(`WEBHOOK_TEST_READY=${url}\n`)
  }))
}
