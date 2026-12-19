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

import { combineName, formatName, getFirstName, getLastName } from '../names'

describe('names', () => {
  it('stores names as "Last,First"', () => {
    expect(combineName('Ada', 'Lovelace')).toBe('Lovelace,Ada')
  })

  it('splits a stored name', () => {
    expect(getFirstName('Lovelace,Ada')).toBe('Ada')
    expect(getLastName('Lovelace,Ada')).toBe('Lovelace')
  })

  it('formats a stored name in both orders', () => {
    expect(formatName('Lovelace,Ada')).toBe('Ada Lovelace')
    expect(formatName('Lovelace,Ada', true)).toBe('Lovelace Ada')
  })

  it('handles a name without a separator or without one of the parts', () => {
    expect(formatName('Ada')).toBe('Ada')
    expect(formatName(',Ada')).toBe('Ada')
    expect(formatName('Lovelace,')).toBe('Lovelace')
  })
})
