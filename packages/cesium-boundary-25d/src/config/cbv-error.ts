/**
 * 库统一错误（父脊柱约定：库报错英文 + `CBV-xxx` 错误码；应用 UI 再转译中文文案）。
 * 码位正本见 epic-core contract.yaml：CBV-4xx = 配置校验与渲染器/边界状态。
 */
export class CbvError extends Error {
  /** CBV 错误码，如 'CBV-406' */
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'CbvError';
    this.code = code;
  }
}
