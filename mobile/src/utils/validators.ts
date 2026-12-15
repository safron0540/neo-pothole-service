// БЗ-3: не менее 9 символов, латинские буквы разных регистров и цифры.
export function passwordChecks(password: string) {
  return [
    { ok: password.length >= 9, label: 'Не менее 9 символов' },
    { ok: /[a-z]/.test(password) && /[A-Z]/.test(password), label: 'Латинские буквы разных регистров' },
    { ok: !/[\u0400-\u052f]/.test(password), label: 'Без кириллицы' },
    { ok: /\d/.test(password), label: 'Хотя бы одна цифра' },
  ];
}

export const isPasswordValid = (p: string) => passwordChecks(p).every((c) => c.ok);
export const isEmail = (v: string) => /^\S+@\S+\.\S+$/.test(v.trim());
