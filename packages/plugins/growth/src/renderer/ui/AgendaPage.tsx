import type { ReactNode } from 'react';
import { Flex } from '@sue/design-web-react';
import { SplitPane } from './SplitPane';
import styles from './AgendaPage.module.less';

export function AgendaPage(props: {
  calendar: ReactNode;
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <SplitPane aside={props.calendar} asideLabel="日程月历">
      <Flex container="fixed" align="center" gap={12} className={`w-full ${styles.header}`}>
        <h1 className={styles.title}>{props.title}</h1>
      </Flex>
      <Flex container="fill" className={styles.content}>
        {props.children}
      </Flex>
    </SplitPane>
  );
}
