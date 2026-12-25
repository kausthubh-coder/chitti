import { ChittiNotifications } from "../../../modules/chitti-notifications";

const jobs = new Set<string>();

export const uploadService = {
  show(job: string, botId: string, note: string) {
    jobs.add(job);
    ChittiNotifications?.showUpload(botId, note);
  },
  done(job: string) {
    if (jobs.delete(job) && !jobs.size) ChittiNotifications?.stopUpload();
  },
};
