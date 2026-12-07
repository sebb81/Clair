import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright'

const port = process.env.CLAIR_BROWSER_PORT ?? '8882'
const server = spawn(process.execPath, [
  fileURLToPath(new URL('./serve-browser.mjs',import.meta.url)), '--openvino-probe',
], {env:{...process.env,CLAIR_BROWSER_PORT:port},stdio:['ignore','pipe','inherit'],windowsHide:true})
let browser
try {
  const ready = AbortSignal.timeout(10_000)
  await Promise.race([
    once(server.stdout,'data',{signal:ready}),
    once(server,'exit',{signal:ready}).then(() => {throw Error('Le serveur statique du prototype a quitté.')}),
  ])
  browser = await chromium.launch({channel:process.env.CLAIR_BROWSER_CHANNEL || 'msedge',
    chromiumSandbox:true,ignoreDefaultArgs:['--enable-unsafe-swiftshader']})
  const page = await browser.newPage()
  await page.goto(`http://127.0.0.1:${port}/`)
  await page.getByRole('button',{name:'Lancer le graphe'}).click({timeout:10_000})
  await page.waitForFunction(() => document.querySelector('output')?.textContent?.trim(), undefined, {timeout:45_000})
  const result = await page.locator('output').innerText()
  console.log(`${browser.version()} · ${result}`)
  if (!result.startsWith('Évaluation du graphe : Bonjour Clair.')) process.exitCode = 1
} finally {
  await browser?.close()
  server.kill()
}
