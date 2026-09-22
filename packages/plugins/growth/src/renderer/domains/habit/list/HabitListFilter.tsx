import { Button, Divider, Flex, Select, Row, Col } from '@sue/design-web-react';

import { HABIT_STATUS_OPTIONS } from '../constants';
import { useHabitListContext } from './context';

export default function HabitListFilter() {
  const { handleRefresh, filters, setFilters } = useHabitListContext();

  return (
    <Flex container="full" className="w-full my-3">
      <Flex container="fill">
        <Row gutter={[16, 16]}>
          <Col span={6}>
            <Select
              placeholder="状态"
              options={HABIT_STATUS_OPTIONS.map((option) => ({
                label: option.label,
                value: option.value,
              }))}
              value={filters.status}
              onChange={(value) => setFilters((current) => ({ ...current, status: value, pageNum: 1 }))}
              allowClear
            />
          </Col>
        </Row>
      </Flex>
      <Divider vertical style={{ height: '80px' }} />
      <Flex container="fixed" vertical gap={16} className="h-full mx-3">
        <Button
          onClick={() => {
            setFilters({ pageNum: 1, pageSize: 12 });
          }}
        >
          重置
        </Button>
        <Button
          type="primary"
          onClick={async () => {
            await handleRefresh();
          }}
        >
          查询
        </Button>
      </Flex>
    </Flex>
  );
}
