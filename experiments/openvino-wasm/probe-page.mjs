const button = document.querySelector('button')
const output = document.querySelector('output')
button.addEventListener('click', () => {
  const worker = new Worker(new URL('./probe-worker.mjs',import.meta.url),{type:'module'})
  button.disabled = true
  const finish = text => {
    output.textContent = text
    button.disabled = false
    worker.terminate()
  }
  worker.onmessage = ({data}) => finish(data.error ??
    `Évaluation du graphe : ${data.text} · Périphériques Runtime : ${data.devices || 'aucun exposé'} · Graphe compilé CPU : ${data.cpu} · Graphe compilé TEMPLATE : ${data.template}`)
  worker.onerror = event => finish(event.message || 'Échec du worker OpenVINO.')
  worker.postMessage('generate')
})
