import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') process.exit(0)

const root = fileURLToPath(new URL('../', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'my-phd-native-'))
const options = { cwd: root, stdio: 'inherit' }

// Embed the privacy descriptions in both the parent app and the command-line helper.
try {
  for (const [directory, name] of [
    ['voice', 'VoiceCapture'],
    ['calendarReader', 'CalendarReader']
  ]) {
    mkdirSync(join(root, 'out', directory), { recursive: true })
    const output = join(root, 'out', directory, name)
    const slices = ['arm64', 'x86_64'].map((arch) => {
      const slice = join(temp, arch)
      execFileSync(
        'xcrun',
        [
          'swiftc',
          '-parse-as-library',
          '-O',
          '-target',
          arch + '-apple-macosx13.0',
          'native/' + name + '.swift',
          ...['-sectcreate', '__TEXT', '__info_plist', 'native/' + name + '-Info.plist'].flatMap(
            (arg) => ['-Xlinker', arg]
          ),
          '-o',
          slice
        ],
        options
      )
      return slice
    })
    execFileSync('xcrun', ['lipo', '-create', ...slices, '-output', output], options)
    execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', output], options)
  }
} finally {
  rmSync(temp, { recursive: true, force: true })
}
