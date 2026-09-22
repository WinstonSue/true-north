import type { ReactNode } from 'react';
import { Flex } from '@sue/design-web-react';
import styles from './GrowthPage.module.less';
import './tokens.less';

export function GrowthPage(props: {
  title?: ReactNode;
  extra?: ReactNode;
  compactNav?: ReactNode;
  children: ReactNode;
}) {
  const showHeader = Boolean(props.title || props.extra);
  return (
    <Flex vertical container="full" className={styles.page}>
      {showHeader ? (
        <Flex container="fixed" align="center" justify="space-between" gap={12} className={`w-full ${styles.header}`}>
          <Flex align="center" gap={8} className={styles.lead}>
            {props.title ? <h1 className={styles.title}>{props.title}</h1> : <span />}
          </Flex>
          {props.extra ? <div className={styles.extra}>{props.extra}</div> : null}
        </Flex>
      ) : null}
      {props.compactNav ? <div className={styles.compactNav}>{props.compactNav}</div> : null}
      <Flex vertical container="fill" className={styles.body}>
        {props.children}
      </Flex>
    </Flex>
  );
}
