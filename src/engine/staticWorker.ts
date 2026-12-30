/**
 * OffscreenCanvas worker: rasterises the cached ground / city layers off the
 * main thread and transfers them back as ImageBitmaps. While a bake is running
 * the engine keeps sliding the previous image, so panning never waits for it.
 */
import type { CityData } from '../types'
import type { View } from './renderUtils'
import { renderStaticLayers } from './staticRender'

interface InitMessage {
  type: 'init'
  city: CityData
}

interface RenderMessage {
  type: 'render'
  rev: number
  view: Omit<View, 'city'>
}


type Inbound = InitMessage | RenderMessage

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<Inbound>) => void) | null
  postMessage: (message: unknown, transfer?: Transferable[]) => void
}

let city: CityData | null = null
let ground: OffscreenCanvas | null = null
let cityLayer: OffscreenCanvas | null = null
let groundCtx: OffscreenCanvasRenderingContext2D | null = null
let cityCtx: OffscreenCanvasRenderingContext2D | null = null

function ensureLayers(width: number, height: number) {
  if (ground && ground.width === width && ground.height === height) return
  ground = new OffscreenCanvas(width, height)
  cityLayer = new OffscreenCanvas(width, height)
  groundCtx = ground.getContext('2d')
  cityCtx = cityLayer.getContext('2d')
  if (groundCtx) groundCtx.imageSmoothingEnabled = false
  if (cityCtx) cityCtx.imageSmoothingEnabled = false
}

scope.onmessage = (event) => {
  const message = event.data
  if (!message) return
  if (message.type === 'init') {
    city = message.city
    return
  }
  if (message.type !== 'render' || !city) return
  const view: View = { ...message.view, city }
  ensureLayers(view.width, view.height)
  if (!ground || !cityLayer || !groundCtx || !cityCtx) return
  renderStaticLayers(view, city, groundCtx, cityCtx, view.width, view.height)
  const groundBitmap = ground.transferToImageBitmap()
  const cityBitmap = cityLayer.transferToImageBitmap()
  scope.postMessage(
    {
      type: 'layer',
      rev: message.rev,
      camera: view.camera,
      width: view.width,
      height: view.height,
      ground: groundBitmap,
      city: cityBitmap,
    },
    [groundBitmap, cityBitmap],
  )
}
