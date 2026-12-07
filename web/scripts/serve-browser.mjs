import {createServer} from 'node:http'
import {createReadStream} from 'node:fs'
import {stat} from 'node:fs/promises'
import {extname, resolve, sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const experiment = process.argv.includes('--openvino-probe')
const root = fileURLToPath(new URL(experiment ? '../../data/openvino-wasm/site' : '../../data/clair-browser',import.meta.url))
const probeFiles = new Set(['/probe-page.mjs','/probe-worker.mjs','/clair_openvino_probe.mjs','/clair_openvino_probe.wasm'])
const mime = new Map([
  ['.html','text/html; charset=utf-8'],['.js','text/javascript'],['.mjs','text/javascript'],
  ['.css','text/css; charset=utf-8'],['.wasm','application/wasm'],['.json','application/json; charset=utf-8'],
])
const host = '127.0.0.1'
const port = Number(process.env.CLAIR_BROWSER_PORT ?? 8876)
const server = createServer(async (req,res) => {
  res.setHeader('Cross-Origin-Opener-Policy','same-origin')
  res.setHeader('Cross-Origin-Embedder-Policy','require-corp')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','no-referrer')
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end()
  try {
    const url = new URL(req.url,`http://${host}:${port}`)
    const relative = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)
    const allowed = relative === '/index.html' || (experiment ? probeFiles.has(relative) :
      relative === '/clair-sw.js' || /^\/(?:assets|pdf|models)\//.test(relative))
    if (!allowed) return res.writeHead(404).end()
    const file = resolve(root,'.' + relative)
    if (!file.startsWith(root + sep)) return res.writeHead(404).end()
    const info = await stat(file)
    if (!info.isFile()) return res.writeHead(404).end()
    res.setHeader('Content-Length',info.size)
    res.setHeader('Content-Type',mime.get(extname(file)) ?? 'application/octet-stream')
    res.setHeader('Cache-Control',relative.startsWith('/assets/') ? 'public, max-age=31536000, immutable' :
      relative.startsWith('/models/') ? 'no-store' : 'no-cache')
    if (req.method === 'HEAD') return res.end()
    const stream = createReadStream(file)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  } catch { res.writeHead(404).end() }
})
server.listen(port,host,() => console.log(`Clair mode navigateur sur http://${host}:${server.address().port}/`))
