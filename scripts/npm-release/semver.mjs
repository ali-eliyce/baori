// Compares two exact npm versions. It only knows <major>.<minor>.<patch>[-prerelease], which is all a release carries.

const partsOf = (version) => {
  const [core, ...rest] = version.split('+')[0].split('-')
  return {
    core: core.split('.').map(Number),
    pre: rest.length === 0 ? [] : rest.join('-').split('.'),
  }
}

const isNumber = (text) => /^\d+$/.test(text)

const comparePart = (one, other) => {
  if (isNumber(one) && isNumber(other)) return Number(one) - Number(other)
  if (isNumber(one) !== isNumber(other)) return isNumber(one) ? -1 : 1
  if (one === other) return 0
  return one < other ? -1 : 1
}

const firstDifference = (ones, others) => {
  for (let at = 0; at < Math.min(ones.length, others.length); at += 1) {
    const difference = comparePart(String(ones[at]), String(others[at]))
    if (difference !== 0) return difference
  }
  return ones.length - others.length
}

/** Below 0 when `one` is lower than `other`, above 0 when higher, 0 when equal; a prerelease is lower than its release. */
export const compareVersions = (one, other) => {
  const [a, b] = [partsOf(one), partsOf(other)]
  const core = firstDifference(a.core, b.core)
  if (core !== 0) return core
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length
  return firstDifference(a.pre, b.pre)
}
