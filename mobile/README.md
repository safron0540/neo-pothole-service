# NEO-СЕРВИС: Ямочный ремонт — мобильное приложение

Стек: React Native + TypeScript, Expo, React Navigation. По умолчанию приложение подключается к стенду `https://pothole.safronspace.ru/api/v1`.

## Запуск

1. Если файла `mobile/.env` ещё нет, скопируйте шаблон из корня репозитория: `Copy-Item mobile/.env.example mobile/.env`.
2. Установите зависимости и запустите Expo из папки `mobile`:

```
npm ci
npx expo start
```

Откройте QR-код в приложении Expo Go. Компьютер и телефон должны быть в одной Wi-Fi сети. После изменения `.env` перезапустите Expo, чтобы он подхватил новый URL.

Swagger UI стенда: https://pothole.safronspace.ru/api/docs. Карта использует тайлы `https://pothole.safronspace.ru/tiles/{z}/{x}/{y}.png`.

Для локальной разработки задайте в `mobile/.env` адрес локального backend, заканчивающийся на `/api/v1` (например, `http://10.0.2.2:8080/api/v1` для Android-эмулятора или `http://<IP-компьютера-в-Wi-Fi>:8080/api/v1` для телефона). Если `.env` не создан, в разработке автоматически используется адрес Expo-сервера и порт 8080.

Если `EXPO_PUBLIC_API_URL` не задан, production-сборка и веб-демо используют стенд. В режиме разработки приложение также обращается к стенду, если не удалось определить адрес Expo-сервера. Для подключения телефона к локальному Nginx укажите `NGINX_BIND=0.0.0.0` в корневом `.env` и пересоздайте контейнер Nginx. По умолчанию порт доступен только на компьютере.

## Push-уведомления Android

Создайте Android-приложение Firebase с package ID `ru.neoservice.potholes` и положите `google-services.json` в `mobile/` — файл исключён из Git. После входа приложение запрашивает разрешение и отправляет FCM-токен на `PUT /api/v1/me/device-token`; при смене токена регистрация обновляется, при выходе устройство отвязывается. Нажатие на push с `data.request_id` открывает соответствующую заявку.

Чтобы APK из GitHub Actions мог получать push, добавьте секрет репозитория `GOOGLE_SERVICES_JSON_BASE64`, содержащий Base64 от `google-services.json`. В PowerShell строку можно получить командой `[Convert]::ToBase64String([IO.File]::ReadAllBytes("mobile/google-services.json"))`. Если секрета нет, APK соберётся без FCM-конфигурации и принимать push не сможет.

Для тестовой APK через EAS привяжите проект из папки `mobile` командой `npx eas-cli@latest init`, затем в окружении EAS `preview` добавьте `GOOGLE_SERVICES_JSON` как секретную файловую переменную из `google-services.json`. Профиль `push-qa` собирает APK для внутреннего распространения:

```
npx eas-cli@latest build --platform android --profile push-qa
```

### Подготовка backend на стенде (DevOps)

Для Firebase-проекта `neo-pothole-push-qa` передайте service-account JSON на сервер защищённым способом и сохраните его как `/workspace/secrets/firebase.json`. Не добавляйте ключ в Git. Backend работает с UID 1000; файл должен быть ему доступен для чтения, например:

```
chown 1000:1000 /workspace/secrets/firebase.json
chmod 600 /workspace/secrets/firebase.json
```

В `/workspace/.env` добавьте:

```
FCM_CREDENTIALS_FILE=/run/secrets/firebase.json
```

`docker-compose.yml` уже монтирует `/workspace/secrets` в backend как `/run/secrets:ro`. После выкладки обновлённого backend пересоздайте контейнер и проверьте доступ к Firebase:

```
cd /workspace
docker compose up -d --no-deps --force-recreate backend
docker compose exec -T backend python -m scripts.check_fcm --project neo-pothole-push-qa --oauth
```

Автоматический деплой GitHub Actions запускается только после push в `main`; ветку `fix/fcm-staging` нужно слить в `main` либо развернуть отдельно.

## Что готово
- Вход, регистрация с проверкой согласий и пароля, карта с цветными маркерами,
  кластерами заявок и выбором заявки из группы, профиль с контактными данными,
  «Мои заявки», детали заявки и создание заявки с камерой.
- При регистрации формат электронной почты проверяется с пояснением у поля.
- Авторизация, отправка фото и заявок, просмотр и обновление списка заявок подключены к API.
- Перед отправкой приложение проверяет разрешение снимка (минимум 1280×720) и сжимает его в JPEG с качеством 75 % и длинной стороной до 1920 пикселей.
- В карточке заявки видны история статусов и фотографии до и после ремонта, если они есть.

## Структура

`src/api` — запросы, обновление JWT и преобразование ответов API · `src/screens` — экраны ·
`src/components` — общие элементы · `src/navigation` — маршруты ·
`src/store/AuthContext.tsx` — состояние авторизации · `src/theme` — цвета и статусы ·
`src/utils` — даты и валидаторы.
