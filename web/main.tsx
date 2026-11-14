import { render } from 'solid-js/web';
import { locale } from './i18n.ts';
import { App } from './App.tsx';

document.documentElement.lang = locale();
render(() => <App />, document.getElementById('app')!);
