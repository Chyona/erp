import { useMemo, useState } from 'react';
import { Button, Dropdown, Modal, InputNumber, Select, Space, Typography, App, Tooltip } from 'antd';
import { MoreOutlined, QuestionCircleOutlined } from '@ant-design/icons';
import { useVoucherPageNavigation } from '../hooks/useVoucherPageNavigation';
import { Voucher } from '../services/voucher';
import { confirmWarning } from '../utils/confirmAction';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { isCarryForwardVoucher } from '../utils/carryForwardVoucher';
import {
  buildMoveMonthOptions,
  buildMoveTargetOptions,
  getVoucherMonth,
  MOVE_TARGET_FIRST
} from '../utils/voucherMove';

const { Text } = Typography;

export default function VoucherMoreActions({ voucher }) {
  const { openVoucherEdit, openNewVoucher } = useVoucherPageNavigation();
  const { message, modal } = App.useApp();
  const { refresh } = useApp();
  const { can } = useAuth();
  const [reorderOpen, setReorderOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveMonth, setMoveMonth] = useState('');
  const [moveBefore, setMoveBefore] = useState(null);
  const [moveVouchers, setMoveVouchers] = useState([]);
  const [moveLoadingTargets, setMoveLoadingTargets] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [targetNumber, setTargetNumber] = useState(null);
  const [loading, setLoading] = useState(false);

  const voucherType = voucher.voucherType || '记';
  const locked = voucher.status === Voucher.STATUS.LOCKED;
  const approvalLocked = Boolean(voucher.approvalLocked);
  const canToggleApprovalLock = voucher.status === Voucher.STATUS.DRAFT;
  const isDraft = voucher.status === Voucher.STATUS.DRAFT;
  const canApprove = can('voucher.approve');
  const carryForward = isCarryForwardVoucher(voucher);

  const moveMonthOptions = useMemo(
    () => (moveOpen ? buildMoveMonthOptions(moveVouchers, voucher) : []),
    [moveOpen, moveVouchers, voucher]
  );
  const moveTargetOptions = useMemo(
    () => (moveOpen ? buildMoveTargetOptions(moveVouchers, voucher, moveMonth) : []),
    [moveOpen, moveVouchers, voucher, moveMonth]
  );

  if (carryForward) {
    return null;
  }

  const notifyDataChanged = () => {
    refresh();
  };

  const handleReverse = () => {
    modal.confirm({
      title: '冲销凭证',
      content: `将为 ${voucher.voucherNo} 生成一张借贷相反的冲销凭证（草稿），是否继续？`,
      okText: '冲销',
      cancelText: '取消',
      onOk: async () => {
        try {
          const saved = await Voucher.reverse(voucher.id);
          message.success(`已生成冲销凭证 ${saved.voucherNo}`);
          notifyDataChanged();
          openVoucherEdit(saved.id);
        } catch (err) {
          message.error(err.message || '冲销失败');
        }
      }
    });
  };

  const handleApprove = async () => {
    if (!isDraft) return;
    const ok = await confirmWarning(modal, {
      title: '审核',
      content: `确定审核通过凭证 ${voucher.voucherNo}？审核后不可直接编辑，需先反审核。`,
      okText: '审核'
    });
    if (!ok) return;
    try {
      await Voucher.approve(voucher.id);
      message.success('凭证已审核');
      notifyDataChanged();
    } catch (err) {
      message.error((err as Error).message || '审核失败');
    }
  };

  const handleUnapprove = async () => {
    if (voucher.status !== Voucher.STATUS.APPROVED) return;
    const ok = await confirmWarning(modal, {
      title: '反审核',
      content: `确定将凭证 ${voucher.voucherNo} 改回草稿？反审核后可继续编辑。`,
      okText: '反审核'
    });
    if (!ok) return;
    try {
      await Voucher.unapprove(voucher.id);
      message.success('已反审核，凭证已改回草稿');
      notifyDataChanged();
    } catch (err) {
      message.error(err.message || '反审核失败');
    }
  };

  const handleToggleApprovalLock = async () => {
    if (!canToggleApprovalLock) return;
    const nextLocked = !approvalLocked;
    const ok = await confirmWarning(modal, {
      title: nextLocked ? '锁定凭证' : '解锁凭证',
      content: nextLocked
        ? `锁定后凭证 ${voucher.voucherNo} 将不可审核，草稿仍可编辑。确定锁定？`
        : `确定解锁凭证 ${voucher.voucherNo}？解锁后可正常审核。`,
      okText: nextLocked ? '锁定' : '解锁'
    });
    if (!ok) return;
    try {
      if (nextLocked) {
        await Voucher.lockApproval(voucher.id);
      } else {
        await Voucher.unlockApproval(voucher.id);
      }
      message.success(nextLocked ? '凭证已锁定，不可审核' : '凭证已解锁');
      notifyDataChanged();
    } catch (err) {
      message.error((err as Error).message || (nextLocked ? '锁定失败' : '解锁失败'));
    }
  };

  const handleReorder = async () => {
    if (!targetNumber || targetNumber < 1) {
      message.warning('请输入有效的凭证号');
      return;
    }
    setLoading(true);
    try {
      const result = await Voucher.reorder(voucher.id, targetNumber);
      if (result.changed) {
        message.success(`已调整顺序，当前字号 ${result.voucher.voucherNo}`);
      } else {
        message.info('凭证已在目标位置');
      }
      setReorderOpen(false);
      setTargetNumber(null);
      await notifyDataChanged();
    } catch (err) {
      message.error(err.message || '调整顺序失败');
    } finally {
      setLoading(false);
    }
  };

  const handleMoveBackward = async () => {
    if (!moveBefore) {
      message.warning('请选择目标凭证');
      return;
    }
    setLoading(true);
    try {
      const result = await Voucher.moveBackward(voucher.id, {
        month: moveMonth,
        beforeNumber: moveBefore
      });
      if (result.changed) {
        message.success(
          `已向后移动，当前字号 ${result.voucher.voucherNo}，日期 ${result.voucher.date}`
        );
      } else {
        message.info('凭证已在目标位置，无需移动');
      }
      setMoveOpen(false);
      setMoveMonth('');
      setMoveBefore(null);
      setMoveVouchers([]);
      await notifyDataChanged();
    } catch (err) {
      message.error(err.message || '向后移动失败');
    } finally {
      setLoading(false);
    }
  };

  const handleInsert = async () => {
    if (!targetNumber || targetNumber < 1) {
      message.warning('请输入有效的凭证号');
      return;
    }
    setLoading(true);
    try {
      const reservedNumber = await Voucher.prepareInsertSlot(
        voucherType,
        voucher.date,
        targetNumber
      );
      setInsertOpen(false);
      setTargetNumber(null);
      await notifyDataChanged();
      openNewVoucher(`/vouchers/new?date=${voucher.date}&number=${reservedNumber}`);
    } catch (err) {
      message.error(err.message || '插入凭证失败');
    } finally {
      setLoading(false);
    }
  };

  const openMove = async () => {
    const month = getVoucherMonth(voucher.date);
    setMoveMonth(month);
    setMoveBefore(null);
    setMoveOpen(true);
    setMoveLoadingTargets(true);
    try {
      const all = await Voucher.getAll();
      setMoveVouchers(all);
      // 默认当前月；本月没有更靠后的凭证时，默认下一个月
      let chosenMonth = month;
      let targets = buildMoveTargetOptions(all, voucher, month);
      if (!targets.length) {
        const nextMonth = buildMoveMonthOptions(all, voucher).find(
          (option) => option.value > month
        );
        if (nextMonth) {
          chosenMonth = nextMonth.value;
          targets = buildMoveTargetOptions(all, voucher, chosenMonth);
        }
      }
      setMoveMonth(chosenMonth);
      setMoveBefore(
        targets.length === 1 && targets[0].value === MOVE_TARGET_FIRST ? MOVE_TARGET_FIRST : null
      );
    } catch (err) {
      message.error(err.message || '加载可选凭证失败');
    } finally {
      setMoveLoadingTargets(false);
    }
  };

  const handleMoveMonthChange = (month) => {
    setMoveMonth(month);
    const targets = buildMoveTargetOptions(moveVouchers, voucher, month);
    setMoveBefore(
      targets.length === 1 && targets[0].value === MOVE_TARGET_FIRST ? MOVE_TARGET_FIRST : null
    );
  };

  const openReorder = () => {
    setTargetNumber(parseInt(voucher.voucherNumber, 10) || null);
    setReorderOpen(true);
  };

  const openInsert = () => {
    setTargetNumber(parseInt(voucher.voucherNumber, 10) || null);
    setInsertOpen(true);
  };

  const menuItems = [
    {
      key: 'toggle-approval-lock',
      label: approvalLocked ? '解锁' : '锁定（禁止审核）',
      disabled: !canToggleApprovalLock
    },
    {
      key: 'approve-toggle',
      label: isDraft ? '审核' : '反审核',
      disabled: !canApprove || locked
    },
    {
      key: 'reverse',
      label: '冲销',
      disabled: locked
    },
    {
      key: 'move-backward',
      disabled: locked,
      label: (
        <Space size={4}>
          向后移动
          <Tooltip title="选择目标年月和该月凭证，将凭证移到该凭证之前（可跨月）。凭证号和日期一并更新。">
            <QuestionCircleOutlined className="voucher-more-actions__help" />
          </Tooltip>
        </Space>
      )
    },
    // {
    //   key: 'reorder',
    //   label: '调整顺序',
    //   disabled: locked
    // },
    {
      key: 'insert',
      disabled: locked,
      label: (
        <Space size={4}>
          插入凭证
          <Tooltip title="在指定凭证号之前插入一张新凭证，其后字号顺次后移。已审核凭证前可以插入；已申报结账凭证前不可插入。">
            <QuestionCircleOutlined className="voucher-more-actions__help" />
          </Tooltip>
        </Space>
      )
    }
  ];

  const onMenuClick = ({ key }) => {
    if (key === 'toggle-approval-lock') handleToggleApprovalLock();
    if (key === 'approve-toggle') {
      if (isDraft) {
        handleApprove();
      } else {
        handleUnapprove();
      }
    }
    if (key === 'reverse') handleReverse();
    if (key === 'move-backward') openMove();
    if (key === 'reorder') openReorder();
    if (key === 'insert') openInsert();
  };

  return (
    <>
      <Dropdown
        menu={{ items: menuItems, onClick: onMenuClick }}
        trigger={['click']}
        placement="bottomLeft"
      >
        <Button type="text" size="small" icon={<MoreOutlined />} title="更多" />
      </Dropdown>

      <Modal
        title="向后移动"
        open={moveOpen}
        okText="移动"
        cancelText="取消"
        confirmLoading={loading}
        okButtonProps={{ disabled: !moveBefore }}
        onOk={handleMoveBackward}
        onCancel={() => {
          setMoveOpen(false);
          setMoveMonth('');
          setMoveBefore(null);
        }}
        destroyOnHidden
      >
        <div className="voucher-more-actions__move-line">
          将 <Text strong>{voucher.voucherNo}</Text>（{voucher.date}）向后移动到：
        </div>
        <div className="voucher-more-actions__move-field">
          <span className="voucher-more-actions__move-label">目标年月</span>
          <Select
            value={moveMonth || undefined}
            options={moveMonthOptions}
            onChange={handleMoveMonthChange}
            loading={moveLoadingTargets}
            placeholder="请选择年月"
            popupMatchSelectWidth={false}
            className="voucher-more-actions__move-select"
          />
        </div>
        <div className="voucher-more-actions__move-field">
          <span className="voucher-more-actions__move-label">目标凭证</span>
          <Select
            value={moveBefore ?? undefined}
            options={moveTargetOptions}
            onChange={setMoveBefore}
            loading={moveLoadingTargets}
            disabled={!moveTargetOptions.length}
            placeholder={
              moveLoadingTargets
                ? '加载中…'
                : moveMonth === getVoucherMonth(voucher.date)
                  ? '本月没有更靠后的凭证'
                  : '请选择目标凭证'
            }
            popupMatchSelectWidth={false}
            className="voucher-more-actions__move-select"
          />
        </div>
        <Text type="secondary" style={{ display: 'block', marginTop: 12 }}>
          凭证将移到所选凭证之前并重排字号、更新日期；选「移到最后」则排到该月末尾。目标月暂无凭证时会作为该月第一张。
        </Text>
      </Modal>

      <Modal
        title="调整顺序"
        open={reorderOpen}
        okText="调整"
        cancelText="取消"
        confirmLoading={loading}
        onOk={handleReorder}
        onCancel={() => {
          setReorderOpen(false);
          setTargetNumber(null);
        }}
        destroyOnHidden
      >
        <Text>
          将已选中的 <Text strong>{voucher.voucherNo}</Text> 凭证移动到{voucherType}字凭证
        </Text>
        <InputNumber
          min={1}
          precision={0}
          value={targetNumber}
          onChange={setTargetNumber}
          className="voucher-more-actions__input"
        />
        <Text> 号之前，同期凭证将按新顺序重新编号</Text>
      </Modal>

      <Modal
        title="插入凭证"
        open={insertOpen}
        okText="插入"
        cancelText="取消"
        confirmLoading={loading}
        onOk={handleInsert}
        onCancel={() => {
          setInsertOpen(false);
          setTargetNumber(null);
        }}
        destroyOnHidden
      >
        <Text>
          在{voucherType}字凭证
        </Text>
        <InputNumber
          min={1}
          precision={0}
          value={targetNumber}
          onChange={setTargetNumber}
          className="voucher-more-actions__input"
        />
        <Text>
          {' '}
          号之前插入一张新凭证，原凭证及其之后的凭证将被顺次后移一个凭证号。已审核凭证前可以插入；已申报结账凭证前不可插入。
        </Text>
      </Modal>
    </>
  );
}
