import {useEffect, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {FileText, FolderOpen, Gauge, LockKeyhole, Settings2} from 'lucide-react'
import {extract, loadDocuments, removeDocument, storeDocument, type Answer, type DocumentRecord, type Source} from './documents'
import {analyze, DocumentIndex, extractionPrompt, findDocumentAuthor, summaryPrompt} from './intelligence'
import {deleteModel, installModel, loadTokenizer, modelBytes, modelLock, modelStatus, registry} from './model-manager'
import {WebNNEngine, nativeStatus, openVinoStatus, webnn, type EngineConfig, type GenerationResult} from './inference'
import {inspectHardware} from './diagnostics'
import {benchmark, descriptiveStats, download, exportBench, scenarios, type BenchRow, type Replay, type Scenario} from './benchmark'
import './static.css'

const initialConfig: EngineConfig = {device:'cpu',context:2048,maxTokens:192,strict:false}
type Hardware = Awaited<ReturnType<typeof inspectHardware>>
const mib = (bytes: number) => (bytes / 1024 ** 2).toFixed(0)
const seconds = (ms: number) => (ms / 1000).toFixed(2) + ' s'
const detail = (error: unknown) => error instanceof Error ? error.message : String(error)

function calculationTimes(results: GenerationResult[], totalMs: number) {
  const times = {loading:0, reading:0, writing:0, verification:0, failedAttempts:0, other:0}
  for (const result of results) {
    const loading = result.context_init_ms + result.asset_read_ms + result.session_create_ms
    times.loading += loading
    times.reading += result.prompt_evaluation_ms
    times.writing += result.output_generation_ms
    times.verification += Math.max(0, result.accelerator_check_ms - loading)
    times.failedAttempts += result.failed_attempt_ms
  }
  times.other = Math.max(0, totalMs - Object.values(times).reduce((sum,time) => sum + time,0))
  return times
}

function App() {
  const [documents,setDocuments] = useState<DocumentRecord[]>([])
  const [selected,setSelected] = useState('')
  const [section,setSection] = useState<'analyse' | 'diagnostic' | 'benchmark'>('analyse')
  const [config,setConfig] = useState(initialConfig)
  const [size,setSize] = useState(0)
  const [question,setQuestion] = useState('')
  const [busy,setBusy] = useState(false)
  const [status,setStatus] = useState('')
  const [error,setError] = useState('')
  const [draft,setDraft] = useState('')
  const [source,setSource] = useState<Source>()
  const [hardware,setHardware] = useState<Hardware>()
  const [last,setLast] = useState<GenerationResult>()
  const [lastTimes,setLastTimes] = useState<ReturnType<typeof calculationTimes>>()
  const [keepModel,setKeepModel] = useState(() => localStorage.getItem('clair:keep-model-loaded') === 'yes')
  const [modelLoaded,setModelLoaded] = useState(false)
  const [offline,setOffline] = useState(false)
  const [downloadMs,setDownloadMs] = useState<number | null>(null)
  const [scenario,setScenario] = useState<Scenario>('texte')
  const [rows,setRows] = useState<BenchRow[]>([])
  const [benchStrict,setBenchStrict] = useState(false)
  const [keepReplay,setKeepReplay] = useState(false)
  const abort = useRef<AbortController | null>(null)
  const cachedEngine = useRef<WebNNEngine | undefined>(undefined)
  const engineTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const engineRelease = useRef(Promise.resolve())
  const cachedIndex = useRef<{id: string; value: DocumentIndex} | undefined>(undefined)
  const replay = useRef<Replay[]>([])
  const replayId = useRef('')
  const doc = documents.find(item => item.id === selected)
  const ready = size === modelBytes
  const directAnswer = doc && findDocumentAuthor(doc, question.trim())

  function releaseEngine() {
    clearTimeout(engineTimer.current)
    const active = cachedEngine.current
    cachedEngine.current = undefined
    if (active) setModelLoaded(false)
    if (active) engineRelease.current = active.dispose()
    return engineRelease.current
  }

  useEffect(() => {
    loadDocuments().then(items => {setDocuments(items);setSelected(items[0]?.id ?? '')}).catch(e => setError(detail(e)))
    modelStatus().then(setSize).catch(e => setError(detail(e)))
    if ('serviceWorker' in navigator && import.meta.env.PROD) {
      const controlled = () => setOffline(Boolean(navigator.serviceWorker.controller))
      navigator.serviceWorker.addEventListener('controllerchange',controlled)
      navigator.serviceWorker.register('/clair-sw.js').then(controlled).catch(e => setError(detail(e)))
      return () => {
        navigator.serviceWorker.removeEventListener('controllerchange',controlled)
        void releaseEngine()
      }
    }
    return () => {void releaseEngine()}
  }, [])

  async function job(action: (signal: AbortSignal) => Promise<void>) {
    if (abort.current) return
    const operation = abort.current = new AbortController()
    setBusy(true);setError('');setStatus('');setDraft('')
    try { await action(operation.signal) }
    catch (error) {
      setDraft('')
      if (operation.signal.aborted) setStatus('Traitement arrêté.')
      else {setError(detail(error));setStatus('')}
    } finally {abort.current = null;setBusy(false)}
  }

  function add(file?: File) {
    if (!file) return
    void job(async signal => {
      setStatus('Extraction du texte…')
      const record = await extract(file, signal)
      await navigator.locks.request('clair:doc:' + record.id, {signal}, async () => {
        const existing = (await loadDocuments()).find(item => item.id === record.id)
        if (!existing) await storeDocument(record)
      })
      setDocuments(await loadDocuments())
      setSelected(record.id);setSource(undefined);setStatus('Document prêt.')
    })
  }

  function prepare(files?: File[]) {
    void job(async signal => {
      try {
        const result = await installModel(files, signal, (bytes,name) => {
          setSize(bytes)
          setStatus(`${name} · ${mib(bytes)} / ${mib(modelBytes)} Mio`)
        })
        if (result.source === 'hébergement' && result.bytes > 0) setDownloadMs(result.duration_ms)
        setStatus('Modèle prêt.')
      } finally {setSize(await modelStatus())}
    })
  }

  function ask(mode: Parameters<typeof analyze>[0]['mode']) {
    if (!doc) return
    const prompt = mode === 'question' ? question.trim() : mode === 'extraction' ? extractionPrompt : summaryPrompt
    if (!prompt) return
    const direct = mode === 'question' ? directAnswer : undefined
    if (!direct && (!ready || !webnn)) return

    async function saveAnswer(docId: string, answer: Answer, signal: AbortSignal) {
      await navigator.locks.request('clair:doc:' + docId, {signal}, async () => {
        const current = (await loadDocuments()).find(item => item.id === docId)
        if (!current) throw Error('Ce document a été supprimé.')
        await storeDocument({...current,history:[...current.history,answer]})
      })
      setDocuments(await loadDocuments())
      if (mode === 'question') setQuestion('')
    }

    if (direct) {
      void job(async signal => {
        const started = performance.now()
        await saveAnswer(doc.id,direct,signal)
        setLast(undefined)
        setStatus(`Lecture directe de la source · 0 appel au modèle · ${seconds(performance.now() - started)}`)
      })
      return
    }

    void job(async signal => {await navigator.locks.request(modelLock, {mode:'shared',signal}, async () => {
      if (await modelStatus() !== modelBytes) {setSize(await modelStatus());throw Error('Modèle à préparer.')}
      setLast(undefined)
      setLastTimes(undefined)
      clearTimeout(engineTimer.current)
      await engineRelease.current
      signal.throwIfAborted()
      const engine = cachedEngine.current ??= new WebNNEngine(config)
      try {
        const tokenizer = await loadTokenizer()
        if (mode === 'question' && cachedIndex.current?.id !== doc.id)
          cachedIndex.current = {id:doc.id,value:new DocumentIndex(doc.sources)}
        const index = mode === 'question' ? cachedIndex.current?.value : undefined
        const result = await analyze({document:doc,index,mode,question:prompt,config,engine,signal,
          count:text => tokenizer.encode(text).ids.length,
          report:(kind,text) => {if (kind === 'text') setDraft(text);else setStatus(text)},
        })
        await saveAnswer(doc.id,result.answer,signal)
        setLast(result.results.at(-1))
        setLastTimes(calculationTimes(result.results,result.totalMs))
        setModelLoaded(true)
        setDraft('');setStatus(`${result.selectedSources} passages · ${result.results.length} appel(s) · ${seconds(result.totalMs)}`)
      } finally {
        if (signal.aborted) await releaseEngine()
        else engineTimer.current = setTimeout(() => {void releaseEngine()},keepModel ? 120_000 : 30_000)
      }
    })})
  }

  function runBench() {
    void job(async signal => {await navigator.locks.request(modelLock, {mode:'shared',signal}, async () => {
      if (await modelStatus() !== modelBytes) {setSize(await modelStatus());throw Error('Modèle à préparer.')}
      if (config.device === 'auto') throw Error('Choisissez explicitement un périphérique pour comparer les essais.')
      await releaseEngine()
      setRows([]);setBenchStrict(config.strict);replay.current = [];replayId.current = crypto.randomUUID();setLast(undefined)
      await benchmark(scenario, doc, question, config, signal, setStatus, (row, input) => {
        setRows(current => [...current,row])
        if (keepReplay) replay.current.push(input)
      }, downloadMs)
      setStatus('Six essais terminés.')
    })})
  }

  async function importBench(file: File) {
    try {
      const input = JSON.parse(await file.text())
      const webRuns = rows.filter(row => row.engine === 'WebNN')
      if (input.schema !== 1 || !replayId.current || input.id !== replayId.current || webRuns.length !== 6 ||
          !Array.isArray(input.runs) || input.runs.length !== 6) throw Error('Résultats llama.cpp incompatibles avec cet essai.')
      const native = webRuns.map(row => {
        const match = input.runs.find((run: BenchRow) => run.run === row.run && run.phase === row.phase)
        const keys = ['total_ms','generation_ms','load_ms','calls','prompt_tokens','output_tokens','prefill_ms','decode_ms'] as const
        if (!match || match.context !== row.context || match.max_tokens !== row.max_tokens ||
            keys.some(key => typeof match[key] !== 'number' || !Number.isFinite(match[key]) || match[key] < 0))
          throw Error('Mesures llama.cpp invalides.')
        return {...row, ...Object.fromEntries(keys.map(key => [key,match[key]])), engine:'llama.cpp', device:'cpu',
          first_token_ms: typeof match.first_token_ms === 'number' ? match.first_token_ms : null,
          context_init_ms:null, asset_read_ms:null, session_create_ms:null, prefill_tokens:null,
          prompt_tokens_s:match.prefill_ms ? match.prompt_tokens * 1000 / match.prefill_ms : null,
          output_tokens_s:match.decode_ms ? match.output_tokens * 1000 / match.decode_ms : null,
          extraction_ms:null,index_ms:null,retrieval_ms:null,memory_bytes:null,download_ms:null}
      })
      setRows([...webRuns,...native]);setError('')
    } catch (error) {setError(detail(error))}
  }

  const update = <K extends keyof EngineConfig>(key: K, value: EngineConfig[K]) => {
    void releaseEngine()
    setConfig(current => ({...current,[key]:value}));setLast(undefined)
  }

  return <>
    <header className="top"><div><strong>Clair</strong><small>Mode navigateur</small></div>
      <nav aria-label="Navigation">
        <button aria-pressed={section === 'analyse'} onClick={() => setSection('analyse')}><FolderOpen size={17}/> Analyse</button>
        <button aria-pressed={section === 'diagnostic'} onClick={() => setSection('diagnostic')}><Settings2 size={17}/> Paramètres et diagnostic</button>
        <button aria-pressed={section === 'benchmark'} onClick={() => setSection('benchmark')}><Gauge size={17}/> Benchmark</button>
      </nav>
    </header>
    <div className="shell">
      <aside className="library">
        <h2>Documents</h2>
        <label className="import">Importer un document<input type="file" accept=".pdf,.docx,.txt" disabled={busy}
          onChange={event => {add(event.target.files?.[0]);event.target.value = ''}}/></label>
        <ul>{documents.map(item => <li key={item.id}><button className="document" aria-pressed={selected === item.id}
          disabled={busy} onClick={() => {setSelected(item.id);setSource(undefined)}}><FileText size={17}/>{item.name}</button></li>)}</ul>
        {doc && <button className="subtle" disabled={busy} onClick={() => {
          if (!confirm(`Supprimer « ${doc.name} » et son historique local ?`)) return
          void job(async signal => {
            await navigator.locks.request('clair:doc:' + doc.id,{signal},() => removeDocument(doc.id))
            if (cachedIndex.current?.id === doc.id) cachedIndex.current = undefined
            const remaining = await loadDocuments()
            setDocuments(remaining);setSelected(remaining[0]?.id ?? '');setSource(undefined)
          })
        }}>Supprimer la sélection</button>}
        <p className="muted"><LockKeyhole size={14}/> Documents et historique stockés dans ce navigateur.</p>
        <p className="muted">{offline ? 'Interface en cache.' : 'Cache hors ligne en attente.'} {ready ? 'Modèle prêt.' : 'Modèle à préparer.'}</p>
      </aside>
      <main>
        <div className="feedback">
          {status && <span role="status">{status}</span>}
          {busy && <button onClick={() => abort.current?.abort()}>Arrêter</button>}
          {error && <p role="alert">{error}</p>}
        </div>
        {section === 'diagnostic' && <>
          <h1>Paramètres d’inférence</h1>
          <div className="panel settings-grid">
            <label>Moteur<select aria-label="Moteur" value="webnn" onChange={() => {}} disabled={busy || !webnn}>
              <option value="webnn">WebNN</option>
              <option value="openvino" disabled>OpenVINO WebAssembly · expérimental</option>
              <option value="llama" disabled>llama.cpp · référence historique</option>
            </select></label>
            <label>Périphérique WebNN<select value={config.device} disabled={busy}
              onChange={e => update('device',e.target.value as EngineConfig['device'])}>
              <option value="auto" disabled={config.strict}>Automatique (NPU → GPU → CPU)</option>
              <option value="cpu">CPU</option><option value="gpu">GPU</option><option value="npu">NPU</option>
            </select></label>
            <label>Contexte<select disabled={busy} value={config.context} onChange={e => update('context',Number(e.target.value))}>
              {[2048,3072,4096,8192].map(value => <option key={value} value={value}>{value} tokens</option>)}
              <option disabled>16384 tokens · à valider</option>
            </select></label>
            <label>Tokens générés au maximum<select disabled={busy} value={config.maxTokens} onChange={e => update('maxTokens',Number(e.target.value))}>
              {[32,64,128,192,256,384,512].map(value => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <label className="choice"><input type="checkbox" checked={config.strict} disabled={busy} onChange={event => {
              const strict = event.target.checked
              void releaseEngine()
              setConfig(current => ({...current,strict,device:strict && current.device === 'auto' ? 'cpu' : current.device}))
              setLast(undefined)
            }}/> Interdire le repli CPU d’ONNX Runtime Web</label>
            <label className="choice"><input type="checkbox" checked={keepModel} disabled={busy} onChange={event => {
              const next = event.target.checked
              setKeepModel(next)
              localStorage.setItem('clair:keep-model-loaded', next ? 'yes' : 'no')
              if (!next) void releaseEngine()
              else if (modelLoaded) {
                clearTimeout(engineTimer.current)
                engineTimer.current = setTimeout(() => {void releaseEngine()},120_000)
              }
            }}/> Garder le modèle chargé deux minutes entre les questions</label>
            <p className="muted">Cette option évite de recharger Qwen entre deux questions rapprochées et peut mobiliser beaucoup de mémoire.</p>
            <p className="muted">Décodage glouton, température 0. Un thread ORT WASM. Le contexte demandé fixe la taille des tenseurs.</p>
          </div>
          <h2>{registry.profile.name}</h2>
          <div className="panel">
            <p>{mib(size)} / {mib(modelBytes)} Mio · {registry.quantization}</p>
            <progress aria-label="Stockage du modèle" max={modelBytes} value={size}/>
            <div className="actions">
              <button className="primary" disabled={busy || ready} onClick={() => prepare()}>Télécharger depuis l’hébergement</button>
              <label className="import">Importer les cinq fichiers<input type="file" multiple disabled={busy || ready}
                onChange={event => {if (event.target.files?.length) prepare([...event.target.files]);event.target.value = ''}}/></label>
              <button disabled={busy || !size} onClick={() => {
                if (!confirm('Supprimer le modèle de ce navigateur ?')) return
                void job(async () => {await releaseEngine();await deleteModel();setSize(0);setDownloadMs(null);setLast(undefined)})
              }}>Supprimer le modèle local</button>
            </div>
          </div>
          <h2>Diagnostic matériel</h2>
          <div className="panel">
            <p>Périphérique demandé : {config.device.toUpperCase()}. {last
              ? `Dernière génération : contexte ${last.device.toUpperCase()}, ${last.dispatches} dispatches WebNN.`
              : 'Génération dans cette session : à vérifier.'}</p>
            <p>Backend natif non vérifié. {openVinoStatus} {nativeStatus}</p>
            <button disabled={busy} onClick={() => void job(async () => {setHardware(await inspectHardware())})}>Tester les capacités du navigateur</button>
            {hardware && <dl className="details">{Object.entries(hardware).map(([name,value]) =>
              <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
          </div>
        </>}
        {section === 'analyse' && <>
          <h1>{doc?.name ?? 'Analyser un document'}</h1>
          {!doc && <p className="muted">Importez un PDF, un DOCX ou un TXT pour poser une question et consulter les sources.</p>}
          {doc && <>
            <p className="muted">{doc.pages} {doc.kind === 'pdf' ? 'page' : 'bloc'}{doc.pages > 1 ? 's' : ''}
              {' · '}{doc.sources.length} passage{doc.sources.length > 1 ? 's' : ''}</p>
            {doc.warnings.map(warning => <p key={warning} className="muted">{warning}</p>)}
            {!ready && <button onClick={() => setSection('diagnostic')}>Préparer le modèle</button>}
            {!webnn && <p>Ce profil de navigateur ne donne pas accès à WebNN. Sur Windows, ouvre Clair avec
              <strong> demarrer-navigateur.bat</strong> dans le dossier du projet. Ce lanceur ouvre un profil Edge dédié.</p>}
            <form className="panel" onSubmit={event => {event.preventDefault();ask('question')}}>
              <label>Question<textarea value={question} onChange={event => setQuestion(event.target.value)} maxLength={2000}
                placeholder="Que souhaitez-vous vérifier dans ce document ?"/></label>
              <div className="actions">
                <button className="primary" disabled={busy || !question.trim() || (!directAnswer && (!ready || !webnn))}>Poser la question</button>
                <button type="button" disabled={busy || !ready || !webnn} onClick={() => ask('rapide')}>Résumé rapide</button>
                <button type="button" disabled={busy || !ready || !webnn} onClick={() => ask('approfondi')}>Résumé approfondi</button>
                <button type="button" disabled={busy || !ready || !webnn} onClick={() => ask('extraction')}>Extraire dates, montants et noms</button>
              </div>
            </form>
            {last && lastTimes && <details className="panel"><summary>Dernier calcul · WebNN {last.device.toUpperCase()}</summary>
              <p>Chargement {seconds(lastTimes.loading)} · lecture {seconds(lastTimes.reading)}
                {' · rédaction '}{seconds(lastTimes.writing)}
                {lastTimes.verification > 0 && ` · vérification du périphérique ${seconds(lastTimes.verification)}`}
                {lastTimes.failedAttempts > 0 && ` · périphériques écartés ${seconds(lastTimes.failedAttempts)}`}
                {' · autres opérations '}{seconds(lastTimes.other)}
                {' · '}{last.output_tokens} tokens dans la réponse finale</p>
              {modelLoaded && <button type="button" disabled={busy} onClick={() => void releaseEngine()}>Libérer la mémoire du modèle</button>}
            </details>}
            {doc.history.map((answer,index) => <article className="panel exchange" key={index}>
              <h2>{answer.question}</h2><p className="answer">{answer.text}</p>
              {answer.notice && <p className="muted">{answer.notice}</p>}
              {!answer.sources.length && Boolean(answer.evidence?.length) && <p className="muted">Passages fournis au modèle</p>}
              <div className="actions">{(answer.sources.length ? answer.sources : answer.evidence ?? []).map(id => {
                const match = doc.sources[id - 1]
                return match && <button key={id} onClick={() => setSource(match)}>[S{id}] · {doc.kind === 'pdf' ? 'Page' : 'Bloc'} {match.page}</button>
              })}</div>
            </article>)}
            {draft && <article className="panel"><h2>Réponse en cours</h2><p className="answer">{draft}</p></article>}
            {source && <article className="panel"><h2>Source S{source.id} · {doc.kind === 'pdf' ? 'Page' : 'Bloc'} {source.page}</h2>
              <p className="answer">{source.text}</p><button onClick={() => setSource(undefined)}>Fermer la source</button></article>}
          </>}
        </>}
        {section === 'benchmark' && <>
          <h1>Benchmark</h1>
          <div className="panel">
            <label>Scénario<select disabled={busy} value={scenario} onChange={e => setScenario(e.target.value as Scenario)}>
              {Object.entries(scenarios).map(([key,label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
            {['court','vingt','long'].includes(scenario) && <label>Question de référence
              <input value={question} onChange={event => setQuestion(event.target.value)} maxLength={2000}/></label>}
            <p>{scenario === 'texte' ? 'Sans document' : doc?.name ?? 'Sélectionnez un document dans la bibliothèque.'} · WebNN {config.device.toUpperCase()} · {config.context} tokens de contexte</p>
            <label className="choice"><input type="checkbox" disabled={busy} checked={keepReplay} onChange={event => {
              setKeepReplay(event.target.checked)
              if (!event.target.checked) replay.current = []
            }}/> Conserver les prompts pour une comparaison locale llama.cpp</label>
            {keepReplay && <p className="muted">Le fichier de comparaison exporté contient les extraits effectivement fournis au modèle.</p>}
            <div className="actions"><button className="primary" disabled={busy || !ready || !webnn}
              onClick={runBench}>Lancer trois paires froid / chaud</button></div>
          </div>
          {rows.length > 0 && <div className="panel">
            <h2>Mesures réalisées</h2>
            <div className="table-scroll"><table><thead><tr><th>Moteur · contexte · phase</th><th>Essais</th><th>Médiane</th><th>Min. – max.</th></tr></thead>
              <tbody>{Object.entries(descriptiveStats(rows)).map(([group,values]) => <tr key={group}><td>{group}</td>
                <td>{values.n}</td><td>{seconds(values.median_ms)}</td><td>{seconds(values.min_ms)} – {seconds(values.max_ms)}</td></tr>)}</tbody></table></div>
            <details>
              <summary>Détail des essais</summary>
              <div className="table-scroll"><table><thead><tr><th>Essai</th><th>Chargement</th><th>Premier token</th>
                <th>Tokens en entrée / sortie</th><th>Tokens de sortie/s</th><th>Durée totale</th></tr></thead>
                <tbody>{rows.map((row,index) => <tr key={index}><td>{row.engine} · {row.run} · {row.phase}</td>
                  <td>{row.load_ms === null ? '—' : seconds(row.load_ms)}</td>
                  <td>{row.first_token_ms === null ? '—' : seconds(row.first_token_ms)}</td>
                  <td>{row.prompt_tokens} / {row.output_tokens}</td>
                  <td>{row.output_tokens_s?.toFixed(2) ?? '—'}</td><td>{seconds(row.total_ms)}</td></tr>)}</tbody></table></div>
            </details>
            <div className="actions">
              <button onClick={() => exportBench(rows,'json',benchStrict)}>Exporter JSON</button>
              <button onClick={() => exportBench(rows,'csv',benchStrict)}>Exporter CSV</button>
              {replay.current.length === 6 && !busy && <>
                <button onClick={() => download('clair-rejeu-local.json',JSON.stringify({schema:1,id:replayId.current,
                  context:rows[0].context,max_tokens:rows[0].max_tokens,runs:replay.current},null,2),'application/json')}>Exporter le rejeu local</button>
                <label className="import">Importer les mesures llama.cpp<input type="file" accept=".json" onChange={event => {
                  const file = event.target.files?.[0];if (file) void importBench(file);event.target.value = ''
                }}/></label>
              </>}
            </div>
          </div>}
        </>}
      </main>
    </div>
  </>
}

createRoot(document.getElementById('root')!).render(<App/>)
