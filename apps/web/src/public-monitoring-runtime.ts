import { getNetworkStatus, getOpenAlerts } from './api.js';

export const publicMonitoringClient = {
  networkStatus: getNetworkStatus,
  openAlerts: getOpenAlerts
};
