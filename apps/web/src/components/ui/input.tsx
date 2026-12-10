import { useId, type ChangeEvent, type InputHTMLAttributes, type Ref } from 'react';
import { cn } from './cn';
import { DatePicker } from './date-picker';
import { MonthSelect } from './month-select';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  isMono?: boolean;
  hasLeadingIcon?: boolean;
  ref?: Ref<HTMLInputElement>;
}

export function Input({
  label,
  isMono = false,
  hasLeadingIcon = false,
  id,
  type,
  value,
  placeholder,
  required,
  disabled,
  className,
  onChange,
  ref,
  ...props
}: InputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;

  if (type === 'month') {
    return (
      <MonthSelect
        id={id}
        label={label}
        ariaLabel={props['aria-label']}
        value={typeof value === 'string' ? value : ''}
        placeholder={placeholder}
        disabled={disabled}
        className={className}
        onChange={(ym) => onChange?.({ target: { value: ym }, currentTarget: { value: ym } } as ChangeEvent<HTMLInputElement>)}
      />
    );
  }

  if (type === 'date') {
    const strVal = typeof value === 'string' ? value : '';

    return (
      <DatePicker
        id={id}
        label={label}
        ariaLabel={props['aria-label']}
        value={strVal}
        min={typeof props.min === 'string' ? props.min : undefined}
        max={typeof props.max === 'string' ? props.max : undefined}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        className={className}
        onChange={(iso) => {
          if (onChange) {
            const synthetic = {
              target: { value: iso },
              currentTarget: { value: iso },
            } as ChangeEvent<HTMLInputElement>;

            onChange(synthetic);
          }
        }}
      />
    );
  }

  const inputNode = (
    <input
      ref={ref}
      id={inputId}
      type={type}
      value={value}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      onChange={onChange}
      className={cn(
        'block w-full appearance-none rounded-lg border border-zinc-950/10 bg-white py-2.5 text-base/6 text-zinc-950 shadow-2xs placeholder:text-zinc-400 hover:border-zinc-950/20 focus:border-zinc-950 focus:outline-none sm:py-1.5 sm:text-sm/6 dark:border-white/10 dark:bg-white/5 dark:text-white dark:placeholder:text-zinc-500 dark:hover:border-white/20 dark:focus:border-white/40',
        hasLeadingIcon ? 'ps-9 pe-3.5 sm:ps-9 sm:pe-3' : 'px-3.5 sm:px-3',
        isMono && 'font-mono-num',
        className
      )}
      {...props}
    />
  );

  if (!label) {
    return inputNode;
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={inputId}
        className="block text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-zinc-200"
      >
        {label}
      </label>
      {inputNode}
    </div>
  );
}
