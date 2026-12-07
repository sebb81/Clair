import {webnn} from './inference'
import type {Device} from '../browser-generation'

const wasmHeader = [0,97,115,109,1,0,0,0]

async function beforeDeadline<T>(operation: Promise<T>, fallback: T) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([operation, new Promise<T>(resolve => {
      timer = setTimeout(() => resolve(fallback), 2500)
    })])
  } finally {clearTimeout(timer)}
}

export async function inspectHardware() {
  const wasm = typeof WebAssembly !== 'undefined'
  const simd = wasm && WebAssembly.validate(Uint8Array.from([...wasmHeader,
    1,5,1,96,0,1,123,3,2,1,0,10,8,1,6,0,65,0,253,15,11]))
  const shared = typeof SharedArrayBuffer !== 'undefined'
  const threads = wasm && shared && crossOriginIsolated && typeof Worker !== 'undefined' &&
    WebAssembly.validate(Uint8Array.from([...wasmHeader,
      1,4,1,96,0,0,3,2,1,0,5,4,1,3,1,1,10,11,1,9,0,65,0,254,16,2,0,26,11]))
  const info = navigator as Navigator & {
    deviceMemory?: number
    userAgentData?: {platform?: string}
    gpu?: {requestAdapter(): Promise<{info?: {vendor?:string; device?:string; description?:string}} | null>}
  }
  const adapters = async () => {
    try {
      const adapter = await info.gpu?.requestAdapter()
      return adapter ? (adapter.info?.description || adapter.info?.vendor || 'Adaptateur disponible') : 'Indisponible'
    } catch { return 'Indisponible' }
  }
  const probe = async (device: Device) => {
    if (!webnn) return 'API absente'
    try {
      const context = await webnn.createContext({deviceType: device})
      context.destroy()
      return 'Contexte créé'
    } catch (error) { return error instanceof Error ? error.message : String(error) }
  }
  const [cpu, gpu, npu, adapter, storage] = await Promise.all([
    beforeDeadline(probe('cpu'),'Délai de diagnostic dépassé'),
    beforeDeadline(probe('gpu'),'Délai de diagnostic dépassé'),
    beforeDeadline(probe('npu'),'Délai de diagnostic dépassé'),
    beforeDeadline(adapters(),'Délai de diagnostic dépassé'),
    beforeDeadline(navigator.storage?.estimate().catch(() => undefined) ?? Promise.resolve(undefined),undefined),
  ])
  return {
    Navigateur: navigator.userAgent,
    Système: info.userAgentData?.platform || 'Non détectable',
    WebNN: webnn ? 'Disponible' : 'Indisponible',
    'Contexte CPU': cpu, 'Contexte GPU': gpu, 'Contexte NPU': npu,
    WebAssembly: wasm ? 'Disponible' : 'Indisponible',
    'SIMD WASM': simd ? 'Disponible' : 'Indisponible',
    'Threads WASM (opérations atomiques)': threads ? 'Disponibles' : 'Indisponibles',
    SharedArrayBuffer: shared ? 'Disponible' : 'Indisponible',
    'Isolation inter-origines': crossOriginIsolated ? 'Active' : 'Inactive',
    'Processeurs logiques accessibles': navigator.hardwareConcurrency || 'Non détectable',
    'Mémoire exposée par le navigateur': info.deviceMemory ? `≈ ${info.deviceMemory} Gio (estimation plafonnée)` : 'Non détectable',
    'Quota de stockage de l’origine': storage?.quota === undefined ? 'Non détectable' :
      `${((storage.quota - (storage.usage ?? 0)) / 1024 ** 3).toFixed(1)} Gio disponibles (estimation)`,
    WebGPU: adapter,
    'Backend natif': 'Backend natif non vérifié',
  }
}
