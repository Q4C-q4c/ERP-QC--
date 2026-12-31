import type { ReactNode } from 'react';

interface FormFieldProps {
  label?: string;
  required?: boolean;
  error?: string | null;
  hint?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** 表单字段容器：统一「标签 + 控件 + 错误 / 提示」的间距与标红样式 */
export function FormField({ label, required, error, hint, className, children }: FormFieldProps) {
  return (
    <div className={`form-field${className ? ` ${className}` : ''}`}>
      {label ? (
        <label className="form-label">
          {required ? <span className="req">*</span> : null}
          {label}
        </label>
      ) : null}
      {children}
      {error ? (
        <div className="field-error" role="alert">
          {error}
        </div>
      ) : hint ? (
        <div className="field-hint">{hint}</div>
      ) : null}
    </div>
  );
}
