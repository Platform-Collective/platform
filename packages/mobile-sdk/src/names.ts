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

// Person names are stored as "Last,First". These helpers mirror `@hcengineering/contact`,
// without its global "last name first" setting: the caller passes the order,
// and `formatName` trims the result.

const SEP = ','

/**
 * @public
 */
export function combineName (first: string, last: string): string {
  return (last ?? '') + SEP + (first ?? '')
}

/**
 * @public
 */
export function getFirstName (name: string): string {
  return name !== undefined ? name.substring(name.indexOf(SEP) + 1) : ''
}

/**
 * @public
 */
export function getLastName (name: string): string {
  return name !== undefined ? name.substring(0, name.indexOf(SEP)) : ''
}

/**
 * Formats a stored person name for display.
 * @public
 */
export function formatName (name: string, lastNameFirst: boolean = false): string {
  const formatted = lastNameFirst
    ? getLastName(name) + ' ' + getFirstName(name)
    : getFirstName(name) + ' ' + getLastName(name)
  return formatted.trim()
}
