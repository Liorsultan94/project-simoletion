import { t } from '../i18n';

/** Small badge telling which milestone brings a feature. */
export function Soon({ m }: { m: string }) {
  return <span className="badge soon">{t('common.soon', { m })}</span>;
}
