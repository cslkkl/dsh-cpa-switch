import { useEffect, useState, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'

import { nativeLogin } from './endpoints.ts'
import type { Translate } from './locales.ts'
import css from './panel.module.css'

export interface LoomyLoginModalProps {
  readonly open: boolean
  readonly relogin: boolean
  readonly label: string
  readonly t: Translate
  readonly onClose: () => void
  readonly onAuthorized: () => void
}

/** Loomy 原生登录：密码或短信二选一；短信 msgid 只留宿主内存。 */
export function LoomyLoginModal(props: LoomyLoginModalProps): ReactNode {
  const { open, relogin, label, t, onClose, onAuthorized } = props
  const [mode, setMode] = useState<'sms' | 'password'>('sms')
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [flowId, setFlowId] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) return
    setMode('sms')
    setPhone('')
    setPassword('')
    setCode('')
    setFlowId('')
    setBusy(false)
    setNotice('')
    setError('')
  }, [open])

  const sendCode = async (): Promise<void> => {
    if (!/^1\d{10}$/u.test(phone.trim())) {
      setError(t('loomyBadPhone'))
      return
    }
    setBusy(true)
    setError('')
    const result = await nativeLogin('loomy-send-code', { phone: phone.trim() })
    setBusy(false)
    if (!result.ok) {
      setError(String(result.error ?? 'failed'))
      return
    }
    setFlowId(String(result.flowId ?? ''))
    setNotice(t('loomyCodeSent'))
  }

  const submit = async (): Promise<void> => {
    if (mode === 'sms') {
      if (flowId === '') return setError(t('loomyBadCode'))
      if (!/^\d{4,8}$/u.test(code.trim())) return setError(t('loomyBadCode'))
    } else {
      if (!/^1\d{10}$/u.test(phone.trim())) return setError(t('loomyBadPhone'))
      if (password === '') return setError(t('loomyBadPassword'))
    }
    setBusy(true)
    setError('')
    const result =
      mode === 'sms'
        ? await nativeLogin('loomy-sms-login', { flowId, code: code.trim() })
        : await nativeLogin('loomy-password', { phone: phone.trim(), password })
    setBusy(false)
    if (!result.ok) {
      setError(String(result.error ?? 'failed'))
      return
    }
    setPassword('')
    setCode('')
    onAuthorized()
    onClose()
  }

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
          <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
            {busy ? t('loomyWorking') : t('loomyLoginSubmit')}
          </Button>
        </>
      }
    >
      <div className={css.loginForm}>
        <div className={css.loginMethods} role="tablist" aria-label={label}>
          <Button
            size="sm"
            variant={mode === 'sms' ? 'primary' : 'outline'}
            onClick={() => {
              setMode('sms')
              setError('')
              setNotice('')
            }}
          >
            {t('loomyMethodSms')}
          </Button>
          <Button
            size="sm"
            variant={mode === 'password' ? 'primary' : 'outline'}
            onClick={() => {
              setMode('password')
              setError('')
              setNotice('')
              setFlowId('')
            }}
          >
            {t('loomyMethodPassword')}
          </Button>
        </div>
        <div className={css.loginField}>
          <span>{t('loomyPhone')}</span>
          <input
            className={css.loginInput}
            aria-label={t('loomyPhone')}
            inputMode="tel"
            autoComplete="tel"
            placeholder={t('loomyPhonePlaceholder')}
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value)
              if (flowId !== '') setFlowId('')
            }}
          />
        </div>
        {mode === 'password' ? (
          <div className={css.loginField}>
            <span>{t('loomyPassword')}</span>
            <input
              className={css.loginInput}
              aria-label={t('loomyPassword')}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
        ) : (
          <div className={css.loginField}>
            <span>{t('loomyCode')}</span>
            <div className={css.loginCodeRow}>
              <input
                className={css.loginInput}
                aria-label={t('loomyCode')}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void sendCode()}>
                {t('loomySendCode')}
              </Button>
            </div>
          </div>
        )}
        {notice !== '' && <div className={css.hint}>{notice}</div>}
        {error !== '' && <div className={css.loginError}>{error}</div>}
      </div>
    </Modal>
  )
}
