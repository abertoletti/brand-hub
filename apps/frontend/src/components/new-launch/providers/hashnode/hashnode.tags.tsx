'use client';

import { FC, useCallback, useEffect, useMemo, useState } from 'react';
import { useCustomProviderFunction } from '@gitroom/frontend/components/launches/helpers/use.custom.provider.function';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import { ReactTags } from 'react-tag-autocomplete';
import { TranslatedLabel } from '@gitroom/react/translation/translated-label';
import { FieldError } from '@gitroom/react/form/field.error';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const HashnodeTags: FC<{
  name: string;
  label: string;
  onChange: (event: {
    target: {
      value: any[];
      name: string;
    };
  }) => void;
}> = (props) => {
  const { onChange, name, label } = props;
  const t = useT();
  const customFunc = useCustomProviderFunction();
  const [tags, setTags] = useState<any[]>([]);
  const { getValues, formState: form } = useSettings();
  const [tagValue, setTagValue] = useState<any[]>([]);
  const onDelete = useCallback(
    (tagIndex: number) => {
      const modify = tagValue.filter((_, i) => i !== tagIndex);
      setTagValue(modify);
      onChange({
        target: {
          value: modify,
          name,
        },
      });
    },
    [tagValue]
  );
  const onAddition = useCallback(
    (newTag: any) => {
      if (tagValue.length >= 4) {
        return;
      }
      const modify = [...tagValue, newTag];
      setTagValue(modify);
      onChange({
        target: {
          value: modify,
          name,
        },
      });
    },
    [tagValue]
  );
  useEffect(() => {
    customFunc.get('tags').then((data) => setTags(data));
    const settings = getValues()[props.name] || [];
    if (settings) {
      setTagValue(settings);
    }
  }, []);
  const err = useMemo(() => {
    if (!form || !form.errors[props?.name!]) return;
    return form?.errors?.[props?.name!]?.message! as string;
  }, [form?.errors?.[props?.name!]?.message]);
  if (!tags.length) {
    return null;
  }

  return (
    <div>
      <div className={`text-[14px] mb-[6px]`}>
        <TranslatedLabel label={label} />
      </div>
      <ReactTags
        labelText={t('add_a_tag', 'Add a tag')}
        placeholderText={t('add_a_tag', 'Add a tag')}
        deleteButtonText={t('remove_tag', 'Remove %value%')}
        noOptionsText={t('no_tag_found', 'No tag found for %value%')}
        suggestions={tags || []}
        selected={tagValue || []}
        onAdd={onAddition}
        onDelete={onDelete}
      />
      <div className="text-red-400 text-[12px]">
        <FieldError error={err} />
      </div>
    </div>
  );
};
