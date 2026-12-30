'use client';

import { FC, useCallback, useState } from 'react';
import { ReactTags } from 'react-tag-autocomplete';
import { useProviderOptions } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
export const DevtoTags: FC<{
  name: string;
  label: string;
  onChange: (event: {
    target: {
      value: any[];
      name: string;
    };
  }) => void;
}> = (props) => {
  const { name, label } = props;
  const form = useSettings();
  const tags = useProviderOptions('tags');
  const { getValues } = form;
  const [tagValue, setTagValue] = useState<any[]>(() => getValues()[name] || []);
  const onDelete = useCallback(
    (tagIndex: number) => {
      const modify = tagValue.filter((_, i) => i !== tagIndex);
      setTagValue(modify);
      form.setValue(name, modify);
    },
    [tagValue, name, form]
  );
  const onAddition = useCallback(
    (newTag: any) => {
      if (tagValue.length >= 4) {
        return;
      }
      const modify = [...tagValue, newTag];
      setTagValue(modify);
      form.setValue(name, modify);
    },
    [tagValue, name, form]
  );

  if (!tags?.length) {
    return null;
  }
  return (
    <div>
      <div className={`text-[14px] mb-[6px]`}>{label}</div>
      <ReactTags
        suggestions={tags}
        selected={tagValue}
        onAdd={onAddition}
        onDelete={onDelete}
      />
    </div>
  );
};
