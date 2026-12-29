//
// Copyright © 2025 Hardcore Engineering Inc.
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

import * as fs from 'fs'
import * as yaml from 'js-yaml'
import * as path from 'path'
import { ImportError } from '../importer/errors'

const VARIABLE_REGEX = /\${\S+?}/
const YAML_HEADER_REGEX = /^---\n([\s\S]*?)\n---/
const MARKDOWN_CONTENT_REGEX = /^---\n[\s\S]*?\n---\n(.*)$/s

function parseYaml (content: string, filePath: string, linesBefore = 0): Record<string, any> {
  try {
    return yaml.load(content) as Record<string, any>
  } catch (error: any) {
    // The message of the YAML error quotes the content
    const line = error.mark?.line
    const position = typeof line === 'number' ? `, line ${line + linesBefore + 1}` : ''
    throw new ImportError(`Invalid YAML in ${path.basename(filePath)}${position}`)
  }
}

export function loadYaml (filePath: string): Record<string, any> {
  return parseYaml(fs.readFileSync(filePath, 'utf8'), filePath)
}

export class UnifiedFormatParser {
  constructor (private readonly variables: Record<string, any>) {}

  public readYaml (filePath: string): Record<string, any> {
    return this.resolveProps(loadYaml(filePath))
  }

  public readYamlHeader (filePath: string): Record<string, any> {
    const content = fs.readFileSync(filePath, 'utf8')
    const match = content.match(YAML_HEADER_REGEX)
    if (match != null) {
      return this.resolveProps(parseYaml(match[1], filePath, 1))
    }
    return {}
  }

  public readMarkdownContent (filePath: string): string {
    const content = fs.readFileSync(filePath, 'utf8')
    const match = content.match(MARKDOWN_CONTENT_REGEX)
    return match != null ? match[1] : content
  }

  public resolveProps (data: Record<string, any>): Record<string, any> {
    for (const key in data) {
      const value = (data as any)[key]
      ;(data as any)[key] = this.resolveValue(value)
    }
    return data
  }

  private resolveValue (value: any): any {
    if (typeof value === 'object') {
      if (Array.isArray(value)) {
        return value.map((v) => this.resolveValue(v))
      } else {
        return this.resolveProps(value)
      }
    } else if (typeof value === 'string') {
      while (true) {
        const matched = VARIABLE_REGEX.exec(value)
        if (matched === null) break
        const result = this.variables[matched[0]]
        if (result === undefined) {
          throw new ImportError('Unknown variable')
        } else {
          value = value.replaceAll(matched[0], result)
          VARIABLE_REGEX.lastIndex = 0
        }
      }
      return value
    }
    return value
  }
}
