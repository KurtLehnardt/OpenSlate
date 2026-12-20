import { describe, it, expect, vi } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { OCR_ASSET_VERSION, OCR_PATHS } from '@/lib/ocr/config'
import { OcrError, ocrErrorMessage } from '@/lib/ocr/errors'
import {
  assessOcrText,
  mapOcrStatus,
  recognizeText,
  type OcrProgress,
  type TesseractLike,
  type TesseractWorkerLike,
} from '@/lib/ocr/recognize'

const blob = new Blob(['x'])

function fakeTesseract(recognize: TesseractWorkerLike['recognize'], captured?: { options?: Record<string, unknown>; worker?: TesseractWorkerLike }): TesseractLike {
  return {
    async createWorker(_langs, _oem, options) {
      const worker: TesseractWorkerLike = { recognize, terminate: vi.fn(async () => undefined) }
      if (captured) {
        captured.options = options
        captured.worker = worker
      }
      return worker
    },
  }
}

describe('mapOcrStatus', () => {
  it('maps tesseract.js log statuses to phases with increasing overall progress', () => {
    const a = mapOcrStatus('loading tesseract core', 0)!
    const b = mapOcrStatus('loading language traineddata', 0.5)!
    const c = mapOcrStatus('recognizing text', 0.5)!
    const d = mapOcrStatus('recognizing text', 1)!
    expect([a.phase, b.phase, c.phase]).toEqual(['engine', 'language', 'recognizing'])
    expect(a.overall).toBeLessThan(b.overall)
    expect(b.overall).toBeLessThan(c.overall)
    expect(c.overall).toBeLessThan(d.overall)
    expect(d.overall).toBe(1)
  })

  it('ignores unknown statuses and clamps bad progress', () => {
    expect(mapOcrStatus('something else', 0.3)).toBeNull()
    expect(mapOcrStatus('recognizing text', 5)!.overall).toBe(1)
    expect(mapOcrStatus('recognizing text', NaN)!.phaseProgress).toBe(0)
  })
})

describe('assessOcrText', () => {
  it('rejects empty or near empty output', () => {
    expect(assessOcrText('').ok).toBe(false)
    expect(assessOcrText('  \n .. ~ 12 34').ok).toBe(false)
    expect(assessOcrText('Pancakes').ok).toBe(false)
  })
  it('accepts a few real lines', () => {
    expect(assessOcrText('Pancakes\n2 cups flour\n1 egg').ok).toBe(true)
  })
})

describe('recognizeText (tesseract.js mocked)', () => {
  it('passes only same-origin asset paths and runs the LSTM engine', async () => {
    const captured: { options?: Record<string, unknown> } = {}
    const loadTesseract = async () => fakeTesseract(async () => ({ data: { text: 'hello', confidence: 90 } }), captured)
    await recognizeText(blob, { loadTesseract })
    expect(captured.options).toMatchObject({
      workerPath: `/ocr/${OCR_ASSET_VERSION}/worker.min.js`,
      corePath: `/ocr/${OCR_ASSET_VERSION}/core`,
      langPath: `/ocr/${OCR_ASSET_VERSION}/lang`,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: 'write',
    })
    for (const key of ['workerPath', 'corePath', 'langPath'] as const) {
      expect(String(captured.options![key]).startsWith('/')).toBe(true)
      expect(String(captured.options![key])).not.toMatch(/^(?:https?:)?\/\//)
    }
  })

  it('returns the recognized text and confidence and terminates the worker', async () => {
    const captured: { worker?: TesseractWorkerLike } = {}
    const loadTesseract = async () => fakeTesseract(async () => ({ data: { text: 'Flour\n2 cups', confidence: 81 } }), captured)
    const result = await recognizeText(blob, { loadTesseract })
    expect(result).toEqual({ text: 'Flour\n2 cups', confidence: 81 })
    expect(captured.worker!.terminate).toHaveBeenCalledTimes(1)
  })

  it('reports progress from the tesseract logger', async () => {
    const seen: OcrProgress[] = []
    const loadTesseract = async (): Promise<TesseractLike> => ({
      async createWorker(_l, _o, options) {
        const logger = options.logger as (m: { status: string; progress: number }) => void
        logger({ status: 'loading language traineddata', progress: 1 })
        logger({ status: 'recognizing text', progress: 0.4 })
        return { recognize: async () => ({ data: { text: 'ok text here' } }), terminate: async () => undefined }
      },
    })
    await recognizeText(blob, { loadTesseract, onProgress: (p) => seen.push(p) })
    expect(seen.some((p) => p.phase === 'language')).toBe(true)
    expect(seen.some((p) => p.phase === 'recognizing' && p.phaseProgress === 0.4)).toBe(true)
    expect(seen[seen.length - 1].overall).toBe(1)
  })

  it('cancel while recognizing terminates the worker and rejects with a cancelled error', async () => {
    const captured: { worker?: TesseractWorkerLike } = {}
    const ctl = new AbortController()
    const never = () => new Promise<never>(() => {})
    const loadTesseract = async () => fakeTesseract(never, captured)
    const promise = recognizeText(blob, { loadTesseract, signal: ctl.signal })
    await new Promise((r) => setTimeout(r, 0))
    ctl.abort()
    await expect(promise).rejects.toMatchObject({ code: 'cancelled' })
    expect(captured.worker!.terminate).toHaveBeenCalled()
  })

  it('an already aborted signal never loads the library', async () => {
    const loadTesseract = vi.fn()
    const ctl = new AbortController()
    ctl.abort()
    await expect(recognizeText(blob, { loadTesseract, signal: ctl.signal })).rejects.toMatchObject({ code: 'cancelled' })
    expect(loadTesseract).not.toHaveBeenCalled()
  })

  it('a library that fails to load is an engine error', async () => {
    const loadTesseract = async () => {
      throw new Error('chunk load failed')
    }
    await expect(recognizeText(blob, { loadTesseract })).rejects.toMatchObject({ code: 'engine_failed' })
  })

  it('a recognize failure is an engine error and still terminates the worker', async () => {
    const captured: { worker?: TesseractWorkerLike } = {}
    const loadTesseract = async () => fakeTesseract(async () => { throw new Error('wasm trap') }, captured)
    await expect(recognizeText(blob, { loadTesseract })).rejects.toBeInstanceOf(OcrError)
    expect(captured.worker!.terminate).toHaveBeenCalled()
  })
})

describe('ocrErrorMessage', () => {
  it('gives a clear message for each failure', () => {
    expect(ocrErrorMessage(new OcrError('no_text', ''))).toMatch(/No readable text/)
    expect(ocrErrorMessage(new OcrError('cancelled', ''))).toMatch(/Nothing was saved/)
    expect(ocrErrorMessage(new OcrError('unreadable_image', 'Bad.'))).toMatch(/could not be read/)
    expect(ocrErrorMessage(new OcrError('unsupported', 'That file is not an image.'))).toBe('That file is not an image.')
    expect(ocrErrorMessage(new OcrError('engine_failed', ''))).toMatch(/could not start/)
    expect(ocrErrorMessage(new Error('x'))).toMatch(/Something went wrong/)
  })
})

describe('no third party hosts for OCR assets', () => {
  it('OCR_PATHS are all same-origin absolute paths', () => {
    for (const v of Object.values(OCR_PATHS)) expect(v).toMatch(/^\/ocr\/\d+\.\d+\.\d+\//)
  })

  it('the asset version matches the pinned tesseract.js dependency and the installed package', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'))
    expect(pkg.dependencies['tesseract.js']).toBe(OCR_ASSET_VERSION)
    const installed = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', 'node_modules', 'tesseract.js', 'package.json'), 'utf8'))
    expect(installed.version).toBe(OCR_ASSET_VERSION)
  })

  it('the build is wired to copy and check the assets', () => {
    const web = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'))
    const root = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', '..', 'package.json'), 'utf8'))
    expect(web.scripts.postinstall).toContain('copy-ocr-assets')
    expect(web.scripts.prebuild).toContain('copy-ocr-assets')
    expect(web.scripts.build).toContain('copy-ocr-assets')
    expect(web.scripts.build).toContain('check-ocr-assets')
    // The root build (what Vercel runs) must go through the web package script, not call next directly.
    expect(root.scripts.build).toContain('@skylite/web')
    expect(root.scripts.build).not.toMatch(/\bnext build\b/)
    const config = readFileSync(join(__dirname, '..', '..', 'next.config.ts'), 'utf8')
    expect(config).toContain('PHASE_PRODUCTION_BUILD')
    expect(config).toContain('check-ocr-assets.mjs')
  })

  it('the check script fails the build when a runtime file is missing', async () => {
    const { execFileSync } = await import('node:child_process')
    const { mkdtempSync, mkdirSync, copyFileSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const scripts = join(__dirname, '..', '..', 'scripts')
    // A throwaway apps/web-shaped tree: scripts/ plus an empty public/ocr/<version>.
    const tmp = mkdtempSync(join(tmpdir(), 'ocr-check-'))
    mkdirSync(join(tmp, 'scripts'))
    for (const f of ['check-ocr-assets.mjs', 'ocr-assets.json']) copyFileSync(join(scripts, f), join(tmp, 'scripts', f))
    mkdirSync(join(tmp, 'public', 'ocr', OCR_ASSET_VERSION), { recursive: true })
    writeFileSync(join(tmp, 'public', 'ocr', OCR_ASSET_VERSION, 'worker.min.js'), 'x')
    let failed = false
    try {
      execFileSync(process.execPath, [join(tmp, 'scripts', 'check-ocr-assets.mjs')], { stdio: 'pipe' })
    } catch (e) {
      failed = (e as { status?: number }).status === 1
    }
    expect(failed).toBe(true)
  })

  it('no source file under lib/ocr or components/meals names a CDN host', () => {
    const roots = [join(__dirname, '..', 'lib', 'ocr'), join(__dirname, '..', 'components', 'meals')]
    const offenders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx)$/.test(name) && /cdn\.|unpkg|jsdelivr|cdnjs|https?:\/\//i.test(readFileSync(path, 'utf8'))) {
          offenders.push(path)
        }
      }
    }
    roots.forEach(walk)
    expect(offenders).toEqual([])
  })
})
