import {expect, test} from '@playwright/test'
import {readFile} from 'node:fs/promises'

function simplePdf() {
  const content = 'BT /F1 14 Tf 50 700 Td (Budget: 240 000 euros) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]
  let document = '%PDF-1.4\n'
  const offsets = objects.map((object,index) => {
    const offset = document.length
    document += `${index + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  return Buffer.from(document + `xref\n0 6\n0000000000 65535 f \n` +
    offsets.map(value => String(value).padStart(10,'0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${document.length}\n%%EOF\n`)
}

test('extraction PDF, DOCX et TXT hors ligne avec persistance et sans API', async ({page,context}) => {
  const unexpected: string[] = []
  context.on('request', request => {
    if (new URL(request.url()).hostname !== '127.0.0.1' || request.method() !== 'GET' ||
        new URL(request.url()).pathname.startsWith('/api/')) unexpected.push(request.url())
  })
  await page.goto('/')
  await expect(page.getByText('Interface en cache.')).toBeVisible({timeout:25_000})
  const offlineAssets = await page.evaluate(async () =>
    (await caches.keys()).length && (await caches.match('/index.html'))?.ok)
  expect(offlineAssets).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', {name:'Analyser un document'})).toBeVisible()
  const upload = page.getByLabel('Importer un document')
  await upload.setInputFiles({name:'Budget-test.pdf', mimeType:'application/pdf', buffer:simplePdf()})
  await expect(page.getByRole('heading',{name:'Budget-test.pdf'})).toBeVisible()
  await expect(page.getByText('1 page · 1 passage')).toBeVisible()
  await upload.setInputFiles({name:'Horizon.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer:await readFile('../tests/fixtures/horizon.docx')})
  await expect(page.getByRole('heading',{name:'Horizon.docx'})).toBeVisible()
  await upload.setInputFiles({name:'Horizon.txt',mimeType:'text/plain',buffer:await readFile('../tests/fixtures/horizon.txt')})
  await expect(page.getByRole('heading',{name:'Horizon.txt'})).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button',{name:'Budget-test.pdf'})).toBeVisible()
  await page.getByRole('button',{name:'Budget-test.pdf'}).click()
  await expect(page.getByRole('heading',{name:'Budget-test.pdf'})).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button',{name:'Supprimer la sélection'}).click()
  await expect(page.getByRole('button',{name:'Budget-test.pdf'})).toHaveCount(0)
  expect(unexpected).toEqual([])
})

test('diagnostic et import du modèle contrôlé par SHA-256', async ({page}) => {
  await page.goto('/')
  await page.getByRole('button',{name:'Paramètres et diagnostic'}).click()
  await expect(page.getByText(/Backend natif non vérifié/)).toBeVisible()
  await page.getByRole('button',{name:'Tester les capacités du navigateur'}).click()
  await expect(page.getByText('SIMD WASM')).toBeVisible()
  await page.getByLabel('Importer les cinq fichiers').setInputFiles({
    name:'model.onnx',mimeType:'application/octet-stream',buffer:Buffer.alloc(419434),
  })
  await expect(page.getByRole('alert')).toContainText('SHA-256')
  await expect(page.getByRole('progressbar',{name:'Stockage du modèle'})).toHaveAttribute('value','0')
})

test('la mention d’auteur répond avec sa source sans charger de modèle', async ({page}) => {
  await page.goto('/')
  await page.getByLabel('Importer un document').setInputFiles({
    name:'notice.txt',mimeType:'text/plain',buffer:Buffer.from('Notice de test\nAuteur : Camille Martin\nCorps du document.'),
  })
  await expect(page.getByRole('heading',{name:'notice.txt'})).toBeVisible()
  for (const question of ["Qui est l’auteur du document ?", "qui est l'auteur ?"]) {
    await page.getByLabel('Question',{exact:true}).fill(question)
    await page.getByRole('button',{name:'Poser la question'}).click()
    const exchange = page.locator('.exchange').filter({has:page.getByRole('heading',{name:question,exact:true})})
    await expect(exchange.locator('.answer')).toHaveText('Le document indique Camille Martin comme auteur. [S1]')
    await expect(page.getByRole('status')).toContainText('0 appel au modèle')
  }
  await page.locator('.exchange button').last().click()
  await expect(page.getByRole('heading',{name:/Source S1/})).toBeVisible()
})
