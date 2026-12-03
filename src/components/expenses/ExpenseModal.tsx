'use client';

import type { ReactNode } from 'react';
import { Save } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/PresentationFoundation';
import ExpenseRegistrationForm from './ExpenseRegistrationForm';
import { useModalForm } from './modalForm';

/** The expense form as a dialog: the form in the body, Cancel and Save in the footer. */
export function ExpenseModal({ open, onClose, onSaved, title, description, defaultFromReserve, defaultFromCollected, defaultCollectedSide }: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
  /** Replaces "Register expense" (the Reserve page's "Pay from reserve"). */
  title?: ReactNode;
  description?: ReactNode;
  /** Opens already paying from the owner reserve. */
  defaultFromReserve?: boolean;
  /** Opens already paying from collected money (the Collected page's "Pay an expense"). */
  defaultFromCollected?: boolean;
  /** With `defaultFromCollected`: open on collected bar money (201) instead of Game Club's. */
  defaultCollectedSide?: 'game_club' | 'bar';
}) {
  const t = useTranslations('expenses');
  const tr = useTranslations('reports');
  const { formProps, footer, saving } = useModalForm({ submitLabel: t('submit'), icon: <Save size={18} aria-hidden="true" />, onCancel: onClose });
  return (
    <Modal open={open} onClose={onClose} locked={saving} title={title ?? tr('registerExpense')} description={description} size="xl" footer={footer}>
      <ExpenseRegistrationForm
        {...formProps}
        defaultFromReserve={defaultFromReserve}
        defaultFromCollected={defaultFromCollected}
        defaultCollectedSide={defaultCollectedSide}
        onSaved={onSaved}
      />
    </Modal>
  );
}
