/** Package asset URLs for the desktop onboarding registration. */
import type { OnboardingArtwork } from '../onboarding-contract.ts'
import back from './onboarding-back.svg'
import compact from './onboarding-compact.svg'
import standard from './onboarding-standard.svg'
import detailed from './onboarding-detailed.svg'
import office from './onboarding-office.svg'
import development from './onboarding-code.svg'
import welcome from './onboarding-welcome.webp'
import welcomeDark from './onboarding-welcome-dark.webp'
import welcomeZh from './onboarding-welcome-zh.webp'
import welcomeZhDark from './onboarding-welcome-zh-dark.webp'
import credit from './onboarding-recharge.webp'
import creditDark from './onboarding-recharge-dark.webp'
import creditZh from './onboarding-recharge-zh.webp'
import creditZhDark from './onboarding-recharge-zh-dark.webp'

/** Same routes supply the registration in both browser build profiles. */
export const onboardingArtwork: OnboardingArtwork = {
  back,
  welcome: {
    default: { src: welcome, darkSrc: welcomeDark },
    zh: { src: welcomeZh, darkSrc: welcomeZhDark },
  },
  credit: {
    default: { src: credit, darkSrc: creditDark },
    zh: { src: creditZh, darkSrc: creditZhDark },
  },
  purpose: { office, development },
  process: { compact, standard, detailed },
}
