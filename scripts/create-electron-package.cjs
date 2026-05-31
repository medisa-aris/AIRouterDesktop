const fs = require('fs')
const path = require('path')

const distElectron = path.join(process.cwd(), 'dist-electron')

if (!fs.existsSync(distElectron)) {
  fs.mkdirSync(distElectron, { recursive: true })
}

fs.writeFileSync(
  path.join(distElectron, 'package.json'),
  JSON.stringify(
    {
      type: 'commonjs'
    },
    null,
    2
  )
)

console.log('dist-electron/package.json created')