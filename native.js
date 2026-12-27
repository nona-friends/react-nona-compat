import { mount } from './src/index.js'
import App from './client/App'

mount(process.getBuiltinModule('nona:gui'), App, {
  title: 'Bruno | Header inspector',
  width: 940,
  height: 620,
  minWidth: 780,
  minHeight: 600,
  trace: process.argv.includes('--trace')
})
