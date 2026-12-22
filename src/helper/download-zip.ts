// A single browser download for small UTF-8 CSV/TXT files. ZIP's "store"
// method keeps the exact bytes and requires the CRC-32 field in both headers.
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++)
    n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  return crc ^ 0xffffffff
}

export interface TextDownload {
  name: string
  text: string
}

export function zipTextFiles(files: TextDownload[]): Blob {
  const encoder = new TextEncoder()
  const entries: BlobPart[] = []
  const directory: BlobPart[] = []
  const used = new Set<string>()
  const now = new Date()
  const time =
    (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date =
    ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  let offset = 0
  let directorySize = 0
  for (const file of files) {
    // Issue titles can contain path separators or coincide after sanitizing.
    const safe = file.name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    let unique = safe
    let suffix = 1
    while (used.has(unique.toLowerCase()))
      unique = safe.replace(/(\.[^.]+)?$/, ' (' + ++suffix + ')$1')
    used.add(unique.toLowerCase())
    const name = encoder.encode(unique)
    const data = encoder.encode(file.text)
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    local.setUint16(4, 20, true)
    local.setUint16(6, 0x800, true) // UTF-8 file name
    local.setUint16(10, time, true)
    local.setUint16(12, date, true)
    local.setUint32(14, crc32(data), true)
    local.setUint32(18, data.length, true)
    local.setUint32(22, data.length, true)
    local.setUint16(26, name.length, true)
    entries.push(local, name, data)

    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true)
    central.setUint16(4, 20, true)
    new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4), 6)
    central.setUint32(42, offset, true)
    directory.push(central, name)
    offset += local.byteLength + name.length + data.length
    directorySize += central.byteLength + name.length
    if (
      name.length > 0xffff ||
      offset + directorySize > 0xffffffff ||
      files.length > 0xffff
    )
      throw new Error('超出 ZIP 格式容量，请减少本次下载的文件数量')
  }
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, directorySize, true)
  end.setUint32(16, offset, true)
  return new Blob([...entries, ...directory, end], { type: 'application/zip' })
}
