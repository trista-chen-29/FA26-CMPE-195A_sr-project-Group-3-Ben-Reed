/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />
/// <reference types="vite/client" />
declare module '*.css';

declare module 'sql.js/dist/sql-wasm-inline.js' {
  import initSqlJs = require('sql.js');
  export = initSqlJs;
}

// Vite asset URL imports (https://vite.dev/guide/assets.html).
declare module '*?url' {
  const url: string;
  export default url;
}
