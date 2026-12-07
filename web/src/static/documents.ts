import {unzipSync} from 'fflate'
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

const limit = 80 * 1024 ** 2
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal:true})
const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

export type Source = {id: number; page: number; text: string}
export type Answer = {question: string; text: string; sources: number[]; evidence?: number[]; notice?: string}
export type DocumentRecord = {
  id: string; name: string; kind: 'pdf' | 'docx' | 'txt'; pages: number; sources: Source[]
  warnings: string[]; extractionMs: number; history: Answer[]
}

async function* pdfPages(data: Uint8Array, signal: AbortSignal) {
  const {getDocument, GlobalWorkerOptions} = await import('pdfjs-dist')
  GlobalWorkerOptions.workerSrc = pdfWorker
  signal.throwIfAborted()
  const task = getDocument({data, cMapPacked:true,
    cMapUrl:'/pdf/cmaps/', standardFontDataUrl:'/pdf/standard_fonts/', wasmUrl:'/pdf/wasm/'})
  const abort = () => { void task.destroy().catch(() => undefined) }
  signal.addEventListener('abort', abort, {once:true})
  try {
    const pdf = await task.promise
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      signal.throwIfAborted()
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      let text = ''
      let previousY: number | undefined
      for (const item of content.items) {
        if (!('str' in item)) continue
        const y = item.transform[5]
        if (previousY !== undefined && Math.abs(y - previousY) > 3 && !text.endsWith('\n')) text += '\n'
        text += item.str + (item.hasEOL ? '\n' : ' ')
        previousY = y
      }
      page.cleanup()
      yield text
    }
  } finally {
    signal.removeEventListener('abort', abort)
    await task.destroy()
  }
}

function docxBlocks(data: Uint8Array) {
  const {['word/document.xml']: xml} = unzipSync(data, {filter: file => {
    if (file.name !== 'word/document.xml') return false
    if (file.originalSize > limit) throw Error('Texte DOCX décompressé trop volumineux.')
    return true
  }})
  if (!xml) throw Error('Corps de document DOCX absent.')
  const raw = decoder.decode(xml)
  if (/<!DOCTYPE/i.test(raw)) throw Error('Déclaration XML externe interdite.')
  const document = new DOMParser().parseFromString(raw, 'application/xml')
  const body = document.getElementsByTagNameNS(wordNamespace, 'body')[0]
  if (!body) throw Error('Contenu DOCX illisible.')
  const paragraph = (node: Element) => Array.from(node.getElementsByTagNameNS(wordNamespace, '*'))
    .map(child => child.localName === 't' ? child.textContent : child.localName === 'tab' ? '\t' :
      child.localName === 'br' ? '\n' : '').join('')
  const blocks: string[] = []
  for (const child of body.children) {
    if (child.localName === 'p') blocks.push(paragraph(child))
    if (child.localName === 'tbl') {
      for (const row of child.children) {
        if (row.localName !== 'tr') continue
        blocks.push(Array.from(row.children).filter(cell => cell.localName === 'tc')
          .map(cell => Array.from(cell.getElementsByTagNameNS(wordNamespace, 'p'), paragraph).join(' ')).join(' | '))
      }
    }
  }
  return blocks
}

function* chunks(text: string) {
  // Prefer existing line/word boundaries and retain source spelling and punctuation.
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 1050, text.length)
    if (end < text.length) {
      const line = text.lastIndexOf('\n', end)
      const space = text.lastIndexOf(' ', end)
      const boundary = line > start + 450 ? line : space
      if (boundary > start + 450) end = boundary + 1
      const code = text.charCodeAt(end)
      if (code >= 0xDC00 && code <= 0xDFFF) end++
    }
    const chunk = text.slice(start, end).trim()
    if (chunk) yield chunk
    start = end
  }
}

export async function extract(file: File, signal: AbortSignal): Promise<DocumentRecord> {
  const started = performance.now()
  const kind = file.name.split('.').pop()?.toLowerCase()
  if (kind !== 'pdf' && kind !== 'docx' && kind !== 'txt') throw Error('Formats acceptés : PDF, DOCX et TXT UTF-8.')
  if (file.size > 100 * 1024 ** 2) throw Error('Fichier trop volumineux (100 Mio maximum).')
  const data = new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  const id = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    byte => byte.toString(16).padStart(2, '0')).join('') + ':' + kind
  const pages = kind === 'pdf' ? pdfPages(data, signal)
    : chunks(kind === 'docx' ? docxBlocks(data).join('\n') : decoder.decode(data))
  const sources: Source[] = []
  const warnings: string[] = []
  let page = 0
  let bytes = 0
  for await (const body of pages) {
    signal.throwIfAborted()
    page++
    bytes += encoder.encode(body).byteLength
    if (bytes > limit) throw Error('Texte extrait trop volumineux (80 Mio maximum).')
    if (kind === 'pdf' && !body.trim()) warnings.push(`Page ${page} sans texte exploitable (OCR indisponible).`)
    for (const text of chunks(body)) sources.push({id:sources.length + 1, page, text})
  }
  if (!sources.length) throw Error('Ce document ne contient aucun texte exploitable.')
  return {id, name:file.name, kind, pages:page, sources, warnings, extractionMs:performance.now() - started, history:[]}
}

function openLibrary() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('clair-browser', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('documents', {keyPath:'id'})
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function transact<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openLibrary()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction('documents', mode)
      const request = operation(transaction.objectStore('documents'))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error ?? request.error)
    })
  } finally { db.close() }
}

export const loadDocuments = () => transact<DocumentRecord[]>('readonly', store => store.getAll())
export const storeDocument = (record: DocumentRecord) => transact('readwrite', store => store.put(record))
export const removeDocument = (id: string) => transact('readwrite', store => store.delete(id))
