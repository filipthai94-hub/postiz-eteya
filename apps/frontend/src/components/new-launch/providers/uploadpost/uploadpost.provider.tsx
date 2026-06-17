'use client';

import {
  PostComment,
  withProvider,
} from '@gitroom/frontend/components/new-launch/providers/high.order.provider';

// Post-composer component for Eteya/Upload-Post channels (identifier 'uploadpost').
// Minimal by design: there is no per-platform settings UI here because the real per-platform
// behaviour (TikTok / Instagram / Facebook / ...) is handled server-side by UploadPostProvider.post().
// This wrapper just exposes isValid/getValues/trigger so the composer can validate + submit the post;
// without it the composer falls back to `Empty` and crashes on `ref.current.isValid()`.
export default withProvider({
  postComment: PostComment.POST,
  comments: false,
  minimumCharacters: [],
  SettingsComponent: null,
  CustomPreviewComponent: undefined,
  dto: undefined,
  checkValidity: undefined,
  maximumCharacters: 5000,
});
