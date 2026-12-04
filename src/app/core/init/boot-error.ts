/**
 * Static error page shown when the app cannot start (config-main.json failed
 * to load). Angular, translations and the library config are all unavailable at
 * this point, so the markup, texts and layout styles are inlined here. Global
 * styles (CSS variables, buttons, fonts, dark class) are already on the page.
 */

type BootErrorTexts = {
  title: string;
  message: string;
  suggestion1: string;
  suggestion2: string;
  footer: string;
  retry: string;
};

const TEXTS: Record<string, BootErrorTexts> = {
  cs: {
    title: 'Knihovnu se nepodařilo spustit',
    message: 'Aplikace nemohla načíst svou konfiguraci. Většinou jde o krátkodobý problém na naší straně. Co teď můžete zkusit?',
    suggestion1: 'obnovte stránku,',
    suggestion2: 'pokud to nepomůže, zkuste to prosím za několik minut znovu.',
    footer: 'Děkujeme za pochopení. Na nápravě pracujeme.',
    retry: 'Zkusit znovu',
  },
  sk: {
    title: 'Knižnicu sa nepodarilo spustiť',
    message: 'Aplikácia nemohla načítať svoju konfiguráciu. Väčšinou ide o krátkodobý problém na našej strane. Čo teraz môžete skúsiť?',
    suggestion1: 'obnovte stránku,',
    suggestion2: 'ak to nepomôže, skúste to prosím o niekoľko minút znova.',
    footer: 'Ďakujeme za pochopenie. Na náprave pracujeme.',
    retry: 'Skúsiť znova',
  },
  en: {
    title: 'The library could not start',
    message: 'The application could not load its configuration. This is usually a short-term problem on our side. What can you try now?',
    suggestion1: 'reload the page,',
    suggestion2: 'if that does not help, please try again in a few minutes.',
    footer: 'Thank you for your patience. We are working on a fix.',
    retry: 'Try again',
  },
  de: {
    title: 'Die Bibliothek konnte nicht gestartet werden',
    message: 'Die Anwendung konnte ihre Konfiguration nicht laden. Meist handelt es sich um ein kurzfristiges Problem auf unserer Seite. Was können Sie jetzt tun?',
    suggestion1: 'Laden Sie die Seite neu,',
    suggestion2: 'wenn das nicht hilft, versuchen Sie es bitte in einigen Minuten erneut.',
    footer: 'Vielen Dank für Ihr Verständnis. Wir arbeiten an einer Lösung.',
    retry: 'Erneut versuchen',
  },
  pl: {
    title: 'Nie udało się uruchomić biblioteki',
    message: 'Aplikacja nie mogła wczytać swojej konfiguracji. Zwykle jest to chwilowy problem po naszej stronie. Co możesz teraz zrobić?',
    suggestion1: 'odśwież stronę,',
    suggestion2: 'jeśli to nie pomoże, spróbuj ponownie za kilka minut.',
    footer: 'Dziękujemy za wyrozumiałość. Pracujemy nad rozwiązaniem.',
    retry: 'Spróbuj ponownie',
  },
};

const DEFAULT_LANG = 'cs';

function resolveLang(): string {
  const candidates: (string | null | undefined)[] = [];
  try {
    candidates.push(localStorage.getItem('language'));
  } catch {
    // storage blocked → fall through to the browser languages
  }
  candidates.push(...(navigator.languages ?? []), navigator.language);
  for (const raw of candidates) {
    const code = raw?.toLowerCase().split('-')[0];
    if (code && TEXTS[code]) return code;
  }
  return DEFAULT_LANG;
}

const STYLES = `
  .boot-error {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: calc(100dvh / var(--ui-zoom, 1));
    padding: 2rem;
    box-sizing: border-box;
    background: var(--color-bg-base, #fff);
    color: var(--color-text-base, #0A0D10);
    font-family: var(--font-family-body, 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif);
  }
  .boot-error__container {
    display: flex;
    align-items: center;
    gap: 64px;
    max-width: 1100px;
    width: 100%;
  }
  .boot-error__image {
    flex: 0 0 auto;
    width: min(320px, 100%);
    height: auto;
  }
  .boot-error__content {
    flex: 1;
    max-width: 670px;
  }
  .boot-error__title {
    margin: 0 0 24px;
    font-weight: 400;
    font-size: var(--font-size-5xlarge, 40px);
    line-height: 1.2;
  }
  .boot-error__message {
    margin: 0 0 16px;
    font-size: var(--font-size-large, 18px);
    line-height: 1.5;
  }
  .boot-error__list {
    list-style: none;
    margin: 0 0 24px;
    padding: 0;
    line-height: 1.5;
    color: var(--color-text-secondary, #263340);
  }
  .boot-error__list li {
    position: relative;
    padding-left: 1rem;
    text-align: left;
  }
  .boot-error__list li::before {
    content: '–';
    position: absolute;
    left: 0;
  }
  .boot-error__footer {
    margin: 0 0 32px;
    color: var(--color-text-secondary, #263340);
  }
  @media (max-width: 900px) {
    .boot-error__container {
      flex-direction: column;
      gap: 1.5rem;
      text-align: center;
    }
    .boot-error__image { width: min(240px, 100%); }
    .boot-error__title {
      font-size: var(--font-size-3xlarge, 28px);
      margin-bottom: 16px;
    }
  }
  @media (max-width: 600px) {
    .boot-error { padding: 16px; }
  }
`;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
}

export function renderBootError(): void {
  const lang = resolveLang();
  const t = TEXTS[lang];
  const e = escapeHtml;

  document.documentElement.lang = lang;
  document.title = t.title;
  document.body.innerHTML = `
    <style>${STYLES}</style>
    <main class="boot-error" role="alert">
      <div class="boot-error__container">
        <img src="/img/500_error.png" alt="" class="boot-error__image" />
        <div class="boot-error__content">
          <h1 class="boot-error__title">${e(t.title)}</h1>
          <p class="boot-error__message">${e(t.message)}</p>
          <ul class="boot-error__list">
            <li>${e(t.suggestion1)}</li>
            <li>${e(t.suggestion2)}</li>
          </ul>
          <p class="boot-error__footer">${e(t.footer)}</p>
          <button type="button" class="primary" id="boot-error-retry">${e(t.retry)}</button>
        </div>
      </div>
    </main>
  `;
  document.getElementById('boot-error-retry')?.addEventListener('click', () => location.reload());
}
