import { useEffect, useState, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'

import { nativeLogin } from './endpoints.ts'
import type { Translate } from './locales.ts'
import css from './panel.module.css'

export interface OmniRushLoginModalProps {
  readonly open: boolean
  readonly relogin: boolean
  readonly label: string
  readonly t: Translate
  readonly onClose: () => void
  readonly onAuthorized: () => void
}

/** OmniRush 设备码授权：device_code 与页面 token 都由宿主保管，这里只展示 user_code。 */
export function OmniRushLoginModal(props: OmniRushLoginModalProps): ReactNode {
  const { open, relogin, label, t, onClose, onAuthorized } = props
  const [phase, setPhase] = useState<'idle' | 'starting' | 'wait' | 'error'>('idle')
  const [authState, setAuthState] = useState('')
  const [userCode, setUserCode] = useState('')
  const [url, setUrl] = useState('')
  const [interval, setIntervalSec] = useState(4)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) {
      setPhase('idle')
      setAuthState('')
      setUserCode('')
      setUrl('')
      setError('')
      return undefined
    }
    let cancelled = false
    setPhase('starting')
    setError('')
    void nativeLogin('omnirush-start', {}).then((result) => {
      if (cancelled) return
      if (!result.ok) {
        setPhase('error')
        setError(String(result.error ?? 'failed'))
        return
      }
      setAuthState(String(result.state ?? ''))
      setUserCode(String(result.userCode ?? ''))
      setUrl(String(result.verificationUri ?? ''))
      setIntervalSec(Math.max(4, Number(result.interval) || 4))
      setPhase('wait')
    })
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!open || phase !== 'wait' || authState === '') return undefined
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async (): Promise<void> => {
      const result = await nativeLogin('omnirush-poll', { state: authState })
      if (cancelled) return
      if (!result.ok) {
        setPhase('error')
        setError(String(result.error ?? 'failed'))
        return
      }
      const status = String(result.status ?? '')
      if (status === 'approved') {
        onAuthorized()
        onClose()
        return
      }
      if (status === 'expired') {
        setPhase('error')
        setError(t('omniExpired'))
        return
      }
      timer = setTimeout(() => void tick(), interval * 1000)
    }
    timer = setTimeout(() => void tick(), interval * 1000)
    return () => {
      cancelled = true
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [open, phase, authState, interval, t, onAuthorized, onClose])

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={(relogin ? t('relogin') : t('addAccount')) + ' · ' + label}
      closeLabel={t('cancel')}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            {t('cancel')}
          </Button>
          {url !== '' && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => window.open(url, '_blank', 'noopener,noreferrer')}
            >
              {t('omniOpenPage')}
            </Button>
          )}
        </>
      }
    >
      <div className={css.loginForm}>
        {phase === 'starting' && <div className={css.hint}>{t('omniOpening')}</div>}
        {phase === 'wait' && (
          <>
            <div className={css.loginUserCode}>{userCode}</div>
            <div className={css.hint}>{t('omniCodeHint')}</div>
            <a className={css.loginUrl} href={url} target="_blank" rel="noreferrer noopener">
              {url}
            </a>
            <div className={css.hint}>{t('omniWaiting')}</div>
          </>
        )}
        {phase === 'error' && <div className={css.loginError}>{error}</div>}
      </div>
    </Modal>
  )
}
