import TransactionTable from './TransactionTable';
import { TransactionFilters } from './TransactionFilters';
import { Button, Flex } from '@sue/design-web-react';
import { ProductSurface } from '@ylib/product-surface-react';
import { productRef } from '@ylib/product-server';
import { usePluginRuntime } from '@true-north/plugin-sdk/renderer';
import { Plus } from 'lucide-react';
import { useExpenses } from '../context';
import { useCreateTransaction } from './CreateTransaction';

export default function Transactions(props: { focusId?: string; onClearFocus?: () => void }) {
  const { locale } = usePluginRuntime();
  const { addTransaction } = useExpenses();
  const { openCreateModal } = useCreateTransaction({
    onConfirm: (values) => {
      addTransaction(values);
    },
  });
  return (
    <ProductSurface id={productRef('expense.view.transaction')}>
      <Flex vertical container="full">
        <Flex container="fixed" align="center" justify="space-between" gap={12} className="w-full px-5">
          <Flex align="center" gap={8} wrap>
            <TransactionFilters />
            {props.focusId ? (
              <Button onClick={props.onClearFocus}>{locale.t('expense.transaction.clearFocus')}</Button>
            ) : null}
          </Flex>
          <Button type="primary" icon={<Plus size={14} />} onClick={() => openCreateModal()}>
            {locale.t('expense.transaction.create')}
          </Button>
        </Flex>
        <Flex container="fill" className="px-5 pb-4">
          <TransactionTable focusId={props.focusId} />
        </Flex>
      </Flex>
    </ProductSurface>
  );
}
