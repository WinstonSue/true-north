/**
 * Mobile UI icon set aligned to the DSH 16x16 geometric line specification
 * (Regular 1.0px / Medium 1.3px strokes, matching True North desktop metaphors)
 * while remaining 100% independent of PC desktop UI packages.
 */
import type { SVGProps } from 'react'

/** Stroke weight matching DSH desktop product icon tokens. */
export type IconWeight = 'regular' | 'medium'

/** Shared props accepted by all mobile SVG icon components. */
export type IconProps = SVGProps<SVGSVGElement> & {
  /** Square icon size in CSS pixels. Defaults to 16. */
  readonly size?: number
  /** Stroke weight (`regular` = 1.0, `medium` = 1.3). Defaults to `regular`. */
  readonly weight?: IconWeight
}

const STROKE_WIDTH: Record<IconWeight, number> = {
  regular: 1,
  medium: 1.3,
}

function Svg({ size = 16, weight = 'regular', viewBox = '0 0 16 16', children, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      strokeWidth={STROKE_WIDTH[weight]}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  )
}

/** Home tab icon (16x16 DSH geometric style). */
export function IconHome(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.25 7.25L7.43 2.58C7.75 2.29 8.25 2.29 8.57 2.58L13.75 7.25" stroke="currentColor" />
      <path d="M3.5 6.25V12.75C3.5 13.3023 3.94772 13.75 4.5 13.75H11.5C12.0523 13.75 12.5 13.3023 12.5 12.75V6.25" stroke="currentColor" />
      <path d="M6.5 13.75V9.75C6.5 9.33579 6.83579 9 7.25 9H8.75C9.16421 9 9.5 9.33579 9.5 9.75V13.75" stroke="currentColor" />
    </Svg>
  )
}

/** Favorite star icon (16x16 DSH geometric style, outline or filled). */
export function IconStar({ filled = false, ...props }: IconProps & { readonly filled?: boolean }) {
  return (
    <Svg {...props}>
      <path
        d="M8 2L9.76 5.56L13.7 6.13L10.85 8.91L11.52 12.83L8 10.98L4.48 12.83L5.15 8.91L2.3 6.13L6.24 5.56L8 2Z"
        stroke="currentColor"
        fill={filled ? 'currentColor' : 'none'}
      />
    </Svg>
  )
}

/** Warning circle icon (aligned to desktop `warning-outline`). */
export function IconWarning(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 14.5C11.5899 14.5 14.5 11.5899 14.5 8C14.5 4.41015 11.5899 1.5 8 1.5C4.41015 1.5 1.5 4.41015 1.5 8C1.5 11.5899 4.41015 14.5 8 14.5Z" stroke="currentColor" />
      <path d="M8 4.29199V9.79199" stroke="currentColor" />
      <path d="M8 10.708V11.708" stroke="currentColor" />
    </Svg>
  )
}

/** Chat tab icon (aligned to desktop `queue-outline`). */
export function IconChat(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 6.75H11" stroke="currentColor" />
      <path d="M5 9H8" stroke="currentColor" />
      <path
        d="M2.37067 11.2497C1.5872 9.89252 1.32042 8.29798 1.61945 6.7597C1.91847 5.22141 2.76317 3.84293 3.99801 2.87809C5.23285 1.91325 6.7747 1.427 8.33964 1.50888C9.90458 1.59076 11.3873 2.23526 12.5147 3.32369C13.6422 4.41232 14.3384 5.8717 14.4751 7.43304C14.6118 8.99438 14.1797 10.5525 13.2585 11.8205C12.3372 13.0885 10.9889 13.9809 9.4617 14.3334C8.18666 14.6277 6.8587 14.529 5.64964 14.0601C5.17095 13.8745 4.76937 13.4929 4.26509 13.3963C3.67389 13.2832 2.95232 13.5595 2.0377 14.3334"
        stroke="currentColor"
      />
    </Svg>
  )
}

/** Growth domain icon (aligned to desktop `goal-outline`). */
export function IconGrowth(props: IconProps) {
  return (
    <Svg {...props}>
      <path
        d="M14.5001 8C14.5 9.28552 14.1188 10.5422 13.4045 11.611C12.6903 12.6799 11.6752 13.5129 10.4875 14.0049C9.29982 14.4968 7.99295 14.6255 6.73212 14.3747C5.4713 14.124 4.31314 13.505 3.4041 12.596C2.49514 11.687 1.87614 10.5288 1.62537 9.26798C1.37459 8.00716 1.50331 6.70028 1.99525 5.51261C2.48719 4.32494 3.32025 3.30981 4.3891 2.59557C5.45795 1.88134 6.71458 1.50008 8.0001 1.5"
        stroke="currentColor"
      />
      <path
        d="M11.5 8C11.5001 8.69227 11.2948 9.36901 10.9102 9.94463C10.5257 10.5202 9.97901 10.9689 9.33944 11.2338C8.69986 11.4987 7.99609 11.5681 7.31712 11.433C6.63816 11.2979 6.01449 10.9645 5.52501 10.475C5.03548 9.98552 4.70209 9.36185 4.56702 8.68289C4.43195 8.00392 4.50127 7.30015 4.76619 6.66057C5.03112 6.021 5.47976 5.47436 6.05538 5.08978C6.631 4.70519 7.30774 4.49995 8.00001 4.5"
        stroke="currentColor"
      />
      <path d="M8.00024 7.99976L11.2 4.80005" stroke="currentColor" />
      <path
        d="M12.4719 5.62245C12.4246 5.66972 12.3569 5.69025 12.2913 5.67715L10.7814 5.37555C10.7022 5.35972 10.6402 5.29781 10.6244 5.2186L10.3228 3.70866C10.3097 3.6431 10.3302 3.57533 10.3775 3.52806L12.1826 1.723C12.2863 1.61929 12.4627 1.65879 12.5122 1.79684L12.9271 2.95225C12.9472 3.00847 12.9915 3.05272 13.0477 3.07291L14.2031 3.48774C14.3412 3.5373 14.3807 3.71368 14.277 3.81739L12.4719 5.62245Z"
        stroke="currentColor"
      />
    </Svg>
  )
}

/** Inbox notifications icon (aligned to desktop True North inbox bell). */
export function IconInbox(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.4 7a4.6 4.6 0 1 1 9.2 0c0 3.2 1.4 3.3 1.4 4.7H2C2 10.3 3.4 10.2 3.4 7ZM6.5 13.6a1.75 1.75 0 0 0 3 0M8 1.4v1" stroke="currentColor" />
    </Svg>
  )
}

/** Modules tab icon (aligned to desktop `plugin-pinwheel-outline`). */
export function IconHub(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7.84457 5.06199C11.6605 4.93876 14.7962 6.14848 14.8484 7.76397C14.8875 8.97461 13.1838 10.0696 10.7215 10.5942" stroke="currentColor" />
      <path d="M5.12742 8.07731C5.00419 4.26138 6.21391 1.12568 7.8294 1.07351C9.04004 1.03441 10.135 2.73808 10.6596 5.20037" stroke="currentColor" />
      <path d="M8.02457 10.6802C4.20865 10.8034 1.07294 9.5937 1.02077 7.97821C0.981678 6.76758 2.68535 5.67262 5.14763 5.14798" stroke="currentColor" />
      <path d="M10.7476 7.89535C10.8708 11.7113 9.66109 14.847 8.0456 14.8991C6.83496 14.9382 5.74 13.2346 5.21536 10.7723" stroke="currentColor" />
    </Svg>
  )
}

/** Settings gear icon (aligned to desktop `settings-outline`). */
export function IconSettings(props: IconProps) {
  return (
    <Svg {...props}>
      <path
        d="M8 9.75012C8.9665 9.75012 9.75 8.96662 9.75 8.00012C9.75 7.03362 8.9665 6.25012 8 6.25012C7.0335 6.25012 6.25 7.03362 6.25 8.00012C6.25 8.96662 7.0335 9.75012 8 9.75012Z"
        stroke="currentColor"
      />
      <path
        d="M13.0107 7.79377C12.9505 7.89401 12.9205 7.94413 12.9205 7.99951C12.9205 8.0549 12.9505 8.10502 13.0106 8.20528L13.9849 9.83006C14.045 9.93029 14.0751 9.9804 14.0751 10.0358C14.0751 10.0911 14.045 10.1413 13.9849 10.2415L13.0037 11.8777C12.9468 11.9726 12.9184 12.0201 12.8725 12.0461C12.8267 12.072 12.7713 12.072 12.6607 12.072H10.6704C10.5598 12.072 10.5045 12.072 10.4586 12.098C10.4128 12.1239 10.3843 12.1714 10.3274 12.2662L9.33825 13.9142C9.28133 14.009 9.25287 14.0564 9.20703 14.0823C9.16118 14.1083 9.10588 14.1083 8.99529 14.1083H7.00486C6.89426 14.1083 6.83896 14.1083 6.79312 14.0823C6.74727 14.0564 6.71881 14.009 6.6619 13.9142L5.67273 12.2662C5.61581 12.1714 5.58735 12.1239 5.54151 12.098C5.49566 12.072 5.44036 12.072 5.32977 12.072H3.33945C3.2288 12.072 3.17347 12.072 3.12761 12.0461C3.08176 12.0201 3.0533 11.9726 2.9964 11.8777L2.0152 10.2415C1.9551 10.1413 1.92505 10.0911 1.92505 10.0358C1.92505 9.9804 1.9551 9.93029 2.0152 9.83006L2.98951 8.20528C3.04963 8.10502 3.07969 8.0549 3.07969 7.99951C3.07968 7.94413 3.04961 7.89401 2.98946 7.79377L2.01529 6.17011C1.95514 6.06987 1.92507 6.01975 1.92507 5.96437C1.92506 5.90899 1.95512 5.85886 2.01524 5.7586L2.9964 4.1224C3.0533 4.0275 3.08176 3.98005 3.12761 3.95408C3.17347 3.92811 3.2288 3.92811 3.33945 3.92811H5.32977C5.44036 3.92811 5.49566 3.92811 5.54151 3.90216C5.58735 3.87621 5.61581 3.82879 5.67273 3.73397L6.6619 2.08599C6.71881 1.99116 6.74727 1.94375 6.79312 1.9178C6.83896 1.89185 6.89426 1.89185 7.00486 1.89185H8.99529C9.10588 1.89185 9.16118 1.89185 9.20703 1.9178C9.25287 1.94375 9.28133 1.99116 9.33825 2.08599L10.3274 3.73397C10.3843 3.82879 10.4128 3.87621 10.4586 3.90216C10.5045 3.92811 10.5598 3.92811 10.6704 3.92811H12.6607C12.7713 3.92811 12.8267 3.92811 12.8725 3.95408C12.9184 3.98005 12.9468 4.0275 13.0037 4.1224L13.9849 5.7586C14.045 5.85886 14.0751 5.90899 14.0751 5.96437C14.0751 6.01975 14.045 6.06987 13.9849 6.17011L13.0107 7.79377Z"
        stroke="currentColor"
        strokeMiterlimit={10}
      />
    </Svg>
  )
}

/** Expense domain icon (aligned to desktop `layers-outline`). */
export function IconExpense(props: IconProps) {
  return (
    <Svg {...props}>
      <path
        d="M8.481371 2.304371 a1.159971 1.159971 0 0 0-.962742 0 L2.547971 4.566371 a.580029 .580029 0 0 0 0 1.0614 l4.9764 2.267829 a1.159971 1.159971 0 0 0 .962829 0 l4.9764-2.262 a.580029 .580029 0 0 0 0-1.0614Z"
        stroke="currentColor"
      />
      <path
        d="M2.199971 8 a.580029 .580029 0 0 0 .336429 .527829 l4.987971 2.267742 a1.159971 1.159971 0 0 0 .957 0 l4.9764-2.262 A.580029 .580029 0 0 0 13.800029 8"
        stroke="currentColor"
      />
      <path
        d="M2.199971 10.899971 a.580029 .580029 0 0 0 .336429 .527829 l4.987971 2.267829 a1.159971 1.159971 0 0 0 .957 0 l4.9764-2.262 A.580029 .580029 0 0 0 13.800029 10.899971"
        stroke="currentColor"
      />
    </Svg>
  )
}

/** Inventory domain icon (aligned to desktop `archive-outline`). */
export function IconInventory(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13.5 2.5H2.5C1.94772 2.5 1.5 2.94772 1.5 3.5V4.5C1.5 5.05228 1.94772 5.5 2.5 5.5H13.5C14.0523 5.5 14.5 5.05228 14.5 4.5V3.5C14.5 2.94772 14.0523 2.5 13.5 2.5Z" stroke="currentColor" />
      <path d="M2.5 5.5V13.5C2.5 13.7652 2.60536 14.0196 2.79289 14.2071C2.98043 14.3946 3.23478 14.5 3.5 14.5H12.5C12.7652 14.5 13.0196 14.3946 13.2071 14.2071C13.3946 14.0196 13.5 13.7652 13.5 13.5V5.5" stroke="currentColor" />
      <path d="M6.5 9.5H9.5" stroke="currentColor" />
    </Svg>
  )
}

/** Library domain icon (aligned to desktop `folder-open-outline`). */
export function IconLibrary(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12.3994 13.5986H2.04956C1.49728 13.5986 1.04956 13.1509 1.04956 12.5986V3.40137C1.04956 2.84908 1.49728 2.40137 2.04956 2.40137H4.76632C5.01016 2.40137 5.24561 2.49046 5.42836 2.6519L6.94088 3.98799C7.12364 4.14943 7.35908 4.23852 7.60293 4.23852H12.3994C12.9517 4.23852 13.3994 4.68624 13.3994 5.23852V7.16991" stroke="currentColor" />
      <path d="M2.55911 7.93683C2.67584 7.49906 3.07229 7.19446 3.52536 7.19446H13.6491C14.3061 7.19446 14.7846 7.81725 14.6153 8.45209L13.4411 12.856C13.3244 13.2938 12.9279 13.5984 12.4748 13.5984H2.35113C1.69411 13.5984 1.21562 12.9756 1.38489 12.3407L2.55911 7.93683Z" stroke="currentColor" />
    </Svg>
  )
}

/** Travel domain icon (aligned to desktop `globe-outline`). */
export function IconTravel(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M7.99986 14.0887C11.3626 14.0887 14.0886 11.3627 14.0886 7.99998C14.0886 4.63727 11.3626 1.91125 7.99986 1.91125C4.63715 1.91125 1.91113 4.63727 1.91113 7.99998C1.91113 11.3627 4.63715 14.0887 7.99986 14.0887Z" stroke="currentColor" />
      <path d="M2.34619 8H13.6538" stroke="currentColor" strokeLinecap="square" />
      <path d="M7.99976 14.0889C9.23509 14.0889 10.1743 11.3629 10.1743 8.00006C10.1743 4.63739 9.23509 1.91138 7.99976 1.91138" stroke="currentColor" />
      <path d="M7.99973 14.0889C6.76445 14.0889 5.8252 11.3629 5.8252 8.00006C5.8252 4.63739 6.76445 1.91138 7.99973 1.91138" stroke="currentColor" />
    </Svg>
  )
}

/** Accounts domain icon (aligned to desktop `user-outline`). */
export function IconAccounts(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 8.25C9.51878 8.25 10.75 7.01878 10.75 5.5C10.75 3.98122 9.51878 2.75 8 2.75C6.48122 2.75 5.25 3.98122 5.25 5.5C5.25 7.01878 6.48122 8.25 8 8.25Z" stroke="currentColor" />
      <path d="M2.5 14.5C2.5 11.5 5.25 10.25 8 10.25C10.75 10.25 13.5 11.5 13.5 14.5" stroke="currentColor" />
    </Svg>
  )
}

/** Workflow / Automation domain icon (aligned to desktop `branch-outline`). */
export function IconWorkflow(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.01503 8.0001L5.6964 8.0001C6.41913 8.0001 6.78049 8.0001 7.12115 7.91951C7.4232 7.84804 7.71233 7.73014 7.97821 7.57C8.27809 7.38939 8.5364 7.13669 9.05303 6.63129L11.3281 4.40564" stroke="currentColor" />
      <path d="M1.01221 7.9999L5.6964 7.9999C6.41913 7.9999 6.78049 7.9999 7.12115 8.08049C7.4232 8.15196 7.71233 8.26986 7.97821 8.43C8.27809 8.61061 8.5364 8.86331 9.05303 9.36871L11.3281 11.5944" stroke="currentColor" />
      <circle cx="12.4502" cy="3.3079" r="1.56962" stroke="currentColor" />
      <circle cx="12.4502" cy="12.6921" r="1.56962" stroke="currentColor" />
    </Svg>
  )
}

/** Back chevron icon (aligned to desktop `chevron-left-outline`). */
export function IconBack(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M10 4L6.70711 7.29289C6.31658 7.68342 6.31658 8.31658 6.70711 8.70711L10 12" stroke="currentColor" />
    </Svg>
  )
}

/** Forward chevron icon (aligned to desktop `chevron-right-outline`). */
export function IconChevronRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 12L9.29289 8.70711C9.68342 8.31658 9.68342 7.68342 9.29289 7.29289L6 4" stroke="currentColor" />
    </Svg>
  )
}

/** Disclosure chevron icon (aligned to desktop `chevron-down-outline`). */
export function IconChevronDown(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 6L7.29289 9.29289C7.68342 9.68342 8.31658 9.68342 8.70711 9.29289L12 6" stroke="currentColor" />
    </Svg>
  )
}

/** Plus action icon (aligned to desktop `plus-outline`). */
export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 2V14" stroke="currentColor" />
      <path d="M2 8H14" stroke="currentColor" />
    </Svg>
  )
}

/** Search icon (aligned to desktop `search-outline`). */
export function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.58727 11.8586C9.55061 11.8586 11.9529 9.45637 11.9529 6.49304C11.9529 3.5297 9.55061 1.12744 6.58727 1.12744C3.62394 1.12744 1.22168 3.5297 1.22168 6.49304C1.22168 9.45637 3.62394 11.8586 6.58727 11.8586Z" stroke="currentColor" />
      <path d="M10.2991 10.3933L14.7783 14.8725" stroke="currentColor" />
    </Svg>
  )
}

/** Upward send arrow icon (aligned to desktop `send-outline`). */
export function IconSend(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.97211 1.94476C7.55785 1.35914 8.50767 1.35919 9.09343 1.94476L13.921 6.77228L13.2138 7.47939L8.38632 2.65187C8.19108 2.45682 7.87443 2.45677 7.67922 2.65187L2.74397 7.58711L2.03687 6.88L6.97211 1.94476Z" fill="currentColor" />
      <path d="M7.97571 14.5732L8.02421 2.34139" stroke="currentColor" />
    </Svg>
  )
}

/** Stop generation icon (aligned to desktop `stop-fill`). */
export function IconStop(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12.5 2.5H3.5C2.94772 2.5 2.5 2.94772 2.5 3.5V12.5C2.5 13.0523 2.94772 13.5 3.5 13.5H12.5C13.0523 13.5 13.5 13.0523 13.5 12.5V3.5C13.5 2.94772 13.0523 2.5 12.5 2.5Z" fill="currentColor" />
    </Svg>
  )
}

/** Checkmark icon (aligned to desktop `check-outline`). */
export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.25 8.5L5.49732 11.7473C5.90519 12.1552 6.57263 12.1344 6.95426 11.7018L13.75 4" stroke="currentColor" />
    </Svg>
  )
}

/** Check circle icon (aligned to desktop `check-circle-outline`). */
export function IconCheckCircle(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12.5303 6.53027L8.80273 10.2578C8.54967 10.5109 8.31796 10.7439 8.10645 10.9141C7.88375 11.0932 7.616 11.2602 7.27344 11.3145C7.09229 11.3431 6.90771 11.3431 6.72656 11.3145C6.384 11.2602 6.11625 11.0932 5.89355 10.9141C5.68204 10.7439 5.45033 10.5109 5.19727 10.2578L3.46973 8.53027L4.53027 7.46973L6.25781 9.19727C6.53457 9.47402 6.70036 9.63859 6.83398 9.74609C6.95637 9.84453 6.98241 9.83644 6.96094 9.83301C6.98679 9.83709 7.01321 9.83709 7.03906 9.83301C7.01759 9.83644 7.04363 9.84453 7.16602 9.74609C7.29964 9.63859 7.46543 9.47402 7.74219 9.19727L11.4697 5.46973L12.5303 6.53027Z" fill="currentColor" />
      <path d="M14.5996 8C14.5996 4.35492 11.6451 1.40039 8 1.40039C4.35492 1.40039 1.40039 4.35492 1.40039 8C1.40039 11.6451 4.35492 14.5996 8 14.5996C11.6451 14.5996 14.5996 11.6451 14.5996 8ZM15.9004 8C15.9004 12.363 12.363 15.9004 8 15.9004C3.63695 15.9004 0.0996094 12.363 0.0996094 8C0.0996094 3.63695 3.63695 0.0996094 8 0.0996094C12.363 0.0996094 15.9004 3.63695 15.9004 8Z" fill="currentColor" />
    </Svg>
  )
}

/** Close cross icon (aligned to desktop `close-outline`). */
export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2.5 2.5L13.5 13.5" stroke="currentColor" />
      <path d="M13.5 2.5L2.5 13.5" stroke="currentColor" />
    </Svg>
  )
}

/** Paperclip attachment icon (aligned to desktop `paperclip-outline`). */
export function IconPaperclip(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12.75 4.5V9.5C12.75 10.7598 12.2496 11.968 11.3588 12.8588C10.468 13.7496 9.25978 14.25 8 14.25C6.74022 14.25 5.53204 13.7496 4.64124 12.8588C3.75045 11.968 3.25 10.7598 3.25 9.5V5C3.25 4.13805 3.59241 3.3114 4.2019 2.7019C4.8114 2.09241 5.63805 1.75 6.5 1.75C7.36195 1.75 8.1886 2.09241 8.7981 2.7019C9.40759 3.3114 9.75 4.13805 9.75 5V9.5C9.75 9.96413 9.56563 10.4092 9.23744 10.7374C8.90925 11.0656 8.46413 11.25 8 11.25C7.53587 11.25 7.09075 11.0656 6.76256 10.7374C6.43437 10.4092 6.25 9.96413 6.25 9.5V5.5" stroke="currentColor" />
    </Svg>
  )
}

/** Image picker icon (16x16 DSH geometric style). */
export function IconImage(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75" stroke="currentColor" />
      <circle cx="5.5" cy="6.25" r="1.1" stroke="currentColor" />
      <path d="M2.25 11.75L5.75 8.5L8.25 10.75L10.75 8L13.75 11.25" stroke="currentColor" />
    </Svg>
  )
}

/** Security shield icon (aligned to desktop `shield-outline`). */
export function IconShield(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.80132 2.14853C7.70663 1.80917 8.70422 1.80919 9.60952 2.14859L14.1296 3.84317V7.11961C14.1296 11.6089 10.7615 13.5975 8.20543 14.5779C5.64931 13.5975 2.28052 11.6089 2.28052 7.11961V3.84317L6.80132 2.14853Z" stroke="currentColor" />
    </Svg>
  )
}

/** Host server icon (16x16 DSH geometric style). */
export function IconServer(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="2" y="2.25" width="12" height="4.5" rx="1.25" stroke="currentColor" />
      <rect x="2" y="9.25" width="12" height="4.5" rx="1.25" stroke="currentColor" />
      <circle cx="4.5" cy="4.5" r="0.7" fill="currentColor" />
      <circle cx="4.5" cy="11.5" r="0.7" fill="currentColor" />
    </Svg>
  )
}

/** QR scan viewfinder icon (16x16 DSH geometric style). */
export function IconQrScan(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M2 5.25V3.5C2 2.67157 2.67157 2 3.5 2H5.25" stroke="currentColor" />
      <path d="M10.75 2H12.5C13.3284 2 14 2.67157 14 3.5V5.25" stroke="currentColor" />
      <path d="M14 10.75V12.5C14 13.3284 13.3284 14 12.5 14H10.75" stroke="currentColor" />
      <path d="M5.25 14H3.5C2.67157 14 2 13.3284 2 12.5V10.75" stroke="currentColor" />
      <path d="M3.5 8H12.5" stroke="currentColor" />
    </Svg>
  )
}

/** Focus timer / clock icon (aligned to desktop `clock-outline`). */
export function IconClock(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8 14C11.3137 14 14 11.3137 14 8C14 4.68629 11.3137 2 8 2C4.68629 2 2 4.68629 2 8C2 11.3137 4.68629 14 8 14Z" stroke="currentColor" />
      <path d="M8 4.31V8.46L11 10.08" stroke="currentColor" />
    </Svg>
  )
}

/** More ellipsis icon (aligned to desktop `ellipsis-outline`). */
export function IconMore(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 9C3.55228 9 4 8.55228 4 8C4 7.44772 3.55228 7 3 7C2.44772 7 2 7.44772 2 8C2 8.55228 2.44772 9 3 9Z" fill="currentColor" />
      <path d="M8 9C8.55228 9 9 8.55228 9 8C9 7.44772 8.55228 7 8 7C7.44772 7 7 7.44772 7 8C7 8.55228 7.44772 9 8 9Z" fill="currentColor" />
      <path d="M13 9C13.5523 9 14 8.55228 14 8C14 7.44772 13.5523 7 13 7C12.4477 7 12 7.44772 12 8C12 8.55228 12.4477 9 13 9Z" fill="currentColor" />
    </Svg>
  )
}

/** Refresh icon (aligned to desktop `refresh-outline`). */
export function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M14.5001 8C14.5 9.28552 14.1188 10.5422 13.4045 11.611C12.6903 12.6799 11.6752 13.5129 10.4875 14.0049C9.29982 14.4968 7.99295 14.6255 6.73212 14.3747C5.4713 14.124 4.31314 13.505 3.4041 12.596C2.49514 11.687 1.87614 10.5288 1.62537 9.26798C1.37459 8.00716 1.50331 6.70028 1.99525 5.51261C2.48719 4.32494 3.32025 3.30981 4.3891 2.59557C5.45795 1.88134 6.71458 1.50008 8.0001 1.5C9.9001 1.5 11.7001 2.3 13.0001 3.6L14.5001 5.1" stroke="currentColor" />
      <path d="M14.4999 1.5V5.1H10.8999" stroke="currentColor" />
    </Svg>
  )
}

/** Eye visibility icon (aligned to desktop `eye-outline`). */
export function IconEye(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M1.5 8C3.36 4.41 5.52 2.63 8 2.63C10.48 2.63 12.64 4.41 14.5 8C12.64 11.59 10.48 13.37 8 13.37C5.52 13.37 3.36 11.59 1.5 8Z" stroke="currentColor" />
      <circle cx="8" cy="8" r="2.25" stroke="currentColor" />
    </Svg>
  )
}

/** External link icon (aligned to desktop `right-up-outline`). */
export function IconExternal(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M11.7256 2.77441C12.5538 2.77469 13.2256 3.44616 13.2256 4.27441V10.1416H12.2256V4.27441C12.2256 3.99844 12.0015 3.77469 11.7256 3.77441H5.7207V2.77441H11.7256Z" fill="currentColor" />
      <path d="M2.77441 13.2255L12.3756 3.62427" stroke="currentColor" />
    </Svg>
  )
}

/** System theme icon (aligned to desktop `followsystem-outline`). */
export function IconThemeSystem(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M13.5 2.5H2.5C1.94772 2.5 1.5 2.94772 1.5 3.5V11.5C1.5 12.0523 1.94772 12.5 2.5 12.5H13.5C14.0523 12.5 14.5 12.0523 14.5 11.5V3.5C14.5 2.94772 14.0523 2.5 13.5 2.5Z" stroke="currentColor" />
      <path d="M5 14.5H11" stroke="currentColor" />
    </Svg>
  )
}

/** Light theme icon (aligned to desktop `light-outline`). */
export function IconThemeLight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M8.00007 11.8117C10.1052 11.8117 11.8117 10.1052 11.8117 8.00007C11.8117 5.89499 10.1052 4.18848 8.00007 4.18848C5.89499 4.18848 4.18848 5.89499 4.18848 8.00007C4.18848 10.1052 5.89499 11.8117 8.00007 11.8117Z" stroke="currentColor" />
      <path d="M13.3899 8H15.1499" stroke="currentColor" />
      <path d="M11.8115 11.8115L13.0556 13.0556" stroke="currentColor" />
      <path d="M8 13.3901V15.1501" stroke="currentColor" />
      <path d="M4.18868 11.8115L2.94458 13.0556" stroke="currentColor" />
      <path d="M2.6101 8H0.850098" stroke="currentColor" />
      <path d="M4.18868 4.18856L2.94458 2.94446" stroke="currentColor" />
      <path d="M8 2.6101V0.850098" stroke="currentColor" />
      <path d="M11.8115 4.18856L13.0556 2.94446" stroke="currentColor" />
    </Svg>
  )
}

/** Dark theme icon (aligned to desktop `dark-outline`). */
export function IconThemeDark(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M14.1127 8.70663C14.2576 8.60602 14.4627 8.71355 14.4386 8.88834C14.2901 9.96567 13.8731 10.9912 13.2229 11.8692C12.479 12.8735 11.4613 13.6421 10.2917 14.0829C9.1222 14.5236 7.85038 14.6179 6.62865 14.3543C5.40692 14.0907 4.28709 13.4805 3.40332 12.5967C2.51955 11.7129 1.90931 10.5931 1.64572 9.37135C1.38212 8.14962 1.47635 6.87779 1.91711 5.70825C2.35787 4.5387 3.12647 3.52103 4.13083 2.77714C5.00878 2.12689 6.03433 1.70994 7.11166 1.5614C7.28645 1.5373 7.39397 1.74238 7.29337 1.88734C6.68703 2.76099 6.37885 3.81241 6.42313 4.88345C6.47392 6.11194 6.98471 7.27645 7.85413 8.14587C8.72355 9.01529 9.88805 9.52608 11.1166 9.57687C12.1876 9.62114 13.239 9.31296 14.1127 8.70663Z" stroke="currentColor" />
    </Svg>
  )
}
