/** 服务层统一返回结构与错误码 */

export type ErrorCode =
  | 'E-VALIDATION'
  | 'E-DUP-BILL'
  | 'E-STOCK-NEG'
  | 'E-UNBALANCED'
  | 'E-OVER-ALLOC'
  | 'E-ALREADY-VOID'
  | 'E-PERIOD-CLOSED'
  | 'E-DB';

export type Fail = { ok: false; code: ErrorCode; message: string };
export type Result<T extends object = object> = ({ ok: true } & T) | Fail;

/** 业务异常：在事务内抛出以触发回滚，由服务入口统一转为 Fail */
export class BizError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'BizError';
    this.code = code;
  }
}

/** 开发模式下记录关键动作（过账、作废、导入），便于排查 */
export function logAction(action: string, detail: string): void {
  if (import.meta.env.DEV) {
    console.info(`[QC] ${action}：${detail}`);
  }
}

/** 把事务内抛出的异常转为统一失败结构；未知异常归为 E-DB */
export function toFail(error: unknown, fallbackMessage = '操作失败，请重试'): Fail {
  if (error instanceof BizError) {
    return { ok: false, code: error.code, message: error.message };
  }
  const detail = error instanceof Error ? error.message : String(error);
  console.error('[QC] 存储操作失败：', error);
  return { ok: false, code: 'E-DB', message: `${fallbackMessage}（${detail}）` };
}
