declare const __I18N_VERSION__: string;
declare module "virtual:i18n-catalog" {
  const catalog: { version: string; strings: string[] };
  export default catalog;
}
