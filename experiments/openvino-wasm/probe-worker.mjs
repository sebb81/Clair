import initialize from './clair_openvino_probe.mjs'

self.onmessage = async () => {
  try {
    const openvino = await initialize()
    const text = openvino.generate('')
    let devices
    try { devices = openvino.availableDevices() } catch (error) { devices = String(error) }
    // Keep a trap in one backend from affecting the other backend's runtime state.
    const compiled = async device => {
      try { return (await initialize()).generateOnDevice(device) } catch (error) { return String(error) }
    }
    const cpu = await compiled('CPU')
    const template = await compiled('TEMPLATE')
    self.postMessage({text,devices,cpu,template})
  } catch (error) { self.postMessage({error:String(error)}) }
}
