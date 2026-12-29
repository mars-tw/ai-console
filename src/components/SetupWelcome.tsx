import { t } from '@/i18n'

export function SetupWelcome({ onStart }: { onStart: () => void }) {
  return (
    <section aria-labelledby="setup-welcome-title" className="rounded-xl border border-sky-300 bg-sky-50 p-5 dark:border-sky-900 dark:bg-sky-950/30">
      <h2 id="setup-welcome-title" className="text-lg font-semibold text-ink">{t('第一次使用？先接入你的 AI')}</h2>
      <p className="mt-2 text-sm leading-6 text-ink2">{t('選擇服務、檢查模型，再試問一個問題。已有的工具可以分別檢查安裝狀態。')}</p>
      <ol className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink2">
        <li>{t('1. 選擇 AI 來源')}</li><li>{t('2. 檢查連線與模型')}</li><li>{t('3. 試問一個問題')}</li>
      </ol>
      <button type="button" className="mt-4 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-invink hover:bg-ink2" onClick={onStart}>{t('接入 AI／開始使用')}</button>
    </section>
  )
}
