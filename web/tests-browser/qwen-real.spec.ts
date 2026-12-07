import {expect, test} from '@playwright/test'
import {readFile} from 'node:fs/promises'

test.skip(!process.env.CLAIR_BROWSER_REAL, 'Préparer le build statique avec --with-model.')
test('Qwen3 4B analyse un document et expose ses passages hors ligne', async ({page, context}, testInfo) => {
  test.setTimeout(600_000)
  const writes: string[] = []
  context.on('request', request => {
    const url = new URL(request.url())
    if ((url.protocol === 'http:' || url.protocol === 'https:') &&
        (request.method() !== 'GET' || url.hostname !== '127.0.0.1' || url.pathname.startsWith('/api/')))
      writes.push(request.url())
  })
  await page.goto('/')
  await expect(page.getByText('Interface en cache.')).toBeVisible({timeout:30_000})
  await page.getByRole('button',{name:'Paramètres et diagnostic'}).click()
  await page.getByRole('button',{name:'Télécharger depuis l’hébergement'}).click()
  await expect(page.getByRole('status')).toHaveText('Modèle prêt.',{timeout:180_000})
  console.log('Poids vérifiés et stockés dans OPFS.')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Interface en cache. Modèle prêt.')).toBeVisible()
  await page.getByLabel('Importer un document').setInputFiles({
    name:'Horizon.txt',mimeType:'text/plain',buffer:await readFile('../tests/fixtures/horizon.txt'),
  })
  await expect(page.getByRole('heading',{name:'Horizon.txt'})).toBeVisible()
  await page.getByLabel('Question',{exact:true}).fill('Quel est le budget total du programme Horizon en 2027 ? Réponds en une phrase.')
  await expect(page.getByRole('button',{name:'Poser la question'}), 'WebNN doit être disponible dans ce profil de test.').toBeEnabled()
  await page.getByRole('button',{name:'Poser la question'}).click()
  console.log('Génération Qwen3 4B demandée après rechargement hors ligne.')
  await expect(page.getByRole('heading',{name:'Réponse en cours'})).toBeVisible({timeout:230_000})
  await expect(page.locator('.exchange .answer')).toContainText(/240[\s\u00a0]000/,{timeout:240_000})
  const answer = await page.locator('.exchange .answer').textContent()
  await expect(page.locator('.exchange button').first()).toBeVisible()
  await page.locator('.exchange button').first().click()
  await expect(page.getByRole('heading',{name:/Source S\d+/})).toBeVisible()
  await page.getByRole('button',{name:'Paramètres et diagnostic'}).click()
  const diagnostics = page.getByText(/Dernière génération : contexte CPU, \d+ dispatches WebNN/)
  await expect(diagnostics).toBeVisible()
  await testInfo.attach('generation', {body:JSON.stringify({answer, diagnostics:await diagnostics.textContent(), writes}),
    contentType:'application/json'})
  if (process.env.CLAIR_BROWSER_DOCUMENT_RUNS) {
    await page.getByRole('button',{name:'Analyse',exact:true}).click()
    await page.getByRole('button',{name:'Résumé rapide'}).click()
    await expect(page.locator('.exchange')).toHaveCount(2,{timeout:220_000})
    await expect(page.locator('.exchange').last().locator('.answer')).toContainText(/Horizon|archives|240/)
    await page.getByRole('button',{name:'Extraire dates, montants et noms'}).click()
    await expect(page.locator('.exchange')).toHaveCount(3,{timeout:220_000})
    await expect(page.locator('.exchange').last().locator('.answer')).toContainText(/Nadia|240/)
    await page.getByRole('button',{name:'Résumé approfondi'}).click()
    await expect(page.getByRole('button',{name:'Arrêter',exact:true})).toBeVisible()
    await page.getByRole('button',{name:'Arrêter',exact:true}).click()
    await expect(page.getByRole('status')).toHaveText('Traitement arrêté.')
    await expect(page.locator('.exchange')).toHaveCount(3)
  }
  if (process.env.CLAIR_BROWSER_BENCH) {
    test.setTimeout(1_200_000)
    await page.getByRole('button',{name:'Paramètres et diagnostic'}).click()
    await page.getByLabel('Tokens générés au maximum').selectOption('32')
    await page.getByRole('button',{name:'Benchmark',exact:true}).click()
    await page.getByRole('button',{name:'Lancer trois paires froid / chaud'}).click()
    await expect(page.getByRole('status')).toHaveText('Six essais terminés.',{timeout:800_000})
    const exportFile = page.waitForEvent('download')
    await page.getByRole('button',{name:'Exporter JSON'}).click()
    const report = await (await exportFile).path()
    const json = JSON.parse(await readFile(report,'utf8'))
    expect(json.runs).toHaveLength(6)
    expect(json.runs.every((row: {output_tokens: number}) => row.output_tokens > 0)).toBe(true)
    await testInfo.attach('benchmark',{path:report,contentType:'application/json'})
  }
  expect(writes).toEqual([])
})
