/** Where a new teacher can ask for a subscription. The renderer never passes a URL: main builds it from these fixed values. */
export const CONTACT_EMAIL = 'abhinay.sds@gmail.com'
export const INSTAGRAM_URL = 'https://www.instagram.com/abhinay.rai_unstoppable/'
export const PLANS = ['Monthly', 'Half-Yearly', 'Yearly', 'Lifetime'] as const
export type PlanName = (typeof PLANS)[number]

/** Ready-to-send email: the plan and (optional) name are filled in, so the owner knows exactly what is wanted. */
export function buildMailto(plan: unknown, name: unknown): string {
  const p = PLANS.find((x) => x === plan) ?? PLANS[0]
  const n = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60)
  const body = [
    'Hello,',
    '',
    'I would like to request a subscription to Unacademy YT Poll.',
    '',
    `Name: ${n || '(please enter your full name)'}`,
    `Preferred Plan: ${p}`,
    '',
    'Kindly share the payment details, and my login credentials once the payment is confirmed.',
    '',
    'Thank you.'
  ].join('\r\n')
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Subscription Request - Unacademy YT Poll')}&body=${encodeURIComponent(body)}`
}
