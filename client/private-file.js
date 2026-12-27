// The user chooses an existing folder and one new filename. HTTP metadata
// and imported identifiers are never treated as paths.
const fs = process.getBuiltinModule('node:fs')
const path = process.getBuiltinModule('node:path')

export function fileProblem(message) {
  const error = new Error(message)
  error.code = 'PRIVATE_FILE'
  return error
}

export function destination(folder, name) {
  if (typeof folder !== 'string' || !folder.trim() || !folder.isWellFormed() ||
      folder.includes('\0') || !path.isAbsolute(folder)) {
    throw fileProblem('Choose an absolute destination folder.')
  }
  if (typeof name !== 'string' || !name.isWellFormed() || !name.trim() ||
      name.trim() !== name || /[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) ||
      name.startsWith('.') || name.endsWith('.') || new TextEncoder().encode(name).length > 240) {
    throw fileProblem('Choose a single new name without path separators.')
  }
  try {
    const directory = path.resolve(folder)
    if (!fs.lstatSync(directory).isDirectory() || fs.realpathSync(directory) !== directory) throw Error()
    const target = path.join(directory, name)
    if (fs.lstatSync(target, { throwIfNoEntry: false })) throw fileProblem('That name already exists. Choose another.')
    return target
  } catch (error) {
    if (error?.code === 'PRIVATE_FILE') throw error
    throw fileProblem('Choose an accessible directory without symbolic links.')
  }
}

export function writePrivate(file, bytes) {
  try {
    fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
    const stat = fs.lstatSync(file)
    if (!stat.isFile() || stat.nlink > 1 || stat.size !== bytes.length ||
        (process.platform !== 'win32' && (stat.mode & 0o077))) throw Error()
  } catch (error) {
    if (error?.code === 'EEXIST') throw fileProblem('That name already exists. Choose another.')
    throw fileProblem('Could not finish writing. Check for a partial file and available space.')
  }
}
