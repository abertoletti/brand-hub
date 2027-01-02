// @ts-ignore
import twitter from '@ambassify/twitter-text';
import { stripHtmlValidation } from '@gitroom/helpers/utils/strip.html.validation';

export const textSlicer = (
  integrationType: string,
  end: number,
  text: string
): { start: number; end: number } => {
  if (integrationType !== 'x') {
    return {
      start: 0,
      end,
    };
  }

  const { validRangeEnd, valid } = twitter.parseTweet(text, {
    version: 3,
    maxWeightedTweetLength: end,
    scale: 100,
    defaultWeight: 200,
    emojiParsingEnabled: true,
    transformedURLLength: 23,
    ranges: [
      { start: 0, end: 4351, weight: 100 },
      { start: 8192, end: 8205, weight: 100 },
      { start: 8208, end: 8223, weight: 100 },
      { start: 8242, end: 8247, weight: 100 },
    ],
  });

  return {
    start: 0,
    end: valid ? end : validRangeEnd,
  };
};

export const weightedLength = (text: string): number => {
  return twitter.parseTweet(text).weightedLength;
};

// Everything X turns into a link, also without https://. The tag of another post
// counts too: it becomes the address of that post when this one is published.
export const publishesLink = (message: string): boolean => {
  const text = stripHtmlValidation(
    'normal',
    message,
    true,
    false,
    !/<\/?[a-z][\s\S]*>/i.test(message)
  );
  return (
    twitter.extractUrls(text).length > 0 || /\(post:[a-zA-Z0-9-_]+\)/.test(text)
  );
};

export const countLength = (integrationType: string, text: string): number => {
  if (integrationType === 'x') {
    return weightedLength(text);
  }

  if (integrationType === 'threads') {
    return [...text].length;
  }

  return text.length;
};
