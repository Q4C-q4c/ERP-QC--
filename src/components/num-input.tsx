import { Input } from 'antd';

interface NumInputProps {
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
  placeholder?: string;
  disabled?: boolean;
  size?: 'small' | 'middle' | 'large';
  ariaLabel?: string;
}

/**
 * 金额 / 数量输入框：始终以字符串保存原始输入，解析与校验交给 domain/money 与 utils/validation，
 * 避免受控数字输入吞掉 "1." 或 "abc" 等中间状态，便于就地标红提示。
 */
function NumInputBase({ value, onChange, error, placeholder, disabled, size, ariaLabel }: NumInputProps) {
  return (
    <Input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      disabled={disabled}
      size={size}
      aria-label={ariaLabel}
      aria-invalid={error ? true : undefined}
      status={error ? 'error' : undefined}
      style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}
      autoComplete="off"
      spellCheck={false}
    />
  );
}

export function MoneyInput(props: NumInputProps) {
  return <NumInputBase {...props} />;
}

export function QtyInput(props: NumInputProps) {
  return <NumInputBase {...props} />;
}
