import { lazy } from 'react';

export const FeedbackDialog = lazy(async () => {
  const [dialog] = await Promise.all([
    import('./feedback'),
    import('./feedback.css'),
    import('./editor-formatting.css'),
    import('./feedback-attachments.css'),
    import('./feedback-diagnostics.css'),
  ]);
  return { default: dialog.FeedbackDialog };
});
