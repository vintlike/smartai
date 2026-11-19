import {
  ApiOutlined,
  ExportOutlined,
  ImportOutlined,
  RiseOutlined,
  RobotOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Drawer,
  Popconfirm,
  Row,
  Statistic,
  Tag,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { LineChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import { useCallback, useEffect, useState } from 'react';
import type { BillingStatRecord, MessageRecord } from '@/api/aigc';
import { billingApi, messageApi, modelApi } from '@/api/aigc';
import type { QueryParams } from '@/api/types';
import { DataTable } from '@/components/DataTable';
import PageContainer from '@/components/PageContainer';
import SearchBar from '@/components/SearchBar';
import { chartColors, useThemeMode } from '@/framework';
import { useTableToolbar } from '@/hooks/useTableToolbar';

echarts.use([LineChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const DETAIL_PAGE_SIZE = 10;
const DELETE_BATCH_SIZE = 100;

interface BillingRecord {
  id: string;
  userId: string;
  username: string;
  modelName: string;
  callCount: number;
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  avgTokens: number;
  lastCallTime: string;
}

interface BillingDetailRecord {
  id: string;
  modelName: string;
  tokens: number;
  promptTokens: number;
  completionTokens: number;
  ip: string;
  callTime: string;
  content: string;
}

interface DailyStat {
  date: string;
  promptTokens: number;
  completionTokens: number;
  requests: number;
}

interface BillingSummary {
  callCount: number;
  totalTokens: number;
  promptTokens: number;
  completionTokens: number;
  userCount: number;
  modelCount: number;
}

function formatNumber(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(2)}M`;
  return value.toLocaleString();
}

function toBillingRecord(record: BillingStatRecord): BillingRecord {
  const callCount = Number(record.callCount ?? 0);
  const tokens = Number(record.totalTokens ?? 0);
  return {
    id: `${record.userId || record.username || '-'}-${record.model || '-'}`,
    userId: record.userId ?? '',
    username: record.username ?? '',
    modelName: record.model ?? '',
    callCount,
    tokens,
    promptTokens: Number(record.promptTokens ?? 0),
    completionTokens: Number(record.completionTokens ?? 0),
    avgTokens: callCount ? Math.round(tokens / callCount) : 0,
    lastCallTime: record.lastCallTime ?? '',
  };
}

function toDetailRecord(record: MessageRecord): BillingDetailRecord {
  const tokens = Number(record.totalTokens ?? 0);
  const promptTokens = Number(record.promptTokens ?? 0);
  return {
    id: record.id,
    modelName: record.model ?? '',
    tokens,
    promptTokens,
    completionTokens: Math.max(tokens - promptTokens, 0),
    ip: record.ip ?? '',
    callTime: record.createTime ?? '',
    content: record.content ?? '',
  };
}

function buildTrendOption(stats: DailyStat[], isDark: boolean) {
  const textColor = isDark ? '#ffffffb3' : '#00000073';
  const axisLineColor = isDark ? '#1a3a5c' : '#f0f0f0';
  const promptColor = chartColors[0];
  const completionColor = chartColors[1];
  const requestColor = chartColors[3];

  return {
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0, textStyle: { color: textColor } },
    /* echarts 6 起 containLabel 已废弃，等价写法为下面两项（不引入 LegacyGridContainLabel） */
    grid: {
      top: 32,
      left: 16,
      right: 16,
      bottom: 36,
      outerBoundsMode: 'same',
      outerBoundsContain: 'axisLabel',
    },
    xAxis: {
      type: 'category',
      boundaryGap: false,
      data: stats.map((item) => item.date),
      axisLine: { lineStyle: { color: axisLineColor } },
      axisLabel: { color: textColor },
    },
    yAxis: [
      {
        type: 'value',
        name: 'Tokens',
        nameTextStyle: { color: textColor },
        splitLine: { lineStyle: { color: axisLineColor } },
        axisLabel: {
          color: textColor,
          formatter: (value: number) => {
            if (value >= 1000000) return `${value / 1000000}M`;
            if (value >= 1000) return `${value / 1000}K`;
            return `${value}`;
          },
        },
      },
      {
        type: 'value',
        name: '调用次数',
        nameTextStyle: { color: textColor },
        splitLine: { show: false },
        axisLabel: { color: textColor },
      },
    ],
    series: [
      {
        name: '输入 Token',
        type: 'line',
        smooth: true,
        showSymbol: false,
        data: stats.map((item) => item.promptTokens),
        lineStyle: { width: 2, color: promptColor },
        itemStyle: { color: promptColor },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: `${promptColor}40` },
            { offset: 1, color: `${promptColor}05` },
          ]),
        },
      },
      {
        name: '输出 Token',
        type: 'line',
        smooth: true,
        showSymbol: false,
        data: stats.map((item) => item.completionTokens),
        lineStyle: { width: 2, color: completionColor },
        itemStyle: { color: completionColor },
        areaStyle: {
          color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
            { offset: 0, color: `${completionColor}40` },
            { offset: 1, color: `${completionColor}05` },
          ]),
        },
      },
      {
        name: '调用次数',
        type: 'line',
        smooth: true,
        showSymbol: false,
        yAxisIndex: 1,
        data: stats.map((item) => item.requests),
        lineStyle: { width: 2, color: requestColor },
        itemStyle: { color: requestColor },
      },
    ],
  };
}

export default function Billing() {
  const { message } = App.useApp();
  const { isDark } = useThemeMode();
  const [records, setRecords] = useState<BillingRecord[]>([]);
  const [stats, setStats] = useState<DailyStat[]>([]);
  const [summary, setSummary] = useState<BillingSummary>({
    callCount: 0,
    totalTokens: 0,
    promptTokens: 0,
    completionTokens: 0,
    userCount: 0,
    modelCount: 0,
  });
  const [total, setTotal] = useState(0);
  const [modelOptions, setModelOptions] = useState<{ value: string; label: string }[]>([]);
  const [query, setQuery] = useState<QueryParams>({});
  const [page, setPageState] = useState(1);
  const [pageSize, setPageSizeState] = useState(10);

  const [detailRow, setDetailRow] = useState<BillingRecord | null>(null);
  const [detailRecords, setDetailRecords] = useState<BillingDetailRecord[]>([]);
  const [detailTotal, setDetailTotal] = useState(0);
  const [detailPage, setDetailPage] = useState(1);
  const [detailPageSize, setDetailPageSize] = useState(DETAIL_PAGE_SIZE);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    modelApi
      .list({ pageSize: 100 })
      .then((result) =>
        setModelOptions(
          Array.from(new Set(result.list.map((item) => item.model))).map((value) => ({
            value,
            label: value,
          })),
        ),
      )
      .catch(() => undefined);
  }, []);

  const loadData = useCallback(async () => {
    const params = {
      username: typeof query.username === 'string' ? query.username : undefined,
      model: typeof query.model === 'string' ? query.model : undefined,
    };
    try {
      const [listResult, summaryResult, trendResult] = await Promise.all([
        billingApi.list({ ...params, page, pageSize }),
        billingApi.summary(params),
        billingApi.trend(params),
      ]);
      setRecords(listResult.list.map(toBillingRecord));
      setTotal(listResult.total);
      setSummary({
        callCount: Number(summaryResult.callCount ?? 0),
        totalTokens: Number(summaryResult.totalTokens ?? 0),
        promptTokens: Number(summaryResult.promptTokens ?? 0),
        completionTokens: Number(summaryResult.completionTokens ?? 0),
        userCount: Number(summaryResult.userCount ?? 0),
        modelCount: Number(summaryResult.modelCount ?? 0),
      });
      setStats(
        trendResult.map((item) => ({
          date: (item.statDate ?? '').slice(5),
          promptTokens: Number(item.promptTokens ?? 0),
          completionTokens: Number(item.completionTokens ?? 0),
          requests: Number(item.callCount ?? 0),
        })),
      );
    } catch (error) {
      message.error(error instanceof Error ? error.message : '账单数据加载失败');
    }
  }, [message, query, page, pageSize]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadDetail = useCallback(async () => {
    if (!detailRow) return;
    setDetailLoading(true);
    try {
      const result = await messageApi.list({
        userId: detailRow.userId || undefined,
        username: detailRow.userId ? undefined : detailRow.username || undefined,
        model: detailRow.modelName || undefined,
        role: 'assistant',
        page: detailPage,
        pageSize: detailPageSize,
      });
      setDetailRecords(
        result.list
          .filter((item) => !detailRow.modelName || item.model === detailRow.modelName)
          .map(toDetailRecord),
      );
      setDetailTotal(result.total);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '用量明细加载失败');
    } finally {
      setDetailLoading(false);
    }
  }, [detailRow, detailPage, detailPageSize, message]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  /** 账单按「用户 + 模型」聚合，删除即清除对应的调用记录（assistant 消息） */
  const deleteGroup = async (row: BillingRecord) => {
    const ids: string[] = [];
    for (let currentPage = 1; ; currentPage += 1) {
      const result = await messageApi.list({
        userId: row.userId || undefined,
        username: row.userId ? undefined : row.username || undefined,
        model: row.modelName || undefined,
        role: 'assistant',
        page: currentPage,
        pageSize: DELETE_BATCH_SIZE,
      });
      ids.push(
        ...result.list
          .filter((item) => !row.modelName || item.model === row.modelName)
          .map((item) => item.id),
      );
      if (result.list.length < DELETE_BATCH_SIZE) break;
    }
    for (const id of ids) {
      await messageApi.delete(id);
    }
    setDetailRow(null);
    await loadData();
    return ids.length;
  };

  const handleDelete = async (row: BillingRecord) => {
    try {
      const count = await deleteGroup(row);
      message.success(`已删除 ${count} 条调用记录`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '删除失败');
    }
  };

  const handleOpenDetail = (row: BillingRecord) => {
    setDetailPage(1);
    setDetailRow(row);
  };

  const cards = [
    {
      title: '调用次数',
      value: summary.callCount,
      suffix: '次',
      icon: <ApiOutlined />,
      color: chartColors[0],
    },
    {
      title: 'Token总消耗',
      value: summary.totalTokens,
      suffix: '',
      icon: <RiseOutlined />,
      color: chartColors[1],
    },
    {
      title: '输入Token',
      value: summary.promptTokens,
      suffix: '',
      icon: <ImportOutlined />,
      color: chartColors[2],
    },
    {
      title: '输出Token',
      value: summary.completionTokens,
      suffix: '',
      icon: <ExportOutlined />,
      color: chartColors[3],
    },
    {
      title: '覆盖用户',
      value: summary.userCount,
      suffix: '人',
      icon: <TeamOutlined />,
      color: chartColors[4],
    },
    {
      title: '覆盖模型',
      value: summary.modelCount,
      suffix: '个',
      icon: <RobotOutlined />,
      color: chartColors[5],
    },
  ];

  const handleSearch = (values: QueryParams) => {
    setQuery(values);
    setPageState(1);
  };

  const handleResetSearch = () => {
    setQuery({});
    setPageState(1);
  };

  const columns: ColumnsType<BillingRecord> = [
    {
      title: '用户名',
      dataIndex: 'username',
      width: 200,
      ellipsis: true,
      render: (value: string, record) => value || record.userId || '-',
    },
    { title: '模型名称', dataIndex: 'modelName', width: 180, ellipsis: true },
    {
      title: '调用次数',
      dataIndex: 'callCount',
      width: 110,
      sorter: (a, b) => a.callCount - b.callCount,
    },
    {
      title: 'Token总消耗',
      dataIndex: 'tokens',
      width: 130,
      sorter: (a, b) => a.tokens - b.tokens,
      render: (value: number) => <Tag color="geekblue">{formatNumber(value)}</Tag>,
    },
    {
      title: '输入Token',
      dataIndex: 'promptTokens',
      width: 120,
      render: (value: number) => <Tag color="purple">{formatNumber(value)}</Tag>,
    },
    {
      title: '输出Token',
      dataIndex: 'completionTokens',
      width: 120,
      render: (value: number) => <Tag color="cyan">{formatNumber(value)}</Tag>,
    },
    {
      title: '平均Token/次',
      dataIndex: 'avgTokens',
      width: 130,
      sorter: (a, b) => a.avgTokens - b.avgTokens,
      render: (value: number) => formatNumber(value),
    },
    {
      title: '最近调用时间',
      dataIndex: 'lastCallTime',
      width: 180,
      sorter: (a, b) => a.lastCallTime.localeCompare(b.lastCallTime),
    },
    {
      title: '操作',
      key: 'action',
      width: 140,
      fixed: 'right',
      render: (_, record) => (
        <div className="flex items-center gap-3">
          <Button type="link" size="small" onClick={() => handleOpenDetail(record)}>
            明细
          </Button>
          <Popconfirm
            title="确认删除"
            description={`将清除该用户在该模型下的 ${record.callCount} 条调用记录`}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => handleDelete(record)}
          >
            <Button type="link" size="small" danger>
              删除
            </Button>
          </Popconfirm>
        </div>
      ),
    },
  ];

  const detailColumns: ColumnsType<BillingDetailRecord> = [
    { title: '调用时间', dataIndex: 'callTime', width: 180 },
    { title: '模型名称', dataIndex: 'modelName', width: 170, ellipsis: true },
    {
      title: '输入Token',
      dataIndex: 'promptTokens',
      width: 110,
      render: (value: number) => <Tag color="purple">{formatNumber(value)}</Tag>,
    },
    {
      title: '输出Token',
      dataIndex: 'completionTokens',
      width: 110,
      render: (value: number) => <Tag color="cyan">{formatNumber(value)}</Tag>,
    },
    {
      title: 'Token总消耗',
      dataIndex: 'tokens',
      width: 120,
      render: (value: number) => <Tag color="geekblue">{formatNumber(value)}</Tag>,
    },
    { title: 'IP地址', dataIndex: 'ip', width: 130 },
    { title: '内容', dataIndex: 'content', ellipsis: true },
  ];

  const toolbar = useTableToolbar<BillingRecord>(columns, loadData);
  const detailToolbar = useTableToolbar<BillingDetailRecord>(detailColumns, loadDetail);

  return (
    <PageContainer title="账单统计" contentBordered={false}>
      <Row gutter={[16, 16]} className="mb-4">
        {cards.map((item) => (
          <Col xs={12} sm={8} xl={4} key={item.title}>
            <Card hoverable>
              <Statistic
                title={item.title}
                value={item.value}
                prefix={<span style={{ color: item.color, fontSize: 22 }}>{item.icon}</span>}
                formatter={(value) => (
                  <span style={{ fontWeight: 600 }}>{formatNumber(Number(value))}</span>
                )}
                suffix={
                  item.suffix ? (
                    <span style={{ fontSize: 14, color: isDark ? '#ffffff73' : '#00000073' }}>
                      {item.suffix}
                    </span>
                  ) : undefined
                }
              />
            </Card>
          </Col>
        ))}
      </Row>

      <Card
        title="用量趋势"
        className="mb-4"
        extra={
          <span className="text-12px text-[var(--ant-color-text-tertiary)]">
            近 30 日输入/输出 Token 与调用次数
          </span>
        }
        styles={{ body: { padding: '12px 16px' } }}
      >
        <ReactEChartsCore
          echarts={echarts}
          option={buildTrendOption(stats, isDark)}
          style={{ width: '100%', height: 300 }}
          notMerge
        />
      </Card>

      <SearchBar
        fields={[
          { name: 'username', label: '用户', placeholder: '用户名 / 邮箱', width: 200 },
          {
            name: 'model',
            label: '模型',
            type: 'select',
            width: 160,
            options: modelOptions,
          },
        ]}
        onSearch={handleSearch}
        onReset={handleResetSearch}
      />
      <Card title="用量汇总" styles={{ body: { padding: 16 } }}>
        <DataTable
          rowKey="id"
          bordered
          state={toolbar}
          dataSource={records}
          scroll={{ x: 1400 }}
          pagination={{
            current: page,
            pageSize,
            total,
            onChange: (nextPage, nextPageSize) => {
              setPageState(nextPage);
              setPageSizeState(nextPageSize);
            },
          }}
        />
      </Card>

      <Drawer
        open={Boolean(detailRow)}
        width={760}
        title="用量明细"
        onClose={() => setDetailRow(null)}
        destroyOnHidden
      >
        {detailRow && (
          <Descriptions
            column={2}
            size="small"
            bordered
            className="mb-4"
            items={[
              {
                key: 'username',
                label: '用户名',
                children: detailRow.username || detailRow.userId || '-',
              },
              { key: 'model', label: '模型名称', children: detailRow.modelName || '-' },
              { key: 'callCount', label: '调用次数', children: `${detailRow.callCount} 次` },
              {
                key: 'tokens',
                label: 'Token总消耗',
                children: formatNumber(detailRow.tokens),
              },
              {
                key: 'promptTokens',
                label: '输入Token',
                children: formatNumber(detailRow.promptTokens),
              },
              {
                key: 'completionTokens',
                label: '输出Token',
                children: formatNumber(detailRow.completionTokens),
              },
            ]}
          />
        )}
        <DataTable
          rowKey="id"
          bordered
          hideToolbar
          state={detailToolbar}
          loading={detailLoading}
          dataSource={detailRecords}
          pagination={{
            current: detailPage,
            pageSize: detailPageSize,
            total: detailTotal,
            onChange: (nextPage, nextPageSize) => {
              setDetailPage(nextPage);
              setDetailPageSize(nextPageSize);
            },
          }}
        />
      </Drawer>
    </PageContainer>
  );
}
