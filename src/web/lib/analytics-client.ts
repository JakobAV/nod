import { posthog } from 'posthog-js/no-external';
import { setAnalyticsClient } from './analytics';

setAnalyticsClient(posthog);

export const loadSurveys = () => import('posthog-js/dist/surveys.js');
