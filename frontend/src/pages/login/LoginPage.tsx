import { useState, type FormEvent } from 'react';
import logoImg from '../../assets/logo.svg';
import { api, ApiError } from '../../api';

import { Spinner } from '../../components/UiIcons';
interface LoginPageProps {
  onLogin: (role: 'dispatcher' | 'contractor') => void;
}

// Макет «Веб/Вход» (1366×768): карточка 460×537, #F5F5F5, радиус 22, отступы 41/66/47;
// поля 48 px (рамка 2 px #9E9E9E, радиус 12, тень), кнопка 187×43, радиус 12.
const fieldClass =
  'h-12 w-full rounded-xl border-2 border-neutral-400 bg-white px-[13px] text-sm font-normal text-neutral-800 shadow-[0_4px_8px_rgba(0,0,0,0.15)] outline-none placeholder:text-neutral-400 focus:border-red-700 transition-colors';

export default function LoginPage({ onLogin }: LoginPageProps) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    if (!login.trim() || !password.trim()) {
      setErrorMessage('Введите логин и пароль');
      return;
    }

    setIsLoading(true);
    try {
      const response = await api.staffLogin(login.trim(), password);
      onLogin(response.role);
    } catch (err) {
      // message приходит с бэкенда по-русски («Неверный логин или пароль», «Слишком много попыток…»)
      setErrorMessage(err instanceof ApiError ? err.message : 'Не удалось войти: сервер недоступен');
    } finally {
      setIsLoading(false);
    }
  }


  return (
    <main className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-white px-4 py-8">
      <div className="w-full max-w-[460px] rounded-[22px] bg-neutral-100 px-6 pb-10 pt-8 sm:px-[66px] sm:pb-[47px] sm:pt-[41px]">
        <form onSubmit={onSubmit} className="flex w-full flex-col items-center gap-[79px]" noValidate>
          <div className="flex h-[90px] w-full max-w-[334px] items-center drop-shadow-[0_4px_4px_rgba(0,0,0,0.15)]">
            <img src={logoImg} alt="Логотип NEO-СЕРВИС" className="h-[90px] w-[67px] shrink-0 object-contain" />
            <span className="ml-[10px] text-xl font-bold leading-tight text-black sm:text-2xl">
              NEO-СЕРВИС: ЯМОЧНЫЙ РЕМОНТ
            </span>
          </div>

          <div className="flex w-full flex-col gap-[18px]">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-light text-neutral-800">Логин</span>
              <input
                type="text"
                placeholder="Введите логин"
                value={login}
                onChange={(e) => setLogin(e.target.value)}
                className={fieldClass}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-light text-neutral-800">Пароль</span>
              <input
                type="password"
                placeholder="Введите пароль"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={fieldClass}
              />
            </label>

            {errorMessage && <p className="text-xs font-normal text-red-700">{errorMessage}</p>}
          </div>

          <button
            type="submit"
            disabled={isLoading}
            className="flex h-[43px] w-[187px] items-center justify-center rounded-xl bg-red-700 text-sm font-normal text-white shadow-[0_4px_4px_rgba(0,0,0,0.15)] transition-colors hover:bg-red-800 disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? <Spinner className="h-5 w-5 animate-spin" /> : 'Войти'}
          </button>
        </form>
      </div>

    </main>
  );
}
