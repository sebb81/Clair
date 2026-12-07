import type {Device, DeviceSelection} from '../browser-generation'
import type {ModelProfile, WebNNRequest} from '../webnn-worker'
import {registry} from './model-manager'

export type Message = {role: 'system' | 'user' | 'assistant'; content: string}
export type EngineConfig = {device: DeviceSelection; context: number; strict: boolean; maxTokens: number}
export type GenerationResult = {
  text: string; device: Device; dispatches: number; done_reason: 'stop' | 'length'
  prompt_tokens: number; output_tokens: number; prefill_tokens: number
  load_ms: number; context_init_ms: number; asset_read_ms: number; session_create_ms: number
  first_token_ms: number | null; prompt_evaluation_ms: number; output_generation_ms: number
  accelerator_check_ms: number; failed_attempt_ms: number; total_ms: number
}
export type Reporter = (kind: 'status' | 'text', value: string) => void
export interface InferenceEngine {
  readonly id: string
  readonly name: string
  generate(messages: Message[], options: {maxTokens: number; signal: AbortSignal; report?: Reporter}): Promise<GenerationResult>
  dispose(): Promise<void>
}

export const openVinoStatus = 'Expérimental. Génération Qwen3 INT4 avec OpenVINO WASM à valider.'
export const nativeStatus = 'Référence disponible dans Clair classique et via le banc llama.cpp local.'
export const webnn = (navigator as Navigator & {ml?: {
  createContext(options: {deviceType: Device}): Promise<{destroy(): void}>
}}).ml

export class WebNNEngine implements InferenceEngine {
  readonly id = 'webnn'
  readonly name = 'WebNN'
  private worker?: Worker
  private device?: Device
  private running = false
  private releasing: Promise<void> = Promise.resolve()
  private failures = new Map<Device, string>()

  constructor(private config: EngineConfig) {}

  async generate(messages: Message[], {maxTokens, signal, report}: Parameters<InferenceEngine['generate']>[1]) {
    if (this.running) throw Error('Un calcul est déjà en cours.')
    if (!webnn) throw Error('WebNN indisponible dans ce navigateur.')
    if (this.config.strict && this.config.device === 'auto')
      throw Error('Choisissez explicitement CPU, GPU ou NPU pour le mode strict.')
    this.running = true
    try {
      const candidates: Device[] = this.config.device === 'auto' ? ['npu', 'gpu', 'cpu'] : [this.config.device]
      const started = performance.now()
      let failedAttemptMs = 0
      for (const device of candidates) {
        signal.throwIfAborted()
        if (this.failures.has(device)) continue
        const attemptStarted = performance.now()
        if (this.device !== device) await this.dispose()
        this.device = device
        report?.('status', `Contexte WebNN demandé : ${device.toUpperCase()}…`)
        try {
          const result = await this.run({
            messages, context: this.config.context, max_tokens: maxTokens, json_output: false,
            device, model: registry.profile as ModelProfile, modelDirectory: registry.id,
            strict: this.config.strict, stream: Boolean(report),
          }, signal, report)
          if (result.device !== device || !result.dispatches) throw Error('Aucun dispatch WebNN confirmé.')
          if (!result.text.trim()) throw Error('Le modèle a terminé sans texte.')
          return {...result, failed_attempt_ms:failedAttemptMs, total_ms: performance.now() - started}
        } catch (error) {
          signal.throwIfAborted()
          await this.dispose()
          if (this.config.device !== 'auto') throw error
          failedAttemptMs += performance.now() - attemptStarted
          const detail = error instanceof Error ? error.message : String(error)
          this.failures.set(device, detail)
          report?.('text', '')
          report?.('status', `${device.toUpperCase()} : ${detail}`)
        }
      }
      throw Error(Array.from(this.failures, ([device, reason]) => `${device.toUpperCase()} : ${reason}`).join(' · '))
    } finally { this.running = false }
  }

  private async run(request: WebNNRequest, signal: AbortSignal, report?: Reporter) {
    await this.releasing
    signal.throwIfAborted()
    const worker = this.worker ??= new Worker(new URL('../webnn-worker.ts', import.meta.url), {type:'module'})
    return new Promise<GenerationResult>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer)
        worker.onmessage = worker.onerror = null
        signal.removeEventListener('abort', abort)
      }
      const fail = (error: unknown) => { cleanup(); void this.dispose(); reject(error) }
      const abort = () => fail(signal.reason)
      const timer = setTimeout(() => fail(Error('Délai de calcul WebNN dépassé.')),
        request.device === 'cpu' ? 880_000 : 180_000)
      signal.addEventListener('abort', abort, {once:true})
      worker.onerror = event => fail(Error(event.message || 'Échec du worker WebNN.'))
      worker.onmessage = ({data}) => {
        if (data.type === 'status' || data.type === 'text') report?.(data.type, data.text)
        if (data.type === 'error') fail(Error(data.message))
        if (data.type === 'result') { cleanup(); resolve(data.result) }
      }
      try { worker.postMessage(request) } catch (error) { fail(error) }
    })
  }

  dispose() {
    const worker = this.worker
    if (!worker) return this.releasing
    this.worker = undefined
    this.device = undefined
    this.releasing = new Promise<void>(resolve => {
      const end = () => { clearTimeout(timer); worker.terminate(); resolve() }
      const timer = setTimeout(end, 2000)
      worker.onmessage = ({data}) => { if (data.type === 'released') end() }
      worker.onerror = end
      worker.postMessage({type:'release'})
    })
    return this.releasing
  }
}
