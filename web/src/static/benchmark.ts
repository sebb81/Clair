import {analyze, DocumentIndex, extractionPrompt, summaryPrompt} from './intelligence'
import type {DocumentRecord} from './documents'
import {WebNNEngine, type EngineConfig, type GenerationResult, type Message} from './inference'
import {loadTokenizer, registry} from './model-manager'

export const scenarios = {
  texte:'Génération sans document', court:'Question sur un document court',
  vingt:'Question sur un document de 20 pages', long:'Question sur un document de 100 à 150 pages',
  extraction:'Extraction de montants, dates et noms', resume:'Résumé d’un document volumineux',
}
export type Scenario = keyof typeof scenarios
export type BenchRow = {
  engine: string; device: string; scenario: Scenario; temperature: number; context: number; max_tokens: number
  run: number; phase: 'froid' | 'chaud'; calls: number; total_ms: number; generation_ms: number
  load_ms: number | null
  first_token_ms: number | null; context_init_ms: number | null; asset_read_ms: number | null
  session_create_ms: number | null; prompt_tokens: number; output_tokens: number; prefill_tokens: number | null
  prompt_tokens_s: number | null; output_tokens_s: number | null; prefill_ms: number; decode_ms: number
  extraction_ms: number | null; index_ms: number | null; retrieval_ms: number | null
  memory_bytes: number | null; download_ms: number | null
}
export type Replay = {run: number; phase: BenchRow['phase']; messages: Message[][]}

function sum(results: GenerationResult[], key: keyof GenerationResult) {
  return results.reduce((total, result) => total + Number(result[key]), 0)
}

export async function benchmark(scenario: Scenario, document: DocumentRecord | undefined, question: string,
                                config: EngineConfig, signal: AbortSignal, report: (text: string) => void,
                                rowReady: (row: BenchRow, replay: Replay) => void, downloadMs: number | null) {
  if (scenario !== 'texte' && !document) throw Error('Sélectionnez un document pour ce scénario.')
  if ((scenario === 'vingt' || scenario === 'long') && document?.kind !== 'pdf')
    throw Error('Sélectionnez un PDF pour utiliser sa pagination physique.')
  if (scenario === 'vingt' && document?.pages !== 20) throw Error('Ce scénario requiert un PDF de 20 pages.')
  if (scenario === 'long' && (document!.pages < 100 || document!.pages > 150))
    throw Error('Ce scénario requiert un PDF de 100 à 150 pages.')
  if (scenario === 'court' && document!.pages > 5) throw Error('Ce scénario requiert au plus cinq pages ou blocs.')
  if (scenario === 'resume' && document!.pages < 20) throw Error('Ce scénario requiert au moins 20 pages ou blocs.')
  const prompt = scenario === 'texte' ? 'Compte de 1 à 10. Écris uniquement les nombres.' :
    scenario === 'resume' ? summaryPrompt : scenario === 'extraction' ? extractionPrompt : question.trim()
  if (!prompt) throw Error('Indiquez la question de référence.')
  const tokenizer = await loadTokenizer()
  for (let run = 1; run <= 3; run++) {
    const engine = new WebNNEngine(config)
    let index: DocumentIndex | undefined
    try {
      for (const phase of ['froid', 'chaud'] as const) {
        signal.throwIfAborted()
        const label = `Essai ${run}/3 · ${phase}`
        const started = performance.now()
        const input = scenario === 'texte' ? undefined : document
        if (input && !index && ['court','vingt','long'].includes(scenario)) index = new DocumentIndex(input.sources)
        const result = await analyze({document:input,index,question:prompt,config,engine,signal,
          count:text => tokenizer.encode(text).ids.length,
          mode:scenario === 'resume' ? 'rapide' : scenario === 'extraction' ? 'extraction' : 'question',
          report:(kind, text) => { if (kind === 'status') report(`${label} · ${text}`) },
        })
        const totalMs = performance.now() - started
        const calls = result.results
        const promptTokens = sum(calls, 'prompt_tokens'), outputTokens = sum(calls, 'output_tokens')
        const prefillMs = sum(calls,'prompt_evaluation_ms'), decodeMs = sum(calls,'output_generation_ms')
        const firstToken = calls.at(-1)?.first_token_ms ?? null
        const first = firstToken === null ? null : totalMs - calls.at(-1)!.total_ms + firstToken
        const memoryApi = performance as Performance & {measureUserAgentSpecificMemory?: () => Promise<{bytes:number}>}
        const memory = memoryApi.measureUserAgentSpecificMemory?.().then(report => report.bytes, () => null)
        const memoryBytes = memory ? await Promise.race([memory, new Promise<null>(resolve => setTimeout(() => resolve(null), 300))]) : null
        rowReady({
          engine:engine.name, device:calls.at(-1)!.device, scenario, temperature:0, context:config.context,
          max_tokens:config.maxTokens, run, phase, calls:calls.length, total_ms:totalMs, generation_ms:sum(calls,'total_ms'),
          load_ms:sum(calls,'context_init_ms') + sum(calls,'asset_read_ms') + sum(calls,'session_create_ms'),
          first_token_ms:first, context_init_ms:sum(calls,'context_init_ms'), asset_read_ms:sum(calls,'asset_read_ms'),
          session_create_ms:sum(calls,'session_create_ms'), prompt_tokens:promptTokens, output_tokens:outputTokens,
          prefill_tokens:sum(calls,'prefill_tokens'), prefill_ms:prefillMs, decode_ms:decodeMs,
          prompt_tokens_s:prefillMs ? promptTokens * 1000 / prefillMs : null,
          output_tokens_s:decodeMs && outputTokens > calls.length ? (outputTokens - calls.length) * 1000 / decodeMs : null,
          extraction_ms:input?.extractionMs ?? null, index_ms: index ? (phase === 'froid' ? index.durationMs : 0) : null,
          retrieval_ms:input ? result.retrievalMs : null, memory_bytes:memoryBytes,
          download_ms:downloadMs,
        }, {run, phase, messages:result.inputs})
      }
    } finally { await engine.dispose() }
  }
}

export function descriptiveStats(rows: BenchRow[]) {
  const median = (values: number[]) => {
    const sorted = [...values].sort((a,b) => a-b)
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2
  }
  return Object.fromEntries([...new Set(rows.map(row => `${row.engine} · ${row.device} · ${row.phase}`))].map(group => {
    const values = rows.filter(row => `${row.engine} · ${row.device} · ${row.phase}` === group)
    const numbers = values.map(row => row.total_ms)
    return [group, {n:values.length, median_ms:median(numbers), min_ms:Math.min(...numbers), max_ms:Math.max(...numbers)}]
  }))
}

export function download(name: string, value: string, mime: string) {
  const url = URL.createObjectURL(new Blob([value], {type:mime}))
  const link = window.document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportBench(rows: BenchRow[], type: 'json' | 'csv', strict: boolean) {
  if (type === 'json') {
    download('clair-benchmark.json', JSON.stringify({
      schema:1, model:registry.id, revision:registry.revision, strict, browser:navigator.userAgent,
      backend:'non vérifié', stats:descriptiveStats(rows), runs:rows,
    }, null, 2), 'application/json')
    return
  }
  const keys = Object.keys(rows[0]) as (keyof BenchRow)[]
  const csv = [keys.join(','), ...rows.map(row => keys.map(key => JSON.stringify(row[key] ?? '')).join(','))].join('\r\n')
  download('clair-benchmark.csv', csv, 'text/csv;charset=utf-8')
}
