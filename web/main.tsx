import { render } from 'solid-js/web'

import { App } from './App.tsx'
import { locale } from './i18n.ts'

document.documentElement.lang = locale()
render(() => <App />, document.getElementById('app')!)
