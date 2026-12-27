/** Global mobile overlays for host-forwarded approval and structured user-question requests. */
import { useState } from 'react'
import type { AskUserQuestionAnswerItem } from '@deepseek-ai/dsh-user-questions/types'
import { useMobileApp, useMobileRuntime, useObservable } from '../../runtime/app-controller.tsx'
import { Badge, BottomSheet, Button } from '../../ui/Components.tsx'

export function InteractionSheets() {
  const { t, locale } = useMobileApp()
  const runtime = useMobileRuntime()
  const state = useObservable(runtime?.interactions.source, { approvals: [], questions: [] })

  const activeApproval = state.approvals[0] ?? null
  const activeQuestion = state.questions[0] ?? null

  const [selections, setSelections] = useState<Record<string, string[]>>({})
  const [customInputs, setCustomInputs] = useState<Record<string, string>>({})

  const toggleOption = (qId: string, label: string, multi: boolean): void => {
    setSelections((prev) => {
      const current = prev[qId] ?? []
      if (!multi) return { ...prev, [qId]: [label] }
      const exists = current.includes(label)
      return {
        ...prev,
        [qId]: exists ? current.filter(item => item !== label) : [...current, label],
      }
    })
  }

  const submitQuestion = (): void => {
    if (!runtime || !activeQuestion) return
    const answers: AskUserQuestionAnswerItem[] = activeQuestion.questions.map((item) => {
      const selected = selections[item.id] ?? []
      const custom = customInputs[item.id]?.trim()
      return {
        id: item.id,
        selected,
        ...(custom ? { custom } : {}),
      }
    })
    runtime.interactions.answerQuestion(activeQuestion.id, { answers })
    setSelections({})
    setCustomInputs({})
  }

  return (
    <>
      <BottomSheet
        open={activeApproval !== null}
        title={t('approvalTitle')}
        onClose={() => {
          if (activeApproval) runtime?.interactions.resolveApproval(activeApproval.id, 'rejected')
        }}
        footer={
          activeApproval ? (
            <>
              <Button
                block
                variant="danger"
                onClick={() => { runtime?.interactions.resolveApproval(activeApproval.id, 'rejected') }}
              >
                {t('approvalReject')}
              </Button>
              <Button
                block
                variant="primary"
                onClick={() => { runtime?.interactions.resolveApproval(activeApproval.id, 'allowed-once') }}
              >
                {t('approvalAllowOnce')}
              </Button>
            </>
          ) : undefined
        }
      >
        {activeApproval ? (
          <div className="tnm-stack">
            <p className="tnm-subtitle">{t('approvalSubtitle')}</p>
            <div className="tnm-card tnm-stack">
              <div className="tnm-row-between">
                <span className="tnm-meta">{t('approvalTool')}</span>
                <Badge tone="warning">{activeApproval.toolName}</Badge>
              </div>
              {activeApproval.displayReason?.[locale] || activeApproval.displayReason?.en || activeApproval.reason ? (
                <>
                  <div className="tnm-divider" />
                  <span className="tnm-meta">{t('approvalReason')}</span>
                  <p className="tnm-subtitle">
                    {activeApproval.displayReason?.[locale] ?? activeApproval.displayReason?.en ?? activeApproval.reason}
                  </p>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </BottomSheet>

      <BottomSheet
        open={activeQuestion !== null}
        title={t('questionTitle')}
        onClose={() => {
          if (activeQuestion) runtime?.interactions.dismissQuestion(activeQuestion.id)
        }}
        footer={
          activeQuestion ? (
            <>
              <Button
                variant="secondary"
                onClick={() => { runtime?.interactions.dismissQuestion(activeQuestion.id) }}
              >
                {t('cancel')}
              </Button>
              <Button block variant="primary" onClick={submitQuestion}>
                {t('questionSubmit')}
              </Button>
            </>
          ) : undefined
        }
      >
        {activeQuestion ? (
          <div className="tnm-stack-lg">
            <p className="tnm-subtitle">{t('questionSubtitle')}</p>
            {activeQuestion.questions.map((item) => {
              const picked = selections[item.id] ?? []
              return (
                <div key={item.id} className="tnm-card tnm-stack">
                  {item.header ? <Badge tone="info">{item.header}</Badge> : null}
                  <div className="tnm-title-md">{item.question}</div>
                  {item.detail ? <p className="tnm-subtitle">{item.detail}</p> : null}
                  {item.options && item.options.length > 0 ? (
                    <div className="tnm-stack">
                      {item.options.map((opt) => {
                        const selected = picked.includes(opt.label)
                        return (
                          <Button
                            key={opt.label}
                            variant={selected ? 'primary' : 'secondary'}
                            block
                            onClick={() => { toggleOption(item.id, opt.label, item.multiSelect === true) }}
                          >
                            {opt.label}
                          </Button>
                        )
                      })}
                    </div>
                  ) : null}
                  <input
                    type="text"
                    className="tnm-input"
                    placeholder={t('questionCustomPlaceholder')}
                    value={customInputs[item.id] ?? ''}
                    onChange={(event) => {
                      const val = event.target.value
                      setCustomInputs(prev => ({ ...prev, [item.id]: val }))
                    }}
                  />
                </div>
              )
            })}
          </div>
        ) : null}
      </BottomSheet>
    </>
  )
}
