/// <reference types="vite/client" />
import * as ort from 'onnxruntime-web/webgpu'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import wasmModule from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import {Tokenizer} from '@huggingface/tokenizers'
import {frameChat} from './chat-template'

type TensorHandle = {destroy(): void}
type GpuContext = {
  createTensor(options: {dataType: string; shape: number[]; readable: boolean}): Promise<TensorHandle>
  readTensor(tensor: TensorHandle): Promise<ArrayBuffer>
  dispatch(...args: unknown[]): void
  destroy(): void
}
export type WebNNRequest = {
  messages: {role: string; content: string}[]
  context: number
  max_tokens: number
  json_output: boolean
  device: 'gpu' | 'cpu' | 'npu'
  model?: ModelProfile
  modelDirectory?: string
  strict?: boolean
  stream?: boolean
}

export type ModelProfile = {
  id: string
  name: string
  vocabSize: number
  eos: number[]
  layers: number
  heads: number
  headSize: number
  chat: 'qwen' | 'qwen3' | 'phi4'
  kvDimension?: string
  noPositionInput?: boolean
  selectedLogits?: boolean
  weightFiles?: string[]
}
const defaultModel: ModelProfile = {
  id: '', name: 'Qwen2', vocabSize: 151936, eos: [151643, 151645],
  layers: 24, heads: 2, headSize: 64, chat: 'qwen',
}
const report = (text: string) => self.postMessage({type: 'status', text})
const gpu = (navigator as Navigator & {ml?: {createContext(options: {deviceType: string}): Promise<GpuContext>}}).ml
ort.env.wasm.numThreads = 1
ort.env.wasm.wasmPaths = {wasm, mjs: wasmModule}
let dispatches = 0
let runtime: Awaited<ReturnType<typeof load>> | undefined
let verified = false

self.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
  event.preventDefault()
  self.postMessage({type: 'error', message: String(event.reason)})
})

async function file(assets: string, name: string, directory?: FileSystemDirectoryHandle) {
  if (directory) return (await directory.getFileHandle(name)).getFile()
  const response = await fetch(assets + name)
  if (!response.ok) throw Error('Modèle WebNN absent. Exécutez installer.bat.')
  return response
}

async function release() {
  const loaded = runtime
  runtime = undefined
  verified = false
  if (!loaded) return
  try {
    await Promise.allSettled([loaded.prefill.release(), loaded.decode.release()])
  } finally {loaded.ml.destroy()}
}

async function load(context: number, deviceType: WebNNRequest['device'], model: ModelProfile,
                    modelDirectory?: string, strict = false) {
  const started = performance.now()
  if (!gpu) throw Error('WebNN est indisponible dans ce navigateur. Ouvrez Clair avec demarrer.bat.')
  report(`Chargement de ${model.name}…`)
  const assets = model.id ? `/api/webnn/models/${encodeURIComponent(model.id)}/assets/` : '/api/webnn/assets/'
  const ml = await gpu.createContext({deviceType})
  // Count actual WebNN dispatches. ORT can assign unsupported nodes to its CPU provider.
  const dispatch = ml.dispatch.bind(ml)
  ml.dispatch = (...args) => {dispatch(...args); dispatches++}
  let prefill: ort.InferenceSession | undefined
  try {
    const initialized = performance.now()
    const directory = modelDirectory
      ? await (await navigator.storage.getDirectory()).getDirectoryHandle(modelDirectory)
      : undefined
    const weightFiles = model.weightFiles ?? ['model.onnx.data']
    const [graph, weights, tokenizerData, tokenizerConfig] = await Promise.all([
      file(assets, 'model.onnx', directory).then(r => r.arrayBuffer()),
      Promise.all(weightFiles.map(async path => {
        const asset = await file(assets, path, directory)
        // ORT mounts File/Blob data and slices the external tensors on demand.
        return {path, data: asset instanceof Blob ? asset : await asset.arrayBuffer()}
      })),
      file(assets, 'tokenizer.json', directory).then(async r => JSON.parse(await r.text())),
      file(assets, 'tokenizer_config.json', directory).then(async r => JSON.parse(await r.text())),
    ])
    const tokenizer = new Tokenizer(tokenizerData, tokenizerConfig)
    const options = (sequence: number): ort.InferenceSession.SessionOptions => ({
      executionProviders: [{name: 'webnn', deviceType, context: ml}] as ort.InferenceSession.SessionOptions['executionProviders'],
      externalData: weights,
      ...(strict ? {extra: {session: {disable_cpu_ep_fallback: '1'}}} : {}),
      freeDimensionOverrides: {
        batch_size: 1,
        sequence_length: sequence,
        total_sequence_length: context,
        past_sequence_length: context,
        ...(model.kvDimension ? {[model.kvDimension]: model.headSize} : {}),
      },
    })
    report(`Compilation du modèle avec WebNN (${deviceType.toUpperCase()})…`)
    const compiling = performance.now()
    prefill = await ort.InferenceSession.create(graph, options(context))
    const decode = await ort.InferenceSession.create(graph, options(1))
    return {ml, prefill, decode, tokenizer, context, deviceType, modelId: model.id, modelDirectory, strict,
      initMs: initialized - started, assetMs: compiling - initialized, compileMs: performance.now() - compiling}
  } catch (error) {
    try {await prefill?.release()} finally {ml.destroy()}
    throw error
  }
}

function selectToken(logits: Float16Array, offset: number, repetition: Set<number>, vocabSize: number) {
  let best = -Infinity
  let token = 0
  for (let i = 0; i < vocabSize; i++) {
    let logit = logits[offset + i]
    if (repetition.has(i)) logit = logit > 0 ? logit / 1.16 : logit * 1.16
    if (logit <= best || !Number.isFinite(logit)) continue
    best = logit
    token = i
  }
  if (!Number.isFinite(best)) throw Error('Le modèle a renvoyé des scores non valides.')
  return token
}

async function generate({messages, context, max_tokens, json_output, device, model = defaultModel,
                         modelDirectory, strict = false, stream = false}: WebNNRequest, checking = false) {
  const started = performance.now()
  const cold = !runtime
  runtime ??= await load(context, device, model, modelDirectory, strict)
  const {ml, prefill, decode, tokenizer} = runtime
  if (runtime.context !== context || runtime.modelId !== model.id || runtime.deviceType !== device ||
      runtime.modelDirectory !== modelDirectory || runtime.strict !== strict)
    throw Error('Le modèle ou son contexte a changé. Rechargez la page.')
  const ready = performance.now()
  const {vocabSize, layers, heads, headSize} = model
  const eos = new Set(model.eos)
  const prompt = tokenizer.encode(frameChat(messages, model.chat)).ids
  if (!prompt.length || prompt.length + max_tokens > context) throw Error('Le texte dépasse le contexte WebNN.')
  const input: Record<string, ort.Tensor> = {}
  const output: Record<string, ort.Tensor> = {}
  const tensors: TensorHandle[] = []
  const values = async (shape: number[], readable = false) => {
    const handle = await ml.createTensor({dataType: 'float16', shape, readable})
    tensors.push(handle)
    return ort.Tensor.fromMLTensor(handle as never, {dataType: 'float16', dims: shape})
  }
  const int64 = (data: BigInt64Array) => new ort.Tensor('int64', data, [1, data.length])
  const mask = new BigInt64Array(context)
  const ids = new BigInt64Array(context)
  const positions = new BigInt64Array(context)
  prompt.forEach((token, i) => {ids[i] = BigInt(token); positions[i] = BigInt(i); mask[i] = 1n})
  const cache = Array.from({length: layers}, (_, i) => [`${i}.key`, `${i}.value`]).flat()
  const generated: number[] = []
  const repetition = new Set<number>()
  const text = () => tokenizer.decode(generated, {skip_special_tokens: true})
  let completeJson = ''
  const before = dispatches
  try {
    if (!checking) report('WebNN lit les passages sources…')
    for (const key of cache) {
      input['past_key_values.' + key] = await values([1, heads, context, headSize])
      output['present.' + key] = await values([1, heads, context, headSize])
    }
    const promptLogits = await values([1, model.selectedLogits ? 1 : context, vocabSize], true)
    output.logits = promptLogits
    const swapCache = () => {
      for (const key of cache) {
        const past = 'past_key_values.' + key
        const present = 'present.' + key
        const previous = input[past] as ort.Tensor
        input[past] = output[present]
        output[present] = previous
      }
    }
    input.input_ids = int64(ids)
    input.attention_mask = int64(mask)
    if (!model.noPositionInput) input.position_ids = int64(positions)
    const logitsIndex = (index: number) => new ort.Tensor('int64', BigInt64Array.of(BigInt(index)), [])
    if (model.selectedLogits) input.clair_logits_index = logitsIndex(prompt.length - 1)
    await prefill.run(input, output)
    const scores = new Float16Array(await ml.readTensor(promptLogits.mlTensor as TensorHandle))
    let next = selectToken(scores, model.selectedLogits ? 0 : (prompt.length - 1) * vocabSize, repetition, vocabSize)
    swapCache()
    const first = performance.now()
    output.logits = await values([1, 1, vocabSize], true)
    if (model.selectedLogits) input.clair_logits_index = logitsIndex(0)
    if (!checking) report('WebNN rédige la réponse…')
    while (!eos.has(next) && generated.length < max_tokens) {
      generated.push(next)
      repetition.add(next)
      if (stream && !checking) self.postMessage({type: 'text', text: text()})
      if (json_output && generated.length % 4 === 0) {
        const value = text().trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
        if (/^[{\[]/.test(value) && /[}\]]$/.test(value)) {
          try {
            JSON.parse(value)
            completeJson = value
            break
          } catch {}
        }
      }
      if (generated.length === max_tokens) break
      const position = prompt.length + generated.length - 1
      mask[position] = 1n
      input.input_ids = int64(BigInt64Array.of(BigInt(next)))
      input.attention_mask = int64(mask)
      if (!model.noPositionInput) input.position_ids = int64(BigInt64Array.of(BigInt(position)))
      await decode.run(input, output)
      next = selectToken(new Float16Array(await ml.readTensor(output.logits.mlTensor as TensorHandle)), 0, repetition, vocabSize)
      swapCache()
    }
    if (dispatches === before) throw Error('Aucun calcul du modèle n’a été exécuté par WebNN.')
    return {
      text: completeJson || text(),
      device,
      done_reason: completeJson || eos.has(next) ? 'stop' : 'length',
      prompt_tokens: prompt.length,
      output_tokens: generated.length,
      context_tokens: context,
      prefill_tokens: context,
      dispatches: dispatches - before,
      load_ms: ready - started,
      context_init_ms: cold ? runtime.initMs : 0,
      asset_read_ms: cold ? runtime.assetMs : 0,
      session_create_ms: cold ? runtime.compileMs : 0,
      first_token_ms: generated.length ? first - started : null,
      prompt_evaluation_ms: first - ready,
      output_generation_ms: performance.now() - first,
    }
  } finally {
    for (const tensor of tensors) tensor.destroy()
  }
}

async function handleRequest(data: WebNNRequest | {type: 'release'}) {
  if ('type' in data && data.type === 'release') {
    await release()
    self.postMessage({type: 'released'})
    return
  }
  const request = data as WebNNRequest
  let acceleratorCheckMs = 0
  if (request.device !== 'cpu' && !verified) {
    const started = performance.now()
    report(`Vérification du modèle sur ${request.device.toUpperCase()}…`)
    const check = await generate({...request,
      messages: [{role: 'user', content: 'Count from 1 to 10. Only write the numbers.'}],
      max_tokens: 56, json_output: false,
    }, true)
    if (check.text.match(/\d+/g)?.join(' ') !== '1 2 3 4 5 6 7 8 9 10') {
      throw Error(`Le test de génération ${request.device.toUpperCase()} a échoué.`)
    }
    verified = true
    acceleratorCheckMs = performance.now() - started
  }
  const result = await generate(request)
  self.postMessage({type: 'result', result: {...result, accelerator_check_ms: acceleratorCheckMs,
    first_token_ms: result.first_token_ms === null ? null : result.first_token_ms + acceleratorCheckMs,
    ...(acceleratorCheckMs && runtime ? {
      context_init_ms: runtime.initMs, asset_read_ms: runtime.assetMs, session_create_ms: runtime.compileMs,
    } : {}),
    gpu_check_ms: request.device === 'gpu' ? acceleratorCheckMs : 0}})
}

let operation = Promise.resolve()
// Serialize shutdown with inference. The parent can terminate a stuck operation.
self.onmessage = ({data}: MessageEvent<WebNNRequest | {type: 'release'}>) => {
  operation = operation.then(() => handleRequest(data)).catch(error => {
    self.postMessage({type: 'error', message: error instanceof Error ? error.message : String(error)})
  })
}
