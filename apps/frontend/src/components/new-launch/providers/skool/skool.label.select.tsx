'use client';

import { FC, useState } from 'react';
import { useProviderOptions } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import { Select } from '@gitroom/react/form/select';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
type Props = {
  name: string;
  groupId: string | undefined;
  onChange: (event: {
    target: {
      value: string;
      name: string;
    };
  }) => void;
};

export const SkoolLabelSelect: FC<Props> = (props) =>
  props.groupId ? <Options key={props.groupId} {...props} /> : null;

const Options: FC<Props> = (props) => {
  const { onChange, name, groupId } = props;
  const t = useT();
  const labels = useProviderOptions('label', groupId);
  const { getValues } = useSettings();
  const [currentLabel, setCurrentLabel] = useState<string | undefined>(
    () => getValues()[name]
  );
  const onChangeInner = (event: {
    target: {
      value: string;
      name: string;
    };
  }) => {
    setCurrentLabel(event.target.value);
    onChange(event);
  };
  if (!groupId || !labels?.length) {
    return null;
  }
  return (
    <Select
      name={name}
      label="Select Label"
      onChange={onChangeInner}
      value={currentLabel}
    >
      <option value="">{t('select_1', '--Select--')}</option>
      {labels.map((label: any) => (
        <option key={label.id} value={label.id}>
          {label.name}
        </option>
      ))}
    </Select>
  );
};
