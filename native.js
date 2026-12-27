import { mount } from './src/index.js'
import App from './client/App'

mount(process.getBuiltinModule('nona:gui'), App, {
  title: 'Bruno | Header inspector',
  width: 940,
  height: 700,
  trace: process.argv.includes('--trace')
})
