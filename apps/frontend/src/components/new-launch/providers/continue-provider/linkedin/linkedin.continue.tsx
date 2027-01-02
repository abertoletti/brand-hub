'use client';

import SafeImage from '@gitroom/react/helpers/safe.image';
import { withContinueProvider } from '../with-continue-provider';

interface LinkedinItem {
  id: string;
  username: string;
  name: string;
  picture: string;
}

interface LinkedinSelection {
  id: string;
}

export const LinkedinContinue = withContinueProvider<
  LinkedinItem,
  LinkedinSelection
>({
  endpoint: 'companies',
  swrKey: 'load-linkedin-pages',
  titleKey: 'select_linkedin_page',
  titleDefault: 'Select LinkedIn Page:',
  emptyStateMessages: [
    {
      key: 'we_couldn_t_find_any_business_connected_to_your_linkedin_page',
      text: "We couldn't find any business connected to your LinkedIn Page.",
    },
    {
      key: 'please_close_this_dialog_create_a_new_page_and_add_a_new_channel_again',
      text: 'Please close this dialog, create a new page, and add a new channel again.',
    },
  ],
  getItemId: (item) => item.id,
  getSelectionValue: (item) => ({ id: item.id }),
  transformSaveData: (selection) => ({ page: selection.id }),
  isSelected: (item, selection) => selection?.id === item.id,
  renderItem: (item) => (
    <>
      {item.picture && (
        <SafeImage
          width={160}
          height={160}
          className="w-full h-auto"
          src={item.picture}
          alt=""
        />
      )}
      <div>{item.name}</div>
      <small>{item.username || item.id}</small>
    </>
  ),
});
