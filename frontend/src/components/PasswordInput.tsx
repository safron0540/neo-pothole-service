import { useState, type ComponentProps } from 'react';

export function PasswordInput({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false);
  const action = visible ? 'Скрыть пароль' : 'Показать пароль';
  return (
    <div className="relative w-full">
      <input {...props} type={visible ? 'text' : 'password'} className={className + ' !pr-11'} />
      <button
        type="button"
        aria-label={action}
        title={action}
        onClick={() => setVisible((v) => !v)}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-lg text-neutral-600 hover:text-red-700 focus-visible:outline-red-700 cursor-pointer"
      >
        <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
          <circle cx="12" cy="12" r="3" />
          {visible && <path d="M3 3l18 18" />}
        </svg>
      </button>
    </div>
  );
}
