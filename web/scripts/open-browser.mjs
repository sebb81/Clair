import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir, open} from 'node:fs/promises'
import {join} from 'node:path'
import {setTimeout} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

const port = '8876'
const address = `http://127.0.0.1:${port}/`
const data = fileURLToPath(new URL('../../data/', import.meta.url))
const server = fileURLToPath(new URL('./serve-browser.mjs', import.meta.url))

async function checkServer() {
  let response
  try { response = await fetch(address, {signal:AbortSignal.timeout(1000), redirect:'error'}) }
  catch { return false }
  if (!response.ok || !(await response.text()).includes('<title>Clair · Mode navigateur</title>'))
    throw Error(`Le port ${port} est déjà utilisé par un autre service.`)
  return true
}

async function start(command, args, options) {
  const child = spawn(command,args,options)
  await new Promise((resolve,reject) => {
    child.once('spawn',resolve)
    child.once('error',reject)
  })
  child.unref()
}

async function main() {
  const edge = [process.env['ProgramFiles(x86)'],process.env.ProgramFiles,process.env.LOCALAPPDATA]
    .filter(Boolean).map(folder => join(folder,'Microsoft','Edge','Application','msedge.exe')).find(existsSync)
  if (!edge) throw Error('Microsoft Edge est introuvable.')
  if (!existsSync(join(data,'clair-browser','index.html')))
    throw Error('Le mode navigateur doit être préparé avec npm run build:browser depuis le dossier web.')

  if (!await checkServer()) {
    await mkdir(data,{recursive:true})
    const log = await open(join(data,'clair-browser-server.log'),'a')
    try {
      await start(process.execPath,[server],{
        env:{...process.env,CLAIR_BROWSER_PORT:port}, detached:true, windowsHide:true,
        stdio:['ignore',log.fd,log.fd],
      })
    } finally {await log.close()}
    let ready = false
    for (let attempt = 0; attempt < 30 && !ready; attempt++) {
      await setTimeout(200)
      ready = await checkServer()
    }
    if (!ready) throw Error('Le serveur Clair ne répond pas. Consultez data/clair-browser-server.log.')
  }

  const profile = join(data,'edge-webnn')
  await start(edge,[`--user-data-dir=${profile}`,'--enable-features=WebMachineLearningNeuralNetwork',
    '--no-first-run',address],{detached:true,stdio:'ignore'})
  console.log(`Clair ouvert dans le profil Edge dédié sur ${address}`)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
