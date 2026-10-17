/// <reference types="@electron-forge/plugin-vite/forge-vite-env" />
declare module '*.css';

declare module 'sql.js/dist/sql-wasm-inline.js' {
  import initSqlJs = require('sql.js');
  export = initSqlJs;
}
