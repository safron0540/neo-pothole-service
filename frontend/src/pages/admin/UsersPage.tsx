import { PasswordInput } from '../../components/PasswordInput';
import { PageHeader } from '../../components/PageHeader';
import { useEffect, useState, type FormEvent } from 'react';
import { Pagination } from '../../components/Pagination';
import { api } from '../../api';
import type { AnyRole, Role, UserOut } from '../../api';
import { useReference } from '../../data/useReference';
import { useMe } from '../../data/useMe';

import { Icon } from '../../components/Icon';
import { Dropdown } from '../../components/Dropdown';
import { CloseIcon } from '../../components/UiIcons';
const ROLE_LABEL: Record<AnyRole, string> = { dispatcher: 'Диспетчер', contractor: 'Подрядчик', citizen: 'Гражданин' };
const PAGE_SIZE = 10;

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Неизвестная ошибка');

const fullName = (u: UserOut) => `${u.last_name} ${u.first_name}`.trim();
const initialsOf = (u: UserOut) => `${u.last_name[0] ?? ''}${u.first_name[0] ?? ''}`.toUpperCase() || '··';

export default function UsersPage() {
  const { contractors } = useReference();
  const me = useMe();

  const [roleFilter, setRoleFilter] = useState<'all' | Role>('all');
  const [page, setPage] = useState(1);
  const [tick, setTick] = useState(0);
  const [pageError, setPageError] = useState<string | null>(null);

  // Сотрудников немного — берём диспетчеров и подрядчиков разом (граждан в списке нет)
  // и фильтруем/листаем на клиенте
  const [result, setResult] = useState<{ tick: number; users: UserOut[]; error?: string } | null>(null);
  const isLoading = result?.tick !== tick;
  const users = result?.users ?? [];

  useEffect(() => {
    let cancelled = false;
    const loadStaff = async () => {
      const users: UserOut[] = [];
      while (!cancelled) {
        const batch = await api.getUsers({ staff_only: true, offset: users.length, limit: 200 });
        users.push(...batch.items);
        if (!batch.items.length || users.length >= batch.total) break;
      }
      if (!cancelled) setResult({ tick, users });
    };
    loadStaff()
      .catch((err: unknown) => !cancelled && setResult({ tick, users: [], error: errorText(err) }));
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const filteredUsers = users.filter((u) => roleFilter === 'all' || u.role === roleFilter);
  const activeDispatchers = users.filter((u) => u.role === 'dispatcher' && u.is_active).length;
  const dispatchersCount = users.filter((u) => u.role === 'dispatcher').length;
  const contractorsCount = users.filter((u) => u.role === 'contractor').length;
  const pagedUsers = filteredUsers.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // ---- Создание ----
  const [isModalOpen, setIsModalOpen] = useState(false);
  const emptyForm = { lastName: '', firstName: '', login: '', password: '', role: 'dispatcher' as Role, contractorId: '' };
  const [resetNotice, setResetNotice] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [editing, setEditing] = useState<UserOut | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setResetNotice('');
    setResetMode(false);
    setEditing(null);
    setForm(emptyForm);
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEdit = (user: UserOut) => {
    if (user.role === 'citizen') return;
    setResetNotice('');
    setResetMode(false);
    setEditing(user);
    setForm({
      lastName: user.last_name, firstName: user.first_name, login: user.login, password: '',
      role: user.role, contractorId: user.contractor_id == null ? '' : String(user.contractor_id),
    });
    setFormError(null);
    setIsModalOpen(true);
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    if (editing && resetMode) {
      if (!form.password) return setFormError('Введите новый пароль.');
      if (!window.confirm('Сбросить пароль и завершить все сеансы сотрудника ' + editing.login + '?')) return;
      setSaving(true);
      try {
        await api.resetUserPassword(editing.id, form.password);
        setResetNotice("Пароль для " + editing.login + " изменён. Старые сеансы завершены.");
        setForm(emptyForm);
        setIsModalOpen(false);
      } catch (err) { setFormError(errorText(err)); }
      finally { setSaving(false); }
      return;
    }
    if (!form.lastName.trim() || !form.firstName.trim() || !form.login.trim()) {
      return setFormError('Заполните фамилию, имя и логин.');
    }
    if (!editing && !form.password) return setFormError('Введите пароль.'); // требования к паролю проверяет бэкенд
    if (form.role === 'contractor' && !form.contractorId) return setFormError('Для подрядчика выберите организацию.');

    setSaving(true);
    try {
      const profile = {
        first_name: form.firstName.trim(),
        last_name: form.lastName.trim(),
        ...(form.role === 'contractor' ? { contractor_id: Number(form.contractorId) } : {}),
      };
      if (editing) {
        await api.updateUser(editing.id, profile);
      } else {
        await api.createUser({ ...profile, login: form.login.trim(), role: form.role, password: form.password });
      }
      setIsModalOpen(false);
      setTick((t) => t + 1);
    } catch (err) {
      setFormError(errorText(err)); // 409/422: текст с бэкенда
    } finally {
      setSaving(false);
    }
  };

  const removeUser = async (user: UserOut) => {
    if (!me || me.id === user.id || saving || isLoading) return;
    if (!window.confirm(
      `Удалить сотрудника ${fullName(user)} (${user.login})?\n\n` +
      'Все сеансы завершатся. История заявок сохранится. Восстановить аккаунт через панель будет нельзя, логин останется занят.',
    )) return;
    setSaving(true);
    setPageError(null);
    setResetNotice('');
    try {
      await api.deleteUser(user.id);
      if (pagedUsers.length === 1 && page > 1) setPage(page - 1);
      setTick((t) => t + 1);
      setResetNotice(`Сотрудник ${fullName(user)} удалён.`);
    } catch (err) {
      setPageError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleUser = async (user: UserOut) => {
    if (user.id === me?.id || saving) return;
    if (user.is_active && !confirm(`Отключить пользователя ${fullName(user)}?`)) return;
    setSaving(true);
    setPageError(null);
    try {
      await api.updateUser(user.id, { is_active: !user.is_active });
      setTick((t) => t + 1);
    } catch (err) {
      setPageError(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full h-10 px-3 bg-neutral-50 border border-neutral-200 rounded-xl outline-none';

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-neutral-100 text-neutral-800 antialiased page-inset">
      <div className="shrink-0">
        <PageHeader title="Пользователи системы" subtitle="Реестр учётных записей сотрудников и роли доступа" />
      </div>
      <div className="shrink-0 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Роль"
            className="neo-tabs"
          >
            {([
              { id: 'all' as const, label: `Все (${users.length})` },
              { id: 'dispatcher' as const, label: `Диспетчеры (${dispatchersCount})` },
              { id: 'contractor' as const, label: `Подрядчики (${contractorsCount})` },
            ]).map((tab) => {
              const active = roleFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setRoleFilter(tab.id);
                    setPage(1);
                  }}
                  className="neo-tab"
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <button
            onClick={openCreate}
            className="neo-button neo-button-primary ml-auto"
          >
            <Icon name="user-plus" className="h-[11px] w-[14px]" />
            <span>+ Добавить сотрудника</span>
          </button>
        </div>
        {resetNotice && <div role="status" className="p-3 text-sm">{resetNotice}</div>}
        {(pageError || result?.error) && (
          <div className="mt-3 text-xs font-medium text-red-600">
            {pageError ?? `Не удалось загрузить пользователей: ${result?.error}`}
          </div>
        )}
      </div>

      <div className="flex-1 pb-4 overflow-hidden flex flex-col">
        <div className="flex flex-1 flex-col justify-between overflow-hidden rounded-xl border border-neutral-200 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.05),0_1px_2px_-1px_rgba(0,0,0,0.05)]">
          <div className="overflow-auto">
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-neutral-200 bg-[rgba(248,250,252,0.8)] section-label">
                  <th className="px-5 py-5 font-bold">Сотрудник</th>
                  <th className="px-4 py-5 font-bold">Роль</th>
                  <th className="px-5 py-5 text-right font-bold">Действия</th>
                </tr>
              </thead>
              <tbody>
                {pagedUsers.map((user) => {
                  const isMe = me?.id === user.id;
                  const isDispatcher = user.role === 'dispatcher';
                  const restriction = isDispatcher && user.is_active && activeDispatchers <= 1
                    ? 'В системе должен остаться хотя бы один активный диспетчер'
                    : isMe ? 'Нельзя удалить или отключить свой аккаунт' : undefined;
                  return (
                    <tr key={user.id} className="border-b border-neutral-200 transition-colors hover:bg-neutral-100/50">
                      <td className="px-5 py-5">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                              isMe
                                ? 'bg-gradient-to-tr from-[#9F0E00] to-[#C42915] text-white'
                                : isDispatcher
                                ? 'bg-neutral-200 text-[#616161]'
                                : 'bg-[#FFE8DE] text-[#9E4123]'
                            }`}
                          >
                            {initialsOf(user)}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold leading-[18px] text-[#212121]">{fullName(user)}</div>
                            <div className="pt-1 text-xs text-[#212121]">{user.login}{!user.is_active && ' · Отключён'}</div>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-5">
                        <span
                          className={`inline-flex h-[26px] items-center gap-1.5 rounded-md border px-2.5 text-xs font-bold text-[#212121] ${
                            isDispatcher
                              ? 'border-[rgba(191,219,254,0.6)] bg-[#eff6ff]'
                              : 'border-[rgba(214,107,73,0.3)] bg-[#FFF3EE]'
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${isDispatcher ? 'bg-[#212121]' : 'bg-orange-500'}`} />
                          {ROLE_LABEL[user.role]}
                        </span>
                      </td>

                      <td className="px-5 py-5 text-right">
                        <div className="inline-flex items-center gap-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEdit(user)}
                            aria-label={`Редактировать ${fullName(user)}`}
                            className="neo-button neo-button-secondary h-9 w-9 px-0 text-red-700"
                          >
                            <Icon name="edit" className="h-3.5 w-3.5 [&_path]:fill-current" />
                          </button>
                          <button
                            type="button"
                            disabled={!me || !!restriction || saving || isLoading}
                            title={restriction}
                            onClick={() => toggleUser(user)}
                            className={`neo-button h-9 w-28 ${user.is_active ? 'neo-button-primary' : 'neo-button-secondary'}`}
                          >
                            {user.is_active ? 'Отключить' : 'Включить'}
                          </button>
                          <button
                            type="button"
                            onClick={() => removeUser(user)}
                            disabled={!me || !!restriction || saving || isLoading}
                            title={restriction ?? 'Удалить сотрудника'}
                            aria-label={`Удалить сотрудника ${fullName(user)}`}
                            className="neo-button neo-button-secondary h-9 w-9 px-0 text-red-700"
                          >
                            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
                              stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                            </svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!isLoading && pagedUsers.length === 0 && (
              <div className="py-10 text-center text-xs text-neutral-500">Сотрудников нет</div>
            )}
          </div>

          <div className="border-t border-neutral-200 px-5 py-3">
            <Pagination
              currentPage={page}
              totalItems={filteredUsers.length}
              pageSize={PAGE_SIZE}
              onPageChange={setPage}
              itemLabel="сотрудников"
            />
          </div>
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl p-6 w-full max-w-md shadow-2xl border border-neutral-200">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-neutral-900">{resetMode ? 'Новый пароль для ' + editing?.login : editing ? 'Редактирование сотрудника' : 'Новый сотрудник'}</h3>
              <button onClick={() => setIsModalOpen(false)} aria-label="Закрыть" className="neo-button neo-button-secondary neo-button-icon">
                <CloseIcon className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateUser} className="space-y-3.5 text-xs" noValidate>
              {!resetMode && <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-neutral-600 mb-1 font-medium">Фамилия *</label>
                  <input
                    type="text"
                    placeholder="Иванов"
                    value={form.lastName}
                    onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-neutral-600 mb-1 font-medium">Имя *</label>
                  <input
                    type="text"
                    placeholder="Иван"
                    value={form.firstName}
                    onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                    className={inputClass}
                  />
                </div>
              </div>

              <div>
                <label className="block text-neutral-600 mb-1 font-medium">Логин *</label>
                <input
                  type="text"
                  placeholder="i.ivanov"
                  disabled={!!editing}
                  value={form.login}
                  onChange={(e) => setForm({ ...form, login: e.target.value })}
                  className={inputClass}
                />
              </div>

              </>}
              {editing && me && me.id !== editing.id && <button type="button" className="neo-button neo-button-secondary" disabled={saving}
                onClick={() => { setResetMode(!resetMode); setFormError(null); setForm({...form,password:''}); }}>
                {resetMode ? 'Вернуться к профилю' : 'Сбросить пароль'}
              </button>}
              {(!editing || resetMode) && (
              <div>
                <label htmlFor="staff-password" className="block text-neutral-600 mb-1 font-medium">{resetMode ? 'Новый пароль · минимум 8 символов, заглавные и строчные буквы, цифры' : 'Пароль *'}</label>
                <PasswordInput
                  id="staff-password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className={inputClass}
                />
              </div>
              )}

              {!resetMode && <>
              <div>
                <label className="block text-neutral-600 mb-1 font-medium">Роль в системе *</label>
                <Dropdown
                  disabled={!!editing}
                  value={form.role}
                  onChange={(v) => setForm({ ...form, role: v as Role, contractorId: '' })}
                  ariaLabel="Роль в системе"
                  wrapperClassName="relative block w-full"
                  className={`${inputClass} font-semibold`}
                >
                  <option value="dispatcher">Диспетчер</option>
                  <option value="contractor">Подрядчик</option>
                </Dropdown>
              </div>

              {form.role === 'contractor' && (
                <div>
                  <label className="block text-neutral-600 mb-1 font-medium">Подрядная организация *</label>
                  <Dropdown
                    value={form.contractorId}
                    onChange={(v) => setForm({ ...form, contractorId: v })}
                    ariaLabel="Подрядная организация"
                    mutedWhenEmpty
                    wrapperClassName="relative block w-full"
                    className={inputClass}
                  >
                    <option value="">Выберите организацию…</option>
                    {contractors
                      .filter((c) => c.is_active || c.id === editing?.contractor_id)
                      .map((c) => (
                        <option key={c.id} value={String(c.id)}>
                          {c.name}
                        </option>
                      ))}
                  </Dropdown>
                </div>
              )}

              </>}
              {formError && <div className="text-red-600 font-medium">{formError}</div>}

              <div className="flex gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="neo-button neo-button-secondary flex-1"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="neo-button neo-button-primary flex-1"
                >
                  {resetMode ? 'Установить пароль' : editing ? 'Сохранить' : 'Создать'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
