import { getNetworkStatus } from './api.js';

export const publicMonitoringClient = {
  networkStatus: getNetworkStatus
};
