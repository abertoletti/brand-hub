import { FC } from 'react';
import { TranslatedLabel } from '../translation/translated-label';

// The validators name a field as the code does ("email must be an email"):
// these say the same to who fills in the form
const sentences: [RegExp, string][] = [
  [/ must be (an|a valid) email$/, 'Enter a valid email address'],
  [/ must be a (URL address|valid URL)$/, 'Enter a valid web address'],
  [
    / must be (?:longer than or equal to|at least) 1 characters$/,
    'This field is required',
  ],
  [
    / must be (?:longer than or equal to|at least) (\d+) characters$/,
    'At least {{number}} characters',
  ],
  [
    / must be (?:shorter than or equal to|at most) (\d+) characters$/,
    'At most {{number}} characters',
  ],
  [/ must contain at least (\d+) elements$/, 'Add at least {{number}}'],
  [/ must contain no more than (\d+) elements$/, 'Add at most {{number}}'],
  [/ must not be less than (\d+)$/, 'The minimum is {{number}}'],
  [/ must not be greater than (\d+)$/, 'The maximum is {{number}}'],
  [/ must be one of the following values: /, 'Choose one of the options'],
  [
    / (should not be (?:empty|null or undefined)|must be (?:a string|an array|a number .*))$/,
    'This field is required',
  ],
];

export const FieldError: FC<{ error?: any }> = ({ error }) => {
  if (!error) return <>&nbsp;</>;
  if (typeof error !== 'string') return error;
  for (const [pattern, label] of sentences) {
    const match = error.match(pattern);
    if (match) {
      return (
        <TranslatedLabel
          label={label}
          translationParams={{ number: match[1] }}
        />
      );
    }
  }
  return <TranslatedLabel label={error} />;
};
