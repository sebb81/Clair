import {sha256} from '@noble/hashes/sha2.js'
import {bytesToHex} from '@noble/hashes/utils.js'
import {Tokenizer} from '@huggingface/tokenizers'
import registry from './model-registry.json'

export {registry}
export const modelBytes = registry.files.reduce((sum, item) => sum + item.size, 0)
type ModelFile = typeof registry.files[number]
export const modelLock = 'clair:' + registry.id

async function directory(create = false) {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(registry.id, {create})
}

async function installedSize(folder: FileSystemDirectoryHandle, item: ModelFile) {
  try {
    const file = await (await folder.getFileHandle(item.name)).getFile()
    return file.size === item.size ? file.size : 0
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return 0
    throw error
  }
}

export async function modelStatus() {
  try {
    const folder = await directory()
    const sizes = await Promise.all(registry.files.map(item => installedSize(folder, item)))
    return sizes.reduce((sum, size) => sum + size, 0)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return 0
    throw error
  }
}

async function copyVerified(folder: FileSystemDirectoryHandle, item: ModelFile, stream: ReadableStream<Uint8Array>,
                            signal: AbortSignal, progress: (bytes: number) => void) {
  const file = await folder.getFileHandle(item.name, {create: true})
  const writer = await file.createWritable()
  const hash = sha256.create()
  let bytes = 0
  const verifier = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes > item.size) throw Error(`Taille inattendue de ${item.name}.`)
      hash.update(chunk)
      controller.enqueue(chunk)
      progress(bytes)
    },
    flush() {
      if (bytes !== item.size || bytesToHex(hash.digest()) !== item.sha256)
        throw Error(`Vérification SHA-256 échouée pour ${item.name}.`)
    },
  })
  await stream.pipeThrough(verifier).pipeTo(writer, {signal})
}

export async function installModel(files: File[] | undefined, signal: AbortSignal,
                                   progress: (bytes: number, name: string) => void) {
  return navigator.locks.request(modelLock, {signal}, async () => {
    const started = performance.now()
    const folder = await directory(true)
    const initial = await modelStatus()
    const {usage, quota} = await navigator.storage.estimate()
    if (quota !== undefined && usage !== undefined && quota - usage < modelBytes - initial)
      throw Error('Espace de stockage navigateur insuffisant pour le modèle.')
    await navigator.storage.persist?.()
    let completed = 0
    for (const item of registry.files) {
      signal.throwIfAborted()
      if (!await installedSize(folder, item)) {
        const selected = files?.find(file => file.name === item.name)
        if (files && !selected) throw Error(`Fichier requis : ${item.name}.`)
        const asset = selected ?? await fetch(`/models/${registry.id}/${item.name}`, {signal, redirect:'error',cache:'no-store'})
        if (asset instanceof Response && !asset.ok) throw Error(`Fichier modèle indisponible : ${item.name}.`)
        const stream = asset instanceof Response ? asset.body : asset.stream()
        if (!stream) throw Error(`Fichier modèle illisible : ${item.name}.`)
        await copyVerified(folder, item, stream, signal, bytes => progress(completed + bytes, item.name))
      }
      completed += item.size
      progress(completed, item.name)
    }
    return {duration_ms: performance.now() - started, bytes: completed - initial, source: files ? 'import' : 'hébergement'}
  })
}

export async function deleteModel() {
  await navigator.locks.request(modelLock, async () => {
    try { await (await navigator.storage.getDirectory()).removeEntry(registry.id, {recursive: true}) }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error }
  })
}

export async function loadTokenizer() {
  const folder = await directory()
  const json = async (name: string) => JSON.parse(await (await (await folder.getFileHandle(name)).getFile()).text())
  const [data, config] = await Promise.all([json('tokenizer.json'), json('tokenizer_config.json')])
  return new Tokenizer(data, config)
}
