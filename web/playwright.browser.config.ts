import {defineConfig} from '@playwright/test'

const port = Number(process.env.CLAIR_BROWSER_TEST_PORT ?? 8877)
const url = `http://127.0.0.1:${port}/`
export default defineConfig({
  testDir:'./tests-browser',
  outputDir:process.env.CLAIR_BROWSER_TEST_OUTPUT || './test-results',
  workers:1,
  timeout:45_000,
  reporter:'list',
  use:{
    baseURL:url,
    channel:process.env.CLAIR_BROWSER_CHANNEL || 'msedge',
    launchOptions:{chromiumSandbox:true,ignoreDefaultArgs:['--enable-unsafe-swiftshader'],args:process.env.CLAIR_BROWSER_REAL
      ? ['--enable-features=WebMachineLearningNeuralNetwork'] : []},
  },
  webServer:{command:'node scripts/serve-browser.mjs',url,env:{CLAIR_BROWSER_PORT:String(port)}},
})
