import {build} from 'vite'
import {createReadStream} from 'node:fs'
import {cp, mkdir, readFile, readdir, writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const web = fileURLToPath(new URL('../', import.meta.url))
const root = fileURLToPath(new URL('../../', import.meta.url))
const output = join(root,'data','clair-browser')
const registry = JSON.parse(await readFile(join(web,'src','static','model-registry.json'),'utf8'))
const includeModels = process.argv.includes('--with-model')

async function sha256(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

if (includeModels) {
  const source = join(root,'data','webnn-model','qwen3-4b')
  for (const item of registry.files) {
    if (await sha256(join(source,item.name)) !== item.sha256)
      throw Error(`SHA-256 inattendu pour ${item.name}. Vérifiez les fichiers préparés du modèle.`)
  }
  const destination = join(output,'models',registry.id)
  await mkdir(destination,{recursive:true})
  for (const {name} of registry.files) await cp(join(source,name),join(destination,name))
}

const bundles = await build({configFile:join(web,'vite.browser.config.ts')})
const assets = new Set(['/','/index.html'])
for (const bundle of [bundles].flat()) {
  if (!('output' in bundle)) throw Error('Compilation Vite sans artefacts.')
  for (const item of bundle.output) assets.add('/' + item.fileName)
}
const pdf = join(web,'node_modules','pdfjs-dist')
for (const name of ['cmaps','standard_fonts','wasm']) {
  const relative = join('pdf',name)
  await cp(join(pdf,name),join(output,relative),{recursive:true})
  for (const file of await readdir(join(pdf,name))) assets.add('/' + [relative.replaceAll('\\','/'),file].join('/'))
}
const shell = [...assets].sort()
const fingerprint = createHash('sha256').update(JSON.stringify(shell))
  .update(await readFile(join(output,'index.html'))).digest('hex').slice(0,20)
await writeFile(join(output,'clair-sw.js'), `const files = ${JSON.stringify(shell)}
const version = 'clair-shell-${fingerprint}'
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(version)
    await cache.addAll(files.map(path => new Request(path,{cache:'reload',redirect:'error'})))
  })())
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(key => key.startsWith('clair-shell-') && key !== version)
      .map(key => caches.delete(key)))
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin || !files.includes(url.pathname)) return
  event.respondWith(caches.open(version).then(cache => cache.match(url.pathname)).then(result => result ?? fetch(event.request)))
})
`)
console.log(`Clair mode navigateur : ${output}`)
