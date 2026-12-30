'use client';

import { FC, useState } from 'react';
import { useProviderOptions } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import { Select } from '@gitroom/react/form/select';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

type Props = {
  name: string;
  companyId: string | undefined;
  onChange: (event: {
    target: {
      value: string;
      name: string;
    };
  }) => void;
};

export const WhopExperienceSelect: FC<Props> = (props) =>
  props.companyId ? <Options key={props.companyId} {...props} /> : null;

const Options: FC<Props> = (props) => {
  const { onChange, name, companyId } = props;
  const t = useT();
  const experiences = useProviderOptions('experiences', companyId);
  const { getValues } = useSettings();
  const [currentExperience, setCurrentExperience] = useState<string | undefined>(
    () => getValues()[name]
  );
  const onChangeInner = (event: {
    target: {
      value: string;
      name: string;
    };
  }) => {
    setCurrentExperience(event.target.value);
    onChange(event);
  };
  if (!companyId || !experiences?.length) {
    return null;
  }
  return (
    <Select
      name={name}
      label="Select Forum"
      onChange={onChangeInner}
      value={currentExperience}
    >
      <option value="">{t('select_1', '--Select--')}</option>
      {experiences.map((experience: any) => (
        <option key={experience.id} value={experience.id}>
          {experience.name}
        </option>
      ))}
    </Select>
  );
};
