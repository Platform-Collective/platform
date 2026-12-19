//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import { type Config } from '../config'

const ENV_KEYS = [
  'SECRET',
  'LIBREOFFICE_TIMEOUT',
  'LIBREOFFICE_CONCURRENCY',
  'LIBREOFFICE_FIRST_PAGE_ONLY',
  'LIBREOFFICE_EMBEDDED_THUMBNAILS',
  'LIBREOFFICE_EMBEDDED_CONCURRENCY',
  'LIBREOFFICE_MAX_FILE_SIZE'
] as const

const DEFAULTS = {
  concurrency: 2,
  timeout: 60 * 1000,
  firstPageOnly: true,
  embeddedThumbnails: true,
  embeddedConcurrency: 4,
  maxFileSize: 50 * 1024 * 1024
}

function loadConfig (env: Partial<Record<(typeof ENV_KEYS)[number], string>>): Config {
  for (const key of ENV_KEYS) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete process.env[key]
  }
  Object.assign(process.env, { SECRET: 'secret', ...env })

  let config: Config | undefined
  jest.isolateModules(() => {
    config = require('../config').default
  })
  if (config === undefined) {
    throw new Error('config was not loaded')
  }
  return config
}

describe('config', () => {
  const originalEnv = { ...process.env }

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  describe('LibreOffice', () => {
    it('should use defaults', () => {
      expect(loadConfig({}).LibreOffice).toEqual(DEFAULTS)
    })

    it('should read values from environment', () => {
      const config = loadConfig({
        LIBREOFFICE_TIMEOUT: '30',
        LIBREOFFICE_CONCURRENCY: '4',
        LIBREOFFICE_FIRST_PAGE_ONLY: 'false',
        LIBREOFFICE_EMBEDDED_THUMBNAILS: 'false',
        LIBREOFFICE_EMBEDDED_CONCURRENCY: '8',
        LIBREOFFICE_MAX_FILE_SIZE: '10'
      })

      expect(config.LibreOffice).toEqual({
        concurrency: 4,
        timeout: 30 * 1000,
        firstPageOnly: false,
        embeddedThumbnails: false,
        embeddedConcurrency: 8,
        maxFileSize: 10 * 1024 * 1024
      })
    })

    it.each(['abc', '', '0', '-5', 'NaN'])('should fall back to defaults for invalid value "%s"', (value) => {
      const config = loadConfig({
        LIBREOFFICE_TIMEOUT: value,
        LIBREOFFICE_CONCURRENCY: value,
        LIBREOFFICE_EMBEDDED_CONCURRENCY: value,
        LIBREOFFICE_MAX_FILE_SIZE: value
      })

      expect(config.LibreOffice).toEqual(DEFAULTS)
    })
  })
})
