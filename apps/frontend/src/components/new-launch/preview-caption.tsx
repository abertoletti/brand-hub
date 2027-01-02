import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';
import { textSlicer } from '@gitroom/helpers/utils/count.length';

// The editor stores HTML, but draft text and account names are plain text.
// Only React creates elements in the preview, including mentions and overflow.
function mentions(text: string) {
  return text.split(/\[\[\[([\s\S]*?)\]\]\]/g).map((part, index) =>
    index % 2 ? (
      <span
        key={index}
        className="font-bold font-[arial]"
        style={{ color: 'var(--color-forth)' }}
      >
        {part}
      </span>
    ) : (
      part
    )
  );
}

export function previewCaption(
  content: string,
  identifier: string,
  maximum = 10000
) {
  const text = stripHtmlValidation(
    'normal',
    content.replace(
      /<span.*?data-mention-id="[^"]*"[\s\S]*?>([\s\S]*?)<\/span>/gi,
      '[[[$1]]]'
    ),
    true
  );
  const { start, end } = textSlicer(identifier, maximum, text);
  return (
    <>
      {mentions(text.slice(start, end))}
      {text.length > end && (
        <mark
          className="bg-red-500"
          data-tooltip-id="tooltip"
          data-tooltip-content="Testo oltre il limite"
        >
          {mentions(text.slice(end))}
        </mark>
      )}
    </>
  );
}
